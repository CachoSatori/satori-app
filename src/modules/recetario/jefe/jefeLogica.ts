/**
 * Recetario PR 4 · «Recetas por revisar» (SPEC-recetario-consumo-por-producto §2.1, §2.8, §2.9, §3.5, §3.6): lógica PURA
 * de la pantalla del jefe. Lee la respuesta de `recetario_jefe_fichas` (mig 292) por LISTA BLANCA, arma el borrador de
 * la revisión (las líneas del borrador + las que el importador dejó afuera + lo respondido en la encuesta de la 280),
 * decide qué falta y arma el `contenido` que piden `recetario_jefe_guardar` / `recetario_jefe_enviar`.
 *
 * Reglas que viven acá (y sus pruebas en jefeLogica.test.ts):
 *  · Nunca plata (RC-7): el parser copia solo las claves de la lista blanca; cualquier otra (costo, precio, proveedor,
 *    stock) no pasa, ni a la pantalla ni a lo guardado en la tablet.
 *  · Texto libre de Drive (pasos, cuidados, notas, «en la ficha dice»): si trae «₡», «colones», «costo», «precio» o un
 *    número con símbolo de moneda, no se muestra (pendiente del PASE-292; decisión del dueño 21-dic).
 *  · Solo se ofrecen unidades de la medida del ingrediente (peso, volumen o unidades): una línea no puede quedar con una
 *    unidad que después no costee (§2.1). La base lo vuelve a validar (22023).
 */
import { normalizar, similitud } from '../../../shared/fe/sugerencias'
import { normalizarUnidad, UNIDAD_RECETA, type BaseInsumo, type UnidadReceta } from '../logica/unidades'

export type AreaJefe = 'barra' | 'cocina'
export type EstadoFichaJefe = 'por_revisar' | 'sin_escribir' | 'abierta' | 'enviada' | 'devuelta' | 'publicada'
export type AccionJefe = 'asi_lo_hacemos' | 'no_se_hace_mas' | 'se_compra_hecha' | 'pasar_al_dueno'

export interface JefeOpcion { id: string; nombre: string }
export interface InsumoJefe { id: string; nombre: string; base: BaseInsumo }
export interface PreparacionJefe { id: string; nombre: string; publicada: boolean }

export interface LineaServidor {
  insumoId: string | null; insumo: string | null; base: BaseInsumo | null
  subId: string | null; sub: string | null; subPublicada: boolean | null
  insumoNuevo: boolean
  cantidad: number | null; unidad: string | null; nota: string | null
}
export interface HuecoServidor { tipo: string; linea: number | null; detalle: string | null }
export interface AfueraServidor { orden: number; texto: string | null; insumo: string | null; cantidad: number | null; unidad: string | null }
export interface RespuestaEncuesta {
  clave: string; tipo: string; cantidad: number | null; unidad: string | null; insumoId: string | null; insumo: string | null; opcion: string | null
}
export interface RevisionServidor {
  id: string; estado: 'abierta' | 'enviada' | 'devuelta'; accion: AccionJefe
  lineas: LineaServidor[]; rinde: { cantidad: number; unidad: string } | null; dudas: string[]
  motivo: string | null; empezo: string | null; en: string | null
}
export interface FichaJefe {
  id: string; nombre: string; tipo: 'plato' | 'preparacion' | 'reventa'; area: string; ventaPct: number
  estado: EstadoFichaJefe; fuenteVersion: string | null
  lineas: LineaServidor[]; rinde: { cantidad: number; unidad: string } | null
  pasos: string[]; cuidado: string[]; pasosOcultos: number
  alergenosPorConfirmar: boolean
  huecos: HuecoServidor[]; afuera: AfueraServidor[]; respuestas: RespuestaEncuesta[]
  revision: RevisionServidor | null
}
export interface ResumenJefe { fichas: number; publicadas: number; enviadas: number; faltaPct: number }
export interface DatosJefe {
  local: string; area: AreaJefe; jefes: JefeOpcion[]
  /** null = sin jefe elegido (la tablet recibe solo la lista de jefes: las recetas son secreto del negocio). */
  fichas: FichaJefe[] | null
  resumen: ResumenJefe | null
  insumos: InsumoJefe[]; preparaciones: PreparacionJefe[]
}

// ── Texto libre: nunca un monto en la tablet ─────────────────────────────────────────────────────────────────────────
// «₡», «colones», «costo», «precio» (con sus plurales y acentos) o un número pegado a un símbolo de moneda.
const MONEDA = /₡|\bcol[oó]n(es)?\b|\bcostos?\b|\bcostea|\bprecios?\b|[$¢€£]\s?\d|\d\s?[$¢€£]|\b(us\s?\$|usd|crc)\s?\d|\d\s?(usd|crc)\b/i
/** ¿Este texto libre puede traer un monto? (pasos, cuidados, notas y «en la ficha dice» que vienen de Drive) */
export const pareceMonto = (t: string | null | undefined): boolean => !!t && MONEDA.test(t)
/** El texto, o null si podría traer un monto (no se muestra ni se guarda en la tablet). */
export const sinMonto = (t: string | null | undefined): string | null => (t && !pareceMonto(t) ? t : null)

