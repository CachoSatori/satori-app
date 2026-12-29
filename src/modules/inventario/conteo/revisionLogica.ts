// Inventario C3 · revisión del encargado y aprobación del conteo (funciones de la 244, 247 y 254).
//
// Lógica pura, sin red ni DOM. Reglas que esta capa hace cumplir en la pantalla (la base las vuelve a decidir):
//   · Estado de cada lugar en una fecha: ✓ contado y aprobado · contado sin aprobar · ◐ parcial · ◐ aprobado a medias · sin contar. Vale el
//     envío VIGENTE que no es de prueba («vale el último»); los reemplazados solo se cuentan.
//   · El encargado que contó no aprueba (I16): ni con su sesión ni con su nombre elegido en el aparato. El owner sí, también
//     lo que contó o mandó él (295, decisión del dueño del 21-dic). Un parcial lo aprueba
//     solo el owner (301): vale lo contado, lo demás queda sin número y el área no se ancla.
//     Solo owner y manager aprueban; el contador lee.
//   · 247: un envío con números «a confirmar» (fuera de banda sin confirmar) no se aprueba: primero el encargado los
//     confirma uno por uno (`inv_conteo_confirmar_fuera`, el owner o un manager que no contó) o se vuelve a contar.
//   · 254: lo aprobado no se pisa. «Pedir reconteo» (owner o manager del local, con motivo) deja mandar uno nuevo para
//     ese lugar y fecha; un envío sin aprobar con reconteo pedido no se aprueba (se aprueba el nuevo).
//   · Consumo de un lugar = la vez pasada (último conteo APROBADO del lugar, de una fecha anterior) + compras y NC
//     entre las dos fechas − lo contado. Conteo a la APERTURA (D-G22-2): un flujo del día de la vez pasada va después
//     de ella, y uno del día del conteo nuevo, después del nuevo → ventana [vez pasada, conteo).
//   · Nunca un cero inventado: sin vez pasada, sin número, con un movimiento de un tipo que no se sabe sumar, o con el
//     producto en más de un lugar del área o en las dos áreas (304; la compra no se reparte), el consumo es «—». «Esperado»
//     es «—» hasta que haya recetas.
import { numeroTexto, type Area } from './conteoLogica'
import { proximoDia1 } from './aparteLogica'
import { diaCorto } from './frecuenciaLogica'

const txt = (x: unknown): string => (typeof x === 'string' ? x : '')
const txtN = (x: unknown): string | null => (typeof x === 'string' && x ? x : null)
const num = (x: unknown): number | null => {
  if (x === null || x === undefined || x === '') return null
  const n = typeof x === 'number' ? x : Number(x)
  return Number.isFinite(n) ? n : null
}
const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {})
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : [])

// ── Revisión (inv_conteo_revision) ──────────────────────────────────────────────────────────────────────────────────
export interface PersonaRef { id: string; nombre: string }
export interface AparatoRef { nombre: string; habilitado_por: string | null; habilitado_por_nombre: string | null; habilitado_en: string | null }
export interface EnvioRevision {
  id: string
  lugar_id: string
  lugar: string
  tipo: string
  estado: string
  enviado_en: string
  recibido_en: string
  conto: string | null
  empleado_id: string
  origen: 'aparato' | 'sesion'
  sesion: PersonaRef | null
  aparato: AparatoRef | null
  aprobado_por: PersonaRef | null
  aprobado_en: string | null
  lineas: number
  fuera_banda: number
  /** 247: líneas fuera de banda sin confirmar. Con alguna, el envío no se aprueba. */
  a_confirmar: number
  /** 254: reconteo pedido por el encargado (con motivo). */
  reconteo: ReconteoRef | null
  /** 302: productos que quien contó dijo que no están en este lugar. */
  no_esta?: NoEsta[]
  /** 302: respuestas de otra persona que alguien cambió ese día en ese lugar. */
  cambios?: CambioRespuesta[]
}
/** `antes` / `ahora`: el número, o null si era «no está en este lugar». */
export interface CambioRespuesta { producto_id: string; antes: number | null; ahora: number | null; quien: string | null }
/** `antes`: el número que había en el conteo que reemplazó, si había (otra persona sí lo vio). */
export interface NoEsta {
  producto_id: string; nombre: string; quien: string | null; en: string | null; antes: number | null; otrosLugares: number
  /** false: ya salió del lugar (lo sacó el jefe): no hay nada que decidir. */
  enLugar: boolean
  estado: 'propuesto' | 'sacado' | 'se_queda'
}
export interface ReconteoRef { motivo: string; en: string | null; por: PersonaRef | null }

