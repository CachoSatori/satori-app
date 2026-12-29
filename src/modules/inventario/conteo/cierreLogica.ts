// Cierre del conteo por el jefe del área (mig 307) · lógica pura: leer lo que manda la base y decir qué falta. La base decide
// todo (quién cierra, qué vale, qué sale); acá solo se muestra. Nunca stock, costo ni proveedor.
import { horaCR, dateCR } from '../../../shared/utils'
import { fechaLarga, numeroTexto, pendienteDe, resuelto, valorTexto, type Area, type LugarConteo, type ProductoConteo, type ValorLinea } from './conteoLogica'
import type { ItemCola } from './colaConteo'
import type { Borrador } from './almacenAparato'

type O = Record<string, unknown>
const o = (d: unknown): O => (d && typeof d === 'object' && !Array.isArray(d) ? d as O : {})
const a = (d: unknown): unknown[] => (Array.isArray(d) ? d : [])
const s = (x: unknown): string => (typeof x === 'string' ? x : '')
const sn = (x: unknown): string | null => (typeof x === 'string' && x ? x : null)
const n = (x: unknown): number => (Number.isFinite(Number(x)) ? Number(x) : 0)
const nn = (x: unknown): number | null => (x === null || x === undefined || !Number.isFinite(Number(x)) ? null : Number(x))

export type EstadoLugarCierre = 'listo' | 'a_medias' | 'sin_contar' | 'a_confirmar' | 'reconteo' | 'vale' | 'vale_a_medias' | 'vale_reconteo'
const ESTADOS: readonly string[] = ['listo', 'a_medias', 'sin_contar', 'a_confirmar', 'reconteo', 'vale', 'vale_a_medias', 'vale_reconteo']
export interface Distinto { producto_id: string; nombre: string; unidad: string; cantidad: number; confirmado: boolean; fecha: string | null; vezPasada: number | null }
export interface LugarCierre {
  id: string; nombre: string; estado: EstadoLugarCierre; total: number; contados: number; faltan: string[]
  salen: string[]; quedan: { id: string; nombre: string; antes: number | null }[]; distintos: Distinto[]; motivoReconteo: string | null
  /** Ya vale completo y sin reconteo pedido: la base no acepta contarlo de nuevo. */
  bloqueado: boolean
}
/** Lugar que no deja arrancar el stock: no tiene productos, o lo dieron de baja ese día sin contarlo. */
export interface LugarAparte { nombre: string; motivo: 'sin_productos' | 'de_baja' }
export interface ResumenCierre { total: number; contados: number; lugaresTotal: number; lugaresContados: number; lugares: LugarCierre[]; aparte: LugarAparte[] }
export type EstadoCorreo = 'pendiente' | 'enviando' | 'enviado' | 'fallo'
export interface Cierre {
  id: string; n: number; tipo: 'completo' | 'a_medias'; tardio: boolean; cerradoEn: string; quien: string; aparato: string | null
  contados: number; total: number
  /** `solo`: lo reabrió un conteo que llegó después del cierre, no una persona. */
  reabierto: { en: string; motivo: string; por: string | null; solo: boolean } | null
  correo: { estado: EstadoCorreo; en: string | null; error: string | null; contador: boolean | null }
}
/** `yaVale`: gerencia ya aprobó todo lo contado ese día (`undefined` = no se pudo saber). Lo completa `useCierre`; la base no lo manda. */
export interface Anterior { fecha: string; yaVale?: boolean }
export interface VerCierre {
  disponible: boolean; fecha: string; huella: string; sePuedeContar: boolean; cierre: Cierre | null
  /** El conteo de antes, si quedó sin cerrar (el día 1 y los lunes cambian la fecha). */
  anterior: Anterior | null
  jefes: { id: string; nombre: string }[]; resumen: ResumenCierre
}

