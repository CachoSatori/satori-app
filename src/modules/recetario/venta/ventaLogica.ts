/**
 * Recetario → «Ligar lo que se vende» (PR 7, §2.4): lógica PURA de la lista, las decisiones y las palabras. Lee lo que
 * devuelven `inv_vinculos`, `inv_receta_pos_lote` e `inv_receta_lote_deshacer` (mig 298). Sin plata: de la venta queda
 * solo la parte (0 a 1) y las unidades.
 */
import { esLineaDeVenta } from '../../ventas/netaVenta'
import type { VentasProductosRpc } from '../../../shared/api/posNdf'
import { sugerir, unidadEntera, vieneMarcada, type Ficha, type Producto, type Sugerencia, type Vendido } from './sugerencias'

export const o = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
export const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
export const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null)
export const num = (v: unknown): number | null =>
  (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null)

// ── Lo ligado hoy (inv_vinculos) ───────────────────────────────────────────────────────────────────────────────────
export interface Vinculo {
  id: string; codigo: string; destino: 'receta' | 'no_gasta'; recetaId: string | null; receta: string | null; recetaTipo: string | null; porciones: number
  desde: string | null; nombreAntes: string | null; nombreHoy: string | null; cambioDeNombre: boolean; sugerencia: string | null; lote: string | null
}
export interface LoteVenta { id: string; hechoEn: string; yo: boolean; ligados: number }
export interface Vinculos { local: string; hoy: string; codigos: Vinculo[]; lotes: LoteVenta[] }

export function parsearVinculos(d: unknown): Vinculos | null {
  const r = o(d)
  if (!str(r.local) || !str(r.hoy) || !Array.isArray(r.codigos) || !Array.isArray(r.lotes)) return null
  const codigos: Vinculo[] = []
  for (const x of r.codigos.map(o)) {
    // Una fila que no se entiende no se salta: ese código se vería «sin decidir» y se volvería a ligar.
    if (!str(x.id) || !str(x.codigo) || (x.destino !== 'receta' && x.destino !== 'no_gasta')) return null
    codigos.push({
      id: String(x.id), codigo: String(x.codigo), destino: x.destino, recetaId: str(x.receta_id), receta: str(x.receta), recetaTipo: str(x.receta_tipo),
      porciones: num(x.porciones) ?? 1, desde: str(x.desde), nombreAntes: str(x.nombre_pos), nombreHoy: str(x.nombre_pos_hoy),
      cambioDeNombre: x.cambio_de_nombre === true, sugerencia: str(x.sugerencia), lote: str(x.lote),
    })
  }
  const lotes = r.lotes.map(o).filter(l => l.tipo === 'venta' && str(l.id) && str(l.hecho_en))
    .map(l => ({ id: String(l.id), hechoEn: String(l.hecho_en), yo: l.yo === true, ligados: num(l.ligados) ?? 0 }))
  return { local: String(r.local), hoy: String(r.hoy), codigos, lotes }
}

/** Qué hay ligado hoy en cada código (los ids de sus vínculos vigentes): si cambia, alguien lo tocó. */
export function huellas(codigos: readonly Pick<Vinculo, 'id' | 'codigo'>[]): Map<string, string> {
  const m = new Map<string, string[]>()
  for (const v of codigos) m.set(v.codigo, [...(m.get(v.codigo) ?? []), v.id])
  return new Map([...m].map(([c, ids]) => [c, ids.sort().join('|')]))
}
/** El vínculo de cada código que vale hoy (la regla de `_inv_receta_pos_vigente`) y los que empiezan después. */
export function decididos(v: Vinculos): { vale: Vinculo; despues: Vinculo[] }[] {
  const m = new Map<string, Vinculo[]>()
  for (const x of v.codigos) m.set(x.codigo, [...(m.get(x.codigo) ?? []), x])
  return [...m.values()].map(filas => {
    const orden = filas.slice().sort((a, b) => (a.desde ?? '').localeCompare(b.desde ?? ''))
    const pasadas = orden.filter(f => (f.desde ?? '') <= v.hoy)
    const vale = pasadas.length > 0 ? pasadas[pasadas.length - 1] : orden[0]
    return { vale, despues: orden.filter(f => f !== vale && (f.desde ?? '') > (vale.desde ?? '')) }
  })
}