const persona = (x: unknown): PersonaRef | null => {
  const o = obj(x)
  return txt(o.id) ? { id: txt(o.id), nombre: txt(o.nombre) } : null
}

export function parsearRevision(d: unknown): EnvioRevision[] {
  return arr(d).map(x => {
    const o = obj(x)
    const ap = o.aparato ? obj(o.aparato) : null
    return {
      id: txt(o.id), lugar_id: txt(o.lugar_id), lugar: txt(o.lugar), tipo: txt(o.tipo), estado: txt(o.estado),
      enviado_en: txt(o.enviado_en), recibido_en: txt(o.recibido_en), conto: txtN(o.conto), empleado_id: txt(o.empleado_id),
      origen: o.origen === 'aparato' ? 'aparato' as const : 'sesion' as const,
      sesion: persona(o.sesion),
      aparato: ap ? { nombre: txt(ap.nombre), habilitado_por: txtN(ap.habilitado_por),
        habilitado_por_nombre: txtN(ap.habilitado_por_nombre), habilitado_en: txtN(ap.habilitado_en) } : null,
      aprobado_por: persona(o.aprobado_por), aprobado_en: txtN(o.aprobado_en),
      lineas: num(o.lineas) ?? 0, fuera_banda: num(o.fuera_banda) ?? 0, a_confirmar: num(o.a_confirmar) ?? 0,
      reconteo: o.reconteo && txt(obj(o.reconteo).motivo)
        ? { motivo: txt(obj(o.reconteo).motivo), en: txtN(obj(o.reconteo).en), por: persona(obj(o.reconteo).por) } : null,
      ...(arr(o.cambios).length > 0 ? { cambios: arr(o.cambios).map(y => { const c = obj(y); return { producto_id: txt(c.producto_id), antes: num(c.antes), ahora: num(c.ahora), quien: txtN(c.quien) } }).filter(c => c.producto_id) } : {}),
      ...(arr(o.no_esta).length > 0 ? { no_esta: arr(o.no_esta).map(y => {
        const n = obj(y)
        return { producto_id: txt(n.producto_id), nombre: txt(n.nombre), quien: txtN(n.quien), en: txtN(n.en), antes: num(n.antes),
          otrosLugares: num(n.otros_lugares) ?? 0, enLugar: n.en_lugar !== false, estado: (n.estado === 'sacado' || n.estado === 'se_queda' ? n.estado : 'propuesto') as NoEsta['estado'] }
      }).filter(n => n.producto_id) } : {}),
    }
  }).filter(e => e.id && e.lugar_id)
}

export type EstadoRevision = 'aprobado' | 'aprobado_a_medias' | 'sin_aprobar' | 'parcial' | 'sin_contar'
export const TEXTO_ESTADO_REVISION: Readonly<Record<EstadoRevision, string>> = {
  aprobado: '✓ Contado y aprobado', aprobado_a_medias: '◐ Aprobado a medias', sin_aprobar: 'Contado sin aprobar', parcial: '◐ Parcial', sin_contar: 'Sin contar',
}

export interface LugarRevision {
  lugar_id: string
  nombre: string
  orden: number
  estado: EstadoRevision
  envio: EnvioRevision | null
  reemplazados: number
  /** El lugar ya no está en la configuración (dado de baja), pero tiene envíos esa fecha. */
  deBaja: boolean
}

/** El envío que vale de un lugar: el vigente que no es de prueba. */
export const envioQueVale = (envios: readonly EnvioRevision[]): EnvioRevision | null =>
  envios.find(e => e.estado === 'vigente' && e.tipo !== 'prueba') ?? null

