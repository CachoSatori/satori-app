/**
 * El orden de «Recetas por revisar» en la tablet del jefe: qué parte de la venta destraba cada ficha. Sale de lo que ya se
 * ligó (código del PoS → ficha) y se guarda con `recetario_preguntas_prioridad` (280), que solo acepta al dueño y reemplaza
 * la del local entera; la base suma sola la venta de cada plato a sus preparaciones. Viaja la parte (0 a 1), nunca un monto.
 *
 * Se actualiza cuando el dueño abre «Salud» o liga algo. Lo que liga otro rol entra la próxima vez que entre él.
 */
import { leerVendidos, leerVinculos } from '../../../shared/api/recetarioVinculos'
import { recetasPrioridad } from '../../../shared/api/recetasEncuesta'
import type { VentasProductosRpc } from '../../../shared/api/posNdf'
import { itemsPrioridad, parejasLigadas, ventaPorCodigo, type ItemPrioridad } from '../encuesta/prioridad'
import { decididos, type Vinculos } from '../venta/ventaLogica'

/** Código → ficha que vale hoy; null = «no gasta producto». */
export const ligadoHoy = (v: Vinculos): Map<string, string | null> => new Map(decididos(v).map(({ vale }) => [vale.codigo, vale.recetaId]))

/** Lo que se guarda; [] si no hay nada ligado a una ficha o no hubo venta: en ese caso no se toca lo que había. */
export const ordenDeLoLigado = (v: Vinculos, ventas: Pick<VentasProductosRpc, 'productos' | 'catalogo' | 'netaCts'>): ItemPrioridad[] =>
  itemsPrioridad(parejasLigadas(ventaPorCodigo(ventas).codigos, ligadoHoy(v)))

// Una a la vez: la última que se pide es la última que se guarda.
let cola: Promise<unknown> = Promise.resolve()

/** `leido`: lo que la pantalla ya leyó, para no pedirlo dos veces. false = no se pudo (queda el orden de antes). */
export function guardarOrden(local: string, desde: string, hasta: string, leido?: { vinculos: Vinculos; ventas: VentasProductosRpc }): Promise<boolean> {
  const hacer = async (): Promise<boolean> => {
    let x = leido
    if (!x) {
      const [v, ventas] = await Promise.all([leerVinculos(local), leerVendidos(local, desde, hasta)])
      if (!v.ok || !ventas) return false
      x = { vinculos: v.dato, ventas }
    }
    const items = ordenDeLoLigado(x.vinculos, x.ventas)
    return items.length === 0 || (await recetasPrioridad(local, items)).ok
  }
  const esta = cola.then(hacer).catch(() => false)
  cola = esta
  return esta
}
