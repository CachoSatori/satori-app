// @vitest-environment happy-dom
// (24-dic) Resumen cuenta TODO por fecha y da lo mismo que Movimientos, mes a mes. Antes sumaba solo lo que tenía turno y las
// ventas del Cierre del día (sin turno) quedaban afuera. Todos los montos son inventados.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import type { CashMovement, CashSession, CreditApplication } from '../../shared/types/database'
import { fi, fd } from './cashUtils'

const api = vi.hoisted(() => ({ cierres: vi.fn(async () => [] as unknown[]) }))
vi.mock('../../shared/api/cash', () => ({ getCierresDia: api.cierres, updateCashMovement: vi.fn(), deleteCashMovement: vi.fn(), createDayMovement: vi.fn() }))
vi.mock('../../shared/api/finance', () => ({ getFinanceAccounts: async () => [] }))
vi.mock('../../shared/api/documents', () => ({ listDocsForMovements: async () => [] }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u', role: 'owner' } }) }))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => async () => ({ ok: true }) }))
vi.mock('./deletionNote', () => ({ useDeletionNote: () => async () => 'n' }))
vi.mock('../../shared/FacturaVerify', () => ({ default: () => null }))
vi.mock('../../shared/FacturaThumbs', () => ({ default: () => null }))
vi.mock('../../shared/api/facturas', () => ({ movementAttachments: () => [] }))
import CashMovimientos from './CashMovimientos'
import CashResumen from './CashResumen'
import { cuentaPeriodo, sumar } from './periodoCaja'
import { SUBCAT_APERTURA_POZO } from './cierrePozo'

const turno = (id: string, fecha: string, o: Partial<CashSession> = {}) =>
  ({ id, session_date: fecha, shift_type: 'Día', status: 'closed', cajero_name: 'Persona de prueba', ...o }) as unknown as CashSession
const mov = (id: string, crc: number, o: Partial<CashMovement> = {}) => ({
  id, session_id: null, movement_type: 'egreso_mercaderia', amount_crc: crc, amount_usd: 0, status: 'aprobado', description: id,
  subcategory: '', method: 'Efectivo', shift: '', caja_origen: 'Caja Fuerte', created_at: '2026-08-10T18:00:00Z', ...o,
}) as unknown as CashMovement
const venta = (id: string, dia: string, crc: number, creado: string, usd = 0) => mov(id, crc, {
  movement_type: 'ingreso', subcategory: 'Ventas cierre', description: `Ventas efectivo Noche ${dia}`, created_at: creado, amount_usd: usd })

const tarjeta = (label: string) => screen.getByText(label).parentElement!
const valor = (label: string) => tarjeta(label).querySelector('.cd-saldo-val')!.textContent
const ultimoDia = (ym: string) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5), 0)).toISOString().slice(0, 10)

/** Lo que muestra cada pantalla para el mes, leído de sus tarjetas (Movimientos con Desde/Hasta del mes). */
function enMovimientos(movs: CashMovement[], ses: CashSession[], ym: string) {
  render(<CashMovimientos movements={movs} sessions={ses} onRefresh={vi.fn()} />)
  fireEvent.change(screen.getByLabelText('Desde'), { target: { value: `${ym}-01` } })
  fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: ultimoDia(ym) } })
  const pie = document.querySelector('.cd-tbl-footer td.r')
  const r = { ing: valor('Ingresos (período)'), egr: valor('Egresos (período)'), neto: pie?.textContent ?? '+₡0' }
  cleanup()
  return r
}
function abrirResumen(movs: CashMovement[], ses: CashSession[], ym?: string, applications: CreditApplication[] = []) {
  render(<CashResumen movements={movs} sessions={ses} applications={applications} />)
  if (ym) fireEvent.change(screen.getByRole('combobox'), { target: { value: ym } })
}
function enResumen(movs: CashMovement[], ses: CashSession[], ym: string) {
  abrirResumen(movs, ses, ym)
  const r = { ing: valor('Total Ingresos'), egr: valor('Total Egresos'), neto: valor('Resultado') }
  cleanup()
  return r
}

