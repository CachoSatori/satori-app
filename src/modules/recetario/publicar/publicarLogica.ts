/**
 * Recetario → «Para publicar» (PR 5 de docs/specs/SPEC-recetario-consumo-por-producto.md §2.2 y §5): lógica pura.
 * Lee lo que devuelve `recetario_propuestas` (mig 292) y arma, por revisión del jefe: qué cambió contra la ficha
 * importada, los avisos en palabras, si viene marcada para el lote y qué decir de cada resultado de publicar o deshacer.
 * Sin plata: la 292 no devuelve costos y acá no se agrega ninguno (RC-1, RC-7).
 *
 * Reglas que viven acá (y sus pruebas muerden):
 *   · Viene MARCADA solo una revisión «enviada», que se puede publicar (así lo hacemos · se compra hecha) y SIN avisos.
 *     La que tiene un aviso se abre aparte (§2.2: «La que tiene aviso se abre aparte»).
 *   · RC-11 (quien revisó no publica lo suyo) lo exige la base; la pantalla lo explica en claro, nunca con el error crudo.
 *   · «No se hace más» y «Pasar al dueño» no se publican: el dueño o el contador la «Saca de uso» (decisión del dueño,
 *     20-dic) o la devuelve.
 */
import { cantidadTexto } from '../fichas/fichasLogica'

export type EstadoPropuesta = 'abierta' | 'enviada' | 'publicada' | 'devuelta' | 'descartada'
export type AccionPropuesta = 'asi_lo_hacemos' | 'no_se_hace_mas' | 'se_compra_hecha' | 'pasar_al_dueno'

export interface LineaPropuesta {
  clave: string
  nombre: string
  esPreparacion: boolean
  /** Preparación que todavía no tiene ninguna versión publicada. */
  subSinPublicar: boolean
  insumoNuevo: boolean
  cantidad: number | null
  unidad: string | null
}

export interface Aviso { tipo: string; texto: string }

export interface Propuesta {
  id: string
  recetaId: string
  nombre: string
  area: string
  tipo: string
  ventaPct: number
  estado: EstadoPropuesta
  accion: AccionPropuesta
  /** Nombre de quien la revisó (el último jefe que la tocó). */
  quien: string | null
  /** Nombre del aparato si se mandó desde la tablet; null si se mandó con sesión (G-037 #437). */
  aparato: string | null
  enviadoEn: string | null
  actualizadoEn: string | null
  motivoDevolucion: string | null
  /** La ficha ya tiene una versión publicada: al publicar se pregunta «¿Qué es este cambio?». */
  requiereTipoCambio: boolean
  antes: LineaPropuesta[]
  /** La ficha importada no tenía versión (preparación sin escribir): todo es nuevo. */
  sinAntes: boolean
  ahora: LineaPropuesta[]
  rindeAntes: string | null
  rindeAhora: string | null
  dudas: string[]
  nota: string | null
  avisos: Aviso[]
}

export interface Lote { id: string; hechoEn: string; yo: boolean; publicadas: number }

export interface ListaPropuestas {
  local: string
  puedePublicar: boolean
  propuestas: Propuesta[]
  lotes: Lote[]
}

const o = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null)

const ESTADOS: EstadoPropuesta[] = ['abierta', 'enviada', 'publicada', 'devuelta', 'descartada']
const ACCIONES: AccionPropuesta[] = ['asi_lo_hacemos', 'no_se_hace_mas', 'se_compra_hecha', 'pasar_al_dueno']

function linea(x: unknown, i: number): LineaPropuesta {
  const l = o(x)
  const sub = str(l.subreceta_id)
  const ins = str(l.insumo_id)
  const nuevo = l.insumo_nuevo === true
  return {
    clave: sub ? `s:${sub}` : ins ? `i:${ins}` : `n:${(str(l.insumo) ?? String(i)).toLowerCase()}`,
    nombre: str(sub ? l.subreceta : l.insumo) ?? '(sin nombre)',
    esPreparacion: !!sub,
    subSinPublicar: !!sub && l.sub_publicada === false,
    insumoNuevo: nuevo,
    cantidad: num(l.cantidad),
    unidad: str(l.unidad),
  }
}