// ── Lista blanca ─────────────────────────────────────────────────────────────────────────────────────────────────────
const o = (d: unknown): Record<string, unknown> => (d && typeof d === 'object' && !Array.isArray(d) ? d as Record<string, unknown> : {})
const a = (d: unknown): unknown[] => (Array.isArray(d) ? d : [])
const s = (d: unknown): string | null => (typeof d === 'string' && d.trim() !== '' ? d : null)
const n = (d: unknown): number | null => (typeof d === 'number' && Number.isFinite(d) ? d : typeof d === 'string' && d.trim() !== '' && Number.isFinite(Number(d)) ? Number(d) : null)
const base = (d: unknown): BaseInsumo | null => (d === 'g' || d === 'ml' || d === 'ud' ? d : null)
const ESTADOS: readonly EstadoFichaJefe[] = ['por_revisar', 'sin_escribir', 'abierta', 'enviada', 'devuelta', 'publicada']
const ACCIONES: readonly AccionJefe[] = ['asi_lo_hacemos', 'no_se_hace_mas', 'se_compra_hecha', 'pasar_al_dueno']

function lineaServidor(x: unknown): LineaServidor {
  const l = o(x)
  return {
    insumoId: s(l.insumo_id), insumo: s(l.insumo), base: base(l.unidad_base),
    subId: s(l.subreceta_id), sub: s(l.subreceta), subPublicada: typeof l.sub_publicada === 'boolean' ? l.sub_publicada : null,
    insumoNuevo: l.insumo_nuevo === true,
    cantidad: n(l.cantidad), unidad: s(l.unidad), nota: sinMonto(s(l.nota)),
  }
}
function rindeServidor(x: unknown): { cantidad: number; unidad: string } | null {
  const r = o(x); const c = n(r.cantidad); const u = s(r.unidad)
  return c !== null && c > 0 && u ? { cantidad: c, unidad: u } : null
}

/** Lee la respuesta de `recetario_jefe_fichas` copiando SOLO la lista blanca (sin plata). null = ilegible. */
export function parsearDatosJefe(d: unknown): DatosJefe | null {
  const r = o(d)
  const area = r.area === 'barra' || r.area === 'cocina' ? r.area : null
  const local = s(r.local)
  if (!area || !local) return null
  const res = r.resumen ? o(r.resumen) : null
  return {
    local, area,
    jefes: a(r.jefes).map(x => ({ id: s(o(x).id) ?? '', nombre: s(o(x).nombre) ?? '' })).filter(j => j.id && j.nombre),
    fichas: r.fichas === null || r.fichas === undefined ? null : a(r.fichas).map(x => {
      const f = o(x)
      const pasosTodos = a(f.pasos).map(s).filter((t): t is string => !!t)
      const cuidadoTodos = a(f.cuidado).map(s).filter((t): t is string => !!t)
      const pasos = pasosTodos.map(sinMonto).filter((t): t is string => !!t)
      const cuidado = cuidadoTodos.map(sinMonto).filter((t): t is string => !!t)
      const rev = f.revision ? o(f.revision) : null
      const revC = rev ? o(rev.contenido) : {}
      const estadoRev = rev && (rev.estado === 'abierta' || rev.estado === 'enviada' || rev.estado === 'devuelta') ? rev.estado : null
      const tipo = f.tipo === 'preparacion' || f.tipo === 'reventa' ? f.tipo : 'plato'
      return {
        id: s(f.id) ?? '', nombre: s(f.nombre) ?? '', tipo, area: s(f.area) ?? '', ventaPct: n(f.venta_pct) ?? 0,
        estado: (ESTADOS as readonly unknown[]).includes(f.estado) ? f.estado as EstadoFichaJefe : 'por_revisar',
        fuenteVersion: s(f.fuente_version),
        lineas: a(f.lineas).map(lineaServidor), rinde: rindeServidor(f.rinde),
        pasos, cuidado, pasosOcultos: pasosTodos.length - pasos.length + cuidadoTodos.length - cuidado.length,
        alergenosPorConfirmar: f.alergenos === null || f.alergenos === undefined,
        huecos: a(f.huecos).map(x => ({ tipo: s(o(x).tipo) ?? '', linea: n(o(x).linea), detalle: sinMonto(s(o(x).detalle)) })),
        afuera: a(f.afuera).map(x => {
          const e = o(x)
          return { orden: n(e.orden) ?? -1, texto: sinMonto(s(e.texto)), insumo: sinMonto(s(e.insumo)), cantidad: n(e.cantidad), unidad: s(e.unidad) }
        }),
        respuestas: a(f.respuestas).map(x => {
          const e = o(x)
          return { clave: s(e.clave) ?? '', tipo: s(e.tipo) ?? '', cantidad: n(e.cantidad), unidad: s(e.unidad), insumoId: s(e.insumo_id), insumo: s(e.insumo), opcion: s(e.opcion) }
        }),
        revision: rev && estadoRev && s(rev.id) ? {
          id: s(rev.id)!, estado: estadoRev,
          accion: (ACCIONES as readonly unknown[]).includes(rev.accion) ? rev.accion as AccionJefe : 'asi_lo_hacemos',
          lineas: a(revC.lineas).map(lineaServidor), rinde: rindeServidor(revC.rinde),
          dudas: a(revC.dudas).map(x => sinMonto(s(o(x).texto))).filter((t): t is string => !!t),
          motivo: sinMonto(s(rev.motivo)), empezo: s(rev.empezo), en: s(rev.en),
        } : null,
      } satisfies FichaJefe
    }).filter(f => f.id && f.nombre),
    resumen: res ? { fichas: n(res.fichas) ?? 0, publicadas: n(res.publicadas) ?? 0, enviadas: n(res.enviadas) ?? 0, faltaPct: n(res.falta_pct) ?? 0 } : null,
    insumos: a(r.insumos).map(x => ({ id: s(o(x).id) ?? '', nombre: s(o(x).nombre) ?? '', base: base(o(x).unidad_base) }))
      .filter((i): i is InsumoJefe => !!i.id && !!i.nombre && i.base !== null),
    preparaciones: a(r.preparaciones).map(x => ({ id: s(o(x).id) ?? '', nombre: s(o(x).nombre) ?? '', publicada: o(x).publicada === true }))
      .filter(p => p.id && p.nombre),
  }
}

