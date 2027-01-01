// @vitest-environment happy-dom
//
// Incidente del 31-dic: el restaurante cerró pasada la medianoche sin Caja Diaria del 31 y la app, fija en la fecha del
// calendario, no dejó abrirla. Ayer sin caja → se PREGUNTA (nunca se elige sola la de hoy), con el fondo del último
// cierre anterior a la fecha elegida. Y un pago cargado el 1 en la caja del 31 cuenta para el 31. Datos ficticios.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { conRelojCR, fijarRelojCR } from '../../test/relojCR.testutil'
import type { CashCierreDia, CashMovement, CashSession } from '../../shared/types/database'

const api = vi.hoisted(() => ({
  abrir: vi.fn(async (_l: string, m: { session_date: string }) => ({ id: 's-new', ...m })),
  previo: vi.fn(async (...[f]: [fecha: string, local?: string]): Promise<Record<string, unknown> | null> =>
    f === '2026-12-31' ? { session_date: '2026-12-30', sep_diaria_crc: 70000, sep_diaria_usd: 3 } : { session_date: '2026-12-30', sep_diaria_crc: 71000, sep_diaria_usd: 4 }),
  propinas: vi.fn(async (): Promise<unknown[]> => []),
  enBase: vi.fn(async () => false), cola: vi.fn(async (): Promise<unknown[]> => []), rechazadas: vi.fn(async (): Promise<unknown[]> => []),
  descartar: vi.fn(async () => {}),
}))
vi.mock('../../shared/api/cash', () => ({
  createCashMovement: vi.fn(), closeCashSession: vi.fn(), deleteCashMovement: vi.fn(), getPreviousCierre: api.previo,
  discardCashSession: api.descartar, upsertSupplier: vi.fn(), updateMiddayCheck: vi.fn(),
}))
vi.mock('../../shared/api/cajaApertura', () => ({ abrirCajaDiaria: api.abrir, puertoApertura: { tieneMovimientos: api.enBase } }))
vi.mock('../../shared/offline/outbox', async orig => ({ ...(await orig<object>()), pendingOps: api.cola, rejectedOps: api.rechazadas }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'cajero', full_name: 'Caja Test' } }) }))
vi.mock('../../shared/api/tips', () => ({
  getActiveEmployees: vi.fn(async () => [{ id: 'e1', full_name: 'Caja Test' }]), getTipPayoutsSince: api.propinas,
}))
vi.mock('../../shared/api/exchangeRate', () => ({ getCurrentRate: vi.fn(async () => 500) }))
vi.mock('../../shared/api/facturas', () => ({ uploadFacturaPhoto: vi.fn(), movementAttachments: vi.fn(() => []) }))
vi.mock('../../shared/api/documents', () => ({ listLinkedDocs: vi.fn(async () => []) }))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => vi.fn(async () => ({ ok: true })) }))
vi.mock('./deletionNote', () => ({ useDeletionNote: () => vi.fn(async () => 'nota') }))
vi.mock('../../shared/FacturaThumbs', () => ({ default: () => null }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))

import CashTurno from './CashTurno'
import { AperturaDesactualizada } from './aperturaCaja'

const caja = (session_date: string, status = 'closed', location_id = 'santa-teresa') =>
  ({ id: `s-${session_date}`, session_date, status, location_id, shift_type: 'Día', cajero_name: 'Caja Test', initial_suppliers_crc: 50000, initial_cash_usd: 0 } as unknown as CashSession)

function montar(p: { sessions?: CashSession[]; cierres?: CashCierreDia[] | null; diaPendiente?: string | null; open?: CashSession; delTurno?: CashMovement[]; movs?: CashMovement[] } = {}) {
  const f = { onError: vi.fn(), onRefresh: vi.fn(), onIrACierre: vi.fn(), onSessionOpen: vi.fn(), onSessionClose: vi.fn() }
  render(<CashTurno openSession={p.open ?? null} suppliers={[]} sessions={p.sessions ?? []} cierres={p.cierres === undefined ? [] : p.cierres}
    sessionMovements={p.delTurno ?? []} allMovements={p.movs ?? []} diaPendiente={p.diaPendiente ?? null}
    onMovAdded={vi.fn()} {...f} />)
  return f
}
const AYER = /^La del jueves 31-dic/, HOY = /^La de hoy, viernes 1-ene/
const opciones = () => Array.from(screen.getByTestId('pregunta-dia-apertura').querySelectorAll('button')).map(b => b.textContent)
const tocar = (name: RegExp | string) => fireEvent.click(screen.getByRole('button', { name }))
const confirmar = async () => { const b = await screen.findByRole('button', { name: /CONFIRMAR APERTURA/ }); await act(async () => { fireEvent.click(b) }) }
const fondo = () => screen.getByLabelText('Caja Diaria — Proveedores (₡)') as HTMLInputElement

