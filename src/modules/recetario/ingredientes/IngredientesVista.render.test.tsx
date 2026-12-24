// @vitest-environment happy-dom
// «Ligar ingredientes» (Recetario PR 8) en pantalla, con el cliente real y un doble de supabase que se porta como la 298: un
// lote repetido contesta «repetido», deshacer no pisa lo que cambió después, el manager no cambia el aprovechamiento.
// Datos ficticios (repo público).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

type Fila = Record<string, unknown>
const S = vi.hoisted(() => ({
  tablas: {} as Record<string, Record<string, unknown>[]>, vinculos: [] as Record<string, unknown>[], lotes: [] as Record<string, unknown>[], preguntas: [] as Record<string, unknown>[],
  resultados: new Map<string, unknown>(), envios: [] as { lote: string; filas: Record<string, unknown>[] }[], creadas: [] as Record<string, unknown>[], corta: null as null | 'antes' | 'despues' | 'cuelga', rechaza: [] as string[], lecturaCuelga: false, locales: ['L'] as string[], revisadoAntes: {} as Record<string, number>,
  enCamino: [] as (() => unknown)[], cortes: [] as { fn: string; x: AbortSignal }[], base: (async () => {}) as (fn: string, a: Record<string, unknown>) => Promise<unknown>, alLigar: null as null | (() => void), quedaron: [] as unknown[],
}))
const poner = (x: Fila) => S.vinculos.push({ id: `v${S.vinculos.length}-${Math.random()}`, insumo: 'x', insumo_base: 'g', destino: 'producto', producto_base: 'g', rendimiento: 1, rendimiento_revisado: false,
  conversion: null, conversion_origen: null, falta_un_dato: false, cambio_de_medida: false, desde: null, en: '2026-12-22T10:00:00Z', ...x })
vi.mock('../../../shared/api/supabase', () => ({ supabase: {
  from: (t: string) => { const q: Record<string, unknown> = {}; for (const m of ['select', 'eq', 'gte', 'is', 'order']) q[m] = () => q; q.range = async () => ({ data: S.tablas[t] ?? [], error: null }); q.then = (f: (x: unknown) => unknown) => Promise.resolve({ data: S.tablas[t] ?? [], error: null }).then(f); return q },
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
    if (fn === 'inv_receta_lote_deshacer') { S.lotes = S.lotes.filter(l => l.id !== a.p_lote); return ok({ lote: a.p_lote, tipo: 'ingredientes', deshechos: 2 - S.quedaron.length, quedaron: S.quedaron, ya_deshecho: false }) }
    if (fn !== 'inv_insumo_producto_lote') throw new Error(fn)
    if (S.corta === 'antes') throw new TypeError('Failed to fetch')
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
import IngredientesVista, { VIGILAR_CADA_MS } from './IngredientesVista'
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
const abrir = async (rol = 'owner') => { render(<IngredientesVista rol={rol} usuario="u1" />); await screen.findByTestId('ing-resumen') }
const fila = (id: string) => screen.getAllByTestId('ing-fila').find(f => f.dataset.insumo === id)!
const marca = (id: string) => within(fila(id)).getByLabelText(/^Marcar /) as HTMLInputElement
const clic = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el) }) }
const ligar = () => clic(screen.getByTestId('ligar-marcados'))
const escribir = async (id: string, v: string) => { await act(async () => { fireEvent.change(within(fila(id)).getByLabelText(/¿Cuánto pesa 1 litro/), { target: { value: v } }) }) }
const duda = () => screen.getByTestId('envio-en-duda').textContent
const aviso = () => screen.getByTestId('ing-aviso').textContent