export function parsearResumen(d: unknown): ResumenCierre {
  const r = o(d)
  return { total: n(r.total), contados: n(r.contados), lugaresTotal: n(r.lugares_total), lugaresContados: n(r.lugares_contados),
    aparte: a(r.aparte).map(x => ({ nombre: s(o(x).nombre), motivo: o(x).motivo === 'de_baja' ? 'de_baja' as const : 'sin_productos' as const })),
    lugares: a(r.lugares).map(x => {
      const l = o(x)
      // un estado que esta app no conoce se trata como «a medias»: nunca como listo
      return { id: s(l.id), nombre: s(l.nombre), estado: (ESTADOS.includes(s(l.estado)) ? s(l.estado) : 'a_medias') as EstadoLugarCierre, total: n(l.total), contados: n(l.contados),
        faltan: a(l.faltan).map(s).filter(Boolean), salen: a(l.salen).map(y => s(o(y).nombre)).filter(Boolean),
        quedan: a(l.quedan).map(y => ({ id: s(o(y).id), nombre: s(o(y).nombre), antes: nn(o(y).antes) })),
        distintos: a(l.distintos).map(y => { const v = o(y); return { producto_id: s(v.producto_id), nombre: s(v.nombre), unidad: s(v.unidad), cantidad: n(v.cantidad),
          confirmado: v.confirmado === true, fecha: sn(v.fecha), vezPasada: nn(v.vez_pasada) } }),
        motivoReconteo: sn(l.reconteo_motivo), bloqueado: l.bloqueado === true }
    }) }
}
export function parsearCierre(d: unknown): Cierre | null {
  const c = o(d)
  if (!s(c.id)) return null
  const re = c.reabierto ? o(c.reabierto) : null
  const co = o(c.correo)
  return { id: s(c.id), n: n(c.n), tipo: c.tipo === 'completo' ? 'completo' : 'a_medias', tardio: c.tardio === true, cerradoEn: s(c.cerrado_en), quien: s(c.quien) || '?',
    aparato: sn(c.aparato), contados: n(c.contados), total: n(c.total),
    reabierto: re ? { en: s(re.en), motivo: s(re.motivo), por: sn(re.por), solo: re.solo === true } : null,
    correo: { estado: (['pendiente', 'enviando', 'enviado'].includes(s(co.estado)) ? s(co.estado) : 'fallo') as EstadoCorreo, en: sn(co.en), error: sn(co.error),
      contador: typeof co.contador === 'boolean' ? co.contador : null } }
}
export function parsearVer(d: unknown): VerCierre {
  const r = o(d)
  return { disponible: r.disponible === true, fecha: s(r.fecha), huella: s(r.huella), sePuedeContar: r.se_puede_contar === true, cierre: parsearCierre(r.cierre),
    anterior: s(o(r.anterior).fecha) ? { fecha: s(o(r.anterior).fecha) } : null,
    jefes: a(r.jefes).map(x => ({ id: s(o(x).id), nombre: s(o(x).nombre) })).filter(x => x.id), resumen: parsearResumen(r.resumen) }
}

export const cerrado = (c: Cierre | null | undefined): boolean => !!c && !c.reabierto

/** ¿Queda completo si se cierra ahora con esos números confirmados? (La base lo vuelve a decidir.) */
export function quedaCompleto(r: ResumenCierre, confirmados: ReadonlySet<string>): boolean {
  return r.lugares.length > 0 && r.aparte.length === 0 && r.lugares.every(l => l.faltan.length === 0
    && (l.estado === 'listo' || l.estado === 'vale' || (l.estado === 'a_confirmar' && l.quedan.length === 0 && l.distintos.every(d => d.confirmado || confirmados.has(claveDistinto(l, d))))))
}
/** ¿El lugar vale si se cierra ahora? Solo entonces salen de él los que «no están acá». `confirmados`: lo marcado en pantalla. */
export const valeAlCerrar = (l: LugarCierre, confirmados: ReadonlySet<string> = new Set()): boolean => l.estado === 'listo' || l.estado === 'a_medias'
  || (l.estado === 'a_confirmar' && l.contados > 0 && l.distintos.every(d => d.confirmado || confirmados.has(claveDistinto(l, d))))
/** Lo que queda sin número: lo que falta y, si el lugar no vale, también los que dijeron que no están (no salen). */
export const pendientesDe = (l: LugarCierre, confirmados?: ReadonlySet<string>): string[] =>
  [...l.faltan, ...(valeAlCerrar(l, confirmados) ? [] : l.salen.map(n => `${n} (dijeron que no está acá)`))]
export const textoAparte = (x: LugarAparte): string => (x.motivo === 'sin_productos'
  ? `Lugar sin productos: ${x.nombre}. Mientras esté así, el stock no arranca. Si no se usa, dalo de baja en «Lugares y orden»: el próximo conteo ya no lo pide.`
  : `Lugar dado de baja sin conteo: ${x.nombre}. Por eso el stock no arranca de este conteo; el próximo ya no lo pide.`)
