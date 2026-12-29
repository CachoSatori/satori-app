// @vitest-environment happy-dom
// «Confirmar con qué producto se hace cada ingrediente» (Recetario PR 8) en pantalla, con el cliente real y un doble de supabase que se porta como la 298: un
// lote repetido contesta «repetido», deshacer no pisa lo que cambió después, el manager no cambia el aprovechamiento.
// Datos ficticios (repo público).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

type Fila = Record<string, unknown>
const S = vi.hoisted(() => ({
  tablas: {} as Record<string, Record<string, unknown>[]>, vinculos: [] as Record<string, unknown>[], lotes: [] as Record<string, unknown>[], preguntas: [] as Record<string, unknown>[],
  resultados: new Map<string, unknown>(), envios: [] as { lote: string; filas: Record<string, unknown>[] }[], creadas: [] as Record<string, unknown>[], corta: null as null | 'antes' | 'despues' | 'cuelga' | 'error', rechaza: [] as string[], lecturaCuelga: false, locales: ['L'] as string[], revisadoAntes: {} as Record<string, number>,
  enCamino: [] as (() => unknown)[], cortes: [] as { fn: string; x: AbortSignal }[], base: (async () => {}) as (fn: string, a: Record<string, unknown>) => Promise<unknown>, alLigar: null as null | (() => void), quedaron: [] as unknown[], pedidos: [] as string[],
}))
const poner = (x: Fila) => S.vinculos.push({ id: `v${S.vinculos.length}-${Math.random()}`, insumo: 'x', insumo_base: 'g', destino: 'producto', producto_base: 'g', rendimiento: 1, rendimiento_revisado: false,
  conversion: null, conversion_origen: null, falta_un_dato: false, cambio_de_medida: false, desde: null, en: '2026-12-22T10:00:00Z', ...x })
vi.mock('../../../shared/api/supabase', () => ({ supabase: {
  from: (t: string) => { const q: Record<string, unknown> = {}; for (const m of ['select', 'eq', 'gte', 'is', 'in', 'order']) q[m] = () => q; q.range = async () => ((S.pedidos.push(t), S.tablas[t] === null) ? { data: null, error: { message: 'x' } } : { data: S.tablas[t] ?? [], error: null }); q.then = (f: (x: unknown) => unknown) => Promise.resolve({ data: S.tablas[t] ?? [], error: null }).then(f); return q },
  rpc: (fn: string, a: Record<string, unknown>) => {
    const p = S.base(fn, a) as Promise<unknown>
    return Object.assign(p, { abortSignal: (x: AbortSignal) => { S.cortes.push({ fn, x }); return p } })
  },
} }))
S.base = async (fn: string, a: Record<string, unknown>) => {
    const ok = (data: unknown) => ({ data, error: null })
    if (fn === 'mis_locales_estricto') return ok(S.locales)
    if (fn === 'inv_vinculos' && S.lecturaCuelga) return new Promise(() => {})
    if (fn === 'inv_vinculos') return ok({ local: 'L', hoy: '2026-12-23', codigos: [], ingredientes: S.vinculos.map(v => ({ ...v })), lotes: S.lotes.map(l => ({ ...l })) })
    if (fn === 'inv_insumo_preguntas') return ok({ local: 'L', preguntas: S.preguntas.map(q => ({ ...q })) })
    if (fn === 'inv_recetas_salud') return ok({ metrica: { con_costo_confiable: 0 }, grupos: { ingredientes_sin_producto: { items: [] } } })
    if (fn === 'inv_insumo_pregunta_crear') { S.creadas.push(a); return ok({ ok: true }) }
    if (fn === 'inv_receta_lote_deshacer') { S.lotes = S.lotes.filter(l => l.id !== a.p_lote); if (S.quedaron.length === 0) S.vinculos = S.vinculos.filter(v => v.lote !== a.p_lote); return ok({ lote: a.p_lote, tipo: 'ingredientes', deshechos: 2 - S.quedaron.length, quedaron: S.quedaron, ya_deshecho: false }) }
    if (fn !== 'inv_insumo_producto_lote') throw new Error(fn)
    if (S.corta === 'antes') throw new TypeError('Failed to fetch')
    if (S.corta === 'error') return { data: null, error: { message: 'TypeError: Failed to fetch' } }   // así lo devuelve supabase-js: sin código
    if (S.corta === 'cuelga') { S.enCamino.push(() => S.base(fn, a)); return new Promise(() => {}) }
    const lote = String(a.p_lote); const filas = a.p_filas as Record<string, unknown>[]
    S.envios.push({ lote, filas })
    if (S.resultados.has(lote)) return ok({ ...S.resultados.get(lote) as object, repetido: true })
    S.alLigar?.()
    const fs = filas.map((f, i) => {
      if (S.rechaza.includes(String(f.insumo_id))) return { i: i + 1, insumo: f.insumo_id, resultado: 'rechazado', motivo: 'producto_inactivo' }
      const ant = S.vinculos.filter(v => v.insumo_id === f.insumo_id)
      S.vinculos = S.vinculos.filter(v => v.insumo_id !== f.insumo_id)
      for (const p of (f.productos as Record<string, unknown>[] | undefined) ?? [{}]) S.vinculos.push({ id: `n${S.vinculos.length}${lote}`, lote, insumo_id: f.insumo_id, insumo: INS.find(([id]) => id === f.insumo_id)![1], insumo_base: 'g', destino: f.destino, producto_id: p.producto_id ?? null,
        producto: 'x', producto_base: p.producto_base, rendimiento: p.rendimiento ?? S.revisadoAntes[`${f.insumo_id}|${p.producto_id}`] ?? 1, rendimiento_revisado: p.rendimiento !== undefined, conversion: p.conversion ?? null, falta_un_dato: p.producto_base === 'ml' && !p.conversion, desde: null, en: '2026-12-23T10:00:00Z' })
      return { i: i + 1, insumo: f.insumo_id, resultado: 'ligado', nuevos: ['n'], anteriores: ant.map(v => v.id), avisos: [] }
    })
    const r = { lote, tipo: 'ingredientes', filas: fs, ligados: fs.filter(f => f.resultado === 'ligado').length, ya_estaban: 0, rechazados: fs.filter(f => f.resultado === 'rechazado').length, falta_un_dato: 0, repetido: false }
    S.resultados.set(lote, r); S.lotes.push({ id: lote, tipo: 'ingredientes', hecho_en: '2026-12-23T10:00:00Z', yo: true, ligados: fs.length })
    if (S.corta === 'despues') throw new TypeError('Failed to fetch')
    return ok(r)
}
import fs from 'node:fs'
import path from 'node:path'
import IngredientesVista, { RECIEN_MS, VIGILAR_CADA_MS } from './IngredientesVista'
import { olvidarBorradores } from './borrador'
import { anotarEnvio } from '../envio/enElAparato'
import { TOPE_ESCRIBIR_MS, TOPE_LEER_MS } from '../../../shared/api/tope'

// uno: mismo nombre · dos: se parece · tres: la ficha en g y el producto en ml
const INS = [['uno', 'Queso azul'], ['dos', 'Harina blanca'], ['tres', 'Salsa Z']]
const PRO = [{ id: 'puno', nombre: 'Queso azul', unidad: 'g', unidad_base: 'g', contenido_base: 1 }, { id: 'pdos', nombre: 'Harina blanca fina', unidad: 'g', unidad_base: 'g', contenido_base: 1 },
  { id: 'ptres', nombre: 'Salsa Z', unidad: 'botella', unidad_base: 'ml', contenido_base: 750 }]
