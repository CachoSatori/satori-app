// Cierre del conteo por el jefe del área (mig 307) · lógica pura: leer lo que manda la base y decir qué falta. La base decide
// todo (quién cierra, qué vale, qué sale); acá solo se muestra. Nunca stock, costo ni proveedor.
import { horaCR, dateCR } from '../../../shared/utils'
import { fechaLarga, numeroTexto, resuelto, type Area, type LugarConteo } from './conteoLogica'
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
  salen: string[]; quedan: { nombre: string; antes: number | null }[]; distintos: Distinto[]; motivoReconteo: string | null
}
export interface ResumenCierre { total: number; contados: number; lugaresTotal: number; lugaresContados: number; lugares: LugarCierre[] }
export type EstadoCorreo = 'pendiente' | 'enviando' | 'enviado' | 'fallo'
export interface Cierre {
  id: string; n: number; tipo: 'completo' | 'a_medias'; tardio: boolean; cerradoEn: string; quien: string; aparato: string | null
  contados: number; total: number
  /** `solo`: lo reabrió un conteo que llegó después del cierre, no una persona. */
  reabierto: { en: string; motivo: string; por: string | null; solo: boolean } | null
  correo: { estado: EstadoCorreo; en: string | null; error: string | null; contador: boolean | null }
}
export interface VerCierre {
  disponible: boolean; fecha: string; huella: string; sePuedeContar: boolean; cierre: Cierre | null; jefes: { id: string; nombre: string }[]; resumen: ResumenCierre
}

export function parsearResumen(d: unknown): ResumenCierre {
  const r = o(d)
  return { total: n(r.total), contados: n(r.contados), lugaresTotal: n(r.lugares_total), lugaresContados: n(r.lugares_contados),
    lugares: a(r.lugares).map(x => {
      const l = o(x)
      // un estado que esta app no conoce se trata como «a medias»: nunca como listo
      return { id: s(l.id), nombre: s(l.nombre), estado: (ESTADOS.includes(s(l.estado)) ? s(l.estado) : 'a_medias') as EstadoLugarCierre, total: n(l.total), contados: n(l.contados),
        faltan: a(l.faltan).map(s).filter(Boolean), salen: a(l.salen).map(y => s(o(y).nombre)).filter(Boolean),
        quedan: a(l.quedan).map(y => ({ nombre: s(o(y).nombre), antes: nn(o(y).antes) })),
        distintos: a(l.distintos).map(y => { const v = o(y); return { producto_id: s(v.producto_id), nombre: s(v.nombre), unidad: s(v.unidad), cantidad: n(v.cantidad),
          confirmado: v.confirmado === true, fecha: sn(v.fecha), vezPasada: nn(v.vez_pasada) } }),
        motivoReconteo: sn(l.reconteo_motivo) }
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
    jefes: a(r.jefes).map(x => ({ id: s(o(x).id), nombre: s(o(x).nombre) })).filter(x => x.id), resumen: parsearResumen(r.resumen) }
}

export const cerrado = (c: Cierre | null | undefined): boolean => !!c && !c.reabierto

/** ¿Queda completo si se cierra ahora con esos números confirmados? (La base lo vuelve a decidir.) */
export function quedaCompleto(r: ResumenCierre, confirmados: ReadonlySet<string>): boolean {
  return r.lugares.length > 0 && r.lugares.every(l => l.faltan.length === 0
    && (l.estado === 'listo' || l.estado === 'vale' || (l.estado === 'a_confirmar' && l.quedan.length === 0 && l.distintos.every(d => d.confirmado || confirmados.has(claveDistinto(l, d))))))
}
export const claveDistinto = (l: LugarCierre, d: Distinto): string => `${l.id}:${d.producto_id}`

/** Qué se dice de un lugar que no queda bien cerrado ('' = nada). */
export function textoLugar(l: LugarCierre): string {
  const motivo = l.motivoReconteo ? ` («${l.motivoReconteo}»)` : ''
  switch (l.estado) {
    case 'sin_contar': return 'Nadie lo contó.'
    case 'reconteo': return `Pidieron contarlo de nuevo${motivo} y todavía no llegó: lo contado antes no vale.`
    case 'vale_reconteo': return `Pidieron contarlo de nuevo${motivo} y todavía no llegó: sigue valiendo el anterior.`
    default: return l.faltan.length > 0 ? `Contados ${l.contados} de ${l.total}.` : ''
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
    ? { texto: `El correo salió${en ? ` ${diaHora(en)}` : ''}, pero solo al del negocio: falta configurar el del contador. Avisá al dueño.`, mal: false }
    : { texto: `Correo al contador: enviado${en ? ` ${diaHora(en)}` : ''}.`, mal: false }
  if (estado === 'enviando') return { texto: 'Correo al contador: saliendo…', mal: false }
  if (estado === 'pendiente') return { texto: 'El correo al contador todavía no salió.', mal: true }
  return { texto: /^falta_/.test(error ?? '') ? 'El correo al contador no salió: falta configurarlo. Avisá al dueño.' : 'El correo al contador no salió. El cierre quedó igual.', mal: true }
}

/** Lo que este aparato todavía no mandó del área: con algo de esto no se cierra (la base no lo tiene). «Confirmar» sí está en la base. */
export interface SinMandar { cola: string[]; rechazados: string[]; borradores: string[] }
export function sinMandar(p: { lugares: readonly LugarConteo[]; cola: readonly ItemCola[]; local: string; area: Area; fecha: string; borrador: (l: LugarConteo) => Borrador | null }): SinMandar {
  const deArea = p.cola.filter(i => i.local === p.local && i.area === p.area && i.fecha_catalogo === p.fecha)
  const nombre = (id: string) => p.lugares.find(l => l.id === id)?.nombre ?? 'Un lugar'
  const de = (estado: ItemCola['estado']) => [...new Set(deArea.filter(i => i.estado === estado).map(i => nombre(i.envio.lugar_id)))]
  return { cola: de('pendiente'), rechazados: de('rechazado'),
    borradores: p.lugares.filter(l => Object.values(p.borrador(l)?.valores ?? {}).some(resuelto)).map(l => l.nombre) }
}
