// @vitest-environment happy-dom
// E10 · El módulo Propinas dice la verdad y no escribe solo. Con un servidor de mentira (servidorTurno.testutil.ts) y el
// código real de lectura, guardado, caché y cola. Datos ficticios.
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
import { flushNow } from '../../shared/offline/outbox'
import { entrada, SESION, type Pedido } from './servidorTurno.testutil'
const { srv, idb } = await mundo()

type Pantalla = ReturnType<typeof within>
const abrir = (): Pantalla => within(render(<TipsModule />).container as HTMLElement)
const cuadros = (p: Pantalla, nombre: string) =>
  [...(p.getByText(nombre).closest('.tips-emp-row') as HTMLElement).querySelectorAll('input[type="number"]')] as HTMLInputElement[]
const escribir = (el: HTMLElement, value: string, salir = true) => { fireEvent.change(el, { target: { value } }); if (salir) fireEvent.blur(el) }
const cerrar = (p: Pantalla) => p.findByRole('button', { name: /Cerrar turno y guardar payouts/ }) as Promise<HTMLButtonElement>
const efectivo = (p: Pantalla) => p.getAllByPlaceholderText('0')[0] as HTMLInputElement
const casilla = (p: Pantalla, n: RegExp) => p.getByRole('checkbox', { name: n }) as HTMLInputElement
const quieto = (ms = 60) => act(async () => { await new Promise(r => setTimeout(r, ms)) })
const conSenal = (si: boolean) => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => si })
const caida = { message: 'TypeError: Failed to fetch', status: 0 }

