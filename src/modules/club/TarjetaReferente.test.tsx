// @vitest-environment happy-dom
// IDEA A-008 (18-dic) · Ficha del referente → «Tarjeta para huéspedes»: descargas para owner y manager; «Enviar tarjeta por
// WhatsApp» (wa.me al referente con el link de su portal) solo owner y manager de su local, con «¿Este es su WhatsApp?»
// (hallazgo 230); sin WhatsApp, apagado con la explicación; el cajero no lo recibe.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { ClubMiembro, ClubRol } from '../../shared/api/club'
import { linkTarjetaWhatsApp, textoTarjetaWhatsApp } from './altaWhatsApp'
import { configurarClubUrl } from './qrFormato'
import { SIN_WHATSAPP_TARJETA, TarjetaReferente } from './TarjetaReferente'

const rol = vi.hoisted(() => ({ v: 'owner' }))
const api = vi.hoisted(() => ({
  getMiembros: vi.fn(), getSaldos: vi.fn(), getNegocios: vi.fn(), getRoles: vi.fn(), getMovimientos: vi.fn(),
  getContacto: vi.fn(), codigoMiembro: vi.fn(), getLocalesClub: vi.fn(), getMisLocales: vi.fn(), tokenPortal: vi.fn(),  getSolicitudesSocio: vi.fn(), getPendientesAprobacion: vi.fn(),
}))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: rol.v, full_name: 'Prueba' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/club', async orig => ({ ...(await orig<typeof import('../../shared/api/club')>()), ...api }))

import Miembros from './Miembros'

const TUTEO_VOSEO = /(^|[^\p{L}])(tu|tus|te|ti|vos|sos|tenés|podés|mostrá|mostralo|guardá|guardalo|abrí|usá)(?=$|[^\p{L}])/iu
const TOK = 'ab'.repeat(32)
const URL_PORTAL = 'https://club.ejemplo.test/p/' + TOK
const ENVIAR = 'Enviar tarjeta por WhatsApp'

const referente = (x: Partial<ClubMiembro> = {}): ClubMiembro => ({
  id: 'm1', tipo: 'referente', nombre: 'Anfitriona Prueba', negocio_id: 'n1', estado: 'activo', origen: 'manual',
  created_at: '2026-10-01T12:00:00Z', location_id: 'local-a', ...x,
})
const rolRef: ClubRol = { miembro_id: 'm1', rol: 'referente', estado: 'activo', desde: '2026-10-01T12:00:00Z', alta_por: 'manual' }

function preparar(m: ClubMiembro, tel: string | null = '8000 0000') {
  api.getMiembros.mockResolvedValue([m]); api.getSaldos.mockResolvedValue([])
  api.getNegocios.mockResolvedValue([{ id: 'n1', nombre: 'Negocio Ficticio', tipo: 'hotel', activo: true, created_at: '' }])
  api.getRoles.mockResolvedValue([rolRef]); api.getMovimientos.mockResolvedValue([])
  api.getContacto.mockResolvedValue({ miembro_id: m.id, telefono: tel, email: null, optin_whatsapp: true, optin_email: false })
  api.codigoMiembro.mockResolvedValue('ABCD2345'); api.getLocalesClub.mockResolvedValue([{ id: 'local-a', nombre: 'Local Uno', activo: true }])
  api.getSolicitudesSocio.mockResolvedValue([]); api.getPendientesAprobacion.mockResolvedValue([])
  api.tokenPortal.mockResolvedValue(TOK)
}

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset()
  configurarClubUrl('https://club.ejemplo.test')
  rol.v = 'owner'
  api.getMisLocales.mockResolvedValue(['local-a'])
})

describe('texto y link (puros)', () => {
  it('wa.me con el número normalizado y el link del portal; texto en «usted»', () => {
    const href = linkTarjetaWhatsApp('8000-0000', 'Ana María Prueba', URL_PORTAL, '+506 8000 0000')!
    expect(href.startsWith('https://wa.me/50680000000?text=')).toBe(true)
    const texto = decodeURIComponent(href.split('?text=')[1])
    expect(texto).toBe(textoTarjetaWhatsApp('Ana María Prueba', URL_PORTAL))
    expect(texto).toContain(URL_PORTAL)
    expect(texto).toContain('antes de pedir la cuenta')
    expect(texto).not.toMatch(/al pagar/)
    expect(texto.startsWith('Hola, Ana.')).toBe(true)
    expect(TUTEO_VOSEO.test(texto), texto).toBe(false)
  })
  it('hallazgo 230: sin el número confirmado, u otro, no hay link; sin dígitos, tampoco', () => {
    expect(linkTarjetaWhatsApp('80000000', 'Ana', URL_PORTAL, null)).toBeNull()
    expect(linkTarjetaWhatsApp('80000000', 'Ana', URL_PORTAL, '80000001')).toBeNull()
    expect(linkTarjetaWhatsApp('—', 'Ana', URL_PORTAL, '—')).toBeNull()
  })
})

