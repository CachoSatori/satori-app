// El index.ts REAL de la Edge con la base y Resend simulados: ninguna salida a la red. Datos ficticios.
// El Resend simulado sigue su documentación (clave 24 h; misma clave y cuerpo → respuesta original; en curso o con otro
// cuerpo → 409). La base aplica por rol lo que decide la RLS real: el cajero no ve movement_edits y el contador no
// escribe cash_movements (un update sin permiso cambia 0 filas, sin error).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { editsEjemplo, facturaA, facturaB, ids, PAGO_ISO } from './plantilla.ejemplo.ts'
import type { MovimientoPago } from './pago.ts'

const H = 60 * 60 * 1000
type Fila = Record<string, unknown> & { id?: string }
const B = vi.hoisted(() => ({
  tablas: {} as Record<string, Record<string, unknown>[]>, selloCae: 0, lecturaCae: '' as string,
}))

vi.mock('https://esm.sh/@supabase/supabase-js@2', () => ({
  createClient: (_u: string, clave: string, o?: { global?: { headers?: { Authorization?: string } } }) => {
    const rol = clave === 'svc' ? 'service' : (o?.global?.headers?.Authorization ?? '').replace('Bearer ', '')
    const from = (tabla: string) => {
      const filtros: ((f: Fila) => boolean)[] = []
      let cambio: Record<string, unknown> | null = null
      const correr = () => {
        if (B.lecturaCae === tabla && !cambio) return { data: null, error: { message: 'corte' } }
        const filas = (B.tablas[tabla] as Fila[]).filter((f) => filtros.every((x) => x(f)))
        if (cambio) {
          if (rol === 'contador') return { data: [], error: null }
          if (B.selloCae > 0) { B.selloCae--; return { data: null, error: { message: 'corte' } } }
          filas.forEach((f) => Object.assign(f, cambio))
        } else if (tabla === 'movement_edits' && rol === 'cajero') return { data: [], error: null }
        return { data: filas.map((f) => ({ ...f })), error: null }
      }
      const q = {
        select: () => q, update: (c: Record<string, unknown>) => { cambio = c; return q },
        in: (c: string, v: unknown[]) => { filtros.push((f) => v.includes(f[c])); return q },
        eq: (c: string, v: unknown) => { filtros.push((f) => f[c] === v); return q },
        maybeSingle: async () => { const r = correr(); return { data: r.data?.[0] ?? null, error: r.error } },
        then: (ok: (r: unknown) => unknown, mal?: (e: unknown) => unknown) => Promise.resolve().then(correr).then(ok, mal),
      }
      return q
    }
    return { from, auth: { getUser: async () => ({ data: { user: rol ? { id: rol } : null } }) } }
  },
}))

/** Resend según su documentación. `salieron` = correos que de verdad recibe el proveedor. */
function resend() {
  const claves = new Map<string, { cuerpo: string; en: number; id: string | null }>()
  const r = {
    salieron: [] as { to: string[]; html: string; subject: string }[], pedidos: 0,
    perderRespuesta: 0, rechazar: 0, tarda: 0,
    fetch: async (_url: string, init: { headers: Record<string, string>; body: string }) => {
      r.pedidos++
      const j = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s })
      const k = init.headers['Idempotency-Key']
      const previa = k ? claves.get(k) : undefined
      if (previa && Date.now() - previa.en < 24 * H) {
        if (previa.cuerpo !== init.body) return j(409, { name: 'invalid_idempotent_request' })
        return previa.id ? j(200, { id: previa.id }) : j(409, { name: 'concurrent_idempotent_requests' })
      }
      if (r.rechazar > 0) { r.rechazar--; return j(422, { name: 'validation_error' }) }
      const nueva = { cuerpo: init.body, en: Date.now(), id: null as string | null }
      if (k) claves.set(k, nueva)
      if (r.tarda) await new Promise((x) => setTimeout(x, r.tarda))
      r.salieron.push(JSON.parse(init.body))
      nueva.id = `correo-${r.salieron.length}`
      if (r.perderRespuesta > 0) { r.perderRespuesta--; throw new TypeError('connection reset') }
      return j(200, { id: nueva.id })
    },
  }
  return r
}

