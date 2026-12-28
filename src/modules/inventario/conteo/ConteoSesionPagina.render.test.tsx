// @vitest-environment happy-dom
// /conteo (link guardado en un teléfono): el owner cuenta con su sesión; gerencia va a «Ver conteos» y el personal al Inicio.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'

const H = vi.hoisted(() => ({ profile: null as { id: string; role: string } | null }))
vi.mock('../../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: H.profile }) }))
vi.mock('./InvConteos', () => ({ default: (p: { rol: string; conContar?: boolean }) => <div data-testid="conteos">{p.rol} contar={String(!!p.conContar)}</div> }))
import ConteoSesionPagina from './ConteoSesionPagina'

function Donde() { const l = useLocation(); return <span data-testid="donde">{l.pathname}{l.search}</span> }
const abrir = (role: string | null) => {
  H.profile = role ? { id: 'u-ficticio', role } : null
  render(<MemoryRouter initialEntries={['/conteo']}><Routes>
    <Route path="/conteo" element={<><ConteoSesionPagina /><Donde /></>} /><Route path="*" element={<Donde />} />
  </Routes></MemoryRouter>)
}
const donde = () => screen.getByTestId('donde').textContent
afterEach(cleanup)

describe('/conteo', () => {
  it('owner: se queda, con «Contar»', () => {
    abrir('owner')
    expect(screen.getByTestId('conteos').textContent).toBe('owner contar=true')
    expect(donde()).toBe('/conteo')
  })
  it.each(['manager', 'contador'])('%s → «Ver conteos»', rol => { abrir(rol); expect(donde()).toBe('/inventario?vista=dashboard') })
  it.each(['cajero', 'salonero', 'barman', 'barback', 'runner', 'cocina'])('%s → Inicio', rol => { abrir(rol); expect(donde()).toBe('/') })
  it('mientras carga el perfil no redirige', () => { abrir(null); expect(donde()).toBe('/conteo'); expect(screen.queryByTestId('conteos')).toBeNull() })
})