export function estadoDeEnvio(e: EnvioRevision | null): EstadoRevision {
  if (!e) return 'sin_contar'
  if (e.tipo === 'parcial') return e.aprobado_en ? 'aprobado_a_medias' : 'parcial'
  if (e.tipo === 'completo') return e.aprobado_en ? 'aprobado' : 'sin_aprobar'
  return 'sin_contar'
}

/** Lugares del área (configuración vigente) + los que tienen envíos esa fecha aunque ya estén de baja. */
export function armarLugares(config: readonly { id: string; nombre: string; orden: number }[], envios: readonly EnvioRevision[]): LugarRevision[] {
  const porLugar = new Map<string, EnvioRevision[]>()
  for (const e of envios) porLugar.set(e.lugar_id, [...(porLugar.get(e.lugar_id) ?? []), e])
  const out: LugarRevision[] = config.map(l => {
    const es = porLugar.get(l.id) ?? []
    const v = envioQueVale(es)
    return { lugar_id: l.id, nombre: l.nombre, orden: l.orden, estado: estadoDeEnvio(v), envio: v,
      reemplazados: es.filter(e => e.estado === 'reemplazado').length, deBaja: false }
  })
  const vistos = new Set(config.map(l => l.id))
  for (const [id, es] of porLugar) {
    if (vistos.has(id)) continue
    const v = envioQueVale(es)
    out.push({ lugar_id: id, nombre: es[0].lugar, orden: Number.MAX_SAFE_INTEGER, estado: estadoDeEnvio(v), envio: v,
      reemplazados: es.filter(e => e.estado === 'reemplazado').length, deBaja: true })
  }
  return out
}

export function resumenEstados(ls: readonly LugarRevision[]): Record<EstadoRevision, number> {
  const r: Record<EstadoRevision, number> = { aprobado: 0, aprobado_a_medias: 0, sin_aprobar: 0, parcial: 0, sin_contar: 0 }
  for (const l of ls) r[l.estado]++
  return r
}

// ── ¿Puede aprobar? (la base decide igual; esto es para no ofrecer un botón que va a fallar) ──────────────────────────
export const ROLES_APRUEBAN: readonly string[] = ['owner', 'manager']
export const MOTIVO_I16 = 'Este lugar lo contaste vos: lo aprueba otro encargado o el owner (quien contó no aprueba).'
export const MOTIVO_PARCIAL = 'Este lugar está a medias: así solo lo aprueba el owner. Pedí que lo terminen.'
export const MOTIVO_SIN_NUMEROS = 'Este conteo no tiene ningún número: no hay qué aprobar. Pedí que lo cuenten; si los productos no van acá, se sacan en «Lugares».'
export const MOTIVO_ROL = 'Solo el owner y el manager del local aprueban; vos lo ves para leer.'
export const motivoAConfirmar = (n: number): string =>
  `${n === 1 ? 'Hay un número muy distinto' : `Hay ${n} números muy distintos`} a la vez pasada sin confirmar: confirmá ` +
  `${n === 1 ? 'esa línea' : 'cada línea'} con «Confirmar» o pedí que se vuelva a contar el lugar.`
export const MOTIVO_I16_CONFIRMAR = 'Este lugar lo contaste vos: lo confirma otro encargado o el owner (quien contó no confirma).'
export const MOTIVO_ROL_CONFIRMAR = 'Solo el owner y el manager del local confirman números muy distintos.'
export const SIN_SENAL = 'Sin señal: probá de nuevo en un rato.'

export type Aprobable = { ok: true } | { ok: false; motivo: string }
/** I16: el encargado que contó (con su sesión o su nombre en el aparato) no se aprueba solo. Al owner no lo frena (295). */
const frenaI16 = (rol: string, usuario: string, misEmpleados: readonly string[], e: EnvioRevision): boolean =>
  rol !== 'owner' && ((!!usuario && e.sesion?.id === usuario) || misEmpleados.includes(e.empleado_id))
