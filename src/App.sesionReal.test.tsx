// @vitest-environment happy-dom
// La app entera (rutas, login, /mi-cuenta, recuperación) con el cliente REAL de supabase-js y un candado exclusivo que tarda
// 20 ms, como el del navegador: ingreso, recuperar la clave, cerrar sesión, cambio de usuario, cuenta inactiva, cambio de clave
// obligatorio y sin señal. `vistas` junta lo que hubo en pantalla cada 10 ms, sin repetidos seguidos: ahí se ve un parpadeo.
// Solo se cambian por carteles las pantallas de adentro. Datos ficticios; la red es un fetch de mentira.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { CLAVE_SESION, canalEntrePestanas, candadoExclusivo, sesion } from './shared/hooks/authRealDePrueba'

type Cuenta = { role: string; is_active?: boolean; clave?: string; debe?: boolean; meta?: Record<string, unknown> }
let cuentas: Record<string, Cuenta>
let red: boolean
let demoraPerfil: number
let dibujos: string[]        // cada dibujo de una pantalla de adentro: pantalla · usuario/perfil · rol
let vistas: string[]
let pedidos: string[]

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } })
const espera = (ms: number) => new Promise(ok => setTimeout(ok, ms))
const quien = (op: RequestInit | undefined) => {
  const t = new Headers(op?.headers).get('Authorization')?.split('.')[1]
  return t ? (JSON.parse(atob(t.replace(/-/g, '+').replace(/_/g, '/'))) as { sub: string }).sub : ''
}
const abrir = (id: string, vence = 3600) => sesion(id, vence, cuentas[id].meta)

async function servidor(entrada: RequestInfo | URL, op?: RequestInit): Promise<Response> {
  const url = String(entrada instanceof Request ? entrada.url : entrada), ruta = new URL(url).pathname
  pedidos.push(`${op?.method ?? 'GET'} ${ruta}`)
  await espera(30)
  if (!red) throw new TypeError('Failed to fetch')
  if (ruta === '/auth/v1/token') {
    const c = JSON.parse(String(op?.body)) as { refresh_token?: string; email?: string; password?: string }
    const id = c.refresh_token?.slice(2) ?? c.email!.split('@')[0]
    if (c.email && cuentas[id]?.clave !== c.password) return json({ code: 'invalid_credentials', message: 'Invalid login credentials' }, 400)
    return json(abrir(id))
  }
  if (ruta === '/auth/v1/logout') return new Response(null, { status: 204 })
  if (ruta === '/auth/v1/user') {
    const id = quien(op)
    if (op?.method === 'PUT') { cuentas[id].clave = (JSON.parse(String(op.body)) as { password: string }).password; cuentas[id].debe = false }
    return json(abrir(id).user)
  }
  if (ruta === '/rest/v1/profiles') {
    const id = /[?&]id=eq\.([^&]+)/.exec(url)?.[1]
    if (!id) return json([])
    await espera(demoraPerfil)
    return json({ id, full_name: 'Persona Ficticia', role: cuentas[id].role, is_active: cuentas[id].is_active ?? true })
  }
  if (ruta === '/rest/v1/rpc/seguridad_debo_cambiar_clave') return json(cuentas[quien(op)]?.debe ?? false)
  return json([])
}

const enPantalla = () => {
  const hay = (s: string) => document.querySelector(s)
  const texto = document.body.textContent ?? ''
  if (hay('[data-testid=pantalla]')) return hay('[data-testid=pantalla]')!.textContent!
  if (texto.includes('Cuenta deshabilitada')) return 'cuenta deshabilitada'
  if (texto.includes('Elegí tu contraseña')) return 'primer ingreso'
  if (hay('#mc-nueva')) return texto.includes('Crear contraseña nueva') ? 'crear contraseña' : 'cambiar contraseña'
  if (hay('#olvide-correo')) return 'olvidé mi contraseña'
  if (hay('#password')) return 'login'
  if (hay('.loading-screen')) return 'cargando'
  return texto ? `otra: ${texto.slice(0, 60)}` : 'nada'
}
const mirar = () => { const v = enPantalla(); if (vistas.at(-1) !== v) vistas.push(v) }
async function pasar(ms: number) {
  for (let t = 0; t < ms; t += 10) { await act(async () => { await vi.advanceTimersByTimeAsync(10) }); mirar() }
}
/** Como main.tsx: primero el oyente de recuperación, después la app, en la misma pasada. */
async function abrirApp(ruta = '/') {
  window.history.replaceState({}, '', ruta)
  const [{ default: App }, { iniciarRecuperacion }, { supabase }] =
    await Promise.all([import('./App'), import('./shared/api/recuperarClave'), import('./shared/api/supabase'),
      import('./pages/cuenta/MiCuenta')])   // ya bajada: con el reloj falso, la carga diferida real no avanza
  iniciarRecuperacion()
  render(<App />); mirar()
  return supabase
}
const escribir = (id: string, valor: string) => fireEvent.change(document.querySelector(id)!, { target: { value: valor } })
const entrar = (id: string, clave: string) => { escribir('#email', `${id}@ejemplo.test`); escribir('#password', clave); fireEvent.click(screen.getByRole('button', { name: 'Ingresar' })) }
/** Ningún dibujo mezcla el usuario de uno con el perfil o el rol de otro. */
const sinMezclas = () => { for (const d of dibujos) { const [, u, p, rol] = d.split('|'); expect(p).toBe(u); expect(rol).toBe(cuentas[u].role) } }