beforeEach(() => {
  api.cierres.mockReset().mockResolvedValue([])
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-01T05:30:00Z') })   // 30-sep 23:30 en Costa Rica
})
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('Resumen = Movimientos, por fecha', () => {
  const ses = [turno('a1', '2026-08-10'), turno('s1', '2026-09-10')]
  const movs = [
    venta('v-ago', '2026-08-10', 500000, '2026-08-11T03:00:00Z'),
    mov('con-turno', 40000, { session_id: 'a1' }),
    mov('sin-turno', 15000, { created_at: '2026-08-12T18:00:00Z', movement_type: 'egreso_personal' }),
    mov('pendiente', 7000, { session_id: 'a1', status: 'pendiente', method: 'Transferencia' }),
    mov('rechazado', 900, { session_id: 'a1', status: 'rechazado' }),
    mov('ingreso-rechazado', 1100, { movement_type: 'ingreso', status: 'rechazado' }),
    mov('ajuste', 2500, { movement_type: 'egreso_operativo', subcategory: 'Ajuste de cierre', description: 'Ajuste de cierre 2026-08-10 · Faltante · x' }),
    mov('retiro', 300000, { movement_type: 'traspaso', subcategory: 'Caja Fuerte → Banco', description: 'Retiro dueños a banco 2026-08-10' }),
    mov('apertura', 700000, { movement_type: 'ingreso', subcategory: SUBCAT_APERTURA_POZO }),
    venta('v-set', '2026-09-10', 300000, '2026-09-11T03:00:00Z'),
    mov('gasto-set', 20000, { session_id: 's1' }),
  ]

  it('las ventas del Cierre del día (sin turno) entran, y las dos pantallas dan lo mismo', () => {
    expect(enResumen(movs, ses, '2026-08')).toEqual({ ing: fi(500000), egr: fi(64500), neto: `+${fi(435500)}` })
    expect(enResumen(movs, ses, '2026-08')).toEqual(enMovimientos(movs, ses, '2026-08'))
    expect(enResumen(movs, ses, '2026-09')).toEqual(enMovimientos(movs, ses, '2026-09'))
  })

  it('la tendencia mensual usa la misma cuenta', () => {
    abrirResumen(movs, ses)
    const fila = screen.getByText('Ago 2026', { selector: 'td' }).parentElement!
    expect([...fila.querySelectorAll('td')].map(td => td.textContent)).toEqual(['Ago 2026', fi(500000), fi(64500), `+${fi(435500)}`])
  })

  it('un mes que solo tiene movimientos sin turno igual se puede elegir', () => {
    expect(enResumen([...movs, mov('jul', 1234, { created_at: '2026-07-15T18:00:00Z' })], ses, '2026-07').egr).toBe(fi(1234))
  })

  it('el orden de las filas no cambia el total (Movimientos ordena por fecha; Resumen, no)', () => {
    const conCentimos = [40.47, 224.32, 7090.12, 1243.59].map((n, i) => mov(`c${i}`, n))
    expect(sumar(conCentimos)).toEqual({ crc: 8598.5, usd: 0 })
    expect(sumar([...conCentimos].reverse())).toEqual({ crc: 8598.5, usd: 0 })   // sin redondear al céntimo: 8598.499999999998 → ₡1 menos
  })

  it('lo que no suma se ve aparte, y los pendientes dicen que ya están sumados', () => {
    abrirResumen(movs, ses, '2026-08')
    const no = screen.getByTestId('no-suman').textContent!
    expect(no).toContain(`Apertura de caja (1)${fi(700000)}`)
    expect(no).toContain(`Traspaso · Caja Fuerte → Banco (1)${fi(300000)}`)
    expect(no).toContain(`Rechazados (2)${fi(2000)}`)
    expect(tarjeta('Pendientes').textContent).toBe(`Pendientes${fi(7000)}1 pago, ya sumado en los totales`)
    expect(screen.getByTestId('que-es-resultado').textContent).toMatch(/no es la utilidad del negocio/)
  })

  it('«Pendientes» es solo del mes elegido', () => {
    const con = [...movs, mov('pend-set', 4000, { session_id: 's1', status: 'pendiente', method: 'Transferencia' })]
    abrirResumen(con, ses, '2026-08')
    expect(tarjeta('Pendientes').textContent).toContain(`${fi(7000)}1 pago,`)
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '2026-09' } })
    expect(tarjeta('Pendientes').textContent).toContain(`${fi(4000)}1 pago,`)
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'all' } })
    expect(tarjeta('Pendientes').textContent).toContain(`${fi(11000)}2 pagos,`)
  })

  it('las categorías suman el total, también con ₡ negativos y dólares (vuelto en colones de un cobro en dólares)', () => {
    const conUsd = [venta('v1', '2026-08-10', 100000, '2026-08-11T03:00:00Z'), venta('v2', '2026-08-11', -8000, '2026-08-12T03:00:00Z', 50),
      mov('aceite', 5000, { movement_type: 'ingreso', subcategory: 'Ingreso adicional' }), mov('socios', 0, { movement_type: 'egreso_socios', amount_usd: 20 })]
    abrirResumen(conUsd, ses, '2026-08')
    expect(valor('Total Ingresos')).toBe(fi(97000))
    expect(tarjeta('Total Ingresos').textContent).toContain(`${fd(50)} aparte`)
    expect(tarjeta('Total Egresos').textContent).toContain(`${fd(20)} aparte`)
    expect(tarjeta('Resultado').textContent).toContain(`+${fd(30)} aparte`)
    // Los dólares nunca entran en el ₡: ni en la tarjeta, ni en el pie, ni en la tendencia.
    expect(valor('Resultado')).toBe(`+${fi(97000)}`)
    expect(screen.getByText('RESULTADO NETO').parentElement!.textContent).toBe(`RESULTADO NETO+${fi(97000)} · +${fd(30)}`)
    expect([...screen.getByText('Ago 2026', { selector: 'td' }).parentElement!.querySelectorAll('td')].map(td => td.textContent)).toEqual(['Ago 2026', fi(97000), '₡0', `+${fi(97000)}`])
    expect(screen.getByText('Ventas cierre').parentElement!.textContent).toContain(`${fi(92000)} · ${fd(50)}`)
    expect(screen.getByText('Ingreso adicional').parentElement!.textContent).toContain(fi(5000))
  })

  it('el saldo a favor se dice y no cambia el total (Movimientos suma la factura entera)', () => {
    const app = (id: string, mId: string, monto: number, reversed = false) => ({ id, credit_id: 'k', applied_to_movement_id: mId, amount_applied: monto, reversed }) as unknown as CreditApplication
    abrirResumen(movs, ses, '2026-08', [app('1', 'con-turno', 6000), app('2', 'con-turno', 999, true), app('3', 'gasto-set', 777), app('4', 'rechazado', 500)])   // ni revertido, ni de otro mes, ni de un rechazado
    expect(screen.getByTestId('con-saldo-a-favor').textContent).toContain(fi(6000))
    expect(valor('Total Egresos')).toBe(fi(64500))
  })
})

