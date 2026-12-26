// Solo pruebas: el movimiento que crea la mig 318 al corregir una propina de un día cerrado, leído del .sql para que no se
// desparejen. Todo ficticio.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CashMovement } from '../../shared/types/database'

export const SQL318 = readFileSync(join(process.cwd(), 'supabase/migrations/318_propina_corregir_dia_cerrado.sql'), 'utf8')
export const SUBCATEGORIA_318 = /' \(devuelto en efectivo\)' end,\s+'([^']+)'/.exec(SQL318)![1]

/** diferencia > 0 = se paga; < 0 = la devolvieron. Las mismas ramas del insert de la 318. */
export const ajuste318 = (diferencia: number, medio: 'efectivo' | 'transferencia', o: { created_at: string; session_id?: string | null }): CashMovement => ({
  id: `aj-${diferencia}-${medio}`, session_id: o.session_id ?? null, created_at: o.created_at,
  movement_type: diferencia > 0 ? 'egreso_personal' : 'ingreso', amount_crc: Math.abs(diferencia), amount_usd: 0, currency: 'CRC',
  description: `Ajuste de propina del 2026-12-20 Noche${diferencia > 0 ? ' (se paga la diferencia)' : ' (devuelto en efectivo)'}`,
  subcategory: SUBCATEGORIA_318, account_id: null, shift: '',
  method: medio === 'transferencia' ? 'Transferencia' : 'Efectivo', caja_origen: medio === 'transferencia' ? 'Banco' : 'Registradora',
  status: medio === 'transferencia' ? 'pendiente' : 'aprobado',
}) as unknown as CashMovement