// ── Unidades: solo las de su medida ──────────────────────────────────────────────────────────────────────────────────
/** Lo que se ofrece por medida (sin «dash» ni «pizca», que no costean; «a gusto» va aparte). */
export const UNIDADES_POR_MEDIDA: Readonly<Record<BaseInsumo, readonly UnidadReceta[]>> = {
  g: ['g', 'kg'],
  ml: ['ml', 'l', 'oz', 'cda', 'cdta'],
  ud: ['ud', 'porcion', 'hoja'],
}
export const NOMBRE_U: Readonly<Record<UnidadReceta, string>> = {
  g: 'g', kg: 'kg', ml: 'ml', l: 'litro', gal: 'galón', oz: 'oz', cdta: 'cdta', cda: 'cda',
  ud: 'unidad', hoja: 'hoja', porcion: 'porción', dash: 'dash', pizca: 'pizca', a_gusto: 'a gusto',
}
export function baseUnidad(u: UnidadReceta | null): BaseInsumo | null {
  if (!u) return null
  const f = UNIDAD_RECETA[u]
  return 'base' in f ? f.base : null
}
/** Las unidades que se ofrecen para algo de esa medida. Una preparación (sin medida propia) acepta las tres. */
export function unidadesDe(medida: BaseInsumo | null): UnidadReceta[] {
  return medida ? [...UNIDADES_POR_MEDIDA[medida]] : [...UNIDADES_POR_MEDIDA.g, ...UNIDADES_POR_MEDIDA.ml, ...UNIDADES_POR_MEDIDA.ud]
}
/** La medida en que rinde una preparación (de su ficha o de su revisión, si la tablet las tiene). null = no se sabe. */
export function medidaPreparacion(id: string, fichas: readonly FichaJefe[]): BaseInsumo | null {
  const f = fichas.find(x => x.id === id)
  return baseUnidad(normalizarUnidad(f?.revision?.rinde?.unidad ?? f?.rinde?.unidad))
}
/**
 * Las unidades para una preparación: las tres medidas, con la de su rinde primero. No se prohíbe otra (la receta guarda lo
 * que se hace de verdad; §4 caso 14: sin conversión no se calcula hasta tener el dato), pero la pantalla lo dice.
 */
export function unidadesPreparacion(medida: BaseInsumo | null): UnidadReceta[] {
  return medida ? [...UNIDADES_POR_MEDIDA[medida], ...unidadesDe(null).filter(u => baseUnidad(u) !== medida)] : unidadesDe(null)
}
export const NOMBRE_MEDIDA: Readonly<Record<BaseInsumo, string>> = { g: 'peso', ml: 'volumen', ud: 'unidades' }
/** Unidades del rinde («¿Cuánto sale de esta receta?»). */
export const UNIDADES_RINDE: readonly UnidadReceta[] = ['g', 'kg', 'ml', 'l', 'porcion', 'ud']

