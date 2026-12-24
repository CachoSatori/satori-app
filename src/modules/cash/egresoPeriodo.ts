// (E11) UNA regla para «¿este movimiento suma en los egresos?», compartida por Movimientos y Resumen. Un rechazado no se
// pagó: no suma. El asiento de apertura no es un gasto del negocio (ver CashMovimientos).
import type { CashMovement, MovementType } from '../../shared/types/database'
import { isEgreso } from './cashUtils'
import { SUBCAT_APERTURA_POZO } from './cierrePozo'

export const isAperturaAjuste = (m: CashMovement): boolean =>
  /ajuste apertura/i.test(m.subcategory || '') || /ajuste apertura/i.test(m.description || '')
  || m.subcategory === SUBCAT_APERTURA_POZO

export const sumaEnEgresos = (m: CashMovement): boolean =>
  isEgreso(m.movement_type as MovementType) && m.status !== 'rechazado' && !isAperturaAjuste(m)

export const totalEgresos = (movs: CashMovement[]): number =>
  movs.filter(sumaEnEgresos).reduce((s, m) => s + m.amount_crc, 0)
