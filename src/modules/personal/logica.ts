// Personal · lo que se calcula o se traduce en pantalla. Sin red ni estado. Quién ve qué lo decide la base (mig 327).
import { ROLE_LABELS } from '../../shared/constants'
import type { Cambio, Minimo, PersonaLista, Relacion } from './tipos'

/** Los puestos del alta: los mismos de Admin → Empleados (y los que acepta la 327). */
export const PUESTOS = ['salonero', 'barman', 'barback', 'runner', 'cocina', 'cajero', 'manager'] as const
export const puestoTxt = (rol: string) => ROLE_LABELS[rol] ?? rol

/** Cada cosa que puede faltar (`_per_faltan` de la 327, más «ficha» de la lista). */
export const FALTA: Record<string, string> = {
  ficha: 'abrir la ficha', baja_vencida: 'cerrar la baja: ya pasó el último día', baja_pedida: 'resolver la baja pedida', inactiva: 'fecha de baja: en Empleados figura inactiva', banco_confirmar: 'confirmar la cuenta', relacion: 'tipo de relación', tarifa: 'tarifa', banco: 'cuenta del banco',
  nombre: 'nombre completo', documento: 'documento', documento_vencido: 'documento vencido', documento_visto: 'ver el documento', nacimiento: 'fecha de nacimiento',
  reactivada: 'desde cuándo volvió: en Empleados la activaron',
  aviso_seguro: 'aviso al seguro', aviso_caja: 'aviso a la Caja', telefono: 'teléfono', emergencia: 'contacto de emergencia',
}
export const faltaTxt = (xs: readonly string[], tope = xs.length): string => {
  const t = xs.slice(0, tope).map(x => FALTA[x] ?? x).join(', '), resto = xs.length - tope
  return resto > 0 ? `${t} y ${resto} más` : t
}

export function partirLista(ps: readonly PersonaLista[]) {
  // alguien de baja que activaron en Admin también está por completar
  return { completar: ps.filter(p => p.faltan.length > 0), listas: ps.filter(p => p.activa && p.faltan.length === 0), bajas: ps.filter(p => !p.activa && p.faltan.length === 0) }
}

const sinTildes = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase()
/** Alguien de la lista que se llama igual, o que empieza igual: para no cargar dos veces a la misma persona. */
export function parecida(nombre: string, ps: readonly PersonaLista[]): PersonaLista | undefined {
  const n = sinTildes(nombre)
  return n.length < 2 ? undefined : ps.find(p => { const o = sinTildes(p.nombre); return o === n || o.startsWith(`${n} `) || n.startsWith(`${o} `) })
}

// ── Relación ──
export const RELACION: Record<Relacion, { txt: string; implica: string }> = {
  planilla: { txt: 'En planilla', implica: 'Aguinaldo: sí · Vacaciones: sí · Feriados: sí · Cargas sociales: sí' },
  servicios: { txt: 'Servicios profesionales', implica: 'Aguinaldo: no · Vacaciones: no · Feriados: no · Cargas sociales: no. Cobra con factura.' },
  socio: { txt: 'Socio', implica: 'Aguinaldo: no · Vacaciones: no · Feriados: no · Cargas sociales: no' },
}

// ── Plata y fechas ──
export const colones = (n: number) => `₡${n.toLocaleString('es-CR', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 }).replace(/[\u00a0\u202f\s]/g, '.')}`
/** Lo que se escribe en un campo de plata: «1.500», «1500», «1 500,50». Vacío = null; lo que no se entiende = NaN. */
export function leerMonto(s: string): number | null {
  const t = s.replace(/[₡\s]/g, '')
  if (t === '') return null
  if (!/^(\d+|\d{1,3}(\.\d{3})+)(,\d{1,2})?$/.test(t)) return NaN
  return Number(t.replace(/\./g, '').replace(',', '.'))
}
export function fechaTxt(iso: string | null | undefined): string {
  if (!iso) return '—'
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number)
  return `${d} ${['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'set', 'oct', 'nov', 'dic'][m - 1]} ${a}`
}
export const tarifaTxt = (t: { por_hora: number | null; fijo: number | null }) =>
  [t.por_hora != null && `${colones(t.por_hora)} por hora`, t.fijo != null && `${colones(t.fijo)} fijos por quincena`].filter(Boolean).join(' + ')

// ── Lo que la base también revisa: acá se dice antes de mandar ──
export const errorMontos = (hora: number | null, fijo: number | null) =>
  [hora, fijo].some(m => m !== null && !(m >= 0.01 && m <= 99_999_999)) ? 'Revisá el monto: por ejemplo, 1.500.' : null
export const errorTelefono = (s: string) => (s.trim() && s.replace(/\D/g, '').length < 6 ? 'Revisá el teléfono: le faltan números.' : null)
export const errorDocumento = (s: string) => (s.trim() && s.replace(/[^0-9a-z]/gi, '').length < 4 ? 'Revisá el documento.' : null)

// ── Salario mínimo: el decreto lo da por mes. Por hora = mes ÷ 30 días ÷ horas de la jornada ──
export const JORNADAS = [{ horas: 8, txt: 'de día (8 h)' }, { horas: 7, txt: 'mixta (7 h)' }, { horas: 6, txt: 'de noche (6 h)' }] as const
export interface Comparacion { filas: { txt: string; minimo: number; debajo: boolean }[]; nota?: string }
/** Compara sin bloquear. Con fijo y hora juntos no se puede decir sin las horas trabajadas: muestra los mínimos y lo aclara. */
export function compararMinimo(m: Minimo, porHora: number | null, fijo: number | null): Comparacion {
  if (fijo != null && porHora == null) return { filas: [{ txt: 'por quincena', minimo: m.por_mes / 2, debajo: fijo < m.por_mes / 2 }] }
  const filas = JORNADAS.map(j => { const min = m.por_mes / 30 / j.horas; return { txt: `por hora, jornada ${j.txt}`, minimo: Math.round(min * 100) / 100, debajo: fijo == null && porHora != null && porHora < min - 0.005 } })
  return fijo != null ? { filas, nota: 'Con fijo y hora juntos la app no compara: depende de las horas. Lo mira el contador.' } : { filas }
}