/** La unidad que viene elegida: la que más se usa para ese ingrediente en las otras fichas del área; si no, la base. */
export function unidadPreferida(insumoId: string, medida: BaseInsumo, fichas: readonly FichaJefe[]): UnidadReceta {
  const cuenta = new Map<UnidadReceta, number>()
  for (const f of fichas) for (const l of f.lineas) {
    if (l.insumoId !== insumoId) continue
    const u = normalizarUnidad(l.unidad)
    if (u && baseUnidad(u) === medida && UNIDADES_POR_MEDIDA[medida].includes(u)) cuenta.set(u, (cuenta.get(u) ?? 0) + 1)
  }
  let mejor: UnidadReceta = medida; let max = 0
  for (const [u, c] of cuenta) if (c > max) { mejor = u; max = c }
  return mejor
}

// ── El borrador de la revisión ───────────────────────────────────────────────────────────────────────────────────────
export type Ref =
  | { tipo: 'insumo'; id: string; nombre: string; medida: BaseInsumo }
  | { tipo: 'sub'; id: string; nombre: string; publicada: boolean }
  | { tipo: 'nuevo'; nombre: string; medida: BaseInsumo }

export interface LineaRev {
  k: string
  ref: Ref | null
  cantidad: number | null
  unidad: UnidadReceta | null
  noLleva: boolean
  noSe: boolean
  /** El hueco que traía (⚠): «¿cuál es?» o «¿cuánto?». null = una línea que ya estaba bien. */
  hueco: 'cual' | 'cuanto' | null
  /** «En la ficha dice: …» (sin montos). */
  dicho: string | null
  /** Lo cargó la encuesta de la 280: está para confirmar. */
  deEncuesta: boolean
  /** Lo que traía la ficha (para preguntar si el número nuevo queda muy lejos). */
  antes: { cantidad: number; unidad: UnidadReceta } | null
  nota: string | null
  /** Cómo la llama la ficha, sin la cantidad (para «es un ingrediente nuevo» y para buscar parecidas). */
  nombreFicha?: string | null
  /** Texto de la duda para el dueño cuando no es un «No sé» a secas (p. ej. «es una preparación sin escribir»). */
  dudaTexto?: string | null
  /** Cómo estaba el renglón al abrir la ficha («Volver a como estaba»; `conOriginales`). Solo en la tablet: no se manda. */
  original?: FotoLinea
  /** Era un «No sé» cuando se marcó «No lleva» (para que «Sí lleva» lo deje igual). Solo en la tablet. */
  eraNoSe?: boolean
  /** «Agua soda · 3 unidad»: lo que decía antes de cambiar el ingrediente, de ayuda en «¿cuánto?». Solo en la tablet. */
  anterior?: string | null
}
export type FotoLinea = Pick<LineaRev, 'ref' | 'cantidad' | 'unidad' | 'noLleva' | 'noSe' | 'deEncuesta' | 'nota'> & { dudaTexto: string | null }
export interface Revision {
  lineas: LineaRev[]
  rinde: { cantidad: number; unidad: UnidadReceta } | null
  /** El rinde traía una duda (o falta en una preparación). */
  rindeHueco: boolean
  rindeDicho: string | null
  rindeDeEncuesta: boolean
}

const HUECO_CUAL = new Set(['insumo_fuera_glosario', 'subreceta_sin_ficha', 'subreceta_no_preparacion', 'ciclo', 'profundidad'])

function refDeLinea(l: LineaServidor): Ref | null {
  if (l.subId) return { tipo: 'sub', id: l.subId, nombre: l.sub ?? 'Preparación', publicada: l.subPublicada === true }
  if (l.insumoNuevo && l.insumo && l.base) return { tipo: 'nuevo', nombre: l.insumo, medida: l.base }
  if (l.insumoId && l.base) return { tipo: 'insumo', id: l.insumoId, nombre: l.insumo ?? 'Ingrediente', medida: l.base }
  return null
}
function lineaDeServidor(l: LineaServidor, k: string): LineaRev {
  const u = normalizarUnidad(l.unidad)
  return {
    k, ref: refDeLinea(l), cantidad: u === 'a_gusto' ? null : l.cantidad, unidad: u, noLleva: false, noSe: false,
    hueco: null, dicho: null, deEncuesta: false, nota: l.nota,
    antes: u && u !== 'a_gusto' && l.cantidad !== null ? { cantidad: l.cantidad, unidad: u } : null,
  }
}
const igualNombre = (x: string | null, y: string | null) => !!x && !!y && normalizar(x) === normalizar(y)

