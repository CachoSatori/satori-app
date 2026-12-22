// @vitest-environment happy-dom
// E14 · Cupón y tarjeta vieja en caja con UNA confirmación: el pax del pedido viene puesto, «Aplicá el 10 % en el PoS» se
// ve antes de confirmar y en el aviso final, el doble toque y el reintento registran una vez, y lo que viaja a la base es
// lo mismo de antes (se mira en `supabase.rpc`, no en la función de la app). Datos ficticios.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'

const db = vi.hoisted(() => ({ rpc: vi.fn(), tope: 12 as number | null }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'cajero', full_name: 'Prueba' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {
  rpc: (fn: string, args: unknown) => db.rpc(fn, args),
  from: () => ({ select: () => ({ order: async () => ({ error: null, data: [
    { location_id: 'santa-teresa', club_activo: true, tarjeta_manual_activa: true, tarjeta_manual_tope_dia: db.tope }] }) }) }),
} }))

import Escanear from './Escanear'
import { limitePersonas, personasDelPedido, paxValido } from './beneficioCaja'

const cupon = { tipo: 'cupon', datos: { codigo: 'PRBACDEFGH', estado: 'vigente', vence_en: '2026-12-30T06:00:00Z', usado_en: null,
  referente_id: 'm1', referente: 'Persona Prueba', referente_estado: 'activo' } }
const ficha = { tipo: 'referente', datos: { id: 'm1', nombre: 'Persona Prueba', tipo_miembro: 'referente', negocio: null, estado: 'activo',
  personas: 6, creditos: 1, personas_proximo: 3, personas_por_credito: 6, valor_credito_crc: 1000, canjeado_hoy: 0, canje_min: 1,
  canje_paso: 0.5, max_creditos_por_visita: 2, tarjeta_manual_activa: true, sin_creditos: false, personas_mes: 0 } }
const ped = (n: string, pax: number | null) =>
  ({ pedido: n, clave: `pedido:20261222:${n}`, area: null, mesa: n, salonero: `Salonero ${n}`, total_crc: 1000, pax, actualizado: '2026-12-22T18:00:00Z' })
const PEDIDOS = [ped('1', 2), ped('2', 0), ped('3', null), ped('4', 14), ped('5', 34)]

let registrar: (fn: string) => Promise<{ data: unknown; error: unknown }>
let pedidos: () => Promise<{ data: unknown; error: unknown }>
const enviados = (fn: string) => db.rpc.mock.calls.filter(c => c[0] === fn).map(c => c[1])
const boton = (t = 'Confirmar') => screen.getByText(t) as HTMLButtonElement
const personas = () => screen.getByLabelText('Personas') as HTMLInputElement
const listo = (t = 'Confirmar') => waitFor(() => expect(boton(t).disabled).toBe(false))

async function escanear(codigo: string) {
  render(<Escanear />)
  await act(async () => { await Promise.resolve() })
  fireEvent.change(screen.getByPlaceholderText('Cupón, canje, socio o pase'), { target: { value: codigo } })
  fireEvent.click(screen.getByText('Ver'))
}
const elegir = async (n: string) => fireEvent.click(await screen.findByText(`Salonero ${n}`))

beforeEach(() => {
  db.tope = 12
  registrar = async () => ({ data: [{ miembro_id: 'm1', personas: 8, creditos: 1, pendientes: 0 }], error: null })
  pedidos = async () => ({ data: PEDIDOS, error: null })
  db.rpc.mockReset().mockImplementation(async (fn: string, args: { p_texto?: string }) => {
    if (fn === 'club_resolver') return { data: args.p_texto === 'PRBACDEFGH' ? cupon : ficha, error: null }
    if (fn === 'club_pedidos_abiertos') return pedidos()
    if (fn === 'club_facturas_recientes') return { error: null, data: [{ numero_factura: '900', hora: '2026-12-22T18:00:00Z', total_crc: 1000, mesa: '7', pedido: null }] }
    if (fn === 'club_cupon_usar' || fn === 'club_tarjeta_manual') return registrar(fn)
    return { data: [], error: null }
  })
})

