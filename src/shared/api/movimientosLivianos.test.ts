// Las lecturas livianas de Caja dan LO MISMO que filtrar toda la historia. El cliente de Supabase es el de verdad: lo que se
// simula es el servidor (PostgREST), que lee la URL que sale. Datos ficticios, con más volumen que prod y los casos borde.
import { createClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CashCierreDia, CashSession } from '../types/database'
import type { OutboxOp } from '../offline/outbox'

type Fila = Record<string, unknown>
const H = vi.hoisted(() => ({ tablas: {} as Record<string, Record<string, unknown>[]>, ops: [] as unknown[], falla: false,
  pedidos: [] as { tabla: string; filas: number; bytes: number; url: string }[] }))

/** `a.eq.1`, `a.in.(x,y)`, `a.like.%x%`, `and(…,…)` → la condición. Un operador que no conoce rompe la prueba. */
function condicion(txt: string): (f: Fila) => boolean {
  if (txt.startsWith('and(')) { const cs = partir(txt.slice(4, -1)).map(condicion); return f => cs.every(c => c(f)) }
  const [, col, op, val] = /^(\w+)\.(\w+)\.(.*)$/s.exec(txt)!
  const t = (v: unknown) => Date.parse(String(v))
  if (op === 'eq') return f => String(f[col]) === val
  if (op === 'gte') return f => t(f[col]) >= t(val)
  if (op === 'lt') return f => t(f[col]) < t(val)
  if (op === 'like') { const m = val.replaceAll('%', ''); expect(val).toBe(`%${m}%`); return f => String(f[col] ?? '').includes(m) }
  if (op === 'in') { const s = new Set(val.slice(1, -1).split(',').map(x => x.replaceAll('"', ''))); return f => s.has(String(f[col])) }
  throw new Error(`operador sin simular: ${txt}`)
}
function partir(txt: string): string[] {
  const out: string[] = []; let hondo = 0, desde = 0
  for (let i = 0; i < txt.length; i++) {
    if (txt[i] === '(') hondo++
    else if (txt[i] === ')') hondo--
    else if (txt[i] === ',' && hondo === 0) { out.push(txt.slice(desde, i)); desde = i + 1 }
  }
  return [...out, txt.slice(desde)]
}
const servidor: typeof fetch = async (entrada) => {
  const url = new URL(String(entrada)), tabla = url.pathname.split('/').pop()!
  if (H.falla) return new Response(JSON.stringify({ message: 'fallo simulado' }), { status: 400 })
  let filas = H.tablas[tabla], cols: string[] | null = null, desde = 0, tope = 10_000
  for (const [k, v] of url.searchParams) {
    if (k === 'select') cols = v === '*' ? null : v.split(',')
    else if (k === 'offset') desde = Number(v)
    else if (k === 'limit') tope = Math.min(tope, Number(v))
    else if (k === 'or') { const cs = partir(v.slice(1, -1)).map(condicion); filas = filas.filter(f => cs.some(c => c(f))) }
    else if (k === 'order') {
      const orden = v.split(',').map(x => x.split('.'))
      filas = [...filas].sort((a, b) => {
        for (const [c, dir] of orden) { const x = String(a[c]), y = String(b[c]); if (x !== y) return (x < y ? -1 : 1) * (dir === 'desc' ? -1 : 1) }
        return 0
      })
    } else filas = filas.filter(condicion(`${k}.${v}`))
  }
  const cuerpo = JSON.stringify(filas.slice(desde, desde + tope).map(f => (cols ? Object.fromEntries(cols.map(c => [c, f[c]])) : f)))
  H.pedidos.push({ tabla, filas: JSON.parse(cuerpo).length, bytes: cuerpo.length, url: String(entrada) })
  return new Response(cuerpo, { status: 200, headers: { 'content-type': 'application/json' } })
}
vi.mock('./supabase', () => ({ supabase: createClient('https://simulado.test', 'x', { global: { fetch: (u: RequestInfo | URL) => servidor(u) } }) }))
vi.mock('../offline/cache', async orig => ({ ...(await orig<object>()), cachedFetch: (_k: string, f: () => unknown) => f() }))
vi.mock('../offline/outbox', async orig => ({ ...(await orig<object>()), pendingOps: async () => H.ops }))
vi.mock('./jornadasConVentas', () => ({ getJornadasConVentas: async () => ['2026-12-19'] }))

