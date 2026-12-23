// @vitest-environment happy-dom
// Recetario → «Alérgenos». Datos ficticios; la base es un doble.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ItemAlergenos } from './alergenosLogica'

const H = vi.hoisted(() => ({ items: [] as ItemAlergenos[], puede: true, sumar: vi.fn(), quitar: vi.fn(), revisar: vi.fn() }))
vi.mock('../../../shared/api/recetarioAlergenos', () => ({
  leerAlergenos: async () => ({ ok: true, dato: { puedeSumar: H.puede, items: H.items } }),
  sumarAlergenos: (...a: unknown[]) => H.sumar(...a), quitarAlergeno: (...a: unknown[]) => H.quitar(...a), marcarRevisado: (...a: unknown[]) => H.revisar(...a),
}))
import AlergenosVista from './AlergenosVista'

const it0 = (id: string, mas: Partial<ItemAlergenos> = {}): ItemAlergenos => ({ tipo: 'ingrediente', id, nombre: `Ingrediente ${id}`, publicada: false, recetas: 2, lleva: null, nombran: null, sumados: [], huella: `h-${id}`, revisadoEn: null, ...mas })
const tocar = async (n: string, en: string) => { await act(async () => { fireEvent.click(within(screen.getByTestId(`alg-${en}`)).getByRole('button', { name: n })) }) }
beforeEach(() => {
  H.items = [it0('a'), it0('b', { lleva: ['soja', 'mani'], sumados: [{ id: 7, alergeno: 'mani' }], nombran: ['sesamo'] }), it0('r', { tipo: 'ficha', nombre: 'Plato A' })]
  H.puede = true; for (const f of [H.sumar, H.quitar, H.revisar]) f.mockReset().mockResolvedValue({ ok: true, dato: true })
})
afterEach(cleanup)

describe('Recetario → Alérgenos', () => {
  it('cada fila muestra lo conocido y el aviso, también sin nada cargado', async () => {
    render(<AlergenosVista />)
    expect((await screen.findByTestId('alg-a')).textContent).toContain('Todavía no hay alérgenos cargados.Ante una alergia, consultar con cocina.')
    expect(screen.getByTestId('alg-b').textContent).toContain('Lleva: maní, soja.Los textos nombran: sésamo.Ante una alergia, consultar con cocina.')
    expect(screen.queryByTestId('alg-r')).toBeNull()
  })
  it('suma los marcados; sin marcar nada no hay qué guardar', async () => {
    render(<AlergenosVista />); await screen.findByTestId('alg-a')
    await tocar('Sumar o revisar', 'a')
    expect((screen.getByRole('button', { name: 'Marcá los que falten' }) as HTMLButtonElement).disabled).toBe(true)
    await tocar('Huevo', 'a'); await tocar('Sumar huevo', 'a')
    expect(H.sumar).toHaveBeenCalledWith(H.items[0], ['huevo'])
  })
  it('al reabrir, lo sumado aparece marcado; se saca solo eso, diciendo cuál', async () => {
    render(<AlergenosVista />); await screen.findByTestId('alg-b')
    await tocar('Sumar o revisar', 'b')
    const m = screen.getByRole('button', { name: 'Maní' })
    expect(m.getAttribute('aria-pressed')).toBe('true'); expect(m.textContent).toContain('sumado a mano')
    expect(screen.getAllByRole('button', { name: /^Sacar/ }).map(b => b.textContent)).toEqual(['Sacar maní (sumado a mano)'])
    await tocar('Sacar maní (sumado a mano)', 'b')
    expect(H.quitar).toHaveBeenCalledWith(H.items[1], { id: 7, alergeno: 'mani' })
    expect(screen.getByTestId('alg-aviso').textContent).toContain('se sacó maní')
  })
  it('«Marcar revisado hoy» manda lo que se ve; un rechazo se dice', async () => {
    H.revisar.mockResolvedValue({ ok: false, error: 'Esto cambió desde que lo abriste: miralo de nuevo.' })
    render(<AlergenosVista />); await screen.findByTestId('alg-a')
    await tocar('Sumar o revisar', 'a'); await tocar('Marcar revisado hoy', 'a')
    expect(H.revisar).toHaveBeenCalledWith(H.items[0])
    expect(screen.getByTestId('alg-aviso').textContent).toContain('miralo de nuevo')
  })
  it('contador y manager miran', async () => {
    H.puede = false
    render(<AlergenosVista />); await screen.findByTestId('alg-a')
    expect(within(screen.getByTestId('alg-lista')).queryAllByRole('button')).toEqual([])
  })
})
