/**
 * D2 (14-nov, el dueño) · Logins del PoS que facturaron en los últimos 14 días y no son un login de ningún empleado
 * EN ESE LOCAL → aviso en Admin → Empleados («Login del PoS 041 sin empleado: asignar»).
 *
 * Mig 252 (decisión del dueño, 11-dic): el login es único POR LOCAL. Un «041» de Nosara asignado no tapa un «041» de
 * Santa Teresa sin asignar: se cruza siempre local + login, contra `pos_login_empleado` (principal y adicionales
 * vigentes, con su local; activos o no).
 *
 * Solo lectura: `pos_prompax_agregado` (mig 080, owner/manager/contador activos) agrega `pos_ndf_tickets` cerrados
 * (`estado = 'C'`) por día, franja, `salonero_login` y canal, de UN local. `salonero_login` ya viene en null para los
 * logins de caja (111/222) y de sistema (mig 062), así que esos nunca salen como «sin empleado».
 */
import { getPromPaxAgregado, type FilaPromPaxRpc } from '../../shared/api/posNdf'
import { LOCALES } from '../ventas/ventasEnVivoTypes'
import { todayCR } from '../../shared/utils'

/** El login del PoS de un empleado: 3 dígitos (ej. 041). */
export const POS_LOGIN_RE = /^\d{3}$/

/** Días hacia atrás que se miran (hoy incluido). */
export const DIAS_LOGINS = 14

export interface LoginSinEmpleado { local: string; login: string; facturas: number; ultimoDia: string }

/** Un login vigente con su local (lo que trae `pos_login_empleado`). */
export interface LoginDeLocal { location_id: string; login: string }

/** El local de un empleado para la pantalla: su columna, o el de su login principal (la base decide con su perfil). */
export function localDeEmpleado(
  e: { id: string; location_id?: string | null },
  logins: ReadonlyArray<LoginDeLocal & { employee_id: string; principal: boolean }>,
): string | null {
  return e.location_id ?? logins.find(l => l.employee_id === e.id && l.principal)?.location_id ?? null
}

/**
 * Los logins con facturas en `local` que ningún empleado tiene vigente EN ESE LOCAL (principal o adicional).
 * Más facturas primero.
 */
export function loginsSinEmpleado(
  local: string,
  filas: Array<Pick<FilaPromPaxRpc, 'salonero_login' | 'tickets' | 'dia'>>,
  asignados: readonly LoginDeLocal[],
): LoginSinEmpleado[] {
  const delLocal = new Set(asignados.filter(l => l.location_id === local).map(l => l.login.trim()).filter(Boolean))
  const por = new Map<string, LoginSinEmpleado>()
  for (const f of filas) {
    const login = (f.salonero_login ?? '').trim()
    if (!login || delLocal.has(login)) continue
    const x = por.get(login) ?? { local, login, facturas: 0, ultimoDia: '' }
    x.facturas += Number(f.tickets) || 0
    if (f.dia > x.ultimoDia) x.ultimoDia = f.dia
    por.set(login, x)
  }
  return [...por.values()].sort((a, b) => b.facturas - a.facturas || a.login.localeCompare(b.login))
}

/** `[desde, hasta]` de los últimos `DIAS_LOGINS` días en Costa Rica. */
export function rangoLogins(hoy: string = todayCR()): { desde: string; hasta: string } {
  const [y, m, d] = hoy.split('-').map(Number)
  const desde = new Date(Date.UTC(y, m - 1, d - (DIAS_LOGINS - 1))).toISOString().slice(0, 10)
  return { desde, hasta: hoy }
}

/**
 * Lee cada local y arma la lista, local por local. Si TODOS los locales fallan, rechaza (la pantalla dice «no se pudo
 * revisar»); si falla uno solo, sigue con los otros.
 */
export async function leerLoginsSinEmpleado(
  asignados: readonly LoginDeLocal[],
  hoy: string = todayCR(),
): Promise<LoginSinEmpleado[]> {
  const { desde, hasta } = rangoLogins(hoy)
  const r = await Promise.allSettled(LOCALES.map(l => getPromPaxAgregado(l.id, desde, hasta)))
  if (r.every(x => x.status === 'rejected')) throw (r[0] as PromiseRejectedResult).reason
  return r.flatMap((x, i) => x.status === 'fulfilled' ? loginsSinEmpleado(LOCALES[i].id, x.value, asignados) : [])
}
