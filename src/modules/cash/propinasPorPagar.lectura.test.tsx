// @vitest-environment happy-dom
// Propinas por pagar: un fallo de lectura no es «no hay». En la Caja Diaria y en el Cierre del día. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { flushSync } from 'react-dom'
import { useEffect, useState } from 'react'
import type { CashMovement, CashSession } from '../../shared/types/database'

const H = vi.hoisted(() => ({ leer: vi.fn(), rol: 'manager', cerrar: vi.fn(async () => ({ cierre_id: 'c1', idempotente: false })), parcial: vi.fn(async () => ({})), cierres: [] as unknown[], sesiones: [] as unknown[], movs: [] as unknown[], enServidor: [] as Array<{ description: string; status: string }>, preguntar: vi.fn(), crear: vi.fn(), crearDia: vi.fn(async () => 'm') }))
vi.mock('../../shared/api/cash', async orig => {
  const real = await orig<Record<string, unknown>>()
  const nada = Object.fromEntries(Object.entries(real).filter(([, v]) => typeof v === 'function').map(([k]) => [k, vi.fn(async () => [])]))
  return { ...real, ...nada, getPreviousCierre: vi.fn(async () => null), getCierresDia: vi.fn(async () => H.cierres), getCashSessions: vi.fn(async () => H.sesiones), getAllCashMovements: vi.fn(async () => H.movs), propinaRegistradaEnServidor: H.preguntar, createCashMovement: H.crear, createDayMovement: H.crearDia, saveCierreParcial: H.parcial, cerrarDiaCompleto: H.cerrar }
})
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/tips', () => ({ getActiveEmployees: vi.fn(async () => []), getTipPayoutsSince: H.leer }))
vi.mock('../../shared/api/exchangeRate', () => ({ getCurrentRate: vi.fn(async () => 600) }))
vi.mock('../../shared/api/documents', () => ({ listLinkedDocs: vi.fn(async () => []) }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: H.rol, full_name: 'Persona Ficticia' } }) }))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => vi.fn(async () => ({ ok: true })) }))
vi.mock('./deletionNote', () => ({ useDeletionNote: () => vi.fn(async () => 'nota') }))
import CashCierre from './CashCierre'
import CashTurno from './CashTurno'
import { todayStr } from './cashUtils'
import { NO_SE_LEYO, TOPE_PROPINAS, usePropinasPorPagar } from './usePropinasPorPagar'

const HOY = todayStr()
const deuda = (crc: number, mas = {}) => [{ session_id: 't1', session_date: HOY, shift_type: 'AM', total_payout_crc: crc, total_electronico_crc: crc, ...mas }]
const SES = (id = 's1') => ({ id, cajero_name: 'Caja', shift_type: 'Día', session_date: HOY, status: 'open', initial_suppliers_crc: 100000, initial_cash_usd: 0 }) as unknown as CashSession
const turno = (s = SES()) => <CashTurno openSession={s} suppliers={[]} sessions={[]} sessionMovements={[]} allMovements={[]} onSessionOpen={vi.fn()} onSessionClose={vi.fn()} onMovAdded={vi.fn()} onError={vi.fn()} onRefresh={vi.fn()} />
const cierre = () => <CashCierre onRefresh={() => {}} openSession={null} />
const PANTALLAS = [['Caja Diaria', () => turno()], ['Cierre del día', cierre]] as const
const texto = () => document.body.textContent!.replace(/\s/g, ' ')
const reintentar = () => fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
const colgada = () => new Promise(() => {})
let pregunta: ReturnType<typeof vi.fn<(t: string) => boolean>>
beforeEach(() => {
  vi.clearAllMocks(); H.leer.mockReset(); H.rol = 'manager'; H.cierres = []; H.sesiones = []; H.movs = []; H.enServidor = []; TOPE_PROPINAS.ms = 12_000
  H.preguntar.mockReset(); H.preguntar.mockImplementation(async (_s: string, d: string) => H.enServidor.some(m => m.description === d && m.status !== 'rechazado') ? 'registrada' : 'libre')
  H.crear.mockReset(); H.crearDia.mockReset(); H.crearDia.mockResolvedValue('m')
  pregunta = vi.fn<(t: string) => boolean>(() => false); Object.defineProperty(window, 'confirm', { value: pregunta, configurable: true, writable: true })
})
afterEach(() => { cleanup() })

