// Alerta de días sin cierre del Inicio, leída UNA VEZ POR SESIÓN (rediseño B5, auditoría 197,
// aprobada en `docs/rediseno/DECISIONES.md` el 11-nov 15:55).
//
// Los cierres y los turnos se leen igual que en Caja. De los movimientos, solo los que pueden caer en un día sin cierre
// completo (Caja baja toda la historia); la cuenta es la misma, `calcularAlertaCierres`. El
// resultado vive en la memoria del módulo, así que se reusa hasta cerrar la app o recargar. Si la
// lectura falla, NO se guarda: se reintenta en la próxima visita al Inicio.
import { getCashSessions, getCierresDia } from '../shared/api/cash'
import { getMovimientosDeDias } from '../shared/api/movimientosLivianos'
import { getJornadasConVentas } from '../shared/api/jornadasConVentas'
import type { CashCierreDia } from '../shared/types/database'
import { POZO_CORTE } from '../modules/cash/cierrePozo'
import { calcularAlertaCierres, desdeVentanaVentas, type AlertaCierres } from '../modules/cash/diasSinCierre'

// Clave = usuario + día: otro usuario en la misma pestaña, o el cambio de día, vuelve a leer.
let guardada: { clave: string; alerta: AlertaCierres } | null = null

/** La alerta ya leída en esta sesión, o `null` si todavía no se leyó. */
export function alertaGuardada(usuario: string, hoy: string): AlertaCierres | null {
  return guardada && guardada.clave === `${usuario}|${hoy}` ? guardada.alerta : null
}

/** Los días desde el corte hasta ayer que no tienen cierre completo: los únicos cuyos movimientos cuentan. */
function diasSinCompleto(hoy: string, cierres: readonly CashCierreDia[]): string[] {
  const completos = new Set(cierres.filter(c => c.tipo === 'completo').map(c => c.session_date))
  const dias: string[] = []
  for (let t = Date.parse(`${POZO_CORTE}T00:00:00Z`); t < Date.parse(`${hoy}T00:00:00Z`); t += 86_400_000) {
    const f = new Date(t).toISOString().slice(0, 10)
    if (!completos.has(f)) dias.push(f)
  }
  return dias
}

/** Lee la alerta (rechaza si falla alguna de sus lecturas) y la guarda para la sesión. */
export async function leerAlertaInicio(usuario: string, hoy: string): Promise<AlertaCierres> {
  const [y, m, d] = hoy.split('-').map(Number)
  const ayer = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10)
  const [cierres, sessions, jornadasConVentas] = await Promise.all([
    getCierresDia(),
    getCashSessions(),
    getJornadasConVentas(desdeVentanaVentas(hoy), ayer),
  ])
  const movements = await getMovimientosDeDias(diasSinCompleto(hoy, cierres), sessions)
  const alerta = calcularAlertaCierres({ hoy, cierres, movements, sessions, jornadasConVentas })
  guardada = { clave: `${usuario}|${hoy}`, alerta }
  return alerta
}

/** Solo para los tests. */
export function olvidarAlertaInicio(): void {
  guardada = null
}
