// La guardia contra la base: cada escritura del turno abierto se aplica solo si la fila sigue como se vio. Datos ficticios.
import { describe, it, expect, vi, beforeEach } from 'vitest'

type Util = typeof import('../../modules/tips/servidorTurno.testutil')
const { mundo } = vi.hoisted(() => {
  let m: Promise<ReturnType<Util['crearServidor']> & { idb: ReturnType<Util['idbEnMemoria']> }> | null = null
  return { mundo: () => (m ??= import('../../modules/tips/servidorTurno.testutil').then(u => ({ ...u.crearServidor(), idb: u.idbEnMemoria() }))) }
})
vi.mock('./supabase', async () => ({ supabase: (await mundo()).supabase }))
vi.mock('../offline/idb', async () => (await mundo()).idb.modulo)
import { aplicarFila, aplicarPozo, cerrarTurno } from './tipsTurno'
const { srv } = await mundo()

const f = (hours: number, crc = 0, usd = 0, covered: string | null = null) => ({ hours, crc, usd, covered })
const POZO = { efectivoCRC: 20000, efectivoUSD: 0, barraCRC: 0, barraElecCRC: 0 }
const mandar = (antes: ReturnType<typeof f> | null, ahora: ReturnType<typeof f> | null, employee_id = 'e1') => aplicarFila({ session_id: 's1', employee_id, antes, ahora })
beforeEach(() => srv.reset())

describe('lo cierran en el medio y la base ya no escribe (mig 325)', () => {
  const cerrado = { message: 'Ese turno de propinas ya está cerrado', code: 'PC011', status: 400 }
  it('una persona: se dice «cerrado», no un error', async () => {
    srv.fallar = p => (p.op === 'update' ? cerrado : null)
    expect(await mandar(f(6), f(7))).toEqual({ estado: 'cerrado' })
  })
  it('el cierre: devuelve false y no llega a cerrar', async () => {
    srv.fallar = p => (p.op === 'update' && p.tabla === 'tip_entries' ? cerrado : null)
    expect(await cerrarTurno('s1', POZO, 20000, [{ id: 't-e1', vista: f(6), points: 60, payout_crc: 20000 }], 'u1')).toBe(false)
    expect(srv.escrituras().filter(p => p.tabla === 'tip_sessions')).toEqual([])
  })
  it('otro error del cierre sigue saliendo', async () => {
    srv.fallar = p => (p.op === 'update' ? { message: 'x', code: '42501', status: 403 } : null)
    await expect(cerrarTurno('s1', POZO, 20000, [{ id: 't-e1', vista: f(6), points: 60, payout_crc: 20000 }], 'u1')).rejects.toMatchObject({ code: '42501' })
  })
})
describe('aplicarFila', () => {
  it('manda solo lo que cambió y mira siempre el rol cubierto', async () => {
    expect(await mandar(f(6), f(6, 500))).toEqual({ estado: 'guardado', fila: f(6, 500) })
    expect(srv.escrituras()[0]).toMatchObject({ cuerpo: { tip_amount_crc: 500 }, filtros: [['session_id', 's1'], ['employee_id', 'e1'], ['tip_amount_crc', 0], ['covered_role', null]] })
  })
  it('le cambiaron el rol: no guarda la propina', async () => {
    srv.fila('e1')!.covered_role = 'barman'
    expect(await mandar(f(6), f(6, 40000))).toEqual({ estado: 'choque', fila: f(6, 0, 0, 'barman') })
    expect(srv.fila('e1')!.tip_amount_crc).toBe(0)
  })
  it('alta de alguien que ya está: guardada solo si es igual; si no, es un choque', async () => {
    expect((await mandar(null, f(6))).estado).toBe('guardado')
    expect(await mandar(null, f(8))).toEqual({ estado: 'choque', fila: f(6) })
  })
  it('borrar mira la fila entera: si el otro le cargó algo, no la borra', async () => {
    srv.fila('e1')!.tip_amount_usd = 5
    expect(await mandar(f(6), null)).toEqual({ estado: 'choque', fila: f(6, 0, 5) })
    expect((await mandar(f(6), null, 'e2')).estado).toBe('guardado')
    expect(srv.tablas.tip_entries.map(e => e.employee_id)).toEqual(['e1'])
  })
  it('turno cerrado: no escribe nada, ni la fila ni el pozo', async () => {
    srv.sesion().status = 'closed'
    expect(await mandar(f(6), f(7))).toEqual({ estado: 'cerrado' })
    expect(await aplicarPozo('s1', POZO, { efectivoCRC: 5 })).toEqual({ estado: 'cerrado' })
    expect(srv.fila('e1')!.hours_worked).toBe(6); expect(srv.sesion().pool_efectivo_crc).toBe(20000)
  })
  it('RLS filtra sin dar error: es falta de permiso, no «guardado»', async () => {
    srv.puedeEscribir = false
    await expect(mandar(f(6), f(7))).rejects.toMatchObject({ code: '42501' })
    await expect(aplicarPozo('s1', POZO, { efectivoCRC: 5 })).rejects.toMatchObject({ code: '42501' })
  })
})

describe('cerrarTurno', () => {
  const pago = (id: string, hours: number) => ({ id, vista: f(hours), points: 60, payout_crc: 10000 })
  it.each([
    ['una fila cambió', [pago('t-e1', 6), pago('t-e2', 5)], POZO],
    ['una fila ya no está', [pago('t-e1', 6), pago('t-x', 6)], POZO],
    ['el pozo cambió', [pago('t-e1', 6), pago('t-e2', 6)], { ...POZO, barraCRC: 1 }],
  ])('%s: no cierra', async (_n, pagos, pozo) => {
    expect(await cerrarTurno('s1', pozo, 20000, pagos, 'p1')).toBe(false)
    expect(srv.sesion().status).toBe('open')
  })
})