describe.each(PANTALLAS)('%s', (_n, pantalla) => {
  it.each(['manager', 'cajero'])('error (%s): lo dice, sin «✓» ni 0; «Reintentar» que entra muestra lo que hay', async rol => {
    H.rol = rol
    H.leer.mockRejectedValueOnce(new Error('sin red')).mockResolvedValueOnce(deuda(45000))
    render(pantalla())
    await screen.findByText(NO_SE_LEYO)
    expect(texto()).not.toMatch(/Sin propinas por pagar|(Propinas del día|Propinas por pagar) · 0/)
    reintentar()
    await waitFor(() => expect(texto()).toMatch(/(Propinas del día|Propinas por pagar) · 1 · ₡ ?45\.000/))
    expect(screen.queryByText(NO_SE_LEYO)).toBeNull()
  })
  it('colgada: mientras lee no dice que no hay; pasado el tope, que no se pudo', async () => {
    TOPE_PROPINAS.ms = 150
    H.leer.mockImplementation(colgada)
    render(pantalla())
    await waitFor(() => expect(texto()).toMatch(/[Ll]eyendo/))
    expect(texto()).not.toMatch(/Sin propinas por pagar|(Propinas del día|Propinas por pagar) · 0/)
    expect(screen.queryByText(NO_SE_LEYO)).toBeNull()
    await screen.findByText(NO_SE_LEYO)
  })
  it('una respuesta vieja que llega después de la nueva no la pisa', async () => {
    TOPE_PROPINAS.ms = 60
    let vieja = (() => {}) as (v: unknown) => void
    H.leer.mockImplementationOnce(() => new Promise(r => { vieja = r })).mockResolvedValueOnce(deuda(45000))
    render(pantalla())
    await screen.findByText(NO_SE_LEYO); reintentar()
    await waitFor(() => expect(texto()).toMatch(/45\.000/))
    await act(async () => { vieja(deuda(11000)) })
    expect(texto()).toMatch(/45\.000/); expect(texto()).not.toMatch(/11\.000/)
  })
})

it('Caja Diaria: una relectura que falla deja a la vista lo que ya se veía, y lo dice; la vieja que falla tarde no molesta', async () => {
  let fallaVieja = (() => {}) as (e: unknown) => void
  H.leer.mockResolvedValueOnce(deuda(45000)).mockRejectedValueOnce(new Error('sin red')).mockImplementationOnce(() => new Promise((_, no) => { fallaVieja = no })).mockResolvedValueOnce(deuda(46000))
  const r = render(turno())
  await waitFor(() => expect(texto()).toMatch(/45\.000/))
  r.rerender(turno(SES()))   // Caja refrescó: mismo turno, otro objeto
  await screen.findByText(NO_SE_LEYO)
  expect(texto()).toMatch(/· 1 · ₡ ?45\.000/); expect(texto()).toContain('última vez que se pudieron leer')
  r.rerender(turno(SES())); r.rerender(turno(SES()))
  await waitFor(() => expect(texto()).toMatch(/46\.000/))
  await act(async () => { fallaVieja(new Error('tarde')) })
  expect(screen.queryByText(NO_SE_LEYO)).toBeNull()
})

it.each(['llega', 'falla'])('una lectura reemplazada que %s tarde no toca nada: sigue «leído» con lo nuevo', async como => {
  let vieja: { ok: (v: unknown) => void; no: (e: unknown) => void } | null = null
  H.leer.mockImplementationOnce(() => new Promise((ok, no) => { vieja = { ok, no } })).mockResolvedValueOnce(deuda(46000))
  const h = renderHook(({ v }) => usePropinasPorPagar(HOY, v), { initialProps: { v: 1 } })
  h.rerender({ v: 2 })
  await waitFor(() => expect(h.result.current.estado).toBe('leido'))
  await act(async () => { if (como === 'llega') vieja!.ok(deuda(11000)); else vieja!.no(new Error('tarde')) })
  expect(h.result.current).toMatchObject({ estado: 'leido', lista: [{ total_electronico_crc: 46000 }] })
})
it('Cierre del día: con la sección abierta y sin haber leído, no dice «✓ Sin propinas»', async () => {
  H.leer.mockRejectedValue(new Error('x'))
  render(cierre())
  fireEvent.click(await screen.findByText(/Propinas del día · sin leer/))
  expect(await screen.findByText('No se sabe si hay propinas por pagar.')).toBeTruthy()
  expect(texto()).not.toContain('✓ Sin propinas')
})

