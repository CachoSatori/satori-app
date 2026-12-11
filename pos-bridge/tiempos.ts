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
// EL CRUCE (fail-closed, nunca una hora inventada):
//   `FAC_FacturasDet` no tiene un id de la línea del pedido. Se ata por (factura, código de producto)
//   y SOLO si es inequívoco: exactamente UNA línea de pedido no anulada con ese código entre los
//   pedidos de la factura, exactamente UNA línea de factura con ese código, y la MISMA cantidad.
//   Cualquier otra cosa (dos rondas del mismo plato, cuenta dividida, compuestos) → las cinco en null.
//   Se cuenta en el log (`lineas_con_hora=N/M`) para medir la cobertura antes de usar el dato.
//
// `FAC_PedidosDetApp` NO se lee en esta versión: no se sabe si duplica a `FAC_PedidosDet`, y con el
// cruce inequívoco una duplicación dejaría en null líneas que hoy cruzan. Queda para después del humo.

import { texto } from '../src/shared/ndf/mapTicket.ts'
import type { EstadoFactura } from '../src/shared/ndf/mapTicket'
import type { LineaIngest, TicketIngest } from '../src/shared/ndf/ingestNdf.ts'

import { DESDE, ESTADOS_CERRADAS, FILTRO_INCREMENTAL, HASTA, filtroEstado } from './consulta.ts'
import { cierreConZona } from './consultaAgente.ts'
import { col, colOpt, q, type Esquema } from './esquema.ts'

/** Las cinco horas: clave del catálogo (`pedidosdet`) → campo de la línea en la base. */
export const HORAS_LINEA = [
  ['fecharegistra',   'comandada_en'],
  ['fechaenvia',      'enviada_cocina_en'],
  ['fechapreparando', 'preparando_en'],
  ['fechaprepara',    'lista_en'],
  ['fechasirve',      'servida_en'],
] as const

export type CampoHora = (typeof HORAS_LINEA)[number][1]
export type HorasLinea = Record<CampoHora, string | null>

export const HORAS_NULAS: HorasLinea = {
  comandada_en: null, enviada_cocina_en: null, preparando_en: null, lista_en: null, servida_en: null,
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
  return HORAS_LINEA.some(([k]) => colOpt(esq, 'pedidosdet', k) !== null)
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
${HORAS_LINEA.map(([k, campo]) => `  ${hora(k)} AS ${campo}`).join(',\n')}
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
  comandada_en?:      unknown
  enviada_cocina_en?: unknown
  preparando_en?:     unknown
  lista_en?:          unknown
  servida_en?:        unknown
}

const cant = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(String(v).trim())
  return Number.isFinite(n) ? n : null
}

/** Las cinco horas de una fila, cada una con zona explícita o null (nunca una fecha armada). */
export function horasDeFila(f: FilaTiempo): HorasLinea {
  const out = { ...HORAS_NULAS }
  for (const [, campo] of HORAS_LINEA) out[campo] = cierreConZona(f[campo])
  return out
}

/**
 * Pega las horas a las líneas de los tickets. Devuelve tickets NUEVOS (no muta) y el conteo.
 * Toda línea sale con las cinco claves: con hora si el cruce es inequívoco, null si no.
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
    const enFactura = new Map<string, number>()
    for (const it of t.items) {
      const c = texto(it.codigo)
      if (c !== null) enFactura.set(c, (enFactura.get(c) ?? 0) + 1)
    }
    const items: LineaIngest[] = t.items.map((it) => {
      lineas++
      const c = texto(it.codigo)
      const cands = c === null ? undefined : porCod?.get(c)
      const unica = c !== null && cands?.length === 1 && enFactura.get(c) === 1
      const misma = unica && cant(cands![0].cantidad) !== null && cant(cands![0].cantidad) === cant(it.cantidad)
      if (!misma) return { ...it, ...HORAS_NULAS }
      const h = horasDeFila(cands![0])
      if (Object.values(h).some((v) => v !== null)) conHora++
      return { ...it, ...h }
    })
    return { ...t, items }
  })
  return { tickets: out, conHora, lineas }
}