/** ¿La revisión vino sin contenido? («No lo hacemos más» y «se la paso al dueño» se mandan así.) */
export const revisionVacia = (r: RevisionServidor): boolean => r.lineas.length === 0 && r.dudas.length === 0 && !r.rinde
/** ¿Hay que preguntar primero «¿Cómo es?»? (no hay nada escrito: ni en la ficha ni en la revisión) */
export const sinEscribir = (f: FichaJefe): boolean =>
  (f.revision ? revisionVacia(f.revision) && f.fuenteVersion === null && f.lineas.length === 0 && f.afuera.length === 0 : f.estado === 'sin_escribir')

/**
 * Arma lo que el jefe ve y corrige. Si ya hay una revisión abierta (de él o de otro jefe), sigue esa; si esa revisión no trae
 * contenido (el dueño devolvió un «No lo hacemos más»), se parte de la ficha.
 */
export function revisionInicial(f: FichaJefe, datos: Pick<DatosJefe, 'insumos' | 'fichas'>): Revision {
  const esPrep = f.tipo === 'preparacion'
  if (f.revision && !revisionVacia(f.revision)) {
    const lineas = f.revision.lineas.map((l, i) => lineaDeServidor(l, `r${i}`))
    f.revision.dudas.forEach((t, i) => lineas.push({
      k: `d${i}`, ref: null, cantidad: null, unidad: null, noLleva: false, noSe: true, hueco: 'cual', dicho: t, deEncuesta: false, antes: null, nota: null, dudaTexto: t,
    }))
    const ru = f.revision.rinde ? normalizarUnidad(f.revision.rinde.unidad) : null
    const rinde = f.revision.rinde && ru ? { cantidad: f.revision.rinde.cantidad, unidad: ru } : null
    return { lineas, rinde, rindeHueco: esPrep && !rinde, rindeDicho: null, rindeDeEncuesta: false }
  }
  const lineas = f.lineas.map((l, i) => lineaDeServidor(l, `b${i}`))
  const resp = new Map(f.respuestas.map(r => [r.clave, r]))
  for (const af of f.afuera) {
    const tipos = f.huecos.filter(h => h.linea === af.orden).map(h => h.tipo)
    const cual = tipos.length === 0 || tipos.some(t => HUECO_CUAL.has(t))
    const nombre = af.insumo ?? af.texto
    const ins = datos.insumos.find(i => igualNombre(i.nombre, af.insumo)) ?? datos.insumos.find(i => igualNombre(i.nombre, af.texto))
    let ref: Ref | null = !cual && ins ? { tipo: 'insumo', id: ins.id, nombre: ins.nombre, medida: ins.base } : null
    let u = normalizarUnidad(af.unidad)
    let cantidad = af.cantidad !== null && af.cantidad > 0 ? af.cantidad : null
    if (ref && ref.tipo === 'insumo' && (cantidad === null || !u || (baseUnidad(u) !== null && baseUnidad(u) !== ref.medida))) {
      // «¿cuánto?»: la unidad viene elegida y el número lo escribe el jefe
      if (!u || baseUnidad(u) !== ref.medida) u = unidadPreferida(ref.id, ref.medida, datos.fichas ?? [])
      cantidad = null
    }
    const dicho = [af.texto, af.cantidad !== null || af.unidad ? `${af.cantidad ?? ''} ${af.unidad ?? ''}`.trim() : null]
      .filter(Boolean).join(' · ') || null
    const l: LineaRev = {
      k: `a${af.orden}`, ref, cantidad, unidad: u, noLleva: false, noSe: false, hueco: cual ? 'cual' : 'cuanto',
      dicho: sinMonto(dicho) ?? sinMonto(nombre), deEncuesta: false, antes: null, nota: null, nombreFicha: sinMonto(nombre),
    }
    // lo respondido en la encuesta (280) aparece cargado, para confirmar (D-RC-1)
    for (const [clave, r] of resp) {
      if (!clave.startsWith(`linea:${af.orden}:`)) continue
      if (r.tipo === 'no_lleva') { l.noLleva = true; l.deEncuesta = true }
      else if (r.tipo === 'no_se') { l.noSe = true; l.deEncuesta = true }
      else if (r.tipo === 'insumo' && r.insumoId) {
        const i = datos.insumos.find(x => x.id === r.insumoId)
        if (i) { ref = { tipo: 'insumo', id: i.id, nombre: i.nombre, medida: i.base }; l.ref = ref; l.deEncuesta = true
          if (l.unidad && baseUnidad(l.unidad) !== null && baseUnidad(l.unidad) !== i.base) { l.unidad = unidadPreferida(i.id, i.base, datos.fichas ?? []); l.cantidad = null } }
      } else if (r.tipo === 'cantidad') {
        const ru = normalizarUnidad(r.unidad)
        if (ru && (ru === 'a_gusto' || (r.cantidad !== null && r.cantidad > 0))) { l.unidad = ru; l.cantidad = ru === 'a_gusto' ? null : r.cantidad; l.deEncuesta = true }
      }
    }
    lineas.push(l)
  }
  const ru = f.rinde ? normalizarUnidad(f.rinde.unidad) : null
  let rinde = f.rinde && ru && baseUnidad(ru) ? { cantidad: f.rinde.cantidad, unidad: ru } : null
  const dudaRinde = f.huecos.find(h => h.tipo === 'rinde_dudoso')
  let rindeDeEncuesta = false
  const rr = resp.get('rinde')
  if (rr && rr.tipo === 'cantidad') {
    const u2 = normalizarUnidad(rr.unidad)
    if (u2 && baseUnidad(u2) && rr.cantidad !== null && rr.cantidad > 0) { rinde = { cantidad: rr.cantidad, unidad: u2 }; rindeDeEncuesta = true }
  }
  return {
    lineas, rinde, rindeHueco: esPrep && (!rinde || (!!dudaRinde && !rindeDeEncuesta)),
    rindeDicho: dudaRinde ? dudaRinde.detalle : null, rindeDeEncuesta,
  }
}

