// ── Tasting de Año Nuevo: las PERSONAS de una mesa que pidió el menú — módulo PURO ─────────────────────────────────
//
// El PoS reutilizó el código 192: desde la jornada del 31-dic-2026 es «TASTING», 1 unidad = 1 persona. No es un artículo
// de pax (su familia no es la 19, `es_pax` sigue en false) y por eso una mesa con tasting y sin el artículo PAX quedaba en 0.
//
// LA REGLA (dueño, 31-dic): personas = el MAYOR entre las del artículo PAX (677 + 2 × 678) y las unidades de tasting. NUNCA
// la suma: el PAX ya incluye a los del tasting.
//
// Este es el ÚNICO lugar donde se aplica: lo llaman `normalizarTicket` y `normalizarOpen` (`ingestNdf.ts`), que es por
// donde entra todo. Se guarda en `pax` y `pax_articulo`, y ventas, promedio por persona, Mi Rendimiento, Club y mesas
// abiertas lo leen de ahí sin cambiar nada. Fuera del local o antes de la fecha, la salida es idéntica a la de siempre.
//
// La base guarda lo mismo para nombres, categorías y avisos en `pos_producto_vigencias` (mig 352). No se consultan entre
// sí a propósito: el Edge y la migración se pueden desplegar en cualquier orden.

import type { PaxAlerta } from './mapTicket.ts'

export interface ReglaTasting {
  local:   string
  /** Primera jornada en que vale (`YYYY-MM-DD`). */
  desde:   string
  /** Última jornada, incluida. Sin `hasta` = sigue. */
  hasta?:  string
  codigo:  string
  /** Nombre EXACTO del PoS: las mesas abiertas traen nombre y cantidad, sin código. «SAKE TASTING x2» no cuenta personas. */
  nombre:  string
}

export const REGLAS_TASTING: readonly ReglaTasting[] = [
  { local: 'santa-teresa', desde: '2026-12-31', codigo: '192', nombre: 'TASTING' },
]

/** Una mesa no pide más que esto; por encima es un dato roto y no se inventan personas. */
export const MAX_TASTING = 999

/** La jornada de un instante ISO: día de Costa Rica de la hora menos 5 h, igual que `_pos_jornada` (mig 284). null si no se lee. */
export function jornadaOperativa(iso: string | null | undefined): string | null {
  const t = Date.parse(iso ?? '')
  return Number.isFinite(t) ? new Date(t - 11 * 3_600_000).toISOString().slice(0, 10) : null // 6 h de CR + 5 h de corte
}

export function reglaTasting(
  local: string, instante: string | null | undefined, reglas: readonly ReglaTasting[] = REGLAS_TASTING,
): ReglaTasting | null {
  const j = jornadaOperativa(instante)
  if (j === null) return null
  return reglas.find(r => r.local === local && j >= r.desde && (r.hasta === undefined || j <= r.hasta)) ?? null
}

/** Suma las cantidades; una línea negativa resta y el total nunca baja de 0. */
const personasDe = (cantidades: readonly number[]): number => {
  const n = Math.round(cantidades.reduce((s, c) => s + (Number.isFinite(c) ? c : 0), 0))
  return n > 0 && n <= MAX_TASTING ? n : 0
}

/** Personas de tasting de una factura (por CÓDIGO, todas sus líneas). 0 si no aplica. */
export function tastingDeLineas(
  local: string, fechaRegistra: string, lineas: readonly { codigo_producto: string | null; cantidad: number }[],
): number {
  const r = reglaTasting(local, fechaRegistra)
  return r === null ? 0 : personasDe(lineas.filter(l => l.codigo_producto === r.codigo).map(l => l.cantidad))
}

/** Personas de tasting de una mesa abierta (por NOMBRE exacto). 0 si no aplica o no hay detalle. */
export function tastingDeProductos(
  local: string, instante: string, productos: readonly { nombre: string; cantidad: number }[] | null,
): number {
  const r = productos === null ? null : reglaTasting(local, instante)
  return r === null || productos === null ? 0 : personasDe(productos.filter(p => p.nombre === r.nombre).map(p => p.cantidad))
}

export interface PaxTicket { pax: number; pax_articulo: number; pax_nativo: number; pax_alerta: PaxAlerta }

/**
 * El pax de una factura con la regla aplicada. Si el tasting no supera las personas que ya leen todas las pantallas
 * (`pax_articulo` si es > 0; si no, `pax`), devuelve lo mismo que entró.
 */
export function paxConTasting(p: PaxTicket, tasting: number): PaxTicket {
  const hoy = p.pax_articulo > 0 ? p.pax_articulo : p.pax
  if (tasting <= hoy) return p
  return {
    pax: Math.max(p.pax, tasting), pax_articulo: tasting, pax_nativo: p.pax_nativo,
    // Los mismos avisos de `mapPax`: hay personas por artículo y el campo nativo sigue sin cargarse (o no coincide).
    pax_alerta: p.pax_nativo === 0 ? 'falta_nativo' : p.pax_nativo === tasting ? 'ok' : 'difiere',
  }
}

export interface PaxAbierta { pax: number | null; pax_pedido: number | null; pax_alerta: PaxAlerta | null }

/** Lo mismo para una mesa abierta: `pax_pedido` es el de los artículos y `pax`, el ya resuelto por el agente. */
export function paxAbiertaConTasting(p: PaxAbierta, tasting: number): PaxAbierta {
  if (tasting <= Math.max(p.pax_pedido ?? 0, p.pax ?? 0)) return p
  return { pax: tasting, pax_pedido: tasting, pax_alerta: p.pax_alerta === 'sin_pax' ? 'falta_nativo' : p.pax_alerta }
}