describe('Cierre del día · sellar sin haber leído', () => {
  const sellarMediodia = async () => {
    await screen.findByText(/sellar Fase 1/)
    fireEvent.change(document.querySelectorAll('.cierre-monto input')[0], { target: { value: '300000' } })
    fireEvent.click(screen.getByText(/sellar Fase 1/).closest('button')!)
  }
  it.each([['falló', () => Promise.reject(new Error('x'))], ['todavía leyendo', colgada]])('Mediodía, %s: pregunta; con «no» no sella, con «sí» sella', async (_n, leer) => {
    H.leer.mockImplementation(leer)
    render(cierre()); await sellarMediodia()
    await waitFor(() => expect(pregunta).toHaveBeenCalledTimes(1))
    expect(pregunta.mock.calls[0][0]).toContain('puede haber propinas sin pagar')
    expect(H.parcial).not.toHaveBeenCalled()
    pregunta.mockReturnValue(true)
    fireEvent.click(screen.getByText(/sellar Fase 1/).closest('button')!)
    await waitFor(() => expect(H.parcial).toHaveBeenCalledTimes(1))
  })
  it('leídas (aunque no haya): sella sin preguntar', async () => {
    H.leer.mockResolvedValue([])
    render(cierre()); await screen.findByText(/Propinas del día · 0/); await sellarMediodia()
    await waitFor(() => expect(H.parcial).toHaveBeenCalledTimes(1))
    expect(pregunta).not.toHaveBeenCalled()
  })
  it('Noche: pregunta antes de cerrar el día', async () => {
    H.cierres = [{ id: 'c1', session_date: HOY, tipo: 'parcial_mediodia', manager: 'x', vm_crc: 0, vm_usd: 0, ef_real_m_crc: 0, propinas_m_crc: 0, tipo_cambio: 600 }]
    H.sesiones = [{ id: 's', session_date: HOY, status: 'closed', shift_type: 'Día', cajero_name: 'x' }]
    H.leer.mockRejectedValue(new Error('x'))
    render(cierre()); await screen.findByText(/Revisar resumen y cerrar el día/)
    const montos = () => [...document.querySelectorAll<HTMLInputElement>('.cierre-monto input')]
    fireEvent.change(montos()[0], { target: { value: '100000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sin novedades' }))
    fireEvent.change(montos()[7], { target: { value: '100000' } })
    fireEvent.click(screen.getByText(/Revisar resumen y cerrar el día/))
    fireEvent.click(await screen.findByText(/CONFIRMAR CIERRE DEL DÍA/))
    await waitFor(() => expect(pregunta).toHaveBeenCalled())
    expect(H.cerrar).not.toHaveBeenCalled()
    pregunta.mockReturnValue(true)
    fireEvent.click(screen.getByText(/Revisar resumen y cerrar el día/)); fireEvent.click(await screen.findByText(/CONFIRMAR CIERRE DEL DÍA/))
    await waitFor(() => expect(H.cerrar).toHaveBeenCalledTimes(1))
  })
})
it.each(PANTALLAS)('%s: dice «ya se ajustaron» en un turno con ajustes', async (_n, pantalla) => {
  H.leer.mockResolvedValue(deuda(40000, { ajustado_crc: 5000 }))
  render(pantalla())
  fireEvent.click(await screen.findByText(/(Propinas del día|Propinas por pagar) · 1/))
  expect(await screen.findByText(/ya se ajustaron ₡\s?5\.000 aparte/)).toBeTruthy()
})

