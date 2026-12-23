/**
 * Recetario → «Ligar ingredientes» (PR 8 de SPEC-recetario-consumo-por-producto §2.5, §3.3): lógica pura. Con qué producto
 * comprado se hace cada ingrediente de las fichas, cuánto se aprovecha y, si las medidas no son la misma, el dato que falta.
 *
 *  · Nunca se asume «1» en una conversión (RC-6): sin el dato, la fila se liga igual y queda «falta un dato».
 *  · Nada se liga solo (RC-3): viene marcado únicamente lo de MISMO nombre y MISMA medida, y lo que contestó el jefe; todo
 *    espera el toque de «Ligar los N marcados».
 *  · «Se aprovecha» se manda solo si alguien lo tocó: lo que no se tocó sigue «sin revisar» en la base.
 * La base (mig 298) vuelve a validar cada fila; acá se arma lo que se manda y se explica en palabras. Sin plata (RC-1).
 */
import { normalizar, similitud } from '../../../shared/fe/sugerencias'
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
  faltaDato: boolean; cambioMedida: boolean; desde: string | null; en: string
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
        faltaDato: w.falta_un_dato === true, cambioMedida: w.cambio_de_medida === true, desde: txt(w.desde), en: String(w.en ?? ''),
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

export interface FilaResultado { i: number; resultado: 'ligado' | 'ya_estaba' | 'rechazado'; motivo: string | null; habia: boolean; faltaDato: boolean }
export interface ResultadoLote { lote: string; ligados: number; yaEstaban: number; rechazados: number; faltaUnDato: number; repetido: boolean; filas: FilaResultado[] }
export function parsearLote(d: unknown): ResultadoLote | null {
  const x = ob(d)
  if (!txt(x.lote) || !Array.isArray(x.filas)) return null
  return {
    lote: String(x.lote), ligados: nro(x.ligados) ?? 0, yaEstaban: nro(x.ya_estaban) ?? 0, rechazados: nro(x.rechazados) ?? 0,
    faltaUnDato: nro(x.falta_un_dato) ?? 0, repetido: x.repetido === true,
    filas: x.filas.map(ob).map(f => ({
      i: nro(f.i) ?? 0, resultado: f.resultado === 'ligado' ? 'ligado' : f.resultado === 'ya_estaba' ? 'ya_estaba' : 'rechazado',
      motivo: txt(f.motivo), habia: arr(f.anteriores).length > 0,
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

// ── El eco: un caso de la propia ficha ───────────────────────────────────────────────────────────────────────────────
const conUnidad = (x: string, base: BaseInsumo) => (base === 'ud' ? `${x} ${x === '1' ? 'unidad' : 'unidades'}` : `${x} ${base}`)
/** «20 g de la ficha «Plato A» son 19 ml del producto». Con menos de 100 % suma lo que hay que comprar de más. */
export function eco(ing: Pick<Ingrediente, 'base' | 'ejemplo'>, prod: Pick<Producto, 'base'>, dato: number | null, aprovecha: number): string | null {
  if (!prod.base || !(aprovecha > 0 && aprovecha <= 100)) return null
  const conv = prod.base === ing.base ? 1 : dato === null ? null : conversionDe(ing.base, prod.base, dato)
  if (conv === null || conv <= 0) return null
  const cant = ing.ejemplo?.cantidad ?? (ing.base === 'ud' ? 1 : 100)
  const de = ing.ejemplo ? `${conUnidad(numero(cant), ing.base)} de la ficha «${ing.ejemplo.ficha}»` : `por ejemplo, ${conUnidad(numero(cant), ing.base)}`
  const limpio = conUnidad(legible(cant / conv), prod.base)
  const bruto = conUnidad(legible(cant / conv / (aprovecha / 100)), prod.base)
  const son = cant === 1 && ing.base === 'ud' ? 'es' : 'son'
  if (aprovecha === 100) return `Así queda: ${de} ${son} ${limpio} del producto.`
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
export const comprasTexto = (n: number | null) => (n === null ? '' : n === 0 ? 'sin compras en 90 días' : n === 1 ? '1 compra en 90 días' : `${n} compras en 90 días`)

// ── Lo que se va a mandar de una fila ────────────────────────────────────────────────────────────────────────────────
export interface ProductoElegido {
  id: string
  /** Lo que escribió en «Se aprovecha» (en %). null = no lo tocó: no se manda y la base deja el que había. */
  aprovecha: string | null
  /** El % que ya tiene (o 100). */
  aprovechaAntes: number
  /** Lo que escribió en la pregunta de conversión. null = no lo tocó. */
  dato: string | null
  /** La conversión que ya tenía guardada (se manda igual, sin redondear). */
  conversionAntes: number | null
  /** El dato que se ve (guardado o contestado por el jefe) es del jefe. */
  datoDelJefe: boolean
}
export interface Edicion {
  destino: 'producto' | 'no_se_compra'
  productos: ProductoElegido[]
  sugerencia: 'mismo_nombre' | 'se_parece' | 'varios' | 'jefe' | 'manual'
  preguntaId: string | null
  desde: string | null
}
export const elegido = (id: string, x: Partial<ProductoElegido> = {}): ProductoElegido =>
  ({ id, aprovecha: null, aprovechaAntes: 100, dato: null, conversionAntes: null, datoDelJefe: false, ...x })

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
  { id: 'cambiar', titulo: 'Los que estás cambiando', nota: 'Siguen como están hasta que los ligues de nuevo.' },
  { id: 'jefe', titulo: 'Lo contestó el jefe', nota: 'Es una sugerencia: mirala y aceptala con el resto.' },
  { id: 'mismo', titulo: 'Mismo nombre y misma medida', nota: 'Vienen marcados. Desmarcá el que no sea.' },
  { id: 'falta', titulo: 'Ya ligados, falta un dato para costear', nota: 'Se sabe qué producto es, pero no cómo pasar de una medida a la otra.' },
  { id: 'parece', titulo: 'Se parece', nota: 'Tocá «Sí» si es ese producto.' },
  { id: 'varios', titulo: 'Hay varios productos', nota: '¿Con cuáles lo hacen? Marcá uno o más.' },
  { id: 'dato', titulo: 'Falta un dato para convertir', nota: 'La ficha y la compra usan medidas distintas. Sin el dato se liga igual y queda «falta un dato».' },
  { id: 'sin', titulo: 'Sin sugerencia', nota: 'Si todavía no se compró, dejalo así: el producto aparece cuando se carga su primera factura.' },
]
export interface FilaIngrediente {
  ing: Ingrediente; seccion: Seccion
  /** Lo que propone la app. null = no propone ninguno. */
  propuesta: Edicion | null
  /** Los productos entre los que se elige (los parecidos), del más al menos parecido. */
  candidatos: string[]
  marcadaDeEntrada: boolean
  pendientes: Pregunta[]
  /** «Lo dijo Ana P., desde la tablet «…»» o «Cocina contestó «No sé»». */
  dijo: string | null
}
export const UMBRAL_PARECIDO = 0.5
const TOPE_CANDIDATOS = 6

/** El juego de productos que vale hoy (§3.3 punto 2): el de la fecha más nueva que no pasó; si no, el primero. */
export function juegoDeHoy(vs: readonly Vinculo[], hoy: string): Vinculo[] {
  const slots = [...new Set(vs.map(v => v.desde ?? ''))].sort()
  const slot = [...slots].reverse().find(s => s <= hoy) ?? slots[0]
  return vs.filter(v => (v.desde ?? '') === slot)
}
export function edicionDeJuego(juego: readonly Vinculo[]): Edicion {
  const no = juego.some(v => v.destino === 'no_se_compra')
  return {
    destino: no ? 'no_se_compra' : 'producto', sugerencia: 'manual', preguntaId: null, desde: juego[0]?.desde ?? null,
    productos: no ? [] : juego.flatMap(v => (v.productoId ? [elegido(v.productoId, {
      aprovechaAntes: Number((v.rendimiento * 100).toFixed(4)), conversionAntes: v.cambioMedida ? null : v.conversion,
      datoDelJefe: !v.cambioMedida && v.origen === 'jefe',
    })] : [])),
  }
}
/** Qué había ligado cuando se miró: si al ligar es otra cosa, alguien lo cambió en el medio y esa fila no se manda. */
export const huellaVinculos = (vs: readonly Vinculo[], insumoId: string) =>
  vs.filter(v => v.insumoId === insumoId).map(v => v.id).sort().join(',')

export const quienDijo = (q: Pick<Pregunta, 'respondio' | 'aparato' | 'area'>) =>
  `${q.respondio ?? `el jefe de ${NOMBRE_AREA[q.area]}`}${q.aparato ? `, desde la tablet «${q.aparato}»` : ''}`

export function armarFilas(ings: readonly Ingrediente[], productos: ReadonlyMap<string, Producto>, v: Vinculos, preguntas: readonly Pregunta[]): FilaIngrediente[] {
  const ligados = new Map<string, Vinculo[]>()
  for (const w of v.ingredientes) ligados.set(w.insumoId, [...(ligados.get(w.insumoId) ?? []), w])
  const porInsumo = new Map<string, Pregunta[]>()
  for (const q of [...preguntas].sort((a, b) => b.preguntadoEn.localeCompare(a.preguntadoEn))) porInsumo.set(q.insumoId, [...(porInsumo.get(q.insumoId) ?? []), q])
  return ings.flatMap(ing => {
    const juego = ligados.has(ing.id) ? juegoDeHoy(ligados.get(ing.id)!, v.hoy) : []
    if (juego.length > 0 && !juego.some(w => w.faltaDato)) return []
    const f = filaDe(ing, productos, juego, porInsumo.get(ing.id) ?? [])
    return [f]
  })
}

function filaDe(ing: Ingrediente, productos: ReadonlyMap<string, Producto>, juego: readonly Vinculo[], qs: readonly Pregunta[]): FilaIngrediente {
  const pendientes = qs.filter(q => q.estado === 'pendiente')
  // la última respuesta de cada pregunta (la misma pregunta = mismo tipo y mismo producto)
  const ultima = new Map<string, Pregunta>()
  for (const q of qs) if (q.estado === 'respondida' && !ultima.has(`${q.tipo}|${q.productoId}`)) ultima.set(`${q.tipo}|${q.productoId}`, q)
  const conQue = ultima.get('con_que_producto|null')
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
    const r = revisar(ing, propuesta, productos)
    return {
      ing, seccion, propuesta, candidatos, pendientes,
      marcadaDeEntrada: (seccion === 'mismo' || seccion === 'jefe') && r.ok && !r.raro && pendientes.length === 0,
      dijo: q ? `Lo dijo ${quienDijo(q)}` : noSabe ? `${NOMBRE_AREA[noSabe.area]} contestó «No sé»` : null,
    }
  }

  if (juego.length > 0) {
    const { e, q } = conDatosDelJefe(edicionDeJuego(juego))
    return fila(q ? 'jefe' : 'falta', q ? { ...e, sugerencia: 'jefe', preguntaId: (q as Pregunta).id } : e, e.productos.map(p => p.id), q)
  }

  const todos = [...productos.values()]
  const parecidos = todos.map(p => ({ p, s: similitud(ing.nombre, p.nombre) })).filter(x => x.s >= UMBRAL_PARECIDO || normalizar(x.p.nombre) === normalizar(ing.nombre))
    .sort((a, b) => b.s - a.s || (b.p.compras ?? 0) - (a.p.compras ?? 0) || a.p.nombre.localeCompare(b.p.nombre, 'es')).map(x => x.p)
  const candidatos = parecidos.slice(0, TOPE_CANDIDATOS).map(p => p.id)
  const propone = (ps: string[], sugerencia: Edicion['sugerencia'], preguntaId: string | null = null): Edicion =>
    ({ destino: 'producto', productos: ps.map(id => elegido(id)), sugerencia, preguntaId, desde: null })

  // 1) lo que contestó el jefe a «¿con qué lo hacen?» (los que siguen activos)
  const delJefe = (conQue?.respuesta?.productos ?? []).filter(p => productos.has(p.id)).map(p => p.id)
  if (conQue && delJefe.length > 0) {
    return fila('jefe', conDatosDelJefe(propone(delJefe, 'jefe', conQue.id)).e, [...new Set([...delJefe, ...candidatos])], conQue)
  }
  // 2) por nombre
  const iguales = parecidos.filter(p => normalizar(p.nombre) === normalizar(ing.nombre))
  const unico = iguales.length === 1 ? iguales[0] : iguales.length === 0 && parecidos.length === 1 ? parecidos[0] : null
  if (!unico) return parecidos.length === 0 ? fila('sin', null, []) : fila('varios', propone([], 'varios'), candidatos)
  const igual = iguales.length === 1
  const { e, q } = conDatosDelJefe(propone([unico.id], igual ? 'mismo_nombre' : 'se_parece'))
  // con uno del mismo nombre, los otros parecidos («Otro…» los busca) solo hacen ruido
  if (q) return fila('jefe', { ...e, sugerencia: 'jefe', preguntaId: (q as Pregunta).id }, [unico.id], q)
  if (unico.base !== ing.base || unico.contenido === null) return fila('dato', e, [unico.id])
  return fila(igual ? 'mismo' : 'parece', e, [unico.id])
}

/** Buscador: todas las palabras, sin acentos ni mayúsculas. */
export function buscarNombre<T extends { nombre: string }>(xs: readonly T[], texto: string, tope = Infinity): T[] {
  const pal = (normalizar(texto) ?? '').split(' ').filter(Boolean)
  if (pal.length === 0) return []
  return xs.filter(x => { const n = normalizar(x.nombre) ?? ''; return pal.every(w => n.includes(w)) }).slice(0, tope)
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

export function fraseLote(r: Pick<ResultadoLote, 'ligados' | 'yaEstaban' | 'rechazados' | 'faltaUnDato'>): string {
  const p = [r.ligados === 0 ? 'No se ligó ninguno.' : `${n1(r.ligados, 'ingrediente ligado', 'ingredientes ligados')}.`]
  if (r.yaEstaban > 0) p.push(`${n1(r.yaEstaban, 'ya estaba igual', 'ya estaban igual')}.`)
  if (r.faltaUnDato > 0) p.push(`A ${r.faltaUnDato} le${r.faltaUnDato === 1 ? '' : 's'} falta un dato para tener costo.`)
  if (r.rechazados > 0) p.push(`${n1(r.rechazados, 'no se pudo ligar', 'no se pudieron ligar')}:`)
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