describe('ligar', () => {
  it('viene marcado solo el mismo nombre con la misma medida; «Sí» suma el parecido; un lote y «Deshacer»', async () => {
    await abrir()
    expect([marca('uno').checked, marca('dos').checked, marca('tres').checked]).toEqual([true, false, false])
    await clic(within(fila('dos')).getByRole('button', { name: 'Sí' }))
    await ligar()
    expect(S.envios).toHaveLength(1)
    expect(S.envios[0].filas).toEqual([
      { insumo_id: 'dos', insumo_base: 'g', destino: 'producto', sugerencia: 'se_parece', productos: [{ producto_id: 'pdos', producto_base: 'g' }] },
      { insumo_id: 'uno', insumo_base: 'g', destino: 'producto', sugerencia: 'mismo_nombre', productos: [{ producto_id: 'puno', producto_base: 'g' }] }])
    expect(aviso()).toContain('2 ingredientes ligados.')
    S.quedaron = [{ i: 1, motivo: 'cambio_despues' }]
    await clic(within(screen.getByTestId('ing-aviso')).getByRole('button', { name: 'Deshacer' }))
    expect(aviso()).toBe('1 deshecho; 1 quedó como estaba («Harina blanca»: alguien lo cambió después).')
  })
  it('el resultado se trae a la vista (el botón está abajo y el aviso arriba)', async () => {
    const ver = vi.spyOn(Element.prototype, 'scrollIntoView')
    await abrir(); expect(ver).not.toHaveBeenCalled()
    await ligar(); expect(ver.mock.contexts).toContain(screen.getByTestId('ing-aviso').parentElement); ver.mockRestore()
  })
  it('doble toque en «Ligar»: un solo lote', async () => {
    await abrir()
    const b = screen.getByTestId('ligar-marcados')
    await act(async () => { fireEvent.click(b); fireEvent.click(b) })
    await waitFor(() => expect(aviso()).toContain('1 ingrediente ligado'))
    expect(S.envios).toHaveLength(1)
  })
  it('la conversión: el eco cambia con el número; un número raro desmarca; sin número se liga sin conversión', async () => {
    await abrir()
    await escribir('tres', '1030')
    expect(within(fila('tres')).getByTestId('ing-eco').textContent).toBe('Así queda: 20 g de la ficha «Plato A» son 19 ml del producto ya limpio.')
    await clic(within(fila('tres')).getByRole('button', { name: 'Listo' }))
    expect(marca('tres').checked).toBe(true)
    await escribir('tres', '103')
    expect(within(fila('tres')).getByTestId('ing-eco').textContent).toContain('son 194 ml')
    expect(within(fila('tres')).getByTestId('ing-raro')).toBeTruthy()
    expect(marca('tres').checked).toBe(false)
    await escribir('tres', '')
    expect(within(fila('tres')).getByTestId('ing-falta-dato')).toBeTruthy()
    await clic(marca('tres')); await clic(marca('uno')); await ligar()
    expect(S.envios[0].filas[0]).toMatchObject({ insumo_id: 'tres', productos: [{ producto_id: 'ptres', producto_base: 'ml' }] })
    expect((S.envios[0].filas[0].productos as Fila[])[0]).not.toHaveProperty('conversion')
    expect(within(screen.getByTestId('seccion-falta')).getByTestId('ing-fila').dataset.insumo).toBe('tres')
  })
  it('«se aprovecha»: el dueño lo cambia; 0 o más de 100 no se manda; el manager solo lo lee', async () => {
    await abrir()
    await clic(within(fila('uno')).getByRole('button', { name: /Se aprovecha 100 %/ }))
    const otro = within(fila('uno')).getByLabelText(/Otro porcentaje/)
    for (const mal of ['0', '120']) {
      await act(async () => { fireEvent.change(otro, { target: { value: mal } }) })
      expect(within(fila('uno')).getAllByRole('alert').length, mal).toBeGreaterThan(0)
      expect(marca('uno').checked, mal).toBe(false)
    }
    await act(async () => { fireEvent.change(otro, { target: { value: '76' } }) })
    await clic(marca('uno')); await ligar()
    expect(S.envios[0].filas[0].productos).toEqual([{ producto_id: 'puno', producto_base: 'g', rendimiento: 0.76 }])
    cleanup(); S.vinculos = []; olvidarBorradores()
    await abrir('manager')
    expect(within(fila('uno')).getByTestId('aprovecha-gris').textContent).toBe('Se aprovecha 100 %, o el último que se revisó · lo carga el contador')
    expect(within(fila('uno')).queryByRole('button', { name: /Se aprovecha/ })).toBeNull()
  })
})

describe('un corte o dos personas a la vez', () => {
  it('se perdió la respuesta: mira si entró, lo dice y no liga de nuevo', async () => {
    await abrir(); S.corta = 'despues'
    await ligar()
    await waitFor(() => expect(aviso()).toContain('Lo que mandaste sí llegó: 1 ingrediente ligado.'))
    // se repite el MISMO id para saber qué pasó con cada una: la base no liga de nuevo
    expect(new Set(S.envios.map(e => e.lote)).size).toBe(1); expect(S.lotes).toHaveLength(1)
  })
  it('no llegó a la base: lo dice, no da nada por ligado, y el reintento va con el mismo id', async () => {
    await abrir(); S.corta = 'antes'
    const ids: string[] = []; const uuid = vi.spyOn(crypto, 'randomUUID').mockImplementation(() => { const x = `00000000-0000-4000-8000-00000000000${ids.length}` as const; ids.push(x); return x })
    await ligar()
    await waitFor(() => expect(duda()).toContain('No entró el que mandaste'))
    expect(marca('uno').checked).toBe(true)
    S.corta = null; await clic(screen.getByRole('button', { name: 'Mandar de nuevo' })); uuid.mockRestore()
    expect(ids).toHaveLength(1)
    expect(S.envios.map(e => e.lote)).toEqual(ids)
    expect(aviso()).toContain('1 ingrediente ligado.')
  })
  it('otra persona lo ligó mientras miraba: esa fila no se manda y se dice', async () => {
    await abrir(); await clic(within(fila('dos')).getByRole('button', { name: 'Sí' }))
    poner({ insumo_id: 'uno', producto_id: 'pdos' })
    await ligar()
    expect(S.envios[0].filas.map(f => f.insumo_id)).toEqual(['dos'])
    expect(aviso()).toContain('No se mandó, porque algo cambió mientras mirabas: «Queso azul».')
    expect(S.vinculos.find(v => v.insumo_id === 'uno')?.producto_id).toBe('pdos')
  })
  it('entró justo en el medio: avisa que quedó lo suyo y que «Deshacer» vuelve a lo anterior', async () => {
    await abrir(); S.alLigar = () => poner({ insumo_id: 'uno', producto_id: 'pdos' })
    await ligar()
    expect(aviso()).toContain('«Queso azul»: alguien ligó otra cosa justo antes y quedó lo tuyo')
  })
})