beforeEach(() => vi.clearAllMocks())

describe.each([
  ['00:30', '2027-01-01T06:30:00Z', true], ['05:59', '2027-01-01T11:59:00Z', true],
  ['06:00', '2027-01-01T12:00:00Z', false], ['12:00', '2027-01-01T18:00:00Z', false],
])('1-ene a las %s CR, el 31 sin caja', (_h, iso, ayerPrimero) => {
  conRelojCR({ iso, hoy: '2027-01-01' })

  it('pregunta, en orden, y no hay cómo confirmar sin elegir', () => {
    montar()
    const o = opciones()
    expect(o).toHaveLength(2)
    expect(o[ayerPrimero ? 0 : 1]).toMatch(AYER)
    expect(o[ayerPrimero ? 1 : 0]).toMatch(HOY)
    expect(screen.queryByRole('button', { name: /CONFIRMAR APERTURA/ })).toBeNull()
    expect(api.previo).not.toHaveBeenCalled()
  })

  it('la de ayer: fondo del cierre anterior al 31 y se abre con fecha 31', async () => {
    montar()
    tocar(AYER)
    expect(screen.getByTestId('fecha-apertura').textContent).toBe('jueves 31-dic (ayer)')
    await waitFor(() => expect(fondo().value).toBe('70000'))
    expect(api.previo).toHaveBeenCalledWith('2026-12-31', 'santa-teresa')
    await confirmar()
    expect(api.abrir).toHaveBeenCalledWith('santa-teresa', expect.objectContaining({ session_date: '2026-12-31', initial_suppliers_crc: 70000, initial_cash_usd: 3 }))
  })

  it('la de hoy, elegida: se abre con fecha 1-ene', async () => {
    montar()
    tocar(HOY)
    await confirmar()
    expect(api.abrir).not.toHaveBeenCalled()   // ronda 2: antes de abrir la de hoy, confirmación explícita
    await act(async () => tocar('Abrir igual la del 1-ene'))
    expect(api.abrir.mock.calls[0][1].session_date).toBe('2027-01-01')
  })
})