describe('el cierre sellado pasada la medianoche', () => {
  const ses = [turno('a31', '2026-08-31'), turno('s30', '2026-09-30')]
  // 31-ago sellado a la 01:16 del 1-sep; 30-sep sellado a las 23:20 (05:20 UTC del 1-oct).
  const movs = [venta('madrugada', '2026-08-31', 80000, '2026-09-01T07:16:00Z'), venta('a-tiempo', '2026-09-30', 60000, '2026-10-01T05:20:00Z'),
    mov('gasto-31', 1000, { session_id: 'a31', created_at: '2026-09-01T06:30:00Z' })]

  it('cuenta en el mismo mes que en Movimientos (hora de Costa Rica) y lo dice en los dos meses', () => {
    expect(enResumen(movs, ses, '2026-08')).toEqual({ ing: '₡0', egr: fi(1000), neto: fi(-1000) })
    expect(enResumen(movs, ses, '2026-09').ing).toBe(fi(140000))
    for (const ym of ['2026-08', '2026-09']) {
      expect(enResumen(movs, ses, ym)).toEqual(enMovimientos(movs, ses, ym))
      abrirResumen(movs, ses, ym)
      expect(screen.getAllByTestId('cierre-corrido').map(e => e.textContent)).toEqual(
        ['El cierre del 31/08/2026 se selló en Sep 2026: sus ventas cuentan en ese mes, igual que en Movimientos.'])
      cleanup()
    }
    abrirResumen(movs, ses)
    expect(screen.queryByTestId('cierre-corrido')).toBeNull()
  })
})