describe('preguntas al jefe', () => {
  const Q = (x: Fila) => ({ id: 'q', area: 'cocina', tipo: 'peso_litro', estado: 'respondida', ingrediente: { id: 'tres', nombre: 'Salsa Z', unidad_base: 'g' }, producto: { id: 'ptres', nombre: 'Salsa Z' },
    respuesta: { numero: 1030 }, respondio: 'Ana P.', aparato: null, preguntado_en: '2026-12-22T10:00:00Z', respondido_en: '2026-12-22T11:00:00Z', ...x })
  it('«Que lo pese el jefe» y «Que lo diga el jefe» mandan su pregunta', async () => {
    await abrir()
    await clic(within(fila('tres')).getByRole('button', { name: 'Que lo pese el jefe' }))
    await clic(within(fila('dos')).getByRole('button', { name: 'Que lo diga el jefe' }))
    expect(S.creadas.map(c => [c.p_area, c.p_insumo, c.p_tipo, c.p_producto])).toEqual([['cocina', 'tres', 'peso_litro', 'ptres'], ['cocina', 'dos', 'con_que_producto', null]])
  })
  it('lo que contestó vuelve marcado como sugerencia y NO liga solo', async () => {
    S.preguntas = [Q({})]
    await abrir()
    expect(within(screen.getByTestId('seccion-jefe')).getByTestId('ing-dijo').textContent).toBe('Lo dijo Ana P.')
    expect(marca('tres').checked).toBe(true)
    expect(S.envios).toHaveLength(0); expect(S.vinculos).toHaveLength(0)
    await clic(marca('uno')); await ligar()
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

describe('ronda 2 · 1: lo aceptado queda fijo', () => {
  it('«Sí» y después la sugerencia cambia al releer: se liga lo que se aceptó', async () => {
    await abrir(); await clic(within(fila('dos')).getByRole('button', { name: 'Sí' }))
    S.tablas.inv_productos = [...PRO, { id: 'pnuevo', nombre: 'Harina blanca', unidad: 'g', unidad_base: 'g', contenido_base: 1 }]
    await releer()
    expect(marca('dos').checked).toBe(true); expect(within(fila('dos')).getByText('Harina blanca fina')).toBeTruthy()
    await ligar(); expect(mandados('dos')).toEqual(['pdos'])
  })
  it('una marcada sola cuya sugerencia cambió al releer: se desmarca y se dice', async () => {
    await abrir(); expect(marca('uno').checked).toBe(true)
    S.tablas.inv_productos = [{ ...PRO[0], id: 'potro' }, ...PRO.slice(1)]
    await releer()
    expect(marca('uno').checked).toBe(false)
    expect(nota()).toContain('La sugerencia cambió al releer la lista: «Queso azul»'); expect(within(fila('uno')).getByTestId('ing-cambio')).toBeTruthy()
  })
  it('cambia justo al tocar «Ligar»: tampoco va', async () => {
    await abrir(); S.tablas.inv_productos = [{ ...PRO[0], id: 'potro' }, ...PRO.slice(1)]
    await ligar(); expect(S.envios).toHaveLength(0); expect(aviso()).toContain('No se ligó ninguno.')
  })
})

it('ronda 2 · 2: lo que otra persona ligó después de empezar a editar no se pisa, aunque la lista ya se haya releído', async () => {
  await abrir(); await clic(within(fila('dos')).getByRole('button', { name: 'Sí' }))
  poner({ insumo_id: 'dos', insumo: 'Harina blanca', producto_id: 'puno', producto_base: 'ml', falta_un_dato: true, lote: 'ajeno' }); S.lotes.push({ id: 'ajeno', tipo: 'ingredientes', yo: false, ligados: 1 })
  await releer()
  expect(nota()).toContain('Otra persona cambió lo ligado mientras mirabas: «Harina blanca»'); expect(marca('dos').checked).toBe(false)
  await ligar(); expect(S.envios[0].filas.map(f => f.insumo_id)).toEqual(['uno'])
  expect(S.vinculos.find(v => v.insumo_id === 'dos')?.producto_id).toBe('puno')
})

it('ronda 2 · 3: el producto cambió de medida con el número escrito: se borra, se desmarca y no se manda', async () => {
  await abrir(); await escribir('tres', '1030'); await clic(within(fila('tres')).getByRole('button', { name: 'Listo' }))
  S.tablas.inv_productos = [...PRO.slice(0, 2), { ...PRO[2], unidad_base: 'ud', contenido_base: 1 }]
  await ligar()
  expect(S.envios[0].filas.map(f => f.insumo_id)).toEqual(['uno'])
  expect(nota()).toContain('Cambió la medida del producto: «Salsa Z»'); expect(marca('tres').checked).toBe(false)
  expect((within(fila('tres')).getByLabelText(/¿Cuánto pesa 1 unidad/) as HTMLInputElement).value).toBe('')
})

it('ronda 2 · 4: «Otro…» reemplaza; «Sumar otro producto» suma', async () => {
  await abrir(); await buscarEn('uno', 'Otro…', 'harina', /Harina blanca fina/); await ligar()
  expect(mandados('uno')).toEqual(['pdos'])
  cleanup(); olvidarBorradores(); S.vinculos = []
  await abrir(); await buscarEn('uno', '+ Sumar otro producto', 'harina', /Harina blanca fina/); await ligar()
  expect(mandados('uno')).toEqual(['puno', 'pdos'])
})

it('ronda 2 · 5: «0,76» pregunta, desmarca y se corrige de un toque', async () => {
  await abrir(); await clic(within(fila('uno')).getByRole('button', { name: /Se aprovecha 100 %/ }))
  await act(async () => { fireEvent.change(within(fila('uno')).getByLabelText(/Otro porcentaje/), { target: { value: '0,76' } }) })
  expect(marca('uno').checked).toBe(false); expect(within(fila('uno')).getByTestId('ing-poco').textContent).toContain('¿Quisiste decir 76 %?')
  await clic(within(fila('uno')).getByRole('button', { name: 'Sí, 76 %' })); await clic(marca('uno')); await ligar()
  expect(S.envios[0].filas[0].productos).toEqual([{ producto_id: 'puno', producto_base: 'g', rendimiento: 0.76 }])
})

it('ronda 2 · 8: se perdió la respuesta y una fila se rechazó: dice cuál y por qué', async () => {
  await abrir(); await clic(within(fila('dos')).getByRole('button', { name: 'Sí' })); S.rechaza = ['dos']; S.corta = 'despues'
  await ligar()
  await waitFor(() => expect(aviso()).toContain('Lo que mandaste sí llegó: 1 ingrediente ligado.'))
  expect(aviso()).toContain('«Harina blanca»: el producto se dio de baja.'); expect(marca('dos').checked).toBe(false); expect(S.lotes).toHaveLength(1)
})

it('ronda 2 · 9: salir y volver no pierde lo decidido, y lo dice; otro usuario no lo ve', async () => {
  await abrir(); await escribir('tres', '1030'); await clic(within(fila('tres')).getByRole('button', { name: 'Listo' })); cleanup()
  await abrir()
  expect(screen.getByTestId('ing-retomadas').textContent).toContain('tenés 1 decisión sin mandar'); expect(marca('tres').checked).toBe(true)
  const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); expect(e.defaultPrevented).toBe(true)
  await ligar(); expect(S.envios[0].filas.map(f => f.insumo_id).sort()).toEqual(['tres', 'uno'])
  cleanup(); render(<IngredientesVista rol="owner" usuario="u2" />); await screen.findByTestId('ing-resumen')
  expect(screen.queryByTestId('ing-retomadas')).toBeNull()
})

it('ronda 2 · 10: la respuesta nunca llega: hay un tope, dice que está comprobando y no da nada por ligado', async () => {
  await abrir(); vi.useFakeTimers()
  try {
    S.corta = 'cuelga'; await ligar()
    expect(screen.getByTestId('ligar-marcados').textContent).toBe('Ligando…')
    S.lecturaCuelga = true   // y al comprobar, la lectura tampoco contesta
    await act(async () => { await vi.advanceTimersByTimeAsync(TOPE_ESCRIBIR_MS + 1) })
    expect(duda()).toContain('Comprobando si entró…')
    await act(async () => { await vi.advanceTimersByTimeAsync(TOPE_LEER_MS + 1) })
    expect(duda()).toContain('No llegó la respuesta'); expect(marca('uno').checked).toBe(true); expect(S.vinculos).toHaveLength(0)
  } finally { vi.useRealTimers() }
})

describe('ronda 3 · N2: lo que se ve en «Se aprovecha» es lo que se guarda', () => {
  const con76 = () => { poner({ insumo_id: 'uno', insumo: 'Queso azul', producto_id: 'puno', producto: 'Queso azul', rendimiento: 0.76, rendimiento_revisado: true, lote: 'viejo' }); S.lotes.push({ id: 'viejo', tipo: 'ingredientes', yo: true, ligados: 1 }); S.revisadoAntes['uno|puno'] = 0.76 }
  const cambiarA = async (que: string, cual: RegExp) => {
    await clic(within(screen.getAllByTestId('ya-ligado').find(x => /Queso azul|ins uno/.test(x.textContent!))!).getByRole('button', { name: 'Cambiar' }))
    await buscarEn('uno', 'Otro…', que, cual)
  }
  it('vuelve a un producto que tuvo 76 % revisado: muestra 76 %, no 100 %', async () => {
    con76(); await abrir(); await cambiarA('harina', /Harina blanca fina/); await clic(within(fila('uno')).getByRole('button', { name: 'Listo' })); await ligar()
    await cambiarA('queso', /Queso azul/)
    expect(within(fila('uno')).getByRole('button', { name: /^Se aprovecha/ }).textContent).toBe('Se aprovecha 76 % ✎')
    await clic(within(fila('uno')).getByRole('button', { name: 'Listo' })); await ligar()
    expect(S.vinculos.find(v => v.insumo_id === 'uno')).toMatchObject({ producto_id: 'puno', rendimiento: 0.76 })
    expect(aviso()).not.toContain('lo último que se había revisado')
  })
  it('si no se puede saber, no afirma 100 %, y al ligar dice con cuál quedó', async () => {
    S.revisadoAntes['uno|puno'] = 0.76; await abrir()
    expect(within(fila('uno')).getByRole('button', { name: /^Se aprovecha/ }).textContent).toBe('Se aprovecha 100 %, o el último que se revisó ✎')
    await ligar(); expect(aviso()).toContain('«Queso azul», con «x»: se aprovecha 76 %, lo último que se había revisado.')
  })
})

describe('un envío sin respuesta: fijo hasta saber si entró', () => {
  const TOPE = async (accion: () => Promise<void>) => {
    vi.useFakeTimers()
    try { S.corta = 'cuelga'; await accion(); await act(async () => { await vi.advanceTimersByTimeAsync(TOPE_ESCRIBIR_MS + 1) }) } finally { vi.useRealTimers(); S.corta = null }
  }
  const boton = (n: string) => clic(screen.getByRole('button', { name: n }))
  /** Vence el envío de «uno» (Queso azul → puno). */
  const vencer = async () => { await abrir(); await TOPE(ligar); await waitFor(() => expect(duda()).toContain('No entró el que mandaste')) }
  const llegaTarde = () => act(async () => { await S.enCamino[0]() })
  const de = (id: string) => S.vinculos.find(v => v.insumo_id === id)?.producto_id
  const eligeB = async () => { await buscarEn('uno', 'Otro…', 'harina', /Harina blanca fina/) }

  it('el tope cancela el pedido; la fila queda fija, no se manda nada más y el resto se puede elegir', async () => {
    await vencer()
    const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); expect(e.defaultPrevented).toBe(true)   // F3
    expect(S.cortes.find(c => c.fn === 'inv_insumo_producto_lote')!.x.aborted).toBe(true)
    expect(marca('uno').disabled).toBe(true); expect(within(fila('uno')).getByTestId('ing-fija')).toBeTruthy()
    expect((within(fila('uno')).getByRole('button', { name: 'Otro…' }) as HTMLButtonElement).disabled).toBe(true)
    await clic(within(fila('dos')).getByRole('button', { name: 'Sí' })); expect(marca('dos').checked).toBe(true)
    expect((screen.getByTestId('ligar-marcados') as HTMLButtonElement).disabled).toBe(true)
  })
  it('viejo primero: entra tarde, «Mandar de nuevo» lo reconoce, y lo elegido para otra fila sigue ahí', async () => {
    await vencer(); await clic(within(fila('dos')).getByRole('button', { name: 'Sí' })); await llegaTarde()
    await boton('Mandar de nuevo')
    expect(aviso()).toContain('Lo que mandaste sí llegó: 1 ingrediente ligado.'); expect(S.lotes).toHaveLength(1)
    expect(marca('dos').checked).toBe(true); expect(screen.queryByTestId('envio-en-duda')).toBeNull()
  })
  it('nuevo primero: se manda lo mismo con el mismo id, y el viejo que llega después no cambia nada', async () => {
    await vencer(); await boton('Mandar de nuevo'); expect(aviso()).toContain('1 ingrediente ligado.')
    await llegaTarde()
    expect(new Set(S.envios.map(e => e.lote)).size).toBe(1); expect(S.lotes).toHaveLength(1); expect(de('uno')).toBe('puno')
  })
  it('dos cortes seguidos: sigue fijo con el mismo id', async () => {
    await vencer(); await TOPE(() => boton('Mandar de nuevo')); await waitFor(() => expect(duda()).toContain('No entró el que mandaste'))
    await boton('Mandar de nuevo')
    expect(S.enCamino).toHaveLength(2); await act(async () => { for (const f of S.enCamino) await f() })
    expect(S.lotes).toHaveLength(1); expect(new Set(S.envios.map(e => e.lote)).size).toBe(1)
  })
  it('salir y volver: sigue fijo; si entró mientras tanto, lo cuenta', async () => {
    await vencer(); cleanup(); await abrir(); await waitFor(() => expect(duda()).toContain('No entró el que mandaste')); expect(marca('uno').disabled).toBe(true)
    cleanup(); await S.enCamino[0](); await abrir()
    await waitFor(() => expect(aviso()).toContain('Lo que mandaste sí llegó: 1 ingrediente ligado.')); expect(screen.queryByTestId('envio-en-duda')).toBeNull()
  })
  it('no se sabe si entró: solo ofrece comprobar', async () => {
    await abrir(); S.corta = 'antes'; const antes = S.base
    S.base = async (fn, a) => { if (fn === 'inv_vinculos' && S.cortes.some(c => c.fn === 'inv_insumo_producto_lote')) throw new TypeError('Failed to fetch'); return antes(fn, a) }
    await ligar(); S.base = antes; S.corta = null
    expect(duda()).toContain('todavía no se sabe'); expect(screen.queryByRole('button', { name: 'Cancelar el envío' })).toBeNull()
    await boton('Comprobar ahora'); expect(duda()).toContain('No entró')
  })
  it('F1 · cancelar, elegir otro y el viejo llega antes: queda lo último que se eligió', async () => {
    await vencer(); await boton('Cancelar el envío'); await eligeB(); await llegaTarde(); await ligar()
    expect(de('uno')).toBe('pdos'); expect(aviso()).toContain('1 ingrediente ligado.')
  })
  it('F1 · cancelar, elegir otro, y al releer aparece el viejo: lo dice y lo elegido sigue marcado, a la vista', async () => {
    await vencer(); await boton('Cancelar el envío'); await eligeB(); await llegaTarde(); await releer()
    expect(screen.getByTestId('ing-tardio').textContent).toContain('Quedó ligado: «Queso azul»')
    expect(marca('uno').checked).toBe(true); expect(within(fila('uno')).getByText('Harina blanca fina')).toBeTruthy(); expect(screen.queryByTestId('ing-nota')).toBeNull()
    await clic(within(screen.getByTestId('ing-tardio')).getByRole('button', { name: 'Deshacer' }))
    expect(marca('uno').checked).toBe(true)
  })
  it('cancelar, ligar otro y el viejo llega después: dice que quedó encima y ofrece «Deshacer»', async () => {
    await vencer(); await boton('Cancelar el envío'); await eligeB(); await ligar(); expect(de('uno')).toBe('pdos')
    await llegaTarde(); expect(de('uno')).toBe('puno'); await releer()
    expect(screen.getByTestId('ing-tardio').textContent).toContain('Quedó ligado: «Queso azul»')
    expect(within(screen.getByTestId('ing-tardio')).getByRole('button', { name: 'Deshacer' })).toBeTruthy()
  })
  it('cancelar, ligar otro y el viejo llega después: la pantalla se entera sola', async () => {
    await vencer(); vi.useFakeTimers()
    try {
      await boton('Cancelar el envío'); await eligeB(); await ligar(); await llegaTarde()
      expect(screen.queryByTestId('ing-tardio')).toBeNull()
      await act(async () => { await vi.advanceTimersByTimeAsync(VIGILAR_CADA_MS + 1) })
      expect(screen.getByTestId('ing-tardio').textContent).toContain('Quedó ligado: «Queso azul»'); expect(screen.queryByTestId('ing-aviso')).toBeNull()
    } finally { vi.useRealTimers() }
  })
  it('en plural: «No entraron los 2…»', async () => {
    await abrir(); await clic(within(fila('dos')).getByRole('button', { name: 'Sí' })); await TOPE(ligar)
    await waitFor(() => expect(duda()).toContain('No entraron los 2 que mandaste. Mandalos de nuevo'))
  })
  it('entró, y otra persona lo cambió antes de comprobar: dice qué vale ahora y no ofrece deshacer lo ajeno', async () => {
    await vencer(); await llegaTarde(); S.vinculos = []
    poner({ insumo_id: 'uno', insumo: 'Queso azul', producto_id: 'pdos', producto: 'Harina blanca fina', lote: 'ajeno' }); S.lotes.push({ id: 'ajeno', tipo: 'ingredientes', yo: false, ligados: 1 })
    await boton('Mandar de nuevo')
    expect(aviso()).toContain('Ojo: ya no vale lo tuyo (abajo).')
    expect(aviso()).toContain('«Queso azul»: se ligó, pero después otra persona lo cambió. Ahora vale: «Harina blanca fina».')
    expect(within(screen.getByTestId('ing-aviso')).queryByRole('button', { name: 'Deshacer' })).toBeNull()
  })

  describe('cerrar la app', () => {
    const cerrarLaApp = () => { cleanup(); olvidarBorradores() }
    const anotados = () => Object.keys(localStorage).filter(k => k.startsWith('satori.envio|'))
    const deOtraPestana = (lote: string, id: string) => anotarEnvio('ingredientes', 'u1', 'L', lote, Date.now() + 1, { filas: [{ insumo_id: id, insumo_base: 'g', destino: 'no_se_compra', sugerencia: 'manual' }], ediciones: [], visto: [] })
    it('se anota ANTES de mandar, por persona y local y sin nombres; con la respuesta se borra', async () => {
      await abrir(); let al: string[] = []; let que = ''
      S.alLigar = () => { al = anotados(); que = localStorage.getItem(al[0]) ?? '' }
      await ligar()
      expect(al).toEqual([`satori.envio|ingredientes|u1|L|${S.envios[0].lote}`]); expect(que).toContain('"uno"'); expect(que).not.toMatch(/queso|harina|plato/i)
      expect(aviso()).toContain('1 ingrediente ligado.'); expect(anotados()).toEqual([])
    })
    it('al volver, la fila está fija con lo que se mandó, se comprueba sola y se manda lo mismo con el mismo id', async () => {
      await abrir(); await eligeB(); await clic(within(fila('uno')).getByRole('button', { name: /^Se aprovecha/ })); await clic(within(fila('uno')).getByRole('button', { name: '80 %' }))
      await TOPE(ligar); await waitFor(() => expect(duda()).toContain('No entró'))
      cerrarLaApp(); await abrir(); await waitFor(() => expect(duda()).toContain('No entró el que mandaste'))
      expect([marca('uno').disabled, marca('uno').checked, (screen.getByTestId('ligar-marcados') as HTMLButtonElement).disabled]).toEqual([true, true, true])
      expect(within(fila('uno')).getByText('Harina blanca fina')).toBeTruthy(); expect(fila('uno').textContent).toContain('Se aprovecha 80 %')
      await boton('Mandar de nuevo'); expect(S.envios[0].filas[0].productos).toEqual([{ producto_id: 'pdos', producto_base: 'g', rendimiento: 0.8 }])
      await llegaTarde(); expect(S.lotes).toHaveLength(1); expect(new Set(S.envios.map(e => e.lote)).size).toBe(1); expect(anotados()).toEqual([])
    })
    it('si entró con la app cerrada, lo dice al volver', async () => {
      await vencer(); cerrarLaApp(); await S.enCamino[0](); await abrir()
      await waitFor(() => expect(aviso()).toContain('Lo que mandaste sí llegó: 1 ingrediente ligado.')); expect(screen.queryByTestId('ing-nota')).toBeNull()
    })
    it('cerrar, volver, cancelar, ligar otro y el viejo lo pisa con la app cerrada: lo dice, y «Entendido» lo saca', async () => {
      await vencer(); cerrarLaApp(); await abrir(); await waitFor(() => expect(duda()).toContain('No entró'))
      await boton('Cancelar el envío'); await eligeB(); await ligar(); expect(de('uno')).toBe('pdos')
      cerrarLaApp(); await S.enCamino[0](); await abrir()
      expect(screen.getByTestId('ing-tardio').textContent).toContain('Quedó ligado: «Queso azul»')
      await boton('Entendido'); cerrarLaApp(); await abrir(); expect(screen.queryByTestId('ing-tardio')).toBeNull()
    })
    it('otra persona ligó lo mismo con la app cerrada: no se manda encima', async () => {
      await vencer(); cerrarLaApp(); poner({ insumo_id: 'uno', insumo: 'Queso azul', producto_id: 'pdos', lote: 'ajeno' })
      await abrir(); await waitFor(() => expect(duda()).toContain('No entró')); await boton('Mandar de nuevo')
      expect(aviso()).toContain('No se mandó de nuevo: mientras tanto cambió «Queso azul»'); expect(S.envios).toHaveLength(0)
    })
    it('cambio de uno ya ligado: al volver y cancelar, lo elegido sigue a la vista', async () => {
      poner({ insumo_id: 'uno', insumo: 'Queso azul', producto_id: 'puno', producto: 'Queso azul' }); await abrir()
      await clic(within(screen.getByTestId('ya-ligados')).getByRole('button', { name: 'Cambiar' })); await eligeB(); await clic(within(fila('uno')).getByRole('button', { name: 'Listo' }))
      await TOPE(ligar); await waitFor(() => expect(duda()).toContain('No entró'))
      cerrarLaApp(); await abrir(); await waitFor(() => expect(duda()).toContain('No entró')); await boton('Cancelar el envío')
      expect(screen.queryByTestId('ing-nota')).toBeNull(); expect(marca('uno').checked).toBe(true); expect(within(fila('uno')).getByText('Harina blanca fina')).toBeTruthy()
    })
    it('entra otra cuenta: no ve la duda ajena ni la borra; al volver la primera, sigue', async () => {
      await vencer(); const antes = anotados(); cleanup()
      render(<IngredientesVista rol="owner" usuario="u2" />); await screen.findByTestId('ing-resumen')
      expect(screen.queryByTestId('envio-en-duda')).toBeNull(); expect(marca('uno').disabled).toBe(false); await clic(marca('uno')); cleanup()
      await abrir(); await waitFor(() => expect(duda()).toContain('No entró')); expect(anotados()).toEqual(antes)
    })
    it('dos pestañas: resolver lo de una no borra lo de la otra; al volver con dos, quedan fijas las dos y se resuelven de a una', async () => {
      await vencer(); deOtraPestana('otra', 'dos'); await boton('Mandar de nuevo'); expect(anotados()).toEqual(['satori.envio|ingredientes|u1|L|otra'])
      deOtraPestana('tercera', 'tres'); cerrarLaApp(); await abrir(); await waitFor(() => expect(duda()).toContain('No entró'))
      expect([marca('dos').disabled, marca('tres').disabled]).toEqual([true, true])
      await boton('Cancelar el envío'); expect([marca('dos').disabled, marca('tres').disabled]).toEqual([false, true])
      expect(duda()).toContain('todavía no se sabe')   // de la segunda no se comprobó nada: no dice «no entró»
    })
  })
  it('mientras estaba en duda otra persona ligó lo mismo: no se manda de nuevo encima', async () => {
    await vencer(); poner({ insumo_id: 'uno', insumo: 'Queso azul', producto_id: 'pdos', lote: 'ajeno' }); S.lotes.push({ id: 'ajeno', tipo: 'ingredientes', yo: false, ligados: 1 })
    await boton('Mandar de nuevo')
    expect(aviso()).toContain('No se mandó de nuevo: mientras tanto cambió «Queso azul»'); expect(de('uno')).toBe('pdos')
    await boton('Cancelar el envío'); expect(nota()).toContain('Otra persona cambió lo ligado mientras mirabas: «Queso azul»')
  })
  it('F2 · escribió 80 %: no dice que sea «lo último que se había revisado»', async () => {
    S.revisadoAntes['uno|puno'] = 0.76; await abrir()
    await clic(within(fila('uno')).getByRole('button', { name: /^Se aprovecha/ })); await clic(within(fila('uno')).getByRole('button', { name: '80 %' }))
    await TOPE(ligar); await waitFor(() => expect(duda()).toContain('No entró')); await boton('Mandar de nuevo')
    expect(S.vinculos.find(v => v.insumo_id === 'uno')!.rendimiento).toBe(0.8); expect(aviso()).not.toContain('lo último que se había revisado')
  })
})

describe('ronda 3 · N3: avisos que no son ciertos', () => {
  it('lo que ligó uno mismo desde otra ventana no es de «otra persona»; lo que no se sabe, tampoco', async () => {
    await abrir(); await clic(within(fila('dos')).getByRole('button', { name: 'Sí' }))
    poner({ insumo_id: 'dos', insumo: 'Harina blanca', producto_id: 'pdos', lote: 'mio' }); S.lotes.push({ id: 'mio', tipo: 'ingredientes', yo: true, ligados: 1 })
    await releer()
    expect(nota()).toContain('Ya lo habías ligado vos, en otro envío o en otra ventana: «Harina blanca»'); expect(nota()).not.toContain('Otra persona')
  })
  it('se ligó y falló la relectura: sigue en duda y al comprobar no lo toma por ajeno', async () => {
    await abrir(); await clic(within(fila('dos')).getByRole('button', { name: 'Sí' }))
    const antes = S.base; let ligado = false
    S.base = async (fn, a) => { if (fn === 'inv_vinculos' && ligado) throw new TypeError('Failed to fetch'); if (fn === 'inv_insumo_producto_lote') ligado = true; return antes(fn, a) }
    await ligar()
    expect(aviso()).toContain('2 ingredientes ligados. Falta releer la lista: hasta entonces quedan fijos.')
    expect(screen.queryByTestId('envio-en-duda')).toBeNull(); expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull()   // un solo cartel
    await clic(screen.getByRole('button', { name: 'Releer la lista' }))   // vuelve a fallar: no pasa a «no se sabe si entraron»
    expect(aviso()).toContain('Falta releer la lista'); expect(screen.queryByTestId('envio-en-duda')).toBeNull(); expect(marca('uno').disabled).toBe(true)
    S.base = antes; await clic(screen.getByRole('button', { name: 'Releer la lista' }))
    await waitFor(() => expect(aviso()).toContain('Lo que mandaste sí llegó'))
    expect(screen.queryByTestId('ing-nota')).toBeNull()
  })
  it('salir mientras liga y volver: «sí llegó» sin «1 decisión sin mandar»', async () => {
    await abrir(); await clic(marca('uno')); await clic(within(fila('dos')).getByRole('button', { name: 'Sí' }))
    S.corta = 'cuelga'; await ligar(); cleanup(); S.corta = null
    await abrir(); await waitFor(() => expect(duda()).toContain('No entró'))   // todavía no se sabe: tampoco dice «sin mandar»
    expect(screen.queryByTestId('ing-retomadas')).toBeNull(); cleanup(); await S.enCamino[0]()
    await abrir(); await waitFor(() => expect(aviso()).toContain('Lo que mandaste sí llegó: 1 ingrediente ligado.'))
    expect(screen.queryByTestId('ing-retomadas')).toBeNull()
  })
})

it('ronda 3 · N4: arranca en el local que venía de «Salud»; uno que no es suyo no vale', async () => {
  S.locales = ['L', 'M']; S.tablas.locations = [{ id: 'L', name: 'Local L', is_active: true }, { id: 'M', name: 'Local M', is_active: true }]
  render(<IngredientesVista rol="owner" usuario="u1" localInicial="M" />); await screen.findByTestId('ing-resumen')
  expect(screen.getByRole('button', { name: 'Local M' }).getAttribute('aria-pressed')).toBe('true')
  cleanup(); render(<IngredientesVista rol="owner" usuario="u1" localInicial="ajeno" />)
  expect(await screen.findByText(/^Elegí el local/)).toBeTruthy()
})

it('un ya ligado se cambia sin perder lo guardado del otro producto', async () => {
  poner({ insumo_id: 'uno', insumo: 'Queso azul', producto_id: 'puno', producto: 'Queso azul', rendimiento: 0.8, rendimiento_revisado: true })
  await abrir()
  await clic(within(screen.getByTestId('ya-ligados')).getByRole('button', { name: 'Cambiar' }))
  expect(within(screen.getByTestId('seccion-cambiar')).getByRole('button', { name: /Se aprovecha 80 %/ })).toBeTruthy()
  await clic(within(fila('uno')).getByRole('button', { name: '+ Sumar otro producto' }))
  await act(async () => { fireEvent.change(within(fila('uno')).getByLabelText(/Buscar producto/), { target: { value: 'harina' } }) })
  await clic(within(fila('uno')).getByRole('button', { name: /Harina blanca fina/ }))
  await clic(within(fila('uno')).getByRole('button', { name: 'Listo' })); await ligar()
  expect(S.envios[0].filas[0]).toMatchObject({ insumo_id: 'uno', productos: [{ producto_id: 'puno' }, { producto_id: 'pdos' }] })
})
