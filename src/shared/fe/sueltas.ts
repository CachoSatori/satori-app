/**
 * Mig 274 — Aviso de facturas electrónicas sueltas (fase 1, «Ver»). Lógica PURA del lado de la app.
 *
 * Qué es «suelta» lo decide la base (`fe_sueltas` / `fe_sueltas_resumen`, con el cruce de siempre y la regla de emisores de
 * la 231); acá solo:
 *  · leer las respuestas sin inventar nada (lo que no viene, null; lo raro se descarta);
 *  · los textos de la tarjeta del Inicio y de cada fila (spec §5 y §6);
 *  · la memoria de 5 minutos del número de la tarjeta en el equipo (spec §8: `fe_conciliacion` tarda ~0,3 s en prod);
 *  · los motivos de «No es de Satori / descartar» y la regla «Otro + nota de 3 letras o más» (la base la vuelve a validar).
 * Nada de esto mueve plata ni toca Caja (I5).
 */
import { fd, fi, fmtDate } from '../utils'

export type CasoSuelta = 'sin_foto' | 'emisor'
export type MotivoDescarte = 'no_es_nuestra' | 'otro_local' | 'personal' | 'repetida' | 'otro'

/** Los motivos de la lista, en el orden de la spec. */
export const MOTIVOS: { id: MotivoDescarte; texto: string }[] = [
  { id: 'no_es_nuestra', texto: 'No es nuestra' },
  { id: 'otro_local', texto: 'Es de otro local' },
  { id: 'personal', texto: 'Es personal' },
  { id: 'repetida', texto: 'Repetida' },
  { id: 'otro', texto: 'Otro' },
]

export const TITULO_CASO: Record<CasoSuelta, string> = {
  sin_foto: 'Sin foto, 3 días o más',   // fase 2 (288, dueño 19-dic): la regla es ≥ 3 días; «hace 3 días» se leía como la fecha exacta
  emisor: 'No conocemos al emisor',
}

/** Mig 308: los grupos de la lista. «sin_pago» = caso «sin_foto» de un proveedor marcado «se paga sin factura física»: la base
 *  la muestra recién cuando pasaron los días de la marca sin pago unido. */
export type GrupoSuelta = CasoSuelta | 'sin_pago'
export const TITULO_GRUPO: Record<GrupoSuelta, string> = {
  ...TITULO_CASO,
  sin_pago: 'Sin factura física y sin pago',
}

export interface Suelta {
  id: string
  caso: CasoSuelta
  emisor_nombre: string | null
  emisor_cedula: string | null
  consecutivo: string | null
  clave_fin: string | null
  fecha_emision: string | null
  moneda: string | null
  total: number | null
  dias: number
  veces_pospuesta: number
  puede_descartar: boolean
  /** Mig 308: el proveedor tiene la marca «se paga sin factura física» (con dias_aviso, sus días de espera). */
  sin_papel: boolean
  dias_aviso: number | null
}

export interface Resuelta {
  decision_id: string
  id: string
  caso: CasoSuelta
  accion: 'posponer' | 'descartar'
  hasta: string | null
  motivo: MotivoDescarte | null
  nota: string | null
  por_nombre: string | null
  en: string | null
  emisor_nombre: string | null
  consecutivo: string | null
  fecha_emision: string | null
  moneda: string | null
  total: number | null
  puede_deshacer: boolean
}

export interface ListaSueltas {
  hoy: string | null
  local: string | null
  desde: string | null
  abiertas: Suelta[]
  resueltas: Resuelta[]
}

export interface ResumenLocal { location_id: string; total: number; sin_foto: number; sin_pago: number; emisor: number; viejas: number }
/** «viejas_sin_pago» (308): de las viejas, cuántas son de proveedores marcados (7 días pasada su espera, no desde la emisión). */
export interface ResumenSueltas { total: number; sin_foto: number; sin_pago: number; emisor: number; viejas: number; viejas_sin_pago: number; locales: ResumenLocal[] }

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {})
const txt = (x: unknown): string | null => (typeof x === 'string' && x.trim() !== '' ? x : null)
const num = (x: unknown): number | null => {
  const n = typeof x === 'number' ? x : typeof x === 'string' && x.trim() !== '' ? Number(x) : NaN
  return Number.isFinite(n) ? n : null
}
const entero = (x: unknown): number => Math.max(0, Math.trunc(num(x) ?? 0))
const esCaso = (x: unknown): x is CasoSuelta => x === 'sin_foto' || x === 'emisor'
const esMotivo = (x: unknown): x is MotivoDescarte => MOTIVOS.some(m => m.id === x)

