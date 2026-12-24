// @vitest-environment happy-dom
// E10 · La plata del cierre: qué queda guardado, por persona y al colón, con cobertura, barra, dólares, redondeo y gente
// inactiva; y todo lo que tiene que frenar el cierre. Las cuentas esperadas están hechas a mano. Datos ficticios.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, fireEvent, waitFor, within } from '@testing-library/react'

type Util = typeof import('./servidorTurno.testutil')
type Mundo = ReturnType<Util['crearServidor']> & { idb: ReturnType<Util['idbEnMemoria']> }
const { h, mundo } = vi.hoisted(() => {
  const h = { rol: 'manager', refetch: [] as (() => void)[] }
  let m: Promise<Mundo> | null = null
  const mundo = (): Promise<Mundo> => (m ??= import('./servidorTurno.testutil').then(u => ({ ...u.crearServidor(), idb: u.idbEnMemoria() })))
  return { h, mundo }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'p1', role: h.rol } }) }))
vi.mock('../../shared/hooks/useRealtimeRefetch', async () => {
  const { useEffect } = await import('react')
  return { useRealtimeRefetch: (_c: string, _t: string[], cb: () => void) => { useEffect(() => { h.refetch.push(cb); return () => { h.refetch = h.refetch.filter(x => x !== cb) } }) } }
})
vi.mock('../../shared/api/supabase', async () => ({ supabase: (await mundo()).supabase, ensureRealtimeHealthy: vi.fn() }))
vi.mock('../../shared/offline/idb', async () => (await mundo()).idb.modulo)
vi.mock('../../shared/api/cash', () => ({ reconcilePropinaEgreso: vi.fn(async () => {}) }))

import TipsModule from './TipsModule'
import { TIEMPOS } from '../../shared/api/tipsTurno'
import { entrada } from './servidorTurno.testutil'
import { CAIDA, casilla, cerrar, conSenal, cuadros, cuadrosPozo, escribir, quieto, type Pantalla } from './pantallaTurno.testutil'
const { srv, idb } = await mundo()

const DE_FABRICA = { ...TIEMPOS }
const abrir = (): Pantalla => within(render(<TipsModule />).container as HTMLElement)
const cerrarYEsperar = async (p: Pantalla) => { fireEvent.click(await cerrar(p)); await waitFor(() => expect(srv.sesion().status).toBe('closed')) }
const pagos = () => Object.fromEntries(srv.tablas.tip_entries.map(e => [e.employee_id, e.payout_crc]))
const confirmado = () => String(vi.mocked(window.confirm).mock.calls.at(-1)?.[0])
const sigueAbierto = () => { expect(srv.sesion()).toMatchObject({ status: 'open', pool_total_crc: null, closed_by: null }) }

