// @vitest-environment happy-dom
//
// 22-dic: los tres números del Inicio con la mañana sin datos, la fila única del Club y el lugar de «Para hacer hoy».
// La base simulada FILTRA de verdad (eq, lt, in, orden y límite). Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'

type Fila = Record<string, unknown>
const H = vi.hoisted(() => ({
  rol: 'owner', tablas: {} as Record<string, Array<Record<string, unknown>>>, falla: (() => false) as (t: string, pedidos: string[]) => boolean,
  ventas: {} as Record<string, number>, rangos: [] as string[][], ventasFalla: (() => false) as (desde: string) => boolean,
  excepciones: 0 as number | Error, alertas: [] as unknown[] | Error, trabada: null as Promise<void> | null,
}))
// 307: sin conteos por cerrar (lo cubre HomePage.render.test.tsx)
vi.mock('../shared/api/invCierre', () => ({ cierresPendientes: async () => [] }))
vi.mock('../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'p1', role: H.rol, is_active: true, full_name: 'Persona Ficticia' }, signOut: vi.fn() }) }))
vi.mock('../shared/api/supabase', () => ({ supabase: { from: (t: string) => {
  let filas = [...(H.tablas[t] ?? [])], uno = false
  const pedidos: string[] = []
  const q: Record<string, unknown> = {
    eq: (c: string, v: unknown) => { pedidos.push(`eq ${c}`); filas = filas.filter(f => f[c] === v); return q },
    neq: (c: string, v: unknown) => { filas = filas.filter(f => f[c] !== v); return q },
    lt: (c: string, v: string) => { pedidos.push(`lt ${c}`); filas = filas.filter(f => String(f[c]) < v); return q },
    lte: (c: string, v: string) => { pedidos.push(`lte ${c}`); filas = filas.filter(f => String(f[c]) <= v); return q },
    like: (c: string, v: string) => { pedidos.push(`like ${c}`); filas = filas.filter(f => String(f[c] ?? '').startsWith(v.replace('%', ''))); return q },
    gte: (c: string, v: string) => { pedidos.push(`gte ${c}`); filas = filas.filter(f => String(f[c]) >= v); return q },
    in: (c: string, v: unknown[]) => { pedidos.push(`in ${c}`); filas = filas.filter(f => v.includes(f[c])); return q },
    order: (c: string, o: { ascending: boolean }) => { filas.sort((a, b) => (String(a[c]) < String(b[c]) ? -1 : 1) * (o.ascending ? 1 : -1)); return q },
    select: () => q, limit: (n: number) => { filas = filas.slice(0, n); return q }, maybeSingle: () => { uno = true; return q },
    then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => Promise.resolve(H.falla(t, pedidos)
      ? { data: null, count: null, error: { message: 'falló' } } : { data: uno ? filas[0] ?? null : filas, count: filas.length, error: null }).then(ok, ko),
  }
  return q
} } }))
vi.mock('../modules/ventas/ventasFuente', async orig => ({ ...(await orig<object>()),
  ventasDelRango: async (desde: string, hasta: string) => {
    H.rangos.push([desde, hasta])
    if (H.ventasFalla(desde)) throw new Error('sin conexión')
    const dia = (total: number) => ({ fileName: 'pos', uploadedAt: hasta, saloneros: { X: { pax: 8, total, com: 0, beb: 0, iCom: 0, iBeb: 0, iva: 0, serv: 0, promPax: 0, promPlato: 0, promBebida: 0, ratioCB: 0, ratioU: 0, bebPax: 0, prods: [] } } })
    return { pm: {}, dias: Object.fromEntries(Object.entries(H.ventas).filter(([f]) => f >= desde && f <= hasta).map(([f, n]) => [f, dia(n)])) }
  } }))
vi.mock('../shared/api/cash', () => ({ getCierresDia: async () => { await H.trabada; return [] }, getAllCashMovements: async () => [], getCashSessions: async () => [] }))
vi.mock('../shared/api/jornadasConVentas', () => ({ getJornadasConVentas: async () => [] }))
vi.mock('../shared/api/club', () => ({
  asegurarLocalParaRol: async () => {}, localActual: () => 'local-a', getCumpleProximos: async () => ({ activo: false, socios: [] }), getCumplesEnviados: async () => [],
  getExcepcionesAbiertas: async () => { if (H.excepciones instanceof Error) throw H.excepciones; return H.excepciones },
  getAlertasInicio: async () => { if (H.alertas instanceof Error) throw H.alertas; return H.alertas },
}))
vi.mock('./FacturasSueltasInicio', async () => ({ FacturasSueltasInicio: (await import('./tarjetaDePrueba')).TarjetaSinNada }))
vi.mock('./RecetasParaPublicarInicio', async () => ({ RecetasParaPublicarInicio: (await import('./tarjetaDePrueba')).TarjetaSinNada }))
vi.mock('./CambiosProveedoresInicio', async () => ({ CambiosProveedoresInicio: (await import('./tarjetaDePrueba')).TarjetaSinNada }))

import HomePage from './HomePage'
import { fi } from '../shared/utils'
import { olvidarAlertaInicio } from './alertaInicio'
import { deQueDia } from './cifrasInicio'
import { claveRenglones } from './renglonesInicio'

const propina = (id: string, session_date: string, shift_type: string, pozo: number, status = 'closed'): Fila =>
  ({ id, session_date, shift_type, status, created_at: `${session_date}T20:00:00Z`, pool_total_crc: status === 'closed' ? pozo : null, pool_efectivo_crc: Math.round(pozo / 10), pool_efectivo_usd: 0, pool_barra_crc: 0, pool_barra_electronico_crc: 0, exchange_rate: 500 })
const caja = (id: string, session_date: string, status = 'closed'): Fila => ({ id, session_date, status, created_at: `${session_date}T20:00:00Z` })
const cierre = (session_date: string, diferencia_crc: number | null, ajuste_tipo = '', tipo = 'completo'): Fila => ({ session_date, diferencia_crc, ajuste_tipo, tipo, location_id: 'santa-teresa' })
const enDolares = (dia: string, usd: number): Fila => ({ id: `u${dia}`, location_id: 'santa-teresa', subcategory: 'Ajuste de cierre', description: `Ajuste de cierre ${dia} · Faltante · x`, movement_type: usd > 0 ? 'ingreso' : 'egreso_operativo', amount_crc: 0, amount_usd: Math.abs(usd), status: 'aprobado' })
const cobro = (session_id: string, employee_id: string): Fila => ({ session_id, employee_id, payout_crc: 1000 })

function Destino() { const l = useLocation(); return <p>destino {l.pathname}{l.search}</p> }
const montar = () => render(<MemoryRouter><Routes><Route path="/" element={<HomePage />} /><Route path="*" element={<Destino />} /></Routes></MemoryRouter>)
const cifra = (c: string) => [...document.querySelectorAll(`[data-cifra="${c}"] > *`)].map(e => e.textContent)
const frase = () => document.querySelector('.inicio-frase')!.textContent
const leido = () => waitFor(() => { expect(frase()).not.toBe('Revisando el día…'); expect(document.querySelector('[data-estado="cargando"]')).toBeNull() })
const lugar = () => document.querySelector<HTMLElement>('.inicio-lugar-hoy')!

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-22T14:00:00Z'))   // martes 22-dic, 8:00 CR
  olvidarAlertaInicio(); localStorage.clear(); sessionStorage.clear()
  Object.assign(H, { rol: 'owner', falla: () => false, ventasFalla: () => false, rangos: [], excepciones: 0, alertas: [], trabada: null, ventas: { '2026-12-21': 500_000, '2026-12-20': 400_000 } })
  H.tablas = {
    sops: [{ id: 's', is_active: true }],
    tip_sessions: [propina('a', '2026-12-21', 'AM', 30_000), propina('b', '2026-12-21', 'PM', 50_000), propina('z', '2026-12-20', 'PM', 99_000)],
    tip_entries: [cobro('a', 'e1'), cobro('a', 'e2'), cobro('b', 'e2'), cobro('b', 'e3'), cobro('z', 'e9')],
    cash_sessions: [caja('c1', '2026-12-21'), caja('c0', '2026-12-20')],
    cash_cierres_dia: [cierre('2026-12-20', -12_300, 'Faltante'), cierre('2026-12-21', 80)],
    cash_movements: [],
  }
})
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('Inicio · los tres números con hoy vacío', () => {
  it('a la mañana: el último día con datos, rotulado, con todos sus turnos', async () => {
    montar(); await leido()
    expect(cifra('venta')).toEqual(['Venta de ayer', fi(500_000), '8 PAX'])
    expect(cifra('propinasDia')).toEqual(['Propinas de ayer', fi(80_000), 'Turnos cerrados · 3 personas'])
    expect(cifra('cajaDia')).toEqual(['Caja de ayer', 'Cuadró', 'Último cierre'])
    expect(frase()).toBe('Todo en orden.')
  })
  it('si ayer no hubo nada: «del dom 20»', async () => {
    delete H.ventas['2026-12-21']
    H.tablas.tip_sessions = H.tablas.tip_sessions.slice(2); H.tablas.cash_cierres_dia.pop()
    montar(); await leido()
    expect(['venta', 'propinasDia', 'cajaDia'].map(c => cifra(c)[0])).toEqual(['Venta del dom 20', 'Propinas del dom 20', 'Caja del dom 20'])
    expect([deQueDia('2026-12-21', '2026-12-24'), deQueDia('2026-11-30', '2026-12-04')]).toEqual(['del lun 21', 'del lun 30 nov'])
  })
  it('un turno recién abierto y en cero no tapa el último día, y se dice que hoy está abierto', async () => {
    H.tablas.tip_sessions.push(propina('h', '2026-12-22', 'AM', 0, 'open')); H.tablas.cash_sessions.push(caja('ch', '2026-12-22', 'open'))
    montar(); await leido()
    expect(cifra('propinasDia')).toEqual(['Propinas de ayer', fi(80_000), 'Turnos cerrados · 3 personas · hoy abierto'])
    expect(cifra('cajaDia')).toEqual(['Caja de ayer', 'Cuadró', 'Último cierre · hoy abierto'])
  })
  it('cada número pasa a hoy cuando hoy tiene datos; lo que ya tiene no lee el pasado', async () => {
    H.ventas['2026-12-22'] = 60_000
    H.tablas.tip_sessions.push(propina('h', '2026-12-22', 'AM', 5_000, 'open'))
    H.tablas.cash_cierres_dia.push(cierre('2026-12-22', 1_250, 'Sobrante'))
    montar(); await leido()
    expect(cifra('venta')).toEqual(['Venta de hoy', fi(60_000), '8 PAX'])
    expect(cifra('propinasDia')).toEqual(['Propinas del día', fi(500), 'Abierto · AM'])
    expect(cifra('cajaDia')).toEqual(['Caja de hoy', 'Sobraron ₡1.250', 'Último cierre'])
    expect(H.rangos).toEqual([['2026-12-22', '2026-12-22']])
  })
  it('turno de hoy con casi toda la propina electrónica: suma la de cada salonero, no la individual de la barra', async () => {
    H.tablas.tip_sessions.push(propina('h', '2026-12-22', 'AM', 10_000, 'open'))   // efectivo: 1.000
    const carga = (employee_id: string, role: string, crc: number, covered_role: string | null = null): Fila => ({ session_id: 'h', employee_id, payout_crc: 0, covered_role, tip_amount_crc: crc, tip_amount_usd: 0, employees: { role } })
    H.tablas.tip_entries.push(carga('e1', 'salonero', 60_000), carga('e2', 'salonero', 7_000, 'barman'), carga('e4', 'barman', 5_000))
    montar(); await leido()
    expect(cifra('propinasDia')).toEqual(['Propinas del día', fi(61_000), 'Abierto · AM'])
  })
  it.each([
    ['falla la lectura de las propinas de cada uno', () => { H.falla = t => t === 'tip_entries' }],
    ['al contador no se le muestra el rol de alguien dado de baja', () => { H.rol = 'contador'; H.tablas.tip_entries.push({ session_id: 'h', employee_id: 'e9', payout_crc: 0, covered_role: null, tip_amount_crc: 9_000, tip_amount_usd: 0, employees: null }) }],
  ])('turno abierto de hoy y %s: «sin comprobar», sin un número a medias ni el de ayer', async (_q, romper) => {
    H.tablas.tip_sessions.push(propina('h', '2026-12-22', 'AM', 10_000, 'open'))
    romper()
    montar(); await leido()
    expect(cifra('propinasDia')).toEqual(['Propinas del día', '—', 'sin comprobar'])
    expect(frase()).toBe('No se pudo comprobar todo — revisá Caja.')
  })
  it('la venta sale del mes ya leído para la meta, sin otra lectura al PoS', async () => {
    H.tablas.ventas_metas = [{ key: 'all', value: { restaurante: { '2026-12': 1_800_000 } } }]
    montar(); await leido()
    expect(cifra('venta')).toEqual(['Venta de ayer', fi(500_000), '8 PAX · meta del mes 50 %'])
    expect(H.rangos).toEqual([['2026-12-22', '2026-12-22'], ['2026-12-01', '2026-12-31']])
  })
  it.each([
    ['la venta de hoy', 'venta', () => { H.ventasFalla = d => d === '2026-12-22' }], ['la venta anterior', 'venta', () => { H.ventasFalla = d => d !== '2026-12-22' }],
    ['propinas de hoy', 'propinasDia', () => { H.falla = (t, p) => t === 'tip_sessions' && p.includes('eq session_date') }],
    ['propinas anteriores', 'propinasDia', () => { H.falla = (t, p) => t === 'tip_sessions' && p.includes('lt session_date') }],
    ['quiénes cobraron', 'propinasDia', () => { H.falla = t => t === 'tip_entries' }],
    ['caja de hoy', 'cajaDia', () => { H.falla = (t, p) => t === 'cash_sessions' && p.includes('eq session_date') }],
    ['el último cierre', 'cajaDia', () => { H.falla = t => t === 'cash_cierres_dia' }],
    ['el ajuste en dólares de ese cierre', 'cajaDia', () => { H.falla = (t, p) => t === 'cash_movements' && p.includes('like description') }],
  ])('si falla %s: «sin comprobar», sin el dato viejo ni «Todo en orden»; los otros dos siguen', async (_q, c, romper) => {
    romper()
    montar(); await leido()
    expect(cifra(c)[0]).toMatch(/de hoy$|del día$|^Caja$/)
    expect(cifra(c).slice(1)).toEqual(['—', 'sin comprobar'])
    expect(frase()).toBe('No se pudo comprobar todo — revisá Caja.')
    for (const otra of ['venta', 'propinasDia', 'cajaDia'].filter(x => x !== c)) expect(cifra(otra)[0]).toMatch(/de ayer$/)
  })
  it('sin ningún día con datos: como antes', async () => {
    H.ventas = {}; H.tablas.tip_sessions = []; H.tablas.cash_sessions = []; H.tablas.cash_cierres_dia = []
    montar(); await leido()
    expect(cifra('venta')).toEqual(['Venta de hoy', '—', 'Sin datos hoy'])
    expect(cifra('cajaDia')).toEqual(['Caja', '—', 'Sin ningún cierre'])
  })
})

