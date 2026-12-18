// @vitest-environment happy-dom
// Mig 237 (decisión del dueño, 7-dic) · Miembros en modo caja (hoy en Club → Miembros del cajero): SOLO LECTURA. La base manda
// (club_caja_miembros y club_caja_solicitudes_socio filtran por local y nunca mandan el WhatsApp completo ni el token;
// su batería es scripts/sql/237_pruebas.sql). Acá: la pantalla en modo caja lee SOLO por esas funciones con el local de
// la caja, no muestra ningún botón que cambie algo, enmascara el WhatsApp y deja «Sumar como socio» en las solicitudes.
// Datos ficticios.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import type { MiembroCaja } from '../../shared/api/club'
import { filaDeCaja, usaMiembrosModoCaja, waEnmascarado } from './miembrosCaja'

const rol = vi.hoisted(() => ({ v: 'cajero' }))
const api = vi.hoisted(() => ({
  getMiembrosCaja: vi.fn(), getSolicitudesSocioCaja: vi.fn(), socioSumarRol: vi.fn(),
  // lo que el modo caja NO tiene que tocar (tablas del Club, contacto, código, token, gestión)
  getMiembros: vi.fn(), getSaldos: vi.fn(), getNegocios: vi.fn(), getRoles: vi.fn(), getMovimientos: vi.fn(),
  getContacto: vi.fn(), codigoMiembro: vi.fn(), tokenPortal: vi.fn(), getLocalesClub: vi.fn(), getMisLocales: vi.fn(),
  getSociosPorConfirmar: vi.fn(), getSolicitudesSocio: vi.fn(), getPendientesAprobacion: vi.fn(), getEdadSocio: vi.fn(),
  getVisitasSocio: vi.fn(),   // 240: la ficha de la caja no trae visitas (club_socio_visitas es owner/manager)
}))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: rol.v, full_name: 'Prueba' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/club', async orig => ({ ...(await orig<typeof import('../../shared/api/club')>()), ...api }))

import Miembros from './Miembros'

const LOCAL = 'local-caja-prueba'
const fila = (x: Partial<MiembroCaja> = {}): MiembroCaja => ({
  id: 'm1', nombre: 'Persona Prueba', tipo: 'referente', estado: 'activo', negocio_id: 'n1', negocio: 'Negocio Prueba',
  roles: [{ rol: 'referente', estado: 'activo' }, { rol: 'socio', estado: 'pendiente' }],
  personas: 7, creditos: 1, personas_proximo_credito: 2, ultima_actividad: null, wa_ultimos4: '3001', ...x,
})
const NO_TOCA = ['getMiembros', 'getSaldos', 'getNegocios', 'getRoles', 'getMovimientos', 'getContacto', 'codigoMiembro',
  'tokenPortal', 'getSociosPorConfirmar', 'getSolicitudesSocio', 'getPendientesAprobacion', 'getEdadSocio', 'getVisitasSocio'] as const
const casilla = (l: RegExp) => screen.getByText(l).parentElement!.querySelector('input') as HTMLInputElement

beforeEach(() => {
  cleanup()
  for (const f of Object.values(api)) f.mockReset()
  rol.v = 'cajero'
  api.getMiembrosCaja.mockResolvedValue([fila(), fila({ id: 'm2', nombre: 'Socia Prueba', tipo: 'socio', negocio_id: null, negocio: null,
    roles: [{ rol: 'socio', estado: 'activo' }], wa_ultimos4: null })])
  api.getSolicitudesSocioCaja.mockResolvedValue([])
  api.socioSumarRol.mockResolvedValue({ miembro_id: 'm1', estado: 'activo', provisional_hasta: '2026-12-14T18:00:00Z', solicitud_atendida: true, portal_cambia: false })
})

describe('reglas puras', () => {
  it('quién usa el modo caja en Club → Miembros: solo el cajero (owner y manager tienen el completo; el resto, nada)', () => {
    expect(usaMiembrosModoCaja('cajero')).toBe(true)
    for (const r of ['owner', 'manager', 'contador', 'salonero', 'bartender', 'cocina', null, undefined]) expect(usaMiembrosModoCaja(r)).toBe(false)
  })
  it('WhatsApp enmascarado: solo los últimos 4, aunque llegue más', () => {
    expect(waEnmascarado('3001')).toBe('···· 3001')
    expect(waEnmascarado('+1 555 023 001')).toBe('···· 3001')
    expect(waEnmascarado('80000042')).toBe('···· 0042')
    expect(waEnmascarado('80000042')).not.toMatch(/8000/)
    expect(waEnmascarado(null)).toBe('—')
    expect(waEnmascarado('12')).toBe('—')
  })
  it('la fila de la caja no trae contacto ni token', () => {
    const f = filaDeCaja(fila())
    expect(f.saldo?.personas).toBe(7)
    expect(Object.keys(f)).not.toEqual(expect.arrayContaining(['telefono']))
    for (const k of ['telefono', 'email', 'token_portal', 'codigo']) expect(k in f).toBe(false)
  })
})