// ── Pagar solo con lo recién leído (S1). El pago ya se hizo, pero Caja se releyó de una copia que no lo tiene. ──
const AYER = '2026-08-10', ANTES = '2026-08-09'
const deAyer = (crc = 45000) => [{ session_id: 't1', session_date: AYER, shift_type: 'AM', total_payout_crc: crc, total_electronico_crc: crc }]
const pago = { id: 'pg', session_id: 's1', status: 'aprobado', movement_type: 'egreso_personal', subcategory: 'Propinas por turno', method: 'Efectivo', caja_origen: 'Registradora',
  amount_crc: 45000, amount_usd: 0, description: `Propinas turno ${AYER} Mediodía`, created_at: `${AYER}T20:00:00Z` } as unknown as CashMovement
const refrescar = vi.fn()
const turnoCon = (movs: CashMovement[], onError = vi.fn(), s = SES()) => <CashTurno openSession={s} suppliers={[]} sessions={[]} sessionMovements={movs} allMovements={movs} onSessionOpen={vi.fn()} onSessionClose={vi.fn()} onMovAdded={vi.fn()} onError={onError} onRefresh={vi.fn()} onRefrescar={refrescar} />
const abrirSeccion = async () => fireEvent.click(await screen.findByText(/(Propinas del día|Propinas por pagar) · 1/))
const boton = (r: RegExp) => screen.getByRole('button', { name: r }) as HTMLButtonElement
/** Toca aunque esté deshabilitado: prueba la guarda de adentro, no solo la del botón. */
const forzar = (b: HTMLButtonElement) => {
  const k = Object.keys(b).find(x => x.startsWith('__reactProps'))!
  act(() => { (b as unknown as Record<string, { onClick: () => void }>)[k].onClick() })
}

describe('Caja Diaria · el pago ya hecho no se repite', () => {
  it.each([['falló', () => Promise.reject(new Error('x')), 'Pagar ahora'], ['sigue leyendo', colgada, 'Leyendo…']])('la relectura %s: la fila se ve, pero ni se paga ni se deja pendiente', async (_n, segunda, dice) => {
    pregunta.mockReturnValue(true)
    H.leer.mockResolvedValueOnce(deAyer()).mockImplementationOnce(segunda)
    const r = render(turnoCon([])); await abrirSeccion()
    expect(boton(/Pagar ahora/).disabled).toBe(false)
    r.rerender(turnoCon([pago], vi.fn(), SES()))   // se pagó: la fila se va
    expect(screen.queryByText(/Propinas por pagar · 1/)).toBeNull()
    H.leer.mockImplementation(segunda); r.rerender(turnoCon([]))   // sin señal: la copia guardada no tiene el pago
    if (dice === 'Pagar ahora') { await screen.findByText(NO_SE_LEYO); expect(texto()).toContain('Tocá Reintentar para poder pagar.') }
    expect(texto()).toMatch(/45\.000/)
    for (const b of [boton(new RegExp(dice)), boton(/Dejar pendiente/)]) { expect(b.disabled).toBe(true); forzar(b) }
    expect(pregunta).not.toHaveBeenCalled(); expect(H.crear).not.toHaveBeenCalled()
  })
  it('empieza a releer con la pregunta abierta: no se paga y lo dice', async () => {
    H.leer.mockResolvedValueOnce(deAyer()).mockImplementation(colgada)
    const onError = vi.fn()
    const Caja = () => {
      const [s, set] = useState(SES())
      useEffect(() => { pregunta.mockImplementation(() => { flushSync(() => set(SES())); return true }) }, [])
      return turnoCon([], onError, s)
    }
    render(<Caja />); await abrirSeccion()
    fireEvent.click(boton(/Pagar ahora/))
    expect(pregunta).toHaveBeenCalledTimes(1); expect(H.crear).not.toHaveBeenCalled()
    expect(onError.mock.calls[0][0]).toContain('No se registró')
  })
  it('leído: se paga como siempre', async () => {
    pregunta.mockReturnValue(true); H.leer.mockResolvedValue(deAyer()); H.crear.mockResolvedValue(pago)
    render(turnoCon([])); await abrirSeccion(); fireEvent.click(boton(/Pagar ahora/))
    await waitFor(() => expect(H.crear).toHaveBeenCalledTimes(1))
  })
  it('si la última lectura dio vacío, al releer también dice «Leyendo…», en el mismo renglón', async () => {
    H.leer.mockResolvedValueOnce([]).mockImplementation(colgada)
    const r = render(turno())
    await waitFor(() => expect(texto()).not.toContain('Leyendo las propinas'))
    const renglones = screen.getAllByRole('status').length
    r.rerender(turno(SES()))
    expect(texto()).toContain('Leyendo las propinas por pagar…')
    expect(screen.getAllByRole('status')).toHaveLength(renglones)
  })
})

