// El index.ts REAL de la Edge, con Supabase y Resend simulados: ninguna salida a la red. Datos ficticios.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ejemploCompleto } from './correo.ejemplo.ts'

const ID = '00000000-0000-4000-8000-000000000307'
const B = vi.hoisted(() => ({ estado: 'pendiente', contador: null as boolean | null, intento: 0, tomarCon: [] as unknown[] }))
vi.mock('https://esm.sh/@supabase/supabase-js@2', () => ({
  createClient: (_u: string, clave: string) => ({ rpc: async (fn: string, a: Record<string, unknown>) => {
    if (fn === 'inv_cierre_correo_permiso') return { data: a.p_credencial === 'buena', error: null }
    if (clave !== 'svc') return { data: null, error: { message: 'sin permiso' } }
    if (fn === 'inv_cierre_correo_tomar') {
      B.tomarCon.push(a.p_contador)
      if (B.estado === 'enviado' && !(B.contador === false && a.p_contador === true)) return { data: { tomar: false, motivo: 'enviado', contador: B.contador }, error: null }
      const solo = B.estado === 'enviado'
      return { data: { tomar: true, intento: ++B.intento, solo_contador: solo, cierre: { ...ejemploCompleto, id: ID } }, error: null }
    }
    if (a.p_ok) { B.estado = 'enviado'; B.contador = a.p_contador as boolean } else if (B.estado !== 'enviado') B.estado = 'fallo'
    return { data: null, error: null }
  } }),
}))

type Pedido = { url: string; init: { headers: Record<string, string>; body: string } }
async function levantar(env: Record<string, string>) {
  vi.resetModules()
  const pedidos: Pedido[] = []
  let atender: (r: Request) => Promise<Response> = async () => new Response()
  const todo: Record<string, string> = { SUPABASE_URL: 'https://x.test', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'svc', RESEND_API_KEY: 'k', REPORT_TO_EMAIL: 'uno@ejemplo.test', CONTEO_FROM_EMAIL: 'Satori <tres@ejemplo.test>', ...env }
  vi.stubGlobal('Deno', { env: { get: (k: string) => todo[k] }, serve: (f: typeof atender) => { atender = f } })
  vi.stubGlobal('fetch', async (url: string, init: Pedido['init']) => { pedidos.push({ url, init }); return new Response('{}', { status: 200 }) })
  await import('./index.ts')
  const pedir = async (credencial?: string) => { const r = await atender(new Request('https://x.test/', { method: 'POST', body: JSON.stringify({ cierre_id: ID, credencial }) })); return { status: r.status, body: await r.json() } }
  return { pedidos, pedir }
}
beforeEach(() => Object.assign(B, { estado: 'pendiente', contador: null, intento: 0, tomarCon: [] }))
const CC = { VENTAS_DIA_CC_EMAIL: 'dos@ejemplo.test' }

describe('conteo-cierre-email · index.ts', () => {
  it('sin permiso: 403 y no sale nada', async () => {
    const e = await levantar(CC)
    expect((await e.pedir()).status).toBe(403)
    expect(e.pedidos).toEqual([])
  })
  it('manda con Idempotency-Key, al negocio y con copia al contador; repetir no manda otro', async () => {
    const e = await levantar(CC)
    expect((await e.pedir('buena')).body).toEqual({ ok: true, code: 'enviado', contador: true })
    await e.pedir('buena')
    expect(e.pedidos).toHaveLength(1)
    expect(e.pedidos[0].url).toBe('https://api.resend.com/emails')
    expect(e.pedidos[0].init.headers['Idempotency-Key']).toMatch(new RegExp(`^conteo-cierre-${ID}-[0-9a-f]{64}$`))
    expect(JSON.parse(e.pedidos[0].init.body)).toMatchObject({ to: ['uno@ejemplo.test'], cc: ['dos@ejemplo.test'] })
  })
  it('salió sin la copia; se carga el secreto y «Reenviar» le llega SOLO al contador, una vez', async () => {
    const antes = await levantar({})
    expect((await antes.pedir('buena')).body.contador).toBe(false)
    expect((await antes.pedir('buena')).body).toMatchObject({ code: 'enviado', contador: false })
    expect(antes.pedidos).toHaveLength(1)
    const e = await levantar(CC)
    expect((await e.pedir('buena')).body).toMatchObject({ ok: true, contador: true })
    await e.pedir('buena')
    expect(e.pedidos).toHaveLength(1)
    expect(JSON.parse(e.pedidos[0].init.body).to).toEqual(['dos@ejemplo.test'])
    expect(e.pedidos[0].init.headers['Idempotency-Key']).not.toBe(antes.pedidos[0].init.headers['Idempotency-Key'])
    expect(B.tomarCon).toEqual([false, false, true, true])
  })
  it('sin remitente no manda y queda dicho; al cargarlo, sale', async () => {
    const e = await levantar({ ...CC, CONTEO_FROM_EMAIL: '' })
    expect((await e.pedir('buena')).body.code).toBe('falta_remitente')
    expect(e.pedidos).toEqual([])
    expect((await (await levantar(CC)).pedir('buena')).body.ok).toBe(true)
  })
})