beforeEach(() => {
  olvidarBorradores(); localStorage.clear()
  Object.assign(S, { vinculos: [], lotes: [], preguntas: [], resultados: new Map(), envios: [], creadas: [], corta: null, rechaza: [], lecturaCuelga: false, locales: ['L'], revisadoAntes: {}, enCamino: [], cortes: [], alLigar: null, quedaron: [], tablas: {
    locations: [{ id: 'L', name: 'Local ficticio', is_active: true }], inv_recetas: [{ id: 'r', nombre: 'Plato A', area: 'cocina', activa: true }],
    inv_receta_versiones: [{ id: 'v', receta_id: 'r', location_id: null, numero: 1, estado: 'publicada' }],
    inv_receta_lineas: INS.map(([id]) => ({ version_id: 'v', insumo_id: id, cantidad: 20, unidad: 'g' })),
    inv_receta_insumos: INS.map(([id, nombre]) => ({ id, nombre, unidad_base: 'g', activo: true })), inv_productos: PRO, inv_movimientos: [],
  } })
})
afterEach(cleanup)
const abrir = async (rol = 'owner') => { render(<IngredientesVista rol={rol} usuario="u1" onVolver={() => {}} />); await screen.findByTestId('ing-resumen') }
const fila = (id: string) => screen.getAllByTestId('ing-fila').find(f => f.dataset.insumo === id)!
const boton1 = (id: string) => within(fila(id)).queryByTestId('ing-si') as HTMLButtonElement | null
/** En duda: no se toca nada de esa línea. */
const fija = (id: string) => within(fila(id)).queryByTestId('ing-fija') !== null && boton1(id) === null && within(fila(id)).getAllByRole('button').every(b => (b as HTMLButtonElement).disabled)
const hecha = (nombre: string) => screen.getAllByTestId('ing-hecha').find(x => x.textContent!.includes(nombre))!
const clic = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el) }) }
/** El toque de la línea: «Sí» o «Confirmar». */
const si = (id: string) => clic(boton1(id)!)
const mas = (id: string) => clic(within(fila(id)).getByRole('button', { name: 'Más…' }))
const escribir = async (id: string, v: string) => { await act(async () => { fireEvent.change(within(fila(id)).getByLabelText(/¿Cuánto pesa 1 litro/), { target: { value: v } }) }) }
const duda = () => screen.getByTestId('envio-en-duda').textContent
const aviso = () => screen.getByTestId('ing-aviso').textContent

describe('una línea, un toque', () => {
  it('«Sí» manda esa sola línea con el producto que se ve; queda en su lugar con «Deshacer», y deshacer la trae de vuelta', async () => {
    await abrir()
    expect(['uno', 'dos', 'tres'].map(id => boton1(id)!.textContent)).toEqual(['Sí', 'Sí', 'Sí'])
    expect(boton1('dos')!.getAttribute('aria-label')).toBe('Sí: Harina blanca se hace con Harina blanca fina')
    expect(S.envios).toHaveLength(0)   // nada se confirma solo
    await si('dos')
    expect(S.envios.map(e => e.filas)).toEqual([[{ insumo_id: 'dos', insumo_base: 'g', destino: 'producto', sugerencia: 'se_parece', productos: [{ producto_id: 'pdos', producto_base: 'g' }] }]])
    expect(within(screen.getByTestId('seccion-parece')).getByTestId('ing-hecha').textContent).toContain('✓ Harina blanca → ')
    expect(screen.queryByTestId('ing-aviso')).toBeNull(); expect(screen.getByTestId('ing-resumen').textContent).toContain('2 de 3 ingredientes sin producto.')
    await clic(screen.getByRole('button', { name: 'Deshacer: Harina blanca' }))
    expect(S.vinculos).toEqual([]); expect(screen.queryByTestId('ing-hecha')).toBeNull(); expect(boton1('dos')!.textContent).toBe('Sí')
  })
  it('no hay nada para mandar varios juntos: ni casillas en las propuestas, ni «Marcar todos», ni botón de abajo', async () => {
    await abrir()
    expect(screen.queryByRole('checkbox')).toBeNull(); expect(screen.queryByRole('button', { name: /todos|marcad/i })).toBeNull()
    await si('uno'); await si('dos')
    expect(S.envios.map(e => e.filas.length)).toEqual([1, 1]); expect(new Set(S.envios.map(e => e.lote)).size).toBe(2)
  })
  it('el «Sí» es el único botón fuerte de la línea; «Otro producto…» y «No se compra» siguen a la vista', async () => {
    await abrir(); const f = within(fila('uno'))
    expect(f.getAllByRole('button').filter(b => b.className.includes('fuerte'))).toEqual([boton1('uno')])
    for (const n of ['Otro producto…', 'No se compra', 'Más…']) expect(f.getByRole('button', { name: n }).className, n).toContain('quieto')
    await clic(f.getByRole('button', { name: 'No se compra' })); expect(S.envios).toHaveLength(0)
    expect(boton1('uno')!.textContent).toBe('Confirmar'); await si('uno')
    expect(S.envios[0].filas).toEqual([{ insumo_id: 'uno', insumo_base: 'g', destino: 'no_se_compra', sugerencia: 'manual' }])
    expect(hecha('Queso azul').textContent).toContain('no se compra')
  })
  it('confirmada acá y después cambiada por otra persona: ya no dice «✓» ni ofrece «Deshacer» de lo ajeno', async () => {
    await abrir(); await si('uno'); S.vinculos = []; poner({ insumo_id: 'uno', insumo: 'Queso azul', producto_id: 'pdos', lote: 'ajeno' }); await releer()
    expect(screen.queryByTestId('ing-hecha')).toBeNull(); expect(screen.queryByRole('button', { name: 'Deshacer: Queso azul' })).toBeNull()
  })
  it('mientras se busca otro producto no hay «Sí»: guardaría el que se está por cambiar', async () => {
    await abrir(); await clic(within(fila('uno')).getByRole('button', { name: 'Otro producto…' })); expect(boton1('uno')).toBeNull()
    await clic(within(fila('uno')).getByRole('button', { name: 'No buscar' })); expect(boton1('uno')!.textContent).toBe('Sí')
  })
  it('doble toque en «Sí»: una sola escritura', async () => {
    await abrir(); const b = boton1('uno')!
    await act(async () => { fireEvent.click(b); fireEvent.click(b) })
    expect(hecha('Queso azul')).toBeTruthy(); expect(S.envios.map(e => e.filas.map(f => f.insumo_id))).toEqual([['uno']]); expect(S.lotes).toHaveLength(1)
    expect(screen.queryByTestId('ing-aviso')).toBeNull()   // el segundo toque no hace nada: tampoco un aviso falso
  })
  it('deshacer cuando alguien lo cambió después: lo dice', async () => {
    await abrir(); await si('dos'); S.quedaron = [{ i: 1, motivo: 'cambio_despues' }]
    await clic(screen.getByRole('button', { name: 'Deshacer: Harina blanca' }))
    expect(aviso()).toBe('1 deshecho; 1 quedó como estaba («Harina blanca»: alguien lo cambió después).')
  })
  it('lo que no se pudo leer dice «sin comprobar»', async () => {
    const antes = S.base; S.base = async (fn, a) => (fn === 'inv_recetas_salud' ? { data: null, error: { message: 'x' } } : antes(fn, a))
    S.tablas.inv_movimientos = null as unknown as Fila[]
    await abrir(); S.base = antes
    expect(screen.getByTestId('ing-resumen').textContent).toContain('Cuánta venta frena cada uno: sin comprobar.')
    expect(fila('uno').textContent).toContain('compras sin comprobar'); expect(fila('uno').textContent).not.toContain('sin compras')
  })
  it('la conversión: el eco cambia con el número; un número raro pregunta; sin número va sin conversión', async () => {
    await abrir()
    await escribir('tres', '1030')
    expect(within(fila('tres')).getByTestId('ing-eco').textContent).toBe('Así queda: 20 g de la ficha «Plato A» son 19 ml del producto ya limpio.')
    expect(boton1('tres')!.textContent).toBe('Confirmar')
    await escribir('tres', '103')
    expect(within(fila('tres')).getByTestId('ing-eco').textContent).toContain('son 194 ml')
    expect(within(fila('tres')).getByTestId('ing-raro')).toBeTruthy(); expect(boton1('tres')!.textContent).toBe('Confirmar así')
    await escribir('tres', '1.030'); expect(boton1('tres')!.disabled).toBe(true)
    await escribir('tres', '')
    expect(within(fila('tres')).getByTestId('ing-falta-dato')).toBeTruthy()
    await si('tres')
    expect(S.envios[0].filas[0]).toMatchObject({ insumo_id: 'tres', productos: [{ producto_id: 'ptres', producto_base: 'ml' }] })
    expect((S.envios[0].filas[0].productos as Fila[])[0]).not.toHaveProperty('conversion')
    expect(screen.queryByTestId('seccion-falta')).toBeNull(); expect(hecha('Salsa Z').textContent).toContain('Le falta un dato')   // no se suma otra línea arriba
    cleanup(); await abrir()   // al volver a entrar está en su grupo
    expect(within(screen.getByTestId('seccion-falta')).getByTestId('ing-fila').dataset.insumo).toBe('tres')
    expect(boton1('tres')).toBeNull()   // ya está confirmado: sin el número no hay nada que guardar
    await escribir('tres', '1030'); await si('tres'); expect((S.envios[1].filas[0].productos as Fila[])[0].conversion).toBe(1.03)
  })
  it('«se aprovecha»: el dueño lo cambia; 0 o más de 100 no se manda; el manager solo lo lee', async () => {
    await abrir()
    await clic(within(fila('uno')).getByRole('button', { name: /Se aprovecha 100 %/ }))
    const otro = within(fila('uno')).getByLabelText(/Otro porcentaje/)
    for (const mal of ['0', '120']) {
      await act(async () => { fireEvent.change(otro, { target: { value: mal } }) })
      expect(within(fila('uno')).getAllByRole('alert').length, mal).toBeGreaterThan(0)
      expect(boton1('uno')!.disabled, mal).toBe(true)
    }
    await act(async () => { fireEvent.change(otro, { target: { value: '76' } }) })
    await si('uno')
    expect(S.envios[0].filas[0].productos).toEqual([{ producto_id: 'puno', producto_base: 'g', rendimiento: 0.76 }])
    cleanup(); S.vinculos = []; olvidarBorradores()
    await abrir('manager')
    expect(within(fila('uno')).getByTestId('aprovecha-gris').textContent).toBe('Se aprovecha 100 %, o el último que se revisó · lo carga el contador')
    expect(within(fila('uno')).queryByRole('button', { name: /Se aprovecha/ })).toBeNull()
  })
})

