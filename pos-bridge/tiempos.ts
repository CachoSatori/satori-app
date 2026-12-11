// ── pos-bridge · hora por plato (mig 250) ───────────────────────────────────────
//
// `FAC_PedidosDet` guarda, por línea comandada, cinco horas de pared de Costa Rica (datetime sin
// zona): `FechaRegistra` (comandada), `FechaEnvia` (enviada a cocina), `FechaPreparando`,
// `FechaPrepara` (lista) y `FechaSirve` (servida). Este módulo las TRAE y las PEGA a las líneas de
// la factura (`FAC_FacturasDet`), que son las que se guardan en `pos_ndf_ticket_lines`.
//
// Solo traer y guardar: ningún reporte, ningún cálculo de demora. Solo `SELECT` (pasa por
// `assertSoloSelect` en `db.ts`), con la MISMA conversión que `FechaRegistra` de la factura:
// `CONVERT(varchar(19), …, 120)` → `cierreConZona` (offset de CR explícito). Vacía o ilegible → null.
//
// EL CRUCE (fail-closed, nunca una hora inventada; mismo contrato que la mig 250 del PR #517):
//   `FAC_FacturasDet` no tiene un id de la línea del pedido. Se ata por (factura, código de producto): el pedido a la
//   factura por `FAC_Pedidos.NumeroFactura` y sus líneas por la clave real `(Periodo, Mes, Dia, NumeroPedido)`.
//   POR CADA HORA: si TODAS las líneas de pedido NO anuladas con ese producto tienen esa hora y es la MISMA, esa es la
//   hora de la línea de la factura; si no (el plato en dos rondas, alguna vacía), null. Una cuenta dividida sin pedido
//   o un pedido sin back-link no encuentran líneas → null. Se cuenta en el log (`lineas_con_hora=N/M`).
//   Los nombres de los campos son los de `HORAS_LINEA` de `src/shared/ndf/ingestNdf.ts` (#517).
//
// `FAC_PedidosDetApp` NO se lee en esta versión: no se sabe si duplica a `FAC_PedidosDet` (si lo hiciera, con horas
// distintas dejaría en null líneas que hoy cruzan). Queda para después del humo con datos reales.

import { texto } from '../src/shared/ndf/mapTicket.ts'
import type { EstadoFactura } from '../src/shared/ndf/mapTicket'
import type { LineaIngest, TicketIngest } from '../src/shared/ndf/ingestNdf.ts'

import { DESDE, ESTADOS_CERRADAS, FILTRO_INCREMENTAL, HASTA, filtroEstado } from './consulta.ts'
import { cierreConZona } from './consultaAgente.ts'
import { col, colOpt, q, type Esquema } from './esquema.ts'

/** Las cinco horas: clave del catálogo (`pedidosdet`) → campo de la línea (= `HORAS_LINEA` de ingestNdf, mig 250). */
export const HORAS_PEDIDOSDET = [
  ['fecharegistra',   'pedido_registra_en'],
  ['fechaenvia',      'pedido_envia_en'],
  ['fechapreparando', 'pedido_preparando_en'],
  ['fechaprepara',    'pedido_prepara_en'],
  ['fechasirve',      'pedido_sirve_en'],
] as const

export type CampoHora = (typeof HORAS_PEDIDOSDET)[number][1]
export type HorasLinea = Record<CampoHora, string | null>

export const HORAS_NULAS: HorasLinea = {
  pedido_registra_en: null, pedido_envia_en: null, pedido_preparando_en: null, pedido_prepara_en: null, pedido_sirve_en: null,
}

/** Estado de línea anulada (el mismo código que en facturas y pedidos). */
const ANULADA = 'X'

/**
 * ¿Se pueden leer las horas en esta instalación? La tabla de detalle con su clave y el código, la
 * clave del pedido y su back-link a la factura, y AL MENOS una de las cinco horas. Si no, no se
 * consulta nada y las líneas viajan como hoy (sin horas).
 */
export function puedeLeerTiempos(esq: Esquema): boolean {
  if (!esq.pedidosdet?.presente) return false
  if (['numeropedido', 'periodo', 'mes', 'dia', 'producto', 'cantidad'].some((c) => colOpt(esq, 'pedidosdet', c) === null)) return false
  if (['periodo', 'mes', 'dia', 'numeropedido'].some((c) => colOpt(esq, 'pedidos', c) === null)) return false
  return HORAS_PEDIDOSDET.some(([k]) => colOpt(esq, 'pedidosdet', k) !== null)
}

/**
 * Las líneas de pedido de las facturas de la ventana, con sus horas como TEXTO estilo 120.
 * Mismo filtro de estados, ventana y corte que `sqlFacturas`/`sqlDetalle`: lee exactamente las
 * facturas que se van a mandar, ni una más.
 */