export const claveDistinto = (l: LugarCierre, d: Distinto): string => `${l.id}:${d.producto_id}`
/** La marca «está bien» del jefe vale para ESE número de ese conteo: sigue puesta al recargar o al ir a contar y volver; si el número cambió, se pide de nuevo. */
export const claveMarca = (fecha: string, l: LugarCierre, d: Distinto): string => `${fecha}|${claveDistinto(l, d)}|${d.cantidad}`
export const confirmadosDe = (v: VerCierre, marcas: ReadonlySet<string>): ReadonlySet<string> =>
  new Set(v.resumen.lugares.flatMap(l => l.distintos.filter(d => marcas.has(claveMarca(v.fecha, l, d))).map(d => claveDistinto(l, d))))

/** ¿Todo lo contado ya vale sin que el jefe cierre? Un lugar que nadie contó no cambia nada: de una fecha pasada ya no se cuenta. */
export const todoVale = (r: ResumenCierre): boolean => {
  const vale = (l: LugarCierre) => l.estado === 'vale' || l.estado === 'vale_a_medias' || l.estado === 'vale_reconteo'
  return r.lugares.some(vale) && r.lugares.every(l => vale(l) || l.estado === 'sin_contar')
}

/** Qué se dice de un lugar que no queda bien cerrado ('' = nada). `sePuedeContar`: si no, no se pide contar ni terminar nada. */
export function textoLugar(l: LugarCierre, sePuedeContar = true): string {
  const motivo = l.motivoReconteo ? ` («${l.motivoReconteo}»)` : ''
  switch (l.estado) {
    case 'sin_contar': return 'Nadie lo contó.'
    case 'reconteo': return `Pidieron contarlo de nuevo${motivo} y todavía no llegó: lo contado antes no vale.`
    case 'vale_reconteo': return `Pidieron contarlo de nuevo${motivo} y todavía no llegó: sigue valiendo el anterior.`
    default: if (l.estado === 'vale_a_medias' && l.faltan.length === 0) return sePuedeContar ? 'Vale, pero quedó a medias.' : 'Vale lo contado; quedó a medias.'
      return l.faltan.length > 0 ? `Contados ${l.contados} de ${l.total}.` : ''
  }
}
export const textoDistinto = (d: Distinto): string =>
  `${numeroTexto(d.cantidad)} ${d.unidad}${d.vezPasada !== null ? ` · la vez pasada${d.fecha ? ` (${fechaLarga(d.fecha)})` : ''}: ${numeroTexto(d.vezPasada)}` : ''}`

const diaHora = (iso: string) => (iso ? `${dateCR(iso).slice(8, 10)}/${dateCR(iso).slice(5, 7)} ${horaCR(iso)}` : '')
export const textoCierre = (c: Cierre): string => `Cerrado ${c.tipo === 'completo' ? 'completo' : 'a medias'} por ${c.quien} · ${diaHora(c.cerradoEn)}${c.tardio ? ' · tarde' : ''} · ${c.contados} de ${c.total} productos`
export const textoReabierto = (c: Cierre): string => (!c.reabierto ? '' : c.reabierto.solo ? 'Llegó un conteo después del cierre: hay que cerrarlo de nuevo.'
  : `Lo reabrió ${c.reabierto.por ?? 'gerencia'} · ${diaHora(c.reabierto.en)}: «${c.reabierto.motivo}».`)

/** El correo, dicho para la pantalla. `mal`: no salió y se puede reenviar. */
export function textoCorreo(c: Cierre): { texto: string; mal: boolean } {
  const { estado, en, error, contador } = c.correo
  if (estado === 'enviado') return contador === false
    ? { texto: `El correo salió${en ? ` ${diaHora(en)}` : ''}, pero no le llegó al contador: falta configurar su correo. Avisá al dueño; cuando esté, reenvialo.`, mal: true }
    : { texto: `Correo al contador: enviado${en ? ` ${diaHora(en)}` : ''}.`, mal: false }
  if (estado === 'enviando') return { texto: 'Correo al contador: saliendo…', mal: false }
  if (estado === 'pendiente') return { texto: 'El correo al contador todavía no salió.', mal: true }
  return { texto: /^falta_/.test(error ?? '') ? 'El correo al contador no salió: falta configurarlo. Avisá al dueño.' : 'El correo al contador no salió. El cierre quedó igual.', mal: true }
}