describe('sin esperar a la anterior', () => {
  /** Frena el primer envío hasta `soltar()`. */
  const frenar = () => { let soltar = () => {}; const antes = S.base; const p = new Promise<void>(ok => { soltar = ok }); let n = 0
    S.base = async (fn, a) => { if (fn === 'inv_insumo_producto_lote' && n++ === 0) await p; return antes(fn, a) }
    return { soltar: () => act(async () => { soltar(); await p }), fin: () => { S.base = antes } } }
  it('se tocan tres seguidas: salen de a una, en orden, cada una con lo que se veía al tocarla', async () => {
    await abrir(); const x = frenar(); await escribir('tres', '1030')
    await si('uno'); expect(boton1('uno')!.textContent).toBe('Guardando…'); expect(boton1('dos')!.disabled).toBe(false)
    await si('dos'); await act(async () => { boton1('dos')!.click() }); await si('tres')
    expect([boton1('dos')!.textContent, boton1('dos')!.disabled]).toEqual(['En espera…', true]); expect(S.envios).toHaveLength(0)
    await x.soltar(); x.fin(); await waitFor(() => expect(screen.getAllByTestId('ing-hecha')).toHaveLength(3))
    expect(S.envios.map(e => e.filas.map(f => [f.insumo_id, (f.productos as Fila[])[0].producto_id]))).toEqual([[['uno', 'puno']], [['dos', 'pdos']], [['tres', 'ptres']]])
    expect(new Set(S.envios.map(e => e.lote)).size).toBe(3)
  })
  it('mientras una se guarda, a la que espera le cambian el producto: no sale', async () => {
    await abrir(); const x = frenar(); await si('uno'); await si('dos')
    S.tablas.inv_productos = [PRO[0], { ...PRO[1], nombre: 'Azúcar' }, PRO[2]]
    await x.soltar(); x.fin(); await waitFor(() => expect(aviso()).toContain('No se confirmó «Harina blanca»'))
    expect(S.envios.map(e => e.filas[0].insumo_id)).toEqual(['uno'])
  })
  it('si la primera tiene un problema, las que esperaban no se mandan y se dice cuáles', async () => {
    await abrir(); S.rechaza = ['uno']; const x = frenar(); await si('uno'); await si('dos'); await si('tres')
    await x.soltar(); x.fin(); await waitFor(() => expect(nota()).toContain('No se mandó lo que estaba en espera: «Harina blanca», «Salsa Z»'))
    expect(S.envios.map(e => e.filas[0].insumo_id)).toEqual(['uno']); expect(boton1('dos')!.disabled).toBe(false)
    await si('dos'); expect(mandados('dos')).toEqual(['pdos'])
  })
  it('se corta en la primera: queda en duda, y la que esperaba no sale', async () => {
    await abrir(); S.corta = 'antes'; const x = frenar(); await si('uno'); await si('dos')
    await x.soltar(); x.fin(); await waitFor(() => expect(duda()).toContain('No entró «Queso azul»'))
    expect(S.envios).toHaveLength(0); expect(nota()).toContain('«Harina blanca»'); expect(fija('dos')).toBe(false)
  })
  it('un «Sí» no relee todo: cinco pedidos (uno son las preguntas al jefe)', async () => {
    await abrir(); let n = 0; const antes = S.base; S.base = async (fn, a) => { n++; return antes(fn, a) }
    S.pedidos = []; await si('uno'); S.base = antes
    expect(n).toBe(4); expect(S.pedidos).toEqual(['inv_productos'])
  })
})

describe('nada se mueve bajo el dedo', () => {
  const css = fs.readFileSync(path.join(__dirname, 'ingredientes.css'), 'utf8')
  /** Una hoja de papel: cada línea mide lo que diga `alto`, una debajo de otra, corridas por el desplazamiento. */
  const papel = (alto: (id: string, el: HTMLElement) => number) => {
    let y = 0; const mover = vi.spyOn(window, 'scrollBy').mockImplementation(((_: number, d: number) => { y += d }) as never); const sy = vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y)
    const medir = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      let top = 100
      for (const el of document.querySelectorAll<HTMLElement>('[data-linea]')) { const h = Math.max(alto(el.dataset.linea!, el), parseFloat(el.style.minHeight) || 0); if (el === this) return { top: top - y, bottom: top - y + h, height: h } as DOMRect; top += h }
      return { top: 0, bottom: 0, height: 0 } as DOMRect
    })
    return { de: (id: string) => document.querySelector(`[data-linea="${id}"]`)!.getBoundingClientRect().top, fin: () => { medir.mockRestore(); mover.mockRestore(); sy.mockRestore() }, mover, desplazar: (d: number) => { y += d } }
  }
  const tocar = async (id: string) => { fireEvent.pointerDown(boton1(id)!); await si(id) }
  const FALLA = (el: HTMLElement) => el.textContent!.includes('Harina blanca gruesa')
  it('la confirmada conserva su alto, y al deshacer también: las de abajo quedan donde estaban, sin desplazar nada', async () => {
    const p = papel((_, el) => (el.dataset.testid === 'ing-hecha' ? 50 : 200)); await abrir(); const antes = [p.de('dos'), p.de('tres')]
    await tocar('uno'); expect(hecha('Queso azul').style.minHeight).toBe('200px'); expect([p.de('dos'), p.de('tres')]).toEqual(antes)
    await clic(screen.getByRole('button', { name: 'Deshacer: Queso azul' })); expect([p.de('dos'), p.de('tres')]).toEqual(antes); expect(p.mover).not.toHaveBeenCalled(); p.fin()
  })
  it('una que falla y crece: la que sigue no se mueve', async () => {
    const p = papel((_, el) => (FALLA(el) ? 260 : 200)); await abrir(); const antes = p.de('tres')
    S.tablas.inv_productos = [PRO[0], { ...PRO[1], nombre: 'Harina blanca gruesa' }, PRO[2]]; await tocar('dos')
    expect(aviso()).toContain('ahora se llama'); expect(p.mover).toHaveBeenCalledWith(0, 60); expect(p.de('tres')).toBe(antes); p.fin()
  })
  it('quien desplaza la lista justo mientras se relee no vuelve para atrás', async () => {
    const p = papel(() => 200); await abrir(); fireEvent.pointerDown(boton1('uno')!); let ya = false
    await act(async () => { fireEvent.click(boton1('uno')!); for (let k = 0; k < 40; k++) { await Promise.resolve(); if (!ya && S.envios.length === 1) { ya = true; p.desplazar(30) } } })
    expect(ya).toBe(true); expect(p.mover).not.toHaveBeenCalled(); p.fin()
  })
  it('una línea que se va (la tomó otra persona): la que sigue no se mueve', async () => {
    const p = papel(() => 200); await abrir(); const antes = p.de('dos'); poner({ insumo_id: 'uno', insumo: 'Queso azul', producto_id: 'pdos' })
    await tocar('uno'); expect(screen.queryAllByTestId('ing-fila').map(f => f.dataset.insumo)).toEqual(['dos', 'tres']); expect(p.de('dos')).toBe(antes); p.fin()
  })
  it('un toque con el dedo apenas cambió la lista no cuenta; pasado el momento, sí', async () => {
    const reloj = vi.spyOn(performance, 'now'); let t = 10_000; reloj.mockImplementation(() => t)
    const p = papel((_, el) => (FALLA(el) ? 260 : 200)); await abrir(); t += 5000; S.tablas.inv_productos = [PRO[0], { ...PRO[1], nombre: 'Harina blanca gruesa' }, PRO[2]]; await tocar('dos')
    const dedo = (id: string) => act(async () => { fireEvent.click(boton1(id)!, { detail: 1 }) })
    await dedo('tres'); expect(S.envios).toHaveLength(0); t += RECIEN_MS + 1; await dedo('tres'); expect(mandados('tres')).toEqual(['ptres']); p.fin(); reloj.mockRestore()
  })
  it('los avisos no ocupan lugar en la lista, y mientras se guarda el botón no cambia de renglón a los demás', async () => {
    await abrir(); S.rechaza = ['uno']; await si('uno')
    expect(screen.getByTestId('ing-carteles').contains(screen.getByTestId('ing-aviso'))).toBe(true)
    expect(css).toMatch(/\.ing-carteles \{[^}]*position: sticky;[^}]*height: 0;/); expect(css).toMatch(/\.ing-carteles > div \{ position: absolute;/); expect(css).toMatch(/\.ing-si \{ flex: 1 0 100%; \}/); expect(css).toMatch(/overflow-anchor: none/)
    await clic(screen.getByRole('button', { name: 'Cerrar el aviso' })); expect(screen.queryByTestId('ing-aviso')).toBeNull()
  })
})

