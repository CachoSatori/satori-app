// @vitest-environment happy-dom
// (E11) Un rechazado no suma en «Egresos», y Movimientos y Resumen dan el mismo egreso (también con pagos sin turno).
import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react'
import type { CashMovement, CashSession } from '../../shared/types/database'
import { fi } from './cashUtils'

vi.mock('../../shared/api/cash', () => ({ getCierresDia: async () => [], updateCashMovement: vi.fn(), deleteCashMovement: vi.fn(), createDayMovement: vi.fn() }))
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
import { SUBCAT_APERTURA_POZO } from './cierrePozo'

const ses = [{ id: 's1', session_date: '2026-08-10', shift_type: 'Noche', status: 'open' }] as unknown as CashSession[]
const mov = (id: string, crc: number, o: Partial<CashMovement> = {}) => ({
  id, session_id: 's1', movement_type: 'egreso_mercaderia', amount_crc: crc, amount_usd: 0, status: 'aprobado', description: id,
  subcategory: '', method: 'Efectivo', shift: '', caja_origen: 'Caja Proveedores', created_at: '2026-08-11T01:00:00Z', ...o,
}) as unknown as CashMovement
const tarjeta = (label: string) => screen.getByText(label).parentElement!.querySelector('.cd-saldo-val')!.textContent

describe('egresos', () => {
  const conTurno = [mov('pagado', 10000), mov('pendiente', 2000, { status: 'pendiente' }), mov('rechazado', 700, { status: 'rechazado' })]

  it('el rechazado queda fuera del total y la fila dice «Rechazado»; Resumen da lo mismo', async () => {
    render(<CashMovimientos movements={conTurno} sessions={ses} onRefresh={vi.fn()} />)
    expect(tarjeta('Egresos (período)')).toBe(fi(12000))
    expect(screen.getAllByDisplayValue('Rechazado')).toHaveLength(1)
    await waitFor(() => expect(document.querySelector('.cd-tbl-footer')!.textContent).toContain(fi(-12000)))
    cleanup()
    render(<CashResumen movements={conTurno} sessions={ses} />)
    expect(tarjeta('Total Egresos')).toBe(fi(12000))
    expect(screen.queryByTestId('egreso-con-sin-turno')).toBeNull()
  })

  it('con un pago sin turno, Resumen muestra al lado el mismo egreso que Movimientos', () => {
    const movs = [...conTurno, mov('banco', 5000, { session_id: null, method: 'Transferencia' }), mov('banco-no', 300, { session_id: null, status: 'rechazado' })]
    render(<CashMovimientos movements={movs} sessions={ses} onRefresh={vi.fn()} />)
    expect(tarjeta('Egresos (período)')).toBe(fi(17000))
    cleanup()
    render(<CashResumen movements={movs} sessions={ses} />)
    expect(tarjeta('Total Egresos')).toBe(fi(12000))
    expect(screen.getByTestId('egreso-con-sin-turno').textContent).toContain(fi(17000))
  })

  it('la apertura del pozo no es un gasto: no suma en ninguna de las dos', () => {
    const movs = [...conTurno, mov('apertura', 90000, { subcategory: SUBCAT_APERTURA_POZO, session_id: null, movement_type: 'egreso_operativo' })]
    render(<CashMovimientos movements={movs} sessions={ses} onRefresh={vi.fn()} />)
    expect(tarjeta('Egresos (período)')).toBe(fi(12000))
    cleanup()
    render(<CashResumen movements={movs} sessions={ses} />)
    expect(screen.queryByTestId('egreso-con-sin-turno')).toBeNull()
  })

  it('el CSV dice «Rechazado», no «Pagado»', async () => {
    let csv: Blob | null = null
    vi.spyOn(URL, 'createObjectURL').mockImplementation(b => { csv = b as Blob; return 'blob:x' })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    render(<CashMovimientos movements={conTurno} sessions={ses} onRefresh={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '⬇ CSV' }))
    const filas = (await csv!.text()).split('\n')
    const estadoDe = (desc: string) => filas.find(f => f.includes(`"${desc}"`))!.split(',')[9]
    expect(['pagado', 'pendiente', 'rechazado'].map(estadoDe)).toEqual(['"Pagado"', '"Pendiente"', '"Rechazado"'])
    vi.restoreAllMocks()
  })

  it('un rechazado no pasa a «Pagado» en un toque: la fila solo ofrece volver a «Pendiente»', () => {
    render(<CashMovimientos movements={conTurno} sessions={ses} onRefresh={vi.fn()} />)
    const opciones = (v: string) => [...(screen.getByDisplayValue(v) as HTMLSelectElement).options].filter(o => !o.disabled).map(o => o.text)
    expect(opciones('Rechazado')).toEqual(['Pendiente'])
    expect(opciones('Pendiente')).toEqual(['Pagado', 'Pendiente'])
  })
})