export function puedeAprobar(rol: string, usuario: string, misEmpleados: readonly string[], e: EnvioRevision | null): Aprobable {
  if (!e) return { ok: false, motivo: 'Sin conteo para aprobar.' }
  if (!ROLES_APRUEBAN.includes(rol)) return { ok: false, motivo: MOTIVO_ROL }
  if (e.aprobado_en) return { ok: false, motivo: 'Ya está aprobado.' }
  if (e.estado !== 'vigente') return { ok: false, motivo: 'Ese envío fue reemplazado: se aprueba el último.' }
  if (e.tipo !== 'completo' && e.tipo !== 'parcial') return { ok: false, motivo: 'Un conteo de prueba no se aprueba.' }
  if (e.tipo === 'parcial' && rol !== 'owner') return { ok: false, motivo: MOTIVO_PARCIAL }
  // 302 · ronda 3: un completo sin números donde todo «no está» se aprueba si salen todos (lo controla puedeAprobarDejando)
  if (e.lineas === 0 && !(e.tipo === 'completo' && (e.no_esta ?? []).length > 0)) return { ok: false, motivo: MOTIVO_SIN_NUMEROS }
  if (frenaI16(rol, usuario, misEmpleados, e)) return { ok: false, motivo: MOTIVO_I16 }
  if (e.reconteo) return { ok: false, motivo: MOTIVO_RECONTEO_PEDIDO }
  if (e.a_confirmar > 0) return { ok: false, motivo: motivoAConfirmar(e.a_confirmar) }
  return { ok: true }
}

/** 302 · los que esperan decisión al aprobar, y los que salen por defecto: todos menos los que otra persona sí contó. */
export const dicenQueNo = (e: EnvioRevision | null): NoEsta[] => (e?.no_esta ?? []).filter(n => n.estado === 'propuesto' && n.enLugar)
export const salenPorDefecto = (ns: readonly NoEsta[]): string[] => ns.filter(n => !(n.antes !== null && n.antes > 0)).map(n => n.producto_id)

/** 302 · la base pide ver «dicen que no está acá» y esta pantalla no lo mandó (versión vieja en caché). */
export const MOTIVO_ACTUALIZAR_APP = 'Actualizá la app: esta versión no muestra los productos que dicen que no están en el lugar. Tocá «Actualizar» (o cerrá y abrí la app) y aprobalo de nuevo.'
export const MOTIVO_DEJAR = 'Si dejás productos en el lugar, el conteo queda a medias y así solo lo aprueba el dueño. Tocá «Pedir reconteo» para que les pongan número, o dejáselo al dueño.'
/** 302 · con lo que se deja en el lugar, ¿se puede aprobar? Dejar alguno es aprobar a medias: solo el owner. */
export const MOTIVO_TODOS_SALEN = 'Este conteo no tiene ningún número: se aprueba solo si salen todos del lugar. Marcalos a todos, o pedí reconteo si alguno sí va acá.'
export const puedeAprobarDejando = (a: Aprobable, rol: string, dejados: number, e?: EnvioRevision | null): Aprobable =>
  !a.ok || dejados === 0 ? a
    : e && e.lineas === 0 ? { ok: false, motivo: MOTIVO_TODOS_SALEN }      // sin números y algo queda: no hay qué aprobar
    : rol !== 'owner' ? { ok: false, motivo: MOTIVO_DEJAR } : a
/** 302 · texto de lo que alguien cambió: «Beto F. cambió 5 por «No está acá»». */
export const textoCambio = (c: CambioRespuesta): string => {
  const x = (n: number | null) => (n === null ? '«No está acá»' : celda(n))
  return `${c.quien ?? 'Otra persona'} cambió ${x(c.antes)} por ${x(c.ahora)}`
}

/** 301 · Confirmación de «Aprobar a medias»: cuántos productos del lugar tienen número y cuántos quedan sin contar. */
export function cuentaAMedias(filas: readonly Pick<FilaDetalle, 'contado'>[], noEstan = 0): { contados: number; total: number; sinContar: number; noEstan: number } {
  const contados = filas.filter(f => f.contado !== null).length
  return { contados, total: filas.length, sinContar: Math.max(0, filas.length - contados - noEstan), noEstan }
}
export function textoAMedias(c: { contados: number; total: number; sinContar: number; noEstan?: number }): string {
  const no = c.noEstan ? ` ${c.noEstan === 1 ? '1 sale' : `${c.noEstan} salen`} del lugar.` : ''
  const resto = c.sinContar === 0 ? '' : c.sinContar === 1 ? ' El otro queda sin número.' : ` Los otros ${c.sinContar} quedan sin número.`
  return `Se ${c.contados === 1 ? 'contó' : 'contaron'} ${c.contados} de ${c.total}.${no}${resto}`
}