// ── Cambiar, quitar y volver atrás (28-dic) ──────────────────────────────────────────────────────────────────────────
/** Lo agregado con «+ Agregar algo que falta» se reconoce por su clave («n…»), también en borradores guardados de antes.
 *  Lo que viene de la ficha o de una revisión lleva «b», «a», «r» o «d». */
export const esAgregada = (l: Pick<LineaRev, 'k'>): boolean => l.k.startsWith('n')
export function lineaAgregada(ref: Ref, unidad: UnidadReceta, lineas: readonly LineaRev[]): LineaRev {
  let t = Date.now()
  while (lineas.some(l => l.k === `n${t.toString(36)}`)) t++
  return { k: `n${t.toString(36)}`, ref, cantidad: null, unidad, noLleva: false, noSe: false, hueco: 'cuanto', dicho: null, deEncuesta: false, antes: null, nota: null }
}
const foto = (l: LineaRev): FotoLinea =>
  ({ ref: l.ref, cantidad: l.cantidad, unidad: l.unidad, noLleva: l.noLleva, noSe: l.noSe, deEncuesta: l.deEncuesta, nota: l.nota, dudaTexto: l.dudaTexto ?? null })
/**
 * Le pone a cada renglón que venía cómo estaba al abrir la ficha. Un borrador de la versión anterior no lo trae: se toma de la
 * ficha, solo si sus renglones son los mismos (lo que nunca cambia al corregir). Si no se puede saber, no se ofrece volver.
 */
export function conOriginales(rev: Revision, inicial: Revision): Revision {
  const venian = rev.lineas.filter(l => !esAgregada(l))
  if (venian.every(l => l.original)) return rev
  const fijo = (ls: readonly LineaRev[]) => JSON.stringify(ls.map(l => [l.k, l.hueco, l.dicho, l.antes, l.nombreFicha ?? null]))
  if (fijo(venian) !== fijo(inicial.lineas)) return rev
  const de = new Map(inicial.lineas.map(l => [l.k, foto(l)]))
  return { ...rev, lineas: rev.lineas.map(l => (esAgregada(l) || l.original ? l : { ...l, original: de.get(l.k) })) }
}
export const marcarNoLleva = (l: LineaRev): LineaRev => ({ ...l, noLleva: true, noSe: false, eraNoSe: l.noSe })
/** Deshace «No lleva»: vuelve lo último que tenía el renglón. */
export const siLleva = (l: LineaRev): LineaRev => ({ ...l, noLleva: false, noSe: l.eraNoSe === true, eraNoSe: undefined })
/** ¿Hay algo a lo que volver? (se cambió y ahora no está igual) */
export const cambiada = (l: LineaRev): boolean => !!l.original && JSON.stringify(foto(l)) !== JSON.stringify(l.original)
export const volverAComoEstaba = (l: LineaRev): LineaRev => (l.original ? { ...l, ...l.original, eraNoSe: undefined, anterior: undefined } : l)
export const mismoRef = (x: Ref | null, y: Ref | null): boolean =>
  (!x || !y ? x === y : x.tipo === 'nuevo' || y.tipo === 'nuevo' ? x.tipo === y.tipo && x.nombre === y.nombre && 'medida' in y && 'medida' in x && x.medida === y.medida
    : x.tipo === y.tipo && x.id === y.id)
