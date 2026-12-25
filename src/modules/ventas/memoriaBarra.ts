// El período elegido, recordado entre pestañas aunque se entre por el menú lateral o la barra inferior, cuyos enlaces
// (`/ventas?tab=…`) no lo traen (rediseño de usabilidad, dic-2026, PR 2).
//
// La dirección sigue mandando: si trae período, vale ese. La memoria vive solo mientras la app está abierta (no se guarda
// en el aparato), es de quien la usó y del día: al cambiar de persona o de día vuelve a los valores de siempre. Un enlace
// abierto desde afuera es una carga nueva, sin memoria: abre lo mismo que siempre abrió.
import { escribirBarra, leerBarra, PERIODO_POR_DEFECTO, type EstadoBarra } from './barraVentasV2'
import type { TipoPeriodoV2 } from './periodos'
import type { Tab } from './ventasTabs'

/** Las pestañas con el filtro de período, con el que abre cada una si no hay nada elegido. */
export const PERIODO_DE_VISTA: Readonly<Partial<Record<Tab, TipoPeriodoV2>>> = {
  resumen: PERIODO_POR_DEFECTO, productos: PERIODO_POR_DEFECTO, equipo: PERIODO_POR_DEFECTO, regalias: PERIODO_POR_DEFECTO,
  tiempos: 'mesALaFecha',
}

let memoria: { quien: string; dia: string; barra: EstadoBarra } | null = null

/** Guarda lo que se está mirando. «Hoy» no es un período: no pisa el último elegido. */
export function recordarBarra(vista: Tab, sp: URLSearchParams, quien: string, dia: string): void {
  const porDefecto = PERIODO_DE_VISTA[vista]
  if (!porDefecto) return
  const barra = leerBarra(sp, porDefecto)
  if (barra.tipo !== 'hoy') memoria = { quien, dia, barra }
}

export function olvidarBarra(): void { memoria = null }

/**
 * La dirección de una vista completada con lo recordado, o `null` si no hay nada que completar (ya trae período, no hay
 * memoria, o abriría igual sin tocarla). A «En vivo» solo le pasa el local: no tiene período.
 */
export function completarBarra(vista: Tab, sp: URLSearchParams, quien: string, dia: string): URLSearchParams | null {
  if (!memoria || memoria.quien !== quien || memoria.dia !== dia) return null
  const m = memoria.barra
  if (vista === 'envivo') {
    if (sp.has('local') || !m.local) return null
    const out = new URLSearchParams(sp)
    out.set('local', m.local)
    return out
  }
  const porDefecto = PERIODO_DE_VISTA[vista]
  if (!porDefecto || sp.has('p')) return null
  const suelta = leerBarra(sp, porDefecto)
  const llena: EstadoBarra = { ...m, local: suelta.local ?? m.local, comparar: sp.has('c') ? suelta.comparar : m.comparar }
  const igual = (['local', 'tipo', 'dia', 'desde', 'hasta', 'comparar'] as const).every(k => (suelta[k] ?? null) === (llena[k] ?? null))
  return igual ? null : escribirBarra(sp, llena)
}
