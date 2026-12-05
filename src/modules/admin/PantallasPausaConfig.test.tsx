// @vitest-environment happy-dom
// Compras P1: Admin → Locales · «Ver pantallas en pausa» (solo owner, por local). Locales ficticios.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'

const loc = vi.hoisted(() => ({ getLocalesCorreo: vi.fn() }))
vi.mock('../../shared/api/locales', () => loc)
import PantallasPausaConfig from './PantallasPausaConfig'
import { leerVerNovedad, leerVerPausa } from '../../shared/pantallasPausa'

beforeEach(() => {
  localStorage.clear()
  loc.getLocalesCorreo.mockReset().mockResolvedValue([
    { id: 'santa-teresa', name: 'Local Ficticio A', is_active: true, correo_base: null },
    { id: 'nosara', name: 'Local Ficticio B', is_active: true, correo_base: null },
  ])
})
afterEach(cleanup)

describe('Admin → Locales · pantallas en pausa', () => {
  it('owner: prende y apaga por local, sin tocar el otro', async () => {
    render(<PantallasPausaConfig rol="owner" usuario="u1" />)
    const a = await screen.findByLabelText('Ver pantallas en pausa en Local Ficticio A') as HTMLInputElement
    const b = screen.getByLabelText('Ver pantallas en pausa en Local Ficticio B') as HTMLInputElement
    expect(a.checked).toBe(false)
    fireEvent.click(a)
    expect((screen.getByLabelText('Ver pantallas en pausa en Local Ficticio A') as HTMLInputElement).checked).toBe(true)
    expect(leerVerPausa('owner', 'u1', 'santa-teresa')).toBe(true)
    expect(leerVerPausa('owner', 'u1', 'nosara')).toBe(false)
    expect(b.checked).toBe(false)
    fireEvent.click(screen.getByLabelText('Ver pantallas en pausa en Local Ficticio A'))
    expect(leerVerPausa('owner', 'u1', 'santa-teresa')).toBe(false)
    expect(screen.getByText(/Stock, Revisión, Ingredientes, Recetas, Consumo, Food Cost, Movimientos/)).toBeTruthy()
  })
  it('owner: «Ver lo nuevo del cruce» (PASE-226 §9) se prende por local y no toca «pantallas en pausa»', async () => {
    render(<PantallasPausaConfig rol="owner" usuario="u1" />)
    const a = await screen.findByLabelText('Ver lo nuevo del cruce en Local Ficticio A') as HTMLInputElement
    expect(a.checked).toBe(false)
    fireEvent.click(a)
    expect((screen.getByLabelText('Ver lo nuevo del cruce en Local Ficticio A') as HTMLInputElement).checked).toBe(true)
    expect(leerVerNovedad('cruce226', 'owner', 'u1', 'santa-teresa')).toBe(true)
    expect(leerVerNovedad('cruce226', 'owner', 'u1', 'nosara')).toBe(false)
    expect(leerVerPausa('owner', 'u1', 'santa-teresa')).toBe(false)
    fireEvent.click(screen.getByLabelText('Ver lo nuevo del cruce en Local Ficticio A'))
    expect(leerVerNovedad('cruce226', 'owner', 'u1', 'santa-teresa')).toBe(false)
  })
  it.each(['manager', 'contador', 'cajero'])('%s: no se dibuja ni lee locales', rol => {
    const { container } = render(<PantallasPausaConfig rol={rol} usuario="u1" />)
    expect(container.innerHTML).toBe('')
    expect(loc.getLocalesCorreo).not.toHaveBeenCalled()
  })
})