// ── Lo que se vende, sin decidir ───────────────────────────────────────────────────────────────────────────────────
/**
 * Todo lo vendido en el período sin vínculo. La lista de Salud trae como mucho 100 (los que más venden); con
 * `pos_ventas_productos` (misma regla de la 198 y mismos días) se completa. De los montos queda solo la parte de la venta.
 */
export function vendidosSinDecidir(
  deSalud: readonly { codigo: string; nombre: string | null; pct: number; vendidos: number }[],
  ventas: Pick<VentasProductosRpc, 'productos' | 'catalogo'> | null, ligados: ReadonlySet<string>,
): Vendido[] {
  const cat = new Map((ventas?.catalogo ?? []).map(c => [c.codigo, c]))
  const acc = new Map<string, { nombre: string | null; cts: number; uds: number; seCobra: boolean }>()
  for (const p of ventas?.productos ?? []) {
    if (p.codigo === null || !esLineaDeVenta(p.familia)) continue
    const a = acc.get(p.codigo) ?? { nombre: p.nombre, cts: 0, uds: 0, seCobra: false }
    a.cts += p.montoCts; a.uds += p.unidades; a.seCobra ||= p.montoCts !== 0
    acc.set(p.codigo, a)
  }
  const total = [...acc.values()].reduce((s, a) => s + Math.max(a.cts, 0), 0)
  const m = new Map<string, Vendido>()
  for (const [codigo, a] of acc) {
    if (ligados.has(codigo) || !(a.cts > 0 || a.uds > 0)) continue
    m.set(codigo, { codigo, nombre: cat.get(codigo)?.nombre ?? a.nombre ?? codigo, pct: total > 0 ? Math.max(a.cts, 0) / total : 0,
      vendidos: a.uds, categoria: cat.get(codigo)?.categoria ?? null, seCobra: a.seCobra })
  }
  for (const s of deSalud) {
    if (ligados.has(s.codigo)) continue
    m.set(s.codigo, { codigo: s.codigo, nombre: s.nombre ?? m.get(s.codigo)?.nombre ?? s.codigo, pct: s.pct > 0 ? s.pct : m.get(s.codigo)?.pct ?? 0,
      vendidos: s.vendidos, categoria: cat.get(s.codigo)?.categoria ?? null, seCobra: acc.get(s.codigo)?.seCobra ?? true })
  }
  return [...m.values()].sort((a, b) => b.pct - a.pct || b.vendidos - a.vendidos || a.codigo.localeCompare(b.codigo))
}

// ── Decisiones ─────────────────────────────────────────────────────────────────────────────────────────────────────
export type UnidadLinea = 'ml' | 'l' | 'oz' | 'g' | 'kg' | 'ud'
export type Decision = { porciones: number; desde?: string | null } & (
  | { tipo: 'receta'; recetaId: string; nombre: string; area: string; sugerencia: 'mismo_nombre' | 'se_parece' | 'manual'; similitud?: number }
  | { tipo: 'no_gasta' }
  | { tipo: 'tal_cual'; producto: Producto; cantidad: number; unidad: UnidadLinea; area: string | null }
  | { tipo: 'pedir_ficha'; area: 'cocina' | 'sushi' | 'barra' })
/** Lo que la persona hizo con una fila. Sin elección, vale la sugerencia y solo vienen marcadas las dos secciones seguras.
 *  Al marcar, `decision` es la que se estaba viendo: queda fija aunque después cambie la sugerencia. `cambio`: venía marcada
 *  sola y la propuesta cambió al releer; se desmarca hasta que alguien la mire. */
export interface Eleccion { marca: boolean; decision: Decision | null; cambio?: boolean }
export type Lista = 'sinDecidir' | 'decididos'
export type Elecciones = Readonly<Record<Lista, ReadonlyMap<string, Eleccion>>>

/** La decisión que propone la sugerencia, o null si hay que elegir algo (cuánto lleva, qué ficha). */
export function decisionSugerida(v: Vendido, s: Sugerencia): Decision | null {
  if (s.ficha && (s.seccion === 'mismo_nombre' || s.seccion === 'se_parece')) {
    return { tipo: 'receta', recetaId: s.ficha.id, nombre: s.ficha.nombre, area: s.ficha.area, sugerencia: s.seccion, similitud: s.similitud, porciones: 1 }
  }
  if (s.seccion === 'no_gasta') return { tipo: 'no_gasta', porciones: 1 }
  if (s.seccion === 'tal_cual' && s.producto && areaDe(s.producto) !== null) {
    const c = unidadEntera(v, s.producto)
    if (c) return { tipo: 'tal_cual', producto: s.producto, cantidad: c.cantidad, unidad: c.unidad, area: null, porciones: 1 }
  }
  return null
}
export interface Fila { v: Vendido; s: Sugerencia }
export const armarFilas = (vendidos: readonly Vendido[], fichas: readonly Ficha[], productos: readonly Producto[]): Fila[] =>
  vendidos.map(v => ({ v, s: sugerir(v, fichas, productos) }))
