// @vitest-environment happy-dom
// Mig 283 (decisión del dueño, 18-dic; ronda 2 antifraude) · Caja: con el CÓDIGO DE CANJE /k/ del ENCARGADO de un negocio
// cuyo equipo llegó a la meta, «Invitación grupal del equipo»: el cajero elige el pedido, carga cuántos integrantes vinieron
// y confirma; se registra de una sola vez con ese código. Con el pase /r/ (o el QR de socio, o buscando) NO aparece. Sin
// invitación (o si la lectura falla) no aparece nada.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import type { ResolverReferente, ResolverCanje } from '../../shared/api/club'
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
const conCodigo: ResolverCanje = {
  tipo: 'canje',
  datos: { ...ficha.datos, codigo_canje: 'KABCDE', codigo_estado: 'vigente', codigo_vence_en: new Date(Date.now() + 9 * 60000).toISOString() },
} as ResolverCanje
const inv = { id: 'inv1', negocio: 'Tienda Ficticia', mes: '2026-12', vence_en: '2027-02-15T18:00:00Z', max_integrantes: 4, valor_credito_crc: 1000 }

// el recuadro de la invitación (con el código, la ficha también muestra el formulario de canje con su propio pedido)
const caja = () => within(screen.getByText('Invitación grupal del equipo').parentElement!)
async function escanear(codigo = 'KABCDE') {
  render(<Escanear />)
  fireEvent.change(screen.getByPlaceholderText('Cupón, canje, socio o pase'), { target: { value: codigo } })
  fireEvent.click(screen.getByText('Ver'))
  await screen.findByText('Encargada Ficticia')
}

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset()
  api.resolverQR.mockResolvedValue(conCodigo)
  api.getPedidosAbiertos.mockResolvedValue([{ pedido: '12', clave: 'pedido:20261201:12', mesa: '5', salonero: 'Salonero Ficticio', total_crc: 1000, pax: 4, actualizado: '2026-12-01T18:00:00Z' },
    { pedido: '13', clave: 'pedido:20261201:13', mesa: '5', salonero: 'Otro Ficticio', total_crc: 1000, pax: 4, actualizado: '2026-12-01T18:00:00Z' }])
  api.getFacturasRecientes.mockResolvedValue([])
  api.buscarFacturas.mockResolvedValue([])
})