describe('Miembros → ficha del referente → «Tarjeta para huéspedes»', () => {
  it('owner: descargas y envío; no pide el token al abrir; «Sí, es este» abre wa.me con el link del portal', async () => {
    preparar(referente())
    const abrir = vi.spyOn(window, 'open').mockImplementation(() => null)
    render(<Miembros abrirId="m1" />)
    await screen.findByText('Tarjeta para huéspedes')
    expect(screen.getByText('⬇ Tarjeta para imprimir (PDF A5)')).toBeTruthy()
    expect(screen.getByText('⬇ Imagen para WhatsApp (PNG)')).toBeTruthy()
    await waitFor(() => expect(api.getContacto).toHaveBeenCalled())
    expect(api.tokenPortal).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText(ENVIAR))
    await screen.findByText(/¿Este es su WhatsApp\? \+506 8000 0000/)
    expect(abrir).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Sí, es este'))
    expect(abrir).toHaveBeenCalledTimes(1)
    const href = String(abrir.mock.calls[0][0])
    expect(href.startsWith('https://wa.me/50680000000?text=')).toBe(true)
    expect(decodeURIComponent(href.split('?text=')[1])).toContain(URL_PORTAL)
    abrir.mockRestore()
  })

  it('sin WhatsApp cargado: el botón queda apagado, con la explicación, y no pide el token', async () => {
    preparar(referente(), null)
    render(<Miembros abrirId="m1" />)
    await screen.findByText('Tarjeta para huéspedes')
    await waitFor(() => expect(api.getContacto).toHaveBeenCalled())
    const b = (await screen.findByText(ENVIAR)).closest('button') as HTMLButtonElement
    expect(b.disabled).toBe(true)
    expect(screen.getByText(SIN_WHATSAPP_TARJETA)).toBeTruthy()
    fireEvent.click(b)
    expect(api.tokenPortal).not.toHaveBeenCalled()
  })

  it('manager de otro local: puede bajar la tarjeta, pero no mandar el link del portal', async () => {
    rol.v = 'manager'
    preparar(referente({ location_id: 'local-b' }))
    render(<Miembros abrirId="m1" />)
    await screen.findByText('Tarjeta para huéspedes')
    await waitFor(() => expect(api.getMisLocales).toHaveBeenCalled())
    await new Promise(r => setTimeout(r, 0))
    expect(screen.queryByText(ENVIAR)).toBeNull()
    expect(screen.getByText('⬇ Tarjeta para imprimir (PDF A5)')).toBeTruthy()
  })

  it('manager de su local: ve el envío', async () => {
    rol.v = 'manager'
    preparar(referente())
    render(<Miembros abrirId="m1" />)
    await screen.findByText(ENVIAR)
  })

  it('referente dado de baja: sin tarjeta', async () => {
    preparar(referente({ estado: 'baja' }))
    render(<Miembros abrirId="m1" />)
    await screen.findByText('Regenerar QR')
    expect(screen.queryByText('Tarjeta para huéspedes')).toBeNull()
  })
})

describe('el componente por rol', () => {
  const props = { miembro: 'm1', nombre: 'Anfitriona Prueba', negocio: null, codigo: 'ABCD2345', locationId: 'local-a',
    tel: '80000000', misLocales: ['local-a'], onEditar: () => {}, onAviso: () => {} }
  it.each(['cajero', 'salonero', 'contador', null])('%s: nunca recibe «Enviar tarjeta por WhatsApp»', async r => {
    api.getLocalesClub.mockResolvedValue([])
    render(<TarjetaReferente {...props} rol={r} />)
    await screen.findByText('Tarjeta para huéspedes')
    expect(screen.queryByText(ENVIAR)).toBeNull()
  })
})
