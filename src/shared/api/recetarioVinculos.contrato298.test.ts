// Recetario PR 7 · contrato con la 298 (estático: lee la migración y el cliente) y lo que no puede volver.
//   · cada rpc existe con exactamente esos argumentos y ninguna es ejecutable por anon;
//   · la 298 todavía manda las claves que lee la pantalla y crea el vínculo con el producto en «se vende tal cual»;
//   · ningún motivo de rechazo de la base se queda sin palabras; las tablas se leen sin columnas de plata.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { saludCruda } from '../../modules/recetario/salud/saludFicticia.testutil'
import { motivoTexto } from '../../modules/recetario/venta/ventaLogica'

const H = vi.hoisted(() => ({ data: null as unknown, error: null as unknown, cuelga: false, corte: null as AbortSignal | null }))
vi.mock('./supabase', () => ({ supabase: { rpc: () => ({ abortSignal: (s: AbortSignal) => {
  H.corte = s
  return H.cuelga ? new Promise(() => {}) : Promise.resolve({ data: H.data, error: H.error })
} }) } }))
import { COLS_FICHAS_VENTA, COLS_PRODUCTOS_VENTA, leerSalud, ligarVenta, TOPE_ESCRIBIR_MS, trajoPlata } from './recetarioVinculos'

const raiz = path.resolve(__dirname, '../../..')
const m298 = fs.readFileSync(path.join(raiz, 'supabase/migrations/298_recetario_esquema_vinculos.sql'), 'utf8')
const cliente = fs.readFileSync(path.join(raiz, 'src/shared/api/recetarioVinculos.ts'), 'utf8')
const cuerpo = (fn: string) => { const i = m298.indexOf(`function public.${fn}(`); return m298.slice(i, m298.indexOf('end $$;', i)) }
const FUNCIONES = ['inv_receta_lote_deshacer', 'inv_receta_pos_lote', 'inv_recetas_salud', 'inv_vinculos']

describe('contrato 298 — salud y ligar lo que se vende', () => {
  it('cada rpc del cliente existe con esos argumentos', () => {
    const ll = [...cliente.matchAll(/rpc\('(\w+)',\s*\{([^}]*)\}/g)].map(x => ({ fn: x[1], args: [...x[2].matchAll(/(p_\w+)\s*:/g)].map(y => y[1]) }))
    expect(ll.map(x => x.fn).sort()).toEqual(FUNCIONES)
    for (const { fn, args } of ll) {
      const f = new RegExp(`function public\\.${fn}\\(([^)]*)\\)`).exec(m298)![1].split(',').map(a => a.trim().split(/\s+/)[0])
      expect(args, fn).toEqual(f)
    }
  })
  it('solo con sesión, y adentro exigen gerencia del local', () => {
    const permisos = m298.slice(m298.indexOf('-- con sesión (adentro miran rol'))
    for (const fn of FUNCIONES) expect(permisos).toContain(`'public.${fn}(`)
    expect(permisos).toMatch(/revoke all on function %s from public, anon'/)
    for (const fn of ['inv_receta_pos_lote', 'inv_recetas_salud', 'inv_vinculos']) expect(cuerpo(fn), fn).toContain('_inv_vinculos_rol(p_local)')
  })
  it('las claves que lee la pantalla son las que arma la 298', () => {
    const salud = cuerpo('inv_recetas_salud')
    const c = saludCruda()
    for (const k of [...Object.keys(c.metrica), ...Object.keys(c.grupos)]) expect(salud, k).toContain(`'${k}'`)
    for (const k of ['cambio_de_nombre', 'nombre_pos_hoy', 'receta_tipo', 'lote', 'hecho_en', 'ligados']) expect(cuerpo('inv_vinculos')).toContain(`'${k}'`)
  })
  it('«se vende tal cual» crea el vínculo ingrediente → producto en la misma fila', () => {
    const c = cuerpo('inv_receta_pos_lote')
    expect(c).toMatch(/insert into public\.inv_insumo_producto \([^)]*producto_id[^)]*\)\s*values \(p_local, v_ins, 'producto', v_prod\.id/)
    expect(c).toMatch(/x->>'producto_id'/)
  })
  it('todo motivo de rechazo tiene palabras propias', () => {
    const motivos = [...new Set([...cuerpo('inv_receta_pos_lote').matchAll(/message = '(\w+)'/g)].map(x => x[1]))].filter(m => m !== 'falta_codigo' && m !== 'destino_desconocido')
    expect(motivos.length).toBeGreaterThan(8)
    for (const m of motivos) expect(motivoTexto({ motivo: m, detalle: null }), m).not.toContain('la base no la aceptó')
  })
})

describe('una respuesta que nunca llega', () => {
  it('ligar vence, cancela el pedido y contesta «no se sabe» (red), no «no cambió nada»', async () => {
    vi.useFakeTimers(); H.cuelga = true
    try {
      const r = ligarVenta('lote', 'l', [])
      await vi.advanceTimersByTimeAsync(TOPE_ESCRIBIR_MS - 1)
      expect(H.corte!.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(H.corte!.aborted).toBe(true)
      expect(await r).toMatchObject({ ok: false, red: true })
    } finally { vi.useRealTimers(); H.cuelga = false }
  })
})

describe('sin plata (RC-7)', () => {
  it('las tablas se leen con columnas nombradas, sin costo', () => {
    expect(`${COLS_FICHAS_VENTA}, ${COLS_PRODUCTOS_VENTA}`).not.toMatch(/cost|precio|monto|\*/)
    expect(cliente).not.toMatch(/select\('\*'\)/)
  })
  it('la parte de la venta «con costo confiable» pasa; un costo de verdad, no', async () => {
    H.data = saludCruda()
    expect((await leerSalud('l')).ok).toBe(true)
    expect(trajoPlata(saludCruda({ subieron_de_costo: [{ a: 1 }] }))).toBe(true)
    H.data = saludCruda({ datos_que_faltan: { cuantos: 1, frena: 0, items: [{ costo_manual: 10 }] } })
    const r = await leerSalud('l')
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('no debe mostrar') })
  })
  it('42501 se dice con las palabras de la base', async () => {
    H.data = null; H.error = { code: '42501', message: 'Solo gerencia de ese local liga lo que se vende y los ingredientes' }
    expect(await leerSalud('l')).toMatchObject({ ok: false, error: 'Solo gerencia de ese local liga lo que se vende y los ingredientes.' })
  })
})
