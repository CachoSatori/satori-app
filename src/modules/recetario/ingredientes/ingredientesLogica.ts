/**
 * Recetario → Salud → «Confirmar con qué producto se hace cada ingrediente» (PR 8 de SPEC-recetario-consumo-por-producto §2.5, §3.3): lógica pura. Con qué producto
 * comprado se hace cada ingrediente de las fichas, cuánto se aprovecha y, si las medidas no son la misma, el dato que falta.
 *
 *  · Nunca se asume «1» en una conversión (RC-6): sin el dato, la fila se confirma igual y queda «falta un dato».
 *  · Nada se confirma solo (RC-3) ni en lote: cada línea espera su «Sí» (`llevaSi`).
 *  · «Se aprovecha» se manda solo si alguien lo tocó: lo que no se tocó sigue «sin revisar» en la base.
 * La base (mig 298) vuelve a validar cada fila; acá se arma lo que se manda y se explica en palabras. Sin plata (RC-1).
 */
import { diceDe, normalizar, palabras } from '../../../shared/fe/sugerencias'
import { aBase, type BaseInsumo } from '../logica/unidades'

export type AreaPregunta = 'cocina' | 'barra'
export type TipoPregunta = 'con_que_producto' | 'peso_litro' | 'peso_unidad' | 'ml_unidad'
export type TipoDato = Exclude<TipoPregunta, 'con_que_producto'>
export const NOMBRE_AREA: Record<AreaPregunta, string> = { cocina: 'Cocina', barra: 'Barra' }

export interface Ejemplo { cantidad: number; ficha: string }
export interface Ingrediente {
  id: string; nombre: string; base: BaseInsumo
  /** Cuántas fichas activas lo llevan. */
  fichas: number
  /** A qué jefe se le pregunta (sushi es de Cocina), primero donde más se usa. */
  areas: AreaPregunta[]
  /** Un caso de la propia ficha, en la medida base del ingrediente. null = ninguna ficha dice cuánto lleva. */
  ejemplo: Ejemplo | null
  /** Parte de la venta (0 a 1) que frena no tenerlo ligado. null = no se sabe (todavía no se ligó lo que se vende). */
  frena: number | null
}
export interface Producto {
  id: string; nombre: string; unidad: string; base: BaseInsumo | null; contenido: number | null
  /** Compras en 90 días; null = no se pudo leer. */
  compras: number | null
}
export interface Vinculo {
  id: string; insumoId: string; insumo: string; insumoBase: BaseInsumo; destino: 'producto' | 'no_se_compra'
  productoId: string | null; producto: string | null; productoBase: BaseInsumo | null
  rendimiento: number; revisado: boolean; conversion: number | null; origen: 'gerencia' | 'jefe' | null
  faltaDato: boolean; cambioMedida: boolean; desde: string | null; en: string; lote: string | null
}
export interface Lote { id: string; tipo: string; hechoEn: string; yo: boolean; ligados: number }
export interface Vinculos { local: string; hoy: string; ingredientes: Vinculo[]; lotes: Lote[] }
export interface Respuesta { productos?: { id: string; nombre: string }[]; numero?: number; noSe?: boolean }
export interface Pregunta {
  id: string; area: AreaPregunta; tipo: TipoPregunta; estado: 'pendiente' | 'respondida' | 'anulada'
  insumoId: string; productoId: string | null; respuesta: Respuesta | null
  respondio: string | null; aparato: string | null; preguntadoEn: string; respondidoEn: string | null
}

// ── Lectura de lo que devuelve la base (lista blanca) ────────────────────────────────────────────────────────────────
type Ob = Record<string, unknown>
const ob = (d: unknown): Ob => (d && typeof d === 'object' && !Array.isArray(d) ? d as Ob : {})
const arr = (d: unknown): unknown[] => (Array.isArray(d) ? d : [])
const txt = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const nro = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
export const baseDeTexto = (v: unknown): BaseInsumo | null => (v === 'g' || v === 'ml' || v === 'ud' ? v : null)

export function parsearVinculos(d: unknown): Vinculos | null {
  const x = ob(d)
  if (!txt(x.local) || !Array.isArray(x.ingredientes) || !Array.isArray(x.lotes)) return null
  return {
    local: String(x.local), hoy: String(x.hoy ?? ''),
    ingredientes: x.ingredientes.map(ob).flatMap((w): Vinculo[] => {
      const base = baseDeTexto(w.insumo_base)
      if (!txt(w.id) || !txt(w.insumo_id) || !base) return []
      return [{
        id: String(w.id), insumoId: String(w.insumo_id), insumo: String(w.insumo ?? ''), insumoBase: base,
        destino: w.destino === 'no_se_compra' ? 'no_se_compra' : 'producto', productoId: txt(w.producto_id), producto: txt(w.producto),
        productoBase: baseDeTexto(w.producto_base), rendimiento: nro(w.rendimiento) ?? 1, revisado: w.rendimiento_revisado === true,
        conversion: nro(w.conversion), origen: w.conversion_origen === 'jefe' ? 'jefe' : w.conversion_origen === 'gerencia' ? 'gerencia' : null,
        faltaDato: w.falta_un_dato === true, cambioMedida: w.cambio_de_medida === true, desde: txt(w.desde), en: String(w.en ?? ''), lote: txt(w.lote),
      }]
    }),
    lotes: x.lotes.map(ob).filter(l => txt(l.id)).map(l => ({
      id: String(l.id), tipo: String(l.tipo ?? ''), hechoEn: String(l.hecho_en ?? ''), yo: l.yo === true, ligados: nro(l.ligados) ?? 0,
    })),
  }
}
const TIPOS: readonly string[] = ['con_que_producto', 'peso_litro', 'peso_unidad', 'ml_unidad']
export function parsearPreguntas(d: unknown): Pregunta[] | null {
  const x = ob(d)
  if (!Array.isArray(x.preguntas)) return null
  return x.preguntas.map(ob).flatMap((q): Pregunta[] => {
    const ins = txt(ob(q.ingrediente).id)
    if (!txt(q.id) || !ins || !TIPOS.includes(String(q.tipo))) return []
    const r = q.respuesta ? ob(q.respuesta) : null
    return [{
      id: String(q.id), area: q.area === 'barra' ? 'barra' : 'cocina', tipo: q.tipo as TipoPregunta,
      estado: q.estado === 'respondida' ? 'respondida' : q.estado === 'anulada' ? 'anulada' : 'pendiente',
      insumoId: ins, productoId: txt(ob(q.producto).id),
      respuesta: !r ? null : r.no_se === true ? { noSe: true }
        : nro(r.numero) !== null ? { numero: Number(r.numero) }
          : { productos: arr(q.productos_respuesta).map(ob).map(p => ({ id: String(p.id), nombre: String(p.nombre ?? '') })) },
      respondio: txt(q.respondio), aparato: txt(q.aparato), preguntadoEn: String(q.preguntado_en ?? ''), respondidoEn: txt(q.respondido_en),
    }]
  })
}
/** De Salud solo se toma cuánta venta frena cada ingrediente sin producto. */
export function parsearFrena(d: unknown): Map<string, number> {
  const items = arr(ob(ob(ob(d).grupos).ingredientes_sin_producto).items).map(ob)
  return new Map(items.flatMap(i => { const f = nro(i.frena); return txt(i.insumo_id) && f !== null && f > 0 ? [[String(i.insumo_id), f] as const] : [] }))
}