/** ¿Es lo mismo que se abrió? Entonces no hay nada corregido que guardar. */
export function mismaRevision(x: Revision, y: Revision): boolean {
  const t = (r: Revision) => JSON.stringify([r.lineas.map(l => [l.k, foto(l)]), r.rinde, r.rindeHueco])
  return t(x) === t(y)
}

/** ¿La línea está resuelta? (o el jefe dijo «No lleva» / «No sé») */
export function lineaLista(l: LineaRev): boolean {
  if (l.noLleva || l.noSe) return true
  if (!l.ref || !l.unidad) return false
  if (l.unidad === 'a_gusto') return true
  if (!(l.cantidad !== null && l.cantidad > 0 && l.cantidad <= 100000)) return false
  const b = baseUnidad(l.unidad)
  const medida = l.ref.tipo === 'sub' ? null : l.ref.medida
  return b !== null && (medida === null || b === medida)
}
/** Lo que falta para poder enviar (datos sin resolver). El rinde de una preparación cuenta como uno. */
export function faltan(r: Revision, esPrep: boolean): number {
  const lineas = r.lineas.filter(l => !lineaLista(l)).length
  const rindeFalta = esPrep && (!r.rinde || r.rindeHueco)
  return lineas + (rindeFalta ? 1 : 0)
}
export const dudas = (r: Revision) => r.lineas.filter(l => l.noSe).length
/** «Faltan 2 datos» · «Falta 1 dato» · «Para mirar». */
export function textoFaltan(n: number): string {
  return n === 0 ? 'Para mirar' : n === 1 ? 'Falta 1 dato' : `Faltan ${n} datos`
}

/** El contenido con la forma que pide `recetario_jefe_guardar` (292). */
export function contenido(r: Revision) {
  const lineas = r.lineas.filter(l => lineaLista(l) && !l.noLleva && !l.noSe && l.ref).map(l => {
    const ref = l.ref!
    const cant = l.unidad === 'a_gusto' ? null : l.cantidad
    const extra = { cantidad: cant, unidad: l.unidad, ...(l.nota ? { nota: l.nota } : {}) }
    if (ref.tipo === 'insumo') return { insumo_id: ref.id, ...extra }
    if (ref.tipo === 'sub') return { subreceta_id: ref.id, ...extra }
    return { insumo_nuevo: { nombre: ref.nombre, unidad_base: ref.medida }, ...extra }
  })
  const d = r.lineas.filter(l => l.noSe).map(l => ({ texto: (l.dudaTexto ?? `No sé: «${(l.ref?.nombre ?? l.dicho ?? 'una línea').slice(0, 150)}»`).slice(0, 200) }))
  return { lineas, rinde: r.rinde ? { cantidad: r.rinde.cantidad, unidad: r.rinde.unidad } : null, dudas: d }
}

/** «En la ficha decía 120 g y pusiste 12 g»: más del triple o menos de un tercio (misma medida). */
export function muyLejos(antes: { cantidad: number; unidad: UnidadReceta } | null, cantidad: number | null, unidad: UnidadReceta | null): boolean {
  if (!antes || cantidad === null || !unidad || unidad === 'a_gusto') return false
  const fa = UNIDAD_RECETA[antes.unidad]; const fn = UNIDAD_RECETA[unidad]
  if (!('base' in fa) || !('base' in fn) || fa.base !== fn.base) return false
  const x = antes.cantidad * fa.mult; const y = cantidad * fn.mult
  return y > 3 * x || y * 3 < x
}

/** Las más parecidas a lo que dice la ficha (preparaciones e ingredientes de su área), para «¿cuál es?». */
export function sugerencias(dicho: string | null, datos: Pick<DatosJefe, 'insumos' | 'preparaciones'>, tope = 3): Ref[] {
  if (!dicho) return []
  const c: { ref: Ref; p: number }[] = [
    ...datos.preparaciones.map(p => ({ ref: { tipo: 'sub', id: p.id, nombre: p.nombre, publicada: p.publicada } as Ref, p: similitud(dicho, p.nombre) })),
    ...datos.insumos.map(i => ({ ref: { tipo: 'insumo', id: i.id, nombre: i.nombre, medida: i.base } as Ref, p: similitud(dicho, i.nombre) })),
  ]
  return c.filter(x => x.p > 0).sort((x, y) => y.p - x.p || x.ref.nombre.localeCompare(y.ref.nombre)).slice(0, tope).map(x => x.ref)
}
/** Buscador: todas las palabras dentro del nombre. */
export function buscar(texto: string, datos: Pick<DatosJefe, 'insumos' | 'preparaciones'>, tope = 8): Ref[] {
  const pal = (normalizar(texto) ?? '').split(' ').filter(Boolean)
  if (pal.length === 0) return []
  const ok = (nombre: string) => { const x = normalizar(nombre) ?? ''; return pal.every(w => x.includes(w)) }
  return [
    ...datos.preparaciones.filter(p => ok(p.nombre)).map(p => ({ tipo: 'sub', id: p.id, nombre: p.nombre, publicada: p.publicada } as Ref)),
    ...datos.insumos.filter(i => ok(i.nombre)).map(i => ({ tipo: 'insumo', id: i.id, nombre: i.nombre, medida: i.base } as Ref)),
  ].slice(0, tope)
}

