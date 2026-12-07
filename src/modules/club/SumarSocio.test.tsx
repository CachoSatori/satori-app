// @vitest-environment happy-dom
// Mig 236 (decisión del dueño, 7-dic) · «Sumar como socio»: alguien que ya está en el Club con otro rol suma el rol de
// socio sin otra ficha. La base manda (club_socio_sumar_rol; su batería es scripts/sql/236_pruebas.sql): acá se prueba que
// la pantalla lo ofrezca a quien corresponde, que el botón espere las DOS casillas, que mande el dato y que diga que el
// link del portal no cambia; y que la solicitud de la autoalta se atienda desde su lista.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { ClubMiembro, ClubRol, EdadSocio, ResolverReferente } from '../../shared/api/club'
import { ofreceSumarSocio, ofreceSumarDesdeSolicitud, puedeSumarSocio, textoSumado } from './sumarSocioReglas'

const rol = vi.hoisted(() => ({ v: 'cajero' }))
const api = vi.hoisted(() => ({
  resolverQR: vi.fn(), getEdadSocio: vi.fn(), socioSumarRol: vi.fn(), getPedidosAbiertos: vi.fn(), getFacturasRecientes: vi.fn(),
  buscarFacturas: vi.fn(),
  getMiembros: vi.fn(), getSaldos: vi.fn(), getNegocios: vi.fn(), getRoles: vi.fn(), getMovimientos: vi.fn(),
  getContacto: vi.fn(), codigoMiembro: vi.fn(), getLocalesClub: vi.fn(), getMisLocales: vi.fn(),
  getSociosPorConfirmar: vi.fn(), getSolicitudesSocio: vi.fn(), getPendientesAprobacion: vi.fn(),
}))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: rol.v, full_name: 'Prueba' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/club', async orig => ({ ...(await orig<typeof import('../../shared/api/club')>()), ...api }))

import Escanear from './Escanear'
import Miembros from './Miembros'

const ficha = (extra: Partial<ResolverReferente['datos']> = {}): ResolverReferente => ({
  tipo: 'referente',
  datos: {
    id: 'm1', nombre: 'Persona Prueba', tipo_miembro: 'referente', negocio: null, estado: 'activo',
    personas: 18, creditos: 3, personas_proximo: 3, personas_por_credito: 6, valor_credito_crc: 1000,
    canjeado_hoy: 0, canje_min: 1, canje_paso: 0.5, max_creditos_por_visita: 2, tarjeta_manual_activa: false,
    sin_creditos: false, personas_mes: 4, ...extra,
  },
})
const rolSocio = (x: Partial<EdadSocio> = {}): EdadSocio =>
  ({ estado: 'activo', baja_por: null, alta_por: 'caja', validado_en: '2026-11-01T12:00:00Z', mayor_edad_en: '2026-11-01T12:00:00Z', ...x })
const HASTA = '2026-12-14T18:00:00Z'
const casilla = (l: RegExp) => screen.getByText(l).parentElement!.querySelector('input') as HTMLInputElement
const botonSumar = () => screen.getByText('Sumar como socio').closest('button') as HTMLButtonElement

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset()
  rol.v = 'cajero'
  api.getPedidosAbiertos.mockResolvedValue([]); api.getFacturasRecientes.mockResolvedValue([]); api.buscarFacturas.mockResolvedValue([])
  api.socioSumarRol.mockResolvedValue({ miembro_id: 'm1', estado: 'activo', provisional_hasta: HASTA, solicitud_atendida: true, portal_cambia: false })
})

