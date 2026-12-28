// @vitest-environment happy-dom
// Admin → Locales · «Inventario · novedades» (solo owner, por local). Locales ficticios.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'

const loc = vi.hoisted(() => ({ getLocalesCorreo: vi.fn() }))
vi.mock('../../shared/api/locales', () => loc)
import NovedadesConfig from './NovedadesConfig'
import { leerVerNovedad } from '../../shared/novedades'

beforeEach(() => {
  localStorage.clear()
  loc.getLocalesCorreo.mockReset().mockResolvedValue([
    { id: 'santa-teresa', name: 'Local Ficticio A', is_active: true, correo_base: null },
    { id: 'nosara', name: 'Local Ficticio B', is_active: true, correo_base: null },
  ])
})
afterEach(cleanup)

describe('Admin → Locales · Inventario, novedades', () => {
  it('ya no está el interruptor «Ver pantallas en pausa» ni la lista de pantallas viejas (28-dic)', async () => {
    const { container } = render(<NovedadesConfig rol="owner" usuario="u1" />)
    await screen.findByLabelText('Ver lo nuevo del cruce en Local Ficticio A')
    expect(container.textContent).toContain('Inventario · novedades')
    expect(container.textContent).not.toMatch(/en pausa|Food Cost|Ingredientes/)
    // por local: cruce, cobertura, recetas y fichas
    expect(screen.getAllByRole('checkbox')).toHaveLength(8)
  })
  it('owner: «Ver lo nuevo del cruce» (PASE-226 §9) se prende por local', async () => {
    render(<NovedadesConfig rol="owner" usuario="u1" />)
    const a = await screen.findByLabelText('Ver lo nuevo del cruce en Local Ficticio A') as HTMLInputElement
    expect(a.checked).toBe(false)
    fireEvent.click(a)
    expect((screen.getByLabelText('Ver lo nuevo del cruce en Local Ficticio A') as HTMLInputElement).checked).toBe(true)
    expect(leerVerNovedad('cruce226', 'owner', 'u1', 'santa-teresa')).toBe(true)
    expect(leerVerNovedad('cruce226', 'owner', 'u1', 'nosara')).toBe(false)
    fireEvent.click(screen.getByLabelText('Ver lo nuevo del cruce en Local Ficticio A'))
    expect(leerVerNovedad('cruce226', 'owner', 'u1', 'santa-teresa')).toBe(false)
  })
  it.each(['manager', 'contador', 'cajero'])('%s: no se dibuja ni lee locales', rol => {
    const { container } = render(<NovedadesConfig rol={rol} usuario="u1" />)
    expect(container.innerHTML).toBe('')
    expect(loc.getLocalesCorreo).not.toHaveBeenCalled()
  })
})
