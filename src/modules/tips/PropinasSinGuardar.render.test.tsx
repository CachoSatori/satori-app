// @vitest-environment happy-dom
// Con la pantalla de Propinas cerrada: lo anotado se manda solo y se avisa mientras quede algo. Datos ficticios.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

type Util = typeof import('./servidorTurno.testutil')
const { mundo } = vi.hoisted(() => {
  let m: Promise<ReturnType<Util['crearServidor']> & { idb: ReturnType<Util['idbEnMemoria']> }> | null = null
  return { mundo: () => (m ??= import('./servidorTurno.testutil').then(u => ({ ...u.crearServidor(), idb: u.idbEnMemoria() }))) }
})
const h = vi.hoisted(() => ({ rol: 'cajero' as string | null }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: h.rol && { id: h.rol, role: h.rol } }) }))
vi.mock('../../shared/api/supabase', async () => ({ supabase: (await mundo()).supabase }))
vi.mock('../../shared/offline/idb', async () => (await mundo()).idb.modulo)
import PropinasSinGuardar from './PropinasSinGuardar'
import { TIEMPOS } from '../../shared/api/tipsTurno'
import { anotado, anotarPieza, POZO as CLAVE_POZO, type FilaPendiente } from './pendientesPropinas'
import { CAIDA, conSenal, quieto } from './pantallaTurno.testutil'
const { srv } = await mundo()

const f = (hours: number, crc = 0) => ({ hours, crc, usd: 0, covered: null })
const POZO = { efectivoCRC: 20000, efectivoUSD: 0, barraCRC: 0, barraElecCRC: 0 }
const montar = (ruta = '/caja') => render(<MemoryRouter initialEntries={[ruta]}><PropinasSinGuardar /></MemoryRouter>).container
const anotarAna = () => anotarPieza('a', 's1', { turno: 'T' }, 'e1', { nombre: 'Ana Sala', local: f(6, 40000), base: f(6), choques: [], mandar: f(6, 40000) })
beforeEach(() => { srv.reset(); localStorage.clear(); h.rol = 'cajero'; conSenal(true); TIEMPOS.esperaMin = 100 })
afterEach(cleanup)

describe('PropinasSinGuardar', () => {
  it('sin nada anotado no muestra ni pide nada', async () => {
    const c = montar(); await quieto()
    expect(c.textContent).toBe(''); expect(srv.pedidos).toEqual([])
  })
  it('manda la persona y el pozo, insiste si falla, y la franja se va cuando la base lo confirma', async () => {
    let una = true
    srv.fallar = () => (una ? (una = false, CAIDA) : null)
    anotarAna(); anotarPieza('a', 's1', { turno: 'T' }, CLAVE_POZO, { local: { ...POZO, efectivoCRC: 15000 }, base: POZO, choques: [], mandar: { efectivoCRC: 15000 } })
    const c = montar()
    expect(c.textContent).toContain('Hay propinas del turno sin guardar en este aparato')
    await waitFor(() => expect(c.textContent).toBe(''), { timeout: 2000 })
    expect(srv.fila('e1')!.tip_amount_crc).toBe(40000); expect(srv.sesion().pool_efectivo_crc).toBe(15000)
    expect(anotado()).toEqual([])
  })
  it.each([
    ['otro aparato cambió ese cuadro', () => { srv.fila('e1')!.tip_amount_crc = 9 }],
    ['el turno ya se cerró', () => { srv.sesion().status = 'closed' }],
    ['la base no deja', () => { srv.puedeEscribir = false }],
  ])('%s: no pisa ni se pierde; queda anotado y la franja sigue', async (_n, otro) => {
    otro(); anotarAna()
    const antes = srv.fila('e1')!.tip_amount_crc, c = montar()
    await quieto(300)
    expect(srv.fila('e1')!.tip_amount_crc).toBe(antes)
    expect(anotado()[0].t.filas.e1.local).toEqual(f(6, 40000))
    expect(c.textContent).toContain('sin guardar')
  })
  it('lo que espera una respuesta de la persona no se manda', async () => {
    anotarPieza('a', 's1', { turno: 'T' }, 'e1', { nombre: 'Ana Sala', local: f(5), base: f(6), choques: ['hours'] })
    montar(); await quieto()
    expect(srv.escrituras()).toEqual([])
  })
  it.each(['salonero', 'contador', null])('con sesión de %s no manda, no borra y no se muestra; al volver el cajero, se manda (R1)', async rol => {
    h.rol = rol
    const borrar: FilaPendiente = { nombre: 'Ana Sala', local: null, base: f(6), choques: [], mandar: null }
    anotarPieza('a', 's1', { turno: 'T' }, 'e1', borrar)
    // La base le esconde a ese usuario las filas ajenas sin dar error: así el borrado parecía hecho.
    const todas = srv.tablas.tip_entries; srv.tablas.tip_entries = []
    const c = montar(); await quieto(200)
    expect([c.textContent, srv.pedidos.length, anotado().length]).toEqual(['', 0, 1])
    cleanup(); srv.tablas.tip_entries = todas; h.rol = 'cajero'
    montar(); await waitFor(() => expect(srv.fila('e1')).toBeUndefined())
    await waitFor(() => expect(anotado()).toEqual([]))
  })
  it('un turno de un local que este cajero no ve: queda anotado', async () => {
    anotarAna(); srv.tablas.tip_sessions = []
    montar(); await quieto(200)
    expect(srv.escrituras()).toEqual([]); expect(anotado()).toHaveLength(1)
  })
  it('lo que se anotó mientras el envío viajaba no se borra ni se pisa', async () => {
    anotarAna()
    let una = true
    srv.enCamino = q => { if (q.op === 'update' && una) { una = false; anotarPieza('a', 's1', { turno: 'T' }, 'e1', { nombre: 'Ana Sala', local: f(6, 50000), base: f(6, 40000), choques: ['crc'] }) } }
    montar(); await waitFor(() => expect(srv.fila('e1')!.tip_amount_crc).toBe(40000)); await quieto()
    expect(anotado()[0].t.filas.e1.local).toEqual(f(6, 50000))
  })
  it('en Propinas no aparece ni manda: lo hace la pantalla', async () => {
    anotarAna(); const c = montar('/propinas'); await quieto()
    expect(c.textContent).toBe(''); expect(srv.pedidos).toEqual([])
  })
})