describe('Inicio · «Caja»: si cuadró el último cierre (24-dic)', () => {
  const tono = () => document.querySelector<HTMLElement>('[data-cifra="cajaDia"] .inicio-cifra-valor')!.style.color
  it('de día, con el mediodía de hoy ya sellado: sigue el último día cerrado, no el mediodía', async () => {
    H.tablas.cash_sessions.push(caja('ch', '2026-12-22', 'open')); H.tablas.cash_cierres_dia.push(cierre('2026-12-22', 0, '', 'parcial_mediodia'))
    H.tablas.cash_cierres_dia[1].diferencia_crc = -700
    montar(); await leido()
    expect(cifra('cajaDia')).toEqual(['Caja de ayer', 'Faltaron ₡700', 'Último cierre · hoy abierto']); expect(tono()).toBe('var(--c-laca)')
  })
  it('ayer quedó sin cierre (o se deshizo): dice de qué día es y que falta ayer', async () => {
    H.tablas.cash_cierres_dia.pop(); H.tablas.cash_sessions.push(caja('ch', '2026-12-22', 'open'))
    montar(); await leido()
    expect(cifra('cajaDia')).toEqual(['Caja del dom 20', 'Faltaron ₡12.300', 'Último cierre · ayer sin cierre · hoy abierto'])
  })
  it('pasada la medianoche: el cierre de anoche es «de ayer», aunque se haya sellado hoy', async () => {
    vi.setSystemTime(new Date('2026-12-22T06:30:00Z'))   // 00:30 CR del 22
    montar(); await leido()
    expect(cifra('cajaDia')).toEqual(['Caja de ayer', 'Cuadró', 'Último cierre']); expect(tono()).toBe('var(--c-musgo)')
  })
  it.each([['salonero', false], ['contador', true], ['manager', true]])('%s: el cuadre se lee solo si lo ve', async (rol, ve) => {
    const leidas: string[] = []
    H.rol = rol; H.falla = t => { leidas.push(t); return false }
    montar(); await waitFor(() => expect(leidas).toContain('sops')); await new Promise(r => setTimeout(r, 20))
    expect([leidas.includes('cash_cierres_dia'), !!document.querySelector('[data-cifra="cajaDia"]')]).toEqual([ve, ve])
  })
  it('dólares: con los colones bien no dice «Cuadró»; sin la diferencia guardada, tampoco', async () => {
    H.tablas.cash_cierres_dia[1].ajuste_tipo = 'Faltante'; H.tablas.cash_movements.push(enDolares('2026-12-21', -20))
    montar(); await leido()
    expect(cifra('cajaDia')).toEqual(['Caja de ayer', 'Faltaron $\u00a020,00', 'Último cierre']); cleanup()
    H.tablas.cash_cierres_dia[1] = cierre('2026-12-21', null)
    montar(); await leido()
    expect(cifra('cajaDia')).toEqual(['Caja de ayer', 'Sin dato', 'Último cierre · el cierre no guardó la diferencia']); expect(tono()).toBe('')
  })
})

