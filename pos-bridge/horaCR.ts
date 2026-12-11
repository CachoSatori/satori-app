// ── pos-bridge · hora de pared del PoS → instante con zona ───────────────────────
// Archivo aparte (sin SQL ni driver) para que la usen `consulta.ts` y `consultaAgente.ts` sin importarse entre sí.

import { texto } from '../src/shared/ndf/mapTicket.ts'
import { conOffsetCR } from '../src/shared/ndf/ingestNdf.ts'

/** Lo que produce `CONVERT(varchar(19), <datetime>, 120)`: el naive completo. */
export const NAIVE_120 = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/

/**
 * Un `datetime` del PoS leído como texto estilo 120 (hora de pared de Costa Rica, sin zona) → el MISMO instante con la
 * zona explícita (`conOffsetCR`), o `null`. No mueve la hora: solo dice en qué zona estaba.
 *
 * Exige el naive completo y una fecha que exista: '0000-00-00 00:00:00' o '2026-02-31 10:00:00' darían null (JS rueda el
 * 31 de febrero al 3 de marzo en silencio). Vacío o null → null. Nunca se inventa una hora.
 */
export function naiveConZonaCR(v: unknown): string | null {
  const s = texto(v)
  const m = s === null ? null : NAIVE_120.exec(s)
  if (m === null || s === null) return null
  const [y, mes, d, hh, mm, ss] = m.slice(1).map(Number)
  const dt = new Date(Date.UTC(y, mes - 1, d, hh, mm, ss))
  const rueda =
    dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mes - 1 || dt.getUTCDate() !== d ||
    dt.getUTCHours() !== hh || dt.getUTCMinutes() !== mm || dt.getUTCSeconds() !== ss
  return rueda ? null : conOffsetCR(s)
}
