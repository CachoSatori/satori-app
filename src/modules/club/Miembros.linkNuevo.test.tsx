// @vitest-environment happy-dom
// 28-dic (#707): regenerar el QR, activar a un socio como anfitrión o pasarlo desde «Editar» cambia el link del portal. El manager lo lee
// ANTES (confirmación) y DESPUÉS (aviso). Y el botón «Canjear» distingue Google (se actualiza solo) de Apple (se agrega de nuevo).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { ClubMiembro } from '../../shared/api/club'

const api = vi.hoisted(() => ({
  getMiembros: vi.fn(), getSaldos: vi.fn(), getNegocios: vi.fn(), getRoles: vi.fn(), getMovimientos: vi.fn(), getContacto: vi.fn(), codigoMiembro: vi.fn(),
  getLocalesClub: vi.fn(), getMisLocales: vi.fn(), getSolicitudesSocio: vi.fn(), getPendientesAprobacion: vi.fn(),
  regenerarCodigo: vi.fn(), activarAnfitrion: vi.fn(), paseToken: vi.fn(), guardarMiembro: vi.fn(),
}))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'manager', full_name: 'Prueba' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/club', async orig => ({ ...(await orig<typeof import('../../shared/api/club')>()), ...api }))
import Miembros, { AVISO_LINK_NUEVO } from './Miembros'

const preguntas: string[] = []
let responde = true
async function abrir(tipo: ClubMiembro['tipo']) {
  api.getMiembros.mockResolvedValue([{ id: 'm1', tipo, nombre: 'Ana Prueba', negocio_id: null, estado: 'activo', origen: 'app', created_at: '2026-10-01T12:00:00Z', location_id: 'local-a' }])
  api.getRoles.mockResolvedValue([{ miembro_id: 'm1', rol: tipo, estado: 'activo', desde: '2026-10-01T12:00:00Z', alta_por: 'caja' }])
  render(<Miembros abrirId="m1" />)
  await screen.findByText('Editar')
  await waitFor(() => expect(api.getContacto).toHaveBeenCalled())
}
beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset().mockResolvedValue([])
  api.getMisLocales.mockResolvedValue(['local-a']); api.codigoMiembro.mockResolvedValue('ABCDEFGH')
  api.getContacto.mockResolvedValue({ miembro_id: 'm1', telefono: null, email: null, optin_whatsapp: false, optin_email: false })
  api.regenerarCodigo.mockResolvedValue({ codigo: 'JKLMNPQR', token_portal: 'x' }); api.guardarMiembro.mockResolvedValue('m1')
  preguntas.length = 0; responde = true
  window.confirm = (t?: string) => { preguntas.push(t ?? ''); return responde }
})

describe('el link del portal cambió: se avisa en el momento', () => {
  it('el aviso dice qué mandar y qué pasa con Apple', () => {
    expect(AVISO_LINK_NUEVO).toMatch(/Mandale ahora el link nuevo/)
    expect(AVISO_LINK_NUEVO).toMatch(/Apple Wallet, tiene que agregarla de nuevo/)
  })
  it('«Regenerar QR»: antes y después; si cancela, nada', async () => {
    await abrir('referente')
    responde = false
    fireEvent.click(screen.getByText('Regenerar QR'))
    expect(api.regenerarCodigo).not.toHaveBeenCalled()
    responde = true
    fireEvent.click(screen.getByText('Regenerar QR'))
    await screen.findByText(`QR regenerado. Código nuevo: JKLMNPQR. ${AVISO_LINK_NUEVO}`)
    expect(preguntas[1]).toContain(AVISO_LINK_NUEVO)
  })
  it('«Activar como anfitrión»: antes y después', async () => {
    await abrir('socio')
    fireEvent.change(screen.getByPlaceholderText('Ej.: trae amigos turistas'), { target: { value: 'trae amigos' } })
    fireEvent.click(screen.getByRole('button', { name: 'Activar como anfitrión' }))
    await screen.findByText(`Ana Prueba ahora también es anfitrión. ${AVISO_LINK_NUEVO}`)
    expect(preguntas[0]).toContain(AVISO_LINK_NUEVO)
  })
  it('«Editar» un socio a anfitrión: pregunta; si cancela no guarda; editar sin cambiar el tipo no pregunta', async () => {
    await abrir('socio')
    fireEvent.click(screen.getByText('Editar'))
    const tipo = await screen.findByLabelText('Tipo')
    fireEvent.change(tipo, { target: { value: 'referente' } })
    responde = false
    const guardar = () => { const b = screen.getByRole('button', { name: 'Guardar' }); return waitFor(() => expect(b).toHaveProperty('disabled', false)).then(() => fireEvent.click(b)) }
    await guardar()
    expect(preguntas).toHaveLength(1)
    expect(preguntas[0]).toContain(AVISO_LINK_NUEVO)
    expect(api.guardarMiembro).not.toHaveBeenCalled()
    fireEvent.change(tipo, { target: { value: 'socio' } })
    await guardar()
    await waitFor(() => expect(api.guardarMiembro).toHaveBeenCalled())
    expect(preguntas).toHaveLength(1)
  })
})

describe('botón «Canjear» del pase', () => {
  it('regenerar: Google se actualiza solo, Apple se agrega de nuevo; revocar: la de Apple ya no vale', async () => {
    await abrir('referente')
    fireEvent.click(screen.getByText('Regenerar'))
    await screen.findByText(/el pase de Google Wallet se actualiza solo; la tarjeta de Apple Wallet hay que agregarla de nuevo/)
    expect(preguntas[0]).toMatch(/El link anterior deja de servir\. Si tiene la tarjeta en Apple Wallet/)
    fireEvent.click(screen.getByText('Revocar'))
    await screen.findByText(/revocado\. En Apple Wallet, la tarjeta ya no vale/)
    expect(preguntas[1]).toMatch(/hasta que lo regeneres\. Si tiene la tarjeta en Apple Wallet, también deja de valer/)
  })
})
