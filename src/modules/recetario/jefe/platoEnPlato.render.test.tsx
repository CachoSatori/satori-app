// @vitest-environment happy-dom
// Mig 312 · un plato que lleva otros platos (combo) en «Recetas por revisar». Datos, nombres e ids ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import RecetasRevisar, { type FuenteJefe } from './RecetasRevisar'
import { buscar, conSusPlatos, contenido, lineaLista, parsearDatosJefe, revisionInicial, notaPorciones, sugerencias, type LineaRev } from './jefeLogica'
import { textoCantidad } from './revisionLocal'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ficha = (n: number, nombre: string, tipo: string, extra: object = {}) => ({
  id: ID(n), nombre, tipo, area: 'cocina', venta_pct: 50 - n, estado: 'por_revisar', fuente_version: ID(n + 100),
  lineas: [{ orden: 0, insumo_id: ID(20), insumo: 'Ingrediente uno', unidad_base: 'g', cantidad: 120, unidad: 'g' }],
  rinde: { cantidad: 1, unidad: 'porcion' }, pasos: [], cuidado: [], alergenos: null, huecos: [], afuera: [], respuestas: [], revision: null, ...extra,
})
const RESPUESTA = {
  local: 'local-ficticio', area: 'cocina', jefes: [{ id: ID(1), nombre: 'Ana P.' }],
  resumen: { fichas: 3, publicadas: 0, enviadas: 0, falta_pct: 41 },
  fichas: [
    ficha(10, 'Combo ficticio', 'plato', {
      huecos: [{ tipo: 'subreceta_no_preparacion', linea: 1, detalle: 'lleva otro plato' }],
      afuera: [{ orden: 1, texto: 'Rollo ficticio', insumo: 'Rollo ficticio', sub: null, cantidad: 1, unidad: 'ud' }],
    }),
    ficha(11, 'Rollo ficticio', 'plato'),
    ficha(12, 'Salsa ficticia', 'preparacion', { rinde: { cantidad: 500, unidad: 'ml' } }),
  ],
  insumos: [{ id: ID(20), nombre: 'Ingrediente uno', unidad_base: 'g' }],
  preparaciones: [{ id: ID(12), nombre: 'Salsa ficticia', area: 'cocina', publicada: false }],
  platos: [
    { id: ID(10), nombre: 'Combo ficticio', area: 'cocina', publicada: false, porciones: 1 },
    { id: ID(11), nombre: 'Rollo ficticio', area: 'cocina', publicada: false, porciones: 1 },
    { id: ID(14), nombre: 'Tanda ficticia', area: 'cocina', publicada: true, porciones: 4 },
    { id: ID(13), nombre: 'Bandeja ficticia', area: 'cocina', publicada: true, porciones: null },
  ],
}
const datos = () => parsearDatosJefe(RESPUESTA)!

beforeEach(() => { localStorage.clear() })
afterEach(() => { cleanup() })

function fuente() {
  const d = datos()
  return {
    modo: 'aparato' as const, quien: 'tablet', local: 'local-ficticio',
    leer: vi.fn(async (_a: string, emp: string | null) => ({ ok: true as const, data: emp ? d : { ...d, fichas: null, resumen: null }, crudo: RESPUESTA })),
    guardar: vi.fn(async (...x: [string, string | null, string, string, string, unknown, string | null]) => ({ ok: true as const, data: { ok: true, id: x[2], motivo: null, empezo: null } })),
    enviar: vi.fn(async (_a: string, _e: string | null, id: string) => ({ ok: true as const, data: { ok: true, id, motivo: null, empezo: null } })),
  } satisfies FuenteJefe
}
async function abrir(nombre: RegExp) {
  const fu = fuente(); const u = userEvent.setup()
  render(<RecetasRevisar fuente={fu} area="cocina" onSalir={() => {}} />)
  await u.click((await screen.findAllByTestId('rj-fila')).find(b => nombre.test(b.textContent ?? ''))!)
  await screen.findByTestId('rj-ficha')
  return { fu, u }
}