describe('aviso de propinas restadas dos veces (cierres del 28-jun al 21-jul)', () => {
  const avisa = (movs: CashMovement[], ym?: string) => {
    abrirResumen(movs, [], ym)
    const t = screen.queryByTestId('ventas-sin-propinas')?.textContent ?? null
    cleanup()
    return t
  }

  it('como en prod: junio, con cierres del 1 al 6 completos, no avisa; julio sí, por los del 28 y 29-jun sellados el 6-jul', () => {
    const movs = [venta('3-jun', '2026-06-03', 50000, '2026-06-09T18:00:00Z'), venta('28-jun', '2026-06-28', 40000, '2026-07-06T19:15:00Z')]
    expect(avisa(movs, '2026-06')).toBeNull()
    expect(avisa(movs, '2026-07')).toMatch(/Del 28\/06 al 21\/07\/2026 .* se restan dos veces/)
    expect(avisa(movs)).not.toBeNull()
  })

  it('manda el día del cierre, no el del sello, y desde el 22-jul no avisa', () => {
    expect(avisa([venta('v', '2026-06-27', 1000, '2026-07-06T19:15:00Z')])).toBeNull()
    expect(avisa([venta('v', '2026-07-21', 1000, '2026-07-23T18:00:00Z')])).not.toBeNull()
    expect(avisa([venta('v', '2026-07-22', 1000, '2026-07-23T04:00:00Z')])).toBeNull()
  })
})

describe('lo que sigue por turno', () => {
  const ses = [turno('a31', '2026-08-31')]
  const cierre = (fecha: string, dif: number, local = 'santa-teresa') => ({ id: fecha + local, session_date: fecha, tipo: 'completo', diferencia_crc: dif, location_id: local })
  const movs = [venta('v', '2026-08-31', 80000, '2026-09-01T07:16:00Z'), mov('t', 1000, { session_id: 'a31' }), mov('r', 50, { session_id: 'a31', status: 'rechazado' })]

  it('«Turnos cerrados» y los sobrantes van por la fecha del turno, y los cierres de otro local no se mezclan', async () => {
    api.cierres.mockResolvedValue([cierre('2026-08-31', -3000), cierre('2026-08-31', 9999, 'otro-local')])
    abrirResumen(movs, ses, '2026-08')
    await waitFor(() => expect(screen.getByText(/SOBRANTES \/ FALTANTES DEL CIERRE \(1\)/)).toBeTruthy())
    const t = screen.getByText('TURNOS CERRADOS (1)').parentElement!.textContent!
    expect(t).toContain(`+${fi(0)}-${fi(1000)}`)
  })

  it('la lista de cierres dice lo mismo que el Inicio, con los dólares, y los contadores también', async () => {
    const c = (session_date: string, diferencia_crc: number, ajuste_tipo = '') => ({ session_date, tipo: 'completo', diferencia_crc, ajuste_tipo, ajuste_motivo: 'x', location_id: 'santa-teresa' })
    api.cierres.mockResolvedValue([c('2026-08-10', 100, 'Faltante'), c('2026-08-11', -3000, 'Faltante'), c('2026-08-12', 80)])
    abrirResumen([...movs, mov('usd', 0, { movement_type: 'egreso_operativo', amount_usd: 20, subcategory: 'Ajuste de cierre', description: 'Ajuste de cierre 2026-08-10 · Faltante · x' })], ses, '2026-08')
    const fila = async (d: string) => (await screen.findByTestId(`cierre-${d}`)).textContent
    expect([await fila('2026-08-10'), await fila('2026-08-11'), await fila('2026-08-12')]).toEqual(
      ['2026-08-10Faltaron $ 20,00Faltante · x', '2026-08-11Faltaron ₡3.000Faltante · x', '2026-08-12✓ Cuadró—'])
    expect(screen.getByText(/Cuadraron:/).textContent).toBe('✓ Cuadraron: 1'); expect(screen.getByText(/Con diferencia:/).textContent).toBe('Con diferencia: 2')
  })

  it('sin señal, los cierres que no se pudieron leer se dicen (antes el bloque desaparecía callado)', async () => {
    api.cierres.mockRejectedValue(new Error('Failed to fetch'))
    abrirResumen(movs, ses, '2026-08')
    expect(await screen.findByText(/No se pudieron leer los cierres del día/)).toBeTruthy()
    expect(valor('Total Egresos')).toBe(fi(1000))
  })
})

