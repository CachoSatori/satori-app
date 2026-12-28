// Horarios · el envío de lo pendiente, con el cliente de Supabase DE VERDAD (solo la red y el aparato son de mentira): con qué token
// sale cada pedido, qué pasa si entra otra persona en el medio, si vence la sesión o si otra pestaña retiene el candado.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Op } from './tipos'

const H = vi.hoisted(() => ({
  idb: new Map<string, unknown>(), sesion: null as string | null, trasLeer: null as (() => void) | null,
  pedidos: [] as { token: string | null; lunes: string; ops: string[] }[], responder: (async () => 200) as (n: number) => Promise<number>,
}))
vi.mock('../../shared/offline/idb', () => ({ STORES: { cache: 'cache' }, idbGet: async (_: string, k: string) => structuredClone(H.idb.get(k)), idbPut: async (_: string, v: unknown, k: string) => { H.idb.set(k, structuredClone(v)) }, idbDelete: async (_: string, k: string) => { H.idb.delete(k) }, idbKeys: async () => [...H.idb.keys()] }))
vi.mock('../../shared/api/supabase', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  const sesion = (u: string) => JSON.stringify({ access_token: `token-${u}`, refresh_token: 'r', token_type: 'bearer', expires_in: 9e6, expires_at: Math.floor(Date.now() / 1000) + 9e6, user: { id: u } })
  return { supabase: createClient('https://proyecto-ficticio.supabase.co', 'clave-ficticia', {
    auth: { autoRefreshToken: false, detectSessionInUrl: false, storageKey: 's', storage: {
      getItem: (k: string) => { const s = k === 's' && H.sesion ? sesion(H.sesion) : null; if (k === 's' && s) { H.trasLeer?.(); H.trasLeer = null } return s },
      setItem: () => {}, removeItem: () => {},
    } },
    global: { fetch: async (_: unknown, init?: RequestInit) => {
      const b = JSON.parse(String(init?.body)) as { p_lunes: string; p_ops: Op[] }
      const n = H.pedidos.push({ token: new Headers(init?.headers).get('Authorization'), lunes: b.p_lunes, ops: b.p_ops.map(o => o.op) })
      const st = await H.responder(n)
      return new Response(JSON.stringify(st === 200 ? { local: 'uno', lunes: b.p_lunes, turnos: [], resultados: b.p_ops.map(o => ({ op: o.op, turno: o.turno, estado: 'ok', por: null })) } : { code: 'PGRST301', message: 'JWT' }), { status: st, headers: { 'content-type': 'application/json' } })
    } },
  }) }
})
import { estadoDe, loPendiente, mandar, mandarTodo, modificar, olvidarMemoria, pendientesDe, TOPE_CANDADO_MS } from './colas'

const L1 = '2027-01-04', L2 = '2027-01-11'
const de = (usuario: string, lunes: string) => ({ usuario, local: 'uno', lunes })
const op = (id: string): Op => ({ op: id, tras: null, turno: `t-${id}`, base: 1, accion: 'guardar', dia: L1, puesto_id: 'salon', entrada: '16:00', salida: '22:00', tipo: 'normal', plaza: 1, empleado_id: 'ana' })
const agregar = (d: ReturnType<typeof de>, id: string) => modificar(d, g => ({ ...g, ops: [...g.ops, op(id)] }))
const guardadas = (d: ReturnType<typeof de>) => ((H.idb.get(`hor:cola:${d.usuario}:uno:${d.lunes}`) as { ops: Op[] } | undefined)?.ops ?? []).map(o => o.op)
const compuerta = () => { let abrir = () => {}; const p = new Promise<void>(r => { abrir = r }); return { p, abrir } }

/** Los candados del navegador: uno por nombre, en fila, y se deja de esperar con `signal`. */
function candados() {
  const cola = new Map<string, Promise<unknown>>()
  return { request: (nombre: string, o: { signal?: AbortSignal } | (() => unknown), g?: () => unknown) => {
    const f = (g ?? o) as () => unknown, signal = g ? (o as { signal?: AbortSignal }).signal : undefined
    let entro = false, vencio = false
    const p = (cola.get(nombre) ?? Promise.resolve()).then(() => { if (vencio) return; entro = true; return f() })
    cola.set(nombre, p.catch(() => undefined))
    return Promise.race([p, new Promise((_, no) => signal?.addEventListener('abort', () => { if (!entro) { vencio = true; no(new DOMException('', 'AbortError')) } }))])
  } }
}