describe('Cierre del día · el pago ya hecho no se repite', () => {
  const ir = (f: string) => fireEvent.change(screen.getByLabelText('Fecha del cierre'), { target: { value: f } })
  const pagarYVolver = async (relectura: () => Promise<unknown>) => {
    pregunta.mockReturnValue(true)
    H.leer.mockResolvedValueOnce(deAyer()).mockResolvedValueOnce(deAyer()).mockImplementationOnce(colgada).mockImplementation(relectura)   // pantalla · antes de pagar · otro día · vuelta
    render(<CashCierre onRefresh={() => {}} openSession={null} fechaInicial={AYER} />); await abrirSeccion()
    H.crearDia.mockImplementationOnce(async () => { H.movs = [pago]; return 'm' })
    fireEvent.click(boton(/Pagar ahora/))
    await waitFor(() => expect(texto()).toMatch(/Propinas del día · 0/))
    expect(H.crearDia).toHaveBeenCalledTimes(1)
    H.movs = []   // sin señal: la copia guardada no tiene el pago
    ir(ANTES); await waitFor(() => expect(texto()).toMatch(/Propinas del día · leyendo/))
    ir(AYER); await waitFor(() => expect(texto()).toMatch(/Propinas del día · 1/))
  }
  it.each([['falló', () => Promise.reject(new Error('x')), /Pagar ahora/], ['sigue leyendo', colgada, /Leyendo…/]] as const)('la relectura %s: la fila se ve, pero no se paga', async (_n, relectura, dice) => {
    await pagarYVolver(relectura)
    const b = await screen.findByRole('button', { name: dice }) as HTMLButtonElement
    if (_n === 'falló') { await screen.findByText(NO_SE_LEYO); expect(texto()).toContain('Tocá Reintentar para poder pagar.') }
    expect(b.disabled).toBe(true); forzar(b)
    expect(pregunta).toHaveBeenCalledTimes(1); expect(H.crearDia).toHaveBeenCalledTimes(1)
  })
  it('deja de estar leído con la pregunta abierta: no se paga y lo dice', async () => {
    H.leer.mockResolvedValueOnce(deAyer()).mockImplementation(colgada)
    render(<CashCierre onRefresh={() => {}} openSession={null} fechaInicial={AYER} />); await abrirSeccion()
    pregunta.mockImplementation(() => { flushSync(() => ir(ANTES)); return true })
    fireEvent.click(boton(/Pagar ahora/))
    expect(pregunta).toHaveBeenCalledTimes(1); expect(H.crearDia).not.toHaveBeenCalled()
    expect(await screen.findByText(/No se registró/)).toBeTruthy()
  })
})

describe('de qué días', () => {
  it('la lista de un día no aparece en otro', async () => {
    H.leer.mockResolvedValueOnce(deAyer()).mockImplementation(colgada)
    const h = renderHook(({ d }) => usePropinasPorPagar(d), { initialProps: { d: AYER } })
    await waitFor(() => expect(h.result.current.lista).toHaveLength(1))
    h.rerender({ d: ANTES })
    expect(h.result.current).toMatchObject({ estado: 'cargando', lista: null })
  })
  it('un día que falla no hereda la lista del anterior', async () => {
    H.leer.mockResolvedValueOnce(deAyer()).mockRejectedValue(new Error('x'))
    const h = renderHook(({ d }) => usePropinasPorPagar(d), { initialProps: { d: AYER } })
    await waitFor(() => expect(h.result.current.lista).toHaveLength(1))
    h.rerender({ d: ANTES })
    await waitFor(() => expect(h.result.current).toMatchObject({ estado: 'fallo', lista: null }))
  })
  it.each([['2026-12-25', '2026-11-25'], ['2026-03-01', '2026-01-30']])('pide desde 30 días antes: %s → %s', async (d, desde) => {
    H.leer.mockResolvedValue([])
    const h = renderHook(() => usePropinasPorPagar(d))
    await waitFor(() => expect(h.result.current.estado).toBe('leido'))
    expect(H.leer.mock.calls).toEqual([[desde]])
  })
})

