// @vitest-environment happy-dom
// Arranque y renovación de sesión con el cliente REAL de supabase-js (el singleton de la app, con su safeNavigatorLock) y un
// candado EXCLUSIVO como el del navegador. auth-js espera a los callbacks de onAuthStateChange con el candado tomado: si uno
// espera una consulta (que necesita ese candado para leer el token), se traban hasta que vencen los topes de 8 s → login a
// los 8 s, entrada a los 16 s. Reloj falso: los tiempos son exactos. Datos ficticios; la red es un fetch de mentira.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

type Pedido = { id: string; responder: () => void }
const CLAVE = 'sb-127-auth-token'
const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
const sesion = (id: string, vence = 3600) => {
  const exp = Math.floor(Date.now() / 1000) + vence
  return { access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: id, exp })}.ZmlybWE`, refresh_token: `r-${id}`, token_type: 'bearer',
    expires_in: vence, expires_at: exp, user: { id, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' } }
}

/** navigator.locks exclusivo: una cola por nombre; `signal` saca de la cola al que se cansó de esperar. */
function candadoExclusivo() {
  const colas = new Map<string, Promise<unknown>>()
  return {
    request(nombre: string, op: { signal?: AbortSignal }, fn: () => Promise<unknown>) {
      const previa = colas.get(nombre) ?? Promise.resolve()
      let entro = false, cansado = false
      const turno = previa.then(() => { if (cansado) return; entro = true; return fn() })
      colas.set(nombre, turno.catch(() => undefined))
      return new Promise((ok, mal) => {
        turno.then(v => { if (!cansado) ok(v) }, mal)
        op.signal?.addEventListener('abort', () => {
          if (entro) return
          cansado = true
          mal(Object.assign(new Error('abortado'), { name: 'AbortError' }))
        })
      })
    },
  }
}

let pedidos: Pedido[]            // consultas a profiles, en orden
let retener: boolean             // true: la respuesta espera a `responder()`
let estados: string[]            // lo que las rutas habrían mostrado, sin repetidos seguidos
let visto: { usuario?: string; perfil?: string; cargando: boolean }

async function montar() {
  const { AuthProvider, useAuth } = await import('./useAuth')
  const { supabase } = await import('../api/supabase')
  function Sonda() {
    const { user, profile, loading } = useAuth()
    visto = { usuario: user?.id, perfil: profile?.id, cargando: loading }
    const e = loading ? 'cargando' : user && profile ? `app:${user.id}/${profile.id}` : 'login'   // mismo criterio que PrivateRoute
    if (estados.at(-1) !== e) estados.push(e)
    return null
  }
  render(<AuthProvider><Sonda /></AuthProvider>)
  return supabase
}
const pasar = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

beforeEach(() => {
  vi.resetModules(); vi.useFakeTimers()
  vi.spyOn(console, 'log').mockImplementation(() => {}); vi.spyOn(console, 'warn').mockImplementation(() => {})
  localStorage.clear(); pedidos = []; estados = []; retener = false
  Object.defineProperty(navigator, 'locks', { configurable: true, value: candadoExclusivo() })
  vi.stubGlobal('BroadcastChannel', undefined)
  vi.stubGlobal('Worker', class { postMessage() {} terminate() {} })   // supabase.ts pide realtime.worker
  vi.stubGlobal('fetch', vi.fn(async (entrada: RequestInfo | URL, op?: RequestInit) => {
    const url = String(entrada instanceof Request ? entrada.url : entrada)
    const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { 'Content-Type': 'application/json' } })
    // Con demora, como la red: así la respuesta llega con useAuth ya escuchando
    if (url.includes('/auth/v1/token')) await new Promise(ok => setTimeout(ok, 50))
    if (url.includes('/auth/v1/token')) return json(sesion(String(JSON.parse(String(op?.body)).refresh_token).slice(2)))
    if (url.includes('/auth/v1/logout')) return new Response(null, { status: 204 })
    if (url.includes('/rest/v1/profiles')) {
      const id = /id=eq\.([^&]+)/.exec(url)![1]
      return new Promise<Response>(ok => {
        const responder = () => ok(json({ id, role: 'cajero', is_active: true }))
        pedidos.push({ id, responder }); if (!retener) responder()
      })
    }
    throw new Error(`pedido inesperado: ${url}`)
  }))
})
afterEach(() => {
  cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks()
  Reflect.deleteProperty(navigator, 'locks')
})

// El mecanismo, aislado: la misma consulta, esperada DENTRO del callback o lanzada desde él sin esperarla.
describe('auth-js 2.106 retiene el candado mientras corre el callback', () => {
  const medir = async (esperar: boolean) => {
    localStorage.setItem(CLAVE, JSON.stringify(sesion('u1')))
    const { supabase, withTimeout, AUTH_OP_TIMEOUT_MS } = await import('../api/supabase')
    await vi.advanceTimersByTimeAsync(100)
    const inicio = Date.now()
    let consulta = -1, renovacion = -1
    supabase.auth.onAuthStateChange((ev) => {
      if (ev !== 'TOKEN_REFRESHED') return
      const p = withTimeout(Promise.resolve(supabase.from('profiles').select('*').eq('id', 'u1').single()), AUTH_OP_TIMEOUT_MS, 'prueba', null as never)
        .then(() => { consulta = Date.now() - inicio })
      return esperar ? p : undefined
    })
    void supabase.auth.refreshSession().then(() => { renovacion = Date.now() - inicio })
    await vi.advanceTimersByTimeAsync(20_000)
    return { consulta, renovacion }
  }
  it('esperada adentro: la consulta vence a los 8 s y la renovación con ella', async () => {
    const r = await medir(true)
    expect(r.consulta).toBeGreaterThanOrEqual(8000); expect(r.renovacion).toBeGreaterThanOrEqual(8000)
  })
  it('sin esperarla: las dos terminan enseguida', async () => {
    const r = await medir(false)
    expect(r.consulta).toBeLessThan(1000); expect(r.renovacion).toBeLessThan(1000)
    expect(r.consulta).toBeGreaterThanOrEqual(0); expect(r.renovacion).toBeGreaterThanOrEqual(0)
  })
})

it('ningún callback de onAuthStateChange de la app es async (R55)', () => {
  const fuentes = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter(f => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map(f => ({ f, t: readFileSync(join('src', f), 'utf8') })).filter(x => x.t.includes('.auth.onAuthStateChange('))
  expect(fuentes.length).toBeGreaterThanOrEqual(4)
  expect(fuentes.filter(x => /onAuthStateChange\(\s*async\b/.test(x.t)).map(x => x.f)).toEqual([])
})

describe('arranque y renovación con el candado real de auth-js', () => {
  it('sesión guardada: entra sin esperar un tope, sin pasar por el login y con un solo pedido del perfil', async () => {
    localStorage.setItem(CLAVE, JSON.stringify(sesion('u1')))
    await montar(); await pasar(1000)
    expect(estados).toEqual(['cargando', 'app:u1/u1'])
    await pasar(20_000)
    expect(estados).toEqual(['cargando', 'app:u1/u1'])
    expect(pedidos).toHaveLength(1)
  })
  it('sesión guardada con el token vencido: renueva y entra, sin login', async () => {
    localStorage.setItem(CLAVE, JSON.stringify(sesion('u1', -60)))
    await montar(); await pasar(1000)
    expect(estados).toEqual(['cargando', 'app:u1/u1'])
  })
  it('renovar la sesión no espera al perfil: termina aunque profiles no conteste, y la app no se mueve', async () => {
    localStorage.setItem(CLAVE, JSON.stringify(sesion('u1')))
    const sb = await montar(); await pasar(1000)
    retener = true
    let listo = false
    void sb.auth.refreshSession().then(() => { listo = true })
    await pasar(1000)
    expect(listo).toBe(true)
    expect(pedidos).toHaveLength(2)   // la renovación vuelve a leer el perfil (rol, cuenta activa), como siempre
    expect(estados).toEqual(['cargando', 'app:u1/u1'])
  })
  it('sin sesión: login enseguida, sin pedir perfil', async () => {
    await montar(); await pasar(1000)
    expect(estados).toEqual(['cargando', 'login']); expect(pedidos).toHaveLength(0)
  })
  it('perfil lento: sigue cargando (nunca el login) hasta que llega', async () => {
    localStorage.setItem(CLAVE, JSON.stringify(sesion('u1'))); retener = true
    await montar(); await pasar(5000)
    expect(estados).toEqual(['cargando'])
    pedidos[0].responder(); await pasar(10)
    expect(estados).toEqual(['cargando', 'app:u1/u1'])
  })
  it('cambia el usuario con el perfil en vuelo: la respuesta vieja se descarta', async () => {
    localStorage.setItem(CLAVE, JSON.stringify(sesion('u1'))); retener = true
    const sb = await montar(); await pasar(100)
    await act(async () => { await sb.auth.signOut({ scope: 'local' }) })
    expect(estados.at(-1)).toBe('login')
    const u2 = sesion('u2')
    // setSession valida el usuario contra /user; el refresh da la misma sesión sin ese pedido
    void sb.auth.refreshSession({ refresh_token: u2.refresh_token }); await pasar(100)
    expect(pedidos.map(p => p.id)).toEqual(['u1', 'u2'])
    pedidos[1].responder(); await pasar(10)
    pedidos[0].responder(); await pasar(10)
    expect(visto).toEqual({ usuario: 'u2', perfil: 'u2', cargando: false })
    expect(estados.some(e => e === 'app:u2/u1')).toBe(false)
  })
  it('cambia el usuario sin cierre de sesión (otra pestaña): espera el perfil nuevo, no usa el anterior', async () => {
    localStorage.setItem(CLAVE, JSON.stringify(sesion('u1')))
    const sb = await montar(); await pasar(1000)
    retener = true
    void sb.auth.refreshSession({ refresh_token: 'r-u2' }); await pasar(1000)
    expect(estados).toEqual(['cargando', 'app:u1/u1', 'cargando'])
    pedidos[1].responder(); await pasar(10)
    expect(estados).toEqual(['cargando', 'app:u1/u1', 'cargando', 'app:u2/u2'])
  })
  it('cerrar sesión: sin usuario ni perfil enseguida', async () => {
    localStorage.setItem(CLAVE, JSON.stringify(sesion('u1')))
    const sb = await montar(); await pasar(1000)
    await act(async () => { await sb.auth.signOut() })
    expect(visto).toEqual({ usuario: undefined, perfil: undefined, cargando: false })
  })
})
