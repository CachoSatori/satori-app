// ── Mi Rendimiento: el equipo en AGREGADOS (mig 194) — SOLO LECTURA ──────────────────────────
//
// Desde la 191 el personal lee del PoS solo sus propias facturas. Las comparaciones con el equipo salen de la base,
// ya agregadas, por estas dos funciones (`security definer`, rol validado adentro). Nunca traen filas, logins ni
// montos de otra persona. Siempre: las proporciones del local (también del año pasado, −364 días) y el ICP del equipo.
// Solo con 4 o más personas en el período: posición propia, cuántas son, mediana y promedio por persona (si no,
// `grupo_chico`). En competencias el líder sale con su nombre y sus puntos, siempre (decisiones del dueño A y B).
//
// Si la función todavía no está (antes de aplicar la 194) o falla, se devuelve `null` y la pantalla lo dice: nunca
// se inventa una comparación.

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'

const sb = supabase as unknown as SupabaseClient

/** Los indicadores que se comparan por persona. Las claves son las de la 194. */
export interface IndicadoresEquipo {
  prom_pax:    number | null
  beb_pax:     number | null
  comida_pax:  number | null
  prom_ticket: number | null
  pax_dia:     number | null
}

export interface PosicionesEquipo {
  prom_pax:    number | null
  beb_pax:     number | null
  comida_pax:  number | null
  prom_ticket: number | null
  pax_dia:     number | null
  /** Posición por venta total: SOLO gerencia (mig 261); al personal no le llega. */
  ventas?:     number | null
}

export type MotivoEquipo = 'grupo_chico' | 'sin_ventas' | null

export interface ProporcionesLocal {
  prom_pax: number | null; comida_pax: number | null; beb_pax: number | null; prom_ticket: number | null
}

/** Lo que devuelve `pos_mi_rendimiento_equipo`. */
export interface EquipoAgregado {
  desde:    string
  hasta:    string
  k_min:    number
  yo:       boolean
  personas: number | null
  motivo:   MotivoEquipo
  /** Mig 261: por VENTA POR PERSONA, entre quienes llegan a `muestra_min` personas (antes, por venta total). */
  ranking?: { posicion: number; de: number; por?: 'venta_por_persona'; muestra_min?: number } | null
  /** Mig 261: por qué no hay ranking siendo yo del equipo: no llego a la muestra mínima, o somos menos de 4. */
  ranking_motivo?: 'muestra_chica' | 'grupo_chico' | null
  /** Mig 261: personas mínimas del período para entrar al ranking (la de «Equipo»: 30, no más de 10 por día). */
  muestra_min?: number
  /** Proporciones del local: siempre (sin plata total ni posición). */
  general?: ProporcionesLocal | null
  /** Las mismas proporciones en la ventana corrida 364 días. `general` null = sin datos del año pasado. */
  anio_pasado?: { desde: string; hasta: string; general: ProporcionesLocal | null } | null
  equipo?: {
    de: number
    mediana:     IndicadoresEquipo
    promedio:    IndicadoresEquipo
    mi_posicion: PosicionesEquipo | null
  } | null
  por_dow?:    { dow: number; prom_pax: number | null }[]
  icp_equipo?: number | null
  /** Mig 255 (A-001): N5–N7. Falta antes de la 255 y en la respuesta «sin_ventas». */
  tapas?:      TapasEquipo | null
}

/**
 * N5 tapas cada 10 productos · N6 % de la neta de comida que es tapa · N7 % de mesas con tapa.
 * Mig 263: N8 postres cada 10 productos · N9 % de mesas con postre (faltan antes de la 263: la pantalla dice «—»).
 */
export interface IndicadoresTapas { n5: number | null; n6: number | null; n7: number | null; n8?: number | null; n9?: number | null }

/**
 * Lo de tapas de la 255: lo mío (con mis mesas, para la muestra chica), el local SIEMPRE, y promedio y mediana del equipo
 * SOLO con 4 o más personas (con menos, `equipo` null y `motivo = 'grupo_chico'`, sin cuántas son).
 */
export interface TapasEquipo {
  k_min:  number
  yo:     (IndicadoresTapas & { mesas: number }) | null
  /** Lo mío en el período anterior del mismo largo (misma lectura). null: sin mesas, o período de 200 días o más. */
  antes?: (IndicadoresTapas & { mesas: number }) | null
  local:  IndicadoresTapas | null
  equipo: { de: number; promedio: IndicadoresTapas; mediana: IndicadoresTapas } | null
  motivo: 'grupo_chico' | null
}

/** Lo que devuelve `pos_mi_competencia`. */
export interface MiCompetencia {
  participa:       boolean
  motivo:          'grupo_chico' | 'no_participa' | 'no_existe' | 'sin_dias' | null
  de?:             number
  posicion?:       number
  mis_puntos?:     number
  /** Decisión del dueño 18-nov («A»): el líder con su nombre. */
  lider_nombre?:   string | null
  lider_puntos?:   number | null
  mediana_puntos?: number | null
  sin_resolver?:   number
  /** Mig 313, solo con mínimos: si `lider_nombre` califica. `null` = no se sabe; falta antes de la 313. */
  lider_califica?: boolean | null
  /** Mig 313, solo con mínimos y terminada. `null` = hay participantes sin login del PoS: no se afirma nada. */
  resultado?:      'ganador' | 'empate' | 'nadie' | null
  /** Mig 313: solo con `resultado = 'ganador'` (en un empate no salen los nombres). */
  ganador_nombre?: string | null
}

/** Agregados del equipo en `[desde, hasta]` (días CR, inclusivos). `null` si la función no está o falla. */
export async function getEquipoAgregado(local: string, desde: string, hasta: string, empleadoId?: string | null): Promise<EquipoAgregado | null> {
  if (!desde || !hasta || desde > hasta) return null
  // Mig 261 (H3): `empleadoId` = «Ver como» del owner: la base devuelve exactamente lo que recibe ese empleado.
  const { data, error } = await sb.rpc('pos_mi_rendimiento_equipo', {
    p_local: local, p_desde: desde, p_hasta: hasta, ...(empleadoId ? { p_empleado: empleadoId } : {}),
  })
  if (error || !data || typeof data !== 'object') return null
  return data as EquipoAgregado
}

/** Mi lugar en una competencia. `null` si la función no está o falla. */
export async function getMiCompetencia(local: string, compId: string, empleadoId?: string | null): Promise<MiCompetencia | null> {
  if (!compId) return null
  const { data, error } = await sb.rpc('pos_mi_competencia', {
    p_local: local, p_comp: compId, ...(empleadoId ? { p_empleado: empleadoId } : {}),
  })
  if (error || !data || typeof data !== 'object') return null
  return data as MiCompetencia
}