describe('Miembros en modo caja (solo lectura)', () => {
  it('lee SOLO por club_caja_miembros con el local de la caja; nada de las tablas, contacto, código ni token', async () => {
    render(<Miembros caja={{ local: LOCAL }} />)
    expect(await screen.findByText('Persona Prueba')).toBeTruthy()
    expect(api.getMiembrosCaja).toHaveBeenCalledWith(LOCAL)
    await waitFor(() => expect(api.getSolicitudesSocioCaja).toHaveBeenCalledWith(LOCAL))
    for (const k of NO_TOCA) expect(api[k], k).not.toHaveBeenCalled()
    expect(screen.queryByText('+ Nuevo')).toBeNull()
  })

  it('la ficha: roles, estado, saldo y WhatsApp «···· 3001»; ningún botón de edición, baja, QR ni link del portal', async () => {
    render(<Miembros caja={{ local: LOCAL }} />)
    fireEvent.click(await screen.findByText('Persona Prueba'))
    expect(await screen.findByText(/···· 3001/)).toBeTruthy()
    expect(screen.getByText('Roles en el Club')).toBeTruthy()
    expect(screen.getByText(/Referente · activo/)).toBeTruthy()
    expect(screen.getByText(/Socio · pendiente/)).toBeTruthy()
    expect(screen.getByText('créditos')).toBeTruthy()
    for (const t of ['Editar', '⎘ Link del portal', 'Regenerar QR', 'Mandar por WhatsApp', '⬇ QR', 'Activar como anfitrión',
      '＋ Sumar como socio del Local Club', 'Guardar', 'Historial', 'Historial de créditos', 'Visitas',
      // IDEA A-008: la tarjeta del referente y su envío por WhatsApp no son del cajero
      'Tarjeta para huéspedes', 'Enviar tarjeta por WhatsApp', '⬇ Tarjeta para imprimir (PDF A5)', '⬇ Imagen para WhatsApp (PNG)']) expect(screen.queryByText(t), t).toBeNull()
    expect(document.body.textContent).not.toMatch(/Tel\.:|Email:/)
    for (const k of NO_TOCA) expect(api[k], k).not.toHaveBeenCalled()
  })

  it('«Solicitudes para atender en caja»: «Sumar como socio» manda el local de la caja y vuelve a leer la lista', async () => {
    api.getSolicitudesSocioCaja.mockResolvedValueOnce([
      { miembro_id: 'm1', nombre: 'Persona Prueba', estado_socio: 'sin rol de socio', creada_en: '2026-12-06T18:00:00Z' },
    ])
    render(<Miembros caja={{ local: LOCAL }} />)
    await screen.findByText('Solicitudes para atender en caja')
    fireEvent.click(screen.getByText('Sumar como socio'))
    fireEvent.click(casilla(/Verifiqué que es local/)); fireEvent.click(casilla(/Es mayor de 18 años/))
    const boton = screen.getAllByText('Sumar como socio').map(b => b.closest('button') as HTMLButtonElement).find(b => !b.disabled)!
    fireEvent.click(boton)
    await waitFor(() => expect(api.socioSumarRol).toHaveBeenCalledWith('m1', true, true, LOCAL))
    expect(await screen.findByText(/El link de su portal no cambia/)).toBeTruthy()
    await waitFor(() => expect(api.getMiembrosCaja).toHaveBeenCalledTimes(2))
  })

  it('si la base dice que no (otro local o sin permiso), lo muestra y no inventa una lista', async () => {
    api.getMiembrosCaja.mockReset().mockRejectedValue(Object.assign(new Error('Sin permiso en ese local'), { code: '42501' }))
    render(<Miembros caja={{ local: LOCAL }} />)
    expect(await screen.findByText(/no tiene permiso/)).toBeTruthy()
    expect(screen.queryByText('Persona Prueba')).toBeNull()
  })
})