beforeEach(() => { H.idb.clear(); H.pedidos = []; H.responder = async () => 200; H.sesion = 'encargado'; H.trasLeer = null; olvidarMemoria(); vi.stubGlobal('navigator', { locks: candados() }) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('nada sale con la sesión de otra persona', () => {
  it('dos semanas pendientes y respuesta lenta: si en el medio entra otra persona, la segunda no sale y queda para su dueño', async () => {
    await agregar(de('encargado', L1), 'a'); await agregar(de('encargado', L2), 'b')
    const lenta = compuerta()
    H.responder = async () => { await lenta.p; return 200 }
    const todo = mandarTodo('encargado')
    await vi.waitFor(() => expect(H.pedidos).toHaveLength(1))
    H.sesion = 'dueno'          // sale el encargado y entra el dueño, con la primera respuesta todavía en camino
    lenta.abrir(); await todo
    await mandarTodo('dueno')
    expect(H.pedidos).toEqual([{ token: 'Bearer token-encargado', lunes: L1, ops: ['a'] }])
    expect([guardadas(de('encargado', L1)), guardadas(de('encargado', L2))]).toEqual([[], ['b']])
    H.sesion = 'encargado'; await mandarTodo('encargado')
    expect(H.pedidos.slice(1)).toEqual([{ token: 'Bearer token-encargado', lunes: L2, ops: ['b'] }])
    expect(pendientesDe('encargado')).toEqual([])
  })
  it('lo mismo entre dos tandas de la misma semana', async () => {
    const d = de('encargado', L1)
    await agregar(d, 'a')
    const lenta = compuerta()
    H.responder = async () => { await lenta.p; return 200 }
    const m = mandar(d)
    await vi.waitFor(() => expect(H.pedidos).toHaveLength(1))
    await agregar(d, 'b')
    H.sesion = 'dueno'; lenta.abrir()
    expect(await m).toBe(false)
    expect([H.pedidos.map(p => p.ops), guardadas(d)]).toEqual([[['a']], ['b']])
  })
  it('si la sesión cambia justo entre la comparación y la salida del pedido, el pedido lleva el token de quien hizo el cambio', async () => {
    await agregar(de('encargado', L1), 'a')
    H.trasLeer = () => { H.sesion = 'dueno' }
    await mandarTodo('encargado')
    expect(H.pedidos.map(p => p.token)).toEqual(['Bearer token-encargado'])
  })
})

describe('sesión vencida', () => {
  it('un 401 no se toma como rechazo: lo dice, corta la vuelta y la siguiente lo manda solo', async () => {
    await agregar(de('encargado', L1), 'a'); await agregar(de('encargado', L2), 'b')
    H.responder = async n => (n === 1 ? 401 : 200)
    await mandarTodo('encargado')
    expect(H.pedidos).toHaveLength(1)
    expect(pendientesDe('encargado').map(p => p.motivo)).toEqual(['sesion', 'senal'])
    await mandarTodo('encargado')
    expect(H.pedidos.map(p => p.ops)).toEqual([['a'], ['a'], ['b']])
    expect(pendientesDe('encargado')).toEqual([])
  })
  it('sin sesión no pide nada; cuando vuelve, sale', async () => {
    await agregar(de('encargado', L1), 'a')
    H.sesion = null; await mandarTodo('encargado')
    expect([H.pedidos.length, guardadas(de('encargado', L1))]).toEqual([0, ['a']])
    H.sesion = 'encargado'; await mandarTodo('encargado')
    expect(H.pedidos).toHaveLength(1)
  })
})

describe('el candado lo retiene otra pestaña', () => {
  const retener = (nombre: string) => { const c = compuerta(); void navigator.locks.request(nombre, () => c.p); return c.abrir }
  it('el de mandar: deja de esperar, lo dice, no pierde nada y lo manda cuando se libera', async () => {
    const d = de('encargado', L1)
    await agregar(d, 'a')
    const soltar = retener('hor-mandar-hor:cola:encargado:uno:' + L1)
    vi.useFakeTimers()
    const m = mandar(d)
    await vi.advanceTimersByTimeAsync(TOPE_CANDADO_MS + 1)
    expect(await m).toBe(false)
    expect([pendientesDe('encargado')[0].motivo, guardadas(d), H.pedidos.length]).toEqual(['candado', ['a'], 0])
    soltar(); await mandarTodo('encargado')
    expect([H.pedidos.map(p => p.ops), pendientesDe('encargado')]).toEqual([[['a']], []])
  })
  it('el de escribir: dice que no quedó en el aparato y, al liberarse, escribe TODO lo que faltaba, en orden', async () => {
    const d = de('encargado', L1)
    H.sesion = null   // que no salga: acá se mira solo lo guardado
    const soltar = retener('hor-escribir-hor:cola:encargado:uno:' + L1)
    vi.useFakeTimers()
    const w = agregar(d, 'a')
    await vi.advanceTimersByTimeAsync(TOPE_CANDADO_MS + 1); await w
    expect([estadoDe(d).guardada, estadoDe(d).ops.length, guardadas(d)]).toEqual([false, 1, []])
    expect(pendientesDe('encargado')[0].guardada).toBe(false)
    soltar(); await agregar(d, 'b')
    expect([estadoDe(d).guardada, guardadas(d)]).toEqual([true, ['a', 'b']])
  })
  it('sin tocar nada más, la vuelta de fondo también termina de escribir', async () => {
    const d = de('encargado', L1)
    H.sesion = null
    const soltar = retener('hor-escribir-hor:cola:encargado:uno:' + L1)
    vi.useFakeTimers()
    const w = agregar(d, 'a')
    await vi.advanceTimersByTimeAsync(TOPE_CANDADO_MS + 1); await w
    soltar(); await mandarTodo('encargado')
    expect([estadoDe(d).guardada, guardadas(d)]).toEqual([true, ['a']])
  })
})

it('descartar saca justo lo que se mostró: lo agregado después queda', async () => {
  const d = de('encargado', L1)
  await agregar(d, 'a')
  const x = await loPendiente(d)
  expect(x.textos).toEqual(['Turno 16–22 del lun 4: una persona'])
  await agregar(d, 'b'); x.descartar()
  await vi.waitFor(() => expect(guardadas(d)).toEqual(['b']))
})