/** Lo que este aparato todavía no mandó del área: con algo de esto no se cierra (la base no lo tiene). «Confirmar» sí está en la base. */
export interface SinMandar { cola: string[]; rechazados: string[]; borradores: { id: string; nombre: string }[] }
/** Números tecleados y sin guardar. Traban el cierre SOLO si ese lugar todavía se puede contar: en uno que ya vale completo, o de una
 *  fecha que ya cerró, no hay forma de mandarlos. Esos no se borran ni se callan: se avisan. */
export function separarBorradores(f: SinMandar, v: VerCierre): { traban: string[]; noEntran: string[]; yaValian: string[] } {
  const vale = (id: string) => v.resumen.lugares.find(l => l.id === id)?.bloqueado === true
  const bloqueado = (id: string) => !v.sePuedeContar || vale(id)
  return { traban: f.borradores.filter(b => !bloqueado(b.id)).map(b => b.nombre), noEntran: f.borradores.filter(b => bloqueado(b.id) && !vale(b.id)).map(b => b.nombre), yaValian: f.borradores.filter(b => vale(b.id)).map(b => b.nombre) }
}
/** Lo tecleado en este aparato en un lugar que ya no se abre (el jefe cerró en otra tablet, o ya se aprobó): producto por producto, para
 *  poder pasarlo. Lo que es igual a lo que ya tiene la base no se avisa. De un lugar aprobado completo la base no manda los números
 *  (302): `sinComparar`, puede que ya estén contados igual y el texto lo dice. */
export interface NoEntro { id: string; nombre: string; lineas: string[]; sinComparar: boolean }
export function noEntraron(lugares: readonly LugarConteo[], borrador: (l: LugarConteo) => Borrador | null, noSeAbre: (l: LugarConteo) => boolean): NoEntro[] {
  return lugares.filter(noSeAbre).flatMap(l => {
    const enBase = new Map((l.envio?.lineas ?? []).map(x => [x.producto_id, x.cantidad]))
    const lineas = Object.entries(borrador(l)?.valores ?? {}).filter(([p, v]) => resuelto(v)
      && !(v.no_esta ? l.envio?.no_esta?.includes(p) : enBase.get(p) === v.cantidad))
      .map(([p, v]) => { const x = l.productos.find(y => y.id === p); return `${x?.nombre ?? 'Un producto'}: ${valorTexto(v)}${v.no_esta || !x ? '' : ` ${x.unidad}`}` })
    return lineas.length > 0 ? [{ id: l.id, nombre: l.nombre, lineas, sinComparar: l.envio?.aprobado === true }] : []
  })
}
export function sinMandar(p: { lugares: readonly LugarConteo[]; cola: readonly ItemCola[]; local: string; area: Area; fecha: string; borrador: (l: LugarConteo) => Borrador | null }): SinMandar {
  const deArea = p.cola.filter(i => i.local === p.local && i.area === p.area && i.fecha_catalogo === p.fecha)
  const nombre = (id: string) => p.lugares.find(l => l.id === id)?.nombre ?? 'Un lugar'
  const de = (estado: ItemCola['estado']) => [...new Set(deArea.filter(i => i.estado === estado).map(i => nombre(i.envio.lugar_id)))]
  return { cola: de('pendiente'), rechazados: de('rechazado'),
    borradores: p.lugares.filter(l => Object.values(p.borrador(l)?.valores ?? {}).some(resuelto)).map(l => ({ id: l.id, nombre: l.nombre })) }
}

// ── «Terminé: revisar y cerrar»: lo que falta, en una lista ─────────────────────────────────────────────────────────
/** Con más que esto, una tarjeta por lugar y sin el 0 de un toque. */
export const TOPE_DE_UNA = 10
/** Un lugar que se puede contar ahora, con lo que esta tablet sabe de él (base, cola y lo tecleado). `enDuda`: lo tecleado acá que espera respuesta y no sale. */
export interface LugarParaCerrar { lugar: LugarConteo; valores: Readonly<Record<string, ValorLinea>>; enDuda: ReadonlySet<string> }
/** Lo tecleado en el aparato que pide una respuesta («¿son gramos?», «muy distinto»): frena el envío de todo el lugar. */
export const enDudaDe = (l: LugarConteo, tecleado: Readonly<Record<string, ValorLinea>> | undefined): ReadonlySet<string> =>
  new Set(l.productos.filter(p => tecleado?.[p.id] && pendienteDe(tecleado[p.id], p) !== null).map(p => p.id))
