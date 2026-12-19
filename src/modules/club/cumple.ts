/**
 * Mig 173 (D-cumple-2, firmada por el dueño el 15-nov) · Beneficio de cumpleaños del Local Club.
 *
 *  · `textoCumpleWhatsApp` / `linkCumpleWhatsApp`: el saludo que owner o manager mandan desde el Inicio con «WhatsApp ↗»
 *    (mismo mecanismo que el alta: `https://wa.me/<tel>?text=…`, lo manda la persona a mano). Lo lee el CLIENTE: va de
 *    «usted» (lo cuida cumple.test.ts con la misma expresión que el pase). Incluye el beneficio vigente del local, sus
 *    condiciones y el link de reserva: así sirve para ofrecer otra cosa cambiando el texto en Club → Promociones.
 *  · `condicionesCumple` / `textoCumpleCaja`: lo que ve el cajero en Escanear. Pantalla del personal: voseo.
 * Las fechas son días de Costa Rica ('YYYY-MM-DD' que arma la base); se formatean sin pasar por la hora local.
 */
import { waNumber } from '../cash/comprobante'
import type { CumpleConfig, CumpleEnvio } from '../../shared/api/club'
import { conCampanaOpenTable } from './reservaUrl'

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'setiembre', 'octubre', 'noviembre', 'diciembre']

/** '2027-01-02' → '2 de enero' (sin zona horaria: el día ya es de Costa Rica). */
export function diaMesTexto(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return iso
  return `${Number(m[3])} de ${MESES[Number(m[2]) - 1]}`
}

/** Inicio: «hoy», «mañana» o «en N días». */
export const cuandoCumple = (faltan: number) => faltan <= 0 ? 'hoy' : faltan === 1 ? 'mañana' : `en ${faltan} días`

const nombrePila = (nombre: string) => nombre.trim().split(/\s+/)[0] ?? ''

type Condiciones = Pick<CumpleConfig, 'min_personas' | 'uno_por_mesa' | 'solo_reserva'>

/** Condiciones para el cliente, en «usted»: «para mesas de 5 personas o más, uno por mesa y con reserva». */
export function condicionesCumple(c: Condiciones): string {
  const partes: string[] = []
  if (c.min_personas > 1) partes.push(`para mesas de ${c.min_personas} personas o más`)
  if (c.uno_por_mesa) partes.push('uno por mesa')
  if (c.solo_reserva) partes.push('con reserva')
  if (partes.length === 0) return ''
  if (partes.length === 1) return partes[0]
  return partes.slice(0, -1).join(', ') + ' y ' + partes[partes.length - 1]
}

/** El saludo de cumpleaños (WhatsApp), en «usted». `hoy` = día CR de hoy ('YYYY-MM-DD'), para no ofrecer días pasados. */
export function textoCumpleWhatsApp(e: CumpleEnvio, hoy: string): string {
  const pila = nombrePila(e.nombre)
  // Mig 279 ronda 3: un REFERENTE no es socio del Local Club ni tiene QR de socio. Mientras no haya cortesía de cumpleaños
  // en caja para referentes, el cajero la registra a mano como regalía (guía 6.13).
  if (e.es_socio === false) return textoCumpleReferente(pila)
  const cond = condicionesCumple(e)
  const desde = e.desde < hoy ? hoy : e.desde
  const vigencia = desde === e.hasta ? `el ${diaMesTexto(e.hasta)}` : `del ${diaMesTexto(desde)} al ${diaMesTexto(e.hasta)}`
  const lineas = [
    `${pila ? `Hola, ${pila}.` : 'Hola.'} ¡Feliz cumpleaños de parte de Satori!`,
    `Como socio del Local Club, le invitamos a celebrarlo con nosotros: ${e.beneficio}${cond ? ` ${cond}` : ''}. Vale ${vigencia}.`,
  ]
  // opción B (16-nov): en OpenTable esta reserva cae en la campaña «cumpleanos» (solo si el link trae ot_source)
  if (e.reserva_url) lineas.push(`${e.solo_reserva ? 'Reserve aquí' : 'Puede reservar aquí'}: ${conCampanaOpenTable(e.reserva_url, 'cumpleanos')}`)
  lineas.push('Muestre su QR de socio en caja.')
  return lineas.join('\n')
}

/** Saludo de cumpleaños para un referente, en «usted» (decisión del dueño, 18-dic). */
export function textoCumpleReferente(pila: string): string {
  return `¡Feliz cumpleaños${pila ? `, ${pila}` : ''}! En Satori queremos celebrarlo con usted: tiene una cortesía de cumpleaños. Al llegar, avísele al personal.`
}

/** `https://wa.me/<número internacional>?text=…`, o `null` si el WhatsApp no tiene dígitos. */
export function linkCumpleWhatsApp(e: CumpleEnvio, hoy: string): string | null {
  const n = waNumber(e.whatsapp)
  if (!n) return null
  return `https://wa.me/${n}?text=${encodeURIComponent(textoCumpleWhatsApp(e, hoy))}`
}

/** Inicio (19-dic): el navegador no abrió la pestaña de WhatsApp; no se marcó «enviado». Pantalla del personal: voseo. */
export const MSG_NO_ABRIO = 'No se abrió WhatsApp. Probá de nuevo.'

/** Inicio (19-dic, ronda 2): la PWA del iPhone no abre pestañas; se fue a WhatsApp en la misma ventana, sin marcar.
 *  Al volver se pregunta. Pantalla del personal: voseo. */
export const MSG_CONFIRMAR_ABRIO = '¿Se abrió WhatsApp? Marcar enviado'

