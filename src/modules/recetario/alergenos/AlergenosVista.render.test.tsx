// @vitest-environment happy-dom
// Recetario → «Alérgenos». Datos ficticios; la base es un doble que guarda lo que se confirma.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { AlergenosFicha, FichaParaDeclarar, InsumoAlergenos } from './alergenosLogica'

const H = vi.hoisted(() => ({ insumos: [] as InsumoAlergenos[], puede: true, falla: null as string | null, llamadas: [] as unknown[][],
  fichas: new Map<string, AlergenosFicha>(), abierta: null as unknown as FichaParaDeclarar, declaro: vi.fn(), quito: vi.fn() }))
vi.mock('../../../shared/api/recetarioAlergenos', () => ({
  leerAlergenos: async () => ({ ok: true, dato: { puedeConfirmar: H.puede, insumos: H.insumos.map(i => ({ ...i })), fichas: new Map(H.fichas) } }),
  leerFichaAlergenos: async () => ({ ok: true, dato: H.abierta }),
  declararFicha: (...a: unknown[]) => H.declaro(...a),
  quitarDeclaracion: (...a: unknown[]) => H.quito(...a),
  confirmarAlergenos: async (id: string, lista: string[], visto: { alergenos: string[] }, si: boolean) => {
    H.llamadas.push([id, lista, visto.alergenos, si])
    if (H.falla) return { ok: false, error: H.falla }
    H.insumos = H.insumos.map(i => (i.id === id ? { ...i, alergenos: lista, confirmado: si } : i))
    return { ok: true, dato: true }
  },
}))
import AlergenosVista from './AlergenosVista'

const ins = (id: string, nombre: string, alergenos: string[] = [], confirmado = false): InsumoAlergenos =>
  ({ id, nombre, alergenos, confirmado, confirmadoEn: confirmado ? '2026-12-23T12:00:00Z' : null, confirmadoPor: null, recetas: 2, publicadas: 1 })
const tocar = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el) }) }
const fila = (id: string) => within(screen.getByTestId(`alg-${id}`))
beforeEach(() => { H.insumos = [ins('a', 'Ingrediente uno'), ins('b', 'Ingrediente dos', ['soja']), ins('c', 'Ingrediente tres', [], true)]; H.puede = true; H.falla = null; H.llamadas = [] })
afterEach(cleanup)

describe('Recetario → Alérgenos', () => {
  it('lo vacío sin confirmar dice «Falta confirmar», no «no tiene»', async () => {
    render(<AlergenosVista />)
    expect((await screen.findByTestId('alg-resumen')).textContent).toBe('Faltan confirmar 2 de 3 ingredientes.')
    expect(screen.getByTestId('alg-a').querySelector('.alg-estado')!.textContent).toBe('⚠ Falta confirmar')
    expect(screen.getByTestId('alg-b').querySelector('.alg-estado')!.textContent).toBe('⚠ Falta confirmar · cargado: soja')
    expect(screen.queryByTestId('alg-c')).toBeNull()
  })
  it('«No tiene ninguno» en un toque, y «Deshacer» lo vuelve a sin confirmar', async () => {
    render(<AlergenosVista />); await screen.findByTestId('alg-a')
    await tocar(fila('a').getByRole('button', { name: 'No tiene ninguno' }))
    expect(H.llamadas).toEqual([['a', [], [], true]])
    expect(screen.queryByTestId('alg-a')).toBeNull()
    await tocar(screen.getByRole('button', { name: 'Deshacer' }))
    expect(H.llamadas[1]).toEqual(['a', [], [], false])
    expect(screen.getByTestId('alg-a')).toBeTruthy()
  })
  it('lo que ya tenía alérgenos no ofrece «No tiene ninguno» de un toque', async () => {
    render(<AlergenosVista />); await screen.findByTestId('alg-b')
    expect(fila('b').queryByRole('button', { name: 'No tiene ninguno' })).toBeNull()
    await tocar(fila('b').getByRole('button', { name: 'Sí, contiene soja' }))
    expect(H.llamadas).toEqual([['b', ['soja'], ['soja'], true]])
  })
  it('«Tiene…»: sin marcar nada no confirma; marcando, manda la lista y la que se veía; deshacer repone la de antes', async () => {
    render(<AlergenosVista />); await screen.findByTestId('alg-b')
    await tocar(fila('a').getByRole('button', { name: 'Tiene…' }))
    expect((fila('a').getByRole('button', { name: 'Marcá los que tiene' }) as HTMLButtonElement).disabled).toBe(true)
    await tocar(fila('b').getByRole('button', { name: 'Cambiar…' }))
    await tocar(fila('b').getByRole('button', { name: 'Gluten' }))
    await tocar(fila('b').getByRole('button', { name: 'Confirmar: contiene gluten, soja' }))
    expect(H.llamadas[0]).toEqual(['b', ['soja', 'gluten'], ['soja'], true])
    await tocar(screen.getByRole('button', { name: 'Deshacer' }))
    expect(H.llamadas[1]).toEqual(['b', ['soja'], ['soja', 'gluten'], false])
  })
  it('si no se guardó, lo dice y sigue faltando', async () => {
    H.falla = 'Sin señal: probá de nuevo cuando vuelva.'
    render(<AlergenosVista />); await screen.findByTestId('alg-a')
    await tocar(fila('a').getByRole('button', { name: 'No tiene ninguno' }))
    expect(screen.getByTestId('alg-aviso').textContent).toContain('Sin señal')
    expect(screen.queryByRole('button', { name: 'Deshacer' })).toBeNull()
    expect(screen.getByTestId('alg-a')).toBeTruthy()
  })
  it('contador y manager miran: sin botones de confirmar', async () => {
    H.puede = false
    render(<AlergenosVista />); await screen.findByTestId('alg-a')
    expect(within(screen.getByTestId('alg-lista')).queryAllByRole('button')).toEqual([])
    expect(document.body.textContent).toContain('Los confirma el dueño')
  })
})

