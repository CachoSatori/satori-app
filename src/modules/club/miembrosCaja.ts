/**
 * Mig 237 (decisión del dueño, 7-dic): reglas puras de Miembros en modo `caja` (solo lectura). La pantalla es la misma
 * de Miembros del Club; la base (club_caja_miembros) filtra por local y nunca manda el WhatsApp completo ni el token
 * del portal. Segunda decisión del 7-dic: el cajero la ve en Club → Miembros (no en la Caja), para tenerlo ordenado.
 */
import type { ClubMiembro, ClubSaldo, MiembroCaja, RolMiembro } from '../../shared/api/club'

/** Quién ve Club → Miembros en modo caja (solo lectura, local de la caja): SOLO el cajero. Owner y manager tienen su
 *  Miembros completo; el contador y el resto no ven Miembros. La base (237) acepta owner, manager y cajero (42501 al resto). */
export const usaMiembrosModoCaja = (rol: string | null | undefined): boolean => rol === 'cajero'

/** El WhatsApp como lo ve la Caja: solo los últimos 4 («···· 1234»); sin dato, «—». Nunca más de 4 dígitos. */
export function waEnmascarado(ultimos4: string | null | undefined): string {
  const d = (ultimos4 ?? '').replace(/\D/g, '').slice(-4)
  return d.length === 4 ? `···· ${d}` : '—'
}

/** La forma de fila que usa la lista de Miembros, armada con lo que manda la base para la Caja. */
export interface FilaCaja extends ClubMiembro {
  saldo: ClubSaldo | null; negocio: string | null
  roles: Array<{ rol: RolMiembro; estado: 'pendiente' | 'activo' | 'baja' }>
  wa4: string | null
}
export function filaDeCaja(m: MiembroCaja): FilaCaja {
  return {
    id: m.id, tipo: m.tipo, nombre: m.nombre, negocio_id: m.negocio_id, estado: m.estado, origen: '', created_at: '',
    negocio: m.negocio, roles: m.roles ?? [], wa4: m.wa_ultimos4,
    saldo: { miembro_id: m.id, personas: m.personas, creditos: Number(m.creditos), personas_proximo_credito: m.personas_proximo_credito ?? 0,
             ultima_actividad: m.ultima_actividad },
  }
}