// ── 254 · «Pedir reconteo» (307: owner, contador o manager del local; la base decide igual) ──────────────────────────────────────────
export const MOTIVO_RECONTEO_PEDIDO = 'Se pidió reconteo de este lugar: se aprueba el conteo nuevo cuando llegue.'
/** 307: piden reconteo y reabren el conteo. El contador, solo eso: no cuenta, no confirma y no aprueba. */
export const ROLES_REABREN: readonly string[] = ['owner', 'manager', 'contador']
export const MOTIVO_MIN = 3
export const MOTIVO_MAX = 200
/** ¿Ofrecer «Pedir reconteo»? Owner, manager o contador, sobre el envío vigente (no de prueba) que todavía no tiene pedido. */
export function puedePedirReconteo(rol: string, e: EnvioRevision | null): Aprobable {
  if (!e) return { ok: false, motivo: 'Nadie contó este lugar en esta fecha.' }
  if (!ROLES_REABREN.includes(rol)) return { ok: false, motivo: 'Piden reconteo el owner, el contador y el manager del local.' }
  if (e.estado !== 'vigente' || e.tipo === 'prueba') return { ok: false, motivo: 'Se pide reconteo del último envío.' }
  if (e.reconteo) return { ok: false, motivo: 'Ya se pidió reconteo de este lugar.' }
  return { ok: true }
}
/** Motivo tecleado → válido (sin espacios de más, de 3 a 200 letras) o null. */
export function motivoValido(t: string): string | null {
  const m = t.trim()
  return m.length >= MOTIVO_MIN && m.length <= MOTIVO_MAX ? m : null
}
/** Error de la base al pedir reconteo → texto para la pantalla (nunca el error crudo). */
export function textoErrorReconteo(code: string | undefined, mensaje: string): string {
  if (/ya cerró/.test(mensaje)) return 'Esa fecha de conteo ya cerró (se puede contar hasta el día siguiente): el reconteo no podría entrar.'
  if (/reemplazado/.test(mensaje)) return 'Ese envío fue reemplazado por uno más nuevo: actualizá y pedí el reconteo del último.'
  if (/motivo/.test(mensaje)) return `Escribí el motivo del reconteo (de ${MOTIVO_MIN} a ${MOTIVO_MAX} letras).`
  if (/planilla|prueba/.test(mensaje)) return 'Ese conteo no se recuenta (es de la planilla o de prueba).'
  if (/elegí productos/.test(mensaje)) return 'Alguno de esos productos ya no está en el lugar: actualizá la lista y elegí de nuevo.'
  if (/desconocido/.test(mensaje)) return 'Ese conteo ya no está: actualizá la lista.'
  if (code === '42501') return 'Piden reconteo el owner, el contador y el manager del local.'
  if (code === 'PGRST202' || code === '42883') return 'Esta función todavía no está en la base: avisá al owner.'
  return 'No se pudo pedir el reconteo. Probá de nuevo; si sigue, avisá al owner.'
}

/** ¿Puede confirmar las líneas «a confirmar» de este envío? Envío vigente; el owner siempre, el manager si no lo contó. */
export function puedeConfirmar(rol: string, usuario: string, misEmpleados: readonly string[], e: EnvioRevision | null): Aprobable {
  if (!e) return { ok: false, motivo: 'Sin conteo.' }
  if (!ROLES_APRUEBAN.includes(rol)) return { ok: false, motivo: MOTIVO_ROL_CONFIRMAR }
  if (e.estado !== 'vigente') return { ok: false, motivo: 'Ese envío fue reemplazado: se revisa el último.' }
  if (frenaI16(rol, usuario, misEmpleados, e)) return { ok: false, motivo: MOTIVO_I16_CONFIRMAR }
  return { ok: true }
}

