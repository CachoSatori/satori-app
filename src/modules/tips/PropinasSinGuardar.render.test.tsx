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
vi.mock('../../shared/api/supabase', async () => ({ supabase: (await mundo()).supabase }))
vi.mock('../../shared/offline/idb', async () => (await mundo()).idb.modulo)
import PropinasSinGuardar from './PropinasSinGuardar'
import { TIEMPOS } from '../../shared/api/tipsTurno'
import { anotarFila, anotarPozo, leerPendientes } from './pendientesPropinas'
import { CAIDA, conSenal, quieto } from './pantallaTurno.testutil'
const { srv } = await mundo()

const f = (hours: number, crc = 0) => ({ hours, crc, usd: 0, covered: null })
const POZO = { efectivoCRC: 20000, efectivoUSD: 0, barraCRC: 0, barraElecCRC: 0 }
const montar = (ruta = '/caja') => render(<MemoryRouter initialEntries={[ruta]}><PropinasSinGuardar /></MemoryRouter>).container
const anotarAna = () => anotarFila('s1', 'T', 'e1', { nombre: 'Ana Sala', local: f(6, 40000), base: f(6), choques: [], mandar: f(6, 40000) })
beforeEach(() => { srv.reset(); localStorage.clear(); conSenal(true); TIEMPOS.esperaMin = 100 })
afterEach(cleanup)

describe('PropinasSinGuardar', () => {
  it('sin nada anotado no muestra ni pide nada', async () => {
    const c = montar(); await quieto()
    expect(c.textContent).toBe(''); expect(srv.pedidos).toEqual([])
  })
  it('manda la persona y el pozo, insiste si falla, y la franja se va cuando la base lo confirma', async () => {
    let una = true
    srv.fallar = () => (una ? (una = false, CAIDA) : null)
    anotarAna(); anotarPozo('s1', 'T', { local: { ...POZO, efectivoCRC: 15000 }, base: POZO, choques: [], mandar: { efectivoCRC: 15000 } })
    const c = montar()
    expect(c.textContent).toContain('Hay propinas del turno sin guardar en este aparato')
    await waitFor(() => expect(c.textContent).toBe(''), { timeout: 2000 })
    expect(srv.fila('e1')!.tip_amount_crc).toBe(40000); expect(srv.sesion().pool_efectivo_crc).toBe(15000)
    expect(leerPendientes()).toEqual({})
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
    expect(leerPendientes().s1.filas.e1.local).toEqual(f(6, 40000))
    expect(c.textContent).toContain('sin guardar')
  })
  it('lo que espera una respuesta de la persona no se manda', async () => {
    anotarFila('s1', 'T', 'e1', { nombre: 'Ana Sala', local: f(5), base: f(6), choques: ['hours'] })
    montar(); await quieto()
    expect(srv.escrituras()).toEqual([])
  })
  it('en Propinas no aparece ni manda: lo hace la pantalla', async () => {
    anotarAna(); const c = montar('/propinas'); await quieto()
    expect(c.textContent).toBe(''); expect(srv.pedidos).toEqual([])
  })
})
