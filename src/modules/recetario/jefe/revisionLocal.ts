/**
 * Recetario PR 4 · qué hacer con lo guardado en la tablet frente a lo que dice la base. ÚNICO lugar que lo decide (la lista,
 * la ficha, el contador de «Pendientes del jefe» y el envío preguntan acá). Lógica pura.
 *
 *  · `sello(f)`: el estado de la base sobre el que trabajó el jefe (versión, contenido de la ficha y revisión abierta).
 *  · `huella`: lo que se confirmó (acción + contenido), para reconocer lo propio aunque se haya perdido la respuesta.
 *  · `resolver(f, g)`: `servidor` (no hay nada propio que cuidar) · `local` (se sigue con lo propio) · `enviada` (la base la
 *    confirmó y la lista guardada todavía no lo sabe) · `conflicto` (la base cambió: se muestran las dos versiones).
 */
import {
  contenido, dePestana, NOMBRE_U, porRevisar, revisionInicial, revisionVacia, sinEscribir, sinMonto, type AccionJefe, type DatosJefe, type FichaJefe,
  type LineaRev, type LineaServidor, type Pestana, type Revision, type RevisionServidor,
} from './jefeLogica'
import type { RevGuardada } from './almacenJefe'
import type { Estado } from './tandaHoy'
import { normalizar } from '../../../shared/fe/sugerencias'
import { normalizarUnidad } from '../logica/unidades'

/** Lo que se manda: «No lo hacemos más» y «se la paso al dueño» van sin contenido. */
export const contenidoDe = (accion: AccionJefe, rev: Revision): Partial<ReturnType<typeof contenido>> =>
  (accion === 'no_se_hace_mas' || accion === 'pasar_al_dueno' ? {} : contenido(rev))

type Parte = [string, number | null, string | null]
const armar = (accion: AccionJefe, lineas: Parte[], rinde: { cantidad: number; unidad: string } | null | undefined, dudas: string[]) =>
  JSON.stringify([accion, lineas, rinde ? [rinde.cantidad, normalizarUnidad(rinde.unidad) ?? rinde.unidad] : null, dudas])
const claveNuevo = (nombre: string, medida: string) => `nuevo:${normalizar(nombre) ?? ''}:${medida}`

export function huella(accion: AccionJefe, rev: Revision): string {
  const c = contenidoDe(accion, rev)
  const lineas = (c.lineas ?? []).map((l): Parte => [
    'insumo_id' in l ? `insumo:${l.insumo_id}` : 'subreceta_id' in l ? `sub:${l.subreceta_id}` : claveNuevo(l.insumo_nuevo.nombre, l.insumo_nuevo.unidad_base),
    l.cantidad, l.unidad])
  // las dudas, con el mismo filtro de montos que tiene la respuesta de la base
  return armar(accion, lineas, c.rinde, (c.dudas ?? []).map(d => sinMonto(d.texto.trim())).filter((t): t is string => !!t))
}
const parteServidor = (l: LineaServidor): Parte => [
  l.insumoId ? `insumo:${l.insumoId}` : l.subId ? `sub:${l.subId}` : claveNuevo(l.insumo ?? '', l.base ?? ''),
  normalizarUnidad(l.unidad) === 'a_gusto' ? null : l.cantidad, normalizarUnidad(l.unidad) ?? l.unidad]
const huellaServidor = (r: RevisionServidor) => armar(r.accion, r.lineas.map(parteServidor), r.rinde, r.dudas.map(d => d.trim()))
const huellaFicha = (f: FichaJefe) => armar('asi_lo_hacemos', f.lineas.map(parteServidor), f.rinde, [])

const corta = (t: string) => { let h = 5381; for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0; return h.toString(36) }
/** El estado de la base que el jefe tenía delante. El importador puede cambiar el borrador sin cambiar su id: va el contenido. */
export const sello = (f: FichaJefe): string =>
  [f.fuenteVersion ?? '-', corta(JSON.stringify([huellaFicha(f), f.afuera])), f.revision ? `${f.revision.id}/${f.revision.estado}/${f.revision.en ?? ''}` : '-'].join('|')

export type Resuelto =
  | { tipo: 'servidor'; g: null }
  | { tipo: 'local' | 'enviada' | 'conflicto'; g: RevGuardada }
const SERVIDOR: Resuelto = { tipo: 'servidor', g: null }

export function resolver(f: FichaJefe, g: RevGuardada | null): Resuelto {
  if (!g) return SERVIDOR
  if (g.estado === 'enviada') return { tipo: 'enviada', g }
  if (g.base === sello(f)) return { tipo: 'local', g }
  const mia = huella(g.accion, g.rev)
  const r = f.revision
  if (!r) return f.estado === 'publicada' && huellaFicha(f) === mia ? SERVIDOR : { tipo: 'conflicto', g }
  const suya = huellaServidor(r)
  if (suya === mia) return r.estado === 'abierta' ? { tipo: 'local', g } : SERVIDOR
  // lo que hay es algo que mandó esta misma tablet (se perdió la respuesta) y nadie más tocó
  if (r.id === g.id && g.intentos.includes(suya) && r.estado !== 'devuelta') return { tipo: 'local', g }
  return { tipo: 'conflicto', g }
}

