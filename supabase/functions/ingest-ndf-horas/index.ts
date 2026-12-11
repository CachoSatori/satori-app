// ╔══════════════════════════════════════════════════════════════════════════════════════╗
// ║ ingest-ndf-horas — modo «solo horas» (mig 253): completa las horas por plato del       ║
// ║ histórico SIN tocar nada más. Llama a pos_ndf_horas_completar.                          ║
// ╚══════════════════════════════════════════════════════════════════════════════════════╝
// Decisión del dueño, 11-dic: reemplaza al B2 del #523 (reenviar la factura entera por `ingest-ndf` pisa montos y todo).
// Quien llama: `pos-bridge/horas.ts` en la PC del PoS, a mano (bloques H1–H3 del PASE), nunca el agente en vivo.
//
// POR QUÉ UNA FUNCIÓN APARTE Y NO UN MODO DE `ingest-ndf`: `ingest-ndf` es por donde entra cada venta, cada 75 s. Un modo
// nuevo ahí cambia el código de la ingesta en vivo (y un error ahí corta las ventas). Esta función es otra puerta, con
// el MISMO portón (el `x-ingest-secret` del local; el secreto decide el local), que solo sabe llamar a UNA función de la
// base que solo llena horas en null. `ingest-ndf` no cambia ni una línea.
//
// CONTRATO: POST, headers `x-ingest-secret` + `content-type: application/json`,
//   body { local, seco: boolean, claves: [{ numero_factura, codigo_producto, dia, pedido_*_en (con zona) }] } (≤ 2000)
// Ver `src/shared/ndf/horasNdf.ts` (puro, probado con vitest). Responde los conteos de la base, por día y totales.
// No escribe el cursor ni el latido ni las mesas abiertas: no toca nada del agente en vivo.
// Sin CORS a propósito (no la llama ningún navegador). Fail-closed sin secreto. Sin pg_net.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

import { localDelSecreto } from '../../../src/shared/ndf/ingestNdf.ts'
import { validarPayloadHoras } from '../../../src/shared/ndf/horasNdf.ts'

const SUPABASE_URL      = Deno.env.get('SUPABASE_URL') ?? ''
const SERVICE_ROLE_KEY  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const POS_INGEST_SECRET  = Deno.env.get('POS_INGEST_SECRET') ?? ''
const POS_INGEST_SECRETS = Deno.env.get('POS_INGEST_SECRETS') ?? ''

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** Comparación en tiempo constante (la misma de `ingest-ndf`). */
function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a)
  const eb = new TextEncoder().encode(b)
  if (ea.length !== eb.length) return false
  let diff = 0
  for (let i = 0; i < ea.length; i++) diff |= ea[i] ^ eb[i]
  return diff === 0
}

Deno.serve(async (req) => {
  try {
    if (req.method !== 'POST') return json({ ok: false, error: 'Método no permitido' }, 405)

    // Portón: el mismo secreto por local que la ingesta. Sin secreto cargado, 401 a todo (fail-closed).
    if (!POS_INGEST_SECRET && !POS_INGEST_SECRETS) return json({ ok: false, error: 'No autorizado' }, 401)
    const localAutorizado = localDelSecreto(req.headers.get('x-ingest-secret') ?? '',
      { mapa: POS_INGEST_SECRETS, legado: POS_INGEST_SECRET, localLegado: 'santa-teresa' }, safeEqual)
    if (!localAutorizado) return json({ ok: false, error: 'No autorizado' }, 401)
    if (!SUPABASE_URL || !SERVICE_ROLE_KEY) return json({ ok: false, error: 'Función mal configurada' }, 500)

    const body = await req.json().catch(() => null)
    const sobre = validarPayloadHoras(body)
    if (!sobre.ok) return json({ ok: false, error: sobre.error }, 400)
    // un secreto de un local no completa horas de otro
    if (sobre.valor.local !== localAutorizado) return json({ ok: false, error: 'No autorizado' }, 401)

    const sb = createClient(SUPABASE_URL, SERVICE_ROLE_KEY)
    const { data, error } = await sb.rpc('pos_ndf_horas_completar', {
      p_local: localAutorizado,
      p_lote:  sobre.valor.claves,
      p_seco:  sobre.valor.seco,
    })
    if (error) {
      console.error('ingest-ndf-horas: la base rechazó el lote', error.message)
      // P0001 = lote no válido según la base (mismo criterio que la validación de acá): no se reintenta.
      return json({ ok: false, error: 'La base rechazó el lote' }, error.code === 'P0001' ? 400 : 500)
    }
    const r = (data ?? {}) as { seco?: boolean; totales?: unknown; por_dia?: unknown }
    return json({ ok: true, local: localAutorizado, seco: r.seco, totales: r.totales, por_dia: r.por_dia }, 200)
  } catch (e) {
    console.error('ingest-ndf-horas: excepción', e instanceof Error ? e.message : String(e))
    return json({ ok: false, error: 'Error interno' }, 500)
  }
})
