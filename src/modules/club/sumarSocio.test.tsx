// @vitest-environment happy-dom
// Mig 236: «Sumar como socio» a un miembro del Club con otro rol (referente, concierge o equipo). La base
// (club_socio_sumar_rol) manda; acá se prueba que la pantalla pide las dos casillas, manda lo que corresponde, avisa
// del link del portal y de la confirmación por otra persona, y que el botón aparece donde tiene que aparecer: la ficha
// (owner y manager; no el cajero) y «Solicitudes para atender en caja» (solo «sin rol de socio»).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { configurarClubUrl } from './qrFormato'
import type { ClubMiembro, ClubRol, SumarSocio as Respuesta } from '../../shared/api/club'
import { fichaPideSumarSocio, puedeSumarSocio, textoSumarSocio } from './sumarSocioTexto'

const rol = vi.hoisted(() => ({ v: 'owner' }))
const api = vi.hoisted(() => ({
  getMiembros: vi.fn(), getSaldos: vi.fn(), getNegocios: vi.fn(), getRoles: vi.fn(), getMovimientos: vi.fn(),
  getContacto: vi.fn(), codigoMiembro: vi.fn(), getLocalesClub: vi.fn(), getMisLocales: vi.fn(), tokenPortal: vi.fn(),
  getSociosPorConfirmar: vi.fn(), getSolicitudesSocio: vi.fn(), getPendientesAprobacion: vi.fn(), socioSumarRol: vi.fn(),
}))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: rol.v, full_name: 'Prueba' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/club', async orig => ({ ...(await orig<typeof import('../../shared/api/club')>()), ...api }))

import Miembros, { Solicitudes } from './Miembros'

const anfitrion = (x: Partial<ClubMiembro> = {}): ClubMiembro => ({
  id: 'm1', tipo: 'referente', nombre: 'Referente Ficticio', negocio_id: null, estado: 'activo', origen: 'app',
  created_at: '2026-10-01T12:00:00Z', location_id: 'local-a', ...x,
})
const rolRef: ClubRol = { miembro_id: 'm1', rol: 'referente', estado: 'activo', desde: '2026-10-01T12:00:00Z', alta_por: 'app' }
const RESP: Respuesta = { miembro_id: 'm1', estado: 'activo', provisional_hasta: '2026-12-14T18:00:00Z', solicitudes_atendidas: 0, link_portal_cambia: false }

function preparar(roles: ClubRol[] = [rolRef]) {
  api.getMiembros.mockResolvedValue([anfitrion()]); api.getSaldos.mockResolvedValue([]); api.getNegocios.mockResolvedValue([])
  api.getRoles.mockResolvedValue(roles); api.getMovimientos.mockResolvedValue([])
  api.getContacto.mockResolvedValue({ miembro_id: 'm1', telefono: null, email: null, optin_whatsapp: false, optin_email: false })
  api.codigoMiembro.mockResolvedValue('ABCDEFGH'); api.getLocalesClub.mockResolvedValue([])
  api.getSociosPorConfirmar.mockResolvedValue([]); api.getSolicitudesSocio.mockResolvedValue([]); api.getPendientesAprobacion.mockResolvedValue([])
  api.getMisLocales.mockResolvedValue(['local-a'])
}

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset()
  rol.v = 'owner'
  configurarClubUrl('https://club.ejemplo.test')
})

describe('reglas puras', () => {
  it('quién ve el botón: owner y manager; nadie más', () => {
    expect(puedeSumarSocio('owner')).toBe(true)
    expect(puedeSumarSocio('manager')).toBe(true)
    for (const r of ['cajero', 'contador', 'salonero', null, undefined]) expect(puedeSumarSocio(r)).toBe(false)
  })
  it('la ficha lo pide: anfitrión activo sin socio, o con el socio de baja; no si ya es socio, está pendiente o no es anfitrión', () => {
    expect(fichaPideSumarSocio('activo', [{ rol: 'referente', estado: 'activo' }])).toBe(true)
    expect(fichaPideSumarSocio('activo', [{ rol: 'equipo', estado: 'activo' }, { rol: 'socio', estado: 'baja' }])).toBe(true)
    expect(fichaPideSumarSocio('activo', [{ rol: 'referente', estado: 'activo' }, { rol: 'socio', estado: 'activo' }])).toBe(false)
    expect(fichaPideSumarSocio('activo', [{ rol: 'referente', estado: 'activo' }, { rol: 'socio', estado: 'pendiente' }])).toBe(false)
    expect(fichaPideSumarSocio('activo', [{ rol: 'socio', estado: 'baja' }])).toBe(false)
    expect(fichaPideSumarSocio('activo', [{ rol: 'referente', estado: 'baja' }])).toBe(false)
    expect(fichaPideSumarSocio('baja', [{ rol: 'referente', estado: 'activo' }])).toBe(false)
  })
  it('el aviso dice provisional, que confirma otro y qué pasa con el link', () => {
    const t = textoSumarSocio('Ana', RESP)
    expect(t).toContain('activo provisional')
    expect(t).toContain('Altas por confirmar')
    expect(t).toContain('link del portal es el mismo')
    expect(textoSumarSocio('Ana', { ...RESP, link_portal_cambia: true })).toContain('cambió: mandale el nuevo')
    expect(textoSumarSocio('Ana', { ...RESP, solicitudes_atendidas: 1 })).toContain('solicitud quedó atendida')
  })
})

