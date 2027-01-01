// Un pago cargado el 1-ene en la caja del 31-dic cuenta el 31 en todo lo que arma el día (el sagrado, sin tocar).
import { it, expect } from 'vitest'
import { diaCRDe } from './pagoRepetido'
import { diasPendientesDeCierre, POZO_CORTE } from './cierrePozo'
import type { CashMovement, CashSession } from '../../shared/types/database'

const ses = { id: 's31', session_date: '2026-12-31', status: 'closed' } as unknown as CashSession
const mov = { id: 'm1', session_id: 's31', created_at: '2027-01-01T18:30:00Z', movement_type: 'egreso_mercaderia', amount_crc: 9000, amount_usd: 0,
  caja_origen: 'Caja Proveedores', method: 'Efectivo', status: 'aprobado', description: 'pago' } as unknown as CashMovement

it('aviso de pago repetido: día del turno', () => expect(diaCRDe(mov, [ses])).toBe('2026-12-31'))
it('el pozo lo cuenta el 31: el 31 queda pendiente de cierre, no el 1', () => {
  const d = diasPendientesDeCierre({ fecha: '2027-01-02', corte: POZO_CORTE, cierres: [], movements: [mov], sessions: [ses] })
  expect(d.map(x => x.fecha)).toEqual(['2026-12-31'])
})