export function leerSuelta(x: unknown): Suelta | null {
  const o = obj(x)
  const id = txt(o.id)
  if (!id || !esCaso(o.caso)) return null
  return {
    id, caso: o.caso, emisor_nombre: txt(o.emisor_nombre), emisor_cedula: txt(o.emisor_cedula), consecutivo: txt(o.consecutivo),
    clave_fin: txt(o.clave_fin), fecha_emision: txt(o.fecha_emision), moneda: txt(o.moneda), total: num(o.total),
    dias: entero(o.dias), veces_pospuesta: entero(o.veces_pospuesta), puede_descartar: o.puede_descartar === true,
    // 308: sin la 308 (o con algo raro) es una factura «sin foto» de siempre
    sin_papel: o.caso === 'sin_foto' && o.sin_papel === true && (num(o.dias_aviso) ?? 0) > 0,
    dias_aviso: o.caso === 'sin_foto' && o.sin_papel === true && (num(o.dias_aviso) ?? 0) > 0 ? entero(o.dias_aviso) : null,
  }
}

export function leerResuelta(x: unknown): Resuelta | null {
  const o = obj(x)
  const decision_id = txt(o.decision_id), id = txt(o.id)
  if (!decision_id || !id || !esCaso(o.caso) || (o.accion !== 'posponer' && o.accion !== 'descartar')) return null
  return {
    decision_id, id, caso: o.caso, accion: o.accion, hasta: txt(o.hasta), motivo: esMotivo(o.motivo) ? o.motivo : null,
    nota: txt(o.nota), por_nombre: txt(o.por_nombre), en: txt(o.en), emisor_nombre: txt(o.emisor_nombre),
    consecutivo: txt(o.consecutivo), fecha_emision: txt(o.fecha_emision), moneda: txt(o.moneda), total: num(o.total),
    puede_deshacer: o.puede_deshacer === true,
  }
}

export function leerLista(raw: unknown): ListaSueltas {
  const o = obj(raw)
  const arr = (v: unknown) => (Array.isArray(v) ? v : [])
  return {
    hoy: txt(o.hoy), local: txt(o.local), desde: txt(o.desde),
    abiertas: arr(o.abiertas).map(leerSuelta).filter((x): x is Suelta => x !== null),
    resueltas: arr(o.resueltas).map(leerResuelta).filter((x): x is Resuelta => x !== null),
  }
}

export function leerResumen(raw: unknown): ResumenSueltas {
  const o = obj(raw)
  const locales = (Array.isArray(o.locales) ? o.locales : []).map((x): ResumenLocal | null => {
    const l = obj(x)
    const id = txt(l.location_id)
    return id ? { location_id: id, total: entero(l.total), sin_foto: entero(l.sin_foto), sin_pago: entero(l.sin_pago), emisor: entero(l.emisor),
                  viejas: entero(l.viejas) } : null
  }).filter((x): x is ResumenLocal => x !== null)
  return { total: entero(o.total), sin_foto: entero(o.sin_foto), sin_pago: entero(o.sin_pago), emisor: entero(o.emisor), viejas: entero(o.viejas),
           viejas_sin_pago: Math.min(entero(o.viejas), entero(o.viejas_sin_pago)), locales }
}

/** El grupo de una fila: «sin foto», «sin factura física y sin pago» (308) o «no conocemos al emisor». */
export const grupoDe = (s: Suelta): GrupoSuelta => (s.sin_papel ? 'sin_pago' : s.caso)

/** Abiertas agrupadas (primero «sin foto», después «sin factura física y sin pago», al final el emisor), la más vieja primero. */
export function agrupar(abiertas: Suelta[]): { caso: GrupoSuelta; filas: Suelta[] }[] {
  const orden = (a: Suelta, b: Suelta) => (b.dias - a.dias) || (a.fecha_emision ?? '').localeCompare(b.fecha_emision ?? '') || a.id.localeCompare(b.id)
  return (['sin_foto', 'sin_pago', 'emisor'] as GrupoSuelta[])
    .map(caso => ({ caso, filas: abiertas.filter(s => grupoDe(s) === caso).sort(orden) }))
    .filter(g => g.filas.length > 0)
}

/** Una fila va en rojo si pasó una semana: desde la emisión, o (308) desde que venció la espera de la marca. */
export const filaRoja = (s: Pick<Suelta, 'dias' | 'dias_aviso'>): boolean => s.dias > (s.dias_aviso ?? 0) + 7
/** 308: la línea gris de una fila de un proveedor marcado. */
export const textoSinPapel = (s: Pick<Suelta, 'dias_aviso'>): string =>
  `Se paga sin factura física: avisa a los ${s.dias_aviso} días sin pago unido`

// ── Textos ───────────────────────────────────────────────────────────────────────────────────────────────────────
/** «a sin foto · c sin pago · b de un emisor que no conocemos» (sin la parte que da 0; «sin pago» es de la 308). */
export function detalleTarjeta(r: Pick<ResumenSueltas, 'sin_foto' | 'emisor'> & { sin_pago?: number }): string {
  const sinPago = r.sin_pago ?? 0
  return [r.sin_foto > 0 ? `${r.sin_foto} sin foto` : '', sinPago > 0 ? `${sinPago} sin pago` : '',
          r.emisor > 0 ? `${r.emisor} de un emisor que no conocemos` : '']
    .filter(Boolean).join(' · ')
}
/** Con 0 la tarjeta no se dibuja. */
export const tarjetaVisible = (r: ResumenSueltas | null): r is ResumenSueltas => !!r && r.total > 0
/** Si alguna tiene más de 7 días (o, con la marca de la 308, pasó su espera hace más de 7), el número va en rojo. */
export const tarjetaRoja = (r: ResumenSueltas): boolean => r.viejas > 0