/** El id con el que se manda: el de la revisión abierta, si hay (una sola por ficha). */
export const idParaMandar = (f: FichaJefe, g: RevGuardada) => f.revision?.id ?? g.id
/** «Seguir con lo mío», después de ver las dos versiones: lo propio pasa a estar hecho sobre lo que hay ahora. */
export const rebasar = (f: FichaJefe, g: RevGuardada, idNuevo: string): RevGuardada =>
  ({ ...g, id: f.revision?.id ?? idNuevo, base: sello(f), intentos: [] })

/** La ficha como la ve el jefe: lo que ya envió desde acá figura «Enviada» aunque la lista guardada sea vieja. */
export const efectiva = (f: FichaJefe, r: Resuelto): FichaJefe => (r.tipo === 'enviada' ? { ...f, estado: 'enviada' } : f)
/** En qué pestaña va. Lo corregido o confirmado que la base no tiene va siempre en «Por revisar». */
export const vaEn = (f: FichaJefe, r: Resuelto, p: Pestana): boolean =>
  (r.tipo === 'local' || r.tipo === 'conflicto' ? p === 'por_revisar' : dePestana(efectiva(f, r), p))
/** Cuántas le quedan al jefe, contando lo que hay en la tablet. */
export const cuantasQuedan = (fichas: readonly FichaJefe[], guardadas: ReadonlyMap<string, RevGuardada>): number =>
  (guardadas.size === 0 ? porRevisar(fichas) : fichas.filter(f => vaEn(f, resolver(f, guardadas.get(f.id) ?? null), 'por_revisar')).length)

/** La ficha como está ahora, contando lo que hay en la tablet: para ordenar por plato y contar los completos. */
export function estadoDe(f: FichaJefe, r: Resuelto): Estado {
  const falta = vaEn(f, r, 'por_revisar')
  const de = (accion: AccionJefe, dudas: number, subs: Estado['subs']): Estado => ({
    falta, sinEscribir: falta && r.tipo === 'servidor' && f.estado !== 'devuelta' && sinEscribir(f), subs,
    lista: !falta && dudas === 0 && (accion === 'asi_lo_hacemos' || accion === 'se_compra_hecha'), baja: !falta && accion === 'no_se_hace_mas',
  })
  if (r.g) return de(r.g.accion, r.g.rev.lineas.filter(l => l.noSe).length,
    r.g.rev.lineas.flatMap(l => (!l.noLleva && !l.noSe && l.ref?.tipo === 'sub' ? [{ id: l.ref.id, publicada: l.ref.publicada }] : [])))
  const subs = (ls: readonly LineaServidor[]) => ls.flatMap(l => (l.subId ? [{ id: l.subId, publicada: l.subPublicada === true }] : []))
  const v = f.revision
  return v ? de(v.accion, v.dudas.length, subs(revisionVacia(v) ? f.lineas : v.lineas)) : de('asi_lo_hacemos', 0, subs(f.lineas))
}

// ── Las dos versiones, en palabras ───────────────────────────────────────────────────────────────────────────────────
export const TEXTO_ACCION: Record<AccionJefe, string> = {
  asi_lo_hacemos: 'Así lo hacemos', no_se_hace_mas: 'No lo hacemos más', se_compra_hecha: 'Se compra hecha', pasar_al_dueno: 'Está escrita en otro lado: se la paso al dueño',
}
export const textoCantidad = (l: LineaRev): string =>
  (l.noLleva ? 'no lleva' : l.noSe ? 'no sé' : l.unidad === 'a_gusto' ? 'a gusto'
    : l.cantidad !== null && l.unidad ? `${String(l.cantidad).replace('.', ',')} ${NOMBRE_U[l.unidad]}` : '')
export const nombreLinea = (l: LineaRev): string => l.ref?.nombre ?? (l.dicho ? `«${l.dicho}»` : 'Línea sin completar')
export function renglones(accion: AccionJefe, rev: Revision): string[] {
  if (accion === 'no_se_hace_mas' || accion === 'pasar_al_dueno') return [`«${TEXTO_ACCION[accion]}»`]
  return [
    ...(accion === 'asi_lo_hacemos' ? [] : [`«${TEXTO_ACCION[accion]}»`]),
    ...rev.lineas.filter(l => !l.noLleva).map(l => `${nombreLinea(l)} · ${textoCantidad(l) || 'falta'}`),
    ...(rev.rinde ? [`Rinde ${String(rev.rinde.cantidad).replace('.', ',')} ${NOMBRE_U[rev.rinde.unidad]}`] : []),
  ]
}
/** Lo que hay ahora en la base (la revisión abierta o, si no hay, la ficha). */
export const renglonesServidor = (f: FichaJefe, datos: DatosJefe): string[] => renglones(f.revision?.accion ?? 'asi_lo_hacemos', revisionInicial(f, datos))
/** Por qué hay dos versiones. */
export function motivoConflicto(f: FichaJefe, g: RevGuardada): string {
  const r = f.revision
  if (!r) return f.estado === 'publicada' ? 'Publicaron una versión de esta ficha después de lo que corregiste.' : 'La ficha cambió después de lo que corregiste.'
  if (r.estado === 'devuelta') return `El dueño la devolvió${r.motivo ? `: «${r.motivo}»` : ''}.`
  const quien = r.empezo ?? 'otra persona'
  if (r.id === g.id) return `Esta revisión cambió desde otro aparato. La empezó ${quien}${r.estado === 'enviada' ? ' y ya está enviada' : ''}.`
  return `La empezó ${quien}${r.estado === 'enviada' ? ' y ya la envió' : ''}.`
}
