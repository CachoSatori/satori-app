// (16-dic, mig 272) Pendientes generados por la factura electrónica de un servicio marcado. La base escribe la descripción
// «proveedor · FE <consecutivo> · <mes> · vence AAAA-MM-DD · fact AAAA-MM-DD» (y «⚠ REVISAR: …» delante si llegó una nota
// de crédito). Acá solo se lee: quien paga ve que vino de la FE y cuándo vence. No toca plata ni la vía de pago.

const RE_FE = /·\s*FE\s+\S+\s+·\s+[^·]+·\s*vence\s+(\d{4}-\d{2}-\d{2})\s+·\s*fact\s+\d{4}-\d{2}-\d{2}/

export interface InfoPendienteFe {
  vence: string            // AAAA-MM-DD
  dias: number             // vence − hoy (negativo = vencida)
  revisar: boolean         // llegó una nota de crédito o cambió el total: no pagar sin revisar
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
// (estado «borrado»): se avisa arriba de Pendientes. Sin la 272, sin rol o sin red: vacío (la pantalla queda como antes).
export interface FeCubierta { consecutivo: string | null; vence: string | null }
export interface FeSinPago { comprobante_id: string; supplier_id: string | null; consecutivo: string | null; vence: string | null; motivo: string | null }
export interface FeServicios { cubiertas: Map<string, FeCubierta>; sinPago: FeSinPago[] }

type Sel = { from: (t: string) => { select: (c: string) => { in: (k: string, v: unknown[]) => PromiseLike<{ data: unknown; error: unknown }> } } }

/** Días que el aviso «sin pago» queda arriba de Pendientes. */
export const DIAS_AVISO_SIN_PAGO = 45

export async function leerFeServicios(hoy: string): Promise<FeServicios> {
  const out: FeServicios = { cubiertas: new Map(), sinPago: [] }
  try {
    const sb = (await import('../../shared/api/supabase')).supabase as unknown as Sel
    const { data, error } = await sb.from('caja_pendiente_fe')
      .select('comprobante_id, supplier_id, pago_mano_id, consecutivo, vence, motivo, estado, actualizado_en').in('estado', ['ya_cargado', 'borrado'])
    if (error || !Array.isArray(data)) return out
    const desde = Date.parse(`${hoy}T00:00:00Z`) - DIAS_AVISO_SIN_PAGO * 86_400_000
    for (const r of data as (FeSinPago & { pago_mano_id: string | null; estado: string; actualizado_en: string | null })[]) {
      if (r.estado === 'ya_cargado' && r.pago_mano_id) out.cubiertas.set(r.pago_mano_id, { consecutivo: r.consecutivo, vence: r.vence })
      else if (r.estado === 'borrado' && Date.parse(r.actualizado_en ?? '') >= desde)
        out.sinPago.push({ comprobante_id: r.comprobante_id, supplier_id: r.supplier_id, consecutivo: r.consecutivo, vence: r.vence, motivo: r.motivo })
    }
  } catch { /* sin datos: la pantalla sigue igual */ }
  return out
}

/** Fecha corta para el celular (DD/MM). */
export const diaMes = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
