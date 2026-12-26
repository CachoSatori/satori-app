// ── Corregir un turno cerrado: qué se muestra antes de guardar (PURO) ──
// La base (mig 318) vuelve a hacer estas cuentas desde lo guardado y es la que decide; acá es para que la persona vea lo mismo.
import type { Eleccion, Previa, ResultadoCorreccion } from '../../shared/api/propinaCorreccion'
import { shiftLabel } from '../../shared/utils'
import { fechaCorta } from '../cash/fechaPendiente'

export interface FilaElectronica { active: boolean; propina_crc: number | ''; propina_usd: number | '' }

const cent = (v: number | '') => Math.round((Number(v) || 0) * 100)
/** Electrónico del turno con dos decimales, en enteros: el mismo redondeo que la base. */
export function electronicoDe(filas: readonly FilaElectronica[], tc: number, barraElec: number | ''): number {
  const diezmil = filas.filter(f => f.active).reduce((s, f) => s + cent(f.propina_crc) * 100 + cent(f.propina_usd) * cent(tc), cent(barraElec) * 100)
  return Math.round(diezmil / 100) / 100
}

export const SUBE: readonly { id: Eleccion; texto: string }[] = [
  { id: 'efectivo_hoy',  texto: 'Se paga hoy en efectivo' },
  { id: 'transferencia', texto: 'Se paga por transferencia' },
  { id: 'ya_pagado',     texto: 'Ya estaba pagado, solo corregir el registro' },
]
export const BAJA: readonly { id: Eleccion; texto: string }[] = [
  { id: 'devuelto_efectivo', texto: 'Lo devolvieron en efectivo' },
  { id: 'no_se_recupera',    texto: 'No se recupera' },
]
const EN_EFECTIVO: readonly Eleccion[] = ['efectivo_hoy', 'devuelto_efectivo']

export interface Revision {
  cerrado: boolean
  pagado: number
  corresponde: number
  diferencia: number
  opciones: readonly { id: Eleccion; texto: string }[]
  eleccion: Eleccion | null      // la elegida, solo si vale para esta diferencia
  yaDistinto: boolean            // lo pagado ya no coincidía con lo guardado, y esta corrección no lo cambia
  porResolver: number            // ajuste todavía pendiente en Caja (0 = ninguno); incluido en `pagado`
  pideMonto: boolean             // la diferencia es mayor que todo lo pagado
  enCaja: string | null          // qué va a pasar en Caja
  falta: string | null           // qué falta para poder guardar
}

