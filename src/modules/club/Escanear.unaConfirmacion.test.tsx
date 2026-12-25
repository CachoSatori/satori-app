// @vitest-environment happy-dom
// E14 · Cupón y tarjeta vieja en caja con UNA confirmación: el pax del pedido viene puesto, «Aplicá el 10 % en el PoS» se
// ve antes de confirmar y en el aviso final, el doble toque y el reintento registran una vez, y lo que viaja a la base es
// lo mismo de antes (se mira en `supabase.rpc`, no en la función de la app). Datos ficticios.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react'

const db = vi.hoisted(() => ({ rpc: vi.fn(), tope: 12 as number | null, rol: 'cajero', config: null as Promise<void> | null }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: db.rol, full_name: 'Prueba' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {
  rpc: (fn: string, args: unknown) => db.rpc(fn, args),
  from: () => ({ select: () => ({ order: async () => { await db.config; return ({ error: null, data: [
    { location_id: 'santa-teresa', club_activo: true, tarjeta_manual_activa: true, tarjeta_manual_tope_dia: db.tope }] }) } }) }),
} }))

import { todayCR } from '../../shared/utils'
import Escanear from './Escanear'
import { anotarSinConfirmar, borrarSinConfirmar, esRechazoFinal, leerSinConfirmar, rechazoProbado } from './registroSinConfirmar'
import { limitePersonas, personasDelPedido, paxValido } from './beneficioCaja'

const cupon = { tipo: 'cupon', datos: { codigo: 'PRBACDEFGH', estado: 'vigente', vence_en: '2026-12-30T06:00:00Z', usado_en: null,
  referente_id: 'm1', referente: 'Persona Prueba', referente_estado: 'activo' } }
const ficha = { tipo: 'referente', datos: { id: 'm1', nombre: 'Persona Prueba', tipo_miembro: 'referente', negocio: null, estado: 'activo',
  personas: 6, creditos: 1, personas_proximo: 3, personas_por_credito: 6, valor_credito_crc: 1000, canjeado_hoy: 0, canje_min: 1,
  canje_paso: 0.5, max_creditos_por_visita: 2, tarjeta_manual_activa: true, sin_creditos: false, personas_mes: 0 } }
const ped = (n: string, pax: number | null) =>
  ({ pedido: n, clave: `pedido:20261222:${n}`, area: null, mesa: n, salonero: `Salonero ${n}`, total_crc: 1000, pax, actualizado: '2026-12-22T18:00:00Z' })
const PEDIDOS = [ped('1', 2), ped('2', 0), ped('3', null), ped('4', 14), ped('5', 34)]

let registrar: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>
let estadoCupon: Record<string, unknown> = {}
let estadoFicha: Record<string, unknown> = {}
let pedidos: () => Promise<{ data: unknown; error: unknown }>
const enviados = (fn: string) => db.rpc.mock.calls.filter(c => c[0] === fn).map(c => c[1])
const CONFIRMAR = /^Confirmar( · \d+ personas?)?$/
const boton = (t: string | RegExp = CONFIRMAR) => screen.getByText(t).closest('button') as HTMLButtonElement
const personas = () => screen.getByLabelText('Personas') as HTMLInputElement
const listo = (t: string | RegExp = CONFIRMAR) => waitFor(() => expect(boton(t).disabled).toBe(false))

async function escanear(codigo: string) {
  render(<Escanear />)
  await act(async () => { await Promise.resolve() })
  fireEvent.change(screen.getByPlaceholderText('Cupón, canje, socio o pase'), { target: { value: codigo } })
  fireEvent.click(screen.getByText('Ver'))
}
const elegir = async (n: string) => fireEvent.click(await screen.findByLabelText(new RegExp(`^Mesa ${n},`)))

