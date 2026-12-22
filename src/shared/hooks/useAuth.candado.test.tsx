// @vitest-environment happy-dom
// Arranque y renovación de sesión con el cliente REAL de supabase-js (el singleton de la app, con su safeNavigatorLock) y un
// candado EXCLUSIVO como el del navegador. auth-js espera a los callbacks de onAuthStateChange con el candado tomado: si uno
// espera una consulta (que necesita ese candado para leer el token), se traban hasta que vencen los topes de 8 s → login a
// los 8 s, entrada a los 16 s. Es una carrera: solo pasa si useAuth ya escucha cuando el cliente termina de iniciar. Reloj falso: los tiempos son exactos. Datos ficticios; la red es un fetch de mentira.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CLAVE_SESION as CLAVE, canalEntrePestanas, candadoExclusivo, sesion } from './authRealDePrueba'

type Pedido = { id: string; responder: (cambios?: object) => void }
let pedidos: Pedido[]            // consultas a profiles, en orden
let retener: boolean             // true: la respuesta espera a `responder()`
let estados: string[]            // lo que las rutas habrían mostrado, sin repetidos seguidos
let visto: { usuario?: string; perfil?: string; rol?: string; cargando: boolean }

async function montar() {
  const { AuthProvider, useAuth } = await import('./useAuth')
  const { supabase } = await import('../api/supabase')
  const mios = estados   // los de ESTA pestaña
  function Sonda() {
    const { user, profile, loading } = useAuth()
    visto = { usuario: user?.id, perfil: profile?.id, rol: profile?.role, cargando: loading }
    const e = loading ? 'cargando' : user && profile ? `app:${user.id}/${profile.id}` : 'login'   // mismo criterio que PrivateRoute
    if (mios.at(-1) !== e) mios.push(e)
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
    if (url.includes('/auth/v1/token')) {
      const c = JSON.parse(String(op?.body)) as { refresh_token?: string; email?: string }
      return json(sesion(c.refresh_token?.slice(2) ?? c.email!.split('@')[0]))
    }
    if (url.includes('/auth/v1/logout')) return new Response(null, { status: 204 })
    if (url.includes('/rest/v1/profiles')) {
      const id = /id=eq\.([^&]+)/.exec(url)![1]
      return new Promise<Response>(ok => {
        const responder = (cambios = {}) => ok(json({ id, role: 'cajero', is_active: true, ...cambios }))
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
    expect(visto).toEqual({ usuario: 'u2', perfil: 'u2', rol: 'cajero', cargando: false })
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
    expect(visto).toEqual({ usuario: undefined, perfil: undefined, rol: undefined, cargando: false })
  })
})

// La carrera, con el orden fijado a mano. «Inmediato»: el navegador tarda 20 ms en dar el candado y useAuth ya escucha cuando el
// cliente termina de iniciar (emite con el candado tomado). «Tarde»: useAuth se suscribe 300 ms después y ese aviso no lo ve.
describe('carrera entre useAuth y el inicio del cliente', () => {
  it.each([
    ['vigente', 'inmediato', 3600, 'SIGNED_IN'], ['vigente', 'tarde', 3600, null],
    ['vencida', 'inmediato', -60, 'TOKEN_REFRESHED'], ['vencida', 'tarde', -60, null],
  ] as const)('sesión %s, suscriptor %s: entra enseguida, sin login y con un solo pedido', async (_s, cuando, vence, aviso) => {
    localStorage.setItem(CLAVE, JSON.stringify(sesion('u1', vence)))
    if (cuando === 'inmediato') Object.defineProperty(navigator, 'locks', { configurable: true, value: candadoExclusivo(20) })
    const { supabase } = await import('../api/supabase')
    await import('./useAuth')
    if (cuando === 'tarde') await vi.advanceTimersByTimeAsync(300)
    const avisos: string[] = []
    supabase.auth.onAuthStateChange(ev => { avisos.push(ev) })   // testigo: qué alcanza a ver quien se suscribe en este momento
    await montar(); await pasar(1000)
    expect(avisos).toEqual(aviso ? [aviso, 'INITIAL_SESSION'] : ['INITIAL_SESSION'])   // la carrera pasó (o no) de verdad
    expect(estados).toEqual(['cargando', 'app:u1/u1'])
    await pasar(20_000)
    expect(estados).toEqual(['cargando', 'app:u1/u1']); expect(pedidos).toHaveLength(1)
  })
})

describe('respuestas viejas del perfil', () => {
  it('mismo usuario: la primera consulta venció a los 8 s, contesta la segunda y después llega la primera: no la pisa', async () => {
    localStorage.setItem(CLAVE, JSON.stringify(sesion('u1'))); retener = true
    await montar(); await pasar(8100)
    expect(pedidos).toHaveLength(2); expect(estados).toEqual(['cargando'])
    pedidos[1].responder({ role: 'salonero' }); await pasar(10)
    expect(visto.rol).toBe('salonero')
    pedidos[0].responder({ role: 'cajero' }); await pasar(10)
    expect(visto.rol).toBe('salonero')
  })
  it('u1 → u2 → u1: la respuesta del primer u1 tampoco vale', async () => {
    localStorage.setItem(CLAVE, JSON.stringify(sesion('u1'))); retener = true
    const sb = await montar(); await pasar(100)
    for (const id of ['u2', 'u1']) { void sb.auth.refreshSession({ refresh_token: `r-${id}` }); await pasar(200) }
    expect(pedidos.map(p => p.id)).toEqual(['u1', 'u2', 'u1'])
    pedidos[2].responder({ role: 'salonero' }); await pasar(10)
    pedidos[0].responder({ role: 'cajero' }); pedidos[1].responder(); await pasar(10)
    expect(visto).toEqual({ usuario: 'u1', perfil: 'u1', rol: 'salonero', cargando: false })
    expect(estados.filter(e => e.startsWith('app:'))).toEqual(['app:u1/u1'])
  })
})

describe('dos pestañas', () => {
  // Cada pestaña es otra copia de los módulos (otro cliente), con el mismo almacenamiento, el mismo candado y el canal entre ellas
  const dosPestanas = async () => {
    vi.stubGlobal('BroadcastChannel', canalEntrePestanas())
    localStorage.setItem(CLAVE, JSON.stringify(sesion('u1')))
    const a = await montar(), verA = estados
    vi.resetModules(); estados = []
    const b = await montar(), verB = estados
    await pasar(1000)
    expect(verA).toEqual(['cargando', 'app:u1/u1']); expect(verB).toEqual(['cargando', 'app:u1/u1'])
    expect(a).not.toBe(b)
    return { a, verA, verB }
  }
  it('cerrar sesión en una: la otra vuelve al login', async () => {
    const { a, verA, verB } = await dosPestanas()
    void a.auth.signOut(); await pasar(1000)
    expect(verA.at(-1)).toBe('login'); expect(verB).toEqual(['cargando', 'app:u1/u1', 'login'])
  })
  it('entra otro usuario en una: la otra lo sigue y nunca mezcla usuario y perfil', async () => {
    const { a, verA, verB } = await dosPestanas()
    void a.auth.signInWithPassword({ email: 'u2@ejemplo.test', password: 'x' }); await pasar(1000)
    for (const v of [verA, verB]) {
      expect(v.at(-1)).toBe('app:u2/u2')
      expect(v.filter(e => e.startsWith('app:'))).toEqual(['app:u1/u1', 'app:u2/u2'])
    }
  })
  it('renovar en una: ninguna se mueve de su pantalla', async () => {
    const { a, verA, verB } = await dosPestanas()
    let listo = false
    void a.auth.refreshSession().then(() => { listo = true }); await pasar(1000)
    expect(listo).toBe(true)
    await pasar(20_000)
    expect(verA).toEqual(['cargando', 'app:u1/u1']); expect(verB).toEqual(['cargando', 'app:u1/u1'])
  })
})

describe('quién baja «cargando» y cuándo', () => {
  /** El callback de useAuth, para mandarle un aviso a mano. */
  const espiarCallback = async () => {
    const { supabase } = await import('../api/supabase')
    await import('./useAuth')
    const espia = vi.spyOn(supabase.auth, 'onAuthStateChange')
    await montar()
    return espia.mock.calls[0][0] as (ev: string, s: unknown) => void
  }
  it('entra otro usuario y contesta primero el perfil del anterior: sigue cargando, sin un login falso', async () => {
    localStorage.setItem(CLAVE, JSON.stringify(sesion('u1'))); retener = true
    const sb = await montar(); await pasar(100)
    void sb.auth.refreshSession({ refresh_token: 'r-u2' }); await pasar(200)
    pedidos[0].responder(); await pasar(100)
    expect(estados).toEqual(['cargando'])
    pedidos[1].responder(); await pasar(10)
    expect(estados).toEqual(['cargando', 'app:u2/u2'])
  })
  it('INITIAL_SESSION sin sesión, con getSession todavía en camino: no muestra el login', async () => {
    localStorage.setItem(CLAVE, JSON.stringify(sesion('u1', -60)))
    const avisar = await espiarCallback()
    await act(async () => { avisar('INITIAL_SESSION', null) })
    expect(estados).toEqual(['cargando'])
    await pasar(1000)
    expect(estados).toEqual(['cargando', 'app:u1/u1'])
  })
  it('INITIAL_SESSION sin sesión, con el perfil en camino: termina en el login, no queda cargando para siempre', async () => {
    localStorage.setItem(CLAVE, JSON.stringify(sesion('u1'))); retener = true
    const avisar = await espiarCallback(); await pasar(100)
    await act(async () => { avisar('INITIAL_SESSION', null) })
    pedidos[0].responder(); await pasar(100)
    expect(estados).toEqual(['cargando', 'login'])
  })
  it('al desmontar deja de escuchar: renovar ya no pide el perfil', async () => {
    localStorage.setItem(CLAVE, JSON.stringify(sesion('u1')))
    const sb = await montar(); await pasar(1000)
    cleanup(); const antes = pedidos.length
    void sb.auth.refreshSession(); await pasar(1000)
    expect(pedidos).toHaveLength(antes)
  })
})

describe('vigilante del service worker (index.html): 15 s sin __satoriBootOk → desregistra, vacía la caché y recarga', () => {
  const ventana = window as unknown as { __satoriBootOk?: boolean }
  let desregistrar: ReturnType<typeof vi.fn>, recargar: ReturnType<typeof vi.fn>
  beforeEach(() => {
    delete ventana.__satoriBootOk; sessionStorage.clear()
    desregistrar = vi.fn(async () => true); recargar = vi.fn()
    const guion = /<script>(\s*\/\/ SW-WATCHDOG[\s\S]*?)<\/script>/.exec(readFileSync('index.html', 'utf8'))![1]
    new Function('window', 'navigator', 'sessionStorage', 'caches', guion)(
      { get __satoriBootOk() { return ventana.__satoriBootOk }, location: { reload: recargar } },
      { serviceWorker: { controller: {}, getRegistrations: async () => [{ unregister: desregistrar }] } }, sessionStorage, undefined)
  })
  it('la app no arranca (build viejo o roto): sana y recarga una vez', async () => {
    await pasar(14_900); expect(desregistrar).not.toHaveBeenCalled()
    await pasar(200); expect(desregistrar).toHaveBeenCalledTimes(1); expect(recargar).toHaveBeenCalledTimes(1)
  })
  it('sesión vigente y profiles sin responder: marca el arranque enseguida, no salta, y el login sale a los 16 s', async () => {
    localStorage.setItem(CLAVE, JSON.stringify(sesion('u1'))); retener = true
    await montar(); await pasar(1000)
    expect(ventana.__satoriBootOk).toBe(true); expect(estados).toEqual(['cargando'])
    await pasar(20_000)
    expect(estados).toEqual(['cargando', 'login']); expect(desregistrar).not.toHaveBeenCalled(); expect(recargar).not.toHaveBeenCalled()
  })
  it('getSession colgado: no se marca hasta que vence su tope de 8 s, y ahí sale el login', async () => {
    localStorage.setItem(CLAVE, JSON.stringify(sesion('u1', -60)))
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    await montar(); await pasar(7900)
    expect(ventana.__satoriBootOk).toBeUndefined(); expect(estados).toEqual(['cargando'])
    await pasar(200)
    expect(ventana.__satoriBootOk).toBe(true); expect(estados).toEqual(['cargando', 'login'])
  })
})
