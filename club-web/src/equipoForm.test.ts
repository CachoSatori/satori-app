// @vitest-environment happy-dom
// Mig 279 (18-dic) · /e/{token}: inscripción del equipo de un negocio. Se monta la página real (main.ts) con Turnstile y
// la API simulados; se mira qué muestra arriba (el negocio) y qué manda a /api/equipo/{token}.
import { test, expect, vi, beforeAll, beforeEach } from 'vitest'
import { TEXTOS } from './i18n'
import { CLUB_BASE_URL } from './qrFormato'

const t = TEXTOS.es
const TOK = '0123456789abcdef0123456789abcdef'
const llamadas: Array<{ url: string; metodo: string; body: Record<string, unknown> | null }> = []
let respuestaAlta: { status: number; body: unknown } = { status: 200, body: { data: { ok: true, portal: `${CLUB_BASE_URL}/p/${'a'.repeat(64)}` } } }

async function montar(ruta: string) {
  document.body.innerHTML = '<main id="app"></main><p id="aviso"></p>'
  history.replaceState(null, '', ruta)
  vi.resetModules(); await import('./main')
}

beforeAll(async () => {
  localStorage.setItem('club.lang', 'es')
  ;(window as unknown as { turnstile: unknown }).turnstile = {
    render: (_el: HTMLElement, o: { callback: (v: string) => void }) => { o.callback('token-de-prueba'); return 'w1' },
    reset: () => {},
  }
  globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    llamadas.push({ url: String(url), metodo: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null })
    if (String(url).endsWith(`/api/equipo/${TOK}`) && (init?.method ?? 'GET') === 'GET') {
      return new Response(JSON.stringify({ data: { negocio: 'Hotel Ficticio', local: 'Local Ficticio' } }), { status: 200 })
    }
    if (String(url).endsWith(`/api/equipo/${TOK}`)) return new Response(JSON.stringify(respuestaAlta.body), { status: respuestaAlta.status })
    return new Response(JSON.stringify({ error: 'portal_invalido' }), { status: 404 })
  }) as unknown as typeof fetch
  await montar(`/e/${TOK}`)
  await vi.waitFor(() => expect(document.getElementById('e-nombre')).toBeTruthy())
  await new Promise(r => setTimeout(r, 0))   // Turnstile (simulado) entrega el token
})

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
function llenar({ correo = '', dia = '', mes = '', permiso = false, ok = true, mayor = true } = {}) {
  $<HTMLInputElement>('e-nombre').value = 'Empleada Prueba'
  $<HTMLInputElement>('e-wa').value = '80000020'
  $<HTMLInputElement>('e-correo').value = correo
  $<HTMLInputElement>('e-optwa').checked = true
  $<HTMLInputElement>('e-optcorreo').checked = true
  $<HTMLSelectElement>('e-cdia').value = dia
  $<HTMLSelectElement>('e-cmes').value = mes
  $<HTMLInputElement>('e-cpermiso').checked = permiso
  $<HTMLInputElement>('e-ok').checked = ok
  $<HTMLInputElement>('e-mayor').checked = mayor
}
const enviar = () => document.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }))
const altas = () => llamadas.filter(l => l.url.endsWith(`/api/equipo/${TOK}`) && l.metodo === 'POST')

beforeEach(() => { llamadas.length = 0; document.querySelectorAll('.aviso.err').forEach(e => e.remove()) })

test('arriba, el negocio del link; el formulario pide lo mismo que el alta de la app (con mayor de 18, cumpleaños y aviso)', () => {
  expect(document.body.textContent).toContain(t.e_negocio('Hotel Ficticio'))
  for (const id of ['e-nombre', 'e-wa', 'e-correo', 'e-optwa', 'e-optcorreo', 'e-mayor', 'e-cdia', 'e-cmes', 'e-cpermiso', 'e-ok']) expect($(id), id).toBeTruthy()
  expect(document.body.textContent).toContain(t.alta_mayor)
  expect(document.body.textContent).toContain(t.alta_aviso_titulo)
  // ronda 3: el portal de un referente no permite cargar el cumpleaños después: la página no lo promete
  expect(document.body.textContent).toContain(t.e_cumple_ayuda)
  expect(document.body.textContent).not.toContain(t.alta_cumple_ayuda)
  for (const l of ['es', 'en'] as const) expect(TEXTOS[l].e_cumple_ayuda, l).not.toMatch(/portal/i)
})

test('sin mayor de 18: no se envía y avisa', async () => {
  llenar({ mayor: false }); enviar(); await Promise.resolve()
  expect(altas()).toHaveLength(0)
  expect(document.body.textContent).toContain(t.e_mayor_falta)
})

test('sin aceptar el aviso, o con un correo que no es correo: no se envía', async () => {
  llenar({ ok: false }); enviar(); await Promise.resolve()
  expect(altas()).toHaveLength(0)
  expect(document.body.textContent).toContain(t.e_falta)
  llenar({ correo: 'no-es-correo' }); enviar(); await Promise.resolve()
  expect(altas()).toHaveLength(0)
  expect(document.body.textContent).toContain(t.e_correo_invalido)
})

test('sin correo: manda optin_email false aunque esté marcado; con cumpleaños, números y permiso', async () => {
  llenar({ dia: '29', mes: '2', permiso: true }); enviar()
  await vi.waitFor(() => expect(altas()).toHaveLength(1))
  expect(altas()[0].body).toMatchObject({ nombre: 'Empleada Prueba', whatsapp: '80000020', email: '', optin_whatsapp: true,
    optin_email: false, mayor_edad: true, cumple_dia: 29, cumple_mes: 2, cumple_permiso: true, turnstile: 'token-de-prueba' })
})

test('al terminar: «Ver mi QR y mi portal» lleva a /p/{token}', async () => {
  await vi.waitFor(() => expect(document.body.textContent).toContain(t.e_listo))
  const a = [...document.querySelectorAll('a.btn')].find(x => x.textContent === t.e_portal) as HTMLAnchorElement
  expect(a.getAttribute('href')).toBe(`/p/${'a'.repeat(64)}`)
})

test('WhatsApp que ya estaba (sin link): avisa sin botón al portal', async () => {
  respuestaAlta = { status: 200, body: { data: { ok: true } } }
  await montar(`/e/${TOK}`)
  await vi.waitFor(() => expect(document.getElementById('e-nombre')).toBeTruthy())
  await new Promise(r => setTimeout(r, 0))
  llenar({ correo: 'empleada@ejemplo.test' }); enviar()
  await vi.waitFor(() => expect(document.body.textContent).toContain(t.e_listo_sin_link))
  expect(altas()[0].body).toMatchObject({ email: 'empleada@ejemplo.test', optin_email: true })
  expect([...document.querySelectorAll('a.btn')].some(x => x.textContent === t.e_portal)).toBe(false)
})

test('link viejo o mal formado: «ya no es válido», sin formulario', async () => {
  await montar(`/e/${'f'.repeat(32)}`)
  await vi.waitFor(() => expect(document.body.textContent).toContain(t.e_invalido))
  expect(document.getElementById('e-nombre')).toBeNull()
  llamadas.length = 0
  await montar('/e/xyz')
  await vi.waitFor(() => expect(document.body.textContent).toContain(t.e_invalido))
  expect(llamadas.filter(l => l.url.includes('/api/equipo/'))).toHaveLength(0)
})