describe('el jefe contestó y no se había visto', () => {
  const contesta = () => { S.preguntas = [{ id: 'q9', area: 'cocina', tipo: 'con_que_producto', estado: 'respondida', ingrediente: { id: 'dos', nombre: 'Harina blanca', unidad_base: 'g' }, producto: null, respuesta: { productos: ['puno'] }, productos_respuesta: [{ id: 'puno', nombre: 'Queso azul' }],
    respondio: 'Ana P.', aparato: null, preguntado_en: '2026-12-22T10:00:00Z', respondido_en: '2026-12-22T11:00:00Z' }] }
  it('no se guarda: lo dice y muestra lo que contestó; otro ingrediente no se frena', async () => {
    await abrir(); contesta(); await si('dos')
    expect(S.envios).toHaveLength(0); expect(aviso()).toContain('No se confirmó «Harina blanca»: el jefe contestó mientras tanto.')
    expect(within(screen.getByTestId('seccion-jefe')).getByTestId('ing-fila').dataset.insumo).toBe('dos'); expect(within(fila('dos')).getByText('Queso azul')).toBeTruthy()
    await si('uno'); expect(mandados('uno')).toEqual(['puno']); await si('dos'); expect(mandados('dos')).toEqual(['puno'])
  })
  it('si no se pudieron leer las preguntas, no se guarda', async () => {
    await abrir(); const antes = S.base; S.base = async (fn, a) => (fn === 'inv_insumo_preguntas' ? { data: null, error: { message: 'x' } } : antes(fn, a))
    await si('dos'); S.base = antes; expect(S.envios).toHaveLength(0); expect(aviso()).toContain('No se confirmó «Harina blanca»: probá de nuevo')
  })
  it('tampoco al mandar de nuevo uno que no había entrado', async () => {
    await abrir(); S.corta = 'antes'; await si('dos'); S.corta = null; contesta()
    await clic(screen.getByRole('button', { name: 'Mandar de nuevo' })); expect(S.envios).toHaveLength(0); expect(aviso()).toContain('el jefe contestó por «Harina blanca»')
  })
})

describe('el nombre del producto también cuenta', () => {
  const renombrar = () => { S.tablas.inv_productos = [PRO[0], { ...PRO[1], nombre: 'Azúcar' }, PRO[2]] }
  it('lo renombraron entre que se vio y el toque: no se guarda, lo dice y muestra el de ahora; otro toque sí', async () => {
    await abrir(); renombrar(); await si('dos')
    expect(S.envios).toHaveLength(0); expect(aviso()).toContain('No se confirmó «Harina blanca»: «Harina blanca fina» ahora se llama «Azúcar». Mirá cómo quedó')
    expect(within(fila('dos')).getByText('Azúcar')).toBeTruthy(); await si('dos'); expect(mandados('dos')).toEqual(['pdos'])
  })
  it('también al mandar de nuevo uno que no había entrado', async () => {
    await abrir(); S.corta = 'antes'; await si('dos'); S.corta = null; renombrar()
    await clic(screen.getByRole('button', { name: 'Mandar de nuevo' })); expect(S.envios).toHaveLength(0); expect(aviso()).toContain('ahora se llama «Azúcar»')
    await clic(screen.getByRole('button', { name: 'Mandar de nuevo' })); expect(mandados('dos')).toEqual(['pdos'])
  })
})

it('sin ingredientes en las fichas: lo dice, no «todos tienen su producto»', async () => {
  S.tablas.inv_receta_lineas = []; await abrir()
  expect(screen.getByTestId('ing-resumen').textContent).toContain('Todavía no hay ingredientes'); expect(document.body.textContent).toContain('Las fichas todavía no tienen ingredientes'); expect(document.body.textContent).not.toContain('Todos los ingredientes')
})
it('falta un dato y el producto solo se parece: lo dice y no lleva el «Sí» fuerte; con el mismo nombre, sí', async () => {
  S.tablas.inv_productos = [...PRO.slice(0, 2), { ...PRO[2], nombre: 'Salsa Y' }]
  await abrir(); expect(screen.getByTestId('seccion-dato')).toBeTruthy()
  expect(within(fila('tres')).getByTestId('ing-parecido')).toBeTruthy(); expect(boton1('tres')!.textContent).toBe('Sí, es ese'); expect(boton1('tres')!.className).not.toContain('fuerte')
  cleanup(); S.tablas.inv_productos = PRO; await abrir(); expect(within(fila('tres')).queryByTestId('ing-parecido')).toBeNull(); expect(boton1('tres')!.className).toContain('fuerte')
})