export const decisionDe = (f: Fila, e: Eleccion | undefined): Decision | null => e?.decision ?? decisionSugerida(f.v, f.s)
/** Marcada: lo que la persona tocó; si no tocó nada, solo «mismo nombre» y «no gasta producto» (RC-3). */
export const estaMarcada = (f: Fila, e: Eleccion | undefined): boolean =>
  decisionDe(f, e) !== null && (e ? e.marca : vieneMarcada(f.s))

/** El área de la ficha que se crea: la base solo la sabe si el producto es de Barra, Cocina o Sushi. */
export const areaDe = (p: Pick<Producto, 'area'>): string | null => (['barra', 'cocina', 'sushi'].includes(p.area) ? p.area : null)

/** La fila como la pide `inv_receta_pos_lote` (298). */
export function filaParaLaBase(codigo: string, d: Decision): Record<string, unknown> {
  const base = { codigo, destino: d.tipo, porciones: d.porciones, ...(d.desde ? { desde: d.desde } : {}) }
  switch (d.tipo) {
    case 'receta': return { ...base, receta_id: d.recetaId, sugerencia: d.sugerencia, ...(d.similitud !== undefined ? { similitud: d.similitud } : {}) }
    case 'tal_cual': return { ...base, producto_id: d.producto.id, cantidad: d.cantidad, unidad: d.unidad, ...(d.area ? { area: d.area } : {}) }
    case 'pedir_ficha': return { ...base, area: d.area }
    default: return base
  }
}

/** Al revés de `filaParaLaBase`: para mostrar lo que se había mandado antes de cerrar la app. */
export function decisionDeFila(f: Record<string, unknown>, fichas: readonly Ficha[], productos: readonly Producto[]): Decision {
  const comun = { porciones: num(f.porciones) ?? 1, ...(str(f.desde) ? { desde: str(f.desde) } : {}) }
  switch (f.destino) {
    case 'receta': {
      const x = fichas.find(y => y.id === f.receta_id)
      return { ...comun, tipo: 'receta', recetaId: String(f.receta_id), nombre: x?.nombre ?? 'una ficha que ya no está en uso', area: x?.area ?? '',
        sugerencia: f.sugerencia === 'mismo_nombre' || f.sugerencia === 'se_parece' ? f.sugerencia : 'manual', ...(num(f.similitud) !== null ? { similitud: num(f.similitud)! } : {}) }
    }
    case 'tal_cual':
      return { ...comun, tipo: 'tal_cual', cantidad: num(f.cantidad) ?? 0, unidad: f.unidad as UnidadLinea, area: str(f.area),
        producto: productos.find(y => y.id === f.producto_id) ?? { id: String(f.producto_id), nombre: 'un producto que ya no está', unidad: '', area: '', base: null, contenido: null } }
    case 'pedir_ficha': return { ...comun, tipo: 'pedir_ficha', area: f.area as 'barra' }
    default: return { ...comun, tipo: 'no_gasta' }
  }
}

/** Separa lo que se puede mandar de lo que otra persona tocó desde que se leyó la lista. */
export function separarCambiados<T extends { codigo: string }>(filas: readonly T[], visto: ReadonlyMap<string, string>, ahora: ReadonlyMap<string, string>) {
  const cambio = (f: T) => (visto.get(f.codigo) ?? '') !== (ahora.get(f.codigo) ?? '')
  return { van: filas.filter(f => !cambio(f)), cambiados: filas.filter(cambio).map(f => f.codigo) }
}

/**
 * Al releer la lista: qué elecciones siguen valiendo. Lo que otra persona ligó, cambió o deshizo pierde su elección (el
 * segundo toque no lo pisa). Lo que viene marcado solo y ya no propone lo mismo que se estaba viendo queda sin marcar.
 */