export interface FilaResultado { i: number; insumoId: string; resultado: 'ligado' | 'ya_estaba' | 'rechazado'; motivo: string | null; anteriores: string[]; faltaDato: boolean }
export interface ResultadoLote { lote: string; ligados: number; yaEstaban: number; rechazados: number; faltaUnDato: number; repetido: boolean; filas: FilaResultado[] }
export function parsearLote(d: unknown): ResultadoLote | null {
  const x = ob(d)
  if (!txt(x.lote) || !Array.isArray(x.filas)) return null
  return {
    lote: String(x.lote), ligados: nro(x.ligados) ?? 0, yaEstaban: nro(x.ya_estaban) ?? 0, rechazados: nro(x.rechazados) ?? 0,
    faltaUnDato: nro(x.falta_un_dato) ?? 0, repetido: x.repetido === true,
    filas: x.filas.map(ob).map(f => ({
      i: nro(f.i) ?? 0, insumoId: String(f.insumo ?? ''), resultado: f.resultado === 'ligado' ? 'ligado' : f.resultado === 'ya_estaba' ? 'ya_estaba' : 'rechazado',
      motivo: txt(f.motivo), anteriores: arr(f.anteriores).map(String),
      faltaDato: arr(f.avisos).some(a => a === 'falta_conversion' || a === 'producto_sin_contenido'),
    })),
  }
}
export interface ResultadoDeshacer { lote: string; deshechos: number; quedaron: { i: number; motivo: string }[]; yaDeshecho: boolean }
export function parsearDeshacer(d: unknown): ResultadoDeshacer | null {
  const x = ob(d)
  if (!txt(x.lote)) return null
  return { lote: String(x.lote), deshechos: nro(x.deshechos) ?? 0, yaDeshecho: x.ya_deshecho === true,
    quedaron: arr(x.quedaron).map(ob).map(q => ({ i: nro(q.i) ?? 0, motivo: String(q.motivo ?? '') })) }
}

// ── Ingredientes que usan las fichas ─────────────────────────────────────────────────────────────────────────────────
export interface EntradaFichas {
  recetas: { id: string; nombre: string; area: string; activa: boolean }[]
  versiones: { id: string; receta_id: string; location_id: string | null; numero: number | null; estado: string }[]
  lineas: { version_id: string; insumo_id: string | null; cantidad: number | null; unidad: string }[]
  insumos: { id: string; nombre: string; base: BaseInsumo; activo: boolean }[]
}
/**
 * Los ingredientes que llevan las fichas activas (la base y la variante de ese local). De cada ficha cuenta la última
 * publicada; si todavía no hay ninguna, sus borradores.
 */
export function ingredientesDe(e: EntradaFichas, local: string, frena: ReadonlyMap<string, number>): Ingrediente[] {
  const receta = new Map(e.recetas.filter(r => r.activa).map(r => [r.id, r]))
  const porAmbito = new Map<string, EntradaFichas['versiones']>()
  for (const v of e.versiones) {
    if (!receta.has(v.receta_id) || (v.location_id !== null && v.location_id !== local)) continue
    const k = `${v.receta_id}|${v.location_id ?? ''}`
    porAmbito.set(k, [...(porAmbito.get(k) ?? []), v])
  }
  const usadas = new Map<string, { receta: string; publicada: boolean }>()
  for (const vs of porAmbito.values()) {
    const pub = vs.filter(v => v.estado === 'publicada').sort((a, b) => (b.numero ?? 0) - (a.numero ?? 0))[0]
    for (const v of pub ? [pub] : vs.filter(x => x.estado === 'borrador')) usadas.set(v.id, { receta: v.receta_id, publicada: !!pub })
  }
  const insumo = new Map(e.insumos.map(i => [i.id, i]))
  const uso = new Map<string, { fichas: Set<string>; casos: (Ejemplo & { publicada: boolean })[] }>()
  for (const l of e.lineas) {
    const v = usadas.get(l.version_id); const i = l.insumo_id ? insumo.get(l.insumo_id) : undefined
    if (!v || !i || !i.activo) continue
    const u = uso.get(i.id) ?? { fichas: new Set<string>(), casos: [] }
    u.fichas.add(v.receta)
    const c = aBase(l.cantidad, l.unidad, i.base)
    if (c.ok) u.casos.push({ cantidad: c.cantidad, ficha: receta.get(v.receta)!.nombre, publicada: v.publicada })
    uso.set(i.id, u)
  }
  return [...uso].map(([id, u]) => {
    const i = insumo.get(id)!
    const n: Record<AreaPregunta, number> = { cocina: 0, barra: 0 }
    for (const r of u.fichas) n[receta.get(r)!.area === 'barra' ? 'barra' : 'cocina'] += 1
    const areas = (['cocina', 'barra'] as const).filter(a => n[a] > 0).sort((a, b) => n[b] - n[a])
    const caso = [...u.casos].sort((a, b) => Number(b.publicada) - Number(a.publicada) || a.ficha.localeCompare(b.ficha, 'es') || a.cantidad - b.cantidad)[0]
    return { id, nombre: i.nombre, base: i.base, fichas: u.fichas.size, areas, frena: frena.get(id) ?? null,
      ejemplo: caso ? { cantidad: caso.cantidad, ficha: caso.ficha } : null }
  }).sort(porLoQueFrena)
}
/** Cuántos no tienen producto (ni «no se compra»). Lo usan la pantalla y su renglón de «Salud»: siempre el mismo número. */
export function cuentaDe(ings: readonly Pick<Ingrediente, 'id'>[], v: Pick<Vinculos, 'ingredientes'>): { sinProducto: number; total: number } {
  const ya = new Set(v.ingredientes.map(x => x.insumoId))
  return { sinProducto: ings.filter(i => !ya.has(i.id)).length, total: ings.length }
}
export const porLoQueFrena = (a: Ingrediente, b: Ingrediente) =>
  (b.frena ?? 0) - (a.frena ?? 0) || b.fichas - a.fichas || a.nombre.localeCompare(b.nombre, 'es')

