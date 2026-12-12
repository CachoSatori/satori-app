// ── Ventas v2 · A-001: «Mix por persona» y tapas por salonero — PURO ───────────────────────────────────────────
//
// Sin I/O ni reloj. Recibe lo que devuelve `pos_ventas_mix` (mig 255) y arma los números de la spec §3:
//   N1 clase por persona = unidades vendidas de la clase (× «rinde») ÷ personas, SOLO mesas con personas cargadas (A1)
//   N2 cobertura         = mesas con personas ÷ mesas de salón
//   N3 mesas con tapa    = mesas con ≥ 1 tapa vendida ÷ mesas de salón (no usa personas)
//   N4 N1 abierto por tamaño de mesa (1, 2, 3–4, 5+) y por con/sin principal (plato, mediodía o combo)
//   N5 tapas cada 10 productos (por salonero) = unidades de tapa ÷ unidades de comida × 10
//   N6 tapas en su venta  = neta de tapas ÷ neta de comida, en %
//   N7 mesas con tapa (por salonero)
//   N8 postres cada 10 productos (por salonero, mig 263) = unidades de postre ÷ unidades de comida × 10
//   N9 mesas con postre (por salonero, mig 263)
// N5–N9 no usan personas (el PoS no obliga a cargarlas). Nada de esto cambia la venta neta ni la venta por persona D4.

import { CLASES_MIX, type ClaseMix, type SaloneroMixRpc, type TamanoMesa, type TurnoCaja, type TurnoMixRpc, type VentasMixRpc } from '../../shared/api/ventasMix'
import { nombreSalonero } from './ventasEnVivoDatos'
import { sumarDias } from './periodosPromPax'

export type FiltroTurno = 'todo' | TurnoCaja

/** Cobertura (N2) debajo de la cual N1 va en gris con aviso (spec §6). */
export const COBERTURA_MINIMA = 0.8
/** Menos mesas que esto en el período: muestra chica, en gris (spec §6). */
export const MESAS_MUESTRA_CHICA = 30

export const ROTULO_CLASE: Readonly<Record<string, string>> = {
  tapa: 'Tapas',
  roll: 'Rolls',
  nigiri_sashimi: 'Nigiris, sashimis y hosomakis',
  combo: 'Combos',
  plato: 'Platos',
  mediodia: 'Menú mediodía',
  postre: 'Postres',
  sin_clase: 'Sin clase (no entra al mix)',
}
export const rotuloClase = (c: string): string => ROTULO_CLASE[c] ?? c

/**
 * Qué clases se muestran. En «Noche» el menú mediodía no se vende: con 0 unidades (ni incluidas) la fila no aparece
 * (antes salía «0,00» y «−100 %» contra una base que sí tenía alguno, y confundía). Si una caja de noche sí registró
 * alguno, la fila queda con sus unidades reales pero sin comparación (ver `sinComparar`). Solo pantalla: no cambia
 * ningún cálculo. «Todo» y «Mañana», igual que antes.
 */
export function clasesVisibles<T extends { clase: string; unidades: number; incluidas: number }>(clases: T[], turno: FiltroTurno): T[] {
  if (turno !== 'noche') return clases
  return clases.filter(c => c.clase !== 'mediodia' || c.unidades + c.incluidas > 0)
}
/** En «Noche» el menú mediodía es una excepción suelta: compararlo contra otro período es ruido, va «—». */
export const sinComparar = (clase: string, turno: FiltroTurno): boolean => turno === 'noche' && clase === 'mediodia'

export const TAMANOS: readonly TamanoMesa[] = ['1', '2', '3-4', '5+']

export interface ClasePorPersona {
  clase:      ClaseMix
  unidades:   number
  /** N1. `null` sin personas. */
  porPersona: number | null
  /** Unidades incluidas (₡0 o regalías) de la clase en las mesas con personas: «+ N incluidas». */
  incluidas:  number
}

export interface CorteMix {
  mesas:    number
  personas: number
  clases:   ClasePorPersona[]
}