describe('Escanear · invitación grupal del equipo (mig 283)', () => {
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
  })

  it('con el pase /r/ (sin código de canje) NO aparece aunque haya invitación', async () => {
    api.resolverQR.mockResolvedValue(ficha)
    api.getInvitacionesCaja.mockResolvedValue([inv])
    await escanear('ABCDEFGH')
    expect(screen.getByText(/pedile al referente su/)).toBeTruthy()
    expect(screen.queryByText('Invitación grupal del equipo')).toBeNull()
    expect(api.getInvitacionesCaja).not.toHaveBeenCalled()
  })

  it('la base rechaza el código (vencido o usado): se muestra el motivo y no queda registrada', async () => {
    api.getInvitacionesCaja.mockResolvedValue([inv])
    api.usarInvitacionGrupal.mockResolvedValue({ error: 'Ese código ya se usó o fue reemplazado: pedile uno nuevo' })
    await escanear()
    fireEvent.click(await screen.findByText('Usar invitación grupal'))
    fireEvent.change(screen.getByLabelText('Integrantes que vinieron'), { target: { value: '2' } })
    fireEvent.click(await caja().findByLabelText(/^Mesa 5, pedido 12,/))
    fireEvent.click(caja().getByText('Continuar'))
    await waitFor(() => expect((caja().getByText('Confirmar') as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(caja().getByText('Confirmar'))
    expect(await screen.findByText(/Ese código ya se usó/)).toBeTruthy()
    expect(screen.queryByText(/registrada/)).toBeNull()
  })

  it('con invitación: integrantes de 1 al tope, pedido, confirmación con créditos y colones, y un solo registro', async () => {
    api.getInvitacionesCaja.mockResolvedValue([inv])
    api.usarInvitacionGrupal.mockResolvedValue({ uso: 'u1', integrantes: 3, creditos: 3, monto_crc: 3000, repetido: false })
    await escanear()
    expect(await screen.findByText('Invitación grupal del equipo')).toBeTruthy()
    expect(screen.getByText('Tienda Ficticia')).toBeTruthy()
    fireEvent.click(caja().getByText('Usar invitación grupal'))
    const campo = screen.getByLabelText('Integrantes que vinieron')
    fireEvent.change(campo, { target: { value: '5' } })
    expect(screen.getByText(/De 1 a 4/)).toBeTruthy()
    fireEvent.change(campo, { target: { value: '3' } })
    fireEvent.click(await caja().findByLabelText(/^Mesa 5, pedido 12,/))
    fireEvent.click(caja().getByText('Continuar'))
    expect(screen.getByText(/3 integrantes = 3 créditos \(₡3\.000\), de una sola vez/)).toBeTruthy()
    await waitFor(() => expect((caja().getByText('Confirmar') as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(caja().getByText('Confirmar'))
    await waitFor(() => expect(api.usarInvitacionGrupal).toHaveBeenCalledTimes(1))
    const [id, miembro, n, pos, op, codigo] = api.usarInvitacionGrupal.mock.calls[0]
    expect([id, miembro, n, codigo]).toEqual(['inv1', 'enc1', 3, 'KABCDE'])
    // la base recibe el pedido entero y nada más, también con otro pedido en la mesa
    expect(pos).toEqual({ modo: 'pedido', pedido: '12', clave: 'pedido:20261201:12', area: null, mesa: '5', total: 1000 })
    expect(typeof op).toBe('string')
    expect(await screen.findByText(textoInvitacionUsada(3, 3000, 'Tienda Ficticia'))).toBeTruthy()
  })

  it('corte de red al confirmar: la mesa queda fija y el reintento es la misma operación', async () => {
    api.getInvitacionesCaja.mockResolvedValue([inv])
    api.usarInvitacionGrupal.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue({ uso: 'u1', integrantes: 2, creditos: 2, monto_crc: 2000, repetido: false })
    await escanear()
    fireEvent.click(await screen.findByText('Usar invitación grupal'))
    fireEvent.change(screen.getByLabelText('Integrantes que vinieron'), { target: { value: '2' } })
    fireEvent.click(await caja().findByLabelText(/^Mesa 5, pedido 12,/))
    fireEvent.click(caja().getByText('Continuar'))
    await waitFor(() => expect((caja().getByText('Confirmar') as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(caja().getByText('Confirmar'))
    await caja().findByText('Reintentar')
    expect((caja().getByText('Me equivoqué de mesa') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(caja().getByText('Reintentar'))
    await screen.findByText(textoInvitacionUsada(2, 2000, 'Tienda Ficticia'))
    const [a, b] = api.usarInvitacionGrupal.mock.calls
    expect(b).toEqual(a)
  })

  it('error de la base (ya se usó): se muestra y no queda registrada', async () => {
    api.getInvitacionesCaja.mockResolvedValue([inv])
    api.usarInvitacionGrupal.mockRejectedValue({ message: 'Esta invitación grupal ya se usó (es de un solo uso)' })
    await escanear()
    fireEvent.click(await screen.findByText('Usar invitación grupal'))
    fireEvent.change(screen.getByLabelText('Integrantes que vinieron'), { target: { value: '2' } })
    fireEvent.click(await caja().findByLabelText(/^Mesa 5, pedido 12,/))
    fireEvent.click(caja().getByText('Continuar'))
    await waitFor(() => expect((caja().getByText('Confirmar') as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(caja().getByText('Confirmar'))
    expect(await screen.findByText(/ya se usó/)).toBeTruthy()
  })
})