export function textoTotal(total: number | null, moneda: string | null): string {
  if (total == null) return '—'
  return moneda === 'USD' ? fd(total) : moneda && moneda !== 'CRC' ? `${moneda} ${total.toLocaleString('es-CR')}` : fi(total)
}
export const textoHace = (dias: number): string => (dias === 0 ? 'hoy' : dias === 1 ? 'hace 1 día' : `hace ${dias} días`)
export const textoPospuesta = (veces: number): string | null =>
  veces <= 0 ? null : veces === 1 ? 'pospuesta 1 vez' : `pospuesta ${veces} veces`
export const textoMasTarde = (hasta: string): string => `Te la vuelvo a mostrar el ${fmtDate(hasta)}.`
export const TEXTO_DESCARTADA = 'Descartada. Se puede deshacer desde "Resueltas".'

/** «Otro» pide una nota de 3 letras o más; los demás motivos, nota opcional (si viene, 3 caracteres o más). */
export function errorDescarte(motivo: MotivoDescarte | null, nota: string): string | null {
  if (!motivo) return 'Elegí un motivo.'
  const n = nota.trim()
  if (motivo === 'otro' && n.replace(/[^\p{L}]/gu, '').length < 3) return 'Con «Otro», escribí el motivo (3 letras o más).'
  if (n !== '' && n.length < 3) return 'La nota tiene que tener 3 caracteres o más (o dejala vacía).'
  return null
}

// ── Memoria de 5 minutos del número de la tarjeta (en el equipo, por usuario) ───────────────────────────────────────
export const MEMORIA_MS = 5 * 60 * 1000
export const claveMemoria = (usuario: string) => `satori-fe-sueltas-resumen:${usuario}`

export function leerMemoria(usuario: string, ahora: number): ResumenSueltas | null {
  try {
    const raw = localStorage.getItem(claveMemoria(usuario))
    if (!raw) return null
    const o = JSON.parse(raw) as { en?: unknown; datos?: unknown }
    const en = typeof o.en === 'number' ? o.en : NaN
    if (!Number.isFinite(en) || ahora - en >= MEMORIA_MS || ahora < en) return null
    return leerResumen(o.datos)
  } catch {
    return null
  }
}
export function guardarMemoria(usuario: string, ahora: number, datos: ResumenSueltas): void {
  try { localStorage.setItem(claveMemoria(usuario), JSON.stringify({ en: ahora, datos })) } catch { /* sin almacenamiento: se relee */ }
}
/** Después de «Más tarde», «Descartar» o «Deshacer»: la tarjeta se relee la próxima vez. */
export function olvidarMemoria(usuario: string): void {
  try { localStorage.removeItem(claveMemoria(usuario)) } catch { /* nada */ }
}
/** Fase 2 (288): una decisión del Cruce o de «Emisores sin proveedor» puede cambiar la lista: se olvida el número guardado
 *  de cualquier usuario de este equipo (esas pantallas no saben de quién es la memoria). */
export function olvidarMemoriaSueltas(): void {
  try {
    const prefijo = claveMemoria('')
    const claves: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k && k.startsWith(prefijo)) claves.push(k)
    }
    claves.forEach(k => localStorage.removeItem(k))
  } catch { /* sin almacenamiento: nada que olvidar */ }
}

// ── Fase 2 (288): después de «Deshacer» en el Cruce ──────────────────────────────────────────────────────────────────
export interface EstadoSuelta { suelta: boolean; caso: CasoSuelta | null; pospuesta_hasta: string | null }
export function leerEstadoSuelta(raw: unknown): EstadoSuelta {
  const o = obj(raw)
  return { suelta: o.suelta === true, caso: esCaso(o.caso) ? o.caso : null, pospuesta_hasta: txt(o.pospuesta_hasta) }
}
export const TEXTO_DESHACER_CRUCE = 'Listo: volvió al cruce automático.'
/** El aviso del Cruce después de «Deshacer»: si la factura quedó suelta lo dice; si no se pudo saber, el texto de siempre. */
export function textoDeshacerCruce(e: EstadoSuelta | null): string {
  if (!e) return TEXTO_DESHACER_CRUCE
  if (e.suelta) return `${TEXTO_DESHACER_CRUCE} Volvió a «🧾 Facturas sueltas» (${TITULO_CASO[e.caso ?? 'sin_foto']}).`
  if (e.pospuesta_hasta) return `${TEXTO_DESHACER_CRUCE} En «🧾 Facturas sueltas» está con «Más tarde» hasta el ${fmtDate(e.pospuesta_hasta)}.`
  return TEXTO_DESHACER_CRUCE
}

/** Quién ve la tarjeta y la lista (la base lo vuelve a validar). El cajero no. */
export const veSueltas = (rol: string): boolean => rol === 'owner' || rol === 'contador' || rol === 'manager'
export const RUTA_SUELTAS = '/facturas-sueltas'