const rindeTexto = (r: unknown): string | null => {
  const x = o(r)
  const c = num(x.cantidad)
  return c === null ? null : cantidadTexto(c, str(x.unidad))
}

/** El texto de cada aviso de la 292 (§2.2). Sin plata. */
export function avisoTexto(a: Record<string, unknown>): string {
  const d = str(a.detalle) ?? (typeof a.detalle === 'number' ? String(a.detalle) : '')
  switch (a.tipo) {
    case 'sub_sin_publicar':
      return `Lleva «${d}», que todavía no está publicada: se puede publicar; su costo va a decir «incompleto» hasta que se publique.`
    case 'cambio_grande': {
      const an = o(a.antes); const ah = o(a.ahora)
      return `Una cantidad cambió mucho: ${d} pasó de ${cantidadTexto(num(an.cantidad), str(an.unidad))} a ${cantidadTexto(num(ah.cantidad), str(ah.unidad))}.`
    }
    case 'dudas': return Number(d) === 1 ? 'Quedó 1 duda sin responder.' : `Quedaron ${d} dudas sin responder.`
    case 'insumo_nuevo': return `Ingrediente nuevo: «${d}». Mirá que no sea uno que ya está con otro nombre.`
    case 'no_se_hace_mas': return 'El jefe dice que ya no se hace.'
    case 'pasar_al_dueno': return 'El jefe se la pasa al dueño (no la pudo revisar él).'
    case 'se_compra_hecha': return 'El jefe dice que se compra hecha: queda como una preparación de un solo ingrediente.'
    case 'cambio_en_drive': return 'La ficha cambió en Drive después de esta revisión.'
    default: return 'Hay algo para mirar en esta ficha.'
  }
}

export function parsearPropuestas(d: unknown): ListaPropuestas | null {
  const r = o(d)
  if (typeof r.local !== 'string' || !Array.isArray(r.propuestas)) return null
  const propuestas: Propuesta[] = []
  for (const x of r.propuestas) {
    const p = o(x)
    const rec = o(p.receta)
    const estado = p.estado as EstadoPropuesta
    const accion = p.accion as AccionPropuesta
    if (!str(p.id) || !str(rec.id) || !ESTADOS.includes(estado) || !ACCIONES.includes(accion)) continue
    const ahora = o(p.ahora)
    propuestas.push({
      id: String(p.id), recetaId: String(rec.id), nombre: str(rec.nombre) ?? '(sin nombre)', area: str(rec.area) ?? '',
      tipo: str(rec.tipo) ?? '', ventaPct: num(p.venta_pct) ?? 0, estado, accion,
      quien: str(p.quien), aparato: str(p.aparato), enviadoEn: str(p.enviado_en), actualizadoEn: str(p.actualizado_en),
      motivoDevolucion: str(p.motivo_devolucion), requiereTipoCambio: p.requiere_tipo_cambio === true,
      antes: arr(p.antes).map(linea), sinAntes: p.antes === null || p.antes === undefined || arr(p.antes).length === 0,
      ahora: arr(ahora.lineas).map(linea), rindeAntes: rindeTexto(p.rinde_antes), rindeAhora: rindeTexto(ahora.rinde),
      dudas: arr(ahora.dudas).map(z => str(o(z).texto)).filter((t): t is string => !!t), nota: str(ahora.nota),
      avisos: arr(p.avisos).map(a => ({ tipo: String(o(a).tipo ?? ''), texto: avisoTexto(o(a)) })),
    })
  }
  const lotes: Lote[] = arr(r.lotes).map(x => o(x)).filter(l => str(l.id) && str(l.hecho_en))
    .map(l => ({ id: String(l.id), hechoEn: String(l.hecho_en), yo: l.yo === true, publicadas: num(l.publicadas) ?? 0 }))
  return { local: r.local, puedePublicar: r.puede_publicar === true, propuestas, lotes }
}

