// @vitest-environment happy-dom
// Mig 279 (D3) · Reportes → «Negocios»: ranking por negocio del mes (personas traídas por todo su equipo), owner y manager.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const api = vi.hoisted(() => ({
  getRankingNegocios: vi.fn(), getReporteMes: vi.fn(), getLocalesClubParaRol: vi.fn(), getReporteAltas: vi.fn(), getReporteVisitas: vi.fn(),
}))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'manager', full_name: 'Prueba' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/club', async orig => ({ ...(await orig<typeof import('../../shared/api/club')>()), ...api }))
vi.mock('./Comparacion', () => ({ default: () => null }))
vi.mock('./Vencimiento', () => ({ default: () => null }))

import Reportes from './Reportes'

describe('Reportes · pestaña Negocios', () => {
  beforeEach(() => {
    api.getLocalesClubParaRol.mockReset().mockResolvedValue([{ id: 'local-prueba', nombre: 'Local Prueba', activo: true }])
    api.getReporteMes.mockReset().mockRejectedValue(new Error('no hace falta'))
    api.getReporteAltas.mockReset().mockResolvedValue([]); api.getReporteVisitas.mockReset().mockResolvedValue([])
    api.getRankingNegocios.mockReset().mockResolvedValue([
      { negocio_id: 'a', nombre: 'Hotel Ficticio', tipo: 'hotel', activo: true, equipo_activos: 4, personas: 12, tarjetas: 5 },
      { negocio_id: 'b', nombre: 'Tienda Cerrada', tipo: 'tienda', activo: false, equipo_activos: 0, personas: 2, tarjetas: 1 },
      { negocio_id: 'c', nombre: 'Host Quieto', tipo: 'host', activo: true, equipo_activos: 3, personas: 0, tarjetas: 0 },
    ])
  })

  it('«Negocios» abre el ranking del mes y local: personas, tarjetas, equipo activo y total', async () => {
    render(<Reportes />)
    expect(api.getRankingNegocios).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Negocios'))
    await screen.findByText('Ranking por negocio')
    await waitFor(() => expect(api.getRankingNegocios).toHaveBeenLastCalledWith(expect.stringMatching(/^\d{4}-\d{2}-01$/), 'local-prueba'))
    const fila = (await screen.findByText(/Hotel Ficticio/)).closest('tr')!
    expect([...fila.querySelectorAll('td')].map(td => td.textContent)).toEqual(['1', 'Hotel Ficticio Hotel', '12', '5', '4'])
    expect(screen.getByText(/Tienda Cerrada \(inactivo\)/)).toBeTruthy()
    const total = screen.getByText('Total').closest('tr')!
    expect([...total.querySelectorAll('td')].map(td => td.textContent)).toEqual(['', 'Total', '14', '6', '7'])
    // los que no trajeron gente quedan detrás de «Ver todos» (el total igual los cuenta)
    expect(screen.queryByText(/Host Quieto/)).toBeNull()
    fireEvent.click(screen.getByText('Ver todos (1 negocio sin personas este mes)'))
    expect(screen.getByText(/Host Quieto/)).toBeTruthy()
  })
})