// ── La conversión, en idioma de cocina (tres preguntas y no más) ─────────────────────────────────────────────────────
/** Qué hay que preguntar para pasar de una medida a la otra. null = es la misma (o el producto no tiene medida cargada). */
export function datoQueFalta(ins: BaseInsumo, prod: BaseInsumo | null): TipoDato | null {
  if (prod === null || prod === ins) return null
  const par = [ins, prod].sort().join('-')
  return par === 'g-ml' ? 'peso_litro' : par === 'g-ud' ? 'peso_unidad' : 'ml_unidad'
}
export const textoPregunta = (tipo: TipoDato, producto: string) =>
  tipo === 'peso_litro' ? `¿Cuánto pesa 1 litro de «${producto}»?`
    : tipo === 'peso_unidad' ? `¿Cuánto pesa 1 unidad de «${producto}»?` : `¿Cuántos mililitros tiene 1 unidad de «${producto}»?`
export const unidadDato = (tipo: TipoDato) => (tipo === 'ml_unidad' ? 'ml' : 'g')

/** El dato contestado → `conversion` de la base: unidades base del ingrediente por 1 unidad base del producto. */
export function conversionDe(ins: BaseInsumo, prod: BaseInsumo | null, dato: number): number | null {
  const tipo = datoQueFalta(ins, prod)
  if (!tipo || !Number.isFinite(dato) || dato <= 0) return null
  if (tipo === 'peso_litro') return ins === 'g' ? dato / 1000 : 1000 / dato
  return prod === 'ud' ? dato : 1 / dato
}
/** Al revés: el número que contestó la persona, desde la conversión guardada. */
export function datoDe(ins: BaseInsumo, prod: BaseInsumo | null, conversion: number): number | null {
  const tipo = datoQueFalta(ins, prod)
  if (!tipo || conversion <= 0) return null
  const x = tipo === 'peso_litro' ? (ins === 'g' ? conversion * 1000 : 1000 / conversion) : prod === 'ud' ? conversion : 1 / conversion
  return Number(x.toPrecision(10))
}
/** Un valor raro se pregunta, no se bloquea (§2.5). Los mismos topes que `_inv_conversion_avisos`. */
export function avisoRaro(tipo: TipoDato, dato: number): string | null {
  if (tipo === 'peso_litro' && (dato < 500 || dato > 1600)) return `¿Seguro? 1 litro casi siempre pesa entre 500 y 1 600 g, y pusiste ${numero(dato)} g.`
  if (tipo === 'peso_unidad' && dato < 1) return `¿Seguro? Pusiste que 1 unidad pesa ${numero(dato)} g, menos de 1 gramo.`
  return null
}

// ── Números ──────────────────────────────────────────────────────────────────────────────────────────────────────────
export const numero = (x: number, dec = 3) =>
  new Intl.NumberFormat('es-CR', { maximumFractionDigits: dec, useGrouping: false }).format(x)
/** Redondeo para leer: 19,4 → 19 · 6,67 → 6,7 · 0,0267 → 0,027. */
const legible = (x: number) => numero(x >= 10 ? Math.round(x) : Number(x.toPrecision(2)), 6)

export type Leido = { ok: true; valor: number } | { ok: false; vacio: boolean; error: string }
/** «1030», «1 030», «19,5» o «19.5». «1.030» no se adivina: puede ser mil treinta o uno coma cero tres. */
export function leerDato(s: string, tope = 100000): Leido {
  const t = s.trim().replace(/\s+/g, '')
  if (t === '') return { ok: false, vacio: true, error: '' }
  if (/^\d{1,3}(\.\d{3})+$/.test(t)) return { ok: false, vacio: false, error: `¿${t.replace(/\./g, '')} o ${t.replace('.', ',')}? Escribilo sin punto.` }
  if (!/^\d+([.,]\d+)?$/.test(t)) return { ok: false, vacio: false, error: 'Escribí solo el número.' }
  const v = Number(t.replace(',', '.'))
  if (v <= 0) return { ok: false, vacio: false, error: 'Tiene que ser mayor que cero.' }
  if (v > tope) return { ok: false, vacio: false, error: `Es demasiado: el tope es ${numero(tope)}.` }
  return { ok: true, valor: v }
}
/** «Se aprovecha»: más de 0 y hasta 100 %. */
export function leerAprovecha(s: string): Leido {
  const r = leerDato(s.replace(/%/g, ''), Number.MAX_VALUE)
  if (!r.ok) return r.vacio ? { ...r, error: 'Falta cuánto se aprovecha.' } : r
  return r.valor > 100 ? { ok: false, vacio: false, error: 'No puede pasar de 100 %.' } : r
}

/** Muy poco casi siempre es una coma: «0,76» quiso ser 76 %. Se pregunta, no se bloquea. `quiso`: lo que se propone. */
export const APROVECHA_MINIMO = 10
export function avisoAprovecha(v: number): { texto: string; quiso: string | null } | null {
  if (v >= APROVECHA_MINIMO) return null
  const quiso = v <= 1 ? numero(v * 100) : null
  return { quiso, texto: quiso ? `Pusiste ${numero(v)} %. ¿Quisiste decir ${quiso} %?` : `¿Seguro? Con ${numero(v)} % se tira casi todo lo que se compra.` }
}

// ── El eco: un caso de la propia ficha ───────────────────────────────────────────────────────────────────────────────
const conUnidad = (x: string, base: BaseInsumo) => (base === 'ud' ? `${x} ${x === '1' ? 'unidad' : 'unidades'}` : `${x} ${base}`)
/** «20 g de la ficha «Plato A» son 19 ml del producto». Con menos de 100 % suma lo que hay que comprar de más. */
export function eco(ing: Pick<Ingrediente, 'base' | 'ejemplo'>, prod: Pick<Producto, 'base'>, dato: number | null, aprovecha: number, supuesto = false): string | null {
  if (!prod.base || !(aprovecha > 0 && aprovecha <= 100)) return null
  const conv = prod.base === ing.base ? 1 : dato === null ? null : conversionDe(ing.base, prod.base, dato)
  if (conv === null || conv <= 0) return null
  const cant = ing.ejemplo?.cantidad ?? (ing.base === 'ud' ? 1 : 100)
  const de = ing.ejemplo ? `${conUnidad(numero(cant), ing.base)} de la ficha «${ing.ejemplo.ficha}»` : `por ejemplo, ${conUnidad(numero(cant), ing.base)}`
  const limpio = conUnidad(legible(cant / conv), prod.base)
  const bruto = conUnidad(legible(cant / conv / (aprovecha / 100)), prod.base)
  const son = cant === 1 && ing.base === 'ud' ? 'es' : 'son'
  if (aprovecha === 100) return `Así queda: ${de} ${son} ${limpio} del producto${supuesto ? ' ya limpio' : ''}.`
  return prod.base === ing.base
    ? `Así queda: para ${de} se gastan ${bruto} del producto.`
    : `Así queda: ${de} ${son} ${limpio} del producto ya limpio; se gastan ${bruto}.`
}