describe('un corte o dos personas a la vez', () => {
  it('el corte llega como error sin código, no como excepción: queda en duda, no «guardado» ni «rechazado»', async () => {
    await abrir(); S.corta = 'error'; await si('uno')
    expect(duda()).toContain('No entró «Queso azul»'); expect(fija('uno')).toBe(true); expect(screen.queryByTestId('ing-aviso')).toBeNull(); expect(screen.queryByTestId('ing-hecha')).toBeNull()
  })
  it('lo que se había elegido se descarta mientras se relee (lo confirmó otro): no se manda aunque el producto siga igual', async () => {
    await abrir(); await buscarEn('dos', 'Otro producto…', 'queso', /Queso azul/); poner({ insumo_id: 'dos', insumo: 'Harina blanca', producto_id: 'pdos', lote: 'ajeno' })
    await si('dos'); expect(S.envios).toHaveLength(0); expect(aviso()).toContain('No se confirmó «Harina blanca»: algo cambió'); expect(S.vinculos[0].lote).toBe('ajeno')
  })
  it('se perdió la respuesta: mira si entró, lo dice y no confirma de nuevo', async () => {
    await abrir(); S.corta = 'despues'
    await si('uno')
    await waitFor(() => expect(aviso()).toContain('Lo que mandaste sí llegó: «Queso azul» quedó confirmado.'))
    // se repite el MISMO id para saber qué pasó con cada una: la base no liga de nuevo
    expect(new Set(S.envios.map(e => e.lote)).size).toBe(1); expect(S.lotes).toHaveLength(1)
  })
  it('no llegó a la base: lo dice, no da nada por confirmado, y el reintento va con el mismo id', async () => {
    await abrir(); S.corta = 'antes'
    const ids: string[] = []; const uuid = vi.spyOn(crypto, 'randomUUID').mockImplementation(() => { const x = `00000000-0000-4000-8000-00000000000${ids.length}` as const; ids.push(x); return x })
    await si('uno')
    await waitFor(() => expect(duda()).toContain('No entró «Queso azul»'))
    expect(fija('uno')).toBe(true); expect(screen.queryByTestId('ing-hecha')).toBeNull(); expect(S.vinculos).toEqual([])
    S.corta = null; await clic(screen.getByRole('button', { name: 'Mandar de nuevo' })); uuid.mockRestore()
    expect(ids).toHaveLength(1)
    expect(S.envios.map(e => e.lote)).toEqual(ids)
    expect(aviso()).toContain('«Queso azul» quedó confirmado.')
  })
  it('otra persona lo confirmó mientras miraba: no se manda y se dice', async () => {
    await abrir(); poner({ insumo_id: 'uno', producto_id: 'pdos' })
    await si('uno')
    expect(S.envios).toHaveLength(0)
    expect(aviso()).toContain('No se confirmó «Queso azul»: algo cambió mientras mirabas.')
    expect(S.vinculos.find(v => v.insumo_id === 'uno')?.producto_id).toBe('pdos')
  })
  it('no se pudo releer: no se manda nada y se dice cuál', async () => {
    await abrir(); const antes = S.base; S.base = async (fn, a) => { if (fn === 'inv_vinculos') throw new TypeError('Failed to fetch'); return antes(fn, a) }
    await si('uno'); S.base = antes
    expect(aviso()).toContain('No se confirmó «Queso azul»: probá de nuevo.'); expect(S.envios).toHaveLength(0); expect(boton1('uno')!.disabled).toBe(false)
  })
  it('entró justo en el medio: la línea avisa que quedó lo suyo y que «Deshacer» vuelve a lo anterior', async () => {
    await abrir(); S.alLigar = () => poner({ insumo_id: 'uno', producto_id: 'pdos' })
    await si('uno')
    expect(hecha('Queso azul').textContent).toContain('«Queso azul»: alguien puso otra cosa justo antes y quedó lo tuyo')
  })
})

describe('preguntas al jefe', () => {
  const Q = (x: Fila) => ({ id: 'q', area: 'cocina', tipo: 'peso_litro', estado: 'respondida', ingrediente: { id: 'tres', nombre: 'Salsa Z', unidad_base: 'g' }, producto: { id: 'ptres', nombre: 'Salsa Z' },
    respuesta: { numero: 1030 }, respondio: 'Ana P.', aparato: null, preguntado_en: '2026-12-22T10:00:00Z', respondido_en: '2026-12-22T11:00:00Z', ...x })
  it('«Que lo pese el jefe» y «Que lo diga el jefe» mandan su pregunta', async () => {
    await abrir()
    await clic(within(fila('tres')).getByRole('button', { name: 'Que lo pese el jefe' }))
    await mas('dos'); await clic(within(fila('dos')).getByRole('button', { name: 'Que lo diga el jefe' }))
    expect(S.creadas.map(c => [c.p_area, c.p_insumo, c.p_tipo, c.p_producto])).toEqual([['cocina', 'tres', 'peso_litro', 'ptres'], ['cocina', 'dos', 'con_que_producto', null]])
  })
  it('lo que contestó vuelve como sugerencia y NO se confirma solo', async () => {
    S.preguntas = [Q({})]
    await abrir()
    expect(within(screen.getByTestId('seccion-jefe')).getByTestId('ing-dijo').textContent).toBe('Lo dijo Ana P.')
    expect(S.envios).toHaveLength(0); expect(S.vinculos).toHaveLength(0)
    await si('tres')
    expect(S.envios[0].filas).toEqual([{ insumo_id: 'tres', insumo_base: 'g', destino: 'producto', sugerencia: 'jefe', pregunta_id: 'q', conversion_origen: 'jefe',
      productos: [{ producto_id: 'ptres', producto_base: 'ml', conversion: 1.03 }] }])
  })
})

/** Cualquier acción que relee la lista (acá, una pregunta sobre otra fila). */
const releer = () => clic(within(fila('tres')).getByRole('button', { name: 'Que lo pese el jefe' }))
const nota = () => screen.getByTestId('ing-nota').textContent
const buscarEn = async (id: string, boton: string, que: string, cual: RegExp) => {
  await clic(within(fila(id)).getByRole('button', { name: boton }))
  await act(async () => { fireEvent.change(within(fila(id)).getByLabelText(/Buscar producto/), { target: { value: que } }) })
  await clic(within(fila(id)).getByRole('button', { name: cual }))
}
const mandados = (id: string) => (S.envios.at(-1)!.filas.find(f => f.insumo_id === id)?.productos as Fila[] | undefined)?.map(p => p.producto_id)

describe('ronda 2 · 1: se guarda lo que se ve', () => {
  const NUEVO = { id: 'pnuevo', nombre: 'Harina blanca', unidad: 'g', unidad_base: 'g', contenido_base: 1 }
  it('la lista cambia justo al tocar «Sí» y ahora propone otro: se guarda el que se veía, no el nuevo', async () => {
    await abrir(); expect(within(fila('dos')).getByText('Harina blanca fina')).toBeTruthy()
    S.tablas.inv_productos = [...PRO, NUEVO]   // la relectura de adentro del «Sí» ya trae otra propuesta
    await si('dos'); expect(mandados('dos')).toEqual(['pdos'])
  })
  it('la lista se recarga antes del toque: la línea muestra el nuevo, avisa, y se guarda ese', async () => {
    await abrir(); S.tablas.inv_productos = [...PRO, NUEVO]; await releer()
    expect(nota()).toContain('La sugerencia cambió al releer la lista: «Harina blanca»'); expect(within(fila('dos')).getByTestId('ing-cambio')).toBeTruthy()
    expect(boton1('dos')!.getAttribute('aria-label')).toBe('Sí: Harina blanca se hace con Harina blanca')
    await si('dos'); expect(mandados('dos')).toEqual(['pnuevo'])
  })
  it('lo que eligió la persona no lo cambia una recarga', async () => {
    await abrir(); await buscarEn('dos', 'Otro producto…', 'queso', /Queso azul/); S.tablas.inv_productos = [...PRO, NUEVO]; await releer()
    await si('dos'); expect(mandados('dos')).toEqual(['puno'])
  })
  it('el producto ya no está al tocar: no se manda', async () => {
    await abrir(); S.tablas.inv_productos = [{ ...PRO[0], id: 'potro' }, ...PRO.slice(1)]
    await si('uno'); expect(S.envios).toHaveLength(0); expect(aviso()).toContain('No se confirmó «Queso azul»')
  })
})

it('ronda 2 · 2: lo que otra persona confirmó después de empezar a editar no se pisa, aunque la lista ya se haya releído', async () => {
  await abrir(); await buscarEn('dos', 'Otro producto…', 'queso', /Queso azul/)
  poner({ insumo_id: 'dos', insumo: 'Harina blanca', producto_id: 'puno', producto_base: 'ml', falta_un_dato: true, lote: 'ajeno' }); S.lotes.push({ id: 'ajeno', tipo: 'ingredientes', yo: false, ligados: 1 })
  await releer()
  expect(nota()).toContain('Otra persona cambió lo confirmado mientras mirabas: «Harina blanca»')
  expect(boton1('dos')).toBeNull(); expect(S.vinculos.find(v => v.insumo_id === 'dos')?.lote).toBe('ajeno')
})

it('ronda 2 · 3: el producto cambió de medida con el número escrito: se borra y no se manda', async () => {
  await abrir(); await escribir('tres', '1030')
  S.tablas.inv_productos = [...PRO.slice(0, 2), { ...PRO[2], unidad_base: 'ud', contenido_base: 1 }]
  await si('tres')
  expect(S.envios).toHaveLength(0)
  expect(nota()).toContain('Cambió la medida del producto: «Salsa Z»')
  expect((within(fila('tres')).getByLabelText(/¿Cuánto pesa 1 unidad/) as HTMLInputElement).value).toBe('')
})

it('ronda 2 · 4: «Otro producto…» reemplaza; «Sumar otro producto» suma', async () => {
  await abrir(); await buscarEn('uno', 'Otro producto…', 'harina', /Harina blanca fina/); await si('uno')
  expect(mandados('uno')).toEqual(['pdos'])
  cleanup(); olvidarBorradores(); S.vinculos = []
  await abrir(); await mas('uno'); await buscarEn('uno', '+ Sumar otro producto', 'harina', /Harina blanca fina/); await si('uno')
  expect(mandados('uno')).toEqual(['puno', 'pdos'])
})