export function revisar(p: Previa, electronico: number, v: { motivo: string; eleccion: Eleccion | null; montoConfirmado: number | null },
  plata: (n: number) => string, dia: (f: string) => string): Revision {
  const pagado = p.vigente ?? 0
  const toca = p.pago !== null && (electronico !== p.electronico || p.correcciones > 0)
  const diferencia = toca ? Math.round((electronico - pagado) * 100) / 100 : 0
  const cerrado = p.caso === 'dia_cerrado'
  // Con un ajuste pendiente no se sabe cuánto se pagó: no se ofrece ninguna opción hasta que se resuelva en Caja.
  const frenada = p.ajustes_pendientes > 0 && (electronico !== p.electronico || diferencia !== 0)
  // Igual que la base (PC005): lo ya ajustado es más que la propina, y el pago (o lo que queda por pagar) daría negativo.
  const sobraAjuste = !cerrado && (electronico !== p.electronico || diferencia !== 0) && electronico < p.ajustes
  // Igual que la base (PC009): con el día sin cerrar, lo anotado sin plata en Caja no se puede restar del pago (si se compensó, no hay nada que restar).
  const anotado = !cerrado && diferencia !== 0 && Math.round(p.ajustes_detalle.reduce((s, a) => a.estado === 'anotado' ? s + a.monto : s, 0) * 100) !== 0
  const opciones = !cerrado || diferencia === 0 || frenada ? [] : diferencia > 0 ? SUBE : BAJA
  const eleccion = opciones.some(o => o.id === v.eleccion) ? v.eleccion : null
  const pideMonto = cerrado && !frenada && diferencia > pagado
  const monto = plata(Math.abs(diferencia))
  const donde = p.caja.session_id ? `la Caja Diaria abierta del ${dia(p.caja.dia)}` : `la caja, con fecha de hoy (${dia(p.caja.dia)})`

  let enCaja: string | null = null
  if (frenada || anotado || sobraAjuste) enCaja = null
  else if (p.caso === 'sin_pago') enCaja = electronico === p.electronico ? null
    : p.ajustes ? `Este turno no está pagado en Caja. Quedan por pagar ${plata(electronico - p.ajustes)}: ${p.ajustes > 0 ? 'el resto ya se ajustó' : `incluye ${plata(-p.ajustes)} de una corrección anterior`}.` : 'Este turno no está pagado en Caja: ahí no cambia nada.'
  else if (!cerrado) enCaja = diferencia !== 0
    ? `En Caja, el pago${p.caso === 'pendiente' ? ' pendiente' : ''} pasa de ${plata(p.pago!.monto)} a ${plata(electronico - p.ajustes)}.` : null
  else if (diferencia === 0) enCaja = 'En Caja no cambia nada.'
  else if (eleccion === 'efectivo_hoy') enCaja = `Salen ${monto} en efectivo de ${donde}. El pago viejo no se toca.`
  else if (eleccion === 'devuelto_efectivo') enCaja = `Entran ${monto} en efectivo a ${donde}. El pago viejo no se toca.`
  else if (eleccion === 'transferencia') enCaja = `Queda una transferencia de ${monto} en Caja → Pendientes. No sale efectivo.`
  else if (eleccion) enCaja = 'En Caja no se mueve plata: solo queda anotado.'

  let falta: string | null = null
  if (frenada) falta = 'Hay una transferencia de ajuste pendiente: aprobala o rechazala primero en Caja → Pendientes.'
  else if (diferencia !== 0 && (p.pagos > 1 || p.turnos_iguales > 0)) falta = 'Ese día y turno está repetido en Caja o en Propinas, y no se sabe qué pago corregir. Dejá uno solo y volvé a abrirlo.'
  else if (anotado) falta = p.caso === 'pendiente'
    ? 'Este turno tiene una diferencia anotada que no pasó por Caja, y su pago está pendiente. Si ya se pagó, marcalo pagado en Caja, cerrá el día si falta y corregí ahí. Si nunca se pagó, rechazalo en Caja y corregí de nuevo.'
    : `Cerrá primero el día y corregí ahí. Este turno tiene una diferencia anotada que no pasó por Caja (su pago es del ${dia(p.pago!.dia)}).`
  else if (!cerrado) { if (sobraAjuste) falta = 'Los ajustes que ya se pagaron en Caja son más que esta propina. Revisalos primero en Movimientos.' }
  else if (!v.motivo.trim()) falta = 'Escribí el motivo de la corrección.'
  else if (opciones.length && !eleccion) falta = 'Elegí qué pasó con la diferencia.'
  else if (eleccion && EN_EFECTIVO.includes(eleccion) && p.caja.sin_cerrar) falta = `Falta el cierre del ${dia(p.caja.sin_cerrar)}. Hacelo primero: si no, ese conteo no va a cuadrar por esta plata.`
  else if (pideMonto && v.montoConfirmado !== electronico) falta = 'La diferencia es más grande que todo lo que se pagó. Confirmá el monto.'
  return { cerrado, pagado, corresponde: electronico, diferencia, opciones, eleccion, pideMonto,
    yaDistinto: cerrado && diferencia === 0 && Math.abs(electronico - pagado) >= 0.01, porResolver: p.ajustes_pendientes > 0 ? p.monto_pendiente : 0, enCaja, falta }
}

/** Lo que se dice después de guardar. */
export function textoGuardado(r: ResultadoCorreccion, plata: (n: number) => string): string {
  const m = plata(Math.abs(r.diferencia))
  if (r.caso !== 'dia_cerrado') return '✓ Turno corregido.'
  if (r.eleccion === 'efectivo_hoy') return `✓ Turno corregido. Quedó en Caja la salida de ${m} en efectivo.`
  if (r.eleccion === 'devuelto_efectivo') return `✓ Turno corregido. Quedó en Caja la entrada de ${m} en efectivo.`
  if (r.eleccion === 'transferencia') return `✓ Turno corregido. La transferencia de ${m} quedó en Caja → Pendientes.`
  return '✓ Turno corregido. En Caja no se movió plata.'
}

/** Qué pasó con la plata, en pocas palabras. `monto` ya con formato. */
export function textoEleccion(e: Eleccion | null, monto: string): string {
  switch (e) {
    case 'efectivo_hoy':      return `Se pagaron ${monto} más en efectivo`
    case 'transferencia':     return `Se pagan ${monto} más por transferencia`
    case 'ya_pagado':         return `Los ${monto} de más ya estaban pagados`
    case 'devuelto_efectivo': return `Devolvieron ${monto} en efectivo`
    case 'no_se_recupera':    return `${monto} de menos que no se recuperan`
    default:                  return 'Sin cambio en Caja'
  }
}
export const nombreTurno = (fecha: string, turno: string) => `${fechaCorta(fecha)} · ${shiftLabel(turno)}`