/** Error de la base al aprobar → texto para la pantalla (nunca el error crudo). */
export function textoErrorAprobar(code: string | undefined, mensaje: string): string {
  if (/I16/.test(mensaje)) return MOTIVO_I16
  if (/reconteo/.test(mensaje)) return MOTIVO_RECONTEO_PEDIDO
  if (/sin confirmar/.test(mensaje)) {
    const n = Number(/hay (\d+) número/.exec(mensaje)?.[1])
    return motivoAConfirmar(Number.isFinite(n) && n > 0 ? n : 2)
  }
  if (/actualizá la app/.test(mensaje)) return MOTIVO_ACTUALIZAR_APP
  if (/no están acá|no está acá/.test(mensaje)) return 'La lista de «dicen que no está acá» cambió o no se vio: actualizá y miralo de nuevo antes de aprobar.'
  if (/si dejás productos/.test(mensaje)) return MOTIVO_DEJAR
  if (/a medias|no se aprueba/.test(mensaje)) return MOTIVO_PARCIAL
  if (/ningún número/.test(mensaje)) return MOTIVO_SIN_NUMEROS
  if (/reemplazado/.test(mensaje)) return 'Ese envío fue reemplazado por uno más nuevo: actualizá y aprobá el último.'
  if (/desconocido/.test(mensaje)) return 'Ese conteo ya no está: actualizá la lista.'
  if (code === '42501') return 'No podés aprobar conteos de este local.'
  return 'No se pudo aprobar. Probá de nuevo; si sigue, avisá al owner.'
}

/** Error de la base al confirmar «a confirmar» → texto para la pantalla (nunca el error crudo). */
export function textoErrorConfirmar(code: string | undefined, mensaje: string): string {
  if (/I16/.test(mensaje)) return MOTIVO_I16_CONFIRMAR
  if (/reemplazado/.test(mensaje)) return 'Ese envío fue reemplazado por uno más nuevo: actualizá y revisá el último.'
  if (/desconocido/.test(mensaje)) return 'Ese conteo ya no está: actualizá la lista.'
  if (code === '42501') return MOTIVO_ROL_CONFIRMAR
  if (code === 'PGRST202' || code === '42883') return 'Esta función todavía no está en la base: avisá al owner.'
  return 'No se pudo confirmar. Probá de nuevo; si sigue, avisá al owner.'
}

// ── Calendario del conteo (mismo que _inv_conteo_fecha de la 244): último lunes o día 1 que ya llegó ─────────────────
export function fechaCalendario(dia: string): string {
  const [y, m, d] = dia.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d))
  const isodow = ((t.getUTCDay() + 6) % 7) + 1
  const lunes = new Date(t.getTime() - (isodow - 1) * 86400000)
  const primero = new Date(Date.UTC(y, m - 1, 1))
  return (lunes > primero ? lunes : primero).toISOString().slice(0, 10)
}

// ── Detalle de un lugar ─────────────────────────────────────────────────────────────────────────────────────────────
export interface LineaConteo {
  producto_id: string
  cantidad: number
  gramos_confirmado: boolean
  fuera_banda: boolean
  fuera_confirmado: boolean
  /** A qué hora se contó (267). null = no quedó: vale el principio del día. */
  contado_en: string | null
}
export function parsearLineas(d: unknown): LineaConteo[] {
  return arr(d).map(x => {
    const o = obj(x)
    return { producto_id: txt(o.producto_id), cantidad: num(o.cantidad) ?? NaN, gramos_confirmado: o.gramos_confirmado === true,
      fuera_banda: o.fuera_banda === true, fuera_confirmado: o.fuera_confirmado === true, contado_en: txtN(o.contado_en) }
  }).filter(l => l.producto_id && Number.isFinite(l.cantidad))
}

export interface MovimientoFlujo { producto_id: string; cantidad: number; tipo: string; estado: string; fecha: string | null; recibido_en: string | null }
const inicioDia = (fecha: string, dias = 0): number => Date.parse(`${fecha}T06:00:00Z`) + dias * 86_400_000   // 00:00 de Costa Rica
/** 336: ¿llegó después de este conteo? La misma regla que inv_stock e inv_consumo_real: con hora de llegada manda la hora en que se
 *  contó el producto (sin hora, el principio del día; tope, el fin del día siguiente); sin hora de llegada, la fecha de la factura. */
