// «Comida del personal y cortesías» · contrato con la 326 (estático: lee la migración y el cliente). Lo que hace la base se prueba en 326_pruebas.sql.
import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sql = fs.readFileSync(path.resolve(__dirname, '../../../supabase/migrations/326_cortesias_y_personal.sql'), 'utf8')
const codigo = sql.replace(/--.*$/gm, '')
const H = vi.hoisted(() => ({ llamadas: [] as [string, Record<string, unknown>][], res: { data: {}, error: null } as { data: unknown; error: unknown } }))
vi.mock('./supabase', () => ({ supabase: { rpc: async (fn: string, a: Record<string, unknown>) => { H.llamadas.push([fn, a]); return H.res } } }))
import { fueraAparato, fueraCosto, fueraGerencia } from './invFuera'
import type { ItemFuera } from '../../modules/inventario/conteo/colaFuera'
beforeEach(() => { H.llamadas = []; H.res = { data: {}, error: null } })
const firma = (f: string) => new RegExp(`create function public\\.${f}\\(([^)]*)\\)`).exec(sql)![1].split(',').map(a => a.trim().split(' ')[0])
const x: ItemFuera = { id: 'i', area: 'cocina', empleado: 'j', motivo: 'personal', receta: 'r', producto: null, nombre: 'n', unidad: 'porcion', cantidad: 2, porQue: null, nota: null, factura: null, codigo: null, dia: null, anotada_en: 't', intentos: 0 }

describe('contrato 326', () => {
  it('el cliente llama con los argumentos de cada firma, y la fila lleva las claves que la base lee', async () => {
    for (const f of [fueraAparato('c', 'l', ['cocina']), fueraGerencia('l', ['cocina'])]) { await f.leer('cocina', null); await f.anotar(x, new Date()); await f.anular('cocina', null, 'i'); await f.comidaNueva('cocina', null, 'i', 'n') }
    await fueraCosto('l', 'a', 'b')
    expect([...new Set(H.llamadas.map(l => l[0]))]).toEqual(['inv_fuera_venta_jefe', 'inv_fuera_venta_anotar', 'inv_fuera_venta_anular', 'inv_fuera_venta_comida_nueva', 'inv_fuera_venta_costo'])
    for (const [f, a] of H.llamadas) for (const k of Object.keys(a)) expect(firma(f)).toContain(k)
    const lee = new Set([...sql.matchAll(/p_fila->>'(\w+)'/g)].map(m => m[1]))
    expect(new Set(Object.keys(H.llamadas.find(l => l[0] === 'inv_fuera_venta_anotar')![1].p_fila as object))).toEqual(lee)
  })
  it('sin código de error contestó la puerta: se reintenta. Sin la función: espera. 42501 de la tablet: espera a que la habiliten', async () => {
    const f = fueraAparato('c', 'l', ['cocina']); const con = async (e: unknown) => { H.res = { data: null, error: e }; return f.anotar(x, new Date()) }
    expect(await con({ message: '<html>502</html>' })).toEqual({ tipo: 'red' }); expect(await con({ code: 'PGRST202', message: 'x' })).toEqual({ tipo: 'red' })
    expect(await con({ code: '42501', message: 'este aparato no está habilitado: avisá al gerente' })).toMatchObject({ tipo: 'rechazo', credencial: true }); expect(await con({ code: '22023', message: 'elegí un plato' })).toEqual({ tipo: 'rechazo', motivo: 'Elegí un plato.', credencial: false })
  })
  it('la tabla no guarda plata, no tiene políticas ni grants, y nada escribe caja, movimientos ni conteos', () => {
    const tabla = /create table public\.inv_consumo_fuera_venta \(([\s\S]*?)\n\);/.exec(codigo)![1]
    expect(tabla).not.toMatch(/crc|costo|precio|monto/); expect(codigo).toContain('alter table public.inv_consumo_fuera_venta enable row level security;'); expect(codigo).not.toMatch(/create policy|grant (select|insert|update|all)/i)
    expect([...codigo.matchAll(/(?:insert into|update|delete from) public\.(\w+)/g)].map(m => m[1]).filter((t, i, a) => a.indexOf(t) === i).sort()).toEqual(['inv_consumo_fuera_venta', 'inv_receta_categorias', 'inv_recetas'])
    expect(codigo).not.toMatch(/cash_movements|net\.http|cron\./)
  })
  it('anon ejecuta solo las cuatro de la tablet; el costo, solo con sesión y mirando rol y local antes de leer', () => {
    expect([...sql.matchAll(/grant execute on function public\.(\w+)\([^)]*\) to ([^;]+);/g)].map(m => `${m[1]}: ${m[2]}`)).toEqual(['inv_fuera_venta_jefe', 'inv_fuera_venta_anotar', 'inv_fuera_venta_anular', 'inv_fuera_venta_comida_nueva'].map(f => `${f}: anon, authenticated`).concat('inv_fuera_venta_costo: authenticated'))
    const c = codigo.slice(codigo.indexOf('create function public.inv_fuera_venta_costo(')); const [a, b, d] = ['_fe_puede_local(p_local), false) then', 'perform public._inv_vinculos_rol(p_local);', 'public._inv_fuera_venta('].map(t => c.indexOf(t))
    expect(a).toBeGreaterThan(0); expect(b).toBeGreaterThan(a); expect(d).toBeGreaterThan(b)
  })
})