describe('elegir un plato como componente', () => {
  it('la línea que nombraba otro plato: se elige, «Media» y se manda en porciones', async () => {
    const { fu, u } = await abrir(/Combo ficticio/)
    await u.click(screen.getAllByTestId('rj-linea').find(b => /Rollo ficticio/.test(b.textContent ?? ''))!)
    await u.click(within(screen.getByTestId('rj-sugeridas')).getByRole('button', { name: /Rollo ficticio \(plato\)/ }))
    // «1 ud» de la ficha no se toma como 1 porción: se pregunta
    expect(screen.getByTestId('rj-hoja-cuanto').textContent).toMatch(/¿cuántas porciones lleva\?/)
    expect(screen.queryByTestId('rj-unidades')).toBeNull()
    expect(screen.queryByRole('button', { name: 'A gusto' })).toBeNull()
    await u.click(screen.getByRole('button', { name: 'Media' }))
    await u.click(screen.getByTestId('rj-listo'))
    expect(screen.getAllByTestId('rj-linea').find(b => /Rollo ficticio/.test(b.textContent ?? ''))!.textContent).toMatch(/sin publicar.*0,5 porción/)
    await u.click(screen.getByTestId('rj-enviar'))
    await waitFor(() => expect(fu.enviar).toHaveBeenCalledTimes(1))
    expect((fu.guardar.mock.calls[0][5] as { lineas: unknown[] }).lineas[1]).toEqual({ subreceta_id: ID(11), cantidad: 0.5, unidad: 'porcion' })
  })
  it('más de 100 porciones no se acepta', async () => {
    const { u } = await abrir(/Combo ficticio/)
    await u.click(screen.getByTestId('rj-agregar'))
    await u.type(screen.getByLabelText('Buscar otro'), 'rollo')
    await u.click(screen.getByRole('button', { name: /Rollo ficticio \(plato\)/ }))
    for (const c of '101') await u.click(within(screen.getByTestId('rj-teclado')).getByRole('button', { name: c }))
    expect((screen.getByTestId('rj-listo') as HTMLButtonElement).disabled).toBe(true)
  })
  it('un plato que no dice cuántas porciones rinde se ve, con el motivo, y no se elige', async () => {
    const { u } = await abrir(/Combo ficticio/)
    await u.click(screen.getByTestId('rj-agregar'))
    await u.type(screen.getByLabelText('Buscar otro'), 'bandeja')
    const b = screen.getByRole('button', { name: /Bandeja ficticia \(plato\)/ }) as HTMLButtonElement
    expect(b.disabled).toBe(true)
    expect(b.textContent).toMatch(/cuántas porciones rinde/)
  })
  it.each([['rollo', /Rollo ficticio \(plato\)/, '1 porción = el plato entero.'], ['tanda', /Tanda ficticia \(plato\)/, 'Su ficha rinde 4 porciones: 1 es una sola de esas, no la receta entera.']])(
    'dice qué es «1 porción» según cuántas rinde la ficha (%s)', async (busca, boton, nota) => {
      const { u } = await abrir(/Combo ficticio/)
      await u.click(screen.getByTestId('rj-agregar'))
      await u.type(screen.getByLabelText('Buscar otro'), busca)
      await u.click(screen.getByRole('button', { name: boton }))
      expect(screen.getByTestId('rj-nota-medida').textContent).toContain(nota)
    })
  it('una preparación no ofrece platos', async () => {
    const { u } = await abrir(/Salsa ficticia/)
    await u.click(screen.getByTestId('rj-agregar'))
    await u.type(screen.getByLabelText('Buscar otro'), 'rollo')
    expect(screen.queryByRole('button', { name: /\(plato\)/ })).toBeNull()
  })
})

describe('lógica', () => {
  const [combo, , salsa] = datos().fichas!
  const linea = (x: Partial<LineaRev>): LineaRev => ({
    k: 'x', ref: { tipo: 'sub', id: ID(11), nombre: 'Rollo ficticio', publicada: false, plato: true }, cantidad: 1, unidad: 'porcion',
    noLleva: false, noSe: false, hueco: null, dicho: null, deEncuesta: false, antes: null, nota: null, ...x })
  it('un plato no se ofrece a sí mismo ni a una preparación', () => {
    expect(conSusPlatos(combo, datos()).platos!.map(p => p.id)).toEqual([ID(11), ID(14), ID(13)])
    expect(conSusPlatos(salsa, datos()).platos).toEqual([])
    expect(buscar('ficticio', conSusPlatos(combo, datos())).filter(r => 'plato' in r)).toHaveLength(1)
  })
  it('sin saber cuántas rinde, no dice que es el plato entero', () => { expect(notaPorciones(null)).toMatch(/^1 porción = una de las que rinde/) })
  it('con igual parecido gana la preparación', () => {
    const d = { insumos: [], preparaciones: [{ id: 'p', nombre: 'Algo ficticio', publicada: true }], platos: [{ id: 'q', nombre: 'Algo ficticio', publicada: true, porciones: 1 }] }
    expect(sugerencias('Algo ficticio', d).map(r => 'id' in r && r.id)).toEqual(['p', 'q'])
  })
  it('la línea de un plato está lista solo en porciones', () => {
    expect(lineaLista(linea({}))).toBe(true)
    for (const x of [{ unidad: 'ud' as const }, { unidad: 'a_gusto' as const, cantidad: null }, { cantidad: null }, { cantidad: 101 }]) expect(lineaLista(linea(x))).toBe(false)
    expect(textoCantidad(linea({ cantidad: 2 }))).toBe('2 porciones')
  })
  it('lo ya guardado vuelve como plato, y una lista vieja sin «platos» se lee igual', () => {
    const r = structuredClone(RESPUESTA) as Record<string, unknown> & { fichas: { lineas: object[] }[] }
    r.fichas[0].lineas.push({ orden: 1, subreceta_id: ID(11), subreceta: 'Rollo ficticio', subreceta_tipo: 'plato', sub_publicada: true, cantidad: 0.5, unidad: 'porcion' })
    delete r.platos
    const d = parsearDatosJefe(r)!
    expect(d.platos).toEqual([])
    const rev = revisionInicial(d.fichas![0], d)
    expect(rev.lineas[1].ref).toEqual({ tipo: 'sub', id: ID(11), nombre: 'Rollo ficticio', publicada: true, plato: true })
    expect(contenido(rev).lineas[1]).toEqual({ subreceta_id: ID(11), cantidad: 0.5, unidad: 'porcion' })
  })
})