describe('Inicio · una sola fila «Club»', () => {
  const aviso = { tipo: 'VISITAS_SIN_FACTURA', ref: 'c', cantidad: 2, umbral: 0, fecha: '2026-12-22T12:00:00Z', detalle: {} }
  const club = () => document.querySelector<HTMLElement>('[data-fila="club"]')!
  it('la cuenta total cerrada y, abierta, los avisos y las excepciones por separado; nada en «Para hacer hoy»', async () => {
    H.excepciones = 250; H.alertas = [aviso]
    montar(); await leido()
    expect(club().firstElementChild!.textContent).toBe('Club251›')
    expect(within(lugar()).queryByText(/Club/)).toBeNull()
    expect(frase()).toBe('Sin pendientes urgentes. Hay 1 tema para ver abajo.')
    fireEvent.click(club().firstElementChild!)
    expect(within(screen.getByRole('region', { name: 'Para revisar hoy' })).getAllByRole('button')).toHaveLength(1)
    fireEvent.click(within(screen.getByRole('region', { name: 'Excepciones abiertas' })).getByRole('button', { name: /250 excepciones/ }))
    expect(await screen.findByText('destino /club?vista=excepciones&local=local-a')).toBeTruthy()
  })
  it.each([['excepciones', 'Excepciones abiertas', '1'], ['alertas', 'Para revisar hoy', '3']])('si fallan solo %s: se ve lo leído, «sin comprobar» y «Reintentar»', async (que, region, total) => {
    H.excepciones = 3; H.alertas = [aviso]
    Object.assign(H, { [que]: new Error('x') })
    montar(); await leido()
    expect(club().firstElementChild!.textContent).toBe(`Clubsin comprobar${total}›`)
    expect(frase()).toBe('No se pudo comprobar todo — mirá los avisos de abajo.')
    fireEvent.click(club().firstElementChild!)
    expect(screen.getByRole('region', { name: region }).textContent).toContain('sin comprobar')
    Object.assign(H, { excepciones: 3, alertas: [aviso] })
    fireEvent.click(within(club()).getByRole('button', { name: 'Reintentar' }))
    await waitFor(() => expect(club().firstElementChild!.textContent).toBe('Club4›'))
  })
  it('si una falla y la otra está en cero no dice «nada»', async () => {
    H.excepciones = new Error('x')
    montar(); await leido()
    expect(club().firstElementChild!.textContent).toBe('Clubsin comprobarReintentar')
  })
})

