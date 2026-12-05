// ── Mig 224 (hallazgo 291): desactivar un artículo y pasar sus asociaciones a otro ─────────────────────────────────
//
// Lógica pura de la pantalla (sin red): qué artículos se ofrecen como destino, cómo se lee la vista previa de la base y
// qué texto se confirma. La base valida igual rol, local, unidad y destino activo (inv_producto_reasignar).

import type { CostoProducto } from './costos'

/** Quién ve «Pasar a otro artículo» y «Deshacer» (D-291-1: el mismo criterio que el costo a mano, mig 208). */
export const ROLES_REASIGNAR = ['owner', 'contador'] as const
export const puedeReasignar = (rol: string) => (ROLES_REASIGNAR as readonly string[]).includes(rol)

/** Destinos posibles: activos, del mismo local, de la misma unidad y distintos del origen, por nombre. */
export function destinosPosibles(origen: Pick<CostoProducto, 'id' | 'location_id' | 'unidad'>, catalogo: readonly CostoProducto[]): CostoProducto[] {
  return catalogo
    .filter(p => p.activo && p.id !== origen.id && p.location_id === origen.location_id && p.unidad === origen.unidad)
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es') || a.id.localeCompare(b.id))
}

/** Contenido por unidad de un artículo (mig 222): cuántas unidades base (g, ml, ud) trae una unidad de stock. */
export interface Contenido {
  base: string
  contenido: number
}

export interface VistaReasignar {
  reglas: number
  movimientos: number
  fotosQuedan: number
  referenciaOrigen: number | null
  referenciaDestino: number | null
  /** los costos de referencia se alejan más de 3 veces (la misma banda que la guarda ×3) */
  lejosX3: boolean
  /** contenido cargado de cada uno (null si le falta) */
  contenidoOrigen: Contenido | null
  contenidoDestino: Contenido | null
  /** los DOS tienen contenido y es distinto (o en otra base): la base pide confirmarlo con nota (D-291-4) */
  contenidoDistinto: boolean
  /** mig 229 (I17): motivo por el que la base no deja fusionar (conteos o salidas vivas); null o ausente si nada frena */
  freno?: string | null
}

const num = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))

function parsearContenido(v: unknown): Contenido | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const c = num(r.contenido_base)
  return typeof r.unidad_base === 'string' && r.unidad_base && c !== null && c > 0 ? { base: r.unidad_base, contenido: c } : null
}

/** «750 ml», «1000 ml», «6 ud». */
export const textoContenido = (c: Contenido) => `${c.contenido} ${c.base}`

export function parsearVista(d: unknown): VistaReasignar {
  const r = (d && typeof d === 'object' ? d : {}) as Record<string, unknown>
  return {
    reglas: num(r.reglas) ?? 0,
    movimientos: num(r.movimientos) ?? 0,
    fotosQuedan: num(r.fotos_quedan) ?? 0,
    referenciaOrigen: num(r.referencia_origen),
    referenciaDestino: num(r.referencia_destino),
    lejosX3: r.lejos_x3 === true,
    contenidoOrigen: parsearContenido(r.contenido_origen),
    contenidoDestino: parsearContenido(r.contenido_destino),
    contenidoDistinto: r.contenido_distinto === true,
  }
}

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`

/** Texto de la vista previa y de la confirmación (lo mismo que hace la base, en palabras). */
export function textoReasignar(origen: string, destino: string, v: VistaReasignar): string {
  const partes = [
    v.reglas === 0
      ? `«${origen}» no tiene asociaciones vigentes: solo queda inactivo.`
      : `Se pasan ${plural(v.reglas, 'asociación', 'asociaciones')} y ${plural(v.movimientos, 'compra', 'compras')} de «${origen}» a «${destino}», con el mismo factor.`,
    `«${origen}» queda inactivo (no se borra) y se puede deshacer.`,
  ]
  if (v.fotosQuedan > 0) partes.push(`${plural(v.fotosQuedan, 'compra de foto queda', 'compras de foto quedan')} en «${origen}».`)
  if (v.lejosX3) partes.push('Ojo: los costos de los dos se alejan más de 3 veces. ¿Seguro que es el mismo artículo? Algunas compras pueden quedar «a confirmar».')
  if (v.contenidoDistinto && v.contenidoOrigen && v.contenidoDestino)
    partes.push(`Ojo: el contenido es distinto: «${origen}» trae ${textoContenido(v.contenidoOrigen)} y «${destino}» trae ${textoContenido(v.contenidoDestino)}. `
      + 'Para pasarlo igual, confirmalo y escribí por qué.')
  return partes.join(' ')
}

export interface Reasignacion {
  id: string
  origen_id: string
  destino_id: string
  en: string
  rol: string
  vigente: boolean
  deshecho_en: string | null
  reglas: number
  nota: string | null
}

export function parsearReasignaciones(filas: readonly Record<string, unknown>[]): Reasignacion[] {
  return filas.map(r => ({
    id: String(r.id), origen_id: String(r.origen_id), destino_id: String(r.destino_id), en: String(r.en), rol: String(r.rol),
    vigente: r.vigente === true, deshecho_en: r.deshecho_en ? String(r.deshecho_en) : null,
    reglas: Array.isArray(r.reglas_nuevas) ? r.reglas_nuevas.length : 0, nota: r.nota ? String(r.nota) : null,
  }))
}

/** La nota del deshacer: la base pide de 3 a 500 caracteres. */
export const notaDeshacerValida = (t: string) => t.trim().length >= 3 && t.trim().length <= 500
/** La nota de «pasar igual» con otro contenido (D-291-4): la base pide lo mismo, de 3 a 500 caracteres. */
export const notaContenidoValida = notaDeshacerValida
