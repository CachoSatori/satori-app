// ╔══════════════════════════════════════════════════════════════════════════════════════╗
// ║ liq-ingesta — recibe los PDF de liquidación de datáfono que el banco manda por correo   ║
// ╚══════════════════════════════════════════════════════════════════════════════════════╝
// docs/specs/SPEC-liquidaciones-datafono.md §3.2. La llama el script scripts/apps-script/liq-correo/, sin JWT de Supabase:
// por eso verify_jwt = false (supabase/config.toml) y el portón es un secreto PROPIO en `x-liq-secret` (se rota sin tocar el
// de las facturas). Mismo esqueleto que fe-ingesta. La lógica vive en módulos puros probados con vitest:
//   src/shared/liq/{sobreLiq,extraerPdf,parseLiquidacion,ingestaLiq}.ts
// La biblioteca de PDF va por `npm:` con versión fija; `scripts/edge/liq-pdf-deno.ts` prueba que anda en Deno.
//
// ANTES DE USARLA (el dueño, en el panel): secreto LIQ_INGESTA_SECRET, ≥ 32 caracteres, el mismo que va en las propiedades
// del script. Sin él (o corto) responde 401 a TODO. Necesita la migración 350.
//
// 200 guardado, duplicado o a revisar · 401 secreto · 405 · 413 muy grande · 400 sobre mal armado · 422 algún PDF que no se
// pudo abrir o que la base rechazó · 500 reintentar. Sin CORS a propósito: la llama un script, no un navegador.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { getDocumentProxy } from 'npm:unpdf@3.1.1'

import { subirIdempotente } from '../../../src/shared/fe/ingestaFe.ts'
import { textoDelPdf, type AbrirPdf } from '../../../src/shared/liq/extraerPdf.ts'
import { procesarSobreLiq, type DepsLiq } from '../../../src/shared/liq/ingestaLiq.ts'
import { TOPE_CUERPO_BYTES, validarSobreLiq } from '../../../src/shared/liq/sobreLiq.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const LIQ_INGESTA_SECRET = Deno.env.get('LIQ_INGESTA_SECRET') ?? ''
const BUCKET = 'liq-pdf'

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** Tiempo constante: solo el LARGO sale temprano (irrelevante para un secreto aleatorio largo). */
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
    if (LIQ_INGESTA_SECRET.length < 32) {
      console.error('liq-ingesta: LIQ_INGESTA_SECRET no cargado o corto — rechazando todo')
      return json({ ok: false, error: 'No autorizado' }, 401)
    }
    if (!safeEqual(req.headers.get('x-liq-secret') ?? '', LIQ_INGESTA_SECRET)) return json({ ok: false, error: 'No autorizado' }, 401)
    if (!SUPABASE_URL || !SERVICE_ROLE_KEY) return json({ ok: false, error: 'Función mal configurada' }, 500)

    if (Number(req.headers.get('content-length') ?? '0') > TOPE_CUERPO_BYTES) return json({ ok: false, error: 'Pedido muy grande' }, 413)
    const texto = await req.text()
    if (texto.length > TOPE_CUERPO_BYTES) return json({ ok: false, error: 'Pedido muy grande' }, 413)
    let body: unknown = null
    try { body = JSON.parse(texto) } catch { body = null }
    const sobre = validarSobreLiq(body)
    if (!sobre.ok) return json({ ok: false, error: sobre.error }, 400)

    const sb = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })
    const deps: DepsLiq = {
      sha256: async (bytes) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource))]
        .map(b => b.toString(16).padStart(2, '0')).join(''),
      subirPdf: (ruta, bytes) => subirIdempotente(() =>
        sb.storage.from(BUCKET).upload(ruta, bytes, { contentType: 'application/pdf', upsert: false })),
      bajarPdf: async (ruta) => {
        const { data, error } = await sb.storage.from(BUCKET).download(ruta)
        if (error || !data) throw new Error('storage: no se pudo bajar el PDF')
        return new Uint8Array(await data.arrayBuffer())
      },
      leerPdf: (bytes) => textoDelPdf(getDocumentProxy as unknown as AbrirPdf, bytes),
      rpc: async (fn, args) => {
        const { data, error } = await sb.rpc(fn, args)
        return { data, error: error ? { code: error.code, message: error.message } : null }
      },
    }

    const r = await procesarSobreLiq(sobre.valor, deps)
    if (r.status === 500) console.error(`liq-ingesta [${sobre.valor.fuente}] falla de base o Storage: se reintenta`)
    return json(r.cuerpo, r.status)
  } catch (e) {
    console.error('liq-ingesta: excepción', e instanceof Error ? e.message : String(e))
    return json({ ok: false, error: 'Error interno' }, 500)
  }
})