export function reconciliar(
  antes: { filas: readonly Fila[]; visto: ReadonlyMap<string, string> | null }, ahora: { filas: readonly Fila[]; visto: ReadonlyMap<string, string> }, e: Elecciones,
  propios: ReadonlySet<string> = new Set(),
): { elecciones: Elecciones; deOtro: string[]; cambiaron: string[] } {
  const deOtro: string[] = [], cambiaron: string[] = []
  const quedan = (m: ReadonlyMap<string, Eleccion>) => new Map([...m].filter(([c, x]) => {
    if (antes.visto === null || propios.has(c) || (antes.visto.get(c) ?? '') === (ahora.visto.get(c) ?? '')) return true
    if (x.marca) deOtro.push(c)
    return false
  }))
  const sinDecidir = quedan(e.sinDecidir), yaDecididos = quedan(e.decididos)
  const vieja = new Map(antes.filas.map(f => [f.v.codigo, f]))
  const propone = (f: Fila) => { const d = vieneMarcada(f.s) ? decisionSugerida(f.v, f.s) : null; return d && JSON.stringify(filaParaLaBase('', d)) }
  for (const f of ahora.filas) {
    const v = vieja.get(f.v.codigo)
    if (!v || sinDecidir.has(f.v.codigo) || !vieneMarcada(f.s) || propone(v) === propone(f)) continue
    sinDecidir.set(f.v.codigo, { marca: false, decision: null, cambio: true })
    cambiaron.push(f.v.codigo)
  }
  return { elecciones: { sinDecidir, decididos: yaDecididos }, deOtro, cambiaron }
}
/**
 * Lo que uno mismo movió (un envío cancelado que llegó tarde, un «Deshacer»): lo elegido después sigue en pie, pero en la
 * lista donde ahora está ese código. Si no, quedaría marcado sin verse.
 */
export function reubicar(e: Elecciones, codigos: ReadonlySet<string>, ligados: ReadonlySet<string>): Elecciones {
  const m = { sinDecidir: new Map(e.sinDecidir), decididos: new Map(e.decididos) }
  for (const c of codigos) {
    const x = [m.sinDecidir.get(c), m.decididos.get(c)].find(y => y?.marca)
    m.sinDecidir.delete(c); m.decididos.delete(c)
    if (x) m[ligados.has(c) ? 'decididos' : 'sinDecidir'].set(c, x)
  }
  return m
}
/** Los vínculos con fecha futura que un cambio «desde» ese día (vacío = desde siempre) da de baja (298: fecha igual o posterior). */
export const seDanDeBaja = (futuros: readonly Vinculo[], desde: string | null | undefined) => futuros.filter(x => (x.desde ?? '') >= (desde ?? ''))
export const vinculoTexto = (x: Vinculo) => `${x.destino === 'no_gasta' ? 'no gasta producto' : x.receta ?? 'una ficha'}${x.porciones !== 1 ? ` · ${cantidad(x.porciones)} porciones` : ''}${x.desde ? ` · desde el ${x.desde.split('-').reverse().join('/')}` : ''}`

