// @vitest-environment happy-dom
// Mig 306 (dueño, 22-dic): el alta pendiente no se valida: se activa con su primera visita, en la misma confirmación.
// Mira lo que llega a `supabase.rpc`. Datos ficticios.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'cajero', full_name: 'Prueba' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: { rpc, from: vi.fn(() => ({ select: () => Promise.resolve({ data: [], error: null }) })) } }))

import Escanear from './Escanear'

const VISITA = { visita_id: 'v1', socio: 'Socia Ficticia', estado: 'aplica', porcentaje: 15, cortesias: [], texto: '15 % LC', avisos: [], repetida: false, promo: 'LC', primera_vez: true }
type R = { data: unknown; error: { code?: string; message: string } | null }
let resp: Record<string, (a: Record<string, unknown>) => R>
const llamadas = (fn: string) => rpc.mock.calls.filter(c => c[0] === fn).map(c => c[1] as Record<string, unknown>)

beforeEach(() => {
  resp = {
    club_resolver: () => ({ data: { tipo: 'socio', datos: { id: 'm1', nombre: 'Socia Ficticia', persona_estado: 'activo', estado: 'pendiente', desde: '2026-12-01T12:00:00Z', alta_por: 'autoalta', provisional_hasta: null, es_anfitrion: false } }, error: null }),
    club_socio_edad: () => ({ data: { estado: 'pendiente', baja_por: null, alta_por: 'autoalta', validado_en: null, mayor_edad_en: '2026-12-01T12:00:00Z' }, error: null }),
    club_pedidos_abiertos: () => ({ data: [{ pedido: '12', clave: 'pedido:20261222:12', mesa: '5', salonero: 'Salonero Ficticio', total_crc: 1000, pax: 2, actualizado: '2026-12-22T18:00:00Z' }], error: null }),
    club_socio_visita: () => ({ data: VISITA, error: null }),
    club_socio_validar_v2: () => ({ data: { miembro_id: 'm1', estado: 'activo', provisional_hasta: null }, error: null }),
  }
  rpc.mockReset().mockImplementation((fn: string, a: Record<string, unknown>) => Promise.resolve(resp[fn]?.(a) ?? { data: null, error: null }))
})

async function hastaElPedido() {
  render(<Escanear />)
  fireEvent.change(screen.getByPlaceholderText('Cupón, canje, socio o pase'), { target: { value: 'ABCDEFGHJ' } })
  fireEvent.click(screen.getByText('Ver'))
  fireEvent.click(await screen.findByLabelText(/^Mesa 5,/))
  return screen.getByText('Confirmar') as HTMLButtonElement
}

describe('Escanear · primera visita de un alta pendiente (306)', () => {
  it('mismos toques que un socio activo: sin validar, sin casillas, y dice que queda activo', async () => {
    const boton = await hastaElPedido()
    expect(screen.getByText('Primera vez: con esto queda activo.')).toBeTruthy()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByText(/Validar socio|Verifiqué|No es local/)).toBeNull()
    await waitFor(() => expect(boton.disabled).toBe(false))
    fireEvent.click(boton)
    expect(await screen.findByText('15 % LC')).toBeTruthy()
    expect(screen.getByText('Primera vez: quedó activo')).toBeTruthy()
    expect(llamadas('club_socio_visita')).toHaveLength(1)
    expect(llamadas('club_socio_validar_v2')).toHaveLength(0)
  })

  it('alta vieja sin la edad: la pregunta y la guarda antes de la visita', async () => {
    resp.club_socio_edad = () => ({ data: { estado: 'pendiente', baja_por: null, alta_por: 'autoalta', validado_en: null, mayor_edad_en: null }, error: null })
    const boton = await hastaElPedido()
    await screen.findByText(/Es mayor de 18 años/)
    expect(boton.disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox'))
    await waitFor(() => expect(boton.disabled).toBe(false))
    fireEvent.click(boton)
    await screen.findByText('15 % LC')
    expect(llamadas('club_socio_validar_v2')[0]).toMatchObject({ p_miembro: 'm1', p_mayor_edad: true })
  })

  it('app nueva con la base vieja: valida y registra con la MISMA operación', async () => {
    let n = 0
    resp.club_socio_visita = () => ++n === 1
      ? { data: null, error: { message: 'Socio pendiente: validalo primero (botón «Validar socio») y después registrá la visita' } } : { data: { ...VISITA, primera_vez: undefined }, error: null }
    const boton = await hastaElPedido()
    await waitFor(() => expect(boton.disabled).toBe(false))
    fireEvent.click(boton)
    expect(await screen.findByText('Primera vez: quedó activo')).toBeTruthy()
    const v = llamadas('club_socio_visita')
    expect(v).toHaveLength(2)
    expect(v[0].p_op).toBe(v[1].p_op)
    expect(llamadas('club_socio_validar_v2')).toEqual([{ p_miembro: 'm1', p_verifico_residencia: true, p_mayor_edad: null, p_location: null }])
  })

  it('otro error de la visita no valida nada', async () => {
    resp.club_socio_visita = () => ({ data: null, error: { code: 'P0001', message: 'Esa factura no está en el PoS' } })
    const boton = await hastaElPedido()
    await waitFor(() => expect(boton.disabled).toBe(false))
    fireEvent.click(boton)
    await screen.findByText(/Esa factura no está en el PoS/)
    expect(llamadas('club_socio_validar_v2')).toHaveLength(0)
    expect(screen.queryByText('Primera vez: quedó activo')).toBeNull()
  })
})