// ── La pregunta al servidor, justo antes de registrar: las dos pantallas, la misma regla ──
describe.each([
  { n: 'Caja Diaria · pagar', b: /Pagar ahora/, turno: true, status: 'aprobado' },
  { n: 'Caja Diaria · dejar pendiente', b: /Dejar pendiente/, turno: true, status: 'pendiente' },
  { n: 'Cierre del día', b: /Pagar ahora/, turno: false, status: 'aprobado' },
])('$n · se comprueba en el servidor', ({ b, turno: esTurno, status }) => {
  const DESC = `Propinas turno ${AYER} Mediodía`
  const onError = vi.fn(), registrados = () => (esTurno ? H.crear : H.crearDia).mock.calls
  const montar = async () => {
    onError.mockClear(); refrescar.mockClear(); pregunta.mockReturnValue(true); H.crear.mockResolvedValue(pago)
    render(esTurno ? turnoCon([], onError) : <CashCierre onRefresh={() => {}} openSession={null} fechaInicial={AYER} />)
    await abrirSeccion()
  }
  const dice = async (t: RegExp) => { if (esTurno) await waitFor(() => expect(onError.mock.calls.at(-1)?.[0]).toMatch(t)); else await screen.findByText(t) }
  const lecturasDeMovs = async () => vi.mocked((await import('../../shared/api/cash')).getAllCashMovements).mock.calls.length

  it('propinas bien leídas y movimientos de una copia sin el pago: no registra, lo dice y relee todo', async () => {
    H.leer.mockResolvedValue(deAyer()); H.enServidor = [{ description: DESC, status: 'aprobado' }]
    await montar(); const antes = await lecturasDeMovs(), props = H.leer.mock.calls.length
    fireEvent.click(boton(b))
    await dice(/ya estaba registrada en Caja/)
    expect(registrados()).toHaveLength(0)
    expect(H.preguntar).toHaveBeenCalledWith('t1', DESC)
    if (esTurno) expect(refrescar).toHaveBeenCalledTimes(1); else expect(await lecturasDeMovs()).toBe(antes + 1)
    await waitFor(() => expect(H.leer.mock.calls.length).toBe(props + 2))   // la comprobación y la relectura
  })
  it('pago hecho, copia vieja y «Reintentar»: relee también los movimientos, y aunque sigan viejos no paga dos veces', async () => {
    H.leer.mockRejectedValueOnce(new Error('x')).mockResolvedValue(deAyer()); H.enServidor = [{ description: DESC, status: 'aprobado' }]
    onError.mockClear(); refrescar.mockClear(); pregunta.mockReturnValue(true)
    render(esTurno ? turnoCon([], onError) : <CashCierre onRefresh={() => {}} openSession={null} fechaInicial={AYER} />)
    await screen.findByText(NO_SE_LEYO); const antes = await lecturasDeMovs()
    reintentar()
    if (esTurno) expect(refrescar).toHaveBeenCalledTimes(1); else await waitFor(async () => expect(await lecturasDeMovs()).toBe(antes + 1))
    await abrirSeccion(); await waitFor(() => expect(boton(b).disabled).toBe(false))
    fireEvent.click(boton(b)); await dice(/ya estaba registrada/)
    expect(registrados()).toHaveLength(0)
  })
  it.each([['cambió', deAyer(47000), /cambió de ₡\s?45\.000 a ₡\s?47\.000/], ['ya no queda nada', [], /ya no tiene nada por pagar/]])('el monto %s: no registra, dice cuánto y relee', async (_n, hoy, texto_) => {
    H.leer.mockResolvedValueOnce(deAyer()).mockResolvedValue(hoy)
    await montar(); fireEvent.click(boton(b)); await dice(texto_)
    expect(registrados()).toHaveLength(0)
    await waitFor(() => expect(H.leer).toHaveBeenCalledTimes(3))
  })
  it.each([['falla', () => Promise.reject(new Error('sin red'))], ['no contesta', colgada]])('el servidor %s: no registra y lo dice', async (_n, r_) => {
    H.leer.mockResolvedValue(deAyer()); await montar()
    TOPE_PROPINAS.ms = 50; H.preguntar.mockImplementation(r_)
    fireEvent.click(boton(b)); await dice(/no se pudo comprobar con el servidor/)
    expect(registrados()).toHaveLength(0)
    await waitFor(() => expect(boton(b).disabled).toBe(false))
    H.preguntar.mockResolvedValue('libre'); fireEvent.click(boton(b))   // el candado se soltó: volver a tocar registra
    await waitFor(() => expect(registrados()).toHaveLength(1))
  })
  it('el turno de propinas se borró: lo dice (no culpa a la señal) y relee', async () => {
    H.leer.mockResolvedValue(deAyer()); H.preguntar.mockResolvedValue('sin_turno'); await montar()
    fireEvent.click(boton(b)); await dice(/Ese turno de propinas ya no existe/)
    expect(registrados()).toHaveLength(0); await waitFor(() => expect(H.leer).toHaveBeenCalledTimes(3))
  })
  it.each([[45000.004, 1], [45000.006, 0]])('monto %s contra 45.000: menos de medio céntimo no es un cambio', async (hoy, n) => {
    H.leer.mockResolvedValueOnce(deAyer()).mockResolvedValue(deAyer(hoy)); await montar(); fireEvent.click(boton(b))
    if (n) await waitFor(() => expect(registrados()).toHaveLength(1)); else await dice(/el monto cambió/)
    expect(registrados()).toHaveLength(n)
  })
  it('limpio: registra UNA vez, con los mismos campos de siempre', async () => {
    H.leer.mockResolvedValue(deAyer()); await montar(); fireEvent.click(boton(b))
    await waitFor(() => expect(registrados()).toHaveLength(1))
    const forma = { created_by: 'u1', movement_type: 'egreso_personal', amount_crc: 45000, amount_usd: 0, currency: 'CRC', description: DESC, subcategory: 'Propinas por turno',
      method: 'Efectivo', caja_origen: 'Registradora', shift: 'Mediodía', status }
    expect(registrados()[0]).toEqual([esTurno ? { ...forma, session_id: 's1', exchange_rate: null } : { ...forma, fecha: AYER }])
    expect(onError).not.toHaveBeenCalled()
  })
  it('doble toque: una pregunta, una comprobación, un registro', async () => {
    H.leer.mockResolvedValue(deAyer()); await montar()
    const el = boton(b), k = Object.keys(el).find(x => x.startsWith('__reactProps'))!
    const tocar = (el as unknown as Record<string, { onClick: () => void }>)[k].onClick
    act(() => { tocar(); tocar() })
    await waitFor(() => expect(registrados()).toHaveLength(1))
    await act(async () => { await new Promise(r_ => setTimeout(r_, 30)) })
    expect(registrados()).toHaveLength(1); expect(H.preguntar).toHaveBeenCalledTimes(1); expect(pregunta).toHaveBeenCalledTimes(1)
  })
  it('un pago anterior rechazado no impide pagar', async () => {
    H.leer.mockResolvedValue(deAyer()); H.enServidor = [{ description: DESC, status: 'rechazado' }]
    await montar(); fireEvent.click(boton(b))
    await waitFor(() => expect(registrados()).toHaveLength(1))
  })
})