// ── Lo que contesta la base ────────────────────────────────────────────────────────────────────────────────────────
export interface FilaLote { i: number; codigo: string; resultado: 'ligado' | 'ya_estaba' | 'rechazado'; motivo: string | null; detalle: string | null; anteriores: string[]; avisos: string[] }
export interface ResultadoLote { lote: string; ligados: number; yaEstaban: number; rechazados: number; repetido: boolean; filas: FilaLote[] }
export function parsearLote(d: unknown): ResultadoLote | null {
  const r = o(d)
  if (!str(r.lote) || !Array.isArray(r.filas) || num(r.ligados) === null) return null
  return {
    lote: String(r.lote), ligados: num(r.ligados) ?? 0, yaEstaban: num(r.ya_estaban) ?? 0, rechazados: num(r.rechazados) ?? 0, repetido: r.repetido === true,
    filas: r.filas.map(o).map(f => ({
      i: num(f.i) ?? 0, codigo: str(f.codigo) ?? '', resultado: f.resultado === 'ligado' || f.resultado === 'ya_estaba' ? f.resultado : 'rechazado',
      motivo: str(f.motivo), detalle: str(f.detalle), anteriores: arr(f.anteriores).map(String), avisos: arr(f.avisos).map(String),
    })),
  }
}
export function motivoTexto(f: Pick<FilaLote, 'motivo' | 'detalle'>): string {
  switch (f.motivo) {
    case 'no_es_de_este_local': return 'ese código no es de lo que se vende en este local.'
    case 'ficha_no_existe': return 'esa ficha ya no está en uso: elegí otra.'
    case 'porciones': return 'las porciones van de más de 0 a 100.'
    case 'producto_no_es_de_este_local': return 'ese producto está inactivo o no es de este local: elegí otro.'
    case 'cantidad_o_unidad': return 'falta cuánto lleva cada una, o la medida no sirve.'
    case 'falta_area': return 'falta decir de qué área es (Cocina, Sushi o Barra).'
    case 'ingrediente_existe_con_otra_medida': return 'ya hay un ingrediente con ese nombre que se mide distinto (gramos, mililitros o unidades): probá con la otra medida.'
    case 'ingrediente_inactivo': return 'el ingrediente con ese nombre está inactivo en el glosario: avisale al dueño.'
    case 'otra_persona_esta_ligando_ese_ingrediente': return 'otra persona está ligando ese ingrediente en este momento: probá de nuevo.'
    case 'ingrediente_ligado_a_otro_producto': return 'el ingrediente con ese nombre ya está ligado a otro producto: no se cambió.'
    default: return f.detalle?.startsWith('42501') ? 'tu usuario no puede crear esa ficha.' : 'la base no la aceptó. Probá de nuevo o avisá al coordinador.'
  }
}
export const AVISO_LOTE: Record<string, string> = {
  producto_sin_contenido: 'quedó ligado, pero falta cargar cuánto trae el producto: aparece en Salud, en «Datos que faltan para costear».',
  falta_conversion: 'quedó ligado, pero falta la conversión entre medidas: aparece en Salud, en «Datos que faltan para costear».',
}
/** Lo que este lote dio de baja y no estaba en la pantalla: otra persona lo ligó en el mismo instante. */
export const pisados = (filas: readonly FilaLote[], visto: ReadonlyMap<string, string>): string[] =>
  filas.filter(f => f.resultado === 'ligado' && f.anteriores.some(a => !(visto.get(f.codigo) ?? '').split('|').includes(a))).map(f => f.codigo)

/** Lo que este lote ligó y ya no vale: alguien lo cambió antes de que se supiera la respuesta. Con lo que vale ahora. */
export function cambiadosDespues(r: Pick<ResultadoLote, 'lote' | 'filas'>, v: Vinculos): { codigo: string; ahora: Vinculo | null; quien: 'vos' | 'otra' | 'alguien' }[] {
  const hoy = new Map(decididos(v).map(x => [x.vale.codigo, x.vale]))
  return r.filas.filter(f => f.resultado === 'ligado' && !v.codigos.some(x => x.codigo === f.codigo && x.lote === r.lote)).map(f => {
    const ahora = hoy.get(f.codigo) ?? null
    const lote = ahora && v.lotes.find(l => l.id === ahora.lote)
    return { codigo: f.codigo, ahora, quien: !lote ? 'alguien' : lote.yo ? 'vos' : 'otra' }
  })
}

