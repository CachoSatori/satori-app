// @vitest-environment happy-dom
// Decisión del dueño (7-dic, opción b) · Escanear → socio con alta PROVISIONAL: a un manager u owner DISTINTO de quien
// cargó el alta se le ofrece «Confirmar alta ahora»; al cajero y a quien la cargó, no (el aviso de siempre). La base manda
// (club_socio_confirmar: «La cargaste vos…», 42501 a cajero): acá se prueba qué OFRECE la pantalla, que llame a la RPC de
// siempre, que el error de la base se vea tal cual y que la visita siga en pantalla.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { ResolverSocio, SocioPorConfirmar } from '../../shared/api/club'
import { ofreceConfirmarEnEscaneo, NOTA_CONFIRMAR_ESCANEO } from './confirmarAltaReglas'

const rol = vi.hoisted(() => ({ v: 'manager' }))
const api = vi.hoisted(() => ({
  resolverQR: vi.fn(), getEdadSocio: vi.fn(), getPedidosAbiertos: vi.fn(), getFacturasRecientes: vi.fn(), buscarFacturas: vi.fn(),
  getCumpleEnCaja: vi.fn(), getTarjetaManualActiva: vi.fn(), getSociosPorConfirmar: vi.fn(), socioConfirmar: vi.fn(),
  registrarVisitaSocio: vi.fn(),
}))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: rol.v, full_name: 'Prueba' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/club', async orig => ({ ...(await orig<typeof import('../../shared/api/club')>()), ...api }))

import Escanear from './Escanear'

const HASTA = '2026-12-14T18:00:00Z'
const socio = (x: Partial<ResolverSocio['datos']> = {}): ResolverSocio => ({
  tipo: 'socio',
  datos: { id: 's1', nombre: 'Socia Prueba', persona_estado: 'activo', estado: 'activo', desde: '2026-12-07T12:00:00Z',
           alta_por: 'caja', provisional_hasta: HASTA, es_anfitrion: false, ...x },
})
const fila = (x: Partial<SocioPorConfirmar> = {}): SocioPorConfirmar => ({
  miembro_id: 's1', nombre: 'Socia Prueba', alta_por: 'caja', registrado_por: 'Cajero Prueba', provisional_hasta: HASTA,
  puedo_confirmar: true, ...x,
})
const BOTON = 'Confirmar alta ahora'
const AVISO_CAJA = /falta que la confirme un manager/
const AVISO_OFRECE = /confirmala ahora que tenés a la persona enfrente/

async function escanear(d: ResolverSocio = socio()) {
  api.resolverQR.mockResolvedValue(d)
  render(<Escanear />)
  fireEvent.change(screen.getByPlaceholderText('Cupón, canje, socio o pase'), { target: { value: 'ABCDEFGH' } })
  fireEvent.click(screen.getByText('Ver'))
  await screen.findByText('Socia Prueba')
}

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset()
  rol.v = 'manager'
  api.getPedidosAbiertos.mockResolvedValue([]); api.getFacturasRecientes.mockResolvedValue([]); api.buscarFacturas.mockResolvedValue([])
  api.getCumpleEnCaja.mockResolvedValue(null); api.getTarjetaManualActiva.mockResolvedValue(false)
  api.getSociosPorConfirmar.mockResolvedValue([fila()])
  api.socioConfirmar.mockResolvedValue(true)
})

describe('regla pura', () => {
  it('solo manager u owner, con el alta en su lista y sin haberla cargado', () => {
    expect(ofreceConfirmarEnEscaneo('manager', fila())).toBe(true)
    expect(ofreceConfirmarEnEscaneo('owner', fila())).toBe(true)
    expect(ofreceConfirmarEnEscaneo('manager', fila({ puedo_confirmar: false }))).toBe(false)
    expect(ofreceConfirmarEnEscaneo('manager', null)).toBe(false)
    for (const r of ['cajero', 'contador', 'salonero', null, undefined]) expect(ofreceConfirmarEnEscaneo(r, fila())).toBe(false)
  })
})