// ── Mientras se registra una propina no se sella ni se cierra (quedaría cerrado sin ese pago) ──
const tocarIgual = (b: HTMLButtonElement) => forzar(b)
describe('sellar durante el registro', () => {
  const parcialAyer = { id: 'c1', session_date: AYER, tipo: 'parcial_mediodia', manager: 'x', vm_crc: 0, vm_usd: 0, ef_real_m_crc: 0, propinas_m_crc: 0, tipo_cambio: 600 }
  const montos = () => [...document.querySelectorAll<HTMLInputElement>('.cierre-monto input')]
  const fases = {
    Mediodía: { boton: async () => { fireEvent.change(montos()[0], { target: { value: '300000' } }); return screen.getByText(/sellar Fase 1/).closest('button') as HTMLButtonElement }, sella: () => H.parcial },
    Noche: { boton: async () => {
      fireEvent.change(montos()[0], { target: { value: '300000' } }); fireEvent.click(screen.getByRole('button', { name: 'Sin novedades' }))
      fireEvent.change(montos()[7], { target: { value: '300000' } }); fireEvent.click(screen.getByText(/Revisar resumen y cerrar el día/))
      return (await screen.findByText(/CONFIRMAR CIERRE DEL DÍA/)) as HTMLButtonElement }, sella: () => H.cerrar },
  }
  const abrir = async (f: keyof typeof fases) => {
    H.cierres = f === 'Noche' ? [parcialAyer] : []; H.sesiones = [{ id: 's', session_date: AYER, status: 'closed', shift_type: 'Día', cajero_name: 'x' }]
    pregunta.mockReturnValue(true); H.leer.mockResolvedValue(deAyer())
    render(<CashCierre onRefresh={() => {}} openSession={null} fechaInicial={AYER} />); await abrirSeccion()
    return fases[f].boton()
  }
  const pagar = () => fireEvent.click(boton(/Pagar ahora/))
  it.each(['Mediodía', 'Noche'] as const)('%s: deshabilitado mientras registra, y ni forzándolo sella; al fallar se habilita', async f => {
    const b = await abrir(f); expect(b.disabled).toBe(false)
    let no = (() => {}) as (e: unknown) => void
    H.preguntar.mockImplementation(() => new Promise((_, r_) => { no = r_ }))
    pagar(); expect(b.disabled).toBe(true)
    tocarIgual(b); await screen.findByText(/Se está registrando una propina/)
    expect(fases[f].sella()).not.toHaveBeenCalled()
    await act(async () => { no(new Error('x')) })
    await waitFor(() => expect(document.querySelector('.cierre-tab')!.textContent).toContain('no se pudo comprobar'))
    const otra = f === 'Mediodía' ? b : await fases[f].boton()
    expect(otra.disabled).toBe(false); fireEvent.click(otra)
    await waitFor(() => expect(fases[f].sella()).toHaveBeenCalledTimes(1))
  })
  it.each([['bien', async () => 'libre' as const], ['no contesta', colgada]])('el Mediodía se habilita al terminar: %s', async (_n, r_) => {
    const b = await abrir('Mediodía'); TOPE_PROPINAS.ms = 60; H.preguntar.mockImplementation(r_)
    pagar(); expect(b.disabled).toBe(true)
    await waitFor(() => expect((screen.getByText(/sellar Fase 1/).closest('button') as HTMLButtonElement).disabled).toBe(false))
  })
  it('Caja Diaria: tampoco se cierra el turno', async () => {
    const { closeCashSession } = await import('../../shared/api/cash'), onError = vi.fn()
    pregunta.mockReturnValue(true); H.leer.mockResolvedValue(deAyer())
    render(turnoCon([], onError)); await abrirSeccion()
    fireEvent.click(await screen.findByRole('button', { name: /VER RESUMEN/ }))
    const b = await screen.findByRole('button', { name: /Confirmar y cerrar turno/ }) as HTMLButtonElement
    expect(b.disabled).toBe(false)
    H.preguntar.mockImplementation(colgada); TOPE_PROPINAS.ms = 150
    const pagarB = screen.queryByRole('button', { name: /Pagar ahora/ })
    if (!pagarB) throw new Error('la sección de propinas no está a la vista')
    fireEvent.click(pagarB)
    expect(b.disabled).toBe(true); tocarIgual(b)
    expect(onError.mock.calls.at(-1)?.[0]).toContain('Se está registrando')
    expect(closeCashSession).not.toHaveBeenCalled()
    await waitFor(() => expect(b.disabled).toBe(false))
  })
})
