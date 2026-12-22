// @vitest-environment happy-dom
// D6 A (14-nov, firmada) · /alta: «mayor de 18» obligatorio. E8 (22-dic): el alta no pide cumpleaños (se da en el portal),
// dice el beneficio y trae el aviso plegado con su casilla obligatoria.
// Se monta la página real (main.ts) con Turnstile y la API simulados; se mira qué manda a /api/alta.
import { test, expect, vi, beforeAll, beforeEach } from 'vitest'
import { validarCumple, diaMesValido } from './cumple'
import { TEXTOS } from './i18n'
import { BENEFICIO_ALTA } from './beneficio'

const t = TEXTOS.es
const llamadas: Array<{ url: string; body: Record<string, unknown> | null }> = []

beforeAll(async () => {
  localStorage.setItem('club.lang', 'es')
  document.body.innerHTML = '<main id="app"></main><p id="aviso"></p>'
  history.replaceState(null, '', '/alta')
  ;(window as unknown as { turnstile: unknown }).turnstile = {
    render: (_el: HTMLElement, o: { callback: (v: string) => void }) => { o.callback('token-de-prueba'); return 'w1' },
    reset: () => {},
  }
  globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    llamadas.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null })
    if (String(url).endsWith('/api/locales')) return new Response(JSON.stringify({ data: [] }), { status: 200 })
    return new Response(JSON.stringify({ data: { ok: true } }), { status: 200 })
  }) as unknown as typeof fetch
  await import('./main')
  await vi.waitFor(() => expect(document.getElementById('a-mayor')).toBeTruthy())
  await new Promise(r => setTimeout(r, 0))   // Turnstile (simulado) entrega el token
})

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
function llenar({ mayor = true, ok = true } = {}) {
  $<HTMLInputElement>('a-nombre').value = 'Ana Prueba'
  $<HTMLInputElement>('a-wa').value = '80000020'
  $<HTMLInputElement>('a-ok').checked = ok
  $<HTMLInputElement>('a-mayor').checked = mayor
}
const enviar = () => document.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }))
const altas = () => llamadas.filter(l => l.url.endsWith('/api/alta'))

beforeEach(() => { llamadas.length = 0; document.querySelectorAll('.aviso.err').forEach(e => e.remove()) })

test('el alta pide lo mínimo: nombre, WhatsApp, edad y aviso; no pide cumpleaños', () => {
  expect(document.body.textContent).toContain(t.alta_mayor)
  expect(document.body.textContent).not.toMatch(/cumpleaños \(opcional\)/i)
  expect([...document.querySelectorAll('form input, form select')].map(e => e.id)).toEqual(['a-nombre', 'a-wa', 'a-mayor', 'a-ok'])
  // el consentimiento y la edad los marca la persona: ninguna casilla viene marcada
  expect([...document.querySelectorAll<HTMLInputElement>('form input[type=checkbox]')].map(e => e.checked)).toEqual([false, false])
})

test('el alta dice el beneficio antes del formulario, en ES y EN', () => {
  const b = document.querySelector('.beneficio')!
  expect(b.textContent).toBe(t.alta_beneficio(BENEFICIO_ALTA))
  expect(b.compareDocumentPosition(document.querySelector('form')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  const n = BENEFICIO_ALTA.match(/\d+/)![0]
  for (const l of ['es', 'en'] as const) expect(TEXTOS[l].alta_beneficio(BENEFICIO_ALTA)).toContain(n)
})

test('el aviso de privacidad está plegado, completo, y sin aceptarlo no se envía', async () => {
  const d = document.querySelector<HTMLDetailsElement>('details.aviso-priv')!
  expect(d.hasAttribute('open')).toBe(false)
  for (const p of t.alta_aviso.split('\n')) expect(d.textContent).toContain(p)
  llenar({ ok: false }); enviar(); await Promise.resolve()
  expect(altas()).toHaveLength(0)
  expect(document.body.textContent).toContain(t.alta_falta)
})

test('sin «mayor de 18» no se envía y avisa', async () => {
  llenar({ mayor: false })
  enviar()
  await Promise.resolve()
  expect(altas()).toHaveLength(0)
  expect(document.body.textContent).toContain(t.alta_mayor_falta)
})

test('con edad: manda mayor_edad true y ninguna clave de cumpleaños', async () => {
  llenar()
  enviar()
  await vi.waitFor(() => expect(altas()).toHaveLength(1))
  const b = altas()[0].body!
  expect(b.mayor_edad).toBe(true)
  expect(b.acepto).toBe('v1.4')
  expect(Object.keys(b).filter(k => k.startsWith('cumple'))).toEqual([])
})

test('validarCumple / diaMesValido: vacío = sin cumpleaños; 29-feb sí; 30-feb, 31-abr y mes 13 no', () => {
  expect(validarCumple('', '', false)).toEqual({ ok: true, cumple: null })
  expect(validarCumple('29', '2', true)).toEqual({ ok: true, cumple: { dia: 29, mes: 2 } })
  expect(validarCumple('3', '', true)).toEqual({ ok: false, error: 'falta' })
  expect(validarCumple('', '', true)).toEqual({ ok: false, error: 'falta' })
  expect(validarCumple('3', '4', false)).toEqual({ ok: false, error: 'falta' })
  expect(validarCumple('30', '2', true)).toEqual({ ok: false, error: 'invalido' })
  expect(validarCumple('31', '4', true)).toEqual({ ok: false, error: 'invalido' })
  expect(validarCumple('1', '13', true)).toEqual({ ok: false, error: 'invalido' })
  expect([diaMesValido(31, 12), diaMesValido(31, 11), diaMesValido(0, 1), diaMesValido(1.5, 1)]).toEqual([true, false, false, false])
})