describe('1-ene 12:00 CR', () => {
  conRelojCR({ iso: '2027-01-01T18:00:00Z', hoy: '2027-01-01' })

  it.each([
    ['caja del 31 cerrada', { sessions: [caja('2026-12-31')] }],
    ['el 31 con cierre completo', { cierres: [{ session_date: '2026-12-31', tipo: 'completo' } as unknown as CashCierreDia] }],
  ])('%s → no pregunta: hoy', (_c, p) => {
    montar(p)
    expect(screen.queryByTestId('pregunta-dia-apertura')).toBeNull()
    expect(screen.getByTestId('fecha-apertura').textContent).toBe('viernes 1-ene (hoy)')
  })

  it('la caja del 31 de OTRO local no cuenta: pregunta igual', () => {
    montar({ sessions: [caja('2026-12-31', 'closed', 'nosara')] })
    expect(opciones()).toHaveLength(2)
  })

  it('la de hoy ya se abrió y cerró: queda solo la de ayer, y se puede abrir', async () => {
    montar({ sessions: [caja('2027-01-01')] })
    expect(opciones()).toHaveLength(1)
    tocar(AYER)
    await confirmar()
    expect(api.abrir.mock.calls[0][1].session_date).toBe('2026-12-31')
  })

  it('cambiar de día no arrastra el fondo de la otra fecha ni deja confirmar hasta leer el nuevo', async () => {
    montar()
    tocar(AYER)
    await waitFor(() => expect(fondo().value).toBe('70000'))
    fireEvent.input(fondo(), { target: { value: '12345' } })
    tocar('Cambiar el día')
    let soltar: (v: Record<string, unknown>) => void = () => {}
    api.previo.mockImplementationOnce(() => new Promise(r => { soltar = r }))
    tocar(HOY)
    expect((screen.getByRole('button', { name: 'Cargando…' }) as HTMLButtonElement).disabled).toBe(true)
    await act(async () => soltar({ session_date: '2026-12-30', sep_diaria_crc: 71000, sep_diaria_usd: 4 }))
    expect(fondo().value).toBe('71000')
  })

  it.each([null, '2026-12-31', '2026-12-29'])('eligió hoy con el 31 sin caja (pendiente %s): avisa la consecuencia y lo principal es la del 31', async diaPendiente => {
    const { onIrACierre } = montar({ diaPendiente })
    tocar(HOY)
    await confirmar()
    const aviso = screen.getByTestId('aviso-fecha-pendiente')
    expect(aviso.textContent).toContain('no vas a poder abrir la del 31-dic mientras la del 1-ene esté abierta')
    expect(screen.getByRole('button', { name: 'Abrir la del 31-dic' }).className).toContain('cd-btn-green')
    tocar('Abrir la del 31-dic')
    expect(onIrACierre).not.toHaveBeenCalled()
    expect(api.abrir).not.toHaveBeenCalled()
    expect(screen.getByTestId('fecha-apertura').textContent).toContain('31-dic')
  })

  it('tocar afuera del aviso lo cierra sin abrir ni cambiar el día', async () => {
    montar()
    tocar(HOY); await confirmar()
    fireEvent.click(document.querySelector('.cd-modal-overlay')!)
    expect(screen.queryByTestId('aviso-fecha-pendiente')).toBeNull()
    expect(screen.getByTestId('fecha-apertura').textContent).toContain('1-ene')
    expect(api.abrir).not.toHaveBeenCalled()
  })

  it('confirmar lo de ayer no da por confirmado un día más viejo sin cerrar', async () => {
    montar({ diaPendiente: '2026-12-29' })
    tocar(HOY); await confirmar()
    await act(async () => tocar('Abrir igual la del 1-ene'))
    expect(api.abrir).not.toHaveBeenCalled()
    await act(async () => tocar('Sí, es el 1-ene'))
    expect(api.abrir).toHaveBeenCalledTimes(1)
  })

  it('otro aparato se adelantó: avisa y relee, no da por abierta', async () => {
    api.abrir.mockRejectedValueOnce(new AperturaDesactualizada('Ya hay una'))
    const f = montar()
    tocar(AYER); await confirmar()
    expect(f.onRefresh).toHaveBeenCalled()
    expect(f.onError).toHaveBeenCalledWith('Ya hay una')
    expect(f.onSessionOpen).not.toHaveBeenCalled()
  })
})

describe('pantalla que queda abierta al cruzar la medianoche', () => {
  conRelojCR({ iso: '2027-01-01T05:58:00Z', hoy: '2026-12-31' })
  it('confirmar después de las 12 no abre en silencio: avisa y vuelve a preguntar', async () => {
    const { onError } = montar({ sessions: [caja('2026-12-30')] })
    await screen.findByRole('button', { name: /CONFIRMAR APERTURA DEL 31-DIC/ })
    fijarRelojCR('2027-01-01T06:02:00Z')
    await confirmar()
    expect(api.abrir).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledWith(expect.stringMatching(/Cambió el día/))
    expect(opciones()[0]).toMatch(AYER)
  })
})

describe('turno del 31 abierto el 1-ene al mediodía', () => {
  conRelojCR({ iso: '2027-01-01T18:00:00Z', hoy: '2027-01-01' })
  const transf = (id: string, created_at: string, nombre: string) => ({
    id, created_at, session_id: null, movement_type: 'egreso_mercaderia', status: 'pendiente', caja_origen: 'Banco', method: 'Transferencia',
    supplier_id: id, supplier_name: nombre, amount_crc: 1000, amount_usd: 0, description: nombre,
  } as unknown as CashMovement)

  it('dice en grande de qué día es; las transferencias sin turno siguen por su día de registro', () => {
    const open = caja('2026-12-31', 'open')
    montar({ open, sessions: [open], movs: [transf('a', '2027-01-01T04:00:00Z', 'Proveedor del 31'), transf('b', '2027-01-01T17:00:00Z', 'Proveedor del 1')] })
    expect(screen.getByTestId('caja-de-otro-dia').textContent).toContain('jueves 31-dic')
    expect(screen.queryAllByText(/Proveedor del 31/).length).toBeGreaterThan(0)
    expect(screen.queryByText(/Proveedor del 1$/)).toBeNull()
  })

  it('las propinas del 1 no se ofrecen en la caja del 31', async () => {
    const p = (d: string, sh: string) => ({ session_id: d, session_date: d, shift_type: sh, total_electronico_crc: 5000, total_payout_crc: 5000 })
    api.propinas.mockResolvedValueOnce([p('2026-12-31', 'PM'), p('2027-01-01', 'AM')])
    const open = caja('2026-12-31', 'open')
    montar({ open, sessions: [open] })
    expect(await screen.findByText(/Propinas por pagar · 1 ·/)).toBeTruthy()
    expect(screen.getByTestId('propinas-posteriores').textContent).toContain('un turno de propinas')
  })
})

