// ── Pulso · la lectura (SOLO LECTURA) ───────────────────────────────────────────────────────────────────────────────
//
// Las mismas funciones que Ventas v2, sin nada nuevo en la base:
//   · `cargarLecturaDeRangos` (resumenV2Datos.ts → `pos_ventas_resumen`, mig 190): ayer, su base, el año pasado, la
//     quincena y su base, juntados y estirados en tramos (≈ 2 pedidos: unas 8 semanas y unos días del año pasado).
//   · `getVentasProductos` (`pos_ventas_productos`, mig 198): ayer y el mismo día de la semana anterior (2 pedidos).
//   · `getLatidoVentas` (`pos_ventas_latido`, mig 067): si el PoS respondió después del cierre de ayer (1 pedido).
// Cada función valida el rol adentro (Pulso no agrega permisos). Un error de una fuente no tumba a las otras.

import { getLatidoVentas, getVentasProductos } from '../../shared/api/posNdf'
import { cargarLecturaDeRangos } from '../ventas/resumenV2Datos'
import { estadoLatido, periodosDelPulso, rangosDelPulso, type EntradaPulso } from './pulso'

export interface CargaPulso {
  entrada: EntradaPulso
  /** Mensaje del error de la lectura principal (190), si falló. */
  error:   string | null
}

const msg = (e: unknown) => (e instanceof Error ? e.message : 'No se pudo leer el PoS')

export async function cargarPulsoGerencia(local: string, nombreLocal: string, D: string): Promise<CargaPulso> {
  const periodos = periodosDelPulso(D)
  const N = periodos.ayer.N
  const bP = periodos.ayer.bases.anteriorEquivalente
  const [lectura, prodAyer, prodBase, latido] = await Promise.allSettled([
    cargarLecturaDeRangos(local, rangosDelPulso(periodos)),
    getVentasProductos(local, N, N),
    bP ? getVentasProductos(local, bP.desde, bP.hasta) : Promise.resolve(null),
    getLatidoVentas(local),
  ])
  const entrada: EntradaPulso = {
    D, nombreLocal, periodos,
    lectura: lectura.status === 'fulfilled' ? lectura.value : null,
    productos: prodAyer.status === 'fulfilled' && prodBase.status === 'fulfilled'
      ? { ayer: prodAyer.value, base: prodBase.value }
      : null,
    latido: latido.status === 'fulfilled' && latido.value.acceso
      ? estadoLatido(latido.value.ultimoPollAt, N, true)
      : 'desconocido',
  }
  return { entrada, error: lectura.status === 'rejected' ? msg(lectura.reason) : null }
}
