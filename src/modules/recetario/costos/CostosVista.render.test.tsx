// @vitest-environment happy-dom
// Recetario → «Costos» en pantalla, con la respuesta real de la función sobre datos ficticios (respuesta309.testutil.ts).
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { parsearCostos } from './costosLogica'
import { RESPUESTA_309 as R } from './respuesta309.testutil'

const H = vi.hoisted(() => ({ locales: ['santa-teresa'] as string[] | null, leer: vi.fn() }))
vi.mock('../../../shared/api/recetarioPublicar', () => ({ misLocales: async () => H.locales }))
vi.mock('../../../shared/api/recetarioCostos', () => ({ leerCostos: (...a: unknown[]) => H.leer(...a) }))
import CostosVista from './CostosVista'

const id = (cod: string) => R.lista.filas.find(f => f.codigo === cod)!.receta_id
const DETALLE: Record<string, unknown> = { [id('F01')]: R.f01, [id('G01')]: R.g01, [id('F06M')]: R.f06 }
beforeEach(() => {
  H.locales = ['santa-teresa']; H.leer.mockReset()
  H.leer.mockImplementation(async (_l: string, r?: string) => ({ ok: true, dato: parsearCostos(r ? DETALLE[r] : R.lista) }))
})
afterEach(cleanup)
const abrir = async (cod: string) => { fireEvent.click(await screen.findByTestId(`costo-${cod}`)); return screen.findByTestId('costo-detalle') }
const filas = () => within(screen.getByTestId('costos-lista')).getAllByTestId(/^costo-/).map(b => b.getAttribute('data-testid')!.slice(6))

describe('Costos', () => {
  it('la fila completa trae costo, % y margen; la incompleta «al menos» y nada más', async () => {
    render(<CostosVista />)
    const f01 = (await screen.findByTestId('costo-F01')).textContent!
    for (const t of ['₡6.500', '₡1.875', '29 %', '₡4.625', '▲ subió 7 %']) expect(f01).toContain(t)
    const g01 = screen.getByTestId('costo-G01').textContent!
    expect(g01).toContain('al menos ₡800')
    expect(g01).toContain('incompleto (falta 1)')

    expect(g01).toMatch(/% costo—margen—/)
    expect(screen.getByTestId('cobertura').textContent).toContain('de la venta tiene un costo confiable')
    expect(screen.getByTestId('costo-F04').textContent).toContain('estimado')
  })
  it('el detalle dice qué subió, a cuántos platos toca, y «Verlos» los lista', async () => {
    render(<CostosVista />)
    const d = await abrir('F01')
    expect(d.textContent).toContain('▲ Subió 7 % en 30 días (+₡120 por plato)')
    expect(d.textContent).toContain('pasó de ₡7.000 por paquete a ₡8.000 por paquete (+₡120 por plato). Esa suba toca 5 platos.')
    fireEvent.click(within(d).getByText('Verlos'))
    expect(filas().sort()).toEqual(['F01', 'F06M', 'F08', 'F09', 'G01'])
    fireEvent.click(screen.getByText('Ver todos'))
    expect(filas()).toHaveLength(8)
  })
  it('una preparación se abre y muestra lo suyo, y la de adentro también', async () => {
    render(<CostosVista />)
    const d = await abrir('F01')
    // en el celular `.cos-nombre` ocupa toda la fila: en una línea del detalle empujaría la cantidad y el costo abajo
    await within(d).findByText('Ingrediente Ficticio I1 309')
    expect(d.querySelector('.cos-linea .cos-nombre')).toBeNull()
    fireEvent.click(within(d).getByText('↳ Ficha Ficticia P 309'))
    fireEvent.click(within(d).getByText('↳ Ficha Ficticia Q 309'))
    expect(d.textContent).toContain('su tanda cuesta ₡1.600 y rinde 500 g')
    expect(within(d).getByText('Ingrediente Ficticio I5 309')).toBeTruthy()
  })
  it('el incompleto dice qué falta; media porción de una ficha que rinde 8 lo explica', async () => {
    render(<CostosVista />)
    expect(within(await abrir('G01')).getByTestId('que-falta').textContent).toContain('falta decir con qué producto se hace «Ingrediente Ficticio I9 309»')
    await abrir('F06M')
    await waitFor(() => expect(screen.getByTestId('costo-detalle').textContent).toMatch(/0,5 porción · la ficha rinde 8 porci/))
  })
  it('las listas: incompletos y sin ligar', async () => {
    render(<CostosVista />)
    fireEvent.click(await screen.findByText('Incompletos 2'))
    expect(filas().sort()).toEqual(['G01', 'G06'])
    fireEvent.click(screen.getByText('Fichas sin ligar 1'))
    expect(screen.getByTestId('costos-lista').textContent).toContain('₡35')
  })
  it('si falla, lo dice y deja reintentar; sin local asignado, también', async () => {
    H.leer.mockResolvedValueOnce({ ok: false, error: 'Sin señal: probá de nuevo cuando vuelva.', red: true })
    render(<CostosVista />)
    fireEvent.click(await screen.findByText('Reintentar'))
    expect(await screen.findByTestId('costo-F01')).toBeTruthy()
    cleanup(); H.locales = []
    render(<CostosVista />)
    expect(await screen.findByText(/no tiene un local asignado/)).toBeTruthy()
  })
  it('CSS: nada de alinear por línea de base ni columnas «auto» (Safari corta los montos, #644)', () => {
    const css = fs.readFileSync(path.join(__dirname, 'costos.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).not.toMatch(/baseline/)
    for (const m of css.matchAll(/grid-template-columns:([^;]+);/g)) expect(m[1]).not.toMatch(/\bauto\b|max-content|(?<!, )1fr/)
  })
})