// ── Cuenta ──
/** null = se puede guardar; si no, qué revisar. Un IBAN de Costa Rica es CR + 20 números y su control tiene que dar 1 (ISO 13616). */
export function errorCuenta(s: string): string | null {
  const c = s.replace(/[\s.-]/g, '').toUpperCase()
  if (!/^[0-9A-Z]{5,34}$/.test(c)) return 'Escribí el número de cuenta, sin símbolos.'
  if (!/^[A-Z]{2}\d{2}/.test(c)) return null
  if (c.startsWith('CR') && !/^CR\d{20}$/.test(c)) return 'Al IBAN le faltan o le sobran números: es CR y 20 números.'
  let r = 0
  for (const x of c.slice(4) + c.slice(0, 4)) for (const d of String(parseInt(x, 36))) r = (r * 10 + Number(d)) % 97
  return r === 1 ? null : 'Ese IBAN tiene un número mal: revisalo contra el banco.'
}
export const cuentaTxt = (c: string) => (/^CR\d{20}$/.test(c) ? c.replace(/(.{4})(?=.)/g, '$1 ') : c)

// ── Baja ──
export const NO_SE_SABE = 'No sabemos si tiene usuario en la app: revisalo en Admin → Usuarios.'
/** Tope del preaviso: el mismo de la base (`_per_baja_revisar`). */
export const TOPE_PREAVISO = 90
export const sumarDias = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
export const errorBaja = (salida: string, motivo: string, ingreso: string, hoy: string): string | null =>
  !salida ? 'Elegí el último día.' : salida < ingreso ? 'El último día no puede ser antes del ingreso.' : salida > sumarDias(hoy, TOPE_PREAVISO) ? `El último día puede ser hasta ${TOPE_PREAVISO} días para adelante.` : motivo.trim().length < 3 ? 'Escribí el motivo.' : null
export const trabajoHasta = (salida: string, hoy: string) => (salida === sumarDias(hoy, -1) ? 'ayer' : `el ${fechaTxt(salida)}`)

// ── Historial ──
const QUE: Record<string, string> = { telefono: 'el teléfono', emergencia: 'el contacto de emergencia', nombre: 'el nombre completo', documento: 'el documento', nacimiento: 'la fecha de nacimiento' }
const CASILLA: Record<string, string> = { documento: 'documento visto', seguro: 'aviso al seguro', caja: 'aviso a la Caja' }
export function cambioTxt(c: Cambio): string {
  const d = c.detalle as { que?: string | string[]; ingreso?: string; salida?: string; desde?: string; fecha?: string | null; confirmada?: boolean; antes?: string | { ingreso: string; relacion: Relacion | null }; despues?: { ingreso: string; relacion: Relacion | null } }
  switch (c.accion) {
    case 'alta': return `Abrió la ficha. Trabaja desde el ${fechaTxt(d.ingreso)}`
    case 'datos': return `Cambió ${(Array.isArray(d.que) ? d.que : []).map(x => QUE[x] ?? x).join(', ')}`
    case 'tarifa': return `Cargó una tarifa que rige desde el ${fechaTxt(d.desde)}`
    case 'banco': return 'Cargó una cuenta nueva'
    case 'banco_confirmar': return 'Confirmó la cuenta'
    case 'banco_descartar': return 'Descartó la cuenta que esperaba'
    case 'confirmar': return `${d.fecha ? 'Marcó' : 'Desmarcó'} «${CASILLA[String(d.que)] ?? d.que}»${d.fecha ? ` con fecha ${fechaTxt(d.fecha)}` : ''}`
    case 'baja': return `Dio la baja, con salida el ${fechaTxt(d.salida)}`
    case 'baja_pedir': return `Pidió la baja, con último día el ${fechaTxt(d.salida)}`
    case 'baja_rechazar': return 'Rechazó la baja pedida'
    case 'baja_confirmar': return `Confirmó la baja, con último día el ${fechaTxt(d.salida)}`
    case 'baja_corregir': return `Corrigió la baja: último día el ${fechaTxt(d.salida)}${typeof d.antes === 'string' && d.antes !== d.salida ? ` (antes, el ${fechaTxt(d.antes)})` : ''}`
    case 'baja_retirar': return d.confirmada ? 'Anuló la baja confirmada' : 'Retiró su pedido de baja'
    case 'vuelta': return `La reactivó desde el ${fechaTxt(d.ingreso)}`
    case 'unir': return 'Juntó en esta ficha otra fila de la misma persona'
    case 'contrato': {
      const a = typeof d.antes === 'object' ? d.antes : undefined, n = d.despues, r = (x: Relacion | null | undefined) => (x ? RELACION[x].txt : 'sin definir')
      return [a?.relacion !== n?.relacion && `Relación: de «${r(a?.relacion)}» a «${r(n?.relacion)}»`, a?.ingreso !== n?.ingreso && `Ingreso: del ${fechaTxt(a?.ingreso)} al ${fechaTxt(n?.ingreso)}`].filter(Boolean).join(' · ')
    }
    default: return c.accion
  }
}