import { getAllCashMovements } from './cash'
import { getMovimientosDeDias, getMovimientosPendientes, getMovimientosPorId } from './movimientosLivianos'
import { calcularAlertaCierres } from '../../modules/cash/diasSinCierre'
import { leerAlertaInicio, olvidarAlertaInicio } from '../../pages/alertaInicio'

const HOY = '2026-12-22'
const dia = (n: number) => new Date(Date.parse(`${HOY}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10)
/** Azar con semilla: la misma historia en cada corrida. */
function azar(semilla: number) { let s = semilla; return (n: number) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor(s / 65536) % n } }
const uuid = (n: number) => `${((n * 2654435761) % 4294967296).toString(16).padStart(8, '0')}-0000-4000-8000-${n.toString(16).padStart(12, '0')}`

/** 1.100 días de historia (100 fuera de la ventana de lectura), 8 movimientos por día y dos turnos. */
function historia(semilla: number) {
  const r = azar(semilla), movs: Fila[] = [], turnos: Fila[] = []
  for (let n = 1100; n >= 0; n--) {
    const f = dia(n)
    for (const t of ['a', 'b']) turnos.push({ id: uuid(5_000_000 + turnos.length), session_date: f, status: r(300) === 0 ? 'open' : 'closed', cajero_name: `Cajero ${t}`, created_at: `${f}T15:00:00+00:00` })
    for (let k = 0; k < 8; k++) {
      const sub = [null, '', 'Gas', 'Ventas cierre', 'Ajuste de cierre', 'Apertura pozo', 'Caja Fuerte → Banco', 'Registradora → Caja Fuerte'][r(8)]
      const otro = dia(Math.max(0, n + r(9) - 4))
      movs.push({
        id: uuid(movs.length + 1),
        // Muchas a la misma hora (cargas viejas) y otras de madrugada, que en Costa Rica son del día anterior.
        created_at: [`${f}T12:00:00+00:00`, `${f}T05:59:59.999999+00:00`, `${f}T06:00:00+00:00`, `${f}T21:14:0${k}.${100 + r(900)}+00:00`][r(4)],
        session_id: r(3) === 0 ? null : r(20) === 0 ? uuid(9_999_999) : turnos[Math.max(0, turnos.length - 1 - r(6))].id,
        movement_type: ['ingreso', 'egreso_mercaderia', 'egreso_operativo', 'traspaso'][r(4)],
        amount_crc: r(9_000_000) / 100, amount_usd: r(40), currency: 'CRC', exchange_rate: 500,
        description: [`Compra · fact ${otro}`, `Ventas cierre ${otro}`, `Retiro dueños a banco ${otro}`, 'Gasto ficticio', '', null][r(6)],
        subcategory: sub, supplier_name: r(5) === 0 ? null : `Proveedor ficticio ${r(40)}`, method: ['Efectivo', '', 'Transferencia', 'SINPE'][r(4)],
        caja_origen: ['Caja Fuerte', 'Caja Proveedores', 'Registradora', 'Banco'][r(4)], status: r(25) === 0 ? 'pendiente' : r(30) === 0 ? 'rechazado' : 'aprobado',
        factura_verified_by: r(2) ? 'p1' : null, factura_verified_at: null, notas_que_nadie_usa: 'x'.repeat(200),
      })
    }
  }
  return { movs, turnos }
}
const cierresSalvo = (sin: (n: number) => boolean): Fila[] => Array.from({ length: 1100 }, (_, i) => i + 1)
  .map(n => ({ id: uuid(7_000_000 + n), session_date: dia(n), tipo: sin(n) ? 'parcial_mediodia' : 'completo', created_at: `${dia(n)}T23:00:00+00:00` }))

const cortar = (filas: readonly object[], cols: string[]) => filas.map(f => Object.fromEntries(cols.map(c => [c, (f as Fila)[c]])))
const op = (o: 'insert' | 'update' | 'delete', payload: Fila) => ({ client_op_id: 'x', table: 'cash_movements', op: o, payload, created_at: 'x' }) as OutboxOp
const base = historia(7)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T05:30:00Z') })   // 23:30 CR del 22-dic
  Object.assign(H, { ops: [], pedidos: [], falla: false, tablas: { cash_movements: base.movs, cash_sessions: base.turnos, cash_cierres_dia: cierresSalvo(n => n % 9 === 0) } })
  olvidarAlertaInicio()
})
const costo = () => H.pedidos.filter(p => p.tabla === 'cash_movements').reduce((a, p) => ({ filas: a.filas + p.filas, bytes: a.bytes + p.bytes }), { filas: 0, bytes: 0 })

/** Cola sin sincronizar que cambia a qué lista entra cada fila. */
function cola() {
  const [ap, pe, viejo] = [base.movs.findLast(m => m.status === 'aprobado')!, base.movs.findLast(m => m.status === 'pendiente')!, base.movs.find(m => m.status === 'aprobado' && String(m.created_at) > dia(900))!]
  const nuevo = { ...ap, id: uuid(8_000_001), status: 'pendiente', created_at: `${dia(9)}T20:00:00+00:00`, session_id: null }
  return { ap, pe, viejo, nuevo, ops: [op('insert', nuevo), op('update', { match: { id: ap.id }, updates: { status: 'pendiente' } }), op('update', { match: { id: pe.id }, updates: { status: 'aprobado' } }),
    op('update', { match: { id: viejo.id }, updates: { session_id: base.turnos.findLast(t => t.session_date === dia(9))!.id, description: '', subcategory: '', status: 'aprobado', method: 'Efectivo', movement_type: 'ingreso', caja_origen: 'Caja Fuerte' } }),
    op('delete', { match: { id: base.movs.filter(m => m.status === 'pendiente').at(-3)!.id } })] }
}

describe('Bandeja · pendientes', () => {
  const COLS = ['id', 'created_at', 'amount_crc', 'supplier_name', 'status', '_pending']
  it.each([['sin cola', false], ['con cambios sin sincronizar', true]])('las mismas filas, en el mismo orden (%s), con los viejos', async (_n, conCola) => {
    if (conCola) H.ops = cola().ops
    const antes = (await getAllCashMovements()).filter(m => m.status === 'pendiente'), toda = costo()
    H.pedidos = []
    const ahora = await getMovimientosPendientes()
    expect(cortar(ahora, COLS)).toEqual(cortar(antes, COLS))
    expect(ahora.length).toBeGreaterThan(200)
    expect(ahora.some(m => m.created_at < dia(900))).toBe(true)
    expect(costo().filas).toBeLessThan(toda.filas / 10); expect(costo().bytes).toBeLessThan(toda.bytes / 40)
  })
  it('más de una página: trae todas, sin repetir, aunque compartan la hora', async () => {
    H.tablas.cash_movements = Array.from({ length: 1234 }, (_, i) => ({ id: uuid(i + 1), created_at: `${dia(i % 3)}T12:00:00+00:00`, amount_crc: i, supplier_name: null, status: 'pendiente' }))
    const r = await getMovimientosPendientes()
    expect(new Set(r.map(m => m.id)).size).toBe(1234); expect(r).toHaveLength(1234)
  })
})

describe('Finanzas · movimientos con factura', () => {
  const COLS = ['id', 'created_at', 'supplier_name', 'description', 'amount_crc', 'method', 'status', 'factura_verified_by', 'factura_verified_at', '_pending']
  it.each([['sin cola', false], ['con cambios sin sincronizar', true]])('500 documentos: las mismas filas y orden (%s); el borrado y el de fuera de la ventana no salen', async (_n, conCola) => {
    const c = cola()
    if (conCola) H.ops = c.ops
    const ids = [...base.movs.filter((_, i) => i % 18 === 0).map(m => m.id as string), uuid(6_666_666), c.ap.id as string, c.nuevo.id as string]
    const antes = (await getAllCashMovements()).filter(m => ids.includes(m.id)), toda = costo()
    H.pedidos = []
    const ahora = await getMovimientosPorId(ids)
    expect(cortar(ahora, COLS)).toEqual(cortar(antes, COLS))
    expect(ids).toContain(base.movs[0].id); expect(ahora.some(m => m.id === base.movs[0].id)).toBe(false)
    expect(costo().filas).toBeLessThan(toda.filas / 10)
  })
  it('sin documentos enlazados no pide nada', async () => { expect(await getMovimientosPorId([])).toEqual([]); expect(H.pedidos).toEqual([]) })
})

describe('Inicio · días sin cierre', () => {
  const casos: [string, (n: number) => boolean][] = [
    ['uno de cada nueve', n => n % 9 === 0], ['ninguno', () => false], ['solo ayer', n => n === 1], ['solo el día del corte', n => n === 153],
    ['ningún día cerrado (todos)', () => true], ['una racha de 40', n => n > 20 && n <= 60],
  ]
  it.each(casos.flatMap(([nombre, sin]) => [[nombre, false, sin], [nombre, true, sin]] as const))('la misma alerta · sin cierre: %s · cola: %s', async (_n, conCola, sin) => {
    H.tablas.cash_cierres_dia = cierresSalvo(sin)
    if (conCola) H.ops = cola().ops
    const movements = await getAllCashMovements(), toda = costo()
    const antes = calcularAlertaCierres({ hoy: HOY, cierres: H.tablas.cash_cierres_dia as unknown as CashCierreDia[], movements,
      sessions: base.turnos as unknown as CashSession[], jornadasConVentas: ['2026-12-19'] })
    H.pedidos = []
    const ahora = await leerAlertaInicio('u1', HOY)
    expect(ahora.dias.map(d => ({ ...d, crc: Math.round(d.crc * 100) }))).toEqual(antes.dias.map(d => ({ ...d, crc: Math.round(d.crc * 100) })))
    expect(ahora.turnos).toEqual(antes.turnos)
    expect(costo().filas).toBeLessThan(toda.filas / 3)
    expect(Math.max(0, ...H.pedidos.map(p => p.url.length))).toBeLessThan(8000)   // la URL no crece con los días sin cerrar
  })
  it('un movimiento entra por el turno, por la descripción o por el día en que se registró', async () => {
    const f = dia(5), fila = (id: number, x: Fila) => ({ id: uuid(id), session_id: null, created_at: `${dia(50)}T18:00:00+00:00`, description: '', subcategory: '', movement_type: 'ingreso', amount_crc: 1, amount_usd: 0, method: '', caja_origen: 'Caja Fuerte', status: 'aprobado', ...x })
    H.tablas.cash_movements = [fila(1, { session_id: 't' }), fila(2, { description: `Retiro dueños a banco ${f}` }), fila(3, { created_at: `${dia(4)}T05:59:59+00:00` }), fila(4, {})]
    const r = await getMovimientosDeDias([f], [{ id: 't', session_date: f }])
    expect(r.map(m => m.id).sort()).toEqual([uuid(1), uuid(2), uuid(3)].sort())
  })
  it('si no se pueden leer los movimientos, rechaza (el Inicio dice «sin comprobar»)', async () => {
    H.falla = true
    await expect(leerAlertaInicio('u1', HOY)).rejects.toThrow()
    await expect(getMovimientosDeDias([dia(1)], [])).rejects.toThrow('fallo simulado')
    await expect(getMovimientosPendientes()).rejects.toThrow('fallo simulado')
  })
})