/** Se publica desde acá: «así lo hacemos» o «se compra hecha». Las otras dos acciones no publican nada (292). */
export const esPublicable = (p: Pick<Propuesta, 'accion'>) => p.accion === 'asi_lo_hacemos' || p.accion === 'se_compra_hecha'
/** «Sacar de uso» (decisión del dueño, 20-dic) es para «No se hace más» y «Pasar al dueño». */
export const pideSacarDeUso = (p: Pick<Propuesta, 'accion'>) => p.accion === 'no_se_hace_mas' || p.accion === 'pasar_al_dueno'

/** §2.2: vienen marcadas las enviadas que se pueden publicar y no tienen ningún aviso. */
export function marcadaPorDefecto(p: Pick<Propuesta, 'estado' | 'accion' | 'avisos'>): boolean {
  return p.estado === 'enviada' && esPublicable(p) && p.avisos.length === 0
}

/** Lo que la persona marcó o desmarcó a mano, y sobre qué versión de la revisión (`actualizado_en`). */
export interface Eleccion { marca: boolean; version: string | null }
/** Desmarcar vale siempre. Marcar vale solo para lo que se estaba viendo: si la revisión cambió después, vuelve a mandar
 *  `marcadaPorDefecto` (una con aviso no se publica por una marca puesta sobre otro contenido). */
export function estaMarcada(p: Pick<Propuesta, 'estado' | 'accion' | 'avisos' | 'actualizadoEn'>, e: Eleccion | undefined): boolean {
  if (p.estado !== 'enviada' || !esPublicable(p)) return false
  if (e && !e.marca) return false
  return (e !== undefined && e.version === p.actualizadoEn) || marcadaPorDefecto(p)
}

export type Cambio = 'igual' | 'cambio' | 'nueva' | 'sacada'
export interface FilaComparada { clave: string; nombre: string; esPreparacion: boolean; antes: string | null; ahora: string | null; cambio: Cambio }

/** «En la ficha importada» contra «Como lo hacen», por ingrediente o preparación (§2.2, tres columnas). Un ingrediente
 *  puede venir en dos renglones (120 g y 10 g): primero se aparean los de igual cantidad y después el resto en orden.
 *  `clave` es única por fila (es la `key` de React). */
export function comparar(p: Pick<Propuesta, 'antes' | 'ahora'>): FilaComparada[] {
  const cant = (l: LineaPropuesta) => cantidadTexto(l.cantidad, l.unidad)
  const libres = new Set(p.antes)
  const par = new Map<LineaPropuesta, LineaPropuesta>()
  const aparear = (sirve: (a: LineaPropuesta, n: LineaPropuesta) => boolean) => {
    for (const n of p.ahora) {
      if (par.has(n)) continue
      const a = [...libres].find(x => x.clave === n.clave && sirve(x, n))
      if (a) { par.set(n, a); libres.delete(a) }
    }
  }
  aparear((a, n) => cant(a) === cant(n))
  aparear(() => true)
  const veces = new Map<string, number>()
  const unica = (clave: string) => {
    const n = (veces.get(clave) ?? 0) + 1
    veces.set(clave, n)
    return n === 1 ? clave : `${clave}#${n}`
  }
  return [
    ...p.ahora.map((n): FilaComparada => {
      const a = par.get(n)
      return { clave: unica(n.clave), nombre: n.nombre, esPreparacion: n.esPreparacion, antes: a ? cant(a) : null, ahora: cant(n),
               cambio: !a ? 'nueva' : cant(a) === cant(n) ? 'igual' : 'cambio' }
    }),
    ...[...libres].map((a): FilaComparada => ({ clave: unica(a.clave), nombre: a.nombre, esPreparacion: a.esPreparacion,
                                                antes: cant(a), ahora: null, cambio: 'sacada' })),
  ]
}

