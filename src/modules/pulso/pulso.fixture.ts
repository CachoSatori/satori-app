// Datos FICTICIOS para las pruebas de Pulso (no se importa desde la app). Montos redondos, productos «Ejemplo».
import type { LineaNdfRow, TicketVentaRow, VentaProductoRpc, VentasProductosRpc } from '../../shared/api/posNdf'
import { l, t } from '../ventas/resumenV2.fixture'
import { armarLectura, type Lectura } from '../ventas/resumenV2'
import { sumarDias } from '../ventas/periodos'

export interface Dia { fecha: string; facturas: number; monto: number; pax: number }

/** `facturas` facturas de salón el día `fecha` (19:00 CR), de `monto` cada una y `pax` personas cada una. */
export function lecturaDe(dias: readonly Dia[], nombres: Record<string, string> = {}): Lectura {
  const tickets: TicketVentaRow[] = []
  const lineas: LineaNdfRow[] = []
  for (const d of dias) {
    for (let k = 0; k < d.facturas; k++) {
      const id = `${d.fecha}-${k}`
      tickets.push(t({
        id, fecha_registra: `${d.fecha}T19:00:00-06:00`, fecha_cierra: `${d.fecha}T20:30:00-06:00`,
        total_crc: d.monto, pax: d.pax, pax_articulo: d.pax,
      }))
      lineas.push(l(id, d.monto))
    }
  }
  return armarLectura(tickets, lineas, nombres)
}

/** Todos los días de [desde, hasta] con lo mismo. */
export function rangoDe(desde: string, hasta: string, facturas: number, monto: number, pax: number): Dia[] {
  const out: Dia[] = []
  for (let f = desde; f <= hasta; f = sumarDias(f, 1)) out.push({ fecha: f, facturas, monto, pax })
  return out
}

export const prod = (nombre: string, unidades: number, montoCts: number, categoria = 'comida'): VentaProductoRpc => ({
  codigo: nombre.replace(/\s+/g, '-'), nombre, familia: categoria === 'bebida' ? 3 : 2, canal: 'salon',
  unidades, montoCts, facturas: 1, categoria, unidadesCero: 0,
})

export const rpcProductos = (productos: VentaProductoRpc[]): VentasProductosRpc => ({
  productos, meses: [], catalogo: [], familias: [], sinLineas: { facturas: 0, cts: 0 },
  netaCts: productos.reduce((s, p) => s + p.montoCts, 0),
})