export const claveFila = (lugar: string, producto: string): string => `${lugar}:${producto}`
/** Dijeron «no está acá», pero antes lo habían contado: la base lo deja en el lugar, sin número. */
const seQueda = (l: LugarCierre | null, p: ProductoConteo) => l?.quedan.find(q => q.id === p.id) ?? null
/** ¿Le falta algo a ese producto? `contestados`: lo que se respondió en esta lista. */
export const faltaEn = (x: LugarParaCerrar, l: LugarCierre | null, p: ProductoConteo, contestados: ReadonlySet<string>): boolean =>
  !resuelto(x.valores[p.id]) || x.enDuda.has(p.id) || (seQueda(l, p) !== null && !contestados.has(claveFila(x.lugar.id, p.id)))
/** Las filas de un lugar: lo que falta y lo ya contestado acá (una fila contestada no se va: nada se mueve bajo el dedo). */
export const filasDe = (x: LugarParaCerrar, l: LugarCierre | null, contestados: ReadonlySet<string>): ProductoConteo[] =>
  x.lugar.productos.filter(p => contestados.has(claveFila(x.lugar.id, p.id)) || faltaEn(x, l, p, contestados))
/** Por qué está en la lista, si no es «sin responder». */
export function motivoFila(x: LugarParaCerrar, l: LugarCierre | null, p: ProductoConteo, contestados: ReadonlySet<string>): string | null {
  if (x.enDuda.has(p.id)) return `Anotaste ${valorTexto(x.valores[p.id])}: falta revisarlo`
  const q = contestados.has(claveFila(x.lugar.id, p.id)) || !x.valores[p.id]?.no_esta ? null : seQueda(l, p)
  return q ? `Dijeron que no está acá${q.antes ? `, pero antes contaron ${numeroTexto(q.antes)}` : ', pero después lo volvieron a poner'}` : null
}
/** Lo que falta según la base y no se puede contestar en la lista (la fecha ya cerró, o la tablet no tiene ese producto). */
export const faltaSinFila = (l: LugarCierre, filas: readonly ProductoConteo[], confirmados: ReadonlySet<string>): string[] => {
  const enFila = new Set(filas.map(p => p.nombre))
  return pendientesDe(l, confirmados).filter(n => !enFila.has(n))
}

/** Todos los lugares mandados y nadie cerró: lo que se avisa al abrir la tablet. */
export interface FaltaCerrar { lugares: number; sinNumero: number }
export function faltaCerrar(v: VerCierre): FaltaCerrar | null {
  const ls = v.resumen.lugares
  if (!v.disponible || cerrado(v.cierre) || ls.length === 0 || todoVale(v.resumen)) return null
  if (ls.some(l => l.estado === 'sin_contar' || l.estado === 'reconteo' || l.estado === 'vale_reconteo')) return null
  return { lugares: ls.length, sinNumero: ls.reduce((x, l) => x + l.faltan.length, 0) }
}

/** Último día para contar esa fecha, como la base (`_inv_cierre_contable`): el siguiente, salvo que ese día ya empiece otro conteo (lunes o día 1). */
export function ultimoDia(fecha: string): string {
  const d = new Date(`${fecha}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.getUTCDay() === 1 || d.getUTCDate() === 1 ? fecha : d.toISOString().slice(0, 10)
}
/** Hasta cuándo. Lo que vence es contar y corregir; cerrar se puede también después (queda «tarde») y vale lo contado. */
export function textoPlazo(fecha: string, hoy: string): string {
  const u = ultimoDia(fecha)
  const dia = fechaLarga(u).replace(/^./, c => c.toLowerCase())
  if (hoy > u) return `El plazo para contar y corregir venció el ${dia}. Cerralo con lo que hay.`
  return hoy === u ? 'Hay tiempo hasta hoy a la medianoche. Después ya no se puede contar ni corregir.'
    : `Hay tiempo hasta mañana, ${dia}, a la medianoche. Después ya no se puede contar ni corregir.`
}