beforeEach(() => {
  vi.resetModules(); vi.useFakeTimers()
  for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {})
  localStorage.clear(); sessionStorage.clear()
  cuentas = { cajero: { role: 'cajero', clave: 'clave-ficticia-1' }, salonero: { role: 'salonero', clave: 'clave-ficticia-2' } }
  red = true; demoraPerfil = 30; dibujos = []; vistas = []; pedidos = []
  Object.defineProperty(navigator, 'locks', { configurable: true, value: candadoExclusivo(20) })
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => red })
  vi.stubEnv('BASE_URL', '/')
  vi.stubGlobal('BroadcastChannel', canalEntrePestanas())
  vi.stubGlobal('Worker', class { postMessage() {} terminate() {} })
  vi.stubGlobal('WebSocket', class { readyState = 0; close() {} send() {} addEventListener() {} removeEventListener() {} })
  vi.stubGlobal('fetch', vi.fn(servidor))
  const cartel = (nombre: string) => async () => {
    const { useAuth } = await import('./shared/hooks/useAuth')
    return { default: function Cartel() {
      const { user, profile, signOut } = useAuth()
      dibujos.push([nombre, user?.id, profile?.id, profile?.role].join('|'))
      return <div><p data-testid="pantalla">{nombre} de {profile?.role}</p><button onClick={() => void signOut()}>Salir</button></div>
    } }
  }
  vi.doMock('./pages/HomePage', cartel('inicio'))
  vi.doMock('./modules/cash/CashModule', cartel('caja'))
  vi.doMock('./modules/ventas/MiRendimientoWrap', cartel('rendimiento'))
})
afterEach(() => {
  cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks()
  Reflect.deleteProperty(navigator, 'locks'); Reflect.deleteProperty(navigator, 'onLine')
})
const guardar = (id: string, vence = 3600) => localStorage.setItem(CLAVE_SESION, JSON.stringify(abrir(id, vence)))

describe('abrir la app con la sesión guardada', () => {
  it.each([['vigente', 3600], ['vencida', -60]])('%s: cargando → su pantalla, en menos de 1 s y sin login', async (_n, vence) => {
    guardar('cajero', vence); await abrirApp('/caja'); await pasar(1000)
    expect(vistas).toEqual(['cargando', 'caja de cajero']); sinMezclas()
  })
  it('una ruta de otro rol: nunca se dibuja, va al inicio', async () => {
    guardar('salonero'); await abrirApp('/caja'); await pasar(1000)
    expect(vistas).toEqual(['cargando', 'inicio de salonero']); expect(dibujos.some(d => d.startsWith('caja'))).toBe(false)
  })
})

describe('ingreso por el formulario', () => {
  it('entra enseguida; mientras llega el perfil el botón sigue en «Ingresando…»', async () => {
    demoraPerfil = 600; await abrirApp('/login'); await pasar(200)
    entrar('cajero', 'clave-ficticia-1'); await pasar(300)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Ingresando…' }).disabled).toBe(true)
    await pasar(700)
    expect(vistas).toEqual(['cargando', 'login', 'inicio de cajero']); sinMezclas()
  })
  it('contraseña mala: lo dice y deja reintentar', async () => {
    await abrirApp('/login'); await pasar(200)
    entrar('cajero', 'otra'); await pasar(300)
    expect(screen.getByText('Email o contraseña incorrectos')).toBeTruthy()
    entrar('cajero', 'clave-ficticia-1'); await pasar(500)
    expect(vistas.at(-1)).toBe('inicio de cajero')
  })
})

describe('cerrar sesión y cambiar de usuario en el mismo aparato', () => {
  it('sale al login enseguida y el que entra después nunca ve la pantalla ni el rol del anterior', async () => {
    guardar('cajero'); await abrirApp('/caja'); await pasar(500)
    fireEvent.click(screen.getByText('Salir')); await pasar(500)
    expect(vistas).toEqual(['cargando', 'caja de cajero', 'login']); expect(localStorage.getItem(CLAVE_SESION)).toBeNull()
    demoraPerfil = 400; entrar('salonero', 'clave-ficticia-2'); await pasar(1500)
    expect(vistas).toEqual(['cargando', 'caja de cajero', 'login', 'inicio de salonero']); sinMezclas()
  })
  it('otro usuario encima, sin cerrar sesión (entró en otra pestaña): espera su perfil, no dibuja la caja del cajero', async () => {
    guardar('cajero'); const sb = await abrirApp('/caja'); await pasar(500)
    demoraPerfil = 400
    void sb.auth.signInWithPassword({ email: 'salonero@ejemplo.test', password: 'clave-ficticia-2' }); await pasar(1500)
    expect(vistas).toEqual(['cargando', 'caja de cajero', 'cargando', 'inicio de salonero']); sinMezclas()
  })
})

