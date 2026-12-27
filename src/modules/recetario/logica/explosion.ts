/**
 * R1 recetas — explosión de receta (receta → insumos en unidad base) y costo de ficha. Lógica PURA, sin base.
 * Spec: SPEC-recetas-inventario-2026-12-10 (carril R, fila R1) y SPEC-recetario-interactivo §2.5 y §2.8.
 *
 *  - Sub-recetas: una línea apunta a un insumo O a una preparación. La preparación declara su rinde (la tanda da
 *    `rinde_cantidad` `rinde_unidad`); la línea pide una cantidad ⇒ multiplicador = cantidad ÷ rinde (misma base).
 *  - Rendimiento del insumo (0 < r ≤ 1): lo que se consume es cantidad ÷ r (hay que comprar más de lo que queda en
 *    el plato). Sin dato = 1. Fuera de rango ⇒ faltante `rendimiento_invalido`, nunca se divide por 0.
 *  - Profundidad: la receta pedida es el nivel 0 y admite sub-recetas hasta el nivel `PROFUNDIDAD_MAX` (4).
 *  - Ciclos (A→B→A, A→A): error tipado `ciclo` con la ruta, antes de recorrer (no hay bucle). Un rombo (dos líneas
 *    que llegan a la misma preparación por caminos distintos) NO es ciclo.
 *  - Costo de ficha = Σ líneas. Línea de insumo = cantidad base ÷ rendimiento × costo por unidad base. Línea de
 *    sub-receta = costo de la tanda ÷ rinde × cantidad. Si falta un dato, el resultado es `incompleto`: trae la lista
 *    de faltantes y el `parcial` (marcado), nunca un total 0.
 *  - `dash`, `pizca` y «a gusto» no costean ni consumen: van a `no_costean`, no a faltantes (son así por diseño).
 */
import { aBase, baseDe, type BaseInsumo, type Conversion, type MotivoSinBase } from './unidades'

export const PROFUNDIDAD_MAX = 4

export interface InsumoReceta {
  id: string
  unidad_base: BaseInsumo
  /** Conversión explícita entre bases (ver `Conversion` en unidades.ts). */
  conversion?: Conversion
  /** 0 < r ≤ 1. Sin dato = 1 (sin pérdida). */
  rendimiento?: number | null
}

export interface LineaReceta {
  /** Exactamente uno de los dos. */
  insumo_id?: string | null
  subreceta_id?: string | null
  cantidad: number | null
  unidad: string
}

export interface RecetaLogica {
  id: string
  /** `plato` como sub-receta (combo, mig 312): la línea y el rinde van en «porcion»; 8 «ud» no son 8 porciones. */
  tipo?: 'plato' | 'preparacion' | 'reventa'
  rinde_cantidad: number
  rinde_unidad: string
  /** Para pedir la preparación en otra base que la del rinde (p. ej. rinde en ml, línea en g). */
  conversion?: Conversion
  lineas: readonly LineaReceta[]
}

export interface Catalogo {
  recetas: Readonly<Record<string, RecetaLogica>>
  insumos: Readonly<Record<string, InsumoReceta>>
}

/** Costo por unidad base del insumo. `estimado` = salió de un promedio simple (ver promedio.ts). */
export interface CostoInsumo { costo_base: number; estimado?: boolean }

export type CodigoError = 'ciclo' | 'profundidad' | 'receta_inexistente' | 'rinde_invalido' | 'porciones_invalidas'
export interface ErrorReceta { codigo: CodigoError; ruta: string[] }

export type MotivoFaltante =
  | Exclude<MotivoSinBase, 'no_costea'>
  | 'insumo_inexistente' | 'receta_inexistente' | 'rinde_invalido' | 'rendimiento_invalido' | 'linea_ambigua'
  | 'sin_costo'

/** `ruta`: ids de receta desde la pedida hasta la que tiene la línea; `linea`: índice (base 0) en esa receta. */
export interface Faltante { ruta: string[]; linea: number; motivo: MotivoFaltante; insumo_id?: string; subreceta_id?: string }
export interface NoCostea { ruta: string[]; linea: number; unidad: string; insumo_id?: string; subreceta_id?: string }

export type EstadoLinea = 'ok' | 'parcial' | 'faltante' | 'no_costea'
/** Costo de una línea de la receta pedida. `costo` es null si la línea no aporta nada (faltante o no costea). */
export interface CostoLinea { linea: number; insumo_id?: string; subreceta_id?: string; estado: EstadoLinea; costo: number | null }

export interface ConsumoInsumo { cantidad: number; base: BaseInsumo }

export type ResultadoExplosion =
  | { ok: false; error: ErrorReceta }
  | { ok: true; completo: boolean; consumo: Record<string, ConsumoInsumo>; faltantes: Faltante[]; no_consumen: NoCostea[] }

