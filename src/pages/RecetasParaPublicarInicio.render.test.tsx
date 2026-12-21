// @vitest-environment happy-dom
// Inicio · «📋 Recetas para publicar · N» (Recetario PR 5): dueño y contador; el manager no; con 0 no se dibuja; si la
// lectura falla, «sin comprobar». Suma los locales de quien mira. Datos ficticios.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

const H = vi.hoisted(() => ({ porLocal: {} as Record<string, number | 'fallo'>, locales: ['santa-teresa'] as string[] | null }))
vi.mock('../shared/api/recetarioPublicar', () => ({
  misLocales: async () => H.locales,
  leerPropuestas: async (l: string, estado: string) => {
    expect(estado).toBe('enviada')
    const n = H.porLocal[l] ?? 0
    return n === 'fallo' ? { ok: false, error: 'x' }
      : { ok: true, dato: { local: l, puedePublicar: true, lotes: [], propuestas: Array.from({ length: n }, (_, i) => ({ id: `${l}${i}`, estado: 'enviada' })) } }
  },
}))
import { RecetasParaPublicarInicio } from './RecetasParaPublicarInicio'
import { RUTA_PARA_PUBLICAR } from './recetasParaPublicar'

afterEach(cleanup)

describe('Inicio · Recetas para publicar', () => {
  it('dueño: suma los locales y lleva a «Para publicar»', async () => {
    H.locales = ['nosara', 'santa-teresa']; H.porLocal = { nosara: 1, 'santa-teresa': 8 }
    const onIr = vi.fn()
    render(<RecetasParaPublicarInicio rol="owner" usuario="u1" onIr={onIr} />)
    expect((await screen.findByTestId('recetas-publicar-numero')).textContent).toBe('9')
    fireEvent.click(screen.getByRole('button'))
    expect(onIr).toHaveBeenCalledWith(RUTA_PARA_PUBLICAR)
  })
  it('contador también; manager no', async () => {
    H.locales = ['santa-teresa']; H.porLocal = { 'santa-teresa': 2 }
    render(<RecetasParaPublicarInicio rol="contador" usuario="u2" onIr={() => {}} />)
    expect((await screen.findByTestId('recetas-publicar-numero')).textContent).toBe('2')
    cleanup()
    const { container } = render(<RecetasParaPublicarInicio rol="manager" usuario="u3" onIr={() => {}} />)
    await new Promise(r => setTimeout(r, 20))
    expect(container.textContent).toBe('')
  })
  it('con 0 no se dibuja; si falla, «sin comprobar»', async () => {
    H.locales = ['santa-teresa']; H.porLocal = { 'santa-teresa': 0 }
    const { container } = render(<RecetasParaPublicarInicio rol="owner" usuario="u4" onIr={() => {}} />)
    await new Promise(r => setTimeout(r, 20))
    expect(container.textContent).toBe('')
    cleanup()
    H.porLocal = { 'santa-teresa': 'fallo' }
    render(<RecetasParaPublicarInicio rol="owner" usuario="u5" onIr={() => {}} />)
    expect(await screen.findByText('sin comprobar')).toBeTruthy()
  })
})