describe('volumen de un año (3.300 movimientos, 330 turnos)', () => {
  // Forma de producción: 1 de cada 8 sin turno, sellados de madrugada, dólares, pendientes, rechazados, traspasos y nulos viejos.
  const dia = (n: number) => new Date(Date.UTC(2026, 0, 1 + (n % 270))).toISOString().slice(0, 10)
  const ses = Array.from({ length: 330 }, (_, i) => turno(`t${i}`, dia(i)))
  const tipos = ['egreso_mercaderia', 'egreso_personal', 'egreso_operativo', 'egreso_socios', 'ingreso', 'traspaso'] as const
  const movs = Array.from({ length: 3300 }, (_, i) => {
    const d = dia(i * 7), sin = i % 8 === 0
    return mov(`m${i}`, (i * 37) % 9000 + 0.25 * (i % 4) - (i % 60 === 0 ? 9500 : 0), {
      session_id: sin ? null : `t${(i * 7) % 270}`, movement_type: tipos[i % 6], amount_usd: i % 11 === 0 ? i % 90 : 0,
      status: i % 40 === 0 ? 'rechazado' : i % 25 === 0 ? 'pendiente' : 'aprobado',
      subcategory: (i % 9 === 0 ? null : i % 50 === 0 ? SUBCAT_APERTURA_POZO : 'Categoría de prueba') as string,
      created_at: `${d}T0${i % 9}:15:00Z`,
    })
  })

  it('mes a mes, la cuenta es la de sumar a mano por fecha de Costa Rica', () => {
    const fechaTurno = new Map(ses.map(s => [s.id, s.session_date]))
    const mesDe = (m: CashMovement) => (fechaTurno.get(m.session_id ?? '')
      ?? new Date(new Date(m.created_at).getTime() - 6 * 3600_000).toISOString().slice(0, 10)).slice(0, 7)   // CR = UTC−6 todo el año
    const meses = [...new Set(movs.map(mesDe))].sort()
    expect(meses.length).toBeGreaterThan(8)
    render(<CashResumen movements={movs} sessions={ses} />)
    for (const ym of meses) {
      let ing = 0, egr = 0
      for (const m of movs) {
        if (mesDe(m) !== ym || m.status === 'rechazado' || m.subcategory === SUBCAT_APERTURA_POZO) continue
        if (m.movement_type === 'ingreso') ing += m.amount_crc
        else if (m.movement_type.startsWith('egreso')) egr += m.amount_crc
      }
      fireEvent.change(screen.getByRole('combobox'), { target: { value: ym } })
      expect([ym, valor('Total Ingresos'), valor('Total Egresos')]).toEqual([ym, fi(ing), fi(egr)])
    }
    // «Todos los meses» es la suma de los meses: nada se cuenta dos veces ni queda afuera.
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'all' } })
    const todo = cuentaPeriodo(movs)
    expect(valor('Resultado')).toBe(`${todo.resultado.crc >= 0 ? '+' : ''}${fi(todo.resultado.crc)}`)
  })
})
