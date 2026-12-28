// ╔══════════════════════════════════════════════════════════════════════════════════════╗
// ║ pago-notificar — Etapa 1: comprobante de pago por EMAIL al proveedor (Resend).           ║
// ╚══════════════════════════════════════════════════════════════════════════════════════╝
// Patrón de seguridad = extract-document / cierre-email (post-IDOR): EXIGE el JWT del usuario,
// RELEE movimiento+proveedor server-side con el token del usuario (el RLS es el portón) y ARMA el email
// server-side — el cliente NO manda contenido libre, solo los ids de los movimientos.
// service_role (24-dic): SOLO después de ese portón, sobre esos mismos ids y para dos cosas que dependían del rol:
//   · leer cuándo se marcó pagado (el cajero no ve movement_edits: su correo salía con otra fecha, o sea OTRO correo);
//   · escribir el sello (el contador no puede escribir cash_movements: su envío quedaba «No enviado» y se repetía).
// Un pago = un correo aunque la llamada se repita: ver ./unaVez.ts.
// Decide server-side: envía SOLO si el proveedor tiene notificar_pago='email' + email cargado.
// Fire-and-forget desde la app: si algo falla, el pago YA quedó pagado y `proveedor_notificado_at`
// queda NULL (→ la UI ofrece reintento). LA PLATA MANDA.
//
// Deploy: entra por merge a main (Branching, ESTADO regla 2), CON FIRMA. Nunca a mano.
// Requiere el secret RESEND_API_KEY. Si falta → no-op 200 ("no enviado"), no rompe nada.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { asunto, buildHtml } from './plantilla.ts'
import { decidirEnvio, enviarUnaVez, marcasDelCuerpo } from './unaVez.ts'
import { armarPago, idsDelCuerpo, validarLote, type AplicacionCredito, type EdicionMovimiento, type MovimientoPago } from './pago.ts'

const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') ?? ''
const SUPABASE_URL   = Deno.env.get('SUPABASE_URL')!
const ANON_KEY       = Deno.env.get('SUPABASE_ANON_KEY')!
const SERVICE_KEY    = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''   // la pone Supabase, no es un secreto a cargar
const FROM_EMAIL     = 'Satori <no-responder@satoricostarica.com>'

const ALLOWED_ORIGINS = new Set([
  'https://cachosatori.github.io',    // prod — GitHub Pages (base /satori-app/)
  'https://satori-staging.pages.dev', // staging — Cloudflare Pages
])

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? ''
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  }
  if (ALLOWED_ORIGINS.has(origin)) headers['Access-Control-Allow-Origin'] = origin
  return headers
}

interface SupplierRow {
  id: string
  name: string
  email: string | null
  notificar_pago: string | null
}

/** Una lectura que falla se repite una vez: si no se puede leer, no se manda (saldría con otro dato). */
async function leer<T>(pedir: () => PromiseLike<{ data: T | null; error: unknown }>): Promise<{ data: T | null; error: unknown }> {
  const r = await pedir()
  return r.error ? await pedir() : r
}

// Plantilla del correo (estándar de reportes Satori adaptado a correo): ./plantilla.ts · armado puro: ./pago.ts