const cuantos = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`
/** «51 ligados. La venta con decisión pasó de 0 % a 40 %.» */
export function fraseLigados(r: Pick<ResultadoLote, 'ligados' | 'yaEstaban' | 'rechazados'>, antes: number | null, despues: number | null): string {
  if (r.ligados === 0 && r.yaEstaban === 0) return `No se ligó ninguno${r.rechazados > 0 ? ' (abajo, por qué)' : ''}.`
  const p = [r.ligados === 0 ? 'No se ligó ninguno nuevo' : cuantos(r.ligados, 'ligado', 'ligados')]
  if (r.yaEstaban > 0) p.push(cuantos(r.yaEstaban, 'ya estaba', 'ya estaban'))
  if (r.rechazados > 0) p.push(`${cuantos(r.rechazados, 'no se ligó', 'no se ligaron')} (abajo, por qué)`)
  const venta = r.ligados > 0 && antes !== null && despues !== null && pct(antes) !== pct(despues)
    ? ` La venta con decisión pasó de ${pct(antes)} a ${pct(despues)}.` : ''
  return `${p.join('; ')}.${venta}`
}

export interface Deshecho { deshechos: number; quedaron: { i: number; motivo: string }[]; yaDeshecho: boolean }
export function parsearDeshecho(d: unknown): Deshecho | null {
  const r = o(d)
  if (num(r.deshechos) === null) return null
  return { deshechos: num(r.deshechos) ?? 0, yaDeshecho: r.ya_deshecho === true,
    quedaron: arr(r.quedaron).map(o).map(q => ({ i: num(q.i) ?? 0, motivo: String(q.motivo ?? '') })) }
}
/** «48 deshechos; 3 quedaron como están: 2 se cambiaron después y 1 usa una ficha que ya se usa en otro lado.» */
export function fraseDeshecho(r: Deshecho): string {
  if (r.yaDeshecho) return 'Ese lote ya estaba deshecho: no cambió nada.'
  const base = cuantos(r.deshechos, 'deshecho', 'deshechos')
  if (r.quedaron.length === 0) return `${base}: volvió a quedar como antes.`
  const n = (m: string) => r.quedaron.filter(q => q.motivo === m).length
  const uso = n('ficha_en_uso'), inactivo = n('anterior_inactivo'), cambio = r.quedaron.length - uso - inactivo
  const p: string[] = []
  if (cambio > 0) p.push(cuantos(cambio, 'se cambió después', 'se cambiaron después'))
  if (uso > 0) p.push(cuantos(uso, 'usa una ficha que ya se tocó o se usa en otro lado', 'usan una ficha que ya se tocó o se usa en otro lado'))
  if (inactivo > 0) p.push(cuantos(inactivo, 'volvería a una ficha que hoy está inactiva', 'volverían a una ficha que hoy está inactiva'))
  return `${base}; ${cuantos(r.quedaron.length, 'quedó como está', 'quedaron como están')}: ${p.join(', ')}.`
}

// ── Palabras y números ─────────────────────────────────────────────────────────────────────────────────────────────
/** Parte de la venta (0 a 1) en palabras. Lo que se vendió y no llega a 0,1 % no se muestra como cero. */
export function pct(x: number): string {
  const n = x * 100
  if (n > 0 && n < 0.1) return 'menos de 0,1 %'
  return `${new Intl.NumberFormat('es-CR', { maximumFractionDigits: n < 10 ? 1 : 0 }).format(n)} %`
}
export const cantidad = (n: number) => new Intl.NumberFormat('es-CR', { maximumFractionDigits: 2 }).format(n)
export const AREA_TXT: Record<string, string> = { cocina: 'Cocina', sushi: 'Sushi', barra: 'Barra' }
export const UNIDAD_TXT: Record<UnidadLinea, string> = { ml: 'ml', l: 'litros', oz: 'oz (30 ml)', g: 'g', kg: 'kg', ud: 'unidades' }
const porcionesTexto = (n: number) => (n === 1 ? '' : n === 0.5 ? ' · media porción' : ` · ${cantidad(n)} porciones`)
export function decisionTexto(d: Decision): string {
  const cola = `${porcionesTexto(d.porciones)}${d.desde ? ` · desde el ${d.desde.split('-').reverse().join('/')}` : ''}`
  switch (d.tipo) {
    case 'receta': return `${d.nombre}${AREA_TXT[d.area] ? ` · ${AREA_TXT[d.area]}` : ''}${cola}`
    case 'no_gasta': return `no gasta producto${d.desde ? cola : ''}`
    case 'pedir_ficha': return `pedir la ficha a ${AREA_TXT[d.area]}${cola}`
    case 'tal_cual': {
      const p = d.producto
      const entera = d.cantidad === p.contenido && d.unidad === p.base
      const cuanto = `${cantidad(d.cantidad)} ${d.unidad === 'ud' ? (d.cantidad === 1 ? 'unidad' : 'unidades') : d.unidad === 'l' ? 'l' : d.unidad}`
      return `${entera && p.unidad === 'botella' ? `1 botella (${cuanto})` : cuanto} de «${p.nombre}»${cola}`
    }
  }
}
/** Un número escrito a mano. Ilegible o ambiguo → null (nunca 0): «1.500» puede ser mil quinientos o uno y medio. */
export function leerNumero(txt: string): number | null {
  const t = txt.trim()
  if (!/^\d{1,6}([.,]\d{1,3})?$/.test(t) || /^[1-9]\d{0,2}[.,]\d{3}$/.test(t)) return null
  const n = Number(t.replace(',', '.'))
  return n > 0 ? n : null
}
