/**
 * R1 recetas — tabla ÚNICA de unidades de RECETA → unidad base del insumo (g, ml, ud).
 * Spec: SPEC-recetas-inventario-2026-12-10 (carril R, fila R1) y SPEC-recetario-interactivo §2.8.
 *
 * La onza de RECETA vale 30 ml (decisión del dueño D-G23-7, 7-dic). La onza de COMPRAS (29,5735 ml) vive en
 * `src/shared/fe/conversiones.ts` como `ML_POR_OZ_LIQUIDA` y NO se toca: son dos constantes con nombre distinto y
 * `unidades.test.ts` cae si alguien las unifica.
 *
 * Reglas:
 *  - `dash`, `pizca` y «a gusto» NO costean ni consumen: devuelven `{ ok: false, motivo: 'no_costea' }`, nunca 0.
 *  - Bases distintas (g ↔ ml ↔ ud) solo con una `conversion` explícita del insumo; sin dato ⇒ `sin_conversion`,
 *    nunca factor 1.
 * Lógica PURA, sin base de datos.
 */
import { G_POR_KG, ML_POR_GALON, ML_POR_L } from '../../../shared/fe/conversiones'

/** Mililitros en una onza de RECETA (D-G23-7). NO es la onza de compras (`ML_POR_OZ_LIQUIDA`, 29,5735 ml). */
export const ML_POR_OZ_RECETA = 30
/** Mililitros en una cucharadita. */
export const ML_POR_CDTA = 5
/** Mililitros en una cucharada. */
export const ML_POR_CDA = 15
/** Galón de EE. UU. (3785 ml): el mismo de compras, leído de `conversiones.ts`. */
export const ML_POR_GALON_RECETA = ML_POR_GALON

export type BaseInsumo = 'g' | 'ml' | 'ud'

/** Unidades que puede escribir una línea de receta (o el rinde de una preparación). */
export type UnidadReceta =
  | 'g' | 'kg' | 'ml' | 'l' | 'gal' | 'oz' | 'cdta' | 'cda'
  | 'ud' | 'hoja' | 'porcion'
  | 'dash' | 'pizca' | 'a_gusto'

type FilaUnidad = { base: BaseInsumo; mult: number } | { noCostea: true }

/** La tabla. Una fila por unidad; los alias (p. ej. «unidad», «a gusto») pasan por `normalizarUnidad`. */
export const UNIDAD_RECETA: Readonly<Record<UnidadReceta, FilaUnidad>> = {
  g: { base: 'g', mult: 1 },
  kg: { base: 'g', mult: G_POR_KG },
  ml: { base: 'ml', mult: 1 },
  l: { base: 'ml', mult: ML_POR_L },
  gal: { base: 'ml', mult: ML_POR_GALON_RECETA },
  oz: { base: 'ml', mult: ML_POR_OZ_RECETA },
  cdta: { base: 'ml', mult: ML_POR_CDTA },
  cda: { base: 'ml', mult: ML_POR_CDA },
  ud: { base: 'ud', mult: 1 },
  hoja: { base: 'ud', mult: 1 },
  porcion: { base: 'ud', mult: 1 },
  dash: { noCostea: true },
  pizca: { noCostea: true },
  a_gusto: { noCostea: true },
}

const ALIAS: Readonly<Record<string, UnidadReceta>> = {
  gr: 'g', gramo: 'g', gramos: 'g',
  kilo: 'kg', kilos: 'kg',
  lt: 'l', litro: 'l', litros: 'l',
  galon: 'gal', galones: 'gal',
  onza: 'oz', onzas: 'oz',
  cucharadita: 'cdta', cucharaditas: 'cdta',
  cucharada: 'cda', cucharadas: 'cda',
  u: 'ud', und: 'ud', unid: 'ud', unidad: 'ud', unidades: 'ud',
  hojas: 'hoja',
  porciones: 'porcion',
  dashes: 'dash',
  pizcas: 'pizca',
  gusto: 'a_gusto',
}

/** Texto libre → unidad de la tabla; sin acentos ni mayúsculas. Desconocida ⇒ null (nunca se adivina). */
export function normalizarUnidad(texto: string | null | undefined): UnidadReceta | null {
  if (texto == null) return null
  const t = String(texto).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
    .replace(/\.$/, '').replace(/\s+/g, '_')
  if (t === '') return null
  if (t === 'a_gusto' || t === 'al_gusto') return 'a_gusto'
  if (t in UNIDAD_RECETA) return t as UnidadReceta
  return ALIAS[t] ?? null
}

/**
 * Conversión explícita entre bases: cuántas unidades de la base del insumo (o del rinde) hay en UNA unidad de la
 * otra base. Ej.: insumo en g con `{ ml: 0.9 }` ⇒ 1 ml pesa 0,9 g; insumo en g con `{ ud: 50 }` ⇒ 1 ud pesa 50 g.
 */
export type Conversion = Partial<Record<BaseInsumo, number>>

export type MotivoSinBase = 'no_costea' | 'unidad_desconocida' | 'cantidad_invalida' | 'sin_conversion'

export type ResultadoBase =
  | { ok: true; cantidad: number; base: BaseInsumo }
  | { ok: false; motivo: MotivoSinBase }

const positivo = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0

/**
 * Lleva `cantidad` en `unidad` (de receta) a la base `destino`. `no_costea` gana sobre la cantidad (un «a gusto» no
 * trae cantidad y no es un error). Cantidad ≤ 0, vacía o no numérica ⇒ `cantidad_invalida`, nunca 0.
 */
export function aBase(
  cantidad: number | null | undefined,
  unidad: string | null | undefined,
  destino: BaseInsumo,
  conversion?: Conversion,
): ResultadoBase {
  const u = normalizarUnidad(unidad)
  if (u === null) return { ok: false, motivo: 'unidad_desconocida' }
  const fila = UNIDAD_RECETA[u]
  if ('noCostea' in fila) return { ok: false, motivo: 'no_costea' }
  if (!positivo(cantidad)) return { ok: false, motivo: 'cantidad_invalida' }
  const enSuBase = cantidad * fila.mult
  if (fila.base === destino) return { ok: true, cantidad: enSuBase, base: destino }
  const factor = conversion?.[fila.base]
  if (!positivo(factor)) return { ok: false, motivo: 'sin_conversion' }
  return { ok: true, cantidad: enSuBase * factor, base: destino }
}

/** Base natural de una unidad (para el rinde de una preparación). `null` si no costea o es desconocida. */
export function baseDe(unidad: string | null | undefined): BaseInsumo | null {
  const u = normalizarUnidad(unidad)
  if (u === null) return null
  const fila = UNIDAD_RECETA[u]
  return 'noCostea' in fila ? null : fila.base
}
