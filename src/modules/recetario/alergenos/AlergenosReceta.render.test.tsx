// @vitest-environment happy-dom
// Recetario → una receta → alérgenos (antes, la pestaña «Alérgenos»). Datos ficticios; la base es un doble.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { FichaVista } from '../fichas/fichasLogica'
import type { ItemAlergenos } from './alergenosLogica'

const H = vi.hoisted(() => ({ items: [] as ItemAlergenos[], puede: true, falla: false, sumar: vi.fn(), quitar: vi.fn() }))
vi.mock('../../../shared/api/recetarioAlergenos', () => ({
  leerAlergenos: async () => (H.falla ? { ok: false, error: 'No se pudieron leer los alérgenos.' } : { ok: true, dato: { puedeSumar: H.puede, items: H.items } }),
  sumarAlergenos: (...a: unknown[]) => H.sumar(...a), quitarAlergeno: (...a: unknown[]) => H.quitar(...a),
}))
import AlergenosReceta from './AlergenosReceta'

const it0 = (id: string, mas: Partial<ItemAlergenos> = {}): ItemAlergenos => ({ tipo: 'ingrediente', id, nombre: `Ingrediente ${id}`, publicada: false, recetas: 2, lleva: null, nombran: null, sumados: [], huella: `h-${id}`, ...mas })
const linea = (refId: string, orden: number, esPreparacion = false) => ({ refId, orden, nombre: `${esPreparacion ? 'Salsa' : 'Ingrediente'} ${refId}`, esPreparacion, preparacionSinEscribir: false, cantidad: 1, unidad: 'g', nota: null })
const PLATO = it0('r', { tipo: 'ficha', nombre: 'Plato A', lleva: ['soja'] })
const FICHA = { id: 'r', nombre: 'Plato A', alergenos: PLATO, lineas: [linea('a', 0), linea('b', 1), linea('s', 2, true), linea('a', 3), linea('z', 4)] } as unknown as FichaVista
const onLeido = vi.fn()
const tocar = async (n: string | RegExp, en: string) => { await act(async () => { fireEvent.click(within(screen.getByTestId(`alg-${en}`)).getByRole('button', { name: n })) }) }
async function abrir(rol = 'owner') {
  render(<AlergenosReceta f={FICHA} rol={rol} onLeido={onLeido} />)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: rol === 'owner' ? 'Sumar, sacar o ver por ingrediente' : 'Ver por ingrediente' })) })
}
beforeEach(() => {
  H.items = [it0('a'), it0('b', { recetas: 1, lleva: ['soja', 'mani'], sumados: [{ id: 7, alergeno: 'mani' }], nombran: ['sesamo'] }), PLATO, it0('s', { tipo: 'ficha', nombre: 'Salsa s' }), it0('otro')]
  H.puede = true; H.falla = false; onLeido.mockReset(); for (const f of [H.sumar, H.quitar]) f.mockReset().mockResolvedValue({ ok: true, dato: true })
})
afterEach(cleanup)

describe('los alérgenos dentro de la receta', () => {
  it('cerrado muestra lo conocido de la receta; abierto, también lo de cada cosa que lleva, una vez, y nada de otras recetas', async () => {
    render(<AlergenosReceta f={FICHA} rol="owner" onLeido={onLeido} />)
    expect(screen.getByTestId('alergenos').textContent).toBe('Lleva: soja.Ante una alergia, consultar con cocina.'); cleanup()
    await abrir()
    expect(within(screen.getByTestId('alg-lista')).getAllByTestId(/^alg-/).map(x => x.dataset.testid)).toEqual(['alg-r', 'alg-a', 'alg-b', 'alg-s', 'alg-z'])
    expect(screen.getByTestId('alg-a').textContent).toContain('Todavía no hay alérgenos cargados.Ante una alergia, consultar con cocina.')
    expect(screen.getByTestId('alg-a').textContent).toContain('Lo llevan 2 recetas'); expect(screen.getByTestId('alg-b').textContent).not.toContain('Lo llevan')
    expect(screen.getByTestId('alg-b').textContent).toContain('Lleva: maní, soja.Los textos nombran: sésamo.Ante una alergia, consultar con cocina.')
    // de este no vino nada: solo el aviso, y no se puede sumar a ciegas
    expect(screen.getByTestId('alg-z').textContent).toBe('Ingrediente zAnte una alergia, consultar con cocina.')
  })
  it('suma los marcados y avisa a la lista con lo recién leído; sin marcar nada no hay qué guardar', async () => {
    await abrir(); await tocar(/^Sumar o sacar/, 'a')
    expect((screen.getByRole('button', { name: 'Marcá los que falten' }) as HTMLButtonElement).disabled).toBe(true)
    await tocar('Huevo', 'a'); await tocar('Sumar huevo', 'a')
    expect(H.sumar).toHaveBeenCalledWith(H.items[0], ['huevo']); expect(onLeido).toHaveBeenCalledTimes(2); expect(onLeido).toHaveBeenLastCalledWith(H.items)
  })
  it('se puede sumar a la receta entera y a una preparación', async () => {
    await abrir()
    for (const [id, i] of [['r', 2], ['s', 3]] as const) { await tocar(/^Sumar o sacar/, id); await tocar('Apio', id); await tocar('Sumar apio', id); expect(H.sumar).toHaveBeenLastCalledWith(H.items[i], ['apio']) }
  })
  it('al reabrir, lo sumado aparece marcado; se saca solo eso, diciendo cuál', async () => {
    await abrir(); await tocar(/^Sumar o sacar/, 'b')
    const m = screen.getByRole('button', { name: 'Maní' })
    expect(m.getAttribute('aria-pressed')).toBe('true'); expect(m.textContent).toContain('sumado a mano')
    expect(screen.getAllByRole('button', { name: /^Sacar/ }).map(b => b.textContent)).toEqual(['Sacar maní (sumado a mano)'])
    await tocar('Sacar maní (sumado a mano)', 'b')
    expect(H.quitar).toHaveBeenCalledWith(H.items[1], { id: 7, alergeno: 'mani' }); expect(screen.getByTestId('alg-aviso').textContent).toContain('se sacó maní')
  })
  it('un rechazo de la base se dice; si no se pudo leer, también, con el aviso de siempre', async () => {
    H.quitar.mockResolvedValue({ ok: false, error: 'Esto cambió desde que lo abriste: miralo de nuevo.' })
    await abrir(); await tocar(/^Sumar o sacar/, 'b'); await tocar('Sacar maní (sumado a mano)', 'b')
    expect(screen.getByTestId('alg-aviso').textContent).toContain('miralo de nuevo'); cleanup()
    H.falla = true; await abrir()
    expect(screen.getByRole('alert').textContent).toContain('No se pudieron leer los alérgenos.')
    // lo que ya se conocía de la receta no desaparece
    expect(screen.getByTestId('alergenos').textContent).toBe('Lleva: soja.Ante una alergia, consultar con cocina.')
    // y si la lectura llega sin esta receta, tampoco
    cleanup(); H.falla = false; H.items = H.items.filter(x => x.id !== 'r'); await abrir(); expect(screen.getByTestId('alg-r').textContent).toContain('Lleva: soja.')
  })
  it.each(['contador', 'manager'])('%s mira: ve lo de cada ingrediente y no puede tocar nada', async rol => {
    H.puede = false; await abrir(rol)
    expect(screen.getByTestId('alg-b').textContent).toContain('Lleva: maní, soja.'); expect(within(screen.getByTestId('alg-lista')).queryAllByRole('button')).toEqual([])
  })
})