export type ResultadoCosto =
  | { ok: false; error: ErrorReceta }
  | { ok: true; estado: 'completo'; total: number; lineas: CostoLinea[]; no_costean: NoCostea[]; estimados: string[] }
  | {
      ok: true; estado: 'incompleto'; es_parcial: true; parcial: number
      faltantes: Faltante[]; lineas: CostoLinea[]; no_costean: NoCostea[]; estimados: string[]
    }

// ── recorrido ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Lo que da UNA tanda de una receta (su rinde). */
interface Tanda {
  consumo: Map<string, number>
  costo: number
  lineas: CostoLinea[]
  faltantes: Faltante[]      // estructurales: también impiden el consumo
  sinCosto: Faltante[]       // solo impiden el costo
  noCostean: NoCostea[]
  estimados: Set<string>
}

type Paso = { ok: true; tanda: Tanda } | { ok: false; error: ErrorReceta }

const positivo = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0

/** Rinde de la tanda en su base. null si no sirve (cantidad ≤ 0, unidad que no costea o desconocida). */
function rindeEnBase(r: RecetaLogica): { base: BaseInsumo; cantidad: number } | null {
  const base = baseDe(r.rinde_unidad)
  if (base === null) return null
  const b = aBase(r.rinde_cantidad, r.rinde_unidad, base)
  return b.ok ? { base, cantidad: b.cantidad } : null
}

function rendimientoDe(i: InsumoReceta): number | null {
  const r = i.rendimiento
  if (r === undefined || r === null) return 1
  return typeof r === 'number' && Number.isFinite(r) && r > 0 && r <= 1 ? r : null
}

function sumar(m: Map<string, number>, k: string, v: number) { m.set(k, (m.get(k) ?? 0) + v) }

function tanda(cat: Catalogo, costos: Readonly<Record<string, CostoInsumo>>, receta: RecetaLogica, ruta: string[]): Paso {
  const t: Tanda = {
    consumo: new Map(), costo: 0, lineas: [], faltantes: [], sinCosto: [], noCostean: [], estimados: new Set(),
  }
  receta.lineas.forEach((l, i) => {
    const insumoId = l.insumo_id ?? undefined
    const subId = l.subreceta_id ?? undefined
    const ref = { ...(insumoId ? { insumo_id: insumoId } : {}), ...(subId ? { subreceta_id: subId } : {}) }
    const faltante = (motivo: MotivoFaltante) => {
      t.faltantes.push({ ruta, linea: i, motivo, ...ref })
      t.lineas.push({ linea: i, ...ref, estado: 'faltante', costo: null })
    }
    if (!!insumoId === !!subId) return faltante('linea_ambigua')

    if (insumoId) {
      const ins = cat.insumos[insumoId]
      if (!ins) return faltante('insumo_inexistente')
      const b = aBase(l.cantidad, l.unidad, ins.unidad_base, ins.conversion)
      if (!b.ok) {
        if (b.motivo === 'no_costea') {
          t.noCostean.push({ ruta, linea: i, unidad: l.unidad, ...ref })
          t.lineas.push({ linea: i, ...ref, estado: 'no_costea', costo: null })
          return
        }
        return faltante(b.motivo)
      }
      const r = rendimientoDe(ins)
      if (r === null) return faltante('rendimiento_invalido')
      const bruto = b.cantidad / r
      sumar(t.consumo, insumoId, bruto)
      const c = costos[insumoId]
      if (!c || !positivo(c.costo_base)) {
        t.sinCosto.push({ ruta, linea: i, motivo: 'sin_costo', ...ref })
        t.lineas.push({ linea: i, ...ref, estado: 'faltante', costo: null })
        return
      }
      if (c.estimado) t.estimados.add(insumoId)
      const costo = bruto * c.costo_base
      t.costo += costo
      t.lineas.push({ linea: i, ...ref, estado: 'ok', costo })
      return
    }

    // sub-receta: si no existe se anota acá; si existe, la recorre la segunda pasada (que puede cortar con error).
    if (!cat.recetas[subId as string]) faltante('receta_inexistente')
  })
  return terminarSubrecetas(cat, costos, receta, ruta, t)
}

/**
 * Segunda pasada: las líneas de sub-receta. Va separada para cortar en el primer error (ciclo o profundidad) sin
 * depender de un valor devuelto por el callback del forEach. Las líneas se reordenan por índice al final.
 */