describe('cuenta inactiva', () => {
  it('al abrir: solo «Cuenta deshabilitada», sin dibujar ninguna pantalla', async () => {
    cuentas.cajero.is_active = false; guardar('cajero'); await abrirApp('/caja'); await pasar(1000)
    expect(vistas).toEqual(['cargando', 'cuenta deshabilitada']); expect(dibujos).toEqual([])
  })
  it('la deshabilitan con la app abierta: la siguiente renovación la saca', async () => {
    guardar('cajero'); const sb = await abrirApp('/caja'); await pasar(500)
    cuentas.cajero.is_active = false; void sb.auth.refreshSession(); await pasar(500)
    expect(vistas).toEqual(['cargando', 'caja de cajero', 'cuenta deshabilitada'])
  })
})

describe('cambio de clave obligatorio', () => {
  it('pedido por el dueño: va a /mi-cuenta sin mostrar la caja; la cambia sin esperar un tope y queda libre', async () => {
    cuentas.cajero.debe = true; guardar('cajero'); await abrirApp('/caja'); await pasar(1000)
    expect(vistas).toEqual(['cargando', 'cambiar contraseña']); expect(dibujos).toEqual([])
    escribir('#mc-actual', 'clave-ficticia-1'); escribir('#mc-nueva', 'Tortuga-verde7'); escribir('#mc-nueva2', 'Tortuga-verde7')
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar contraseña' })); await pasar(1500)
    expect(screen.getByRole('status').textContent).toContain('Listo: tu contraseña cambió.')
    fireEvent.click(screen.getByRole('button', { name: 'Volver al inicio' })); await pasar(500)
    expect(vistas.at(-1)).toBe('inicio de cajero'); expect(vistas).not.toContain('login')
  })
  it('primer ingreso con clave temporal: directo a elegir la contraseña', async () => {
    cuentas.cajero.meta = { cambiar_password: true }; guardar('cajero'); await abrirApp('/caja'); await pasar(1000)
    expect(vistas).toEqual(['cargando', 'primer ingreso']); expect(dibujos).toEqual([])
  })
})

describe('recuperar la clave (enlace del correo)', () => {
  const enlace = () => { const s = abrir('cajero'); return `/mi-cuenta#access_token=${s.access_token}&refresh_token=${s.refresh_token}&expires_in=3600&expires_at=${s.expires_at}&token_type=bearer&type=recovery` }
  it('abre en «Crear contraseña nueva» sin pedir la actual; la guarda sin esperar un tope y termina el modo', async () => {
    await abrirApp(enlace()); await pasar(1000)
    expect(vistas.at(-1)).toBe('crear contraseña'); expect(vistas).not.toContain('login'); expect(document.querySelector('#mc-actual')).toBeNull()
    escribir('#mc-nueva', 'Tortuga-verde7'); escribir('#mc-nueva2', 'Tortuga-verde7')
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar contraseña' })); await pasar(1500)
    expect(screen.getByRole('status').textContent).toContain('Listo: tu contraseña cambió.')
    expect(cuentas.cajero.clave).toBe('Tortuga-verde7'); expect(sessionStorage.getItem('satori-recuperacion')).toBeNull()
  })
  it('con la sesión de OTRO guardada en el aparato: manda el enlace y no se ve la pantalla del otro', async () => {
    guardar('salonero'); await abrirApp(enlace()); await pasar(1000)
    expect(vistas.at(-1)).toBe('crear contraseña'); expect(dibujos).toEqual([])
    expect(JSON.parse(localStorage.getItem(CLAVE_SESION)!).user.id).toBe('cajero')
  })
  it('enlace vencido: login con el aviso', async () => {
    await abrirApp('/mi-cuenta#error=access_denied&error_code=otp_expired&error_description=vencido'); await pasar(1000)
    expect(vistas.at(-1)).toBe('olvidé mi contraseña'); expect(screen.getByTestId('aviso-enlace-vencido')).toBeTruthy()
  })
})

describe('sin señal', () => {
  it('con la app abierta: falla la renovación y la pantalla no se mueve; al volver, renueva', async () => {
    guardar('cajero'); const sb = await abrirApp('/caja'); await pasar(500)
    red = false; window.dispatchEvent(new Event('offline')); void sb.auth.refreshSession(); await pasar(40_000)
    expect(vistas).toEqual(['cargando', 'caja de cajero'])
    red = true; window.dispatchEvent(new Event('online')); let ok = false
    void sb.auth.refreshSession().then(r => { ok = !r.error }); await pasar(1000)
    expect(ok).toBe(true); expect(vistas).toEqual(['cargando', 'caja de cajero'])
  })
  it.each([['vigente', 3600], ['vencida', -60]])('abrir con la sesión %s: termina en el login (como hoy) y la sesión guardada no se pierde', async (_n, vence) => {
    guardar('cajero', vence); red = false; await abrirApp('/caja'); await pasar(40_000)
    expect(vistas).toEqual(['cargando', 'login']); expect(localStorage.getItem(CLAVE_SESION)).not.toBeNull()
  })
})
