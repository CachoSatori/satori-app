// @vitest-environment happy-dom
// (28-dic) «Agregar a Apple Wallet» en el portal: apagado no lo ve NADIE; encendido, solo en iPhone. Se monta la página real.
import { test, expect, vi, beforeEach } from 'vitest'
import { TEXTOS } from './i18n'

const TOK = 'a'.repeat(64)
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'
const OTROS = ['Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15', 'Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X) AppleWebKit/605.1.15']
const portal = { nombre: 'Ana Prueba', codigo: 'ABCD2345', personas: 0, creditos: 0, personas_proximo_credito: 3, anfitrion: true, movimientos: [], socio: null }
let pedidas: string[] = []
let estado: () => Response

async function montar(ua: string) {
  Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true })
  document.body.innerHTML = '<main id="app"></main><p id="aviso"></p>'
  history.replaceState(null, '', `/p/${TOK}`)
  vi.resetModules()
  await import('./main')
  await vi.waitFor(() => expect(document.querySelector('#app h1')).toBeTruthy())
  await new Promise(r => setTimeout(r, 20))
}
const boton = () => [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => /Apple/.test(b.textContent ?? ''))

beforeEach(() => {
  Object.assign((window as unknown as { happyDOM: { settings: object } }).happyDOM.settings, { disableIframePageLoading: true, handleDisabledFileLoadingAsSuccess: true })
  pedidas = []
  localStorage.setItem('club.lang', 'es'); sessionStorage.clear()
  HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_o, k) => k === 'createImageData' ? (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }) : () => {} })) as never
  HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,AA=='
  estado = () => new Response(JSON.stringify({ data: { activo: true } }), { status: 200 })
  globalThis.fetch = vi.fn(async (u: string | URL | Request) => {
    const url = String(u); pedidas.push(url)
    if (url.endsWith('/wallet/apple/estado')) return estado()
    if (url.endsWith('/api/locales')) return new Response('{"data":[]}')
    if (url.endsWith(`/api/portal/${TOK}`)) return new Response(JSON.stringify({ data: portal }))
    return new Response('{"error":"servicio"}', { status: 502 })
  }) as unknown as typeof fetch
})

test('apagado, con error o con una respuesta rara: en iPhone no aparece nada', async () => {
  for (const e of [() => new Response('{"data":{"activo":false}}'), () => new Response('{"data":{}}'), () => new Response('{"data":{"activo":"true"}}'),
    () => new Response('{"error":"servicio"}', { status: 502 }), () => { throw new TypeError('red') }]) {
    estado = e
    await montar(IPHONE)
    expect(pedidas.some(u => u.endsWith('/wallet/apple/estado'))).toBe(true)
    expect(boton()).toBeUndefined()
  }
})

test('encendido: fuera del iPhone (Android, computadora, iPad) ni aparece ni se pregunta', async () => {
  for (const ua of OTROS) {
    await montar(ua)
    expect(boton()).toBeUndefined()
  }
  expect(pedidas.some(u => u.includes('apple'))).toBe(false)
})

test('encendido y en iPhone: el botón abre la dirección de la tarjeta', async () => {
  await montar(IPHONE)
  expect(boton()!.textContent).toBe(TEXTOS.es.wallet_apple_boton)
  expect(document.querySelector('.wallet')!.textContent).toContain('agréguela de nuevo')   // qué hacer con una reemplazada
  const ir = vi.spyOn(window.location, 'href', 'set').mockImplementation(() => {})
  boton()!.click()
  expect(ir).toHaveBeenCalledWith(`/api/portal/${TOK}/wallet/apple`)
})