beforeEach(() => {
  srv.reset(); idb.limpiar(); localStorage.clear(); h.rol = 'manager'; srv.gerencia = true; conSenal(true); Object.assign(TIEMPOS, DE_FABRICA)
  vi.stubGlobal('indexedDB', {})
  window.confirm = vi.fn(() => true)
  vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('Qué queda guardado al cerrar', () => {
  // Pozo general = 20.001 + 30×505,37 + (12.345 + 7,25×505,37) = 51.171,0325 · Barra = 10.000 + 5.000 = 15.000
  // Puntos = Ana 5,5×10 + Beto (cubre barman) 4×5 + Barra 8×5 = 115 → 444,9654999… por punto
  // Ana 24.473,10 · Beto 8.899,31 + 15.000×4/12 = 13.899,31 · Barra 17.798,62 + 10.000 = 27.798,62 (se redondea, no se trunca)
  const turnoCompleto = () => {
    Object.assign(srv.sesion(), { exchange_rate: 505.37, pool_efectivo_crc: 20001, pool_efectivo_usd: 30, pool_barra_crc: 10000, pool_barra_electronico_crc: 5000 })
    srv.tablas.tip_entries = [entrada('e1', 5.5, { tip_amount_crc: 12345, tip_amount_usd: 7.25 }), entrada('e2', 4, { covered_role: 'barman' }), entrada('e3', 8)]
  }
  it('cobertura, barra, dólares y redondeo: cada payout, los puntos, el total y el pozo', async () => {
    turnoCompleto()
    const p = abrir()
    await cerrarYEsperar(p)
    expect(pagos()).toEqual({ e1: 24473, e2: 13899, e3: 27799 })
    expect(srv.tablas.tip_entries.map(e => e.points)).toEqual([55, 20, 40])
    expect(srv.sesion().pool_total_crc).toBeCloseTo(66171.0325, 6)
    expect(srv.sesion()).toMatchObject({ pool_efectivo_crc: 20001, pool_efectivo_usd: 30, pool_barra_crc: 10000, pool_barra_electronico_crc: 5000, closed_by: 'p1' })
    expect(await p.findByText('No hay turno abierto')).toBeTruthy()
  })
  it('la confirmación dice los mismos números: total, efectivo en mano y electrónico', async () => {
    turnoCompleto()
    vi.mocked(window.confirm).mockReturnValue(false)
    const p = abrir()
    fireEvent.click(await cerrar(p))
    await waitFor(() => expect(window.confirm).toHaveBeenCalled())
    const txt = confirmado().replace(/[\s.  ]/g, '')
    expect(txt).toContain('Empleados:3')
    expect(txt).toContain('Totalasignado:₡66171')
    expect(txt).toContain('Efectivoyaenmanodelequipo:₡45162')                       // 20.001 + 15.161,1 + 10.000
    expect(txt).toContain('Electrónicoaentregarporelencargado:₡21009')              // 12.345 + 3.663,93 + 5.000
    await quieto(); sigueAbierto()
    expect(pagos()).toEqual({ e1: null, e2: null, e3: null })
  })
  it('lo cargado a mano en la pantalla llega entero: persona nueva, cobertura, dólares y los cuatro cuadros del pozo', async () => {
    srv.tablas.tip_entries = []
    const p = abrir(); await p.findByText('Ana Sala')
    fireEvent.click(casilla(p, /Ana Sala/)); escribir(cuadros(p, 'Ana Sala')[0], '6'); escribir(cuadros(p, 'Ana Sala')[2], '10')
    fireEvent.click(p.getByRole('button', { name: /Agregar cobertura/ }))
    const [quien, rol] = p.getAllByRole('combobox') as HTMLSelectElement[]
    fireEvent.change(quien, { target: { value: 'e2' } }); fireEvent.change(rol, { target: { value: 'barman' } })
    fireEvent.click(p.getByRole('button', { name: /^Agregar$/ }))
    const z = cuadrosPozo(p); escribir(z[0], '1000'); escribir(z[1], '2'); escribir(z[2], '300'); escribir(z[3], '400')
    await waitFor(() => expect(srv.fila('e2')).toMatchObject({ covered_role: 'barman', hours_worked: 8 }))
    await cerrarYEsperar(p)
    // General = 1.000 + 2×500 + 10×500 = 7.000 · puntos 60 + 40 · barra 700 entera para quien cubrió
    expect(pagos()).toEqual({ e1: 4200, e2: 3500 })
    expect(srv.sesion()).toMatchObject({ pool_efectivo_crc: 1000, pool_efectivo_usd: 2, pool_barra_crc: 300, pool_barra_electronico_crc: 400, pool_total_crc: 7700 })
  })
  it('lo escrito sin salir del cuadro también entra', async () => {
    const p = abrir(); await cerrar(p)
    escribir(cuadros(p, 'Ana Sala')[1], '10000', false); escribir(cuadrosPozo(p)[0], '30000', false)
    await cerrarYEsperar(p)
    expect(srv.fila('e1')).toMatchObject({ tip_amount_crc: 10000, payout_crc: 20000, points: 60 })
    expect(srv.sesion()).toMatchObject({ pool_efectivo_crc: 30000, pool_total_crc: 40000 })
  })
  it('el pozo se guarda solo al dejar de escribir, sin salir del cuadro', async () => {
    const p = abrir(); await cerrar(p)
    escribir(cuadrosPozo(p)[0], '15000', false)
    await waitFor(() => expect(srv.sesion().pool_efectivo_crc).toBe(15000), { timeout: 2000 })
  })
  it('horas con tres decimales: se reparte con lo que quedó guardado', async () => {
    const p = abrir(); await cerrar(p)
    escribir(cuadros(p, 'Ana Sala')[0], '5.333')
    await waitFor(() => expect(srv.fila('e1')!.hours_worked).toBe(5.33))
    await waitFor(() => expect(cuadros(p, 'Ana Sala')[0].value).toBe('5.33'))
    await cerrarYEsperar(p)
    expect(srv.fila('e1')!.points).toBeCloseTo(53.3, 9)
    expect(pagos()).toEqual({ e1: 9409, e2: 10591 })                                 // 20.000 × 53,3/113,3 y × 60/113,3
  })
  it.each([['AM', '5'], ['PM', '8']])('turno %s: barra propone %s h', async (turno, horas) => {
    srv.sesion().shift_type = turno; srv.tablas.tip_entries = [entrada('e1', 6)]
    const p = abrir(); await cerrar(p)
    fireEvent.click(casilla(p, /Barra Uno/))
    await waitFor(() => expect(srv.fila('e3')!.hours_worked).toBe(Number(horas)))
    if (turno === 'AM') {
      fireEvent.click(casilla(p, /Beto Sala/))
      await waitFor(() => expect(srv.fila('e2')!.hours_worked).toBe(5))
    }
  })
})

describe('Persona inactivada con el turno abierto', () => {
  const inactivarAna = () => {
    srv.tablas.employees[0].is_active = false
    srv.tablas.tip_entries = [entrada('e1', 6, { tip_amount_crc: 30000 }), entrada('e2', 6, { tip_amount_crc: 10000 }), entrada('e3', 8)]
  }
  it('gerencia la ve y entra al reparto con su propina', async () => {
    inactivarAna()
    const p = abrir(); await cerrar(p)
    expect(cuadros(p, 'Ana Sala')[1].value).toBe('30000')
    await cerrarYEsperar(p)
    expect(pagos()).toEqual({ e1: 22500, e2: 22500, e3: 15000 })                     // 60.000 / 160 puntos
    expect(srv.sesion().pool_total_crc).toBe(60000)
  })
  it('el cajero no puede verla: no cierra, y dice a quién pedírselo', async () => {
    inactivarAna(); h.rol = 'cajero'; srv.gerencia = false
    const p = abrir(); const b = await cerrar(p)
    expect(b.disabled).toBe(true)
    expect(p.getByTestId('pendientes-cierre').textContent).toContain('Hay alguien inactivo cargado en este turno que tu usuario no puede ver: pedile al encargado que lo cierre él')
    fireEvent.click(p.getByRole('button', { name: /Cambiar fecha/ }))
    expect(await p.findByText(/No se descartó el turno\. Hay alguien inactivo.* o que lo descarte\./)).toBeTruthy()
    expect(p.queryByText(/Otro aparato/)).toBeNull()
    expect(window.confirm).not.toHaveBeenCalled(); sigueAbierto()
    expect(srv.tablas.tip_entries).toHaveLength(3)
  })
  it('sin nada cargado en el turno no aparece', async () => {
    srv.tablas.employees[0].is_active = false; srv.tablas.tip_entries = [entrada('e2', 6)]
    const p = abrir(); await cerrar(p)
    expect(p.queryByText('Ana Sala')).toBeNull()
  })
})

describe('Qué frena el cierre', () => {
  it.each([
    ['el pozo', () => { srv.sesion().pool_barra_crc = 7000 }],
    ['una propina', () => { srv.fila('e2')!.tip_amount_crc = 8000 }],
    ['un rol', () => { srv.fila('e2')!.covered_role = 'barman' }],
    ['una persona más', () => { srv.tablas.tip_entries.push(entrada('e3', 8)) }],
    ['una persona menos', () => { srv.tablas.tip_entries.pop() }],
  ])('otro aparato cambió %s y acá no llegó: no cierra, trae lo nuevo y lo dice', async (_n, otro) => {
    const p = abrir(); const b = await cerrar(p)
    otro(); fireEvent.click(b)
    expect(await p.findByText(/No se cerró el turno\. Otro aparato acaba de cambiar este turno/)).toBeTruthy()
    sigueAbierto(); expect(Object.values(pagos()).every(x => x === null)).toBe(true)
  })
  it.each([
    ['una propina, justo antes de guardar los payouts', () => { srv.fila('e2')!.tip_amount_crc = 8000 }, 'tip_entries'],
    ['el pozo, justo antes de cerrar', () => { srv.sesion().pool_efectivo_crc = 99000 }, 'tip_sessions'],
  ])('otro aparato cambia %s: queda abierto y se avisa', async (_n, otro, tabla) => {
    const p = abrir(); const b = await cerrar(p)
    let una = true
    srv.antes = q => { if (una && q.op === 'update' && q.tabla === tabla) { una = false; otro() } }
    fireEvent.click(b)
    expect(await p.findByText(/Otro aparato acaba de cambiar este turno/)).toBeTruthy()
    sigueAbierto()
  })
  it('algo que no se pudo guardar: ni pregunta ni cierra, y dice de quién', async () => {
    const p = abrir(); const b = await cerrar(p)
    escribir(cuadros(p, 'Ana Sala')[1], '9000', false)
    srv.fallar = q => (q.tabla === 'tip_entries' && q.op === 'update' ? { message: 'boom', code: 'XX000', status: 400 } : null)
    fireEvent.click(b)
    expect(await p.findByText(/No se cerró el turno\. Ana Sala: no se guardó/)).toBeTruthy()
    expect(window.confirm).not.toHaveBeenCalled(); sigueAbierto()
  })
  it('un choque que aparece recién al tocar «Cerrar»: tampoco', async () => {
    const p = abrir(); const b = await cerrar(p)
    escribir(cuadros(p, 'Ana Sala')[0], '5', false); srv.fila('e1')!.hours_worked = 7
    fireEvent.click(b)
    expect(await p.findByText(/No se cerró el turno\. Ana Sala: otro aparato también la cargó, elegí cuál queda/)).toBeTruthy()
    expect(window.confirm).not.toHaveBeenCalled(); sigueAbierto()
  })
  it('una propina propia en barra que llega de otro aparato al cerrar: no se cierra con esa plata afuera', async () => {
    srv.tablas.tip_entries = [entrada('e1', 6), entrada('e2', 6, { covered_role: 'barman' })]
    const p = abrir(); const b = await cerrar(p)
    srv.fila('e2')!.tip_amount_crc = 40000
    fireEvent.click(b)
    expect(await p.findByText(/Otro aparato acaba de cambiar este turno/)).toBeTruthy()
    expect(b.disabled).toBe(true)
    expect(p.getByTestId('pendientes-cierre').textContent).toContain('Beto Sala: tiene ₡40.000 de propina propia y Barman no la suma al pozo')
    sigueAbierto()
  })
  it('el otro lo cerró mientras tanto: lo dice y no vuelve a escribir nada', async () => {
    const p = abrir(); const b = await cerrar(p)
    escribir(cuadrosPozo(p)[0], '15000', false)
    srv.sesion().status = 'closed'
    fireEvent.click(b)
    expect(await p.findByText(/se cerró o se descartó en otro aparato/)).toBeTruthy()
    expect(srv.sesion().pool_efectivo_crc).toBe(20000)
    expect(window.confirm).not.toHaveBeenCalled()
  })
})

describe('El cierre no queda colgado ni miente', () => {
  it('un guardado que no vuelve y se toca «Cerrar»: termina, dice qué faltó y después cierra', async () => {
    Object.assign(TIEMPOS, { tope: 200, lento: 5000, esperaMin: 150 })
    const p = abrir(); const b = await cerrar(p)
    let colgar = true
    srv.antes = q => (q.op !== 'select' && colgar ? new Promise(() => {}) : undefined)
    escribir(cuadros(p, 'Ana Sala')[0], '7'); fireEvent.click(b)
    expect(b.textContent).toBe('Cerrando…')
    expect(await p.findByText(/No se cerró el turno\. Ana Sala: no se guardó \(el servidor no contestó\)/)).toBeTruthy()
    expect(b.textContent).toContain('Cerrar turno')
    colgar = false
    await waitFor(() => expect(b.disabled).toBe(false), { timeout: 3000 })
    await cerrarYEsperar(p)
    expect(srv.fila('e1')).toMatchObject({ hours_worked: 7, points: 70 })
  })
  const ultimoPaso = (q: { tabla: string; op: string; cuerpo?: Record<string, unknown> }) => q.op === 'update' && q.cuerpo?.status === 'closed'
  it('se cerró pero se perdió la respuesta: lo da por cerrado, no lo culpa a otro aparato', async () => {
    const p = abrir()
    srv.enCamino = q => { if (ultimoPaso(q)) throw new TypeError('Failed to fetch') }
    await cerrarYEsperar(p)
    expect(await p.findByText('No hay turno abierto')).toBeTruthy()
    expect(p.queryByText(/otro aparato|No se/)).toBeNull()
  })
  it('se cae la red en el último paso: no dice «cerrado» ni «no se cerró» hasta saberlo; al volver, se cierra', async () => {
    TIEMPOS.esperaMin = 150
    const p = abrir()
    let cortada = false
    srv.fallar = q => { if (ultimoPaso(q)) cortada = true; return cortada ? CAIDA : null }
    fireEvent.click(await cerrar(p))
    expect(await p.findByText(/No se pudo confirmar el cierre: no hay conexión con el servidor\. Si el turno sigue acá abajo, volvé a cerrarlo/)).toBeTruthy()
    sigueAbierto()
    srv.fallar = null
    await waitFor(async () => expect((await cerrar(p)).disabled).toBe(false), { timeout: 3000 })
    await cerrarYEsperar(p)
    expect(pagos()).toEqual({ e1: 10000, e2: 10000 })
  })
  it('descartar: borra el turno con sus personas de una sola vez; si la base no deja, no borra a nadie', async () => {
    const p = abrir(); await cerrar(p)
    srv.fallar = q => (q.op === 'delete' ? { message: 'permission denied', code: '42501' } : null)
    fireEvent.click(p.getByRole('button', { name: /Cambiar fecha/ }))
    expect(await p.findByText(/No se descartó el turno: tu usuario no tiene permiso/)).toBeTruthy()
    expect(srv.tablas.tip_entries).toHaveLength(2)
    srv.fallar = null
    fireEvent.click(p.getByRole('button', { name: /Cambiar fecha/ }))
    expect(await p.findByText('Nuevo turno')).toBeTruthy()
    expect([srv.tablas.tip_sessions.length, srv.tablas.tip_entries.length]).toEqual([0, 0])
  })
})