it('ronda 2 · 5: «0,76» pregunta y se corrige de un toque', async () => {
  await abrir(); await clic(within(fila('uno')).getByRole('button', { name: /Se aprovecha 100 %/ }))
  await act(async () => { fireEvent.change(within(fila('uno')).getByLabelText(/Otro porcentaje/), { target: { value: '0,76' } }) })
  expect(boton1('uno')!.textContent).toBe('Confirmar así'); expect(within(fila('uno')).getByTestId('ing-poco').textContent).toContain('¿Quisiste decir 76 %?')
  await clic(within(fila('uno')).getByRole('button', { name: 'Poner 76 %' })); await si('uno')
  expect(S.envios[0].filas[0].productos).toEqual([{ producto_id: 'puno', producto_base: 'g', rendimiento: 0.76 }])
})

it('ronda 2 · 8: se perdió la respuesta y la base la había rechazado: dice cuál y por qué, y no la da por confirmada', async () => {
  await abrir(); S.rechaza = ['dos']; S.corta = 'despues'
  await si('dos')
  await waitFor(() => expect(aviso()).toContain('No se confirmó «Harina blanca».'))
  expect(aviso()).toContain('«Harina blanca»: el producto se dio de baja.'); expect(screen.queryByTestId('ing-hecha')).toBeNull(); expect(S.lotes).toHaveLength(1)
})

it('ronda 2 · 9: salir y volver no pierde lo elegido, y lo dice; otro usuario no lo ve', async () => {
  await abrir(); await escribir('tres', '1030'); cleanup()
  await abrir()
  expect(screen.getByTestId('ing-retomadas').textContent).toContain('tenés 1 ingrediente elegido sin confirmar')
  const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); expect(e.defaultPrevented).toBe(true)
  await si('tres'); expect((S.envios[0].filas[0].productos as Fila[])[0].conversion).toBe(1.03)
  cleanup(); render(<IngredientesVista rol="owner" usuario="u2" onVolver={() => {}} />); await screen.findByTestId('ing-resumen')
  expect(screen.queryByTestId('ing-retomadas')).toBeNull()
})

it('ronda 2 · 10: la respuesta nunca llega: hay un tope, dice que está comprobando y no da nada por confirmado', async () => {
  await abrir(); vi.useFakeTimers()
  try {
    S.corta = 'cuelga'; await si('uno')
    expect(boton1('uno')!.textContent).toBe('Guardando…'); expect(boton1('uno')!.disabled).toBe(true)
    S.lecturaCuelga = true   // y al comprobar, la lectura tampoco contesta
    await act(async () => { await vi.advanceTimersByTimeAsync(TOPE_ESCRIBIR_MS + 1) })
    expect(duda()).toContain('Comprobando si entró…')
    await act(async () => { await vi.advanceTimersByTimeAsync(TOPE_LEER_MS + 1) })
    expect(duda()).toContain('No llegó la respuesta'); expect(fija('uno')).toBe(true); expect(screen.queryByTestId('ing-hecha')).toBeNull(); expect(S.vinculos).toHaveLength(0)
  } finally { vi.useRealTimers() }
})

describe('ronda 3 · N2: lo que se ve en «Se aprovecha» es lo que se guarda', () => {
  const con76 = () => { poner({ insumo_id: 'uno', insumo: 'Queso azul', producto_id: 'puno', producto: 'Queso azul', rendimiento: 0.76, rendimiento_revisado: true, lote: 'viejo' }); S.lotes.push({ id: 'viejo', tipo: 'ingredientes', yo: true, ligados: 1 }); S.revisadoAntes['uno|puno'] = 0.76 }
  const cambiarA = async (que: string, cual: RegExp) => {
    await clic(within(screen.getAllByTestId('ya-ligado').find(x => /Queso azul|ins uno/.test(x.textContent!))!).getByRole('button', { name: 'Cambiar' }))
    await buscarEn('uno', 'Otro producto…', que, cual)
  }
  it('vuelve a un producto que tuvo 76 % revisado: muestra 76 %, no 100 %', async () => {
    con76(); await abrir(); await cambiarA('harina', /Harina blanca fina/); await si('uno')
    await cambiarA('queso', /Queso azul/)
    expect(within(fila('uno')).getByRole('button', { name: /^Se aprovecha/ }).textContent).toBe('Se aprovecha 76 % ✎')
    await si('uno')
    expect(S.vinculos.find(v => v.insumo_id === 'uno')).toMatchObject({ producto_id: 'puno', rendimiento: 0.76 })
    expect(hecha('Queso azul').textContent).not.toContain('lo último que se había revisado')
  })
  it('si no se puede saber, no afirma 100 %, y al confirmar dice con cuál quedó', async () => {
    S.revisadoAntes['uno|puno'] = 0.76; await abrir()
    expect(within(fila('uno')).getByRole('button', { name: /^Se aprovecha/ }).textContent).toBe('Se aprovecha 100 %, o el último que se revisó ✎')
    await si('uno'); expect(hecha('Queso azul').textContent).toContain('«Queso azul», con «x»: se aprovecha 76 %, lo último que se había revisado.')
  })
})