/** «botella de 750 ml», «se cuenta en gramos», «sin contenido cargado». */
export function comoSeCompra(p: Pick<Producto, 'unidad' | 'base' | 'contenido'>): string {
  if (!p.base || p.contenido === null) return `por ${p.unidad} · sin contenido cargado`
  if (p.contenido === 1) return p.base === 'g' ? 'en gramos' : p.base === 'ml' ? 'en mililitros' : 'por unidad'
  const u = p.unidad === 'ud' ? 'unidad' : p.unidad
  return `${u} de ${conUnidad(numero(p.contenido), p.base)}`
}
export const comprasTexto = (n: number | null) => (n === null ? 'compras sin comprobar' : n === 0 ? 'sin compras en 90 días' : n === 1 ? '1 compra en 90 días' : `${n} compras en 90 días`)

// ── Lo que se va a mandar de una fila ────────────────────────────────────────────────────────────────────────────────
export interface ProductoElegido {
  id: string
  /** Lo que escribió en «Se aprovecha» (en %). null = no lo tocó: no se manda y la base deja el que había. */
  aprovecha: string | null
  /** El % que ya tiene (o 100). */
  aprovechaAntes: number
  /** No está ligado hoy: si alguna vez tuvo uno revisado, la base repone ese, y desde acá no se puede leer cuál. */
  aprovechaSupuesto: boolean
  /** Lo que escribió en la pregunta de conversión. null = no lo tocó. */
  dato: string | null
  /** La conversión que ya tenía guardada (se manda igual, sin redondear). */
  conversionAntes: number | null
  /** El dato que se ve (guardado o contestado por el jefe) es del jefe. */
  datoDelJefe: boolean
  /** Las medidas con las que se eligió (`firmaMedida`): el número vale solo para esas. Si cambian, se borra y se pregunta de nuevo. */
  medida: string
}
export interface Edicion {
  destino: 'producto' | 'no_se_compra'
  productos: ProductoElegido[]
  sugerencia: 'mismo_nombre' | 'se_parece' | 'varios' | 'jefe' | 'manual'
  preguntaId: string | null
  desde: string | null
}
/** Con un producto que se cuenta por unidad, «1 unidad» es la del contenido de ese momento: también cuenta. */
export const firmaMedida = (ing: Pick<Ingrediente, 'base'>, p: Pick<Producto, 'base' | 'contenido'> | undefined) =>
  (p ? `${ing.base}|${p.base ?? ''}|${p.base === 'ud' ? p.contenido ?? '' : ''}` : '')
export const elegido = (ing: Pick<Ingrediente, 'base'>, p: Producto, x: Partial<ProductoElegido> = {}): ProductoElegido =>
  ({ id: p.id, aprovecha: null, aprovechaAntes: 100, aprovechaSupuesto: true, dato: null, conversionAntes: null, datoDelJefe: false, medida: firmaMedida(ing, p), ...x })

/** El dato vigente de un producto elegido: lo escrito, o lo que ya estaba guardado. */
export function datoActual(ing: Pick<Ingrediente, 'base'>, p: Producto, e: ProductoElegido): Leido {
  if (e.dato !== null) return leerDato(e.dato)
  const v = e.conversionAntes === null ? null : datoDe(ing.base, p.base, e.conversionAntes)
  return v === null ? { ok: false, vacio: true, error: '' } : { ok: true, valor: v }
}
export const aprovechaActual = (e: ProductoElegido): Leido => (e.aprovecha === null ? { ok: true, valor: e.aprovechaAntes } : leerAprovecha(e.aprovecha))

export interface Revisada { ok: boolean; error: string | null; faltaDato: boolean; raro: boolean }
/** ¿Se puede mandar esta fila? Que falte la conversión no frena (queda «falta un dato»); un número que no sirve, sí. */
export function revisar(ing: Ingrediente, e: Edicion | null, productos: ReadonlyMap<string, Producto>): Revisada {
  const mal = (error: string): Revisada => ({ ok: false, error, faltaDato: false, raro: false })
  if (!e) return mal('Elegí el producto.')
  if (e.destino === 'no_se_compra') return { ok: true, error: null, faltaDato: false, raro: false }
  if (e.productos.length === 0) return mal('Elegí el producto.')
  if (e.productos.length > 10) return mal('Son 10 productos como máximo.')
  let faltaDato = false; let raro = false
  for (const x of e.productos) {
    const p = productos.get(x.id)
    if (!p) return mal('Uno de los productos ya no está activo: elegí otro.')
    const a = aprovechaActual(x)
    if (!a.ok) return mal(a.error)
    if (x.medida !== firmaMedida(ing, p)) return mal('Cambió la medida del producto: hay que mirarlo de nuevo.')
    if (x.aprovecha !== null && avisoAprovecha(a.valor)) raro = true
    const tipo = datoQueFalta(ing.base, p.base)
    if (!p.base || p.contenido === null) faltaDato = true
    if (!tipo) continue
    const d = datoActual(ing, p, x)
    if (d.ok) {
      const c = conversionDe(ing.base, p.base, d.valor)
      if (c === null || c > 100000) return mal('Ese número no sirve: revisalo.')
      if (x.dato !== null && avisoRaro(tipo, d.valor)) raro = true
    }
    else if (d.vacio) faltaDato = true
    else return mal(d.error)
  }
  return { ok: true, error: null, faltaDato, raro }
}

export interface FilaEnvio {
  insumo_id: string; insumo_base: BaseInsumo; destino: 'producto' | 'no_se_compra'; sugerencia: string; pregunta_id?: string; desde?: string
  conversion_origen?: 'gerencia' | 'jefe'
  productos?: { producto_id: string; producto_base?: BaseInsumo; rendimiento?: number; conversion?: number }[]
}
/** La fila como la pide `inv_insumo_producto_lote`. Llamar solo si `revisar` dio ok. Sin dato, no va `conversion`: nunca 1. */
export function filaEnvio(ing: Ingrediente, e: Edicion, productos: ReadonlyMap<string, Producto>, puedeAprovecha: boolean): FilaEnvio {
  const comun = { insumo_id: ing.id, insumo_base: ing.base, destino: e.destino, sugerencia: e.sugerencia,
    ...(e.preguntaId ? { pregunta_id: e.preguntaId } : {}), ...(e.desde ? { desde: e.desde } : {}) }
  if (e.destino === 'no_se_compra') return comun
  const origenes: boolean[] = []
  const ps = e.productos.map(x => {
    const p = productos.get(x.id)!
    let conversion: number | null = null
    if (datoQueFalta(ing.base, p.base)) {
      if (x.dato === null) conversion = x.conversionAntes
      else { const d = leerDato(x.dato); conversion = d.ok ? conversionDe(ing.base, p.base, d.valor) : null }
      if (conversion !== null) origenes.push(x.datoDelJefe)
    }
    const a = x.aprovecha === null ? null : leerAprovecha(x.aprovecha)
    return {
      producto_id: x.id, ...(p.base ? { producto_base: p.base } : {}),
      ...(puedeAprovecha && a?.ok ? { rendimiento: Number((a.valor / 100).toFixed(6)) } : {}),
      ...(conversion !== null ? { conversion } : {}),
    }
  })
  return { ...comun, productos: ps, ...(origenes.length ? { conversion_origen: origenes.every(Boolean) ? 'jefe' as const : 'gerencia' as const } : {}) }
}