describe('la de hoy ya abierta y ayer sin caja (1-ene 12:00 CR)', () => {
  conRelojCR({ iso: '2027-01-01T18:00:00Z', hoy: '2027-01-01' })
  const hoy = caja('2027-01-01', 'open')
  const conHoy = (mas: Parameters<typeof montar>[0] = {}) => montar({ open: hoy, sessions: [hoy], ...mas })
  const aviso = () => screen.getByTestId('ayer-sin-caja').textContent
  const VACIA = /La gerencia puede usar «Descartar turno», después de confirmar que nadie cargó nada en otro aparato/
  const op = (payload: Record<string, unknown>, table = 'cash_movements') => ({ table, op: 'insert', payload })
  const nuncaOfreceBorrar = () => {
    expect(aviso()).toContain('No cierres la caja de hoy para esto. Avisale a la gerencia.')
    expect(Array.from(screen.getByTestId('ayer-sin-caja').querySelectorAll('button')).map(b => b.textContent).filter(t => t !== 'Reintentar')).toEqual([])
    expect(api.descartar).not.toHaveBeenCalled()
  }

  it('vacía: a la gerencia, que puede usar el «Descartar turno» de siempre; el aviso no borra nada', async () => {
    conHoy()
    await waitFor(() => expect(aviso()).toMatch(VACIA))
    nuncaOfreceBorrar()
    expect(screen.getByRole('button', { name: /Descartar turno/ })).toBeTruthy()
  })

  it.each<[string, () => Parameters<typeof montar>[0]]>([
    ['movimiento en pantalla', () => ({ delTurno: [{ id: 'm', session_id: hoy.id, movement_type: 'ingreso', status: 'rechazado', amount_crc: 1 } as unknown as CashMovement] })],
    ['movimiento solo en la base', () => { api.enBase.mockResolvedValueOnce(true); return {} }],
    ['alta en cola sin enviar', () => { api.cola.mockResolvedValueOnce([op({ session_id: hoy.id })]); return {} }],
    ['alta rechazada', () => { api.rechazadas.mockResolvedValueOnce([op({ session_id: hoy.id })]); return {} }],
  ])('%s → no dice «vacía» ni habla de «Descartar turno»', async (_c, preparar) => {
    conHoy(preparar())
    await waitFor(() => expect(aviso()).toContain('ya tiene movimientos: no la descartes'))
    expect(aviso()).not.toMatch(VACIA)
    nuncaOfreceBorrar()
  })

  it('lo que está en cola de OTRO turno o de propinas no cuenta', async () => {
    api.cola.mockResolvedValueOnce([op({ session_id: 'otro' }), op({ session_id: hoy.id }, 'tip_entries')])
    conHoy()
    await waitFor(() => expect(aviso()).toMatch(VACIA))
  })

  it('no se pudo comprobar → lo dice en castellano, no dice «vacía»; «Reintentar» vuelve a mirar', async () => {
    api.enBase.mockRejectedValueOnce(new Error('TypeError: Failed to fetch'))
    const f = conHoy()
    const b = await screen.findByRole('button', { name: 'Reintentar' })
    expect(aviso()).toContain('No se pudo comprobar si la de hoy tiene movimientos: no la descartes.')
    expect(aviso()).not.toMatch(VACIA)
    expect(document.body.textContent).not.toContain('Failed to fetch')
    expect(f.onError).not.toHaveBeenCalled()
    nuncaOfreceBorrar()
    fireEvent.click(b)
    await waitFor(() => expect(aviso()).toMatch(VACIA))
  })

  it('ayer tuvo caja, o la abierta es la de ayer → sin aviso', () => {
    conHoy({ sessions: [hoy, caja('2026-12-31')] })
    expect(screen.queryByTestId('ayer-sin-caja')).toBeNull()
  })
})