Deno.serve(async (req) => {
  const cors = corsHeaders(req)
  const json = (body: unknown, status: number): Response =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

  // Todo «no salió» queda en el registro de la función, con la etapa y sin datos de nadie: la app no lo avisa cuando el
  // envío es automático. (Al que llama le va el detalle en `error`.)
  let facturas = 0
  const fallo = (etapa: string, error: string, status: number, extra: Record<string, unknown> = {}, detalle: Record<string, unknown> = {}): Response => {
    console.error(JSON.stringify({ fn: 'pago-notificar', etapa, status, facturas, ...detalle }))
    return json({ ok: false, error, ...extra }, status)
  }

  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    // 1) Exigir el JWT del usuario (lo reenvía supabase.functions.invoke).
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) return fallo('sin_sesion', 'No autorizado', 401)

    // (19-nov) `{ movimiento_ids: uuid[] }` = UN correo con todas las facturas del pago. Sigue aceptando
    // `{ movimiento_id }` (la app anterior, durante el pase) como lista de 1.
    const cuerpo = await req.json().catch(() => ({}))
    const leidos = idsDelCuerpo(cuerpo)
    if ('error' in leidos) return fallo('pedido', leidos.error, 400)
    const ids = leidos.ids
    facturas = ids.length
    // (24-dic) Marcas de lo que pide una persona (`reenvio`, `intento`): ver unaVez.ts.
    const marcas = marcasDelCuerpo(cuerpo)
    if ('error' in marcas) return fallo('pedido', marcas.error, 400)

    // 2) Cliente con el token del usuario → aplica RLS (NO service_role).
    const userClient = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    })

    // 3) Verificar que el token corresponde a un usuario real.
    const { data: { user } } = await userClient.auth.getUser()
    if (!user) return fallo('sin_sesion', 'No autorizado', 401)

    if (!RESEND_API_KEY) return fallo('sin_resend', 'RESEND_API_KEY no configurada', 200)
    if (!SERVICE_KEY) return fallo('sin_service_role', 'Función mal configurada', 200)   // sin poder sellar, no se manda

    // 4) Releer los movimientos CON el cliente del usuario (RLS = portón, cierra el IDOR): tienen que estar todos,
    //    ser del MISMO proveedor y estar pagados ('aprobado'). Si no, no se manda nada.
    const { data: movs, error: mErr } = await userClient
      .from('cash_movements')
      .select('id, supplier_id, amount_crc, amount_usd, method, description, subcategory, created_at, status, session_id, proveedor_notificado_at')
      .in('id', ids)
    if (mErr) return fallo('leer_movimientos', 'Sin acceso al movimiento', 403)
    const lote = (movs ?? []) as unknown as MovimientoPago[]
    const valido = validarLote(ids, lote)
    if (!valido.ok) {
      if (valido.error === 'Movimiento sin proveedor') return json({ ok: false, skipped: 'movimiento sin proveedor' }, 200)
      // 409: `pendientes` = ids que todavía no están pagados (cola offline) → la app puede reintentar después.
      return fallo('lote', valido.error, valido.status, valido.pendientes ? { pendientes: valido.pendientes } : {})
    }

    // 5) Releer el proveedor. Decisión server-side: SOLO si notificar_pago='email' + email cargado.
    const { data: sup, error: sErr } = await userClient
      .from('suppliers')
      .select('id, name, email, notificar_pago')
      .eq('id', valido.supplierId)
      .maybeSingle()
    if (sErr) return fallo('leer_proveedor', 'Sin acceso al proveedor', 403)
    const s = sup as unknown as SupplierRow | null
    if (!s || s.notificar_pago !== 'email' || !s.email) {
      return json({ ok: false, skipped: 'proveedor sin email / notificación desactivada' }, 200)
    }

    // 6) Crédito a favor aplicado (no reversado). Sin poder leerlo NO se manda: mostraría lo facturado como pagado.
    const { data: apps, error: aErr } = await userClient
      .from('credit_applications')
      .select('applied_to_movement_id, amount_applied, reversed')
      .in('applied_to_movement_id', ids)
      .eq('reversed', false)
    if (aErr) return fallo('leer_creditos', 'Sin acceso a los créditos aplicados', 403)

    // 7) Fecha del pago: la auditoría de ediciones (052) guarda el cambio a 'aprobado'. Se lee con service_role para que
    //    el correo del mismo pago sea IGUAL lo mande quien lo mande (al cajero la RLS se la esconde). Un pago que nació
    //    pagado no tiene fila y usa created_at, como la v15. Nunca el envío rotulado como pago (ver pago.ts).
    const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
    const { data: edits, error: eErr } = await leer(() => admin
      .from('movement_edits')
      .select('movement_id, edited_at, changed')
      .in('movement_id', ids))
    if (eErr) return fallo('leer_fecha_pago', 'No se pudo leer la fecha del pago', 200)

    // 7b) ¿Ya se avisó este pago? La repetición de una llamada no manda otro correo.
    const ahora = new Date().toISOString()
    const ediciones = (edits ?? []) as unknown as EdicionMovimiento[]
    const decision = decidirEnvio(lote, ediciones, ahora, marcas)
    if (!decision.enviar) return json({ ok: true, agrupado: true, ya_enviado: true, facturas: ids.length }, 200)

    // 8) Día de la factura = día de la sesión de caja (lo que ve el personal en Pendientes); si no se lee, created_at.
    const sesiones = [...new Set(lote.map((m) => m.session_id).filter((x): x is string => !!x))]
    const fechaFactura: Record<string, string> = {}
    if (sesiones.length) {
      const { data: ses, error: sesErr } = await leer(() => userClient.from('cash_sessions').select('id, session_date').in('id', sesiones))
      if (sesErr) return fallo('leer_fecha_facturas', 'No se pudo leer la fecha de las facturas', 200)
      const dia = new Map(((ses ?? []) as { id: string; session_date: string | null }[]).map((x) => [x.id, x.session_date]))
      for (const m of lote) { const d = m.session_id ? dia.get(m.session_id) : null; if (d) fechaFactura[m.id] = d }
    }

    const pago = armarPago({
      movs: lote,
      aplicaciones: (apps ?? []) as unknown as AplicacionCredito[],
      edits: ediciones,
      ahora,
      fechaFactura,
    })

    // 9) Enviar por Resend (contenido 100% armado server-side). UN correo para todo el lote, con clave de idempotencia.
    const envio = await enviarUnaVez({
      apiKey: RESEND_API_KEY, ids, sufijo: decision.sufijo,
      correo: { from: FROM_EMAIL, to: [s.email], subject: asunto(pago), html: buildHtml(pago, s) },
    }, fetch)
    if (!envio.salio) {
      return fallo(envio.sinConfirmar ? 'sin_confirmar' : 'rechazado', envio.error, 200,
        envio.sinConfirmar ? { sin_confirmar: true } : { rechazado: true }, { http: envio.http, codigo: envio.codigo })
    }

    // 10) Sellar proveedor_notificado_at (SOLO esa columna) en TODOS los movimientos del lote, recién con el correo
    //     confirmado. Si falla, el correo ya salió y no se revierte nada: la próxima llamada (24 h) recibe de Resend la
    //     misma respuesta, sin otro correo, y sella. La columna no es sensible → no dispara la auditoría (052).
    const sello = new Date().toISOString()
    const { data: sellados, error: selErr } = await leer(() => admin.from('cash_movements')
      .update({ proveedor_notificado_at: sello }).in('id', ids).select('id'))
    const sellado = !selErr && (sellados ?? []).length === ids.length
    if (!sellado) console.error(JSON.stringify({ fn: 'pago-notificar', etapa: 'sello', facturas, selladas: (sellados ?? []).length }))

    return json({
      ok: true, agrupado: true, id: envio.id, sellado, to: s.email,
      facturas: ids.length, fecha_fuente: pago.fuenteFecha,
    }, 200)
  } catch (e) {
    // No se sabe en qué punto se cortó: se contesta como dudoso, nunca como «no salió».
    return fallo('no_controlado', String(e), 200, { sin_confirmar: true }, { tipo: e instanceof Error ? e.name : typeof e })
  }
})