describe('un envío sin respuesta: fijo hasta saber si entró', () => {
  const TOPE = async (accion: () => Promise<void>) => {
    vi.useFakeTimers()
    try { S.corta = 'cuelga'; await accion(); await act(async () => { await vi.advanceTimersByTimeAsync(TOPE_ESCRIBIR_MS + 1) }) } finally { vi.useRealTimers(); S.corta = null }
  }
  const boton = (n: string) => clic(screen.getByRole('button', { name: n }))
  /** Vence el envío de «uno» (Queso azul → puno). */
  const vencer = async () => { await abrir(); await TOPE(() => si('uno')); await waitFor(() => expect(duda()).toContain('No entró «Queso azul»')) }
  const llegaTarde = () => act(async () => { await S.enCamino[0]() })
  const de = (id: string) => S.vinculos.find(v => v.insumo_id === id)?.producto_id
  const eligeB = async () => { await buscarEn('uno', 'Otro producto…', 'harina', /Harina blanca fina/) }

  it('el tope cancela el pedido; la fila queda fija, no se manda nada más y el resto se puede elegir', async () => {
    await vencer()
    const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); expect(e.defaultPrevented).toBe(true)   // F3
    expect(S.cortes.find(c => c.fn === 'inv_insumo_producto_lote')!.x.aborted).toBe(true)
    expect(fija('uno')).toBe(true)
    expect((within(fila('uno')).getByRole('button', { name: 'Otro producto…' }) as HTMLButtonElement).disabled).toBe(true)
    await buscarEn('dos', 'Otro producto…', 'queso', /Queso azul/); expect(boton1('dos')!.disabled).toBe(true); await si('dos'); expect(S.envios).toHaveLength(0)
  })
  it('viejo primero: entra tarde, «Mandar de nuevo» lo reconoce, y lo elegido para otra fila sigue ahí', async () => {
    await vencer(); await buscarEn('dos', 'Otro producto…', 'queso', /Queso azul/); await llegaTarde()
    await boton('Mandar de nuevo')
    expect(aviso()).toContain('Lo que mandaste sí llegó: «Queso azul» quedó confirmado.'); expect(S.lotes).toHaveLength(1)
    expect(within(fila('dos')).getByText('Queso azul')).toBeTruthy(); expect(boton1('dos')!.disabled).toBe(false); expect(screen.queryByTestId('envio-en-duda')).toBeNull()
  })
  it('nuevo primero: se manda lo mismo con el mismo id, y el viejo que llega después no cambia nada', async () => {
    await vencer(); await boton('Mandar de nuevo'); expect(aviso()).toContain('«Queso azul» quedó confirmado.')
    await llegaTarde()
    expect(new Set(S.envios.map(e => e.lote)).size).toBe(1); expect(S.lotes).toHaveLength(1); expect(de('uno')).toBe('puno')
  })
  it('dos cortes seguidos: sigue fijo con el mismo id', async () => {
    await vencer(); await TOPE(() => boton('Mandar de nuevo')); await waitFor(() => expect(duda()).toContain('No entró «Queso azul»'))
    await boton('Mandar de nuevo')
    expect(S.enCamino).toHaveLength(2); await act(async () => { for (const f of S.enCamino) await f() })
    expect(S.lotes).toHaveLength(1); expect(new Set(S.envios.map(e => e.lote)).size).toBe(1)
  })
  it('salir y volver: sigue fijo; si entró mientras tanto, lo cuenta', async () => {
    await vencer(); cleanup(); await abrir(); await waitFor(() => expect(duda()).toContain('No entró «Queso azul»')); expect(fija('uno')).toBe(true)
    cleanup(); await S.enCamino[0](); await abrir()
    await waitFor(() => expect(aviso()).toContain('Lo que mandaste sí llegó: «Queso azul» quedó confirmado.')); expect(screen.queryByTestId('envio-en-duda')).toBeNull()
  })
  it('no se sabe si entró: solo ofrece comprobar', async () => {
    await abrir(); S.corta = 'antes'; const antes = S.base
    S.base = async (fn, a) => { if (fn === 'inv_vinculos' && S.cortes.some(c => c.fn === 'inv_insumo_producto_lote')) throw new TypeError('Failed to fetch'); return antes(fn, a) }
    await si('uno'); S.base = antes; S.corta = null
    expect(duda()).toContain('todavía no se sabe'); expect(screen.queryByRole('button', { name: 'Cancelar el envío' })).toBeNull()
    await boton('Comprobar ahora'); expect(duda()).toContain('No entró')
  })
  it('F1 · cancelar, elegir otro y el viejo llega antes: queda lo último que se eligió', async () => {
    await vencer(); await boton('Cancelar el envío'); await eligeB(); await llegaTarde(); await si('uno')
    expect(de('uno')).toBe('pdos'); expect(hecha('Queso azul')).toBeTruthy()
  })
  it('F1 · cancelar, elegir otro, y al releer aparece el viejo: lo dice y lo elegido sigue a la vista', async () => {
    await vencer(); await boton('Cancelar el envío'); await eligeB(); await llegaTarde(); await releer()
    expect(screen.getByTestId('ing-tardio').textContent).toContain('Quedó confirmado: «Queso azul»')
    expect(within(fila('uno')).getByText('Harina blanca fina')).toBeTruthy(); expect(screen.queryByTestId('ing-nota')).toBeNull()
    await clic(within(screen.getByTestId('ing-tardio')).getByRole('button', { name: 'Deshacer' }))
    expect(within(fila('uno')).getByText('Harina blanca fina')).toBeTruthy(); expect(boton1('uno')!.textContent).toBe('Confirmar')
  })
  it('cancelar, confirmar otro y el viejo llega después: dice que quedó encima y ofrece «Deshacer»', async () => {
    await vencer(); await boton('Cancelar el envío'); await eligeB(); await si('uno'); expect(de('uno')).toBe('pdos')
    await llegaTarde(); expect(de('uno')).toBe('puno'); await releer()
    expect(screen.getByTestId('ing-tardio').textContent).toContain('Quedó confirmado: «Queso azul»')
    expect(within(screen.getByTestId('ing-tardio')).getByRole('button', { name: 'Deshacer' })).toBeTruthy()
  })
  it('cancelar, confirmar otro y el viejo llega después: la pantalla se entera sola', async () => {
    await vencer(); vi.useFakeTimers()
    try {
      await boton('Cancelar el envío'); await eligeB(); await si('uno'); await llegaTarde()
      expect(screen.queryByTestId('ing-tardio')).toBeNull()
      await act(async () => { await vi.advanceTimersByTimeAsync(VIGILAR_CADA_MS + 1) })
      expect(screen.getByTestId('ing-tardio').textContent).toContain('Quedó confirmado: «Queso azul»'); expect(screen.queryByTestId('ing-aviso')).toBeNull()
    } finally { vi.useRealTimers() }
  })
  it('entró, y otra persona lo cambió antes de comprobar: dice qué vale ahora y no ofrece deshacer lo ajeno', async () => {
    await vencer(); await llegaTarde(); S.vinculos = []
    poner({ insumo_id: 'uno', insumo: 'Queso azul', producto_id: 'pdos', producto: 'Harina blanca fina', lote: 'ajeno' }); S.lotes.push({ id: 'ajeno', tipo: 'ingredientes', yo: false, ligados: 1 })
    await boton('Mandar de nuevo')
    expect(aviso()).toContain('Ojo: ya no vale lo tuyo (abajo).')
    expect(aviso()).toContain('«Queso azul»: se confirmó, pero después otra persona lo cambió. Ahora vale: «Harina blanca fina».')
    expect(within(screen.getByTestId('ing-aviso')).queryByRole('button', { name: 'Deshacer' })).toBeNull()
  })

  describe('cerrar la app', () => {
    const cerrarLaApp = () => { cleanup(); olvidarBorradores() }
    const anotados = () => Object.keys(localStorage).filter(k => k.startsWith('satori.envio|'))
    const deOtraPestana = (lote: string, id: string) => anotarEnvio('ingredientes', 'u1', 'L', lote, Date.now() + 1, { filas: [{ insumo_id: id, insumo_base: 'g', destino: 'no_se_compra', sugerencia: 'manual' }], ediciones: [], visto: [] })
    it('se anota ANTES de mandar, por persona y local y sin nombres; con la respuesta se borra', async () => {
      await abrir(); let al: string[] = []; let que = ''
      S.alLigar = () => { al = anotados(); que = localStorage.getItem(al[0]) ?? '' }
      await si('uno')
      expect(al).toEqual([`satori.envio|ingredientes|u1|L|${S.envios[0].lote}`]); expect(que).toContain('"uno"'); expect(que).not.toMatch(/queso|harina|plato/i)
      expect(hecha('Queso azul')).toBeTruthy(); expect(anotados()).toEqual([])
    })
    it('al volver, la fila está fija con lo que se mandó, se comprueba sola y se manda lo mismo con el mismo id', async () => {
      await abrir(); await eligeB(); await clic(within(fila('uno')).getByRole('button', { name: /^Se aprovecha/ })); await clic(within(fila('uno')).getByRole('button', { name: '80 %' }))
      await TOPE(() => si('uno')); await waitFor(() => expect(duda()).toContain('No entró'))
      cerrarLaApp(); await abrir(); await waitFor(() => expect(duda()).toContain('No entró «Queso azul»'))
      expect([fija('uno'), boton1('dos')!.disabled]).toEqual([true, true])
      expect(within(fila('uno')).getByText('Harina blanca fina')).toBeTruthy(); expect(fila('uno').textContent).toContain('Se aprovecha 80 %')
      await boton('Mandar de nuevo'); expect(S.envios[0].filas[0].productos).toEqual([{ producto_id: 'pdos', producto_base: 'g', rendimiento: 0.8 }])
      await llegaTarde(); expect(S.lotes).toHaveLength(1); expect(new Set(S.envios.map(e => e.lote)).size).toBe(1); expect(anotados()).toEqual([])
    })
    it('si entró con la app cerrada, lo dice al volver', async () => {
      await vencer(); cerrarLaApp(); await S.enCamino[0](); await abrir()
      await waitFor(() => expect(aviso()).toContain('Lo que mandaste sí llegó: «Queso azul» quedó confirmado.')); expect(screen.queryByTestId('ing-nota')).toBeNull()
    })
    it('cerrar, volver, cancelar, confirmar otro y el viejo lo pisa con la app cerrada: lo dice, y «Entendido» lo saca', async () => {
      await vencer(); cerrarLaApp(); await abrir(); await waitFor(() => expect(duda()).toContain('No entró'))
      await boton('Cancelar el envío'); await eligeB(); await si('uno'); expect(de('uno')).toBe('pdos')
      cerrarLaApp(); await S.enCamino[0](); await abrir()
      expect(screen.getByTestId('ing-tardio').textContent).toContain('Quedó confirmado: «Queso azul»')
      await boton('Entendido'); cerrarLaApp(); await abrir(); expect(screen.queryByTestId('ing-tardio')).toBeNull()
    })
    it('otra persona confirmó lo mismo con la app cerrada: no se manda encima', async () => {
      await vencer(); cerrarLaApp(); poner({ insumo_id: 'uno', insumo: 'Queso azul', producto_id: 'pdos', lote: 'ajeno' })
      await abrir(); await waitFor(() => expect(duda()).toContain('No entró')); await boton('Mandar de nuevo')
      expect(aviso()).toContain('No se mandó de nuevo: mientras tanto cambió «Queso azul»'); expect(S.envios).toHaveLength(0)
    })
    it('cambio de uno ya confirmado: al volver y cancelar, lo elegido sigue a la vista', async () => {
      poner({ insumo_id: 'uno', insumo: 'Queso azul', producto_id: 'puno', producto: 'Queso azul' }); await abrir()
      await clic(within(screen.getByTestId('ya-ligados')).getByRole('button', { name: 'Cambiar' })); await eligeB()
      await TOPE(() => si('uno')); await waitFor(() => expect(duda()).toContain('No entró'))
      cerrarLaApp(); await abrir(); await waitFor(() => expect(duda()).toContain('No entró')); await boton('Cancelar el envío')
      expect(screen.queryByTestId('ing-nota')).toBeNull(); expect(within(fila('uno')).getByText('Harina blanca fina')).toBeTruthy(); expect(boton1('uno')!.disabled).toBe(false)
    })
    it('entra otra cuenta: no ve la duda ajena ni la borra; al volver la primera, sigue', async () => {
      await vencer(); const antes = anotados(); cleanup()
      render(<IngredientesVista rol="owner" usuario="u2" onVolver={() => {}} />); await screen.findByTestId('ing-resumen')
      expect(screen.queryByTestId('envio-en-duda')).toBeNull(); expect(fija('uno')).toBe(false); await buscarEn('uno', 'Otro producto…', 'harina', /Harina blanca fina/); cleanup()
      await abrir(); await waitFor(() => expect(duda()).toContain('No entró')); expect(anotados()).toEqual(antes)
    })
    it('dos pestañas: resolver lo de una no borra lo de la otra; al volver con dos, quedan fijas las dos y se resuelven de a una', async () => {
      await vencer(); deOtraPestana('otra', 'dos'); await boton('Mandar de nuevo'); expect(anotados()).toEqual(['satori.envio|ingredientes|u1|L|otra'])
      deOtraPestana('tercera', 'tres'); cerrarLaApp(); await abrir(); await waitFor(() => expect(duda()).toContain('No entró'))
      expect([fija('dos'), fija('tres')]).toEqual([true, true])
      await boton('Cancelar el envío'); expect([fija('dos'), fija('tres')]).toEqual([false, true])
      expect(duda()).toContain('todavía no se sabe')   // de la segunda no se comprobó nada: no dice «no entró»
    })
  })
  it('mientras estaba en duda otra persona confirmó lo mismo: no se manda de nuevo encima', async () => {
    await vencer(); poner({ insumo_id: 'uno', insumo: 'Queso azul', producto_id: 'pdos', lote: 'ajeno' }); S.lotes.push({ id: 'ajeno', tipo: 'ingredientes', yo: false, ligados: 1 })
    await boton('Mandar de nuevo')
    expect(aviso()).toContain('No se mandó de nuevo: mientras tanto cambió «Queso azul»'); expect(de('uno')).toBe('pdos')
    await boton('Cancelar el envío'); expect(nota()).toContain('Otra persona cambió lo confirmado mientras mirabas: «Queso azul»')
  })
  it('F2 · escribió 80 %: no dice que sea «lo último que se había revisado»', async () => {
    S.revisadoAntes['uno|puno'] = 0.76; await abrir()
    await clic(within(fila('uno')).getByRole('button', { name: /^Se aprovecha/ })); await clic(within(fila('uno')).getByRole('button', { name: '80 %' }))
    await TOPE(() => si('uno')); await waitFor(() => expect(duda()).toContain('No entró')); await boton('Mandar de nuevo')
    expect(S.vinculos.find(v => v.insumo_id === 'uno')!.rendimiento).toBe(0.8); expect(aviso()).not.toContain('lo último que se había revisado')
  })
})