// ── Las filas de la pantalla y sus secciones ─────────────────────────────────────────────────────────────────────────
export type Seccion = 'cambiar' | 'jefe' | 'mismo' | 'falta' | 'parece' | 'varios' | 'dato' | 'sin'
export const SECCIONES: { id: Seccion; titulo: string; nota: string }[] = [
  { id: 'cambiar', titulo: 'Los que estás cambiando', nota: 'Siguen como están hasta que los confirmes de nuevo.' },
  { id: 'jefe', titulo: 'Lo contestó el jefe', nota: 'Es una sugerencia: tocá «Sí» si está bien.' },
  { id: 'mismo', titulo: 'Mismo nombre y misma medida', nota: 'Tocá «Sí» si es ese producto.' },
  { id: 'falta', titulo: 'Ya confirmados, falta un dato para costear', nota: 'Se sabe qué producto es, pero no cómo pasar de una medida a la otra.' },
  { id: 'parece', titulo: 'Se parece', nota: 'Tocá «Sí» si es ese producto.' },
  { id: 'varios', titulo: 'Hay varios productos', nota: '¿Con cuáles lo hacen? Marcá uno o más y tocá «Confirmar».' },
  { id: 'dato', titulo: 'Falta un dato para convertir', nota: 'La ficha y la compra usan medidas distintas. Sin el dato se confirma igual y queda «falta un dato».' },
  { id: 'sin', titulo: 'Sin sugerencia', nota: 'Si todavía no se compró, dejalo así: el producto aparece cuando se carga su primera factura.' },
]
export interface FilaIngrediente {
  ing: Ingrediente; seccion: Seccion
  /** Lo que propone la app. null = no propone ninguno. */
  propuesta: Edicion | null
  /** Los productos entre los que se elige (los parecidos), del más al menos parecido. */
  candidatos: string[]
  pendientes: Pregunta[]
  /** El «Se aprovecha» revisado que tuvo cada producto con este ingrediente (lo visto en esta sesión). */
  revisados: ReadonlyMap<string, number>
  /** «Lo dijo Ana P., desde la tablet «…»» o «Cocina contestó «No sé»». */
  dijo: string | null
}
/** Cada nombre se normaliza una sola vez, aunque la lista se relea: comparar todos los ingredientes con todos los productos lo pide cientos de miles de veces. */
const NOMBRES = new Map<string, { norm: string | null; palabras: ReadonlySet<string> }>()
function deNombre(s: string) {
  let x = NOMBRES.get(s)
  if (!x) {
    if (NOMBRES.size > 20_000) NOMBRES.clear()   // una sesión larga no junta nombres para siempre
    x = { norm: normalizar(s), palabras: palabras(s) }; NOMBRES.set(s, x)
  }
  return x
}
export const UMBRAL_PARECIDO = 0.5
const TOPE_CANDIDATOS = 6

/** El juego de productos que vale hoy (§3.3 punto 2): el de la fecha más nueva que no pasó; si no, el primero. */
export function juegoDeHoy(vs: readonly Vinculo[], hoy: string): Vinculo[] {
  const slots = [...new Set(vs.map(v => v.desde ?? ''))].sort()
  const slot = [...slots].reverse().find(s => s <= hoy) ?? slots[0]
  return vs.filter(v => (v.desde ?? '') === slot)
}
export function edicionDeJuego(ing: Pick<Ingrediente, 'base'>, juego: readonly Vinculo[], productos: ReadonlyMap<string, Producto>): Edicion {
  const no = juego.some(v => v.destino === 'no_se_compra')
  return {
    destino: no ? 'no_se_compra' : 'producto', sugerencia: 'manual', preguntaId: null, desde: juego[0]?.desde ?? null,
    productos: no ? [] : juego.flatMap(v => (v.productoId ? [{
      id: v.productoId, aprovecha: null, dato: null, medida: firmaMedida(ing, productos.get(v.productoId)),
      aprovechaAntes: Number((v.rendimiento * 100).toFixed(4)), aprovechaSupuesto: false, conversionAntes: v.cambioMedida ? null : v.conversion,
      datoDelJefe: !v.cambioMedida && v.origen === 'jefe',
    }] : [])),
  }
}
/** Qué hay ligado de cada ingrediente: si al releer es otra cosa, alguien lo cambió en el medio. */
export function huellas(vs: readonly Vinculo[]): Map<string, string> {
  const m = new Map<string, string[]>()
  for (const v of vs) m.set(v.insumoId, [...(m.get(v.insumoId) ?? []), v.id])
  return new Map([...m].map(([k, ids]) => [k, ids.sort().join('|')]))
}

export const quienDijo = (q: Pick<Pregunta, 'respondio' | 'aparato' | 'area'>) =>
  `${q.respondio ?? `el jefe de ${NOMBRE_AREA[q.area]}`}${q.aparato ? `, desde la tablet «${q.aparato}»` : ''}`

export function armarFilas(ings: readonly Ingrediente[], productos: ReadonlyMap<string, Producto>, v: Vinculos, preguntas: readonly Pregunta[], revisados: ReadonlyMap<string, number> = new Map()): FilaIngrediente[] {
  const ligados = new Map<string, Vinculo[]>()
  for (const w of v.ingredientes) ligados.set(w.insumoId, [...(ligados.get(w.insumoId) ?? []), w])
  const porInsumo = new Map<string, Pregunta[]>()
  for (const q of [...preguntas].sort((a, b) => b.preguntadoEn.localeCompare(a.preguntadoEn))) porInsumo.set(q.insumoId, [...(porInsumo.get(q.insumoId) ?? []), q])
  return ings.flatMap(ing => {
    const juego = ligados.has(ing.id) ? juegoDeHoy(ligados.get(ing.id)!, v.hoy) : []
    if (juego.length > 0 && !juego.some(w => w.faltaDato)) return []
    const f = filaDe(ing, productos, juego, porInsumo.get(ing.id) ?? [], revisadosDe(revisados, ing.id))
    return [f]
  })
}

const revisadosDe = (m: ReadonlyMap<string, number>, id: string) => new Map([...m].flatMap(([k, v]) => (k.startsWith(`${id}|`) ? [[k.slice(id.length + 1), v] as const] : [])))
/** Un producto que se elige: con el aprovechamiento revisado que ya tuvo, si se sabe. */
export const elegidoCon = (ing: Pick<Ingrediente, 'base'>, p: Producto, revisados: ReadonlyMap<string, number>): ProductoElegido => {
  const r = revisados.get(p.id)
  return elegido(ing, p, r === undefined ? {} : { aprovechaAntes: r, aprovechaSupuesto: false })
}

