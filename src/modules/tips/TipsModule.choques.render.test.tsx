// @vitest-environment happy-dom
// E10, ronda 2 · Dos aparatos, red que falla y pedidos que no vuelven: el cajero ve la verdad, no pierde un monto y siempre
// puede seguir. Código real de lectura, guardado y anotado, contra el servidor de mentira. Datos ficticios.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, cleanup, fireEvent, waitFor, within } from '@testing-library/react'

type Util = typeof import('./servidorTurno.testutil')
type Mundo = ReturnType<Util['crearServidor']> & { idb: ReturnType<Util['idbEnMemoria']> }
const { h, mundo } = vi.hoisted(() => {
  const h = { rol: 'cajero', refetch: [] as (() => void)[] }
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
import { anotado, anotarPieza } from './pendientesPropinas'
import { entrada, SESION, type Pedido } from './servidorTurno.testutil'
import { CAIDA, casilla, cerrar, conSenal, cuadros, cuadrosPozo, escribir, quieto, tocar, vuelveLaSenal, type Pantalla } from './pantallaTurno.testutil'
const { srv, idb } = await mundo()

const abrir = (): Pantalla => within(render(<TipsModule />).container as HTMLElement)
const recargar = async () => { await act(async () => { h.refetch[0]() }); await quieto() }
const avisoDe = (p: Pantalla, n = 'Ana Sala') => p.findByTestId(`aviso-fila-${n}`)
const sinAviso = (p: Pantalla, id = 'aviso-fila-Ana Sala') => waitFor(() => expect(p.queryByTestId(id)).toBeNull())
/** El almacenamiento del aparato se llena: leer y borrar andan, escribir no. */
const sinLugar = () => { const l = localStorage; vi.stubGlobal('localStorage', {
  get length() { return l.length }, key: (i: number) => l.key(i), getItem: (k: string) => l.getItem(k), removeItem: (k: string) => l.removeItem(k), clear: () => l.clear(),
  setItem: () => { throw new Error('QuotaExceededError') },
}) }
const DE_FABRICA = { ...TIEMPOS }
const guardar = (q: Pedido) => q.op !== 'select'
/** El otro aparato desmarcó a Ana y la agregó cubriendo barra (8 h, sin propina). */
const otroLaPasaABarra = (mas = {}) => {
  srv.tablas.tip_entries = srv.tablas.tip_entries.filter(e => e.employee_id !== 'e1')
  srv.tablas.tip_entries.push(entrada('e1', 8, { id: 't-nueva', covered_role: 'barman', ...mas }))
}

beforeEach(() => {
  srv.reset(); idb.limpiar(); localStorage.clear(); h.rol = 'cajero'; conSenal(true); Object.assign(TIEMPOS, DE_FABRICA)
  vi.stubGlobal('indexedDB', {})
  window.confirm = vi.fn(() => true)
  vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('Le cambian el rol mientras acá se le carga la propina', () => {
  const llegar = async () => {
    const p = abrir(); const b = await cerrar(p)
    otroLaPasaABarra()
    escribir(cuadros(p, 'Ana Sala')[1], '40000')
    return { p, b, aviso: await avisoDe(p) }
  }
  it('se pregunta por el rol con los dos valores, nada llega a la base y no deja cerrar', async () => {
    const { p, b, aviso } = await llegar()
    expect(aviso.textContent).toContain('Rol: acá Salonero · en el otro aparato Barman.')
    expect(aviso.textContent).toContain('Barman no lleva propina propia: con ese rol, ₡40.000 no entran al pozo.')
    expect(srv.fila('e1')).toMatchObject({ covered_role: 'barman', tip_amount_crc: 0 })
    expect(cuadros(p, 'Ana Sala')[1].value).toBe('40000')
    expect(b.disabled).toBe(true)
  })
  it('«Dejar lo mío»: vuelve a sala con su propina, y las horas que puso el otro quedan', async () => {
    const { p, b, aviso } = await llegar()
    tocar(aviso, /Dejar lo mío: Salonero/)
    await waitFor(() => expect(srv.fila('e1')).toMatchObject({ covered_role: null, tip_amount_crc: 40000, hours_worked: 8 }))
    await sinAviso(p); expect(b.disabled).toBe(false)
  })
  it('«Usar lo del otro»: el monto no se tira callado; dice de quién y cuánto, y sale con un toque', async () => {
    const { p, b, aviso } = await llegar()
    tocar(aviso, /Usar lo del otro: Barman/)
    await waitFor(async () => expect((await avisoDe(p)).textContent).toContain('Ana Sala tiene ₡40.000 de propina propia que no entran al reparto.'))
    expect(b.disabled).toBe(true)
    expect(p.getByTestId('pendientes-cierre').textContent).toContain('Ana Sala: tiene ₡40.000 de propina propia y Barman no la suma al pozo')
    expect(srv.fila('e1')!.tip_amount_crc).toBe(0)
    tocar(await avisoDe(p), /Quitar ₡40\.000/)
    await sinAviso(p); expect(b.disabled).toBe(false)
    expect(srv.fila('e1')).toMatchObject({ covered_role: 'barman', tip_amount_crc: 0 })
  })
  it('también si acá solo se cambiaron las horas', async () => {
    const p = abrir(); await cerrar(p)
    otroLaPasaABarra({ hours_worked: 6 })
    escribir(cuadros(p, 'Ana Sala')[0], '7')
    expect((await avisoDe(p)).textContent).toContain('Rol: acá Salonero · en el otro aparato Barman.')
    expect(srv.fila('e1')!.hours_worked).toBe(6)
  })
  it('si la base YA tiene una propina propia en barra (la dejó una versión vieja), se ve, no cierra, y se puede quitar', async () => {
    otroLaPasaABarra({ tip_amount_crc: 40000 })
    const p = abrir(); const b = await cerrar(p)
    expect(cuadros(p, 'Ana Sala')[1].value).toBe('40000')
    expect((await avisoDe(p)).textContent).toContain('Ana Sala tiene ₡40.000 de propina propia que no entran al reparto.')
    expect(b.disabled).toBe(true)
    tocar(await avisoDe(p), /Quitar/)
    await waitFor(() => expect(srv.fila('e1')!.tip_amount_crc).toBe(0))
    await waitFor(() => expect(b.disabled).toBe(false))
    expect(cuadros(p, 'Ana Sala')).toHaveLength(1)
  })
})

// La misma regla por los tres caminos: guardando con red, con la recarga que llega primero, y sin señal.
type Camino = 'con red' | 'la recarga llega primero' | 'sin señal'
const CAMINOS: Camino[] = ['con red', 'la recarga llega primero', 'sin señal']
async function chocar(camino: Camino, p: Pantalla, cuadro: () => HTMLInputElement, valor: string, otro: () => void) {
  if (camino === 'sin señal') {
    conSenal(false); escribir(cuadro(), valor); await p.findByText('Esperando señal.')
    otro(); await vuelveLaSenal()
  } else if (camino === 'la recarga llega primero') {
    escribir(cuadro(), valor, false); otro(); await recargar()
  } else { otro(); escribir(cuadro(), valor) }
}

describe.each(CAMINOS)('Mismo cuadro en dos aparatos (%s): se pregunta solo por ese y ningún otro cambia', camino => {
  const pozoDelOtro = () => Object.assign(srv.sesion(), { pool_efectivo_crc: 18000, pool_barra_crc: 30000, pool_barra_electronico_crc: 12000 })
  const llegarPozo = async () => {
    srv.tablas.tip_entries.push(entrada('e3', 8))
    const p = abrir(); const b = await cerrar(p)
    await chocar(camino, p, () => cuadrosPozo(p)[0], '15000', pozoDelOtro)
    const aviso = await p.findByText('Otro aparato también cargó el pozo.')
    return { p, b, aviso: aviso.closest('[data-testid="aviso-pozo"]') as HTMLElement }
  }
  it('pozo: muestra los dos valores con ₡, y lo que cargó el otro en barra ya se ve', async () => {
    const { p, b, aviso } = await llegarPozo()
    expect(aviso.textContent).toContain('💵 Efectivo ₡: acá ₡15.000 · en el otro aparato ₡18.000.')
    expect(aviso.textContent).not.toContain('Barra')
    expect(cuadrosPozo(p).map(i => i.value)).toEqual(['15000', '', '30000', '12000'])
    expect(b.disabled).toBe(true)
    expect(srv.sesion().pool_efectivo_crc).toBe(18000)
  })
  it('pozo, «Dejar lo mío»: la barra que cargó el otro sigue', async () => {
    const { p, b, aviso } = await llegarPozo()
    tocar(aviso, /Dejar lo mío: ₡15\.000/)
    await waitFor(() => expect(srv.sesion()).toMatchObject({ pool_efectivo_crc: 15000, pool_barra_crc: 30000, pool_barra_electronico_crc: 12000 }))
    await sinAviso(p, 'aviso-pozo'); await waitFor(() => expect(b.disabled).toBe(false))
  })
  it('pozo, «Usar lo del otro»: toma ese cuadro y no escribe', async () => {
    const { p, aviso } = await llegarPozo()
    const antes = srv.escrituras().length
    tocar(aviso, /Usar lo del otro: ₡18\.000/)
    await sinAviso(p, 'aviso-pozo'); await quieto()
    expect(cuadrosPozo(p).map(i => i.value)).toEqual(['18000', '', '30000', '12000'])
    expect(srv.escrituras().length).toBe(antes)
  })

  const llegarFila = async () => {
    const p = abrir(); const b = await cerrar(p)
    await chocar(camino, p, () => cuadros(p, 'Ana Sala')[0], '5', () => Object.assign(srv.fila('e1')!, { hours_worked: 7, tip_amount_crc: 45000 }))
    await p.findByText('Otro aparato también cargó a Ana Sala.')
    return { p, b, aviso: await avisoDe(p) }
  }
  it('persona: lo resuelve el cajero ahí mismo, sin «rechazadas» ni cola', async () => {
    const { b, aviso } = await llegarFila()
    expect(aviso.textContent).toContain('Horas: acá 5 h · en el otro aparato 7 h.')
    expect(aviso.textContent).not.toMatch(/Electrónico|rechaz/)
    expect(b.disabled).toBe(true)
    expect([idb.rech.size, idb.outbox.size]).toEqual([0, 0])
  })
  it('persona, «Dejar lo mío»: quedan mis horas y los ₡45.000 del otro', async () => {
    const { p, b, aviso } = await llegarFila()
    tocar(aviso, /Dejar lo mío: 5 h/)
    await waitFor(() => expect(srv.fila('e1')).toMatchObject({ hours_worked: 5, tip_amount_crc: 45000 }))
    await sinAviso(p); await waitFor(() => expect(b.disabled).toBe(false))
    expect(cuadros(p, 'Ana Sala').map(i => i.value)).toEqual(['5', '45000', '0'])
    await waitFor(() => expect(anotado()).toEqual([]))
  })
  it('persona, corregir a mano con lo mismo que el otro: se va la pregunta y se puede cerrar', async () => {
    const { p, b } = await llegarFila()
    escribir(cuadros(p, 'Ana Sala')[0], '7')
    await sinAviso(p); await waitFor(() => expect(b.disabled).toBe(false))
  })
  it('persona, corregir a mano con otro valor: se pregunta con el valor nuevo y queda ese', async () => {
    const { p } = await llegarFila()
    escribir(cuadros(p, 'Ana Sala')[0], '6.5')
    await waitFor(async () => expect((await avisoDe(p)).textContent).toContain('acá 6.5 h · en el otro aparato 7 h'))
    tocar(await avisoDe(p), /Dejar lo mío: 6\.5 h/)
    await waitFor(() => expect(srv.fila('e1')!.hours_worked).toBe(6.5))
  })
  it('la propina que yo escribí no se pierde por elegir las horas del otro', async () => {
    const p = abrir(); await cerrar(p)
    escribir(cuadros(p, 'Ana Sala')[1], '33000', false)
    await chocar(camino, p, () => cuadros(p, 'Ana Sala')[0], '5', () => { srv.fila('e1')!.hours_worked = 7 })
    await p.findByText('Otro aparato también cargó a Ana Sala.')
    tocar(await avisoDe(p), /Usar lo del otro: 7 h/)
    await waitFor(() => expect(srv.fila('e1')).toMatchObject({ hours_worked: 7, tip_amount_crc: 33000 }))
    await sinAviso(p)
  })
  it('cuadros distintos: quedan los dos sin preguntar', async () => {
    const p = abrir(); await cerrar(p)
    await chocar(camino, p, () => cuadros(p, 'Ana Sala')[0], '5', () => { srv.fila('e1')!.tip_amount_crc = 45000 })
    if (camino === 'la recarga llega primero') fireEvent.blur(cuadros(p, 'Ana Sala')[0])
    await waitFor(() => expect(srv.fila('e1')).toMatchObject({ hours_worked: 5, tip_amount_crc: 45000 }))
    await waitFor(() => expect(cuadros(p, 'Ana Sala')[1].value).toBe('45000'))
    expect(p.queryByText(/Otro aparato también/)).toBeNull()
  })
})

describe('Uno la desmarca y el otro la carga', () => {
  it('desmarcada acá, cargada allá: no se borra, se pregunta; «Usar lo del otro» la deja como la cargó', async () => {
    const p = abrir(); await cerrar(p)
    Object.assign(srv.fila('e1')!, { hours_worked: 7, tip_amount_crc: 4000 })
    fireEvent.click(casilla(p, /Ana Sala/))
    const aviso = await avisoDe(p)
    expect(aviso.textContent).toContain('En el turno: acá sin marcar · en el otro aparato 7 h · ₡4.000.')
    expect(srv.fila('e1')).toBeTruthy()
    tocar(aviso, /Usar lo del otro/)
    await sinAviso(p)
    expect(cuadros(p, 'Ana Sala').map(i => i.value)).toEqual(['7', '4000', '0'])
  })
  it('cargada acá, desmarcada allá: «Dejar lo mío» la vuelve a poner con lo escrito', async () => {
    const p = abrir(); await cerrar(p)
    srv.tablas.tip_entries = srv.tablas.tip_entries.filter(e => e.employee_id !== 'e1')
    escribir(cuadros(p, 'Ana Sala')[1], '9000')
    tocar(await avisoDe(p), /Dejar lo mío: 6 h · ₡9\.000/)
    await waitFor(() => expect(srv.fila('e1')).toMatchObject({ hours_worked: 6, tip_amount_crc: 9000 }))
  })
  it('los dos la marcan a la vez con horas distintas: no se toma por guardada, se pregunta', async () => {
    srv.tablas.tip_entries = [entrada('e2', 6)]
    const p = abrir(); await cerrar(p)
    fireEvent.click(casilla(p, /Ana Sala/)); srv.tablas.tip_entries.push(entrada('e1', 4))
    escribir(cuadros(p, 'Ana Sala')[0], '8')
    expect((await avisoDe(p)).textContent).toContain('Horas: acá 8 h · en el otro aparato 4 h.')
    expect(srv.fila('e1')!.hours_worked).toBe(4)
  })
})

describe('Un pedido que falla o no vuelve', () => {
  it('un corte de un solo pedido, con red: se guarda solo, sin decir «señal»', async () => {
    TIEMPOS.esperaMin = 150
    const p = abrir(); const b = await cerrar(p)
    let una = true
    srv.fallar = q => (guardar(q) && una ? (una = false, CAIDA) : null)
    escribir(cuadros(p, 'Ana Sala')[0], '7')
    const aviso = await avisoDe(p)
    expect(aviso.textContent).toContain('No se guardó a Ana Sala: no hay conexión con el servidor. Queda anotado en este aparato y se reintenta solo.')
    expect(aviso.textContent).not.toContain('señal')
    expect(b.disabled).toBe(true)
    await waitFor(() => expect(srv.fila('e1')!.hours_worked).toBe(7), { timeout: 2000 })
    await sinAviso(p); expect(b.disabled).toBe(false)
  })
  it('el pozo, igual', async () => {
    TIEMPOS.esperaMin = 150
    const p = abrir(); const b = await cerrar(p)
    let una = true
    srv.fallar = q => (guardar(q) && una ? (una = false, CAIDA) : null)
    escribir(cuadrosPozo(p)[0], '15000')
    expect((await p.findByTestId('aviso-pozo')).textContent).toContain('se reintenta solo')
    await waitFor(() => expect(srv.sesion().pool_efectivo_crc).toBe(15000), { timeout: 2000 })
    await sinAviso(p, 'aviso-pozo'); expect(b.disabled).toBe(false)
  })
  it('se guardó pero se perdió la respuesta: el reintento no pregunta nada ni lo carga dos veces', async () => {
    TIEMPOS.esperaMin = 150
    srv.tablas.tip_entries = [entrada('e1', 6)]
    const p = abrir(); await cerrar(p)
    const perder = new Set(['insert', 'update'])
    srv.enCamino = q => { if (perder.delete(q.op)) throw new TypeError('Failed to fetch') }
    escribir(cuadros(p, 'Ana Sala')[0], '7')
    fireEvent.click(casilla(p, /Barra Uno/))
    await waitFor(() => expect(p.queryAllByText(/No se guardó a/).length).toBe(2))
    await waitFor(() => expect(p.queryAllByText(/No se guardó a|también cargó/).length).toBe(0), { timeout: 2000 })
    expect(srv.tablas.tip_entries.map(e => [e.employee_id, e.hours_worked])).toEqual([['e1', 7], ['e3', 8]])
  })
  it('un guardado que se cuelga: avisa que tarda, vence, y lo escrito después también entra', async () => {
    Object.assign(TIEMPOS, { tope: 400, lento: 100, esperaMin: 200 })
    const p = abrir(); const b = await cerrar(p)
    let colgar = true
    srv.antes = q => (guardar(q) && colgar ? (colgar = false, new Promise(() => {})) : undefined)
    escribir(cuadros(p, 'Ana Sala')[0], '4'); escribir(cuadros(p, 'Ana Sala')[1], '9000')
    await waitFor(() => expect(p.getByTestId('pendientes-cierre').textContent).toContain('Ana Sala: no se guardó (el servidor está tardando)'))
    expect(b.disabled).toBe(true)
    await waitFor(() => expect(srv.fila('e1')).toMatchObject({ hours_worked: 4, tip_amount_crc: 9000 }), { timeout: 3000 })
    await sinAviso(p); expect(b.disabled).toBe(false)
  })
  it('un pedido cortado por el tope no llega tarde a la base', async () => {
    Object.assign(TIEMPOS, { tope: 150, esperaMin: 60_000 })
    const p = abrir(); await cerrar(p)
    let soltar = () => {}
    srv.antes = q => (guardar(q) ? new Promise<void>(r => { soltar = r }) : undefined)
    escribir(cuadros(p, 'Ana Sala')[0], '4')
    await waitFor(async () => expect((await avisoDe(p)).textContent).toContain('el servidor no contestó'))
    srv.antes = null; soltar(); await quieto()
    expect(srv.fila('e1')!.hours_worked).toBe(6)
  })
  it('una lectura que no vuelve: lo dice y sale sola', async () => {
    Object.assign(TIEMPOS, { tope: 200, esperaMin: 200 })
    let colgar = true
    srv.antes = q => (q.tabla === 'employees' && colgar ? (colgar = false, new Promise(() => {})) : undefined)
    const p = abrir()
    expect(await p.findByText('No se pudo leer.')).toBeTruthy()
    expect(await cerrar(p)).toBeTruthy()
    await waitFor(() => expect(p.queryByText('No se pudo leer.')).toBeNull())
  })
  it('la base local del navegador rota (error o no contesta): el turno se ve, se guarda y se cierra', async () => {
    for (const rota of ['error', 'cuelga'] as const) {
      srv.reset(); idb.estado.rota = rota
      const p = abrir(); const b = await cerrar(p)
      escribir(cuadros(p, 'Ana Sala')[0], '7')
      await waitFor(() => expect(srv.fila('e1')!.hours_worked).toBe(7))
      fireEvent.click(b)
      await waitFor(() => expect(srv.sesion().status).toBe('closed'))
      cleanup()
    }
  })
  it('sin poder anotar en el aparato (almacenamiento lleno o bloqueado): se sigue igual', async () => {
    TIEMPOS.esperaMin = 150
    sinLugar()
    const p = abrir(); await cerrar(p)
    let una = true
    srv.fallar = q => (guardar(q) && una ? (una = false, CAIDA) : null)
    escribir(cuadros(p, 'Ana Sala')[0], '7')
    expect((await avisoDe(p)).textContent).toContain('No se pudo anotar en este aparato (no tiene espacio). No cierres la app hasta que esto se guarde.')
    expect((await avisoDe(p)).textContent).not.toContain('Queda anotado')
    await waitFor(() => expect(srv.fila('e1')!.hours_worked).toBe(7), { timeout: 2000 })
  })
  it('un movimiento de Caja trabado en la cola del aparato no frena las propinas', async () => {
    idb.outbox.set(1, { seq: 1, client_op_id: 'c1', table: 'cash_movements', op: 'insert', payload: { id: 'c1' }, created_at: '2026-11-16T20:00:00Z' })
    const p = abrir(); const b = await cerrar(p)
    escribir(cuadros(p, 'Ana Sala')[0], '7')
    await waitFor(() => expect(srv.fila('e1')!.hours_worked).toBe(7))
    await waitFor(() => expect(b.disabled).toBe(false))
    expect(idb.outbox.size).toBe(1)
  })
  it('la base lo rechaza de verdad: no insiste sola, dice por qué y a quién avisar', async () => {
    TIEMPOS.esperaMin = 100
    const p = abrir(); await cerrar(p)
    srv.puedeEscribir = false
    escribir(cuadros(p, 'Ana Sala')[0], '7')
    expect((await avisoDe(p)).textContent).toContain('tu usuario no tiene permiso para guardar esto. Avisá al owner.')
    const n = srv.escrituras().length
    await quieto(400); await recargar()
    expect(srv.escrituras().length).toBe(n)
    srv.puedeEscribir = true
    tocar(await avisoDe(p), /Reintentar/)
    await waitFor(() => expect(srv.fila('e1')!.hours_worked).toBe(7))
  })
  it('dos cambios seguidos de la misma persona van de a uno y en orden', async () => {
    const p = abrir(); await cerrar(p)
    let soltar = () => {}, primera = true
    srv.antes = q => (guardar(q) && primera ? (primera = false, new Promise<void>(r => { soltar = r })) : undefined)
    escribir(cuadros(p, 'Ana Sala')[0], '7'); await quieto()
    escribir(cuadros(p, 'Ana Sala')[0], '8'); escribir(cuadros(p, 'Ana Sala')[1], '500', false); await quieto()
    expect(srv.escrituras()).toHaveLength(1)
    await act(async () => { soltar() })
    await waitFor(() => expect(srv.fila('e1')!.hours_worked).toBe(8))
    expect(cuadros(p, 'Ana Sala').map(i => i.value)).toEqual(['8', '500', '0'])   // lo que se escribía mientras tanto sigue
    expect(p.queryByText(/también cargó/)).toBeNull()
  })
})

describe('Lo anotado en el aparato', () => {
  it('sin señal, se cierra la app: al volver se ve lo cargado (no lo viejo) y se guarda solo', async () => {
    const a = abrir(); await cerrar(a)
    conSenal(false)
    escribir(cuadros(a, 'Ana Sala')[1], '8000'); await a.findByText('Esperando señal.')
    fireEvent.click(casilla(a, /Beto Sala/)); await quieto()
    cleanup(); conSenal(true)
    let soltar = () => {}
    srv.antes = q => (guardar(q) ? new Promise<void>(r => { const s = soltar; soltar = () => { s(); r() } }) : undefined)
    const p = abrir(); await cerrar(p)
    expect(cuadros(p, 'Ana Sala')[1].value).toBe('8000')
    expect(casilla(p, /Beto Sala/).checked).toBe(false)
    expect(srv.fila('e1')!.tip_amount_crc).toBe(0)
    srv.antes = null; await act(async () => { soltar() })
    await waitFor(() => expect(srv.fila('e1')!.tip_amount_crc).toBe(8000))
    await waitFor(() => expect(srv.fila('e2')).toBeUndefined())
    await waitFor(() => expect(anotado()).toEqual([]))
  })
  it('un choque sin contestar sigue preguntando después de cerrar y abrir la app', async () => {
    const a = abrir(); await cerrar(a)
    srv.fila('e1')!.hours_worked = 7
    escribir(cuadros(a, 'Ana Sala')[0], '5'); await a.findByText('Otro aparato también cargó a Ana Sala.')
    cleanup()
    const p = abrir()
    expect((await avisoDe(p)).textContent).toContain('Horas: acá 5 h · en el otro aparato 7 h.')
    await quieto(); expect(srv.fila('e1')!.hours_worked).toBe(7)
  })
  it('cerraron el turno en otro aparato: dice qué no entró, de quién y cuánto, y no se va hasta «Ya lo anoté»', async () => {
    const a = abrir(); await cerrar(a)
    srv.sesion().status = 'closed'
    escribir(cuadros(a, 'Ana Sala')[1], '40000')
    await waitFor(() => expect(a.getByTestId('aviso-perdidas').textContent).toContain('Ana Sala: 6 h · ₡40.000'))
    expect(a.getByText(/El turno 2026-11-16 · Noche se cerró o se descartó en otro aparato/)).toBeTruthy()
    expect(srv.fila('e1')!.tip_amount_crc).toBe(0)
    cleanup()
    const p = abrir()
    expect((await p.findByTestId('aviso-perdidas')).textContent).toContain('Ana Sala: 6 h · ₡40.000')
    tocar(p.getByTestId('aviso-perdidas'), /Ya lo anoté/)
    expect(p.queryByTestId('aviso-perdidas')).toBeNull()
    expect(anotado()).toEqual([])
  })
  it('lo que se estaba escribiendo en el pozo cuando el otro cerró, también', async () => {
    const p = abrir(); await cerrar(p)
    escribir(cuadrosPozo(p)[0], '15000', false)
    srv.sesion().status = 'closed'
    await recargar()
    expect((await p.findByTestId('aviso-perdidas')).textContent).toContain('el pozo: 💵 Efectivo ₡ ₡15.000')
  })
})

describe('Dos pestañas del mismo aparato y el aparato lleno', () => {
  const sinRed = () => { TIEMPOS.esperaMin = 60_000; srv.fallar = q => (guardar(q) ? CAIDA : null) }
  const caidaDe = (p: Pantalla, n: string) => waitFor(async () => expect((await avisoDe(p, n)).textContent).toContain('Queda anotado'))
  it('una relee y guarda lo suyo: lo anotado por la otra sigue, y al recargarla entra (R2)', async () => {
    const a = abrir(), b = abrir(); await cerrar(a); await cerrar(b); sinRed()
    escribir(cuadros(a, 'Ana Sala')[1], '77000'); await caidaDe(a, 'Ana Sala')
    escribir(cuadros(b, 'Ana Sala')[0], '5'); await caidaDe(b, 'Ana Sala')
    await act(async () => { h.refetch[1]() }); await quieto()
    srv.fallar = null
    escribir(cuadros(b, 'Ana Sala')[0], '5'); await waitFor(() => expect(srv.fila('e1')!.hours_worked).toBe(5))
    expect(anotado().map(x => x.t.filas.e1?.local?.crc)).toEqual([77000])
    cleanup()
    const p = abrir(); await cerrar(p)
    await waitFor(() => expect(srv.fila('e1')).toMatchObject({ hours_worked: 5, tip_amount_crc: 77000 }))
    await waitFor(() => expect(anotado()).toEqual([]))
  })
  it('un choque sin contestar en una no se borra porque la otra relea', async () => {
    const a = abrir(), b = abrir(); await cerrar(a); await cerrar(b)
    srv.fila('e1')!.hours_worked = 7
    escribir(cuadros(a, 'Ana Sala')[0], '5'); await a.findByText('Otro aparato también cargó a Ana Sala.')
    await act(async () => { h.refetch[1]() }); await quieto()
    expect(b.queryByText(/también cargó/)).toBeNull()
    cleanup(); const p = abrir()
    expect((await avisoDe(p)).textContent).toContain('Horas: acá 5 h · en el otro aparato 7 h.')
  })
  it('las dos dejaron el MISMO cuadro con valores distintos: entra uno y por el otro se pregunta', async () => {
    const a = abrir(), b = abrir(); await cerrar(a); await cerrar(b); sinRed()
    escribir(cuadros(a, 'Ana Sala')[1], '1000'); await caidaDe(a, 'Ana Sala')
    escribir(cuadros(b, 'Ana Sala')[1], '2000'); await caidaDe(b, 'Ana Sala')
    cleanup(); srv.fallar = null
    const p = abrir()
    const txt = (await avisoDe(p)).textContent!
    expect(txt).toContain('₡1.000'); expect(txt).toContain('₡2.000')
    expect([1000, 2000]).toContain(srv.fila('e1')!.tip_amount_crc)
  })
  it('se llena después de anotar: la anotación vieja no queda, y al reabrir no se manda (R4)', async () => {
    const a = abrir(); await cerrar(a); sinRed()
    escribir(cuadros(a, 'Ana Sala')[1], '40000'); await caidaDe(a, 'Ana Sala')
    sinLugar()
    escribir(cuadros(a, 'Ana Sala')[1], '4000')
    await waitFor(async () => expect((await avisoDe(a)).textContent).toContain('No se pudo anotar en este aparato'))
    expect(anotado()).toEqual([])
    cleanup(); srv.fallar = null
    const p = abrir(); await cerrar(p); await quieto(200)
    expect(srv.fila('e1')!.tip_amount_crc).toBe(0); expect(cuadros(p, 'Ana Sala')[1].value).toBe('0')
  })
  it('sin lugar y el otro cierra el turno: igual dice qué no entró, de quién y cuánto', async () => {
    const p = abrir(); await cerrar(p); sinLugar()
    srv.sesion().status = 'closed'
    escribir(cuadros(p, 'Ana Sala')[1], '40000')
    await waitFor(() => expect(p.getByTestId('aviso-perdidas').textContent).toContain('Ana Sala: 6 h · ₡40.000'))
    tocar(p.getByTestId('aviso-perdidas'), /Ya lo anoté/)
    expect(p.queryByTestId('aviso-perdidas')).toBeNull()
  })
  const deOtroTurno = (local: string) => anotarPieza('x', 's-otro', { turno: '2026-11-15 · Noche', local }, 'e1',
    { nombre: 'Ana Sala', local: { hours: 6, crc: 5000, usd: 0, covered: null }, base: null, choques: [] })
  it('lo anotado de un local que este usuario no ve: no se dice «se cerró» ni se ofrece borrarlo (R1)', async () => {
    srv.sesion().location_id = 'local-a'; deOtroTurno('local-b')
    const p = abrir(); await cerrar(p); await quieto()
    expect(p.queryByTestId('aviso-perdidas')).toBeNull(); expect(anotado()).toHaveLength(1)
    cleanup(); localStorage.clear(); deOtroTurno('local-a')
    expect(await abrir().findByTestId('aviso-perdidas')).toBeTruthy()
  })
  it('el contador entra a Propinas: lo anotado ni se manda, ni se borra, ni se le muestra (R1)', async () => {
    const a = abrir(); await cerrar(a); sinRed()
    escribir(cuadros(a, 'Ana Sala')[1], '40000'); await caidaDe(a, 'Ana Sala')
    cleanup(); srv.fallar = null; h.rol = 'contador'; const n = srv.escrituras().length
    const p = abrir(); await p.findByText('Ana Sala'); await quieto(200)
    expect(srv.escrituras().length).toBe(n); expect(anotado()).toHaveLength(1)
    expect(cuadros(p, 'Ana Sala')[1].value).toBe('0')                // ve lo que hay en la base, no lo que el cajero no pudo mandar
    cleanup(); h.rol = 'cajero'; abrir()
    await waitFor(() => expect(srv.fila('e1')!.tip_amount_crc).toBe(40000))
  })
})

describe('Lo que no hace falta no frena, y lo que se dice es cierto', () => {
  it.each([['la lista de turnos', 'tip_sessions'], ['el tipo de cambio', 'exchange_rates']])('falla %s: el turno abierto se ve y se cierra', async (_n, tabla) => {
    srv.fallar = q => (q.tabla === tabla && q.op === 'select' && !q.filtros.length ? CAIDA : null)
    const p = abrir(); const b = await cerrar(p); await quieto()
    expect(p.queryByText('No se pudo leer.')).toBeNull()
    fireEvent.click(b)
    await waitFor(() => expect(srv.sesion().status).toBe('closed'))
  })
  it('sin el tipo de cambio de hoy, un turno nuevo lo pide: no propone uno inventado', async () => {
    srv.tablas.tip_sessions = []
    srv.fallar = q => (q.tabla === 'exchange_rates' ? CAIDA : null)
    const p = abrir()
    fireEvent.click(await p.findByRole('button', { name: /Cargar turno/ }))
    expect(p.getByText(/No se pudo leer el tipo de cambio de hoy/)).toBeTruthy()
    fireEvent.click(p.getByRole('button', { name: /Abrir turno/ }))
    expect(await p.findByText('El tipo de cambio tiene que ser un número mayor que 0.')).toBeTruthy()
    expect(srv.escrituras()).toEqual([])
  })
  it('dos turnos abiertos: sigue en el que se estaba cargando y dice que hay otro', async () => {
    const p = abrir(); await cerrar(p)
    srv.tablas.tip_sessions.push({ ...SESION, id: 's9', session_date: '2026-11-17', created_at: '2026-11-17T20:00:00Z' })
    await recargar()
    expect(p.getByTestId('aviso-otro-turno').textContent).toContain('También está abierto el turno 2026-11-17 · Noche.')
    expect(p.queryByText(/se cerró o se descartó/)).toBeNull()
    expect(cuadros(p, 'Ana Sala')[0].value).toBe('6')
  })
  it('una recarga mientras se escribe en el pozo no saca el cursor ni lo escrito', async () => {
    const p = abrir(); await cerrar(p)
    const i = cuadrosPozo(p)[0]; i.focus(); escribir(i, '15', false)
    srv.fila('e2')!.hours_worked = 4
    await recargar()
    expect(cuadros(p, 'Beto Sala')[0].value).toBe('4')
    expect(i.isConnected).toBe(true); expect(document.activeElement).toBe(i); expect(i.value).toBe('15')
  })
  it('sin sesión la base devuelve todo vacío: no se dice «no hay turno»', async () => {
    srv.tablas = { tip_sessions: [], tip_entries: [], employees: [], role_tip_points: [], exchange_rates: [] }
    const p = abrir()
    expect(await p.findByText('No se pudo leer.')).toBeTruthy()
    expect(p.queryByText('No hay turno abierto')).toBeNull()
  })
})
