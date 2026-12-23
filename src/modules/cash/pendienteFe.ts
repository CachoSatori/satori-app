// (16-dic, mig 272) Pendientes generados por la factura electrónica de un servicio marcado. La base escribe la descripción
// «proveedor · FE <consecutivo> · <mes> · vence AAAA-MM-DD · fact AAAA-MM-DD» (y «⚠ REVISAR: …» delante si llegó una nota
// de crédito, cambió el total o —mig 289— Hacienda la rechazó o se pasó a otra empresa, personal u otro local). Acá solo se
// lee: quien paga ve que vino de la FE, cuándo vence y, entero, el aviso. No toca plata ni la vía de pago.

const RE_FE = /·\s*FE\s+\S+\s+·\s+[^·]+·\s*vence\s+(\d{4}-\d{2}-\d{2})\s+·\s*fact\s+\d{4}-\d{2}-\d{2}/

export interface InfoPendienteFe {
  vence: string            // AAAA-MM-DD
  dias: number             // vence − hoy (negativo = vencida)
  revisar: boolean         // NC, total cambiado, rechazo de Hacienda o reclasificada (289): no pagar sin revisar
}

const diasEntre = (desde: string, hasta: string): number =>
  Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86_400_000)

/** null si el pendiente no lo generó una FE (o la descripción no se entiende). `hoy` en CR (todayCR()). */
export function infoPendienteFe(descripcion: string | null | undefined, hoy: string): InfoPendienteFe | null {
  const d = String(descripcion ?? '')
  const m = RE_FE.exec(d)
  if (!m || Number.isNaN(Date.parse(`${m[1]}T00:00:00Z`))) return null
  return { vence: m[1], dias: diasEntre(hoy, m[1]), revisar: d.startsWith('⚠ REVISAR:') }
}

/** Texto corto para la fila de Pendientes. */
export function textoVence(i: InfoPendienteFe): string {
  if (i.dias < 0) return `Vencida hace ${-i.dias} día${i.dias === -1 ? '' : 's'} (${i.vence})`
  if (i.dias === 0) return `Vence hoy (${i.vence})`
  return `Vence en ${i.dias} día${i.dias === 1 ? '' : 's'} (${i.vence})`
}

// ── «Ya cargado a mano» y «sin pago» (mig 272) ─────────────────────────────────────────────────────────────────────────
// cubiertas: un pago cargado a mano que ya cubre la FE de un servicio marcado (la base no creó otro pendiente).
// sinPago: FE de un servicio marcado que quedó SIN pago porque se borró en Caja su pendiente o el pago a mano que la cubría
// (estado «borrado»), o una NOTA DE DÉBITO de un servicio marcado (mig 289: estado «revisar» SIN movimiento; la base no crea
// pendiente para la ND): se avisa arriba de Pendientes. Sin la 272, sin rol o sin red: vacío (la pantalla queda como antes).
export interface FeCubierta { consecutivo: string | null; vence: string | null }
/** La línea de la fila (y del detalle) de un pago a mano que ya cubre la factura de un servicio. */
export const textoFeCubierta = (c: FeCubierta): string =>
  `🧾 Este pago ya cubre la factura electrónica${c.consecutivo ? ` FE ${c.consecutivo}` : ''}${c.vence ? ` (vence ${c.vence})` : ''}: no se creó otro pendiente`
export interface FeSinPago { comprobante_id: string; supplier_id: string | null; consecutivo: string | null; vence: string | null; motivo: string | null; nd?: boolean }
export interface FeServicios { cubiertas: Map<string, FeCubierta>; sinPago: FeSinPago[] }

type Sel = { from: (t: string) => { select: (c: string) => { in: (k: string, v: unknown[]) => PromiseLike<{ data: unknown; error: unknown }> } } }

/** Días que el aviso «sin pago» queda arriba de Pendientes. */
export const DIAS_AVISO_SIN_PAGO = 45

export async function leerFeServicios(hoy: string): Promise<FeServicios> {
  const out: FeServicios = { cubiertas: new Map(), sinPago: [] }
  try {
    const sb = (await import('../../shared/api/supabase')).supabase as unknown as Sel
    const { data, error } = await sb.from('caja_pendiente_fe')
      .select('comprobante_id, supplier_id, cash_movement_id, pago_mano_id, consecutivo, vence, motivo, estado, actualizado_en')
      .in('estado', ['ya_cargado', 'borrado', 'revisar'])
    if (error || !Array.isArray(data)) return out
    const desde = Date.parse(`${hoy}T00:00:00Z`) - DIAS_AVISO_SIN_PAGO * 86_400_000
    type Fila = FeSinPago & { cash_movement_id: string | null; pago_mano_id: string | null; estado: string; actualizado_en: string | null }
    for (const r of data as Fila[]) {
      const reciente = Date.parse(r.actualizado_en ?? '') >= desde
      // «revisar» CON movimiento es un pendiente de Caja (su aviso va en la fila); SIN movimiento, la ND de la 289
      const nd = r.estado === 'revisar' && !r.cash_movement_id
      if (r.estado === 'ya_cargado' && r.pago_mano_id) out.cubiertas.set(r.pago_mano_id, { consecutivo: r.consecutivo, vence: r.vence })
      else if ((r.estado === 'borrado' || nd) && reciente)
        out.sinPago.push({ comprobante_id: r.comprobante_id, supplier_id: r.supplier_id, consecutivo: r.consecutivo, vence: r.vence, motivo: r.motivo,
                           ...(nd ? { nd: true } : {}) })
    }
  } catch { /* sin datos: la pantalla sigue igual */ }
  return out
}

/** Fecha corta para el celular (DD/MM). */
export const diaMes = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
