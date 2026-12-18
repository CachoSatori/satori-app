// @vitest-environment happy-dom
// Mig 281 (decisión del dueño, 18-dic) · Caja: al escanear el QR del ENCARGADO de un negocio cuyo equipo llegó a la meta,
// «Invitación grupal del equipo»: el cajero elige el pedido, carga cuántos integrantes vinieron (de 1 al tope) y
// confirma; se registra de una sola vez. Sin invitación (o si la lectura falla) no aparece nada.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { ResolverReferente } from '../../shared/api/club'
import { textoInvitacionUsada } from './encargadoTexto'

const api = vi.hoisted(() => ({
  resolverQR: vi.fn(), getPedidosAbiertos: vi.fn(), getFacturasRecientes: vi.fn(), buscarFacturas: vi.fn(),
  getInvitacionesCaja: vi.fn(), usarInvitacionGrupal: vi.fn(),
}))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'cajero', full_name: 'Prueba' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/club', async orig => ({ ...(await orig<typeof import('../../shared/api/club')>()), ...api }))

import Escanear from './Escanear'

const ficha: ResolverReferente = {
  tipo: 'referente',
  datos: {
    id: 'enc1', nombre: 'Encargada Ficticia', tipo_miembro: 'concierge_pm', negocio: 'Grupo Ficticio', estado: 'activo',
    personas: 0, creditos: 0, personas_proximo: 6, personas_por_credito: 6, valor_credito_crc: 1000,
    canjeado_hoy: 0, canje_min: 1, canje_paso: 0.5, max_creditos_por_visita: 2, tarjeta_manual_activa: false,
    sin_creditos: false, personas_mes: 0,
  },
}
const inv = { id: 'inv1', negocio: 'Tienda Ficticia', mes: '2026-12', vence_en: '2027-02-15T18:00:00Z', max_integrantes: 4, valor_credito_crc: 1000 }

async function escanear() {
  render(<Escanear />)
  fireEvent.change(screen.getByPlaceholderText('Cupón, canje, socio o pase'), { target: { value: 'ABCDEFGH' } })
  fireEvent.click(screen.getByText('Ver'))
  await screen.findByText('Encargada Ficticia')
}

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset()
  api.resolverQR.mockResolvedValue(ficha)
  api.getPedidosAbiertos.mockResolvedValue([{ pedido: '12', clave: 'pedido:20261201:12', mesa: '5', salonero: 'Salonero Ficticio', total_crc: 1000, pax: 4, actualizado: '2026-12-01T18:00:00Z' }])
  api.getFacturasRecientes.mockResolvedValue([])
  api.buscarFacturas.mockResolvedValue([])
})

describe('Escanear · invitación grupal del equipo (mig 281)', () => {
  it('sin invitaciones: no aparece nada', async () => {
    api.getInvitacionesCaja.mockResolvedValue([])
    await escanear()
    await waitFor(() => expect(api.getInvitacionesCaja).toHaveBeenCalledWith('enc1'))
    expect(screen.queryByText('Invitación grupal del equipo')).toBeNull()
  })

  it('si la lectura falla: no aparece nada y la ficha sigue', async () => {
    api.getInvitacionesCaja.mockRejectedValue(new Error('red'))
    await escanear()
    await waitFor(() => expect(api.getInvitacionesCaja).toHaveBeenCalled())
    expect(screen.queryByText('Invitación grupal del equipo')).toBeNull()
    expect(screen.getByText(/pedile al referente su/)).toBeTruthy()
  })

  it('con invitación: integrantes de 1 al tope, pedido, confirmación con créditos y colones, y un solo registro', async () => {
    api.getInvitacionesCaja.mockResolvedValue([inv])
    api.usarInvitacionGrupal.mockResolvedValue({ uso: 'u1', integrantes: 3, creditos: 3, monto_crc: 3000, repetido: false })
    await escanear()
    expect(await screen.findByText('Invitación grupal del equipo')).toBeTruthy()
    expect(screen.getByText('Tienda Ficticia')).toBeTruthy()
    fireEvent.click(screen.getByText('Usar invitación grupal'))
    const campo = screen.getByLabelText('Integrantes que vinieron')
    fireEvent.change(campo, { target: { value: '5' } })
    expect(screen.getByText(/De 1 a 4/)).toBeTruthy()
    fireEvent.change(campo, { target: { value: '3' } })
    fireEvent.click(await screen.findByText(/Salonero Ficticio/))
    fireEvent.click(screen.getAllByText('Continuar').at(-1)!)
    expect(screen.getByText(/3 integrantes = 3 créditos \(₡3\.000\), de una sola vez/)).toBeTruthy()
    fireEvent.click(screen.getByText('Confirmar'))
    await waitFor(() => expect(api.usarInvitacionGrupal).toHaveBeenCalledTimes(1))
    const [id, miembro, n, pos, op] = api.usarInvitacionGrupal.mock.calls[0]
    expect([id, miembro, n]).toEqual(['inv1', 'enc1', 3])
    expect(pos).toMatchObject({ modo: 'pedido', pedido: '12' })
    expect(typeof op).toBe('string')
    expect(await screen.findByText(textoInvitacionUsada(3, 3000, 'Tienda Ficticia'))).toBeTruthy()
  })

  it('error de la base (ya se usó): se muestra y no queda registrada', async () => {
    api.getInvitacionesCaja.mockResolvedValue([inv])
    api.usarInvitacionGrupal.mockRejectedValue({ message: 'Esta invitación grupal ya se usó (es de un solo uso)' })
    await escanear()
    fireEvent.click(await screen.findByText('Usar invitación grupal'))
    fireEvent.change(screen.getByLabelText('Integrantes que vinieron'), { target: { value: '2' } })
    fireEvent.click(await screen.findByText(/Salonero Ficticio/))
    fireEvent.click(screen.getAllByText('Continuar').at(-1)!)
    fireEvent.click(screen.getByText('Confirmar'))
    expect(await screen.findByText(/ya se usó/)).toBeTruthy()
  })
})