export function llegoDespues(m: Pick<MovimientoFlujo, 'fecha' | 'recibido_en'>, fecha: string, contadoEn: string | null): boolean {
  if (!m.recibido_en) return (m.fecha ?? '') >= fecha
  const momento = Math.max(inicioDia(fecha), Math.min(contadoEn ? Date.parse(contadoEn) : inicioDia(fecha), inicioDia(fecha, 2)))
  return Date.parse(m.recibido_en) >= momento
}
const TIPOS_SUMAN = new Set(['compra', 'nc'])

export interface ProductoRef { id: string; nombre: string; unidad: string }
export interface FilaDetalle {
  producto_id: string
  nombre: string
  unidad: string
  contado: number | null
  vezPasada: number | null
  compras: number | null
  aConfirmar: number
  sinRegla: number
  /** Lugares activos del área en que está el producto (más de uno: el consumo del lugar no se puede saber). */
  lugares: number
  consumo: number | null
  /** 304: en ese período se contó en Barra y en Cocina: la compra es de las dos y el consumo de un lugar no se puede saber. */
  compartido: boolean
  /** «Esperado» (por recetas): no existe todavía. Siempre null → «—». */
  esperado: null
  fueraBanda: boolean
  fueraConfirmado: boolean
  gramosConfirmado: boolean
  /** Unidad g con un número chico que nadie confirmó (¿contó en kilos?). */
  pareceKilos: boolean
}

const redondear = (n: number) => Math.round(n * 1000) / 1000

export function armarDetalle(a: {
  productos: readonly ProductoRef[]
  lineas: readonly LineaConteo[]
  lineasPrevias: readonly LineaConteo[] | null
  fechaPrevia: string | null
  fecha: string
  movimientos: readonly MovimientoFlujo[]
  lugaresPorProducto: ReadonlyMap<string, number>
  compartidos: ReadonlySet<string>
}): FilaDetalle[] {
  const porId = new Map(a.productos.map(p => [p.id, p]))
  const lin = new Map(a.lineas.map(l => [l.producto_id, l]))
  const prev = new Map((a.lineasPrevias ?? []).map(l => [l.producto_id, l]))
  const ids = [...new Set([...a.productos.map(p => p.id), ...a.lineas.map(l => l.producto_id)])]
  return ids.map(id => {
    const p = porId.get(id)
    const l = lin.get(id) ?? null
    const unidad = p?.unidad ?? ''
    const vp = a.fechaPrevia ? prev.get(id)?.cantidad ?? null : null
    let compras: number | null = null
    let aConfirmar = 0
    let sinRegla = 0
    if (a.fechaPrevia) {
      compras = 0
      for (const m of a.movimientos) {
        if (m.producto_id !== id) continue
        if (!m.fecha && !m.recibido_en) continue
        if (!llegoDespues(m, a.fechaPrevia, prev.get(id)?.contado_en ?? null) || llegoDespues(m, a.fecha, l?.contado_en ?? null)) continue
        if (m.estado === 'a_confirmar') { aConfirmar++; continue }
        if (m.estado !== 'vigente') continue
        if (TIPOS_SUMAN.has(m.tipo)) compras += m.cantidad
        else sinRegla++
      }
      compras = redondear(compras)
    }
    const lugares = a.lugaresPorProducto.get(id) ?? 1
    const compartido = a.compartidos.has(id)
    const consumo = l && vp !== null && compras !== null && sinRegla === 0 && lugares <= 1 && !compartido
      ? redondear(vp + compras - l.cantidad) : null
    return {
      producto_id: id, nombre: p?.nombre ?? '(producto sin nombre)', unidad,
      contado: l ? l.cantidad : null, vezPasada: vp, compras, aConfirmar, sinRegla, lugares, consumo, compartido, esperado: null,
      fueraBanda: l?.fuera_banda ?? false, fueraConfirmado: l?.fuera_confirmado ?? false, gramosConfirmado: l?.gramos_confirmado ?? false,
      pareceKilos: !!l && unidad.trim().toLowerCase() === 'g' && !l.gramos_confirmado && l.cantidad > 0 && l.cantidad < 50,
    }
  })
}