export interface MixPorPersona {
  /** Mesas de salón de la base (sin dueños, regalías totales ni menú cerrado). */
  mesas:            number
  mesasConPax:      number
  personas:         number
  /** N2, de 0 a 1. `null` sin mesas. */
  cobertura:        number | null
  mesasConTapa:     number
  /** N3, de 0 a 1. `null` sin mesas. */
  pctMesasConTapa:  number | null
  /** N1 por clase (en el orden del bloque: en la mañana, mediodía primero). */
  clases:           ClasePorPersona[]
  /** N4 por tamaño de mesa. */
  porTamano:        (CorteMix & { tamano: TamanoMesa })[]
  /** N4 con y sin principal. */
  porPrincipal:     (CorteMix & { principal: boolean })[]
  /** Facturas sin personas y sin pedido: posibles partes de una cuenta dividida (quedan fuera de N1). */
  sinPaxSinPedido:  number
  sinPax:           number
  fuera:            { duenos: number; regalia: number; menu: number }
  inferidas:        number
  /** Cobertura < 80 %: N1 va en gris con aviso. */
  coberturaBaja:    boolean
  /** Menos de 30 mesas: todo en gris. */
  muestraChica:     boolean
}

const div = (a: number, b: number): number | null => (b > 0 ? a / b : null)

function ordenClases(turno: FiltroTurno): ClaseMix[] {
  // En el turno mañana el bloque muestra mediodía primero (spec §6).
  return turno === 'mañana' ? ['mediodia', ...CLASES_MIX.filter(c => c !== 'mediodia')] : [...CLASES_MIX]
}

function corte(grupos: VentasMixRpc['grupos'], orden: ClaseMix[]): CorteMix {
  const mesas = grupos.reduce((s, g) => s + g.mesas, 0)
  const personas = grupos.reduce((s, g) => s + g.personas, 0)
  return {
    mesas, personas,
    clases: orden.map(clase => {
      const unidades = grupos.reduce((s, g) => s + g.unidades[clase], 0)
      return { clase, unidades, porPersona: div(unidades, personas), incluidas: grupos.reduce((s, g) => s + g.incluidas[clase], 0) }
    }),
  }
}

/** N1–N4 de un período, para Todo, Mañana o Noche (turno de la CAJA, como «Resumen»). */
export function mixPorPersona(rpc: VentasMixRpc, turno: FiltroTurno = 'todo'): MixPorPersona {
  const tus = rpc.turnos.filter(t => turno === 'todo' || t.turno === turno)
  const gs = rpc.grupos.filter(g => turno === 'todo' || g.turno === turno)
  const suma = (k: keyof TurnoMixRpc) => tus.reduce((s, t) => s + (t[k] as number), 0)
  const mesas = suma('mesas')
  const mesasConPax = suma('mesasConPax')
  const orden = ordenClases(turno)
  const total = corte(gs, orden)
  const cobertura = div(mesasConPax, mesas)
  return {
    mesas, mesasConPax, personas: suma('personas'),
    cobertura,
    mesasConTapa: suma('mesasConTapa'),
    pctMesasConTapa: div(suma('mesasConTapa'), mesas),
    clases: total.clases,
    porTamano: TAMANOS.map(tamano => ({ tamano, ...corte(gs.filter(g => g.tamano === tamano), orden) })),
    porPrincipal: [true, false].map(principal => ({ principal, ...corte(gs.filter(g => g.principal === principal), orden) })),
    sinPaxSinPedido: suma('sinPaxSinPedido'),
    sinPax: suma('sinPax'),
    fuera: { duenos: suma('fueraDuenos'), regalia: suma('fueraRegalia'), menu: suma('fueraMenu') },
    inferidas: suma('inferidas'),
    coberturaBaja: cobertura !== null && cobertura < COBERTURA_MINIMA,
    muestraChica: mesas < MESAS_MUESTRA_CHICA,
  }
}

/** Cambio de N1 de una clase contra una base, en %. `null` sin comparación (nunca −100 %). */
export function cambioPorPersona(actual: number | null, base: number | null): number | null {
  if (actual === null || base === null || base === 0) return null
  return ((actual - base) / base) * 100
}

// ── N5–N9 (tapas y postres por salonero) ──────────────────────────────────────────────────────────────────────

export interface Tapas {
  mesas:          number
  mesasConTapa:   number
  uTapa:          number
  uComida:        number
  netaTapaCts:    number
  netaComidaCts:  number
  mesasConPostre: number
  uPostre:        number
  /** N5: tapas cada 10 productos de comida. */
  n5:            number | null
  /** N6: % de la neta de comida que es tapa. */
  n6:            number | null
  /** N7: % de mesas con al menos una tapa. */
  n7:            number | null
  /** N8 (mig 263): postres cada 10 productos de comida. */
  n8:            number | null
  /** N9 (mig 263): % de mesas con al menos un postre. */
  n9:            number | null
}

