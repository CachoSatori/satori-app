// El index.ts REAL de la Edge con la base y Resend simulados: ninguna salida a la red. Datos ficticios.
// El Resend simulado sigue su documentación (clave 24 h; misma clave y cuerpo → respuesta original; en curso o con otro
// cuerpo → 409). La base aplica por rol lo que decide la RLS real: el cajero no ve movement_edits y el contador no
// escribe cash_movements (un update sin permiso cambia 0 filas, sin error). Quién VE un pago: `VE` (el de otro local y el rol
// sin permiso no reciben la fila, sin error). Todo lo que hace service_role queda anotado en `B.service`.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { editsEjemplo, facturaA, facturaB, ids, PAGO_ISO } from './plantilla.ejemplo.ts'
import type { MovimientoPago } from './pago.ts'

const H = 60 * 60 * 1000
type Fila = Record<string, unknown> & { id?: string }
const B = vi.hoisted(() => ({
  tablas: {} as Record<string, Record<string, unknown>[]>, selloCae: 0, lecturaCae: '' as string, service: [] as string[],
}))
const log = vi.spyOn(console, 'error').mockImplementation(() => {})
const etapas = () => log.mock.calls.map((c) => (JSON.parse(c[0] as string) as { etapa: string }).etapa)

vi.mock('https://esm.sh/@supabase/supabase-js@2', () => ({
  createClient: (_u: string, clave: string, o?: { global?: { headers?: { Authorization?: string } } }) => {
    const rol = clave === 'svc' ? 'service' : (o?.global?.headers?.Authorization ?? '').replace('Bearer ', '')
    const from = (tabla: string) => {
      const filtros: ((f: Fila) => boolean)[] = []
      let cambio: Record<string, unknown> | null = null
      const correr = () => {
        if (rol === 'service') B.service.push(cambio ? `escribe ${tabla}: ${Object.keys(cambio).join()}` : `lee ${tabla}`)
        else if (tabla === 'cash_movements' && ['otro_local', 'salonero'].includes(rol)) return { data: [], error: null }
        else if (tabla === 'suppliers' && rol === 'sin_proveedor') return { data: [], error: null }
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
    return { from, auth: { getUser: async () => ({ data: { user: rol && rol !== 'vencido' ? { id: rol } : null } }) } }
  },
}))

/** Resend según su documentación. `salieron` = correos que de verdad recibe el proveedor. */
function resend() {
  const claves = new Map<string, { cuerpo: string; en: number; id: string | null }>()
  const r = {
    salieron: [] as { to: string[]; html: string; subject: string }[], pedidos: 0,
    perderRespuesta: 0, rechazar: 0, codigo: 422, tarda: 0, colgar: 0,
    /** true = guarda los rechazos con la clave 24 h (su documentación no lo dice; el diagrama de su blog lo sugiere). */
    guardaErrores: false, rechazos: new Map<string, number>(),
    fetch: async (_url: string, init: { headers: Record<string, string>; body: string; signal?: AbortSignal }) => {
      r.pedidos++
      const j = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s })
      const k = init.headers['Idempotency-Key']
      const previa = k ? claves.get(k) : undefined
      if (previa && Date.now() - previa.en < 24 * H) {
        if (previa.cuerpo !== init.body) return j(409, { name: 'invalid_idempotent_request' })
        return previa.id ? j(200, { id: previa.id }) : j(409, { name: 'concurrent_idempotent_requests' })
      }
      if (r.colgar > 0) { r.colgar--; await new Promise((_, no) => init.signal?.addEventListener('abort', () => no(new DOMException('tope', 'TimeoutError')))) }
      if (r.guardaErrores && Date.now() - (r.rechazos.get(k) ?? -Infinity) < 24 * H) return j(r.codigo, { name: 'error_guardado' })
      if (r.rechazar > 0) { r.rechazar--; r.rechazos.set(k, Date.now()); return j(r.codigo, { name: 'validation_error', message: 'proveedor@ejemplo.test no vale' }) }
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
let env: Record<string, string>
let atender: (r: Request) => Promise<Response>
const movs = () => B.tablas.cash_movements as unknown as MovimientoPago[]
const sello = (id: string) => movs().find((m) => m.id === id)!.proveedor_notificado_at ?? null
/** Llama a la Edge como la app y deja correr las esperas (reloj falso). */
async function pedir(rol: string, cuerpo: unknown) {
  const p = atender(new Request('https://x.test/', { method: 'POST', headers: { Authorization: `Bearer ${rol}` }, body: JSON.stringify(cuerpo) }))
    .then(async (r) => ({ status: r.status, ...(await r.json() as Record<string, unknown>) }))
  let listo = false
  void p.finally(() => { listo = true })
  // Se avanza de a poco, cediendo el turno, hasta que conteste.
  for (let i = 0; !listo; i++) {
    if (i > 1200) throw new Error('la función no contestó en 2 minutos')
    await vi.advanceTimersByTimeAsync(100); await new Promise((r) => setImmediate(r))
  }
  return p
}
const lote = { movimiento_ids: [ids.a, ids.b] }
const REENVIO = '11111111-1111-4111-8111-111111111111'

beforeEach(async () => {
  vi.useFakeTimers({ now: Date.parse(PAGO_ISO) + 2000, toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  log.mockClear()
  // Lo que corre fuera del reloj falso haría depender la prueba de lo cargada que esté la máquina (cayó así en el CI):
  // la misma huella, sin el hilo aparte de crypto.subtle; el mismo tope de AbortSignal.timeout, con setTimeout.
  vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (_a, d) => Uint8Array.from(createHash('sha256').update(new Uint8Array(d as ArrayBuffer)).digest()).buffer)
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => { const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal })
  Object.assign(B, { selloCae: 0, lecturaCae: '', service: [], tablas: {
    cash_movements: [facturaA, facturaB].map((f) => ({ ...f, session_id: null, proveedor_notificado_at: null })),
    movement_edits: editsEjemplo.map((e) => ({ ...e })),
    suppliers: [{ id: facturaA.supplier_id, name: 'Proveedor de Ejemplo', email: 'proveedor@ejemplo.test', notificar_pago: 'email' }],
    credit_applications: [], cash_sessions: [],
  } })
  R = resend()
  vi.resetModules()
  env = { SUPABASE_URL: 'https://x.test', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'svc', RESEND_API_KEY: 'k' }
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
    expect(await pedir('owner', lote)).toMatchObject({ ok: true, sellado: false })
    expect(sello(ids.a)).toBeNull()
    expect(etapas()).toEqual(['sello'])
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
    expect(await pedir('owner', lote)).toMatchObject({ ok: false, rechazado: true })
    expect(R.pedidos).toBe(1)
    expect([sello(ids.a), sello(ids.b)]).toEqual([null, null])
    expect(await pedir('owner', lote)).toMatchObject({ ok: true })
    expect(R.salieron).toHaveLength(1)
  })
  it.each([422, 429])('si Resend guardara el rechazo (%i) con la clave: el próximo intento de una persona sale igual', async (codigo) => {
    Object.assign(R, { rechazar: 9, codigo, guardaErrores: true })
    expect(await pedir('owner', lote)).toMatchObject({ ok: false, rechazado: true })
    R.rechazar = 0
    expect(await pedir('owner', lote)).toMatchObject({ ok: false, rechazado: true })   // la misma clave repite el rechazo
    expect(await pedir('owner', { ...lote, intento: REENVIO })).toMatchObject({ ok: true, sellado: true })
    expect(await pedir('owner', { ...lote, intento: REENVIO.replace(/^1/, '2') })).toMatchObject({ ok: true, ya_enviado: true })
    expect(R.salieron).toHaveLength(1)
  })
  it.each([429, 500])('un %i pasajero se resuelve en la misma llamada', async (codigo) => {
    Object.assign(R, { rechazar: 2, codigo })
    expect(await pedir('owner', lote)).toMatchObject({ ok: true, sellado: true })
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
  it('sin confirmación después de insistir: no sella y dice que no se sabe, nunca «rechazado»', async () => {
    vi.stubGlobal('fetch', async () => { throw new TypeError('sin red') })
    const r = await pedir('owner', lote)
    expect(r).toMatchObject({ ok: false, sin_confirmar: true })
    expect(r).not.toHaveProperty('rechazado')
    expect(sello(ids.a)).toBeNull()
  })
  it.each([500, 408])('Resend contesta %i todo el tiempo: dudoso, no rechazado', async (codigo) => {
    Object.assign(R, { rechazar: 9, codigo })
    const r = await pedir('owner', lote)
    expect(r).toMatchObject({ ok: false, sin_confirmar: true })
    expect(r).not.toHaveProperty('rechazado')
  })
  it.each([422, 429])('salió, se perdió la respuesta y después contesta %i: sigue siendo dudoso', async (codigo) => {
    let n = 0
    vi.stubGlobal('fetch', async () => { if (n++ === 0) throw new TypeError('connection reset'); return new Response('{"name":"x"}', { status: codigo }) })
    const r = await pedir('owner', lote)
    expect(r).toMatchObject({ ok: false, sin_confirmar: true })
    expect(r).not.toHaveProperty('rechazado')
  })
  it('Resend no contesta nunca al primero: a los 10 s se corta y el reintento lo saca', async () => {
    R.colgar = 1
    const desde = Date.now()
    expect(await pedir('owner', lote)).toMatchObject({ ok: true })
    expect(Date.now() - desde).toBeLessThan(13_000)   // 10 s de tope + 1 s de espera
    expect(R.salieron).toHaveLength(1)
  })
  it('Resend contesta 200 sin id: tampoco', async () => {
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 200 }))
    expect(await pedir('owner', lote)).toMatchObject({ ok: false, sin_confirmar: true })
    expect(sello(ids.a)).toBeNull()
  })
  it.each([
    ['movement_edits', 'leer_fecha_pago'], ['cash_sessions', 'leer_fecha_facturas'], ['credit_applications', 'leer_creditos'],
    ['cash_movements', 'leer_movimientos'], ['suppliers', 'leer_proveedor'],
  ])('no se pudo leer %s: no manda con otro dato, no sella y queda registrado', async (tabla, etapa) => {
    movs().forEach((m) => { m.session_id = 's1' })
    B.lecturaCae = tabla
    expect(await pedir('owner', lote)).toMatchObject({ ok: false })
    expect(R.pedidos).toBe(0)
    expect(sello(ids.a)).toBeNull()
    expect(etapas()).toEqual([etapa])
  })
  it('un error que nadie esperaba: dudoso, nunca «rechazado» ni «no salió»; el registro solo dice el tipo', async () => {
    vi.spyOn(crypto.subtle, 'digest').mockRejectedValue(new RangeError('proveedor@ejemplo.test'))
    const r = await pedir('owner', lote)
    expect(r).toMatchObject({ ok: false, sin_confirmar: true })
    expect(r).not.toHaveProperty('rechazado')
    expect(JSON.parse(log.mock.calls[0][0] as string)).toEqual({ fn: 'pago-notificar', etapa: 'no_controlado', status: 200, facturas: 2, tipo: 'RangeError' })
  })
  it('sin service_role no podría sellar: no manda y queda registrado', async () => {
    delete env.SUPABASE_SERVICE_ROLE_KEY
    vi.resetModules(); await import('./index.ts')
    expect(await pedir('owner', lote)).toMatchObject({ ok: false })
    expect(R.pedidos).toBe(0)
    expect(etapas()).toEqual(['sin_service_role'])
  })
  it('el registro de un rechazo dice el código y cuántas facturas; ni correo, ni nombre, ni ids', async () => {
    R.rechazar = 1
    await pedir('owner', lote)
    expect(log.mock.calls).toHaveLength(1)
    expect(JSON.parse(log.mock.calls[0][0] as string)).toEqual({ fn: 'pago-notificar', etapa: 'rechazado', status: 200, facturas: 2, http: 422, codigo: 'validation_error' })
  })
})

