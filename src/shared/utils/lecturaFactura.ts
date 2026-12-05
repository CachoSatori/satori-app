// (5-dic, P1 punto 2 de PROMPT-CONTINUACION) Chequeos determinísticos de la LECTURA de una factura, en el cliente,
// después de la IA. Ninguno bloquea el guardado: solo dicen qué revisar (RN-2: la IA precarga, el humano confirma).
//
// Clave FE de Hacienda (50 dígitos): 506 (país) · DDMMAA (fecha de emisión) · cédula del emisor (12, con ceros a la
// izquierda) · consecutivo (20: sucursal 3 + terminal 5 + tipo 2 + número 10) · situación (1) · código de seguridad (8).
import { esFechaValida, fechaDeClaveFE, invertirDiaMes } from './fechaFactura'

export type MotivoClave = 'formato' | 'largo' | 'pais' | 'fecha_invalida' | 'fecha' | 'cedula' | 'consecutivo'

export const TEXTO_MOTIVO_CLAVE: Record<MotivoClave, string> = {
  formato: 'la clave tiene letras o signos',
  largo: 'la clave no tiene 50 dígitos',
  pais: 'la clave no empieza con 506',
  fecha_invalida: 'la fecha dentro de la clave no es una fecha real',
  fecha: 'la fecha de la clave no coincide con la fecha leída',
  cedula: 'la cédula de la clave no coincide con la cédula leída',
  consecutivo: 'el consecutivo de la clave no coincide con el número leído',
}

interface LecturaConClave {
  clave_fe?: string | null
  fecha?: string | null
  fecha_leida?: string | null
  proveedor_cedula?: string | null
  numero_documento?: string | null
}

const soloDigitos = (s: string | null | undefined) => String(s ?? '').replace(/\D/g, '')

/**
 * Revisa la clave FE leída contra su formato y contra lo leído de la misma factura. `null` = no hay clave (nada que
 * revisar). Lo que no se leyó (sin cédula, sin número, sin fecha) no se compara: solo se marca lo que contradice.
 * La fecha se compara contra la LEÍDA (`fecha_leida`): `fecha` ya viene reemplazada por la de la clave (conFechaCR).
 * Una lectura con día y mes invertidos no cuenta como contradicción (eso lo avisa fechaFactura, no es error de clave).
 */
export function revisarClaveFE(ex: LecturaConClave | null | undefined): MotivoClave[] | null {
  const cruda = String(ex?.clave_fe ?? '').trim()
  if (!ex || !cruda) return null
  const motivos: MotivoClave[] = []
  if (/[^\d\s-]/.test(cruda)) motivos.push('formato')
  const dig = soloDigitos(cruda)
  if (dig.length !== 50) { motivos.push('largo'); if (!dig.startsWith('506')) motivos.push('pais'); return motivos }
  if (!dig.startsWith('506')) motivos.push('pais')

  const deClave = fechaDeClaveFE(dig)
  if (!deClave) motivos.push('fecha_invalida')
  else {
    const leida = ex.fecha_leida !== undefined ? ex.fecha_leida : ex.fecha
    // (5-dic, ronda 2) Solo una fecha ISO real se compara: si la lectura trae otra cosa («20/06/2026», texto), no se
    // compara ni se marca error (no se sabe qué dice).
    if (esFechaValida(leida) && leida !== deClave && invertirDiaMes(leida) !== deClave) motivos.push('fecha')
  }

  const ced = soloDigitos(ex.proveedor_cedula)
  if (ced && (ced.length > 12 || ced.padStart(12, '0') !== dig.slice(9, 21))) motivos.push('cedula')

  const num = soloDigitos(ex.numero_documento)
  const consecutivo = dig.slice(21, 41)
  if (num) {
    // Número corto (≤ 10 dígitos): la IA leyó solo el número del comprobante → se compara con los últimos 10.
    const ok = num.length <= 10 ? Number(num) === Number(consecutivo.slice(10)) : num.padStart(20, '0') === consecutivo
    if (!ok) motivos.push('consecutivo')
  }
  return motivos
}

/**
 * Texto de «Revisar clave» para la pantalla, o null si la clave está bien (o no hay clave).
 * `fechaYaAvisada`: la pantalla ya muestra el aviso de fecha de la lectura («La clave dice … y la factura dice …»,
 * fechaFactura.msgClaveDistinta, la misma condición que el motivo 'fecha'): ese motivo no se repite acá (un solo aviso).
 */
export function avisoClaveFE(ex: LecturaConClave | null | undefined, opts: { fechaYaAvisada?: boolean } = {}): string | null {
  const m = (revisarClaveFE(ex) ?? []).filter(x => !(opts.fechaYaAvisada && x === 'fecha'))
  if (!m.length) return null
  return `Revisar clave: ${m.map(x => TEXTO_MOTIVO_CLAVE[x]).join('; ')}.`
}

export const UMBRAL_CONFIANZA_BAJA = 0.5

/**
 * Aviso de calidad de la lectura (≠ confianza de la clasificación). La confianza baja y el «requiere revisión» de la
 * IA son cosas distintas: con `requiere_revision` y confianza alta el aviso dice «Requiere revisión», no «Confianza baja».
 */
export function avisoLectura(ex: { confianza?: number | null; requiere_revision?: boolean | null } | null | undefined): string | null {
  if (!ex) return null
  const baja = (ex.confianza ?? 0) < UMBRAL_CONFIANZA_BAJA
  const revisar = ex.requiere_revision === true
  if (baja && revisar) return 'Requiere revisión y la confianza es baja — revisá bien los campos y los ítems antes de confirmar.'
  if (baja) return 'Confianza baja — revisá bien los campos y los ítems antes de confirmar.'
  if (revisar) return 'Requiere revisión — la lectura marcó algo para revisar: mirá bien los campos y los ítems antes de confirmar.'
  return null
}

/**
 * (5-dic) Lectura SIN factura (falló la función o la IA no vio ninguna): el mismo texto en Caja (Agregar foto) y en la
 * Bandeja. No se guarda nada solo: la pantalla ofrece «Reintentar» (misma foto, sin subirla otra vez) o «Cargar a mano».
 */
export function msgSinLectura(fallo: boolean): string {
  return fallo
    ? 'No se pudo leer la factura (falló la lectura). No se guardó nada todavía: reintentá o cargala a mano.'
    : 'La IA no encontró una factura en la foto. No se guardó nada todavía: reintentá o cargala a mano.'
}