beforeEach(() => {
  db.tope = 12; db.rol = 'cajero'; db.config = null; estadoCupon = {}; estadoFicha = {}; sessionStorage.clear()
  registrar = async () => ({ data: [{ miembro_id: 'm1', personas: 8, creditos: 1, pendientes: 0 }], error: null })
  pedidos = async () => ({ data: PEDIDOS, error: null })
  db.rpc.mockReset().mockImplementation(async (fn: string, args: Record<string, unknown>) => {
    if (fn === 'club_resolver') return { data: args.p_texto === 'PRBACDEFGH' ? { ...cupon, datos: { ...cupon.datos, ...estadoCupon } } : { ...ficha, datos: { ...ficha.datos, ...estadoFicha } }, error: null }
    if (fn === 'club_pedidos_abiertos') return pedidos()
    if (fn === 'club_facturas_recientes') return { error: null, data: [{ numero_factura: '900', hora: '2026-12-22T18:00:00Z', total_crc: 1000, mesa: '7', pedido: null }] }
    if (fn === 'club_cupon_usar' || fn === 'club_tarjeta_manual') return registrar(fn, args)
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
    expect(screen.queryByLabelText(/^Mesa \d+,/)).toBeNull()                    // queda solo la mesa elegida
    expect(enviados('club_pedidos_abiertos')).toHaveLength(1)                  // elegir no vuelve a pedir la lista
    await listo(); fireEvent.click(boton())
    expect(await screen.findByText('+2 personas a Persona Prueba')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toMatch(/Aplicá el 10 % en el PoS/)
    expect(screen.queryByText(CONFIRMAR)).toBeNull()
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
    fireEvent.click(screen.getByText('Me equivoqué de mesa'))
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
    registrar = async (fn, a) => { if (cortada) throw new TypeError('Failed to fetch'); return bien(fn, a) }
    await escanear('PRBACDEFGH'); await elegir('1'); await listo(); fireEvent.click(boton())
    expect(await screen.findByText(/Primero tocá «Reintentar»: no se duplica y no se guarda para después/)).toBeTruthy()
    expect(screen.getByText('No sabemos si quedó registrado')).toBeTruthy()
    expect(screen.queryByText('Aplicá el 10 % en el PoS')).toBeNull()
    expect(personas().disabled).toBe(true)
    expect((screen.getByText('Me equivoqué de mesa') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByText('+2 personas a Persona Prueba')).toBeNull()
    cortada = false
    await listo('Reintentar'); fireEvent.click(boton('Reintentar'))
    await screen.findByText('+2 personas a Persona Prueba')
    const [a, b] = enviados('club_cupon_usar')
    expect(b).toEqual(a)
  })

  it('error de la base (ya hay personas cargadas en la mesa): se ve y se puede corregir', async () => {
    registrar = async () => ({ data: null, error: { code: 'P0001', message: 'Supera las personas de la mesa (2 pax; ya registradas 1).' } })
    await escanear('PRBACDEFGH'); await elegir('1'); await listo(); fireEvent.click(boton())
    expect(await screen.findByText(/ya registradas 1/)).toBeTruthy()
    expect(screen.getByText('No quedó registrado')).toBeTruthy()
    expect(screen.queryByText('Aplicá el 10 % en el PoS')).toBeNull()
    expect(screen.queryByText(CONFIRMAR)).toBeNull()
    fireEvent.click(screen.getByLabelText('Una persona menos'))
    expect(personas().value).toBe('1')
    await listo()
    expect(screen.getByText('Aplicá el 10 % en el PoS')).toBeTruthy()
  })

  it('puente caído: la factura cobrada sigue sirviendo y pide las personas (no trae pax)', async () => {
    pedidos = async () => ({ data: null, error: { message: 'Puente sin datos: elegí la factura' } })
    await escanear('PRBACDEFGH')
    expect(await screen.findByText(/El PoS está atrasado: no se sabe qué mesas están abiertas ahora/)).toBeTruthy()
    fireEvent.click(await screen.findByText(/Mesa 7/))
    expect(screen.getByText('La factura no trae las personas: contalas y cargalas.')).toBeTruthy()
    fireEvent.change(personas(), { target: { value: '3' } })
    await listo(); fireEvent.click(boton())
    await screen.findByText('+3 personas a Persona Prueba')
    expect(enviados('club_cupon_usar')[0]).toMatchObject({ p_personas: 3, p_pos: { modo: 'factura', numero_factura: '900' } })
  })

  // ── Ronda 2 (verificador) ──
  it.each([
    ['usado', { estado: 'usado', usado_en: '2026-12-22T01:00:00Z' }, /ya se usó/],
    ['vencido', { estado: 'vencido' }, /Cupón vencido/],
  ])('cupón %s: no se puede confirmar ni pide aplicar el descuento', async (_n, estado, texto) => {
    estadoCupon = estado
    await escanear('PRBACDEFGH')
    expect(await screen.findByText(texto)).toBeTruthy()
    expect(screen.queryByText(CONFIRMAR)).toBeNull()
    expect(screen.queryByText('Aplicá el 10 % en el PoS')).toBeNull()
    expect(screen.queryByLabelText(/^Mesa \d+,/)).toBeNull()
  })

  it.each(['El cupón ya se usó o fue anulado: no suma personas; seguí con la cuenta normal',
    'El cupón está vencido: no suma personas; seguí con la cuenta normal', 'REFERENTE_INACTIVO'])(
    'la base rechaza para siempre (%s): «Cobrá la cuenta normal» y nada para confirmar', async message => {
      registrar = async () => ({ data: null, error: { code: 'P0001', message } })
      await escanear('PRBACDEFGH'); await elegir('1'); await listo(); fireEvent.click(boton())
      expect(await screen.findByText('Cobrá la cuenta normal')).toBeTruthy()
      expect(screen.queryByText('Aplicá el 10 % en el PoS')).toBeNull()
      expect(screen.queryByText(CONFIRMAR)).toBeNull()
      expect(screen.queryByText(/volver a confirmar/)).toBeNull()
      expect(personas().disabled).toBe(true)
    })

  /** Base de mentira: suma por operación (la misma dos veces no duplica); la primera respuesta se pierde. */
  function basePierdeLaPrimera() {
    const porOp = new Map<string, number>()
    let primera = true
    registrar = async (_fn, a) => {
      porOp.set(String(a.p_op), Number(a.p_personas))
      if (primera) { primera = false; throw new TypeError('Failed to fetch') }
      return { data: [{ personas: 8, creditos: 1, pendientes: 0 }], error: null }
    }
    return () => [...porOp.values()].reduce((x, y) => x + y, 0)
  }

  it('tarjeta vieja, 4 → 8: entró sin respuesta, cierran con ✕ y vuelven a escanear: se retoma ESE registro y quedan 4', async () => {
    PEDIDOS.push(ped('6', 4), ped('7', 4))
    const total = basePierdeLaPrimera()
    await escanear('ABCDEFGH'); await elegir('6'); await listo(); fireEvent.click(boton())
    await screen.findByText('No sabemos si quedó registrado')
    fireEvent.click(screen.getByText('Tarjeta vieja'))                                   // no destraba
    expect(personas().disabled).toBe(true)
    fireEvent.click(screen.getByLabelText('Cerrar'))
    fireEvent.change(screen.getByPlaceholderText('Cupón, canje, socio o pase'), { target: { value: 'ABCDEFGH' } })
    fireEvent.click(screen.getByText('Ver'))
    expect(await screen.findByText(/Esta tarjeta tiene un registro sin confirmar/)).toBeTruthy()
    expect(await screen.findByText('Mesa 6')).toBeTruthy()                                // la mesa de aquel envío
    expect(screen.queryByLabelText(/^Mesa 7,/)).toBeNull()
    expect((screen.getByText('Me equivoqué de mesa') as HTMLButtonElement).disabled).toBe(true)
    await listo('Reintentar'); fireEvent.click(boton('Reintentar'))
    await screen.findByText('Tarjeta vieja: +4 personas a Persona Prueba')
    expect(total()).toBe(4)
    const [a, b] = enviados('club_tarjeta_manual')
    expect(b).toEqual(a)
    expect(sessionStorage.length).toBe(0)
    // la mesa siguiente es un registro nuevo, y el éxito anterior ya no está
    await elegir('7')
    expect(screen.queryByText('Tarjeta vieja: +4 personas a Persona Prueba')).toBeNull()
    await listo(); fireEvent.click(boton())
    await screen.findByText('Tarjeta vieja: +4 personas a Persona Prueba')
    expect(total()).toBe(8)
    PEDIDOS.length = 5
  })

  it('tarjeta vieja abierta por la búsqueda (sin código): también se retoma el registro sin confirmar', async () => {
    const total = basePierdeLaPrimera(), base = db.rpc.getMockImplementation()!
    db.rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => fn === 'club_resolver_miembro' ? { data: ficha, error: null }
      : fn === 'club_buscar' ? { error: null, data: [{ id: 'm1', nombre: 'Persona Prueba', negocio: null, tipo: 'referente', estado: 'activo', personas: 6, creditos: 1 }] }
      : base(fn, args))
    render(<Escanear />)
    const abrir = async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Tarjeta vieja' }))
      fireEvent.change(screen.getByLabelText(/Buscar referente/), { target: { value: 'Persona' } })
      fireEvent.click(await screen.findByText('Persona Prueba', undefined, { timeout: 3000 }))
    }
    await abrir(); await elegir('1'); await listo(); fireEvent.click(boton())
    await screen.findByText('No sabemos si quedó registrado')
    fireEvent.click(screen.getByLabelText('Cerrar'))
    await abrir(); await listo('Reintentar'); fireEvent.click(boton('Reintentar'))
    await screen.findByText('Tarjeta vieja: +2 personas a Persona Prueba')
    expect(total()).toBe(2)
  })

  it('cupón que entró sin respuesta y ahora figura «usado»: se retoma y dice aplicar el 10 %, no «cuenta normal»', async () => {
    const total = basePierdeLaPrimera()
    await escanear('PRBACDEFGH'); await elegir('1'); await listo(); fireEvent.click(boton())
    await screen.findByText('No sabemos si quedó registrado')
    fireEvent.click(screen.getByLabelText('Cerrar'))
    estadoCupon = { estado: 'usado', usado_en: '2026-12-22T01:00:00Z' }
    fireEvent.change(screen.getByPlaceholderText('Cupón, canje, socio o pase'), { target: { value: 'PRBACDEFGH' } })
    fireEvent.click(screen.getByText('Ver'))
    await listo('Reintentar'); fireEvent.click(boton('Reintentar'))
    await screen.findByText('+2 personas a Persona Prueba')
    expect(screen.getByText('Aplicá el 10 % en el PoS')).toBeTruthy()
    expect(total()).toBe(2)
  })

  it('el tope del día llega después del corte: «Reintentar» sigue mandando el envío original (14), y decide la base', async () => {
    let llegaTope: () => void = () => {}
    db.config = new Promise(res => { llegaTope = res })
    let cortada = true
    registrar = async () => {
      if (cortada) throw new TypeError('Failed to fetch')
      return { data: null, error: { code: 'P0001', message: 'Supera el tope diario de tarjeta física (12 personas por miembro)' } }
    }
    await escanear('ABCDEFGH'); await elegir('4')
    expect(personas().value).toBe('14')
    await listo(); fireEvent.click(boton())
    await screen.findByText('No sabemos si quedó registrado')
    await act(async () => { llegaTope(); await new Promise(r => setTimeout(r, 20)) })
    expect(boton('Reintentar').disabled).toBe(false)
    expect(screen.getByText('Registro: Tarjeta vieja: +14 personas a Persona Prueba')).toBeTruthy()
    cortada = false; fireEvent.click(boton('Reintentar'))
    expect(await screen.findByText('No quedó registrado')).toBeTruthy()
    const [a, b] = enviados('club_tarjeta_manual')
    expect(b).toEqual(a)
    // ya con respuesta, se corrige con el tope a la vista
    fireEvent.click(screen.getByLabelText('Una persona menos'))
    expect(personas().value).toBe('12')
  })

  it('nunca devuelve el éxito de otro pedido: sesión vencida al reintentar no destraba, y lo corregido va con otra operación', async () => {
    // Base como la real: si la operación ya entró devuelve ESE resultado, sin mirar el pedido.
    const entro = new Map<string, string>()
    let paso = 0
    registrar = async (_fn, a) => {
      paso++
      if (paso === 1) throw new TypeError('Failed to fetch')                                              // no llegó
      if (paso === 2) return { data: null, error: { code: 'PGRST303', message: 'JWT expired' } }            // ni miró la operación
      if (paso === 3) return { data: null, error: { code: 'P0001', message: 'El pedido 1 ya no está abierto: elegí la factura de la lista' } }
      entro.set(String(a.p_op), String((a.p_pos as { pedido: string }).pedido))
      return { data: [{ personas: 8, creditos: 1 }], error: null }
    }
    await escanear('ABCDEFGH'); await elegir('1'); await listo(); fireEvent.click(boton())
    await screen.findByText('No sabemos si quedó registrado')
    fireEvent.click(boton('Reintentar'))
    expect(await screen.findByText(/No se pudo comprobar: JWT expired/)).toBeTruthy()
    expect((screen.getByText('Me equivoqué de mesa') as HTMLButtonElement).disabled).toBe(true)
    expect(sessionStorage.length).toBe(1)
    await listo('Reintentar'); fireEvent.click(boton('Reintentar'))
    await screen.findByText('No quedó registrado')
    fireEvent.click(screen.getByText('Me equivoqué de mesa')); await elegir('4')
    await listo(); fireEvent.click(boton())
    await screen.findByText('Tarjeta vieja: +12 personas a Persona Prueba')
    const op = enviados('club_tarjeta_manual').map(e => (e as { p_op: string }).p_op)
    expect(op[1]).toBe(op[0]); expect(op[2]).toBe(op[0]); expect(op[3]).not.toBe(op[0])
    expect([...entro.values()]).toEqual(['4'])
  })

  it('✕ mientras guarda no cierra; si la pantalla se fue antes de la respuesta, el registro queda anotado', async () => {
    let soltar: () => void = () => {}
    registrar = () => new Promise(res => { soltar = () => res({ data: [{ personas: 8, creditos: 1, pendientes: 0 }], error: null }) })
    await escanear('PRBACDEFGH'); await elegir('1'); await listo(); fireEvent.click(boton())
    await screen.findByText('Guardando…')
    fireEvent.click(screen.getByLabelText('Cerrar'))
    expect(screen.getByText('Guardando…')).toBeTruthy()
    cleanup()
    await act(async () => { soltar(); await Promise.resolve() })
    expect(sessionStorage.length).toBe(1)
  })

  it('dos pedidos abiertos con el mismo número: se marca y se envía el elegido, y se ve de qué día es', async () => {
    const hoy = todayCR(), clave = `pedido:${hoy.replaceAll('-', '')}:9`
    pedidos = async () => ({ error: null, data: [
      { ...ped('9', 3), clave: 'pedido:20261130:9', salonero: 'Salonero viejo' }, { ...ped('9', 2), clave, salonero: 'Salonero nuevo' }] })
    await escanear('PRBACDEFGH')
    fireEvent.click(await screen.findByLabelText(/Salonero nuevo/))
    expect(screen.queryByLabelText(/Salonero viejo/)).toBeNull()
    expect(screen.queryByText(/del 30\/11/)).toBeNull()
    fireEvent.click(screen.getByText('Me equivoqué de mesa'))
    expect(await screen.findByText(/del 30\/11/)).toBeTruthy()
    fireEvent.click(screen.getByLabelText(/Salonero viejo/))
    expect(screen.queryByLabelText(/Salonero nuevo/)).toBeNull()
    await listo(); fireEvent.click(boton())
    await screen.findByText('+3 personas a Persona Prueba')
    expect(enviados('club_cupon_usar')[0]).toMatchObject({ p_pos: { modo: 'pedido', pedido: '9', clave: 'pedido:20261130:9' } })
  })

  it('manager, ida y vuelta por «Canje sin celular»: el pedido se ve siempre, aunque la lista ya no lo traiga', async () => {
    db.rol = 'manager'
    await escanear('ABCDEFGH'); await elegir('1')
    pedidos = async () => ({ data: [ped('2', 0)], error: null })
    fireEvent.click(screen.getByText('Canje sin celular'))
    fireEvent.click(screen.getByText('Tarjeta vieja'))
    expect(screen.getByText('Mesa 1')).toBeTruthy()
    await act(async () => { await new Promise(r => setTimeout(r, 20)) })
    expect(screen.getByText('Mesa 1')).toBeTruthy()
    expect(personas().value).toBe('2')
  })

  it('bajo «Personas» dice cuándo bajarlas, según sea cupón o tarjeta', async () => {
    await escanear('PRBACDEFGH'); await elegir('1')
    expect(screen.getByText('Bajalas si no todos vinieron con el cupón.')).toBeTruthy()
    cleanup()
    await escanear('ABCDEFGH'); await elegir('1')
    expect(screen.getByText('Bajalas si no todos vinieron con la tarjeta.')).toBeTruthy()
  })

  it('qué prueba que no quedó: solo P0001, y 42501 si no había un envío sin respuesta', () => {
    expect([rechazoProbado('P0001', false), rechazoProbado('P0001', true), rechazoProbado('42501', false)]).toEqual([true, true, true])
    expect([rechazoProbado('42501', true), rechazoProbado(null, false), ...['', '57014', '08006', '23505', '40001', 'PGRST003', 'PGRST301', 'PGRST303', '502']
      .map(c => rechazoProbado(c, false))].every(x => x === false)).toBe(true)
    expect(esRechazoFinal('Supera el tope diario de tarjeta vieja (12 personas por miembro)')).toBe(false)
  })

  // ── Ronda 3: la duda es la regla. La primera SÍ entró; el corte llega con cualquier forma. ──
  const CORTES: Array<[string, () => { data: unknown; error: unknown }]> = [
    ['Safari, lanzado', () => { throw new TypeError('The network connection was lost.') }],
    ['Safari, como lo devuelve la librería', () => ({ data: null, error: { code: '', message: 'TypeError: The network connection was lost.' } })],
    ['502 con JSON', () => ({ data: null, error: { message: 'An invalid response was received from the upstream server' } })],
    ['502 con HTML', () => ({ data: null, error: { message: '<html><h1>502</h1></html>' } })],
    ['504 con JSON', () => ({ data: null, error: { message: 'The upstream server is timing out' } })],
    ['sin código, con un texto que parece un rechazo', () => ({ data: null, error: { message: 'seguí con la cuenta normal' } })],
    ['error vacío', () => ({ data: null, error: { message: '' } })],
    ['respuesta sin fila', () => ({ data: [], error: null })],
    ['sesión vencida', () => ({ data: null, error: { code: 'PGRST303', message: 'JWT expired' } })],
    ['P0001 que dice que la operación ya entró', () => ({ data: null, error: { code: 'P0001', message: 'Esta operación ya se usó para otro registro: cerrá la cuenta en pantalla y escaneá de nuevo' } })],
    ['tiempo agotado en la base', () => ({ data: null, error: { code: '57014', message: 'canceling statement' } })],
  ]
  describe.each(CORTES)('corte: %s', (_n, corte) => {
    it.each([
      ['tarjeta vieja', 'ABCDEFGH', 'club_tarjeta_manual', 'Tarjeta vieja: +2 personas a Persona Prueba'],
      ['cupón', 'PRBACDEFGH', 'club_cupon_usar', '+2 personas a Persona Prueba'],
    ])('%s: no dice que falló, no deja corregir, y al reintentar el total es uno solo', async (_t, codigo, fn, exito) => {
      const entro = new Map<string, number>()
      registrar = async (_f, a) => {
        const primera = entro.size === 0
        entro.set(String(a.p_op), Number(a.p_personas))
        return primera ? corte() : { data: [{ personas: 8, creditos: 1, pendientes: 0 }], error: null }
      }
      await escanear(codigo); await elegir('1'); await listo(); fireEvent.click(boton())
      expect(await screen.findByText('No sabemos si quedó registrado')).toBeTruthy()
      expect(screen.queryByText('No quedó registrado')).toBeNull()
      expect(screen.queryByText('Cobrá la cuenta normal')).toBeNull()
      expect(personas().disabled).toBe(true)
      expect((screen.getByText('Me equivoqué de mesa') as HTMLButtonElement).disabled).toBe(true)
      await listo('Reintentar'); fireEvent.click(boton('Reintentar'))
      await screen.findByText(exito)
      expect([...entro.values()]).toEqual([2])
      expect(enviados(fn)).toHaveLength(2)
      expect(sessionStorage.length).toBe(0)
    })
  })

  it('corte con el tope del día que llega tarde, y la primera sí entró: queda una sola de 14', async () => {
    let llegaTope: () => void = () => {}
    db.config = new Promise(res => { llegaTope = res })
    const total = basePierdeLaPrimera()
    await escanear('ABCDEFGH'); await elegir('4'); await listo(); fireEvent.click(boton())
    await screen.findByText('No sabemos si quedó registrado')
    await act(async () => { llegaTope(); await new Promise(r => setTimeout(r, 20)) })
    fireEvent.click(boton('Reintentar'))
    await screen.findByText('Tarjeta vieja: +14 personas a Persona Prueba')
    expect(total()).toBe(14)
  })

  it('un rechazo probado sí deja corregir, con otra operación y sin nada pendiente (también un permiso, sin envío previo)', async () => {
    const errores = [{ code: '42501', message: 'Sin permiso' }, { code: 'P0001', message: 'Supera las personas de la mesa (2 pax; ya registradas 1).' }]
    registrar = async () => { const error = errores.shift(); return error ? { data: null, error } : { data: [{ personas: 7, creditos: 1, pendientes: 0 }], error: null } }
    await escanear('ABCDEFGH'); await elegir('1'); await listo(); fireEvent.click(boton())
    expect(await screen.findByText('No quedó registrado')).toBeTruthy()
    expect(sessionStorage.length).toBe(0)
    fireEvent.click(screen.getByText('Revisar y volver a confirmar')); await listo(); fireEvent.click(boton())
    await screen.findByText(/ya registradas 1/)
    fireEvent.click(screen.getByLabelText('Una persona menos')); await listo(); fireEvent.click(boton())
    await screen.findByText('Tarjeta vieja: +1 persona a Persona Prueba')
    expect(new Set(enviados('club_tarjeta_manual').map(e => (e as { p_op: string }).p_op)).size).toBe(3)
  })

  it.each([
    ['apagaron la tarjeta vieja', { tarjeta_manual_activa: false }],
    ['dieron de baja al anfitrión', { estado: 'baja' }],
  ])('tras el corte %s: al reescanear igual se ven el aviso y «Reintentar», y se resuelve', async (_n, cambio) => {
    const total = basePierdeLaPrimera()
    await escanear('ABCDEFGH'); await elegir('1'); await listo(); fireEvent.click(boton())
    await screen.findByText('No sabemos si quedó registrado')
    fireEvent.click(screen.getByLabelText('Cerrar'))
    estadoFicha = cambio
    const reescanear = () => {
      fireEvent.change(screen.getByPlaceholderText('Cupón, canje, socio o pase'), { target: { value: 'ABCDEFGH' } })
      fireEvent.click(screen.getByText('Ver'))
    }
    reescanear()
    expect(await screen.findByText(/Esta tarjeta tiene un registro sin confirmar/)).toBeTruthy()
    await listo('Reintentar'); fireEvent.click(boton('Reintentar'))
    await screen.findByText('Tarjeta vieja: +2 personas a Persona Prueba')
    expect(total()).toBe(2)
    // resuelto, la ficha vuelve a lo de siempre: sin formulario
    await waitFor(() => expect(screen.queryByText('Reintentar')).toBeNull())
    expect(screen.queryByLabelText(/^Mesa \d+,/)).toBeNull()
  })

  it('anfitrión de baja con un registro sin confirmar: también se abre desde la búsqueda; sin registro, no', async () => {
    const base = db.rpc.getMockImplementation()!
    db.rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => fn === 'club_resolver_miembro' ? { data: { ...ficha, datos: { ...ficha.datos, estado: 'baja' } }, error: null }
      : fn === 'club_buscar' ? { error: null, data: [{ id: 'm1', nombre: 'Persona Prueba', negocio: null, tipo: 'referente', estado: 'baja', personas: 6, creditos: 1 }] }
      : base(fn, args))
    render(<Escanear />)
    const abrir = async () => {
      fireEvent.change(screen.getByLabelText(/Buscar referente/), { target: { value: 'Persona' } })
      fireEvent.click(await screen.findByText('Persona Prueba', undefined, { timeout: 3000 }))
    }
    await abrir()
    expect(await screen.findByText(/Referente dado de baja/)).toBeTruthy()
    expect(enviados('club_resolver_miembro')).toHaveLength(0)
    anotarSinConfirmar('u1', 'tarjeta', 'm1', { op: 'op-1', personas: 2, pos: { modo: 'pedido', pedido: '1', mesa: '1', total: 1000 }, pax: 2, hora: '19:20' })
    await abrir()
    expect(await screen.findByText('Reintentar')).toBeTruthy()
  })

  it('el registro sin confirmar es de quien lo envió: otro usuario en el mismo aparato no lo ve ni lo borra', async () => {
    const r = { op: 'op-1', personas: 2, pos: { modo: 'pedido' as const, pedido: '1', mesa: '1', total: 1000 }, pax: 2, hora: '19:20' }
    anotarSinConfirmar('otro', 'tarjeta', 'm1', r)
    expect(leerSinConfirmar('u1', 'tarjeta', 'm1')).toBeNull()
    borrarSinConfirmar('u1', 'tarjeta', 'm1')
    expect(leerSinConfirmar('otro', 'tarjeta', 'm1')).toEqual(r)
    await escanear('ABCDEFGH')                       // entra «u1»
    await screen.findByLabelText(/^Mesa 1,/)
    expect(screen.queryByText(/registro sin confirmar/)).toBeNull()
    expect(screen.queryByText('Reintentar')).toBeNull()
  })
})