/** «3 cambios» · «igual a la ficha» · «ficha nueva». Cuenta también el rinde. */
export function resumenCambios(p: Pick<Propuesta, 'antes' | 'ahora' | 'sinAntes' | 'rindeAntes' | 'rindeAhora' | 'accion'>): string {
  if (p.accion === 'no_se_hace_mas') return 'ya no se hace'
  if (p.accion === 'pasar_al_dueno') return 'se la pasa al dueño'
  if (p.sinAntes) return 'ficha nueva'
  const n = comparar(p).filter(f => f.cambio !== 'igual').length + (p.rindeAhora !== p.rindeAntes && p.rindeAhora !== null ? 1 : 0)
  return n === 0 ? 'igual a la ficha' : n === 1 ? '1 cambio' : `${n} cambios`
}

export type TipoCambio = 'corrige_error' | 'cambia_desde'

/** Por fila del lote: qué pasó, en palabras (nunca el error crudo de la base). */
export function resultadoTexto(r: string, detalle: string | null = null): { ok: boolean; texto: string } {
  switch (r) {
    case 'publicada': return { ok: true, texto: 'Publicada.' }
    case 'sin_cambios': return { ok: true, texto: 'Era igual a la última publicada: vuelve a valer esa.' }
    case 'ya_publicada': return { ok: true, texto: 'Ya estaba publicada.' }
    case 'la_reviso_quien_publica':
      return { ok: false, texto: 'No la publicaste porque la revisaste vos: la publica el dueño.' }
    case 'cambio_despues': return { ok: false, texto: 'El jefe la mandó de nuevo mientras la mirabas: no se publicó. Ya está la última, con lo que cambió: revisala y publicala.' }
    case 'borrador_propio': return { ok: false, texto: 'Tenés un borrador propio de esta ficha: no se publicó para no pisarlo.' }
    case 'falta_tipo_de_cambio': return { ok: false, texto: 'Esta ficha ya estaba publicada: falta decir qué es el cambio.' }
    case 'no_es_contenido': return { ok: false, texto: 'El jefe no mandó una receta para publicar: sacala de uso o devolvésela.' }
    case 'no_enviada': return { ok: false, texto: 'El jefe la volvió a abrir: todavía no está enviada.' }
    case 'no_existe': return { ok: false, texto: 'Esa revisión ya no está.' }
    case 'ocupado': return { ok: false, texto: 'Otra persona estaba publicando recetas al mismo tiempo: esta no se publicó. Tocá «Publicar» de nuevo.' }
    default: if (detalle) return { ok: false, texto: `No se publicó: ${detalle}` }
      return { ok: false, texto: 'La base no aceptó esta ficha. Devolvésela al jefe o avisá al coordinador.' }
  }
}

/** `detalle`: el motivo de la base, solo si es un texto pensado para leer (22023); cualquier otro error no se muestra crudo. */
export interface FilaResultado { propuesta: string; resultado: string; detalle?: string }
const motivo = (d: unknown) => { const m = str(d); return m?.startsWith('22023: ') ? { detalle: sinPrefijo(m.slice(7)) } : {} }
/** La 246 envuelve el motivo del árbol en «Sub-recetas: … (máximo 4 niveles, sin ciclos)»; desde la 321 el motivo ya es una frase entera. */
const sinPrefijo = (m: string) => /^Sub-recetas: ((?:la|en|desde|quedarían) .+?)(?: \(máximo 4 niveles, sin ciclos\))?$/.exec(m)?.[1] ?? m
export interface ResultadoLote { lote: string; publicadas: number; repetido: boolean; filas: FilaResultado[] }