function filaDe(ing: Ingrediente, productos: ReadonlyMap<string, Producto>, juego: readonly Vinculo[], qs: readonly Pregunta[], revisados: ReadonlyMap<string, number>): FilaIngrediente {
  const pendientes = qs.filter(q => q.estado === 'pendiente')
  // la última respuesta de cada pregunta (la misma pregunta = mismo tipo y mismo producto)
  const ultima = new Map<string, Pregunta>()
  for (const q of qs) if (q.estado === 'respondida' && !ultima.has(`${q.tipo}|${q.productoId}`)) ultima.set(`${q.tipo}|${q.productoId}`, q)
  const conQue = ultima.get('con_que_producto|null')
  const deBaja = juego.length > 0 ? [] : (conQue?.respuesta?.productos ?? []).filter(p => !productos.has(p.id)).map(p => `«${p.nombre}»`)
  const tambien = deBaja.length > 0 ? ` También dijo ${deBaja.join(' y ')}, que está${deBaja.length > 1 ? 'n' : ''} de baja` : ''
  /** Le pone a cada producto el número que contestó el jefe, si es el dato que le falta. Devuelve la pregunta usada. */
  const conDatosDelJefe = (e: Edicion): { e: Edicion; q: Pregunta | null } => {
    let usada: Pregunta | null = null
    const ps = e.productos.map(x => {
      const p = productos.get(x.id); const tipo = p ? datoQueFalta(ing.base, p.base) : null
      const q = tipo ? ultima.get(`${tipo}|${x.id}`) : undefined
      if (!q || q.respuesta?.numero === undefined || x.conversionAntes !== null) return x
      // cambió la medida después de ligarlo: el número de antes valía para la medida vieja; sirve solo uno contestado después
      const w = juego.find(v => v.productoId === x.id)
      if (w?.cambioMedida && Date.parse(q.respondidoEn ?? '') <= Date.parse(w.en)) return x
      usada = q
      return { ...x, dato: numero(q.respuesta.numero, 6), datoDelJefe: true }
    })
    return { e: { ...e, productos: ps }, q: usada }
  }
  const noSabe = [...ultima.values()].find(q => q.respuesta?.noSe)
  const fila = (seccion: Seccion, propuesta: Edicion | null, candidatos: string[], q: Pregunta | null = null): FilaIngrediente => {
    return {
      ing, seccion, propuesta, candidatos, pendientes, revisados,
      dijo: q ? `Lo dijo ${quienDijo(q)}${q === conQue && tambien ? `${/\.$/.test(quienDijo(q)) ? '' : '.'}${tambien}` : ''}` : deBaja.length > 0 ? `${quienDijo(conQue!)} dijo ${deBaja.join(' y ')}, que está${deBaja.length > 1 ? 'n' : ''} de baja` : noSabe ? `${NOMBRE_AREA[noSabe.area]} contestó «No sé»` : null,
    }
  }

  if (juego.length > 0) {
    const { e, q } = conDatosDelJefe(edicionDeJuego(ing, juego, productos))
    return fila(q ? 'jefe' : 'falta', q ? { ...e, sugerencia: 'jefe', preguntaId: (q as Pregunta).id } : e, e.productos.map(p => p.id), q)
  }

  const todos = [...productos.values()]
  const suyo = deNombre(ing.nombre)
  const parecidos = todos.map(p => ({ p, s: diceDe(suyo.palabras, deNombre(p.nombre).palabras) })).filter(x => x.s >= UMBRAL_PARECIDO || deNombre(x.p.nombre).norm === suyo.norm)
    .sort((a, b) => b.s - a.s || (b.p.compras ?? 0) - (a.p.compras ?? 0) || a.p.nombre.localeCompare(b.p.nombre, 'es')).map(x => x.p)
  const candidatos = parecidos.slice(0, TOPE_CANDIDATOS).map(p => p.id)
  const propone = (ps: string[], sugerencia: Edicion['sugerencia'], preguntaId: string | null = null): Edicion =>
    ({ destino: 'producto', productos: ps.map(id => elegidoCon(ing, productos.get(id)!, revisados)), sugerencia, preguntaId, desde: null })

  // 1) lo que contestó el jefe a «¿con qué lo hacen?» (los que siguen activos)
  const delJefe = (conQue?.respuesta?.productos ?? []).filter(p => productos.has(p.id)).map(p => p.id)
  if (conQue && delJefe.length > 0) {
    return fila('jefe', conDatosDelJefe(propone(delJefe, 'jefe', conQue.id)).e, [...new Set([...delJefe, ...candidatos])], conQue)
  }
  // 2) por nombre
  const iguales = parecidos.filter(p => deNombre(p.nombre).norm === suyo.norm)
  const unico = iguales.length === 1 ? iguales[0] : iguales.length === 0 && parecidos.length === 1 ? parecidos[0] : null
  if (!unico) return parecidos.length === 0 ? fila('sin', null, []) : fila('varios', propone([], 'varios'), candidatos)
  const igual = iguales.length === 1
  const { e, q } = conDatosDelJefe(propone([unico.id], igual ? 'mismo_nombre' : 'se_parece'))
  // con uno del mismo nombre, los otros parecidos («Otro…» los busca) solo hacen ruido
  if (q) return fila('jefe', { ...e, sugerencia: 'jefe', preguntaId: (q as Pregunta).id }, [unico.id], q)
  if (unico.base !== ing.base || unico.contenido === null) return fila('dato', e, [unico.id])
  return fila(igual ? 'mismo' : 'parece', e, [unico.id])
}

// ── Lo que la persona decide, y qué sigue valiendo al releer ─────────────────────────────────────────────────────────
/** `edicion`: lo que se estaba viendo al tocar «Sí» o editar. Queda fija: releer la lista no la cambia por otra sugerencia.
 *  `cambio`: nadie la tocó y al releer propone otra cosa. */
export interface Eleccion { edicion: Edicion | null; cambio?: boolean }
export type Elecciones = ReadonlyMap<string, Eleccion>
export const edicionDe = (f: FilaIngrediente, e: Eleccion | undefined): Edicion | null => e?.edicion ?? f.propuesta
export const mismaEdicion = (a: Edicion | null, b: Edicion | null) => JSON.stringify(a) === JSON.stringify(b)
/** Una propuesta para aceptar. Lo ya confirmado (falta un dato, o se está cambiando) no propone nada: es lo que ya vale. */
const propone = (f: FilaIngrediente) => f.seccion !== 'falta' && f.seccion !== 'cambiar' && (f.propuesta?.productos.length ?? 0) > 0
/** Qué botón lleva la línea: «si» = aceptar la propuesta tal cual; «confirmar» = lo que eligió la persona; null = nada que guardar. */
export function llevaSi(f: FilaIngrediente, e: Edicion | null): 'si' | 'confirmar' | null {
  if (!e || (e.destino === 'producto' && e.productos.length === 0)) return null
  return !mismaEdicion(e, f.propuesta) ? 'confirmar' : propone(f) ? 'si' : null
}