export type BaseTapas = Omit<Tapas, 'n5' | 'n6' | 'n7' | 'n8' | 'n9'>

export const VACIO: Readonly<BaseTapas> = { mesas: 0, mesasConTapa: 0, uTapa: 0, uComida: 0, netaTapaCts: 0, netaComidaCts: 0, mesasConPostre: 0, uPostre: 0 }

export function conIndicadores(b: BaseTapas): Tapas {
  return {
    ...b,
    n5: b.uComida > 0 ? (b.uTapa / b.uComida) * 10 : null,
    n6: b.netaComidaCts > 0 ? (b.netaTapaCts / b.netaComidaCts) * 100 : null,
    n7: b.mesas > 0 ? (b.mesasConTapa / b.mesas) * 100 : null,
    n8: b.uComida > 0 ? (b.uPostre / b.uComida) * 10 : null,
    n9: b.mesas > 0 ? (b.mesasConPostre / b.mesas) * 100 : null,
  }
}

/** Suma dos bases (de un salonero-día o de una persona ya armada). */
export function sumar(a: BaseTapas, s: SaloneroMixRpc | BaseTapas): BaseTapas {
  return {
    mesas: a.mesas + s.mesas, mesasConTapa: a.mesasConTapa + s.mesasConTapa, uTapa: a.uTapa + s.uTapa,
    uComida: a.uComida + s.uComida, netaTapaCts: a.netaTapaCts + s.netaTapaCts, netaComidaCts: a.netaComidaCts + s.netaComidaCts,
    mesasConPostre: a.mesasConPostre + s.mesasConPostre, uPostre: a.uPostre + s.uPostre,
  }
}

/**
 * N5–N9 por salonero, con el MISMO nombre que usa «Equipo» (`nombreSalonero`: login + día → persona). Una persona con
 * dos logins es una fila. `nombres` = login → nombre (`getSaloneroNombres`).
 */
export function tapasPorSalonero(rpc: VentasMixRpc, nombres: Record<string, string>): Map<string, Tapas> {
  const acc = new Map<string, BaseTapas>()
  for (const s of rpc.saloneros) {
    const n = nombreSalonero(s.login, nombres, s.diaCR)
    acc.set(n, sumar(acc.get(n) ?? VACIO, s))
  }
  return new Map([...acc].map(([n, b]) => [n, conIndicadores(b)]))
}

/** N5–N9 del local entero (todas las mesas de salón de la base, también las de caja), por turno o todo. */
export function tapasDelLocal(rpc: VentasMixRpc, turno: FiltroTurno = 'todo'): Tapas {
  const b = rpc.turnos.filter(t => turno === 'todo' || t.turno === turno).reduce((a, t) => sumar(a, {
    mesas: t.mesas, mesasConTapa: t.mesasConTapa, uTapa: t.uTapa, uComida: t.uComida,
    netaTapaCts: t.netaTapaCts, netaComidaCts: t.netaComidaCts, mesasConPostre: t.mesasConPostre, uPostre: t.uPostre,
  }), VACIO)
  return conIndicadores(b)
}

/** Personas mínimas para mostrar promedio o mediana del equipo en Mi Rendimiento (regla de la 194). */
export const K_EQUIPO = 4

type Indicador = 'n5' | 'n6' | 'n7' | 'n8' | 'n9'
export interface ResumenEquipoTapas { de: number; promedio: Record<Indicador, number | null> }

/** Promedio por persona del equipo (personas con mesas). `null` con menos de 4: ni siquiera cuántas son. */
export function promedioEquipo(porNombre: Map<string, Tapas>): ResumenEquipoTapas | null {
  const filas = [...porNombre.values()].filter(t => t.mesas > 0)
  if (filas.length < K_EQUIPO) return null
  const prom = (k: Indicador) => {
    const v = filas.map(f => f[k]).filter((x): x is number => x !== null)
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
  }
  return { de: filas.length, promedio: { n5: prom('n5'), n6: prom('n6'), n7: prom('n7'), n8: prom('n8'), n9: prom('n9') } }
}

/** «Antes» solo con períodos de menos de estos días: la 255 hace lo mismo en la base (P2, una sola lectura). */
export const DIAS_MAX_ANTES = 200

export const diasEntre = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)

/** El período anterior del mismo largo, pegado antes del elegido. */
export function periodoAnterior(desde: string, hasta: string): { desde: string; hasta: string } {
  const n = diasEntre(desde, hasta) + 1
  return { desde: sumarDias(desde, -n), hasta: sumarDias(desde, -1) }
}