export function parsearResultadoLote(d: unknown): ResultadoLote | null {
  const r = o(d)
  if (!str(r.lote) || !Array.isArray(r.filas)) return null
  return {
    lote: String(r.lote), publicadas: num(r.publicadas) ?? 0, repetido: r.repetido === true,
    filas: r.filas.map(f => ({ propuesta: String(o(f).propuesta ?? ''), resultado: String(o(f).resultado ?? 'error'), ...motivo(o(f).detalle) })),
  }
}

/** Lo que se estaba viendo al publicar: id de la revisión → `enviado_en`. La base no publica la que cambió después (299). */
export type Vistas = Record<string, string | null>
export const vistasDe = (ps: readonly Pick<Propuesta, 'id' | 'enviadoEn'>[], ids: readonly string[]): Vistas =>
  Object.fromEntries([...ids].sort().map(id => [id, ps.find(p => p.id === id)?.enviadoEn ?? null]))

/** Qué se pidió publicar: el reintento de lo mismo (las mismas revisiones, sin reenviar) va con el mismo id de lote. */
export const firmaLote = (vistas: Vistas, tipo: TipoCambio | null, desde: string | null) => JSON.stringify([Object.entries(vistas), tipo, desde])

/** «8 fichas publicadas; 1 ya estaba publicada; 1 no se publicó (abajo, por qué).» Las tres cosas se cuentan aparte. */
export function fraseLote(r: Pick<ResultadoLote, 'publicadas' | 'filas'>): string {
  const ya = r.filas.filter(f => f.resultado === 'ya_publicada').length
  const sin = r.filas.filter(f => !resultadoTexto(f.resultado).ok).length
  const partes: string[] = []
  if (r.publicadas > 0 || ya === 0) partes.push(r.publicadas === 1 ? '1 ficha publicada' : `${r.publicadas} fichas publicadas`)
  if (ya > 0) partes.push(ya === 1 ? '1 ya estaba publicada' : `${ya} ya estaban publicadas`)
  if (sin > 0) partes.push(`${sin === 1 ? '1 no se publicó' : `${sin} no se publicaron`} (abajo, por qué)`)
  return `${partes.join('; ')}.`
}

export interface ResultadoDeshacer { deshechos: number; cambiadosDespues: number; yaDeshecho: boolean }
export function parsearDeshacer(d: unknown): ResultadoDeshacer | null {
  const r = o(d)
  if (num(r.deshechos) === null) return null
  return { deshechos: num(r.deshechos) ?? 0, cambiadosDespues: num(r.cambiados_despues) ?? 0, yaDeshecho: r.ya_deshecho === true }
}
export function fraseDeshacer(r: ResultadoDeshacer): string {
  if (r.yaDeshecho) return 'Ese lote ya estaba deshecho.'
  const d = r.deshechos === 1 ? '1 ficha volvió a «Para publicar»' : `${r.deshechos} fichas volvieron a «Para publicar»`
  return r.cambiadosDespues > 0
    ? `${d}; ${r.cambiadosDespues} se ${r.cambiadosDespues === 1 ? 'cambió' : 'cambiaron'} después y ${r.cambiadosDespues === 1 ? 'quedó' : 'quedaron'} como está${r.cambiadosDespues === 1 ? '' : 'n'}.`
    : `${d}.`
}

/** Los motivos de un toque para «Devolver a …» (§2.2). «Otra cosa…» pide el texto. */
export const MOTIVOS_DEVOLVER = ['Revisar una cantidad', 'Falta un ingrediente', 'Sobra un ingrediente'] as const

/** Motivo con el que queda descartada la revisión al «Sacar de uso». */
export const motivoSacarDeUso = (p: Pick<Propuesta, 'accion'>) =>
  p.accion === 'no_se_hace_mas' ? 'Sacada de uso: el jefe dice que ya no se hace' : 'Sacada de uso por gerencia'

export const ACCION_TXT: Record<AccionPropuesta, string> = {
  asi_lo_hacemos: 'Así lo hacemos', se_compra_hecha: 'Se compra hecha', no_se_hace_mas: 'No se hace más', pasar_al_dueno: 'Pasar al dueño',
}