/** De dónde salió lo elegido: sigue siendo del jefe, o de la app, solo si quedó como lo propuso. */
export function conOrigen(e: Edicion, f: Pick<FilaIngrediente, 'propuesta' | 'candidatos'>): Edicion {
  const p = f.propuesta
  const ids = (x: Edicion) => x.productos.map(y => y.id).sort().join('|')
  const mismos = !!p && p.destino === e.destino && ids(p) === ids(e)
    && p.productos.every(x => !x.datoDelJefe || e.productos.find(y => y.id === x.id)!.datoDelJefe)
  if (mismos) return { ...e, sugerencia: p.sugerencia, preguntaId: p.preguntaId }
  const varios = p?.sugerencia === 'varios' && e.destino === 'producto' && e.productos.every(x => f.candidatos.includes(x.id))
  return { ...e, sugerencia: varios ? 'varios' : 'manual', preguntaId: null }
}

/** Por qué lo que se veía de un producto ya no es eso. null = sigue igual. La base mira la medida y si está activo; el nombre, solo esto. */
export function cambioDe(antes: Producto, ahora: Producto | undefined): string | null {
  if (!ahora) return `«${antes.nombre}» ya no está activo`
  if (ahora.nombre !== antes.nombre) return `«${antes.nombre}» ahora se llama «${ahora.nombre}»`
  return ahora.unidad !== antes.unidad || ahora.base !== antes.base || ahora.contenido !== antes.contenido ? `cambió cómo se compra «${antes.nombre}»` : null
}

/** Lo que el jefe ya contestó de un ingrediente: si al releer es otra cosa, hay una respuesta que no se vio. */
export const respondidas = (qs: readonly Pregunta[], insumo: string) => qs.filter(q => q.insumoId === insumo && q.estado === 'respondida').map(q => q.id).sort().join('|')

export interface Lectura { ingredientes: readonly Ingrediente[]; productos: readonly Producto[]; vinculos: Vinculos; preguntas: readonly Pregunta[]; revisados?: ReadonlyMap<string, number> }
/** Todas las filas: los que esperan algo y, arriba, los ya ligados que se están cambiando. */
export function listaDe(d: Lectura, cambiando: ReadonlySet<string>): FilaIngrediente[] {
  const productos = new Map(d.productos.map(p => [p.id, p]))
  const base = armarFilas(d.ingredientes, productos, d.vinculos, d.preguntas, d.revisados)
  const ya = new Set(base.map(f => f.ing.id))
  const extra = [...cambiando].filter(id => !ya.has(id)).flatMap((id): FilaIngrediente[] => {
    const vs = d.vinculos.ingredientes.filter(v => v.insumoId === id)
    if (vs.length === 0) return []
    const ing: Ingrediente = d.ingredientes.find(i => i.id === id)
      ?? { id, nombre: vs[0].insumo, base: vs[0].insumoBase, fichas: 0, areas: [], ejemplo: null, frena: null }
    const propuesta = edicionDeJuego(ing, juegoDeHoy(vs, d.vinculos.hoy), productos)
    return [{ ing, seccion: 'cambiar', propuesta, candidatos: propuesta.productos.map(p => p.id), dijo: null, revisados: revisadosDe(d.revisados ?? new Map(), id),
      pendientes: d.preguntas.filter(q => q.insumoId === id && q.estado === 'pendiente') }]
  })
  return [...extra, ...base]
}

export interface Reconciliado { elecciones: Elecciones; cambiando: ReadonlySet<string>; deOtro: string[]; medida: string[]; cambiaron: string[] }
/**
 * Al releer: qué decisiones siguen valiendo.
 *  · Lo que otra persona ligó, cambió o deshizo pierde la decisión (si no, se pisaría lo suyo sin avisar).
 *  · Si cambió la medida de un producto elegido, su número se borra y se vuelve a preguntar.
 *  · Una propuesta que nadie tocó y ya no es la misma lleva un aviso en su línea.
 * `antes.visto` null = primera lectura. `fijas`: las del envío en duda, no se tocan. `nuestros`: lo que cambió un envío propio.
 */
export function reconciliar(antes: { filas: readonly FilaIngrediente[]; visto: ReadonlyMap<string, string> | null }, ahora: Lectura,
  e: Elecciones, cambiando: ReadonlySet<string>, { fijas = new Set(), nuestros = new Set() }: { fijas?: ReadonlySet<string>; nuestros?: ReadonlySet<string> } = {}): Reconciliado {
  const visto = huellas(ahora.vinculos.ingredientes)
  const tocado = (id: string) => antes.visto !== null && !fijas.has(id) && !nuestros.has(id) && (antes.visto.get(id) ?? '') !== (visto.get(id) ?? '')
  const deOtro = new Set<string>(), medida: string[] = [], cambiaron: string[] = []
  const quedan = new Map<string, Eleccion>()
  for (const [id, x] of e) {
    if (!tocado(id)) quedan.set(id, x)
    else if (x.edicion) deOtro.add(id)
  }
  const siguen = new Set([...cambiando].filter(id => { if (tocado(id)) deOtro.add(id); return !tocado(id) }))
  const productos = new Map(ahora.productos.map(p => [p.id, p]))
  const filas = listaDe(ahora, siguen)
  const vieja = new Map(antes.filas.map(f => [f.ing.id, f]))
  for (const f of filas) {
    const id = f.ing.id; const x = quedan.get(id)
    if (fijas.has(id)) continue
    if (x?.edicion) {
      let otra = false
      const ps = x.edicion.productos.map(y => {
        const p = productos.get(y.id); const m = firmaMedida(f.ing, p)
        if (!p || m === y.medida) return y
        otra = true
        return { ...y, dato: null, conversionAntes: null, datoDelJefe: false, medida: m }
      })
      if (otra) { quedan.set(id, { edicion: { ...x.edicion, productos: ps } }); medida.push(id) }
    } else if (!x && !nuestros.has(id)) {
      const v = vieja.get(id)
      if (v && propone(v) && propone(f) && !mismaEdicion(v.propuesta, f.propuesta)) { quedan.set(id, { edicion: null, cambio: true }); cambiaron.push(id) }
    }
  }
  return { elecciones: quedan, cambiando: siguen, deOtro: [...deOtro], medida, cambiaron }
}
/** Lo que se ligó encima de algo que no se había visto: alguien entró en ese mismo instante. */
export const pisados = (filas: readonly FilaResultado[], visto: ReadonlyMap<string, string>): string[] =>
  filas.filter(f => f.resultado === 'ligado' && f.anteriores.some(a => !(visto.get(f.insumoId) ?? '').split('|').includes(a))).map(f => f.insumoId)