describe('reglas puras', () => {
  it('quién puede: owner, manager y cajero (los que hoy validan socios); el resto no', () => {
    for (const r of ['owner', 'manager', 'cajero']) expect(puedeSumarSocio(r)).toBe(true)
    for (const r of ['contador', 'salonero', 'bartender', null, undefined]) expect(puedeSumarSocio(r)).toBe(false)
  })
  it('se ofrece solo sin rol de socio o con el rol de baja; si no se pudo leer, no', () => {
    expect(ofreceSumarSocio(null)).toBe(true)
    expect(ofreceSumarSocio(rolSocio({ estado: 'baja', baja_por: 'socio' }))).toBe(true)
    expect(ofreceSumarSocio(rolSocio())).toBe(false)
    expect(ofreceSumarSocio(rolSocio({ estado: 'pendiente' }))).toBe(false)
    expect(ofreceSumarSocio(undefined)).toBe(false)
    expect(ofreceSumarDesdeSolicitud('sin rol de socio')).toBe(true)
    expect(ofreceSumarDesdeSolicitud('baja')).toBe(true)
    expect(ofreceSumarDesdeSolicitud('pendiente')).toBe(false)
    expect(ofreceSumarDesdeSolicitud('activo')).toBe(false)
  })
  it('el texto dice que el link del portal NO cambia y que confirma otro manager', () => {
    const t = textoSumado('Ana', HASTA)
    expect(t).toMatch(/El link de su portal no cambia/)
    expect(t).toMatch(/un manager confirma el alta/)
    expect(t).toMatch(/Sus créditos y su rol de anfitrión siguen igual/)
  })
})

async function escanear() {
  api.resolverQR.mockResolvedValue(ficha())
  render(<Escanear />)
  fireEvent.change(screen.getByPlaceholderText('Cupón, canje, socio o pase'), { target: { value: 'ABCDEFGH' } })
  fireEvent.click(screen.getByText('Ver'))
  await screen.findByText('Persona Prueba')
}

describe('Escanear → ficha del anfitrión → «Sumar como socio del Local Club»', () => {
  it('cajero, sin rol de socio: el botón espera las dos casillas, manda (m1, true, true) y dice que el portal no cambia', async () => {
    api.getEdadSocio.mockResolvedValue(null)
    await escanear()
    fireEvent.click(await screen.findByText('＋ Sumar como socio del Local Club'))
    expect(botonSumar().disabled).toBe(true)
    fireEvent.click(casilla(/Verifiqué que es local/))
    expect(botonSumar().disabled).toBe(true)
    fireEvent.click(botonSumar())
    expect(api.socioSumarRol).not.toHaveBeenCalled()
    fireEvent.click(casilla(/Es mayor de 18 años/))
    expect(botonSumar().disabled).toBe(false)
    fireEvent.click(botonSumar())
    await waitFor(() => expect(api.socioSumarRol).toHaveBeenCalledWith('m1', true, true))
    expect(await screen.findByText(/El link de su portal no cambia/)).toBeTruthy()
    expect(screen.queryByText('＋ Sumar como socio del Local Club')).toBeNull()
    expect(screen.getByText('Persona Prueba')).toBeTruthy()   // la ficha sigue abierta: la caja sigue con la cuenta
  })

  it('el error de la base se muestra y no se cierra el formulario', async () => {
    api.getEdadSocio.mockResolvedValue(null)
    api.socioSumarRol.mockRejectedValue({ code: '42501', message: 'Ficha de otro local' })
    await escanear()
    fireEvent.click(await screen.findByText('＋ Sumar como socio del Local Club'))
    fireEvent.click(casilla(/Verifiqué que es local/)); fireEvent.click(casilla(/Es mayor de 18 años/))
    fireEvent.click(botonSumar())
    await waitFor(() => expect(api.socioSumarRol).toHaveBeenCalled())
    expect(await screen.findByText(/otro local|permiso/i)).toBeTruthy()
    expect(screen.getByText('Sumar como socio')).toBeTruthy()
  })

  it('ya es socio (activo): no se ofrece', async () => {
    api.getEdadSocio.mockResolvedValue(rolSocio())
    await escanear()
    await waitFor(() => expect(api.getEdadSocio).toHaveBeenCalledWith('m1'))
    expect(screen.queryByText('＋ Sumar como socio del Local Club')).toBeNull()
  })

  it('socio de baja: se ofrece (el alta en caja lo rehace)', async () => {
    api.getEdadSocio.mockResolvedValue(rolSocio({ estado: 'baja', baja_por: 'socio' }))
    await escanear()
    expect(await screen.findByText('＋ Sumar como socio del Local Club')).toBeTruthy()
  })

  it('contador y salonero: ni el botón ni la lectura del rol', async () => {
    for (const r of ['contador', 'salonero']) {
      rol.v = r
      api.getEdadSocio.mockReset().mockResolvedValue(null)
      const { unmount } = render(<Escanear />)
      api.resolverQR.mockResolvedValue(ficha())
      fireEvent.change(screen.getByPlaceholderText('Cupón, canje, socio o pase'), { target: { value: 'ABCDEFGH' } })
      fireEvent.click(screen.getByText('Ver'))
      await screen.findByText('Persona Prueba')
      expect(screen.queryByText('＋ Sumar como socio del Local Club')).toBeNull()
      expect(api.getEdadSocio).not.toHaveBeenCalled()
      unmount()
    }
  })
})

