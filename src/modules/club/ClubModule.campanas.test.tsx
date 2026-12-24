// @vitest-environment happy-dom
// 166 · Campañas es solo del owner: el manager no la ve (sigue con «A contactar» en el reporte del mes).
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const st = vi.hoisted(() => ({ rol: 'owner' }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: st.rol, full_name: 'Prueba' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
// 24-dic: hasta los 200 socios activos van en Resultados → «Más» (la pantalla real la prueba ClubModule.resultados.test.tsx).
vi.mock('./Resultados', () => ({ default: ({ mas }: { mas: Array<{ vista: string; etiqueta: string }> }) =>
  <div>PANTALLA-RESULTADOS{mas.map(m => <span key={m.vista}>{m.etiqueta}</span>)}</div> }))
vi.mock('../../shared/api/club', async orig => ({
  ...(await orig<typeof import('../../shared/api/club')>()),
  getLocalesClubParaRol: async () => [{ id: 'p166-a', nombre: 'Local P166 A', activo: true }],
  getClubUrl: async () => null,
}))

import ClubModule from './ClubModule'

describe('ClubModule · Campañas', () => {
  it('el owner ve Campañas', async () => {
    st.rol = 'owner'
    render(<MemoryRouter><ClubModule /></MemoryRouter>)
    expect(await screen.findByText('PANTALLA-RESULTADOS')).toBeTruthy()
    expect(screen.getByText('Campañas')).toBeTruthy()
  })
  it('el manager no la ve (sí ve Retos)', async () => {
    st.rol = 'manager'
    render(<MemoryRouter><ClubModule /></MemoryRouter>)
    expect(await screen.findByText('PANTALLA-RESULTADOS')).toBeTruthy()
    expect(screen.getByText('Retos')).toBeTruthy()
    expect(screen.queryByText('Campañas')).toBeNull()
  })
})