describe('ronda 3 · N3: avisos que no son ciertos', () => {
  it('lo que confirmó uno mismo desde otra ventana no es de «otra persona»; lo que no se sabe, tampoco', async () => {
    await abrir(); await buscarEn('dos', 'Otro producto…', 'queso', /Queso azul/)
    poner({ insumo_id: 'dos', insumo: 'Harina blanca', producto_id: 'pdos', lote: 'mio' }); S.lotes.push({ id: 'mio', tipo: 'ingredientes', yo: true, ligados: 1 })
    await releer()
    expect(nota()).toContain('Ya lo habías confirmado vos, en otro envío o en otra ventana: «Harina blanca»'); expect(nota()).not.toContain('Otra persona')
  })
  it('se confirmó y falló la relectura: sigue en duda y al comprobar no lo toma por ajeno', async () => {
    await abrir()
    const antes = S.base; let ligado = false
    S.base = async (fn, a) => { if (fn === 'inv_vinculos' && ligado) throw new TypeError('Failed to fetch'); if (fn === 'inv_insumo_producto_lote') ligado = true; return antes(fn, a) }
    await si('uno')
    expect(aviso()).toContain('«Queso azul» quedó confirmado. Falta releer la lista: hasta entonces queda fijo.')
    expect(screen.queryByTestId('envio-en-duda')).toBeNull(); expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull()   // un solo cartel
    await clic(screen.getByRole('button', { name: 'Releer la lista' }))   // vuelve a fallar: no pasa a «no se sabe si entraron»
    expect(aviso()).toContain('Falta releer la lista'); expect(screen.queryByTestId('envio-en-duda')).toBeNull(); expect(fija('uno')).toBe(true)
    S.base = antes; await clic(screen.getByRole('button', { name: 'Releer la lista' }))
    await waitFor(() => expect(aviso()).toContain('Lo que mandaste sí llegó'))
    expect(screen.queryByTestId('ing-nota')).toBeNull()
  })
  it('salir mientras guarda y volver: «sí llegó» sin «1 ingrediente elegido sin confirmar»', async () => {
    await abrir()
    S.corta = 'cuelga'; await si('uno'); cleanup(); S.corta = null
    await abrir(); await waitFor(() => expect(duda()).toContain('No entró'))   // todavía no se sabe: tampoco dice «sin mandar»
    expect(screen.queryByTestId('ing-retomadas')).toBeNull(); cleanup(); await S.enCamino[0]()
    await abrir(); await waitFor(() => expect(aviso()).toContain('Lo que mandaste sí llegó: «Queso azul» quedó confirmado.'))
    expect(screen.queryByTestId('ing-retomadas')).toBeNull()
  })
})

it('ronda 3 · N4: arranca en el local que venía de «Pendientes»; uno que no es suyo no vale', async () => {
  S.locales = ['L', 'M']; S.tablas.locations = [{ id: 'L', name: 'Local L', is_active: true }, { id: 'M', name: 'Local M', is_active: true }]
  const volver = vi.fn(); render(<IngredientesVista rol="owner" usuario="u1" localInicial="M" onVolver={volver} />); await screen.findByTestId('ing-resumen')
  expect(screen.getByRole('button', { name: 'Local M' }).getAttribute('aria-pressed')).toBe('true')
  await clic(screen.getByRole('button', { name: '← Pendientes' })); expect(volver).toHaveBeenCalledWith('M')
  cleanup(); render(<IngredientesVista rol="owner" usuario="u1" localInicial="ajeno" onVolver={volver} />)
  expect(await screen.findByText(/^Elegí el local/)).toBeTruthy()
})

it('uno ya confirmado se cambia sin perder lo guardado del otro producto', async () => {
  poner({ insumo_id: 'uno', insumo: 'Queso azul', producto_id: 'puno', producto: 'Queso azul', rendimiento: 0.8, rendimiento_revisado: true })
  await abrir()
  await clic(within(screen.getByTestId('ya-ligados')).getByRole('button', { name: 'Cambiar' }))
  expect(within(screen.getByTestId('seccion-cambiar')).getByRole('button', { name: /Se aprovecha 80 %/ })).toBeTruthy()
  await clic(within(fila('uno')).getByRole('button', { name: '+ Sumar otro producto' }))
  await act(async () => { fireEvent.change(within(fila('uno')).getByLabelText(/Buscar producto/), { target: { value: 'harina' } }) })
  await clic(within(fila('uno')).getByRole('button', { name: /Harina blanca fina/ }))
  await si('uno')
  expect(S.envios[0].filas[0]).toMatchObject({ insumo_id: 'uno', productos: [{ producto_id: 'puno' }, { producto_id: 'pdos' }] })
})
