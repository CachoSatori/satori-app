// El período elegido, recordado entre pestañas aunque se entre por el menú lateral o la barra inferior, cuyos enlaces
// (`/ventas?tab=…`) no lo traen (rediseño de usabilidad, dic-2026, PR 2).
//
// La dirección sigue mandando: si trae período, vale ese. La memoria vive solo mientras la app está abierta (no se guarda
// en el aparato), es de quien la usó y del día: al cambiar de persona o de día vuelve a los valores de siempre. Un enlace
// abierto desde afuera es una carga nueva, sin memoria: abre lo mismo que siempre abrió.
import { COMPARAR_POR_DEFECTO, escribirBarra, leerBarra, PERIODO_POR_DEFECTO, type Comparar, type EstadoBarra } from './barraVentasV2'
import type { TipoPeriodoV2 } from './periodos'
import type { Tab } from './ventasTabs'

/** Las pestañas con el filtro de período, con el que abre cada una si no hay nada elegido. */
export const PERIODO_DE_VISTA: Readonly<Partial<Record<Tab, TipoPeriodoV2>>> = {
  resumen: PERIODO_POR_DEFECTO, productos: PERIODO_POR_DEFECTO, regalias: PERIODO_POR_DEFECTO,
  // «Equipo», en el mes en curso (decisión del dueño, 25-dic). De acá lo leen la pantalla, su ficha y sus tres secciones.
  tiempos: 'mesALaFecha', equipo: 'mesALaFecha',
}

/** Solo lo que la persona ELIGIÓ (lo que está escrito en la dirección). Un valor por defecto no se hereda. */
interface Elegido {
  periodo:  Pick<EstadoBarra, 'tipo' | 'dia' | 'desde' | 'hasta'> | null
  local:    string | null
  comparar: Comparar | null
}
let memoria: ({ quien: string; dia: string } & Elegido) | null = null

/** Guarda lo elegido en la vista que se está mirando. «Hoy» no es un período: no pisa el último elegido. */
export function recordarBarra(vista: Tab, sp: URLSearchParams, quien: string, dia: string): void {
  const porDefecto = PERIODO_DE_VISTA[vista]
  if (!porDefecto) return
  const { tipo, dia: d, desde, hasta, local, comparar } = leerBarra(sp, porDefecto)
  if (tipo === 'hoy') return
  memoria = {
    quien, dia, local,
    periodo:  sp.has('p') ? { tipo, dia: d, desde, hasta } : null,
    comparar: sp.has('c') ? comparar : null,
  }
}

export function olvidarBarra(): void { memoria = null }

/**
 * La dirección de una vista completada con lo elegido antes, o `null` si no hay nada que completar. Lo que la dirección ya
 * dice, gana. Sin período elegido cada vista abre en el suyo («Tiempos» y «Equipo» en «Mes», el resto en «Ayer»). A «En vivo» solo le
 * pasa el local: no tiene período.
 */
export function completarBarra(vista: Tab, sp: URLSearchParams, quien: string, dia: string): URLSearchParams | null {
  if (!memoria || memoria.quien !== quien || memoria.dia !== dia) return null
  const m = memoria
  const porDefecto = PERIODO_DE_VISTA[vista]
  if (sp.has('p') || (!porDefecto && vista !== 'envivo')) return null
  const suelta = leerBarra(sp, porDefecto)
  let out = new URLSearchParams(sp)
  if (porDefecto && m.periodo) out = escribirBarra(sp, { ...suelta, ...m.periodo })
  if (!sp.has('local') && m.local) out.set('local', m.local)
  if (porDefecto && !sp.has('c') && m.comparar && m.comparar !== COMPARAR_POR_DEFECTO) out.set('c', m.comparar)
  return out.toString() === sp.toString() ? null : out
}
