/**
 * Supabase Edge Function — proveedor-consulta-cedula (Proveedores PR 2, SPEC-modulo-proveedores §5).
 *
 * Razón social y tipo de una cédula para el alta de proveedor: proveedor existente → FE recibidas → caché
 * `hacienda_contribuyentes` (mig 245) → API pública de Hacienda. La lógica vive en logica.ts (pura, con pruebas).
 *
 * verify_jwt = true (supabase/config.toml): la puerta exige el JWT del usuario; acá se valida además el perfil ACTIVO
 * y el rol en la base (owner, contador, manager, cajero). La caché se escribe con service_role (la RLS de la 245 no
 * deja escribir a nadie más). Sin pg_net: la llamada a Hacienda sale desde la Edge.
 *
 * Deploy: SOLO por merge a main con firma del dueño (Branching, regla 2). `functions deploy` está negado.
 * Logs: ref, etapa, estado HTTP y ms. Nunca la cédula ni el nombre.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { crearEstado, procesar, type Deps, type FilaCache } from './logica.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const ANON_KEY     = Deno.env.get('SUPABASE_ANON_KEY')!
const SERVICE_KEY  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

function origenPermitido(origin: string): boolean {
  return origin === 'https://cachosatori.github.io'                                  // prod (GitHub Pages)
    || /^https:\/\/([a-z0-9-]+\.)?satori-staging\.pages\.dev$/.test(origin)          // staging + previews de rama
}

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? ''
  const h: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  }
  if (origenPermitido(origin)) h['Access-Control-Allow-Origin'] = origin
  return h
}

// Estado del isolate (tope por usuario y enfriamiento tras un 429): ver la advertencia en logica.ts.
const ritmo = crearEstado()
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })

const norm = (s: unknown) => String(s ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase()

Deno.serve(async (req) => {
  const cors = corsHeaders(req)
  const ref = crypto.randomUUID().replace(/-/g, '').slice(0, 8)
  const responder = (status: number, body: Record<string, unknown>) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
  const log = (datos: Record<string, unknown>) => console.error(JSON.stringify({ ref, ...datos }))

  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return responder(405, { code: 'metodo', error: 'Método no permitido', ref })

  try {
    const authHeader = req.headers.get('Authorization') ?? ''
    if (!authHeader.startsWith('Bearer ')) return responder(401, { code: 'sin_sesion', error: 'Iniciá sesión de nuevo', ref })
    const comoUsuario = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const { data: ud, error: ue } = await comoUsuario.auth.getUser()
    const uid = ud?.user?.id
    if (ue || !uid) return responder(401, { code: 'sin_sesion', error: 'Iniciá sesión de nuevo', ref })

    const body = await req.json().catch(() => null)

    const deps: Deps = {
      ahora: () => Date.now(),
      async rolActivo(id) {
        const { data, error } = await admin.from('profiles').select('role').eq('id', id).eq('is_active', true).maybeSingle()
        if (error) throw new Error('perfil')
        return (data?.role as string | undefined) ?? null
      },
      async esReceptor(ced) {
        const { data, error } = await admin.from('fe_receptores').select('cedula')
        if (error) throw new Error('receptores')
        return (data ?? []).some(r => norm(r.cedula) === ced)
      },
      async proveedor(ced) {
        const { data, error } = await admin.from('suppliers').select('name, razon_social, cedula_tipo, is_active')
          .eq('cedula', ced).order('is_active', { ascending: false }).limit(1)
        if (error) throw new Error('proveedor')
        const s = data?.[0]
        return s ? { nombre: (s.razon_social as string | null) || (s.name as string), tipo: (s.cedula_tipo as string | null) ?? null } : null
      },
      async emisorFe(ced) {
        const { data, error } = await admin.from('fe_comprobantes')
          .select('emisor_nombre, emisor_nombre_comercial, emisor_tipo_id')
          .eq('emisor_cedula', ced).order('fecha_emision', { ascending: false, nullsFirst: false }).limit(1)
        if (error) throw new Error('fe')
        const k = data?.[0]
        const nombre = (k?.emisor_nombre as string | null)?.trim() || (k?.emisor_nombre_comercial as string | null)?.trim()
        return k && nombre ? { nombre, tipo: (k.emisor_tipo_id as string | null) ?? null } : null
      },
      async leerCache(ced) {
        const { data, error } = await admin.from('hacienda_contribuyentes').select('*').eq('cedula', ced).maybeSingle()
        if (error) throw new Error('cache')
        return (data as FilaCache | null) ?? null
      },
      async escribirCache(fila) {
        const { error } = await admin.from('hacienda_contribuyentes').upsert(fila, { onConflict: 'cedula' })
        if (error) throw new Error('cache')
      },
      fetch: (url, init) => fetch(url, init),
      log,
    }

    // Rol primero; una cédula fuera de 9–12 dígitos no llega a la base ni a Hacienda (procesar la rechaza antes).
    const r = await procesar(deps, ritmo, uid, body)
    return responder(r.status, r.status >= 400 ? { ...r.body, ref } : r.body)
  } catch (e) {
    log({ etapa: 'no_controlado', tipo: (e as Error)?.name ?? 'Error' })
    return responder(500, { code: 'interno', error: 'No se pudo consultar. Seguí sin el dato de Hacienda.', ref })
  }
})