/** Número para una celda: null es «—» (vacío no es cero; nunca un cero inventado). */
export function celda(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—'
  return n.toLocaleString('es-CR', { maximumFractionDigits: 3 })
}
/** «Esperado»: sin recetas no hay. Siempre «—», nunca 0. */
export const textoEsperado = (f: Pick<FilaDetalle, 'esperado'>): string => (f.esperado === null ? '—' : celda(f.esperado))

// ── Stock (inv_stock) ───────────────────────────────────────────────────────────────────────────────────────────────
export interface FilaStock {
  producto_id: string
  nombre: string
  unidad: string
  ancla: string | null
  conteo: number | null
  flujos: number
  stock: number | null
  negativo: boolean
  sin_total: boolean
  sin_regla: number
  compras_a_confirmar: number
  /** 304: se cuenta en las dos áreas: sin stock por área. `contado_aca` = lo que contó esta área en su último conteo. */
  compartido: boolean
  contado_aca: number | null
  /** 337: no se cuenta: no tiene número de stock, nunca 0. */
  no_se_cuenta: boolean
  /** 337: se cuenta solo el día 1: el número es de esa fecha. */
  mensual: boolean
}
export interface Stock { local: string; area: Area | string; fecha: string; ultima_ancla: string | null; productos: FilaStock[] }

export function parsearStock(d: unknown): Stock {
  const o = obj(d)
  return {
    local: txt(o.local), area: txt(o.area), fecha: txt(o.fecha), ultima_ancla: txtN(o.ultima_ancla),
    productos: arr(o.productos).map(x => {
      const p = obj(x)
      return {
        producto_id: txt(p.producto_id), nombre: txt(p.nombre), unidad: txt(p.unidad), ancla: txtN(p.ancla),
        conteo: num(p.conteo), flujos: num(p.flujos) ?? 0, stock: num(p.stock), negativo: p.negativo === true,
        sin_total: p.sin_total === true, sin_regla: num(p.sin_regla) ?? 0, compras_a_confirmar: num(p.compras_a_confirmar) ?? 0,
        compartido: p.compartido === true, contado_aca: num(p.contado_aca),
        no_se_cuenta: p.no_se_cuenta === true, mensual: p.frecuencia === 'mensual',
      }
    }).filter(p => p.producto_id),
  }
}

export type EstadoStock = 'negativo' | 'anclado' | 'sin_total' | 'sin_regla' | 'compartido' | 'no_se_cuenta'
export function estadoStock(f: FilaStock): EstadoStock {
  if (f.no_se_cuenta) return 'no_se_cuenta'   // 337: antes que todo lo demás
  if (f.compartido) return 'compartido'
  if (f.sin_total) return 'sin_total'
  if (f.sin_regla > 0 || f.stock === null) return 'sin_regla'
  if (f.negativo) return 'negativo'
  return 'anclado'
}

/** 337: de cuándo es el número de un mensual, o cuándo le toca si nadie lo contó. null = no es mensual. */
export function textoMensual(f: Pick<FilaStock, 'mensual' | 'ancla'>, fecha: string): string | null {
  if (!f.mensual) return null
  return f.ancla ? `una vez al mes: contado el ${diaCorto(f.ancla)}` : `una vez al mes: sin contar, toca el ${diaCorto(proximoDia1(fecha, false))}`
}

/**
 * Marca de la duda de unidad confirmada por quien contó. En un producto en g: «¿son gramos? confirmó que sí» (de siempre).
 * En uno por paquete (mig 287: «Sí, son N paquetes» a un número grande): «¿paquetes? confirmó N». Sin confirmación: null.
 */
export function marcaUnidadConfirmada(f: Pick<FilaDetalle, 'unidad' | 'contado' | 'gramosConfirmado'>): string | null {
  if (!f.gramosConfirmado) return null
  if (f.unidad.trim().toLowerCase() === 'g') return '¿son gramos? confirmó que sí'
  return `¿paquetes? confirmó ${numeroTexto(f.contado)}`
}