describe('Recetario → Alérgenos → Fichas', () => {
  const F: AlergenosFicha = { nombre: 'Plato A', activa: true, publicada: true, confirmada: false, contiene: [], enTexto: ['sesamo'], faltan: 0, preparaciones: 0, dudas: false }
  const A: FichaParaDeclarar = { receta: 'r', nombre: 'Plato A', puedeDeclarar: true, publicada: true, version: 'v', huella: 'h', confirmada: false, contiene: [], declarado: null,
    enEscrito: ['sesamo'], faltan: 0, preparaciones: 0, lleva: [{ nombre: 'Ingrediente uno', alergenos: [], confirmado: true }], dudas: [],
    textos: [{ ficha: 'Plato A', propia: true, origen: 'publicada', pasos: ['Decorar con ajonjolí'], cuidado: [], notas: ['Nota ficticia'] }] }
  const abrir = async () => {
    render(<AlergenosVista />); await screen.findByTestId('alg-a')
    await tocar(screen.getByRole('button', { name: '2 · Fichas' }))
    await tocar(within(screen.getByTestId('algf-r')).getByRole('button', { name: H.puede ? 'Leer y declarar' : 'Ver' }))
    await screen.findByTestId('alg-abierta')
  }
  beforeEach(() => { H.fichas = new Map([['r', F]]); H.abierta = A; H.declaro.mockReset().mockResolvedValue({ ok: true, dato: true }); H.quito.mockReset().mockResolvedValue({ ok: true, dato: true }) })
  it('muestra los pasos y las notas, y con sésamo en un paso no deja declarar «ninguno»', async () => {
    await abrir()
    const t = screen.getByTestId('alg-abierta').textContent!
    expect(t).toContain('Decorar con ajonjolí'); expect(t).toContain('Nota ficticia'); expect(t).toContain('puede no encontrar alguna')
    expect((screen.getByTestId('alg-declarar') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByTestId('alg-frena').textContent).toContain('el texto nombra sésamo')
    await tocar(screen.getByRole('button', { name: 'Sésamo' }))
    await tocar(screen.getByTestId('alg-declarar'))
    expect(H.declaro.mock.calls[0].slice(1)).toEqual([['sesamo'], [], []])
    await tocar(screen.getByRole('button', { name: 'Deshacer' }))
    expect(H.quito).toHaveBeenCalledWith('r')
  })
  it('sin nada en el texto, «ninguno» se declara con la versión y la huella que se vieron', async () => {
    H.abierta = { ...A, enEscrito: [] }
    await abrir()
    await tocar(screen.getByRole('button', { name: 'Declarar: ninguno de los 14' }))
    expect(H.declaro.mock.calls[0]).toEqual([H.abierta, [], [], []])
  })
  it('contador y manager leen y no declaran', async () => {
    H.puede = false; H.abierta = { ...A, puedeDeclarar: false }
    await abrir()
    expect(screen.queryByTestId('alg-declarar')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Sésamo' })).toBeNull()
  })
})
