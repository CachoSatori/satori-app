// @vitest-environment happy-dom
// Mig 236 · Escanear: al escanear el QR de un anfitrión, owner y manager ven «Sumar como socio» si no es socio (o lo era
// y se dio de baja). El cajero no lo ve; si ya es socio, tampoco; si no se puede leer su rol de socio, tampoco.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { ResolverReferente } from '../../shared/api/club'

const rol = vi.hoisted(() => ({ v: 'manager' }))
const api = vi.hoisted(() => ({
  resolverQR: vi.fn(), getPedidosAbiertos: vi.fn(), getFacturasRecientes: vi.fn(), buscarFacturas: vi.fn(),
  getEdadSocio: vi.fn(), socioSumarRol: vi.fn(), getTarjetaManualActiva: vi.fn(),
}))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: rol.v, full_name: 'Prueba' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/club', async orig => ({ ...(await orig<typeof import('../../shared/api/club')>()), ...api }))

import Escanear from './Escanear'

const ficha: ResolverReferente = {
  tipo: 'referente',
  datos: {
    id: 'm1', nombre: 'Persona Prueba', tipo_miembro: 'referente', negocio: null, estado: 'activo',
    personas: 18, creditos: 3, personas_proximo: 3, personas_por_credito: 6, valor_credito_crc: 1000,
    canjeado_hoy: 0, canje_min: 1, canje_paso: 0.5, max_creditos_por_visita: 2, tarjeta_manual_activa: false,
    sin_creditos: false, personas_mes: 4,
  },
}

async function escanear() {
  render(<Escanear />)
  fireEvent.change(screen.getByPlaceholderText('Cupón, canje, socio o pase'), { target: { value: 'ABCDEFGH' } })
  fireEvent.click(screen.getByText('Ver'))
  await screen.findByText('Persona Prueba')
}

beforeEach(() => {
  rol.v = 'manager'
  for (const f of Object.values(api)) f.mockReset()
  api.resolverQR.mockResolvedValue(ficha)
  api.getPedidosAbiertos.mockResolvedValue([]); api.getFacturasRecientes.mockResolvedValue([]); api.buscarFacturas.mockResolvedValue([])
  api.getTarjetaManualActiva.mockResolvedValue(false)
})

describe('Escanear · «Sumar como socio» (mig 236)', () => {
  it('manager, anfitrión sin rol de socio: lo ve, pide las dos casillas y manda (miembro, true, true)', async () => {
    api.getEdadSocio.mockResolvedValue(null)
    api.socioSumarRol.mockResolvedValue({ miembro_id: 'm1', estado: 'activo', provisional_hasta: '2026-12-14T18:00:00Z',
                                          solicitudes_atendidas: 0, link_portal_cambia: false })
    await escanear()
    fireEvent.click(await screen.findByText('＋ Sumar como socio'))
    fireEvent.click(screen.getByLabelText(/Verifiqué que es local/))
    fireEvent.click(screen.getByLabelText(/Es mayor de 18/))
    fireEvent.click(screen.getByRole('button', { name: 'Sumar como socio' }))
    await screen.findByText(/ya es también socio del Local Club/)
    expect(api.socioSumarRol).toHaveBeenCalledWith('m1', true, true)
  })
  it('socio dado de baja: lo ve', async () => {
    api.getEdadSocio.mockResolvedValue({ estado: 'baja', baja_por: 'socio', alta_por: 'caja', validado_en: null, mayor_edad_en: null })
    await escanear()
    expect(await screen.findByText('＋ Sumar como socio')).toBeTruthy()
  })
  it('ya socio, o no se pudo leer: no lo ve', async () => {
    api.getEdadSocio.mockResolvedValue({ estado: 'activo', baja_por: null, alta_por: 'caja', validado_en: null, mayor_edad_en: null })
    await escanear()
    await waitFor(() => expect(api.getEdadSocio).toHaveBeenCalled())
    expect(screen.queryByText('＋ Sumar como socio')).toBeNull()
  })
  it('cajero: no lo ve ni pregunta', async () => {
    rol.v = 'cajero'
    api.getEdadSocio.mockResolvedValue(null)
    await escanear()
    expect(screen.queryByText('＋ Sumar como socio')).toBeNull()
    expect(api.getEdadSocio).not.toHaveBeenCalled()
  })
})