/** Saludo pendiente de confirmar (se guarda en el teléfono: la PWA puede recargar al volver de WhatsApp). Solo ids y el
 *  nombre de pila que ya muestra la lista; vence a las 6 horas. */
export interface CumplePendiente { miembro: string; nombre: string; en: number }
export const CLAVE_PENDIENTE = 'club.cumple.pendiente'
const VENCE_PENDIENTE_MS = 6 * 3600_000

export function leerPendiente(ahora = Date.now()): CumplePendiente | null {
  try {
    const p = JSON.parse(globalThis.localStorage?.getItem(CLAVE_PENDIENTE) ?? 'null') as CumplePendiente | null
    return p && typeof p.miembro === 'string' && typeof p.en === 'number' && ahora - p.en < VENCE_PENDIENTE_MS ? p : null
  } catch { return null }
}
/** Pendiente nueva con la hora de ahora. */
export const nuevaPendiente = (miembro: string, nombre: string): CumplePendiente => ({ miembro, nombre, en: Date.now() })
export function guardarPendiente(p: CumplePendiente | null): void {
  try {
    if (p) globalThis.localStorage?.setItem(CLAVE_PENDIENTE, JSON.stringify(p))
    else globalThis.localStorage?.removeItem(CLAVE_PENDIENTE)
  } catch { /* sin almacenamiento: se pregunta solo mientras la página siga abierta */ }
}

/** Navegación a WhatsApp en la misma ventana (PWA del iPhone). Aparte para poder espiarla en las pruebas. */
export const navegar = { assign: (url: string) => { window.location.assign(url) } }

export const MSG_CUMPLE_YA_USO = 'Ya usó su beneficio de cumpleaños este año'

/**
 * Escanear: la línea para el cajero (voseo, como el resto de la caja). Sin artículo cargado, que no lo ofrezca.
 * Mig 175: si ya lo usó este año (en cualquier local), tampoco: es una vez por año.
 */
export function textoCumpleCaja(c: Condiciones & Pick<CumpleConfig, 'beneficio' | 'cortesia' | 'lista_para_caja'> & { ya_uso?: boolean }): { titulo: string; detalle: string; ofrecer: boolean } {
  if (c.ya_uso) {
    return { titulo: MSG_CUMPLE_YA_USO, ofrecer: false,
      detalle: 'NO lo ofrezcas otra vez: el beneficio de cumpleaños es una vez por año (en cualquier Satori).' }
  }
  const reglas: string[] = []
  if (c.min_personas > 1) reglas.push(`mesa de ${c.min_personas} o más`)
  if (c.solo_reserva) reglas.push('con reserva')
  if (c.uno_por_mesa) reglas.push('uno por mesa')
  const titulo = `Cumpleaños del socio: ${c.beneficio}`
  if (!c.lista_para_caja || !c.cortesia) {
    return { titulo, ofrecer: false,
      detalle: 'NO lo ofrezcas: en este local no hay un artículo de cortesía activo para el cumpleaños. Avisale al owner o al manager.' }
  }
  return { titulo, ofrecer: true,
    detalle: `${reglas.length ? `Solo si: ${reglas.join(', ')}. ` : ''}Marcá el artículo ${c.cortesia.codigo} (${c.cortesia.nombre}) de «CORTESÍA CLUB».` }
}

const MAX_DIA = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
export const MESES_CORTOS = MESES

/**
 * Alta en caja (D-cumple-1 A): lo que eligió el cajero. Todo vacío y sin permiso = no lo dio (ok, null). Día y mes con
 * el permiso = ok. Cualquier mezcla (sin permiso, permiso sin fecha) = 'falta'; una fecha que no existe = 'invalido'.
 * La base valida lo mismo (club_socio_alta_caja_v3); esto solo evita el viaje.
 */
export function cumpleDelFormulario(dia: string, mes: string, permiso: boolean):
  { ok: true; cumple: { dia: number; mes: number } | null } | { ok: false; error: 'falta' | 'invalido' } {
  if (!dia && !mes && !permiso) return { ok: true, cumple: null }
  if (!dia || !mes || !permiso) return { ok: false, error: 'falta' }
  const d = Number(dia), m = Number(mes)
  if (!Number.isInteger(d) || !Number.isInteger(m) || m < 1 || m > 12 || d < 1 || d > MAX_DIA[m - 1]) return { ok: false, error: 'invalido' }
  return { ok: true, cumple: { dia: d, mes: m } }
}

/** Mig 175 · Tablero y Excepciones: el renglón de los usos de cumpleaños del período (solo totales). */
export function resumenCumpleTexto(r: { usos: number; deshechos: number; sin_articulo_en_factura: number; sin_factura: number }): string {
  const partes = [`${r.usos} ${r.usos === 1 ? 'uso' : 'usos'} del beneficio de cumpleaños`]
  if (r.sin_articulo_en_factura > 0) partes.push(`${r.sin_articulo_en_factura} sin el artículo de cortesía en su factura`)
  if (r.sin_factura > 0) partes.push(`${r.sin_factura} todavía sin factura cruzada`)
  if (r.deshechos > 0) partes.push(`${r.deshechos} ${r.deshechos === 1 ? 'deshecho' : 'deshechos'} por el owner`)
  return partes.join(' · ')
}

/** 'YYYY-MM' → ['YYYY-MM-01', 'YYYY-MM-<último>'] (días CR; aritmética de calendario, sin leer el reloj). */
export function rangoMes(mes: string): [string, string] {
  const [y, m] = mes.split('-').map(Number)
  const ultimo = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return [`${mes}-01`, `${mes}-${String(ultimo).padStart(2, '0')}`]
}