/** Quién cambió lo ligado, solo si se sabe: un vínculo nuevo dice de quién es su lote. Lo demás (un «Deshacer», por ejemplo), «alguien». */
export function quienCambio(id: string, antes: string, v: Vinculos): 'vos' | 'otra' | 'alguien' {
  const nuevos = v.ingredientes.filter(w => w.insumoId === id && !antes.split('|').includes(w.id))
  const lotes = nuevos.map(w => v.lotes.find(l => l.id === w.lote))
  if (lotes.length === 0 || lotes.some(l => !l)) return 'alguien'
  return lotes.every(l => l!.yo) ? 'vos' : 'otra'
}

/** Lo que este lote ligó y ya no vale: alguien lo cambió antes de que se supiera la respuesta. */
export const cambiadosDespues = (r: Pick<ResultadoLote, 'lote' | 'filas'>, antes: ReadonlyMap<string, string>, v: Vinculos) =>
  r.filas.filter(f => f.resultado === 'ligado' && !v.ingredientes.some(w => w.insumoId === f.insumoId && w.lote === r.lote))
    .map(f => ({ insumoId: f.insumoId, quien: quienCambio(f.insumoId, antes.get(f.insumoId) ?? '', v), ahora: juegoDeHoy(v.ingredientes.filter(w => w.insumoId === f.insumoId), v.hoy) }))

type Revisados = ReadonlyMap<string, { pct: number; lote: string | null }>
/** Recuerda el «Se aprovecha» revisado de lo ligado. */
export const recordar = (m: Revisados, v: Vinculos): Revisados =>
  new Map([...m, ...v.ingredientes.flatMap(w => (w.productoId && w.revisado ? [[`${w.insumoId}|${w.productoId}`, { pct: Number((w.rendimiento * 100).toFixed(4)), lote: w.lote }] as const] : []))])
/** Los que la base repondría: la 298 no cuenta los de un lote deshecho (ya no está en la lista de lotes). */
export const vigentesDe = (m: Revisados, v: Vinculos): ReadonlyMap<string, number> =>
  new Map([...m].flatMap(([k, x]) => (v.lotes.some(l => l.id === x.lote) ? [[k, x.pct] as const] : [])))
/** Lo que quedó con otro «Se aprovecha» que el que se veía: se dice, con el número que guardó la base. */
export const aprovechaDistinto = (mandado: ReadonlyMap<string, Edicion>, lote: string, v: Vinculos): { insumoId: string; producto: string; pct: number }[] =>
  v.ingredientes.flatMap(w => {
    const x = w.lote === lote ? mandado.get(w.insumoId)?.productos.find(p => p.id === w.productoId) : undefined
    const pct = Number((w.rendimiento * 100).toFixed(4))
    return !x || x.aprovecha !== null || x.aprovechaAntes === pct ? [] : [{ insumoId: w.insumoId, producto: w.producto ?? '', pct }]
  })

/** Buscador: todas las palabras, sin acentos ni mayúsculas. */
export function buscarNombre<T extends { nombre: string }>(xs: readonly T[], texto: string, tope = Infinity): T[] {
  const pal = (normalizar(texto) ?? '').split(' ').filter(Boolean)
  if (pal.length === 0) return []
  return xs.filter(x => { const n = deNombre(x.nombre).norm ?? ''; return pal.every(w => n.includes(w)) }).slice(0, tope)
}

// ── Frases ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const MOTIVO: Record<string, string> = {
  falta_ingrediente: 'no se entendió qué ingrediente era', ingrediente_no_existe: 'el ingrediente ya no está en el glosario',
  destino_desconocido: 'no se entendió qué hacer con esta fila', cambio_la_medida: 'cambió la medida mientras lo mirabas: mirá cómo quedó',
  pregunta_no_es_de_este_ingrediente: 'la respuesta del jefe es de otro ingrediente', faltan_productos: 'falta elegir el producto',
  producto_no_es_de_este_local: 'el producto no es de este local', producto_inactivo: 'el producto se dio de baja', producto_repetido: 'el producto está dos veces',
  aprovechamiento_fuera_de_rango: '«se aprovecha» va de más de 0 a 100 %', aprovechamiento_lo_fijan_dueno_y_contador: '«se aprovecha» lo cambian el dueño y el contador',
  conversion_fuera_de_rango: 'el número de la conversión no sirve',
}
export const motivoTexto = (m: string | null) => MOTIVO[m ?? ''] ?? 'la base no lo aceptó: probá de nuevo'
const n1 = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`

/** `cual`: el nombre, cuando el envío era de uno solo. */
export function fraseLote(r: Pick<ResultadoLote, 'ligados' | 'yaEstaban' | 'rechazados' | 'faltaUnDato'>, cual?: string): string {
  if (cual) return (r.ligados > 0 ? `${cual} quedó confirmado.` : r.yaEstaban > 0 ? `${cual} ya estaba igual.` : `No se confirmó ${cual}.`) + (r.faltaUnDato > 0 ? ' Le falta un dato para tener costo.' : '')
  const p = [r.ligados === 0 ? 'No se confirmó ninguno.' : `${n1(r.ligados, 'ingrediente confirmado', 'ingredientes confirmados')}.`]
  if (r.yaEstaban > 0) p.push(`${n1(r.yaEstaban, 'ya estaba igual', 'ya estaban igual')}.`)
  if (r.faltaUnDato > 0) p.push(`A ${r.faltaUnDato} le${r.faltaUnDato === 1 ? '' : 's'} falta un dato para tener costo.`)
  if (r.rechazados > 0) p.push(`${n1(r.rechazados, 'no se pudo confirmar', 'no se pudieron confirmar')}:`)
  return p.join(' ')
}
const QUEDO: Record<string, string> = {
  cambio_despues: 'alguien lo cambió después', anterior_inactivo: 'el producto que tenía antes está dado de baja',
}
/** «48 deshechos; 3 quedaron como están: «Ingrediente uno» (alguien lo cambió después)…». `nombres`: del lote recién hecho. */
export function fraseDeshacer(r: ResultadoDeshacer, nombres: readonly string[] = []): string {
  const hechos = r.deshechos === 0 ? 'No se deshizo ninguno' : n1(r.deshechos, 'deshecho', 'deshechos')
  const ya = r.yaDeshecho ? 'Ese lote ya estaba deshecho. ' : ''
  if (r.quedaron.length === 0) return `${ya}${hechos}.`
  const por = new Map<string, string[]>()
  for (const q of r.quedaron) por.set(q.motivo, [...(por.get(q.motivo) ?? []), nombres[q.i - 1] ?? ''])
  const detalle = [...por].map(([m, ns]) => {
    const con = ns.filter(Boolean).map(x => `«${x}»`)
    const motivo = QUEDO[m] ?? 'no se pudo deshacer'
    return con.length ? `${con.join(', ')}: ${motivo}` : por.size === 1 ? motivo : `${ns.length}: ${motivo}`
  }).join(' · ')
  return `${ya}${hechos}; ${n1(r.quedaron.length, 'quedó como estaba', 'quedaron como estaban')} (${detalle}).`
}