beforeEach(() => {
  srv.reset(); idb.limpiar(); h.rol = 'cajero'; conSenal(true)
  vi.stubGlobal('indexedDB', {})
  window.confirm = vi.fn(() => true)
  vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const LECTURAS: [string, (p: Pedido) => boolean][] = [
  ['el turno abierto', p => p.tabla === 'tip_sessions' && p.filtros.some(([k]) => k === 'status')],
  ['la lista de turnos', p => p.tabla === 'tip_sessions' && !p.filtros.length],
  ['las personas del turno', p => p.tabla === 'tip_entries'],
  ['los empleados activos', p => p.tabla === 'employees' && p.filtros.length > 0],
  ['todos los empleados', p => p.tabla === 'employees' && !p.filtros.length],
  ['los puntos por rol', p => p.tabla === 'role_tip_points'],
  ['el tipo de cambio', p => p.tabla === 'exchange_rates'],
]

describe('1 · Si no se pudo leer, lo dice', () => {
  it.each(LECTURAS)('falla %s → «No se pudo leer · Reintentar», sin «no hay turno», ni otro turno, ni ceros', async (_n, es) => {
    srv.fallar = p => (p.op === 'select' && es(p) ? caida : null)
    const p = abrir()
    expect(await p.findByText('No se pudo leer.')).toBeTruthy()
    expect(p.queryByText('No hay turno abierto')).toBeNull()
    expect(p.queryByRole('button', { name: /Cargar turno|Cerrar turno/ })).toBeNull()
    expect(p.queryByText(/₡/)).toBeNull()
    srv.fallar = null
    fireEvent.click(p.getByRole('button', { name: 'Reintentar' }))
    expect(await cerrar(p)).toBeTruthy()
    expect(p.queryByText('No se pudo leer.')).toBeNull()
  })

  it('la copia del aparato dice «sin turno» y la red falla: no se afirma que no hay turno', async () => {
    srv.tablas.tip_sessions = []
    const antes = abrir()
    expect(await antes.findByText('No hay turno abierto')).toBeTruthy()
    cleanup()
    srv.tablas.tip_sessions = [{ ...SESION }]
    srv.fallar = p => (p.tabla === 'tip_sessions' ? caida : null)     // el resto contesta: antes esto mostraba la copia
    const p = abrir()
    expect(await p.findByText('No se pudo leer.')).toBeTruthy()
    expect(p.queryByText('No hay turno abierto')).toBeNull()
    expect(p.queryByRole('button', { name: /Cargar turno/ })).toBeNull()
  })

  it('con el turno a la vista, una recarga que falla deja lo que se veía, avisa y no deja cerrar', async () => {
    const p = abrir()
    const b = await cerrar(p)
    srv.fallar = q => (q.op === 'select' ? caida : null)
    await act(async () => { h.refetch[0]() })
    expect(await p.findByText('No se pudo leer.')).toBeTruthy()
    expect(cuadros(p, 'Ana Sala')[0].value).toBe('6')
    expect(efectivo(p).value).toBe('20000')
    expect(b.disabled).toBe(true)
  })

  it('Historial, Quincenal, Estadísticas y Cocina: si falla el detalle, tampoco muestran vacío ni totales cortos', async () => {
    h.rol = 'manager'
    srv.tablas.tip_sessions = [{ ...SESION, status: 'closed', pool_total_crc: 20000 }]
    const p = abrir()
    await p.findByText('No hay turno abierto')
    srv.fallar = q => (q.tabla === 'tip_entries' || (q.tabla === 'tip_sessions' && q.op === 'select') ? caida : null)
    fireEvent.click(p.getByText('Historial'))
    fireEvent.click(await p.findByText('2026-11-16 · Mediodía').catch(() => p.findByText(/2026-11-16/)))
    expect(await p.findByText('No se pudo leer el detalle de este turno.')).toBeTruthy()
    fireEvent.click(p.getByText('Quincenal'))
    expect(await p.findByText('No se pudieron leer los turnos del mes.')).toBeTruthy()
    fireEvent.click(p.getByText('Estadísticas'))
    expect(await p.findByText('No se pudieron leer los turnos del mes.')).toBeTruthy()
    fireEvent.click(p.getByText('Cocina'))
    expect(await p.findByText('No se pudo leer el pool de cocina.')).toBeTruthy()
    expect(p.queryByText(/Sin entradas de cocina/)).toBeNull()
  })
})

describe('2 · Abrir no escribe; se guarda solo lo que cambió', () => {
  it.each(['owner', 'manager', 'cajero', 'contador'].flatMap(r => [[r, true], [r, false]] as [string, boolean][]))(
    '%s, con turno abierto = %s → 0 escrituras', async (rol, conTurno) => {
      h.rol = rol
      if (!conTurno) srv.tablas.tip_sessions = []
      const p = abrir()
      await p.findByText(conTurno ? 'Ana Sala' : 'No hay turno abierto')
      await quieto(1000)                                                // el autoguardado viejo salía a los 800 ms
      await act(async () => { h.refetch[0]() })
      await quieto(1000)
      expect(srv.escrituras()).toEqual([])
      expect(idb.outbox.size).toBe(0)
    })

  it('salir de un cuadro sin cambiar nada no escribe', async () => {
    const p = abrir()
    await cerrar(p)
    fireEvent.blur(cuadros(p, 'Ana Sala')[0]); fireEvent.blur(efectivo(p))
    await quieto()
    expect(srv.escrituras()).toEqual([])
  })

  it('cambiar las horas manda solo las horas; cambiar un cuadro del pozo manda solo ese', async () => {
    const p = abrir()
    await cerrar(p)
    escribir(cuadros(p, 'Ana Sala')[0], '7')
    await waitFor(() => expect(srv.fila('e1')!.hours_worked).toBe(7))
    escribir(efectivo(p), '15000')
    await waitFor(() => expect(srv.sesion().pool_efectivo_crc).toBe(15000))
    expect(srv.escrituras().map(e => e.cuerpo)).toEqual([{ hours_worked: 7 }, { pool_efectivo_crc: 15000 }])
  })

  it('el contador no puede escribir en ningún cuadro', async () => {
    h.rol = 'contador'
    const p = abrir()
    await p.findByText('Ana Sala')
    expect(p.getAllByRole('spinbutton').every((i: HTMLElement) => (i as HTMLInputElement).disabled)).toBe(true)
  })
})

describe('3 · Nunca 0 horas por omisión, y un rechazo se ve', () => {
  it('marcar a alguien de sala en PM: no manda nada, pide las horas, no deja cerrar; con horas, se guarda', async () => {
    srv.tablas.tip_entries = [entrada('e1', 6)]
    const p = abrir()
    const b = await cerrar(p)
    fireEvent.click(casilla(p, /Beto Sala/))
    expect(await p.findByText('Falta cargar las horas.')).toBeTruthy()
    await quieto()
    expect(srv.escrituras()).toEqual([])
    expect(cuadros(p, 'Beto Sala')[0].value).toBe('')
    expect(b.disabled).toBe(true)
    expect(p.getByTestId('pendientes-cierre').textContent).toContain('Beto Sala: faltan las horas')
    // Una recarga no la desmarca en silencio.
    await act(async () => { h.refetch[0]() }); await quieto()
    expect(casilla(p, /Beto Sala/).checked).toBe(true)
    escribir(cuadros(p, 'Beto Sala')[0], '8')
    await waitFor(() => expect(srv.fila('e2')?.hours_worked).toBe(8))
    await waitFor(() => expect(b.disabled).toBe(false))
  })

  it('borrar las horas de alguien ya guardado: no manda 0, y no se cierra con las viejas', async () => {
    const p = abrir()
    const b = await cerrar(p)
    escribir(cuadros(p, 'Ana Sala')[0], '')
    await quieto()
    expect(srv.escrituras()).toEqual([])
    expect(b.disabled).toBe(true)
  })

  it.each([
    ['la base rechaza con error', () => { srv.fallar = p => (p.op === 'update' ? { message: 'new row violates check constraint "x"', code: '23514' } : null) }, 'un dato no cumple una regla de la base.'],
    ['la base filtra la fila sin dar error (RLS)', () => { srv.puedeEscribir = false }, 'tu usuario no tiene permiso para guardar esto.'],
  ])('%s → se dice en español al lado de la persona', async (_n, romper, motivo) => {
    const p = abrir()
    await cerrar(p)
    romper()
    escribir(cuadros(p, 'Ana Sala')[0], '7')
    const aviso = await p.findByTestId('aviso-fila-Ana Sala')
    expect(aviso.textContent).toContain('No se guardó a Ana Sala:')
    expect(aviso.textContent).toContain(motivo)
    expect(cuadros(p, 'Ana Sala')[0].value).toBe('7')
  })

  it('desmarcar que la base no acepta también se ve', async () => {
    const p = abrir()
    await cerrar(p)
    srv.puedeEscribir = false
    fireEvent.click(casilla(p, /Ana Sala/))
    expect((await p.findByTestId('aviso-fila-Ana Sala')).textContent).toContain('No se guardó')
  })

  it('no se pudo descartar el turno: se dice y el turno sigue a la vista', async () => {
    const p = abrir()
    await cerrar(p)
    srv.fallar = q => (q.tabla === 'tip_sessions' && q.op === 'delete' ? { message: 'permission denied', code: '42501' } : null)
    fireEvent.click(p.getByRole('button', { name: /Cambiar fecha/ }))
    expect(await p.findByText(/No se descartó el turno: tu usuario no tiene permiso/)).toBeTruthy()
    expect(p.getByText('Ana Sala')).toBeTruthy()
  })
})

describe('4 · No se cierra con guardados pendientes o fallidos', () => {
  it('pozo que no se guardó → botón deshabilitado con el motivo; «Reintentar» lo destraba', async () => {
    const p = abrir()
    const b = await cerrar(p)
    srv.fallar = q => (q.op === 'update' ? caida : null)
    escribir(efectivo(p), '15000')
    expect((await p.findByTestId('aviso-pozo')).textContent).toContain('no hay conexión con el servidor.')
    expect(b.disabled).toBe(true)
    srv.fallar = null
    fireEvent.click(within(p.getByTestId('aviso-pozo')).getByRole('button', { name: 'Reintentar' }))
    await waitFor(() => expect(b.disabled).toBe(false))
    expect(srv.sesion().pool_efectivo_crc).toBe(15000)
  })

  it('tocar «Cerrar» con algo sin guardar que falla al mandarse: no cierra ni guarda payouts', async () => {
    const p = abrir()
    const b = await cerrar(p)
    escribir(cuadros(p, 'Ana Sala')[1], '9000', false)                  // sin salir del cuadro
    srv.fallar = q => (q.tabla === 'tip_entries' && q.op === 'update' ? { message: 'boom', code: 'XX000', status: 400 } : null)
    fireEvent.click(b)
    expect(await p.findByText(/No se cerró el turno\. Hay algo sin guardar/)).toBeTruthy()
    expect(window.confirm).not.toHaveBeenCalled()
    expect(srv.sesion().status).toBe('open')
    expect(srv.fila('e1')!.payout_crc).toBeNull()
  })

  it('cierre normal: manda lo pendiente, y el pozo, los payouts y el estado quedan bien', async () => {
    const p = abrir()
    const b = await cerrar(p)
    escribir(cuadros(p, 'Ana Sala')[1], '10000', false)
    fireEvent.click(b)
    await waitFor(() => expect(srv.sesion().status).toBe('closed'))
    expect(srv.sesion()).toMatchObject({ pool_efectivo_crc: 20000, pool_total_crc: 30000, closed_by: 'p1' })
    expect(srv.fila('e1')).toMatchObject({ tip_amount_crc: 10000, payout_crc: 15000, points: 60 })
    expect(srv.fila('e2')).toMatchObject({ payout_crc: 15000, points: 60 })
    expect(await p.findByText('No hay turno abierto')).toBeTruthy()
  })

  it('sin señal: queda en la cola, lo dice y no deja cerrar; al sincronizar se destraba', async () => {
    const p = abrir()
    const b = await cerrar(p)
    conSenal(false)
    escribir(cuadros(p, 'Ana Sala')[0], '7')
    expect(await p.findByText('Esperando señal.')).toBeTruthy()
    expect(b.disabled).toBe(true)
    conSenal(true)
    await act(async () => { await flushNow() })
    await waitFor(() => expect(b.disabled).toBe(false))
    expect(srv.fila('e1')!.hours_worked).toBe(7)
    expect(cuadros(p, 'Ana Sala')[0].value).toBe('7')
  })
})

describe('5 · Dos aparatos con el mismo turno', () => {
  it('los dos cambian el mismo dato: el segundo no pisa, ve lo del otro y elige', async () => {
    const a = abrir(), b = abrir()
    await cerrar(a); await cerrar(b)
    escribir(cuadros(a, 'Ana Sala')[0], '7')
    await waitFor(() => expect(srv.fila('e1')!.hours_worked).toBe(7))
    escribir(cuadros(b, 'Ana Sala')[0], '5')
    const aviso = await b.findByTestId('aviso-fila-Ana Sala')
    expect(aviso.textContent).toContain('Otro aparato cambió a Ana Sala: guardó 7 h')
    expect(srv.fila('e1')!.hours_worked).toBe(7)
    expect((await cerrar(b)).disabled).toBe(true)
    fireEvent.click(within(aviso).getByRole('button', { name: 'Dejar lo mío' }))
    await waitFor(() => expect(srv.fila('e1')!.hours_worked).toBe(5))
    await waitFor(() => expect(b.queryByTestId('aviso-fila-Ana Sala')).toBeNull())
  })

  it('«Usar lo del otro» toma lo guardado y no escribe', async () => {
    const a = abrir(), b = abrir()
    await cerrar(a); await cerrar(b)
    escribir(efectivo(a), '18000')
    await waitFor(() => expect(srv.sesion().pool_efectivo_crc).toBe(18000))
    escribir(efectivo(b), '5000')
    const aviso = await b.findByTestId('aviso-pozo')
    expect(aviso.textContent).toContain('Otro aparato cambió el pozo')
    const antes = srv.escrituras().length
    fireEvent.click(within(aviso).getByRole('button', { name: 'Usar lo del otro' }))
    await waitFor(() => expect(efectivo(b).value).toBe('18000'))
    await quieto()
    expect(srv.escrituras().length).toBe(antes)
    expect(srv.sesion().pool_efectivo_crc).toBe(18000)
  })

  it('datos distintos de la misma persona: quedan los dos, sin aviso', async () => {
    const a = abrir(), b = abrir()
    await cerrar(a); await cerrar(b)
    escribir(cuadros(a, 'Ana Sala')[0], '7')
    await waitFor(() => expect(srv.fila('e1')!.hours_worked).toBe(7))
    escribir(cuadros(b, 'Ana Sala')[1], '4000')
    await waitFor(() => expect(srv.fila('e1')).toMatchObject({ hours_worked: 7, tip_amount_crc: 4000 }))
    await waitFor(() => expect(cuadros(b, 'Ana Sala')[0].value).toBe('7'))
    expect(b.queryByTestId('aviso-fila-Ana Sala')).toBeNull()
  })

  it('uno desmarca mientras el otro ya le cargó otra cosa: no se borra', async () => {
    const b = abrir()
    await cerrar(b)
    srv.fila('e1')!.tip_amount_crc = 4000      // el otro aparato (las casillas de dos pantallas comparten id en el mismo DOM)
    fireEvent.click(casilla(b, /Ana Sala/))
    expect((await b.findByTestId('aviso-fila-Ana Sala')).textContent).toContain('Otro aparato cambió a Ana Sala')
    expect(srv.fila('e1')).toBeTruthy()
  })

  it('una recarga no borra lo que se está escribiendo, y muestra el choque', async () => {
    const p = abrir()
    await cerrar(p)
    escribir(cuadros(p, 'Ana Sala')[0], '5', false)
    srv.fila('e1')!.hours_worked = 7; srv.fila('e2')!.hours_worked = 4
    await act(async () => { h.refetch[0]() })
    await waitFor(() => expect(cuadros(p, 'Beto Sala')[0].value).toBe('4'))
    expect(cuadros(p, 'Ana Sala')[0].value).toBe('5')
    expect(p.getByTestId('aviso-fila-Ana Sala').textContent).toContain('guardó 7 h')
  })

  it('cerrar con números viejos: no cierra, trae lo nuevo y lo dice', async () => {
    const p = abrir()
    const b = await cerrar(p)
    srv.fila('e2')!.tip_amount_crc = 8000                                // lo cargó otro aparato; acá no llegó el aviso
    fireEvent.click(b)
    expect(await p.findByText(/Otro aparato acaba de cambiar este turno/)).toBeTruthy()
    expect(srv.sesion().status).toBe('open')
    expect(srv.fila('e1')!.payout_crc).toBeNull()
    expect(cuadros(p, 'Beto Sala')[1].value).toBe('8000')
  })

  it('descartar un turno donde otro aparato cargó algo que acá no se vio: no se borra', async () => {
    const p = abrir()
    await cerrar(p)
    srv.tablas.tip_entries.push(entrada('e3', 8))
    fireEvent.click(p.getByRole('button', { name: /Cambiar fecha/ }))
    expect(await p.findByText(/No se descartó el turno\. Otro aparato/)).toBeTruthy()
    expect(srv.tablas.tip_sessions).toHaveLength(1)
  })

  it('el otro ya cerró el turno: lo que se escribe acá no entra, y se dice qué no quedó', async () => {
    const p = abrir()
    await cerrar(p)
    srv.sesion().status = 'closed'
    escribir(cuadros(p, 'Ana Sala')[0], '7')
    expect(await p.findByText(/se cerró o se descartó en otro aparato\. Esto no quedó guardado: Ana Sala/)).toBeTruthy()
    expect(srv.fila('e1')!.hours_worked).toBe(6)
  })

  it('el otro abrió un turno recién: «Abrir turno» muestra ese, no crea otro', async () => {
    srv.tablas.tip_sessions = []; srv.tablas.tip_entries = []
    const p = abrir()
    fireEvent.click(await p.findByRole('button', { name: /Cargar turno/ }))
    srv.tablas.tip_sessions = [{ ...SESION }]
    fireEvent.click(p.getByRole('button', { name: /Abrir turno/ }))
    expect(await p.findByText(/Ya había un turno abierto en otro aparato/)).toBeTruthy()
    expect(srv.escrituras()).toEqual([])
    expect(p.getByText('Ana Sala')).toBeTruthy()
  })

  it('cambio hecho sin señal sobre algo que el otro cambió: al sincronizar no pisa, queda en rechazadas', async () => {
    const p = abrir()
    const b = await cerrar(p)
    conSenal(false)
    escribir(cuadros(p, 'Ana Sala')[0], '5')
    await p.findByText('Esperando señal.')
    srv.fila('e1')!.hours_worked = 7
    conSenal(true)
    await act(async () => { await flushNow() })
    expect(srv.fila('e1')!.hours_worked).toBe(7)
    expect([...idb.rech.values()].map(r => r.reason)).toEqual(['otro aparato cambió a esta persona mientras tanto: revisala en el turno'])
    expect(await p.findByText('El servidor rechazó un cambio de Ana Sala.')).toBeTruthy()
    expect(b.disabled).toBe(true)
  })

  it('una lectura que empezó antes de guardar no devuelve la pantalla a lo viejo', async () => {
    const p = abrir()
    await cerrar(p)
    let soltar = () => {}
    const espera = new Promise<void>(r => { soltar = r })
    let primera = true
    srv.enCamino = async q => { if (q.tabla === 'tip_entries' && q.op === 'select' && primera) { primera = false; await espera } }
    await act(async () => { h.refetch[0]() })
    escribir(cuadros(p, 'Ana Sala')[0], '7')
    await quieto()
    await waitFor(() => expect(srv.fila('e1')!.hours_worked).toBe(7))
    srv.enCamino = q => (q.tabla === 'tip_entries' ? new Promise(() => {}) : undefined)   // la relectura que sigue no llega: se mira qué hizo la vieja
    await act(async () => { soltar() })
    await quieto(150)
    expect(cuadros(p, 'Ana Sala')[0].value).toBe('7')
    expect(srv.fila('e1')!.hours_worked).toBe(7)
  })
})