describe('Inicio · el lugar de «Para hacer hoy»', () => {
  it('reserva los renglones de la última vez, se ajusta al terminar y guarda solo el número', async () => {
    localStorage.setItem(claveRenglones('p1'), '3')
    let soltar = () => {}
    H.trabada = new Promise<void>(r => { soltar = r })
    H.tablas.cash_movements.push({ id: 'p', status: 'pendiente', session_id: null, created_at: '2026-12-20T00:00:00Z' })
    montar()
    await screen.findByText('1 por revisar')
    expect([lugar().dataset.renglones, lugar().dataset.justo]).toEqual(['3', undefined])
    soltar(); await waitFor(() => expect(lugar().dataset.justo).toBe('si'))
    await waitFor(() => expect(localStorage.getItem(claveRenglones('p1'))).toBe('1'))
    expect(frase()).toBe('Hay una cosa para resolver hoy.')
  })
  it('sin nada guardado o con algo roto, 2; con muchos, a lo sumo 4', () => {
    montar(); expect(lugar().dataset.renglones).toBe('2')
    cleanup(); localStorage.setItem(claveRenglones('p1'), 'x'); montar(); expect(lugar().dataset.renglones).toBe('2')
    cleanup(); localStorage.setItem(claveRenglones('p1'), '7'); montar(); expect(lugar().dataset.renglones).toBe('4')
  })
})