function terminarSubrecetas(
  cat: Catalogo, costos: Readonly<Record<string, CostoInsumo>>, receta: RecetaLogica, ruta: string[], t: Tanda,
): Paso {
  for (let i = 0; i < receta.lineas.length; i++) {
    const l = receta.lineas[i]
    const insumoId = l.insumo_id ?? undefined
    const subId = l.subreceta_id ?? undefined
    if (!subId || insumoId) continue
    const sub = cat.recetas[subId]
    if (!sub) continue // ya anotado como faltante en la primera pasada
    const ref = { subreceta_id: subId }
    const faltante = (motivo: MotivoFaltante) => {
      t.faltantes.push({ ruta, linea: i, motivo, ...ref })
      t.lineas.push({ linea: i, ...ref, estado: 'faltante', costo: null })
    }

    // Guardas ANTES de recorrer: así A→B→A no entra nunca en bucle.
    if (ruta.includes(subId)) return { ok: false, error: { codigo: 'ciclo', ruta: [...ruta, subId] } }
    if (ruta.length > PROFUNDIDAD_MAX) return { ok: false, error: { codigo: 'profundidad', ruta: [...ruta, subId] } }

    // Se recorre la preparación aunque la línea venga mal, para encontrar ciclos y profundidad igual.
    const hijo = tanda(cat, costos, sub, [...ruta, subId])
    if (!hijo.ok) return hijo

    const rinde = rindeEnBase(sub)
    if (!rinde || (sub.tipo === 'plato' && l.unidad !== 'porcion') || ((sub.tipo === 'plato' || l.unidad === 'porcion') && sub.rinde_unidad !== 'porcion')) { faltante('rinde_invalido'); continue }
    const b = aBase(l.cantidad, l.unidad, rinde.base, sub.conversion)
    if (!b.ok) {
      if (b.motivo === 'no_costea') {
        t.noCostean.push({ ruta, linea: i, unidad: l.unidad, ...ref })
        t.lineas.push({ linea: i, ...ref, estado: 'no_costea', costo: null })
        continue
      }
      faltante(b.motivo)
      continue
    }
    const k = b.cantidad / rinde.cantidad
    const h = hijo.tanda
    for (const [id, v] of h.consumo) sumar(t.consumo, id, v * k)
    t.faltantes.push(...h.faltantes)
    t.sinCosto.push(...h.sinCosto)
    t.noCostean.push(...h.noCostean)
    for (const e of h.estimados) t.estimados.add(e)
    const costo = h.costo * k
    t.costo += costo
    const completa = h.faltantes.length === 0 && h.sinCosto.length === 0
    t.lineas.push({ linea: i, ...ref, estado: completa ? 'ok' : 'parcial', costo })
  }
  t.lineas.sort((a, b) => a.linea - b.linea)
  return { ok: true, tanda: t }
}

/** Recorre la receta pedida y la escala a `porciones` (en su `rinde_unidad`; sin dato = una tanda). */
function recorrer(
  cat: Catalogo, costos: Readonly<Record<string, CostoInsumo>>, recetaId: string, porciones?: number,
): { ok: true; t: Tanda; k: number } | { ok: false; error: ErrorReceta } {
  const r = cat.recetas[recetaId]
  if (!r) return { ok: false, error: { codigo: 'receta_inexistente', ruta: [recetaId] } }
  const rinde = rindeEnBase(r)
  if (!rinde || !positivo(r.rinde_cantidad)) return { ok: false, error: { codigo: 'rinde_invalido', ruta: [recetaId] } }
  const p = porciones === undefined ? r.rinde_cantidad : porciones
  if (!positivo(p)) return { ok: false, error: { codigo: 'porciones_invalidas', ruta: [recetaId] } }
  const paso = tanda(cat, costos, r, [recetaId])
  if (!paso.ok) return paso
  return { ok: true, t: paso.tanda, k: p / r.rinde_cantidad }
}

// ── API ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Receta → insumos en su unidad base (consumo bruto, ya dividido por el rendimiento), para `porciones` en la
 * `rinde_unidad` de la receta. `completo: false` si alguna línea no se pudo llevar a base (ver `faltantes`).
 */
export function explotarReceta(cat: Catalogo, recetaId: string, porciones?: number): ResultadoExplosion {
  const r = recorrer(cat, {}, recetaId, porciones)
  if (!r.ok) return r
  const consumo: Record<string, ConsumoInsumo> = {}
  for (const [id, v] of r.t.consumo) consumo[id] = { cantidad: v * r.k, base: cat.insumos[id].unidad_base }
  return { ok: true, completo: r.t.faltantes.length === 0, consumo, faltantes: r.t.faltantes, no_consumen: r.t.noCostean }
}

/**
 * Costo de la ficha para `porciones` (sin dato = una tanda). `completo` ⇒ `total`. Si falta un dato ⇒ `incompleto`
 * con `faltantes` y `parcial` (lo que sí se pudo costear), nunca un total 0.
 */
export function costoFicha(
  cat: Catalogo, costos: Readonly<Record<string, CostoInsumo>>, recetaId: string, porciones?: number,
): ResultadoCosto {
  const r = recorrer(cat, costos, recetaId, porciones)
  if (!r.ok) return r
  const lineas = r.t.lineas.map(l => ({ ...l, costo: l.costo === null ? null : l.costo * r.k }))
  const suma = lineas.reduce((s, l) => s + (l.costo ?? 0), 0)
  const faltantes = [...r.t.faltantes, ...r.t.sinCosto]
  const base = { lineas, no_costean: r.t.noCostean, estimados: [...r.t.estimados].sort() }
  if (faltantes.length === 0) return { ok: true, estado: 'completo', total: suma, ...base }
  return { ok: true, estado: 'incompleto', es_parcial: true, parcial: suma, faltantes, ...base }
}