describe('pago-notificar · el portón (service_role nunca decide quién puede)', () => {
  const nada = () => { expect(R.pedidos).toBe(0); expect(B.service).toEqual([]); expect([sello(ids.a), sello(ids.b)]).toEqual([null, null]) }
  it.each([['pago de otro local', 'otro_local'], ['rol sin permiso', 'salonero']])('%s: 404, sin correo ni sello', async (_n, rol) => {
    expect(await pedir(rol, lote)).toMatchObject({ status: 404, ok: false })
    expect(await pedir(rol, { ...lote, reenvio: REENVIO })).toMatchObject({ status: 404, ok: false })
    nada()
  })
  it('sin sesión o con la sesión vencida: 401', async () => {
    const r = await atender(new Request('https://x.test/', { method: 'POST', body: JSON.stringify(lote) }))
    expect(r.status).toBe(401)
    expect(await pedir('vencido', lote)).toMatchObject({ status: 401, ok: false })
    nada()
  })
  it('no puede ver al proveedor, o el proveedor no quiere avisos: no sale', async () => {
    expect(await pedir('sin_proveedor', lote)).toMatchObject({ ok: false, skipped: expect.any(String) })
    B.tablas.suppliers[0].notificar_pago = 'no'
    expect(await pedir('owner', lote)).toMatchObject({ ok: false, skipped: expect.any(String) })
    nada()
  })
  it('facturas de dos proveedores, o una sin pagar: no sale nada', async () => {
    movs()[1].supplier_id = 'otro-prov'
    expect(await pedir('owner', lote)).toMatchObject({ status: 400, ok: false })
    Object.assign(movs()[1], { supplier_id: facturaA.supplier_id, status: 'pendiente' })
    expect(await pedir('owner', lote)).toMatchObject({ status: 409, pendientes: [ids.b] })
    nada()
  })
  it('el destinatario y el texto salen de la base: lo que venga en la llamada se ignora', async () => {
    const ajeno = 'ajeno@ejemplo.test'
    await pedir('owner', { ...lote, to: ajeno, email: ajeno, cc: [ajeno], subject: 'ajeno', html: 'ajeno' })
    expect(R.salieron).toHaveLength(1)
    expect(Object.keys(R.salieron[0]).sort()).toEqual(['from', 'html', 'subject', 'to'])
    expect(R.salieron[0].to).toEqual(['proveedor@ejemplo.test'])
    expect(JSON.stringify(R.salieron[0])).not.toContain('ajeno')
  })
  it('service_role hace dos cosas y nada más: leer la fecha del pago y escribir el sello de ESE lote', async () => {
    await pedir('cajero', { movimiento_ids: [ids.a] })
    expect(B.service).toEqual(['lee movement_edits', 'escribe cash_movements: proveedor_notificado_at'])
    expect(sello(ids.a)).not.toBeNull()
    expect(sello(ids.b)).toBeNull()
  })
})