describe('Miembros → ficha del anfitrión → «Sumar como socio»', () => {
  it('owner: sin las dos casillas no manda; con las dos manda (miembro, true, true) y avisa', async () => {
    preparar()
    api.socioSumarRol.mockResolvedValue(RESP)
    render(<Miembros abrirId="m1" />)
    fireEvent.click(await screen.findByText('＋ Sumar como socio'))
    const boton = screen.getByRole('button', { name: 'Sumar como socio' })
    expect((boton as HTMLButtonElement).disabled).toBe(true)
    const local = screen.getByLabelText(/Verifiqué que es local/), mayor = screen.getByLabelText(/Es mayor de 18/)
    fireEvent.click(local)                                            // solo «local»: no
    expect((boton as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(local); fireEvent.click(mayor)                    // solo «mayor de 18»: no
    expect((boton as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(local)                                            // las dos: sí
    expect((boton as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(boton)
    await screen.findByText(/ya es también socio del Local Club/)
    expect(api.socioSumarRol).toHaveBeenCalledWith('m1', true, true)
  })
  it('el error de la base se muestra (p. ej. ficha de otro local)', async () => {
    preparar(); rol.v = 'manager'
    api.socioSumarRol.mockRejectedValue({ code: '42501', message: 'Ficha de otro local' })
    render(<Miembros abrirId="m1" />)
    fireEvent.click(await screen.findByText('＋ Sumar como socio'))
    fireEvent.click(screen.getByLabelText(/Verifiqué que es local/))
    fireEvent.click(screen.getByLabelText(/Es mayor de 18/))
    fireEvent.click(screen.getByRole('button', { name: 'Sumar como socio' }))
    await waitFor(() => expect(api.socioSumarRol).toHaveBeenCalled())
    expect(await screen.findByText(/Esta ficha es de otro local/)).toBeTruthy()
  })
  it('ya socio: no aparece el botón', async () => {
    preparar([rolRef, { ...rolRef, rol: 'socio' }])
    render(<Miembros abrirId="m1" />)
    await screen.findByText('Historial')
    expect(screen.queryByText('＋ Sumar como socio')).toBeNull()
  })
})

describe('«Solicitudes para atender en caja»', () => {
  it('«sin rol de socio» tiene el botón y, al sumarlo, se vuelve a leer la lista; las otras no', async () => {
    api.getSolicitudesSocio.mockResolvedValueOnce([
      { miembro_id: 'm1', nombre: 'Referente Ficticio', estado_socio: 'sin rol de socio', creada_en: '2026-12-01T12:00:00Z' },
      { miembro_id: 'm2', nombre: 'Socia Ficticia', estado_socio: 'pendiente', creada_en: '2026-12-01T12:00:00Z' },
    ]).mockResolvedValue([])
    api.socioSumarRol.mockResolvedValue({ ...RESP, solicitudes_atendidas: 1 })
    const onCambio = vi.fn().mockResolvedValue(undefined)
    render(<Solicitudes onCambio={onCambio} />)
    const botones = await screen.findAllByText('＋ Sumar como socio')
    expect(botones).toHaveLength(1)
    fireEvent.click(botones[0])
    fireEvent.click(screen.getByLabelText(/Verifiqué que es local/))
    fireEvent.click(screen.getByLabelText(/Es mayor de 18/))
    fireEvent.click(screen.getByRole('button', { name: 'Sumar como socio' }))
    await screen.findByText(/solicitud quedó atendida/)
    expect(api.socioSumarRol).toHaveBeenCalledWith('m1', true, true)
    await waitFor(() => expect(api.getSolicitudesSocio).toHaveBeenCalledTimes(2))
    expect(onCambio).toHaveBeenCalled()
  })
})