export function sqlTiemposLineas(
  esq: Esquema,
  incremental = false,
  estados: readonly EstadoFactura[] = ESTADOS_CERRADAS,
): string {
  const F = `${q('dbo')}.${q(esq.facturas.tabla)}`
  const P = `${q('dbo')}.${q(esq.pedidos.tabla)}`
  const D = `${q('dbo')}.${q(esq.pedidosdet.tabla)}`
  const cf = (c: string) => q(col(esq, 'facturas', c))
  const cp = (c: string) => q(col(esq, 'pedidos', c))
  const cd = (c: string) => q(col(esq, 'pedidosdet', c))
  const estado = colOpt(esq, 'pedidosdet', 'estado')
  const hora = (k: string) => {
    const real = colOpt(esq, 'pedidosdet', k)
    return real ? `CONVERT(varchar(19), d.${q(real)}, 120)` : 'NULL'
  }
  const corte = incremental ? FILTRO_INCREMENTAL(`f.${cf('numero')}`) : ''

  return `SELECT
  CAST(f.${cf('numero')} AS varchar(40))            AS numero_factura,
  d.${cd('producto')}                               AS codigo,
  COALESCE(d.${cd('cantidad')}, 0)                  AS cantidad,
  ${estado ? `d.${q(estado)}` : 'NULL'}             AS estado,
${HORAS_PEDIDOSDET.map(([k, campo]) => `  ${hora(k)} AS ${campo}`).join(',\n')}
FROM ${D} d
INNER JOIN ${P} p
  ON p.${cp('numeropedido')} = d.${cd('numeropedido')}
 AND p.${cp('periodo')} = d.${cd('periodo')}
 AND p.${cp('mes')} = d.${cd('mes')}
 AND p.${cp('dia')} = d.${cd('dia')}
INNER JOIN ${F} f ON f.${cf('numero')} = p.${cp('numerofactura')}
WHERE ${filtroEstado(`f.${cf('estado')}`, estados)}
  AND f.${cf('fecha')} >= ${DESDE} AND f.${cf('fecha')} < ${HASTA}${corte}
ORDER BY f.${cf('numero')}`
}

/** Fila cruda de `sqlTiemposLineas`. */
export interface FilaTiempo {
  numero_factura: unknown
  codigo:         unknown
  cantidad:       unknown
  estado?:        unknown
  pedido_registra_en?:      unknown
  pedido_envia_en?: unknown
  pedido_preparando_en?:     unknown
  pedido_prepara_en?:          unknown
  pedido_sirve_en?:        unknown
}

/** Las cinco horas de una fila, cada una con zona explícita o null (nunca una fecha armada). */
/**
 * Pega las horas a las líneas de los tickets. Devuelve tickets NUEVOS (no muta) y el conteo.
 * Toda línea sale con las cinco claves: con hora si el cruce es exacto, null si no.
 */
export function pegarTiempos(
  tickets: readonly TicketIngest[],
  filas: readonly FilaTiempo[],
): { tickets: TicketIngest[]; conHora: number; lineas: number } {
  // factura → código → filas de pedido NO anuladas
  const idx = new Map<string, Map<string, FilaTiempo[]>>()
  for (const f of filas) {
    if ((texto(f.estado) ?? '').toUpperCase() === ANULADA) continue
    const nf = texto(f.numero_factura)
    const cod = texto(f.codigo)
    if (nf === null || cod === null) continue
    let porCod = idx.get(nf)
    if (!porCod) idx.set(nf, (porCod = new Map()))
    const l = porCod.get(cod)
    if (l) l.push(f)
    else porCod.set(cod, [f])
  }

  let conHora = 0, lineas = 0
  const out = tickets.map((t) => {
    const porCod = idx.get(String(t.numero_factura))
    const items: LineaIngest[] = t.items.map((it) => {
      lineas++
      const c = texto(it.codigo)
      const cands = c === null ? undefined : porCod?.get(c)
      if (!cands || cands.length === 0) return { ...it, ...HORAS_NULAS }
      const h = { ...HORAS_NULAS }
      for (const [, campo] of HORAS_PEDIDOSDET) {
        const vals = cands.map((f) => cierreConZona(f[campo]))
        // TODAS con hora y la MISMA: es la hora de ese plato. Si no, null (nunca elegir una).
        h[campo] = vals.every((v) => v !== null && v === vals[0]) ? vals[0] : null
      }
      if (Object.values(h).some((v) => v !== null)) conHora++
      return { ...it, ...h }
    })
    return { ...t, items }
  })
  return { tickets: out, conHora, lineas }
}
