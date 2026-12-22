/**
 * Supabase Edge Function — conteo-cierre-email (mig 307)
 *
 * Manda el correo del cierre del conteo: lo cierra el jefe de Barra o Cocina en la tablet y el contador recibe qué se contó, qué
 * faltó anotar y los números muy distintos a la vez pasada. La llama la app después de cerrar, y «Reenviar» si no salió.
 *
 * verify_jwt = false: la tablet no tiene sesión. La guarda es de la base (inv_cierre_correo_permiso): la credencial del aparato,
 * del mismo local y área del cierre, o la sesión de owner, contador o manager del local. Sin eso, 403 y no se lee nada.
 * El cuerpo de la llamada no elige ni el destino ni el texto. Una sola vez por cierre: ver proceso.ts.
 *
 * Secretos: RESEND_API_KEY y REPORT_TO_EMAIL (existen) · VENTAS_DIA_CC_EMAIL (existe: el contador) · CONTEO_FROM_EMAIL (NUEVO:
 * el remitente, «Satori <…>», el mismo de los otros reportes). Sin remitente o destinatario no manda, y se ve en la app.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { copiasDe, destinatarioDe, remitenteDe } from './destinatario.ts'
import { procesar, type Deps } from './proceso.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_KEY  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const ANON_KEY     = Deno.env.get('SUPABASE_ANON_KEY')!
const RESEND       = Deno.env.get('RESEND_API_KEY') ?? ''
const PARA         = destinatarioDe(Deno.env.get('REPORT_TO_EMAIL'))
const COPIAS       = copiasDe(Deno.env.get('VENTAS_DIA_CC_EMAIL'), PARA)
const DE           = remitenteDe(Deno.env.get('CONTEO_FROM_EMAIL'))

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? ''
  const h: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  }
  if (origin === 'https://cachosatori.github.io' || /^https:\/\/([a-z0-9-]+\.)?satori-staging\.pages\.dev$/.test(origin)) h['Access-Control-Allow-Origin'] = origin
  return h
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req)
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json(405, { ok: false, code: 'metodo' })
  try {
    const opciones = { auth: { persistSession: false, autoRefreshToken: false } }
    // con la sesión de quien llama, si la hay (una clave pública sb_… no es un JWT); sin sesión, anon: el permiso lo decide la base
    const auth = req.headers.get('Authorization') ?? ''
    const suyo = createClient(SUPABASE_URL, ANON_KEY, { ...opciones, ...(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(auth) ? { global: { headers: { Authorization: auth } } } : {}) })
    const admin = createClient(SUPABASE_URL, SERVICE_KEY, opciones)
    const deps: Deps = {
      permiso: async (cierre, credencial) => {
        const { data, error } = await suyo.rpc('inv_cierre_correo_permiso', { p_cierre: cierre, p_credencial: credencial })
        return !error && data === true
      },
      tomar: async (cierre) => {
        const { data, error } = await admin.rpc('inv_cierre_correo_tomar', { p_cierre: cierre })
        if (error) throw new Error('tomar')
        return data
      },
      resultado: async (cierre, intento, ok, err, contador) => {
        const { error } = await admin.rpc('inv_cierre_correo_resultado', { p_cierre: cierre, p_intento: intento, p_ok: ok, p_error: err, p_contador: contador })
        if (error) throw new Error('resultado')
      },
      falta: !RESEND ? 'resend' : !DE ? 'remitente' : !PARA ? 'destinatario' : null,
      contador: COPIAS.length > 0,
      enviar: async (c) => {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${RESEND}`, 'Content-Type': 'application/json', 'Idempotency-Key': c.clave },
          body: JSON.stringify({ from: DE, to: [PARA], ...(COPIAS.length ? { cc: COPIAS } : {}), subject: c.subject, html: c.html }),
          signal: AbortSignal.timeout(20_000),
        })
        await res.body?.cancel()
        return { ok: res.ok, status: res.status }
      },
      log: (o) => console.log(JSON.stringify(o)),
    }
    const r = await procesar(await req.json().catch(() => ({})), deps)
    return json(r.status, r.body)
  } catch (e) {
    console.error(JSON.stringify({ etapa: 'no_controlado', detalle: String(e).slice(0, 80).replace(/\d{4,}/g, '#') }))
    return json(500, { ok: false, code: 'interno' })
  }
})
