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

// ── «Ya cargado a mano» (mig 272): un pago cargado a mano que ya cubre la factura electrónica de un servicio marcado ──
// La base no crea otro pendiente y deja el enlace (caja_pendiente_fe.pago_mano_id); acá se lee para avisarlo en la fila
// de ese pago. Sin la 272, sin rol o sin red: mapa vacío (la pantalla queda como antes).
export interface FeCubierta { consecutivo: string | null; vence: string | null }

type Sel = { from: (t: string) => { select: (c: string) => { eq: (k: string, v: unknown) => PromiseLike<{ data: unknown; error: unknown }> } } }

export async function leerPagosManoFe(): Promise<Map<string, FeCubierta>> {
  const out = new Map<string, FeCubierta>()
  try {
    const sb = (await import('../../shared/api/supabase')).supabase as unknown as Sel
    const { data, error } = await sb.from('caja_pendiente_fe').select('pago_mano_id, consecutivo, vence').eq('estado', 'ya_cargado')
    if (error || !Array.isArray(data)) return out
    for (const r of data as { pago_mano_id: string | null; consecutivo: string | null; vence: string | null }[])
      if (r.pago_mano_id) out.set(r.pago_mano_id, { consecutivo: r.consecutivo, vence: r.vence })
  } catch { /* sin datos: la pantalla sigue igual */ }
  return out
}

/** Fecha corta para el celular (DD/MM). */
export const diaMes = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