const referente = (x: Partial<ClubMiembro> = {}): ClubMiembro => ({
  id: 'm1', tipo: 'referente', nombre: 'Persona Prueba', negocio_id: null, estado: 'activo', origen: 'app',
  created_at: '2026-10-01T12:00:00Z', location_id: 'local-a', ...x,
})
const rolRef: ClubRol = { miembro_id: 'm1', rol: 'referente', estado: 'activo', desde: '2026-10-01T12:00:00Z', alta_por: 'app' }

function prepararMiembros(solicitudes: Array<{ miembro_id: string; nombre: string; estado_socio: string; creada_en: string }>) {
  api.getMiembros.mockResolvedValue([referente()]); api.getSaldos.mockResolvedValue([]); api.getNegocios.mockResolvedValue([])
  api.getRoles.mockResolvedValue([rolRef]); api.getMovimientos.mockResolvedValue([])
  api.getContacto.mockResolvedValue({ miembro_id: 'm1', telefono: null, email: null, optin_whatsapp: false, optin_email: false })
  api.codigoMiembro.mockResolvedValue('ABCDEFGH'); api.getLocalesClub.mockResolvedValue([]); api.getMisLocales.mockResolvedValue(['local-a'])
  api.getSociosPorConfirmar.mockResolvedValue([]); api.getPendientesAprobacion.mockResolvedValue([])
  api.getSolicitudesSocio.mockResolvedValueOnce(solicitudes).mockResolvedValue([])
}

describe('Miembros → Socios → «Solicitudes para atender en caja»', () => {
  beforeEach(() => { rol.v = 'manager' })

  it('«sin rol de socio»: «Sumar como socio» con las casillas; al sumar, la lista se vuelve a leer y la fila sale', async () => {
    prepararMiembros([
      { miembro_id: 'm1', nombre: 'Persona Prueba', estado_socio: 'sin rol de socio', creada_en: '2026-12-06T18:00:00Z' },
      { miembro_id: 'm2', nombre: 'Otra Prueba', estado_socio: 'pendiente', creada_en: '2026-12-06T19:00:00Z' },
    ])
    render(<Miembros />)
    fireEvent.click(await screen.findByText('Socios'))
    await screen.findByText('Solicitudes para atender en caja')
    expect(screen.getAllByText('Sumar como socio')).toHaveLength(1)   // la pendiente se valida con «Validar socio»
    fireEvent.click(screen.getByText('Sumar como socio'))
    const boton = () => screen.getAllByText('Sumar como socio').map(b => b.closest('button') as HTMLButtonElement).find(b => b.disabled !== undefined)!
    expect(boton().disabled).toBe(true)
    fireEvent.click(casilla(/Verifiqué que es local/)); fireEvent.click(casilla(/Es mayor de 18 años/))
    fireEvent.click(boton())
    await waitFor(() => expect(api.socioSumarRol).toHaveBeenCalledWith('m1', true, true))
    expect(await screen.findByText(/El link de su portal no cambia/)).toBeTruthy()
    await waitFor(() => expect(api.getSolicitudesSocio).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByText('Otra Prueba')).toBeNull())
  })

  it('la ficha de un referente sin rol de socio ofrece «Sumar como socio del Local Club»', async () => {
    prepararMiembros([])
    api.getEdadSocio.mockResolvedValue(null)
    render(<Miembros />)
    fireEvent.click(await screen.findByText('Persona Prueba'))
    expect(await screen.findByText('＋ Sumar como socio del Local Club')).toBeTruthy()
    expect(api.getEdadSocio).toHaveBeenCalledWith('m1')
  })
})