let R: ReturnType<typeof resend>
let atender: (r: Request) => Promise<Response>
const movs = () => B.tablas.cash_movements as unknown as MovimientoPago[]
const sello = (id: string) => movs().find((m) => m.id === id)!.proveedor_notificado_at ?? null
/** Llama a la Edge como la app y deja correr las esperas (reloj falso). */
async function pedir(rol: string, cuerpo: unknown) {
  const p = atender(new Request('https://x.test/', { method: 'POST', headers: { Authorization: `Bearer ${rol}` }, body: JSON.stringify(cuerpo) }))
    .then(async (r) => ({ status: r.status, ...(await r.json() as Record<string, unknown>) }))
  let listo = false
  void p.finally(() => { listo = true })
  // La huella (crypto.subtle) termina fuera del reloj falso: se avanza de a poco y se cede el turno hasta que conteste.
  while (!listo) { await vi.advanceTimersByTimeAsync(100); await new Promise((r) => setImmediate(r)) }
  return p
}
const lote = { movimiento_ids: [ids.a, ids.b] }
const REENVIO = '11111111-1111-4111-8111-111111111111'

beforeEach(async () => {
  vi.useFakeTimers({ now: Date.parse(PAGO_ISO) + 2000, toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  Object.assign(B, { selloCae: 0, lecturaCae: '', tablas: {
    cash_movements: [facturaA, facturaB].map((f) => ({ ...f, session_id: null, proveedor_notificado_at: null })),
    movement_edits: editsEjemplo.map((e) => ({ ...e })),
    suppliers: [{ id: facturaA.supplier_id, name: 'Proveedor de Ejemplo', email: 'proveedor@ejemplo.test', notificar_pago: 'email' }],
    credit_applications: [], cash_sessions: [],
  } })
  R = resend()
  vi.resetModules()
  const env: Record<string, string> = { SUPABASE_URL: 'https://x.test', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'svc', RESEND_API_KEY: 'k' }
  vi.stubGlobal('Deno', { env: { get: (k: string) => env[k] }, serve: (f: typeof atender) => { atender = f } })
  vi.stubGlobal('fetch', R.fetch)
  await import('./index.ts')
  return () => { vi.useRealTimers(); vi.unstubAllGlobals() }
})

describe('pago-notificar · un pago, un correo', () => {
  it('dos llamadas seguidas (también en otro orden o de a una): sale un correo y las dos dicen que está', async () => {
    expect(await pedir('owner', lote)).toMatchObject({ ok: true, sellado: true, facturas: 2 })
    expect(await pedir('owner', { movimiento_ids: [ids.b, ids.a] })).toMatchObject({ ok: true, ya_enviado: true })
    expect(await pedir('owner', { movimiento_id: ids.a })).toMatchObject({ ok: true, ya_enviado: true })
    expect(R.salieron).toHaveLength(1)
  })
  it('repetida después de editar la referencia: el sello la frena aunque el cuerpo sea otro', async () => {
    await pedir('owner', lote)
    movs()[0].description = 'Factura 0001 corregida (ficticia)'
    await pedir('owner', lote)
    expect(R.salieron).toHaveLength(1)
  })
  it('dos aparatos a la vez, con roles distintos (cajero y dueño): un correo, con la fecha real del pago', async () => {
    R.tarda = 1500
    const [x, y] = await Promise.all([pedir('cajero', lote), pedir('owner', { movimiento_ids: [ids.b, ids.a] })])
    expect(x).toMatchObject({ ok: true, id: 'correo-1', fecha_fuente: 'auditoria' })
    expect(y).toMatchObject({ ok: true, id: 'correo-1' })
    expect(R.salieron).toHaveLength(1)
    expect(R.salieron[0].subject).toContain('19 de noviembre de 2026')
  })
  it('se perdió la respuesta de Resend después de enviar: se aclara sola, un correo y sellado', async () => {
    R.perderRespuesta = 1
    expect(await pedir('owner', lote)).toMatchObject({ ok: true, id: 'correo-1', sellado: true })
    expect(R.salieron).toHaveLength(1)
    expect(sello(ids.a)).not.toBeNull()
  })
  it('salió pero no se pudo sellar: lo dice, y la llamada siguiente sella sin mandar otro', async () => {
    B.selloCae = 2
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    expect(await pedir('owner', lote)).toMatchObject({ ok: true, sellado: false })
    expect(sello(ids.a)).toBeNull()
    expect(await pedir('owner', lote)).toMatchObject({ ok: true, sellado: true })
    expect(R.salieron).toHaveLength(1)
  })
  it('envía el contador: queda sellado y repetir no manda otro', async () => {
    expect(await pedir('contador', lote)).toMatchObject({ ok: true, sellado: true })
    expect([sello(ids.a), sello(ids.b)]).not.toContain(null)
    await pedir('contador', lote)
    expect(R.salieron).toHaveLength(1)
  })
})

describe('pago-notificar · lo que tiene que seguir saliendo', () => {
  it('«Reenviar» de una persona sale enseguida; el mismo pedido repetido, una vez; otro pedido, otra', async () => {
    await pedir('owner', { movimiento_ids: [ids.a] })
    await pedir('owner', { movimiento_ids: [ids.a], reenvio: REENVIO })
    await pedir('owner', { movimiento_ids: [ids.a], reenvio: REENVIO })
    expect(R.salieron).toHaveLength(2)
    await pedir('owner', { movimiento_ids: [ids.a], reenvio: REENVIO.replace(/^1/, '2') })
    expect(R.salieron).toHaveLength(3)
    expect(await pedir('owner', { movimiento_ids: [ids.a], reenvio: 'sí' })).toMatchObject({ status: 400, ok: false })
  })
  it('app anterior (sin `reenvio`): pasadas 24 h «Reenviar» sale, y su repetición a la vez no', async () => {
    await pedir('owner', { movimiento_ids: [ids.a] })
    vi.setSystemTime(Date.now() + 24 * H)
    R.tarda = 1500
    await Promise.all([pedir('owner', { movimiento_ids: [ids.a] }), pedir('owner', { movimiento_ids: [ids.a] })])
    expect(R.salieron).toHaveLength(2)
  })
  it('Resend rechaza: no se sella, no insiste, y el reintento sale', async () => {
    R.rechazar = 1
    expect(await pedir('owner', lote)).toMatchObject({ ok: false })
    expect(R.pedidos).toBe(1)
    expect([sello(ids.a), sello(ids.b)]).toEqual([null, null])
    expect(await pedir('owner', lote)).toMatchObject({ ok: true })
    expect(R.salieron).toHaveLength(1)
  })
  it('grupo con una factura ya avisada: sale entero, con las dos', async () => {
    await pedir('owner', { movimiento_ids: [ids.a] })
    await pedir('owner', lote)
    expect(R.salieron).toHaveLength(2)
    expect(R.salieron[1].html).toContain('Factura 0001')
    expect(R.salieron[1].html).toContain('Factura 0002')
  })
  it('dos facturas distintas con el mismo correo (mismo monto y día, sin referencia): salen las dos', async () => {
    movs().forEach((m) => Object.assign(m, { description: null, amount_crc: 5000, created_at: facturaA.created_at }))
    await pedir('owner', { movimiento_ids: [ids.a] })
    await pedir('owner', { movimiento_ids: [ids.b] })
    expect(R.salieron).toHaveLength(2)
  })
  it('se deshizo y se volvió a pagar otro día: el sello viejo no calla el pago nuevo', async () => {
    await pedir('owner', { movimiento_ids: [ids.a] })
    vi.setSystemTime(Date.now() + 20 * H)
    B.tablas.movement_edits.push({ movement_id: ids.a, edited_at: new Date(Date.now() - 1000).toISOString(), changed: { status: { old: 'pendiente', new: 'aprobado' } } })
    await pedir('owner', { movimiento_ids: [ids.a] })
    expect(R.salieron).toHaveLength(2)
  })
})

describe('pago-notificar · nunca sellado sin haber salido', () => {
  it('sin confirmación después de insistir: no sella y dice que no se sabe', async () => {
    vi.stubGlobal('fetch', async () => { throw new TypeError('sin red') })
    expect(await pedir('owner', lote)).toMatchObject({ ok: false, sin_confirmar: true })
    expect(sello(ids.a)).toBeNull()
  })
  it('Resend contesta 200 sin id: tampoco', async () => {
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 200 }))
    expect(await pedir('owner', lote)).toMatchObject({ ok: false, sin_confirmar: true })
    expect(sello(ids.a)).toBeNull()
  })
  it('si no se puede leer cuándo se pagó, no manda con otra fecha', async () => {
    B.lecturaCae = 'movement_edits'
    expect(await pedir('owner', lote)).toMatchObject({ ok: false })
    expect(R.pedidos).toBe(0)
  })
})
