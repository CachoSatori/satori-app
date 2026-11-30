// ── Pulso · la lectura (SOLO LECTURA) ───────────────────────────────────────────────────────────────────────────────
//
// Las mismas funciones que Ventas v2, sin nada nuevo en la base:
//   · `cargarLecturaDeRangos` (resumenV2Datos.ts → `pos_ventas_resumen`, mig 190): ayer, su base, el año pasado, la
//     quincena y su base, las 8 semanas de la meta y, los lunes y el día 1, la semana y el mes cerrados con sus bases.
//     Se juntan y se estiran en tramos (≈ 2 pedidos: un tramo continuo de unas 9 semanas y unos días del año pasado).
//   · `getVentasProductos` (`pos_ventas_productos`, mig 198): ayer y el mismo día de la semana anterior; el día 1, además,
//     el mes cerrado y el anterior (G18, G19).
//   · `cargarTiempos` (`pos_ventas_tiempos`, mig 193): ayer y su base, un día cada uno (G7, G8).
//   · `getMetas` (`ventas_metas`): la meta del mes de ayer, solo en el local principal, como «Resumen» (G6, G17).
//   · `getLatidoVentas` (`pos_ventas_latido`, mig 067): si el PoS respondió después del cierre de ayer (G11).
// Cada función valida el rol adentro (Pulso no agrega permisos). Un error de una fuente no tumba a las otras: sus
// tarjetas no salen y se cuentan como «no se pudieron leer».

import { getLatidoVentas, getVentasProductos } from '../../shared/api/posNdf'
import { getMetas } from '../../shared/api/ventas'
import { cargarLecturaDeRangos } from '../ventas/resumenV2Datos'
import { cargarTiempos } from '../ventas/tiemposV2Datos'
import { LOCAL_POR_DEFECTO } from '../ventas/ventasDiasDesdePos'
import { estadoLatido, periodosDelPulso, rangosDelPulso, type EntradaPulso } from './pulso'

export interface CargaPulso {
  entrada: EntradaPulso
  /** Mensaje del error de la lectura principal (190), si falló. */
  error:   string | null
}

const msg = (e: unknown) => (e instanceof Error ? e.message : 'No se pudo leer el PoS')
const valor = <T>(r: PromiseSettledResult<T>): T | null => (r.status === 'fulfilled' ? r.value : null)

export async function cargarPulsoGerencia(local: string, nombreLocal: string, D: string): Promise<CargaPulso> {
  const periodos = periodosDelPulso(D)
  const N = periodos.ayer.N
  const bP = periodos.ayer.bases.anteriorEquivalente
  const mes = periodos.mes
  const mesBase = mes?.bases.anteriorEquivalente ?? null
  // Las metas de «Metas» son del local principal (igual que «Resumen»): en otro local no se piden y G6/G17 no la usan.
  const conMeta = local === LOCAL_POR_DEFECTO
  const [lectura, prodAyer, prodBase, latido, tAyer, tBase, metas, prodMes, prodMesBase] = await Promise.allSettled([
    // Sin los nombres de los saloneros: ninguna tarjeta los usa (§4.1).
    cargarLecturaDeRangos(local, rangosDelPulso(periodos), { nombres: false }),
    getVentasProductos(local, N, N),
    bP ? getVentasProductos(local, bP.desde, bP.hasta) : Promise.resolve(null),
    getLatidoVentas(local),
    cargarTiempos(local, { desde: N, hasta: N }),
    bP ? cargarTiempos(local, { desde: bP.desde, hasta: bP.hasta }) : Promise.resolve(null),
    conMeta ? getMetas() : Promise.resolve(null),
    mes ? getVentasProductos(local, mes.desde, mes.hasta) : Promise.resolve(null),
    mesBase ? getVentasProductos(local, mesBase.desde, mesBase.hasta) : Promise.resolve(null),
  ])
  const entrada: EntradaPulso = {
    D, nombreLocal, periodos,
    lectura: valor(lectura),
    productos: prodAyer.status === 'fulfilled' && prodBase.status === 'fulfilled'
      ? { ayer: prodAyer.value, base: prodBase.value }
      : null,
    latido: latido.status === 'fulfilled' && latido.value.acceso
      ? estadoLatido(latido.value.ultimoPollAt, N, true)
      : 'desconocido',
    tiempos: tAyer.status === 'fulfilled' && tBase.status === 'fulfilled'
      ? { ayer: tAyer.value, base: tBase.value }
      : null,
    ...(conMeta ? { meta: metas.status === 'fulfilled' ? (metas.value?.restaurante?.[N.slice(0, 7)] ?? 0) : null } : {}),
    ...(mes ? {
      productosMes: prodMes.status === 'fulfilled' && prodMes.value && prodMesBase.status === 'fulfilled'
        ? { mes: prodMes.value, base: prodMesBase.value }
        : null,
    } : {}),
  }
  return { entrada, error: lectura.status === 'rejected' ? msg(lectura.reason) : null }
}