/**
 * La medida de «es un ingrediente nuevo» cuando se sabe: la de la unidad que la ficha traía para ESE renglón sin resolver.
 * null = hay que preguntarla (se agrega algo que falta, se cambia un ingrediente por otro, o la ficha no trae unidad).
 */
export const medidaDeNuevo = (l: LineaRev | null): BaseInsumo | null => (l && !l.ref ? baseUnidad(l.unidad) : null)

/** Lo que hay en la tablet de esa ficha y la base no tiene (lo decide `resolver`, en revisionLocal.ts). */
export type Pendiente = 'conflicto' | 'sin_senal' | 'sin_enviar' | 'corregida' | null
/** Estado que se ve en la lista. */
export function estadoTexto(f: FichaJefe, faltanN: number | null, pendiente: Pendiente): string {
  if (pendiente === 'conflicto') return 'Cambió: elegí cuál vale'
  if (pendiente === 'sin_senal') return 'Sin enviar (sin señal)'
  if (pendiente === 'sin_enviar') return 'Sin enviar'
  if (pendiente === 'corregida' && (f.estado === 'publicada' || f.estado === 'enviada')) return 'Corregida, sin enviar'
  switch (f.estado) {
    case 'devuelta': return f.revision?.motivo ? `Te la devolvieron: «${f.revision.motivo}»` : 'Te la devolvieron'
    case 'enviada': return 'Enviada'
    case 'publicada': return 'Publicada'
    case 'sin_escribir': return 'Sin escribir'
    default: return textoFaltan(faltanN ?? 0)
  }
}
/** Orden de la lista: lo devuelto primero; después por lo que se vende (la base ya ordena así; esto lo mantiene). */
export function ordenar(fichas: readonly FichaJefe[]): FichaJefe[] {
  return [...fichas].sort((x, y) => Number(y.estado === 'devuelta') - Number(x.estado === 'devuelta') || y.ventaPct - x.ventaPct || x.nombre.localeCompare(y.nombre))
}
export type Pestana = 'por_revisar' | 'enviadas' | 'publicadas'
export function dePestana(f: FichaJefe, p: Pestana): boolean {
  if (p === 'enviadas') return f.estado === 'enviada'
  if (p === 'publicadas') return f.estado === 'publicada'
  return f.estado !== 'enviada' && f.estado !== 'publicada'
}
/** Cuántas le quedan al jefe (para «Pendientes del jefe»). */
export const porRevisar = (fichas: readonly FichaJefe[]) => fichas.filter(f => dePestana(f, 'por_revisar')).length

/** Gemela de `_inv_conteo_empleados` (244): primer nombre + inicial del segundo con punto («Ana P.»). */
export function nombreCorto(full: string): string {
  const p = full.trim().split(' ')
  const ini = (p[1] ?? '').slice(0, 1)
  return (p[0] ?? '') + (ini ? ` ${ini}.` : '')
}

// ── Gerencia: de dónde vino la revisión (G-037 #437, decisión del dueño 20/21-dic) ──────────────────────────────────
export interface ProcedenciaInput { quien: string | null; aparato: string | null }
/**
 * «desde la tablet «X»» o «desde su usuario». Si quien mira (gerencia) es el mismo empleado que figura como el último que
 * tocó la revisión, el aviso lo dice (quien revisa no publica, RC-11). Al dueño no se le avisa: publica también lo que
 * revisó él (299). FALTANTE de la 292: `recetario_propuestas` manda
 * solo el último empleado (no la lista `revisores`), así que el aviso compara contra ese nombre.
 */
export function procedencia(p: ProcedenciaInput, yo: string | null, rol: string): { texto: string; desdeTablet: boolean; aviso: string | null } {
  const desdeTablet = !!p.aparato
  const texto = desdeTablet ? `Desde la tablet «${p.aparato}»` : 'Desde su usuario'
  const mismo = rol !== 'owner' && !!yo && !!p.quien && normalizar(yo) === normalizar(p.quien)
  const aviso = mismo
    ? `Figura «${p.quien}» como quien la revisó${desdeTablet ? ' en la tablet' : ''}, y es tu nombre: ${rol === 'manager' ? 'la publica el dueño o el contador' : 'que la publique otra persona (quien revisa no publica)'}. La tablet no pide PIN.`
    : null
  return { texto, desdeTablet, aviso }
}