describe('Escanear → socio provisional → «Confirmar alta ahora»', () => {
  it('manager distinto de quien la cargó: se ofrece, llama a la RPC de siempre y el aviso desaparece', async () => {
    await escanear()
    expect(await screen.findByText(AVISO_OFRECE)).toBeTruthy()
    fireEvent.click(screen.getByText(BOTON))
    await waitFor(() => expect(api.socioConfirmar).toHaveBeenCalledWith('s1', NOTA_CONFIRMAR_ESCANEO))
    expect(api.socioConfirmar).toHaveBeenCalledTimes(1)
    expect(await screen.findByText(/Alta de Socia Prueba confirmada/)).toBeTruthy()
    expect(screen.queryByText(AVISO_OFRECE)).toBeNull()
    expect(screen.queryByText(AVISO_CAJA)).toBeNull()
    expect(screen.queryByText(BOTON)).toBeNull()
    // la visita sigue igual: el recuadro para registrarla está en pantalla y no se registró nada solo
    expect(screen.getByText(/Este QR identifica al socio/)).toBeTruthy()
    expect(api.registrarVisitaSocio).not.toHaveBeenCalled()
  })

  it('owner distinto: también se ofrece', async () => {
    rol.v = 'owner'
    await escanear()
    expect(await screen.findByText(BOTON)).toBeTruthy()
  })

  it('cajero: no se ofrece (ni se lee la lista) y queda el aviso de siempre', async () => {
    rol.v = 'cajero'
    await escanear()
    expect(screen.getByText(AVISO_CAJA)).toBeTruthy()
    expect(screen.queryByText(BOTON)).toBeNull()
    expect(api.getSociosPorConfirmar).not.toHaveBeenCalled()
  })

  it('el manager que cargó el alta: no se ofrece; dice que la confirma otra persona', async () => {
    api.getSociosPorConfirmar.mockResolvedValue([fila({ puedo_confirmar: false })])
    await escanear()
    expect(await screen.findByText(/La cargaste vos: la confirma otro manager u owner/)).toBeTruthy()
    expect(screen.queryByText(BOTON)).toBeNull()
    expect(api.socioConfirmar).not.toHaveBeenCalled()
  })

  it('no está en su lista (otro local): aviso de siempre, sin botón', async () => {
    api.getSociosPorConfirmar.mockResolvedValue([fila({ miembro_id: 'otro' })])
    await escanear()
    await waitFor(() => expect(api.getSociosPorConfirmar).toHaveBeenCalled())
    expect(screen.getByText(AVISO_CAJA)).toBeTruthy()
    expect(screen.queryByText(BOTON)).toBeNull()
  })

  it('la lectura falla: aviso de siempre, sin botón', async () => {
    api.getSociosPorConfirmar.mockRejectedValue(new Error('Sin permiso'))
    await escanear()
    await waitFor(() => expect(api.getSociosPorConfirmar).toHaveBeenCalled())
    expect(screen.getByText(AVISO_CAJA)).toBeTruthy()
    expect(screen.queryByText(BOTON)).toBeNull()
  })

  it('el error de la base se muestra tal cual y el aviso con el botón queda', async () => {
    api.socioConfirmar.mockRejectedValue({ code: 'P0001', message: 'La cargaste vos: la confirma otro manager u owner' })
    await escanear()
    fireEvent.click(await screen.findByText(BOTON))
    expect(await screen.findByText('La cargaste vos: la confirma otro manager u owner')).toBeTruthy()
    expect(screen.getByText(AVISO_OFRECE)).toBeTruthy()
    expect(screen.getByText(BOTON)).toBeTruthy()
  })

  it('socio sin alta provisional (ya confirmado): ni aviso ni botón', async () => {
    await escanear(socio({ provisional_hasta: null }))
    expect(screen.queryByText(/Alta provisional/)).toBeNull()
    expect(screen.queryByText(BOTON)).toBeNull()
    expect(api.getSociosPorConfirmar).not.toHaveBeenCalled()
  })
})