describe('Caja · una sola confirmación (E14)', () => {
  it('cupón: el pax viene puesto, un toque confirma, y el aviso final dice «Aplicá el 10 % en el PoS»', async () => {
    await escanear('PRBACDEFGH')
    await elegir('1')
    expect(personas().value).toBe('2')
    expect(screen.queryByText('Continuar')).toBeNull()
    expect(screen.getByText('Aplicá el 10 % en el PoS')).toBeTruthy()          // antes de confirmar
    expect(screen.getByText('Se registra: +2 personas a Persona Prueba')).toBeTruthy()
    expect(screen.queryByText('Salonero 2')).toBeNull()                        // queda solo el pedido elegido
    expect(enviados('club_pedidos_abiertos')).toHaveLength(1)                  // elegir no vuelve a pedir la lista
    await listo(); fireEvent.click(boton())
    expect(await screen.findByText('+2 personas a Persona Prueba')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toMatch(/Aplicá el 10 % en el PoS/)
    expect(screen.queryByText('Confirmar')).toBeNull()
    // lo mismo que viajaba antes: ni el pax ni la mesa ni el total
    expect(enviados('club_cupon_usar')).toEqual([{ p_codigo: 'PRBACDEFGH', p_personas: 2, p_factura: null, p_op: expect.stringMatching(/^[0-9a-f-]{36}$/),
      p_pos: { modo: 'pedido', pedido: '1', clave: 'pedido:20261222:1' } }])
  })

  it('cupón con personas pendientes de aprobación: el descuento se aplica igual y el aviso lo dice', async () => {
    registrar = async () => ({ data: [{ miembro_id: 'm1', personas: 6, creditos: 1, pendientes: 2 }], error: null })
    await escanear('PRBACDEFGH'); await elegir('1'); await listo(); fireEvent.click(boton())
    expect(await screen.findByText(/quedan pendientes de aprobación/)).toBeTruthy()
    expect(screen.getByText('Aplicá el 10 % en el PoS')).toBeTruthy()
  })

  it('tarjeta vieja: mismo recorrido, mismo envío de antes y el 10 % en el aviso final', async () => {
    await escanear('ABCDEFGH')
    await elegir('1'); await listo(); fireEvent.click(boton())
    expect(await screen.findByText('Tarjeta vieja: +2 personas a Persona Prueba')).toBeTruthy()
    expect(screen.getAllByRole('status')[0].textContent).toMatch(/Aplicá el 10 % en el PoS/)
    expect(enviados('club_tarjeta_manual')).toEqual([{ p_miembro: 'm1', p_personas: 2, p_factura: null, p_op: expect.any(String),
      p_pos: { modo: 'pedido', pedido: '1', clave: 'pedido:20261222:1' } }])
  })

  it('tarjeta vieja: si falla releer la ficha después de registrar, el aviso de éxito queda', async () => {
    await escanear('ABCDEFGH')
    await elegir('1'); await listo()
    registrar = async () => {
      db.rpc.mockImplementation(async () => { throw new TypeError('Failed to fetch') })
      return { data: [{ personas: 8, creditos: 1 }], error: null }
    }
    fireEvent.click(boton())
    expect(await screen.findByText('Tarjeta vieja: +2 personas a Persona Prueba')).toBeTruthy()
    await act(async () => { await new Promise(r => setTimeout(r, 20)) })
    expect(screen.queryByText(/Sin conexión/)).toBeNull()
  })

  it.each(['2', '3'])('pedido %s con pax 0 o sin pax: no lo inventa, lo pide', async n => {
    await escanear('PRBACDEFGH'); await elegir(n)
    expect(personas().value).toBe('')
    expect(screen.getByText('El pedido no trae las personas: contalas y cargalas.')).toBeTruthy()
    await act(async () => { await new Promise(r => setTimeout(r, 450)) })
    expect(boton().disabled).toBe(true)
    fireEvent.click(screen.getByLabelText('Una persona más'))
    expect(personas().value).toBe('1')
    expect(boton().disabled).toBe(false)
  })

  it('− y + no pasan del pax del pedido; al cambiar de pedido se ponen las del nuevo', async () => {
    await escanear('PRBACDEFGH'); await elegir('1')
    expect((screen.getByLabelText('Una persona más') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByLabelText('Una persona menos'))
    expect(personas().value).toBe('1')
    fireEvent.change(personas(), { target: { value: '5' } })
    expect(screen.getByText('Máximo 2: las personas que tiene el pedido en el PoS.')).toBeTruthy()
    fireEvent.click(screen.getByText('Cambiar el pedido'))
    await elegir('4')
    expect(personas().value).toBe('14')
  })

  it('el pax supera un tope: pone el tope y dice por qué (tarjeta: por día; cupón: por registro)', async () => {
    await escanear('ABCDEFGH'); await elegir('4')
    expect(personas().value).toBe('12')
    expect(screen.getByText(/El pedido tiene 14 personas\. Máximo 12: es el tope por día de la tarjeta vieja/)).toBeTruthy()
    expect(limitePersonas('cupon', 34, 12)).toEqual({ max: 30, porque: 'El pedido tiene 34 personas. Máximo 30: es el tope por registro.' })
    expect(personasDelPedido('cupon', 34, 12)).toBe('30')
    expect(limitePersonas('tarjeta', 34, null).max).toBe(30)
    expect([paxValido(0), paxValido(null), paxValido(undefined), paxValido(-1), paxValido(3)]).toEqual([null, null, null, null, 3])
  })

  it('doble toque en «Confirmar» registra una sola vez', async () => {
    await escanear('PRBACDEFGH'); await elegir('1'); await listo()
    const b = boton()
    act(() => { b.click(); b.click() })   // los dos antes de que se pinte el botón apagado
    await screen.findByText('+2 personas a Persona Prueba')
    expect(enviados('club_cupon_usar')).toHaveLength(1)
  })

  it('el segundo toque de un doble toque en el pedido no confirma', async () => {
    await escanear('PRBACDEFGH'); await elegir('1')
    expect(boton().disabled).toBe(true)
    fireEvent.click(boton())
    expect(enviados('club_cupon_usar')).toHaveLength(0)
  })

  it('sin señal: avisa, no guarda para después, deja fijo lo elegido y el reintento lleva la MISMA operación', async () => {
    let cortada = true
    const bien = registrar
    registrar = async fn => { if (cortada) throw new TypeError('Failed to fetch'); return bien(fn) }
    await escanear('PRBACDEFGH'); await elegir('1'); await listo(); fireEvent.click(boton())
    expect(await screen.findByText(/Sin conexión.*No queda guardado para después/)).toBeTruthy()
    expect(personas().disabled).toBe(true)
    expect((screen.getByText('Cambiar el pedido') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByText('+2 personas a Persona Prueba')).toBeNull()
    cortada = false
    await listo('Reintentar'); fireEvent.click(boton('Reintentar'))
    await screen.findByText('+2 personas a Persona Prueba')
    const [a, b] = enviados('club_cupon_usar')
    expect(b).toEqual(a)
  })

  it('error de la base (ya hay personas cargadas en la mesa): se ve y se puede corregir', async () => {
    registrar = async () => ({ data: null, error: { message: 'Supera las personas de la mesa (2 pax; ya registradas 1).' } })
    await escanear('PRBACDEFGH'); await elegir('1'); await listo(); fireEvent.click(boton())
    expect(await screen.findByText(/ya registradas 1/)).toBeTruthy()
    fireEvent.click(screen.getByLabelText('Una persona menos'))
    expect(personas().value).toBe('1')
    expect(boton().disabled).toBe(false)
  })

  it('puente caído: la factura cobrada sigue sirviendo y pide las personas (no trae pax)', async () => {
    pedidos = async () => ({ data: null, error: { message: 'Puente sin datos: elegí la factura' } })
    await escanear('PRBACDEFGH')
    expect(await screen.findByText(/Puente sin datos/)).toBeTruthy()
    fireEvent.click(await screen.findByText(/Mesa 7/))
    expect(screen.getByText('La factura no trae las personas: contalas y cargalas.')).toBeTruthy()
    fireEvent.change(personas(), { target: { value: '3' } })
    await listo(); fireEvent.click(boton())
    await screen.findByText('+3 personas a Persona Prueba')
    expect(enviados('club_cupon_usar')[0]).toMatchObject({ p_personas: 3, p_pos: { modo: 'factura', numero_factura: '900' } })
  })
})
