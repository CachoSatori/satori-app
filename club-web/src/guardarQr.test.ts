// @vitest-environment happy-dom
// E8 (22-dic) · «Guardar mi QR»: el socio se lleva su QR aunque cierre la página. Se monta la página real (main.ts) con la
// API y el canvas simulados (happy-dom no dibuja): el QR lo arma la librería real y acá se LEE con jsQR.
import { test, expect, vi, beforeEach, afterEach } from 'vitest'
import jsQR from 'jsqr'
import { TEXTOS } from './i18n'
import { CLUB_BASE_URL } from './qrFormato'
import { accionGuardar, archivoQrSocio, esIOS, renglones } from './guardarQr'

const t = TEXTOS.es
const TOK = 'a'.repeat(64)
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'
const ANDROID = 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36'
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15'

const qrs: string[] = []
const letras: string[] = []
const bajados: string[] = []
let extra = ''   // botones del encabezado
let portal: Record<string, unknown> | null
vi.mock('./tarjetaReferente', () => ({ bajarArchivo: (_b: Blob, n: string) => { bajados.push(n) } }))

// un contexto por canvas: guarda los píxeles del QR y, al dibujarlo en la imagen, lo lee
type Pixeles = { data: Uint8ClampedArray; width: number; height: number }
const pixeles = new WeakMap<object, Pixeles>()
const fondos: unknown[] = []   // [color, x, y, ancho, alto] de cada fillRect
const margenes: number[] = []  // módulos blancos: arriba, abajo, izquierda, derecha
function medirMargen({ data, width: n }: Pixeles, version: number) {
  let x0 = n, y0 = n, x1 = -1, y1 = -1
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (data[(y * n + x) * 4] < 128) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
  const modulo = (x1 - x0 + 1) / (17 + 4 * version)
  margenes.push(...[y0, n - 1 - y1, x0, n - 1 - x1].map(p => p / modulo))
}
let sinDibujo = false          // la imagen no se puede armar; el QR solo, sí
const contexto = (lienzo: object) => new Proxy({} as Record<string | symbol, unknown>, { get: (o, k) => ({
  fillRect: (...r: number[]) => { if (sinDibujo) throw new Error('sin memoria'); fondos.push([o.fillStyle, ...r]) },
  measureText: (x: string) => ({ width: x.length * 20 }),
  fillText: (x: string) => { letras.push(x) },
  createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4), width, height }),
  putImageData: (d: Pixeles) => { pixeles.set(lienzo, d) },
  drawImage: (c: object) => { const d = pixeles.get(c)!; const q = jsQR(d.data, d.width, d.height); qrs.push(q?.data ?? 'ilegible'); if (q) medirMargen(d, q.version) },
} as Record<string | symbol, unknown>)[k] ?? (() => {}) })

function navegador(ua: string, share?: (d: ShareData) => Promise<void>, canShare = true) {
  Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true })
  Object.defineProperty(navigator, 'share', { value: share, configurable: true })
  Object.defineProperty(navigator, 'canShare', { value: share ? () => canShare : undefined, configurable: true })
}
const socio = (extra = {}) => ({ nombre: 'Ana Prueba', codigo: 'ABCD2345', personas: 0, creditos: 0, personas_proximo_credito: 3, anfitrion: false, movimientos: [],
  socio: { estado: 'activo', desde: '2026-12-01', codigo_socio: 'ABCD2345K', beneficio: 'Vale en todos los Satori', visitas_mes: 0, cortesias: [],
    promociones: [{ para: ['socio'], beneficio: '10 % + 1 cortesía' }], ...extra } })

const oyentes: Array<[string, EventListener]> = []
const oir = window.addEventListener.bind(window)
window.addEventListener = ((k: string, f: EventListener) => { if (k.startsWith('page')) oyentes.push([k, f]); oir(k, f) }) as never
async function montar(ruta: string, wallet = false, tipo = 'navigate') {
  for (const [k, f] of oyentes.splice(0)) window.removeEventListener(k, f)   // una página por vez
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type: tipo }] as unknown as PerformanceEntryList)
  document.body.innerHTML = '<main id="app"></main><p id="aviso"></p>' + extra
  history.replaceState(null, '', ruta)
  vi.resetModules()
  vi.doMock('./config', async orig => ({ ...(await orig<object>()), WALLET_GOOGLE_ACTIVO: wallet }))
  await import('./main')
}
const boton = () => document.querySelector<HTMLButtonElement>('.guardar-qr button')
async function tocar() {
  await vi.waitFor(() => expect(boton()).toBeTruthy())
  boton()!.click()
  await vi.waitFor(() => expect(boton()!.disabled).toBe(false))
}

beforeEach(() => {
  // el iframe de OpenTable del portal no sale a la red en la prueba
  Object.assign((window as unknown as { happyDOM: { settings: object } }).happyDOM.settings, { disableIframePageLoading: true, handleDisabledFileLoadingAsSuccess: true })
  qrs.length = letras.length = bajados.length = fondos.length = margenes.length = 0
  sinDibujo = false; extra = ''
  portal = socio()
  localStorage.setItem('club.lang', 'es')
  sessionStorage.clear()
  navegador(ANDROID)
  HTMLCanvasElement.prototype.getContext = function (this: object) { return contexto(this) } as never
  HTMLCanvasElement.prototype.toBlob = (cb: BlobCallback) => cb(new Blob(['x'], { type: 'image/png' }))
  HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,AA=='
  ;(window as unknown as { turnstile: unknown }).turnstile = {
    render: (_e: HTMLElement, o: { callback: (v: string) => void }) => { o.callback('token-de-prueba'); return 'w' }, reset: () => {} }
  globalThis.fetch = vi.fn(async (u: string | URL | Request) => {
    const url = String(u), si = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 })
    if (url.endsWith('/api/locales')) return si([])
    if (url.endsWith('/api/alta')) return si({ ok: true, portal: `${CLUB_BASE_URL}/p/${TOK}` })
    if (url.endsWith(`/api/portal/${TOK}`) && portal) return si(portal)
    if (url.endsWith(`/api/portal/${TOK}/baja`)) return si(true)
    return new Response(JSON.stringify({ error: 'servicio' }), { status: 502 })
  }) as unknown as typeof fetch
})
afterEach(() => { vi.doUnmock('./config') })

test('portal del socio: primero el pase con su QR y, pegado, «Guardar mi QR»; en Android descarga la imagen y la deja a la vista', async () => {
  await montar(`/p/${TOK}`)
  await tocar()
  expect(document.querySelector('#panel-socio .pase')!.nextElementSibling!.className).toBe('guardar-qr')
  expect(boton()!.className).toBe('btn')
  expect(document.body.textContent).toContain(t.qr_guardar_txt)
  expect(bajados).toEqual([archivoQrSocio('ABCD2345K')])
  expect(document.querySelector('.qr-imagen img')).toBeTruthy()
})

test('la imagen lleva el QR de caja, el código y para qué sirve; ni el nombre ni el link privado del portal', async () => {
  await montar(`/p/${TOK}`)
  await tocar()
  expect(qrs).toEqual([`${CLUB_BASE_URL}/s/ABCD2345K`])
  const texto = letras.join(' ').replace(/\u2009/g, '')
  expect(texto).toContain('ABCD2345K')
  expect(texto).toContain(t.qr_img_uso)
  expect([...qrs, texto].join(' ')).not.toMatch(/Ana|\/p\/|a{64}/)
})

test('iPhone: comparte SOLO el archivo; si cancela, nada; si falla, la imagen a la vista', async () => {
  const share = vi.fn<(d: ShareData) => Promise<void>>(async () => {})
  navegador(IPHONE, share)
  await montar(`/p/${TOK}`)
  await tocar()
  expect(Object.keys(share.mock.calls[0][0])).toEqual(['files'])
  expect(share.mock.calls[0][0].files![0].name).toBe(archivoQrSocio('ABCD2345K'))
  expect(bajados).toEqual([])
  share.mockRejectedValueOnce(Object.assign(new Error(), { name: 'AbortError' }))
  await tocar()
  expect(document.querySelector('.qr-imagen img')).toBeNull()
  share.mockRejectedValueOnce(Object.assign(new Error(), { name: 'NotAllowedError' }))
  await tocar()
  expect(document.querySelector('.qr-imagen img')).toBeTruthy()
  expect(document.querySelector('.guardar-qr')!.textContent).toContain(t.qr_guardar_presione)
})

test('iPhone sin compartir archivos: la imagen a la vista con «Manténgala presionada»', async () => {
  navegador(IPHONE)
  await montar(`/p/${TOK}`)
  await tocar()
  expect(document.querySelector('.qr-imagen img')).toBeTruthy()
  expect(document.querySelector('.guardar-qr')!.textContent).toContain('Manténgala presionada para guardarla')
})

test('con Google Wallet prendida: primero Wallet, segundo «Guardar mi QR», y «Actualizar mi pase» al final', async () => {
  await montar(`/p/${TOK}`, true)
  await vi.waitFor(() => expect(boton()).toBeTruthy())
  const nombres = [...document.querySelectorAll('#app button')].map(b => b.textContent)
  expect(nombres.slice(0, 2)).toEqual([t.wallet_boton, t.qr_guardar])
  expect(nombres.at(-1)).toBe(t.wallet_actualizar)
  expect([...document.querySelectorAll('#app .btn:not(.sec)')][0].textContent).toBe(t.wallet_boton)
  expect(boton()!.className).toBe('btn sec')
})

async function alta(ruta = '/alta') {
  await montar(ruta)
  await vi.waitFor(() => expect(document.getElementById('a-ok')).toBeTruthy())
  await new Promise(r => setTimeout(r, 0))
  ;(document.getElementById('a-nombre') as HTMLInputElement).value = 'Ana Prueba'
  ;(document.getElementById('a-wa') as HTMLInputElement).value = '80000020'
  for (const i of ['a-ok', 'a-mayor']) (document.getElementById(i) as HTMLInputElement).checked = true
  document.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }))
  await vi.waitFor(() => expect(document.querySelector(ruta.includes('tablet') ? '.otra' : '.pase, .aviso.err')).toBeTruthy())
}

test('apenas termina el alta: guarda la imagen con el código de socio; ningún link a su portal', async () => {
  portal = socio({ estado: 'pendiente' })
  await alta()
  expect(document.body.textContent).toContain(t.alta_guarde)
  await tocar()
  expect(bajados).toEqual([archivoQrSocio('ABCD2345K')])
  expect(document.body.innerHTML).not.toMatch(/\/p\/|a{64}/)
})

test('si el pase no carga al terminar el alta: dice que el alta quedó hecha, y «Probar de nuevo» lo trae', async () => {
  portal = null
  await alta()
  expect(document.querySelector('.aviso.err')!.textContent).toBe(t.pase_error)
  portal = socio({ estado: 'pendiente' })
  document.querySelector<HTMLButtonElement>('#app button')!.click()
  await vi.waitFor(() => expect(document.querySelector('.pase canvas')).toBeTruthy())
})

test('portal: el activo ve la promo vigente de la base; el pendiente, lo del alta; sin promo, lo dice', async () => {
  const beneficio = async () => { await montar(`/p/${TOK}`); await vi.waitFor(() => expect(document.querySelector('.beneficio')).toBeTruthy()); return document.querySelector('.beneficio')!.textContent }
  expect(await beneficio()).toBe('Su beneficio hoy: 10\u00a0% de descuento + 1 cortesía.')
  portal = socio({ promociones: [] })
  expect(await beneficio()).toBe(t.socio_sin_beneficio)
  portal = socio({ estado: 'pendiente', promociones: [] })
  expect(await beneficio()).toBe('Su beneficio de socio: 15\u00a0% de descuento.')
  expect(document.body.textContent).toContain(t.socio_pendiente)
})

test('anfitrión que no es socio: no aparece «Guardar mi QR»', async () => {
  portal = { ...socio(), anfitrion: true, socio: null }
  await montar(`/p/${TOK}`)
  await vi.waitFor(() => expect(document.querySelector('#app h1')).toBeTruthy())
  expect(boton()).toBeNull()
})

test('iOS (también el iPad que se presenta como Mac), acción y renglones', () => {
  expect(esIOS({ userAgent: IPHONE })).toBe(true)
  expect(esIOS({ userAgent: MAC, maxTouchPoints: 5 })).toBe(true)
  expect(esIOS({ userAgent: MAC, maxTouchPoints: 0 })).toBe(false)
  expect(accionGuardar({ userAgent: ANDROID, share: async () => {}, canShare: () => true })).toBe('descargar')
  expect(renglones('uno dos tres', 7, s => s.length)).toEqual(['uno dos', 'tres'])
})

test('la imagen: fondo blanco entero (lo primero que se pinta) y 4 módulos blancos en los cuatro lados del QR', async () => {
  await montar(`/p/${TOK}`)
  await tocar()
  expect(fondos[0]).toEqual(['#ffffff', 0, 0, 1080, 1440])
  expect(margenes).toHaveLength(4)
  for (const m of margenes) expect(m).toBeGreaterThanOrEqual(3.9)   // redondeo de píxeles
})

test('tras darse de baja, «Guardar mi QR» desaparece', async () => {
  window.confirm = () => true
  await montar(`/p/${TOK}`)
  await vi.waitFor(() => expect(boton()).toBeTruthy())
  ;[...document.querySelectorAll('button')].find(b => b.textContent === t.socio_baja_boton)!.click()
  await vi.waitFor(() => expect(document.body.textContent).toContain(t.socio_baja_listo))
  expect(boton()).toBeNull()
})

test('si la imagen no se arma: en el pase, captura de lo que ya se ve; en el portal, el QR; si tampoco, el código y reintentar', async () => {
  await alta()
  await vi.waitFor(() => expect(boton()).toBeTruthy())
  sinDibujo = true
  await montar('/alta', false, 'reload')
  await tocar()
  expect(document.querySelector('.guardar-qr')!.textContent).toContain(t.guardar_captura)
  await montar(`/p/${TOK}`)
  await tocar()
  expect(document.querySelector('.qr-imagen canvas')).toBeTruthy()
  expect(document.querySelector('.guardar-qr')!.textContent).toContain(t.qr_guardar_captura)
  HTMLCanvasElement.prototype.getContext = () => { throw new Error('sin canvas') }
  await tocar()
  expect(document.querySelector('.qr-imagen')!.textContent).toBe('ABCD2345K')
  expect(document.querySelector('.guardar-qr')!.textContent).toContain(t.qr_guardar_error)
})

const guardado = () => sessionStorage.getItem('club.alta')
test('el pase sobrevive a la recarga; el token no va a la barra', async () => {
  await alta()
  await montar('/alta', false, 'reload')
  await vi.waitFor(() => expect(boton()).toBeTruthy())
  expect(location.pathname).toBe('/alta')
  expect(guardado()).not.toMatch(/Ana|80000020|ABCD2345K/)
})
test('cambiar de idioma en el pase: el mismo, en inglés, aunque ya no haya señal', async () => {
  extra = '<button data-lang="en"></button>'
  await alta()
  portal = null
  document.querySelector<HTMLButtonElement>('[data-lang=en]')!.click()
  await vi.waitFor(() => expect(boton()?.textContent).toBe(TEXTOS.en.guardar_telefono))
  expect(document.querySelector('h1')!.textContent).toBe(TEXTOS.en.pase_listo('Ana'))
  expect(document.querySelector('form')).toBeNull()
})
test.each(['navigate', 'back_forward'])('abrir /alta de nuevo (%s): formulario y nada guardado', async tipo => {
  await alta()
  expect(guardado()).toBeTruthy()
  await montar('/alta', false, tipo)
  await vi.waitFor(() => expect(document.querySelector('form')).toBeTruthy())
  expect(guardado()).toBeNull()
})
test('«Anotar a otra persona» y salir a otra página del Club borran lo guardado', async () => {
  await alta('/alta?tablet=1')
  document.querySelector<HTMLButtonElement>('.otra')!.click()
  expect(document.querySelector('form')).toBeTruthy()
  expect(boton()).toBeNull()
  expect(guardado()).toBeNull()
  await alta()
  await montar('/privacidad')
  expect(guardado()).toBeNull()
})

const portalGuardado = () => sessionStorage.getItem('club.portal')
const volver = () => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
test('«Anotar a otra persona» y cualquier formulario de alta olvidan el portal que se abrió antes en la pestaña', async () => {
  await alta('/alta?tablet=1')
  sessionStorage.setItem('club.portal', TOK)
  document.querySelector<HTMLButtonElement>('.otra')!.click()
  expect(portalGuardado()).toBeNull()
  sessionStorage.setItem('club.portal', TOK)
  await montar('/alta')
  expect(portalGuardado()).toBeNull()
  await montar('/p/')   // entrar a /p/: el inicio, no el portal de la persona anterior
  expect(document.querySelector('h1')!.textContent).toBe(t.inicio)
})
test('volver a una página congelada: el pase pasa al formulario; el formulario a medio llenar queda, sin portal guardado', async () => {
  await alta()
  sessionStorage.setItem('club.portal', TOK)
  volver()
  expect(document.querySelector('form')).toBeTruthy()
  expect(boton()).toBeNull()
  expect([guardado(), portalGuardado()]).toEqual([null, null])
  const nombre = document.getElementById('a-nombre') as HTMLInputElement
  nombre.value = 'Luis Prueba'
  sessionStorage.setItem('club.portal', TOK)
  volver()
  expect(document.getElementById('a-nombre')).toBe(nombre)
  expect(portalGuardado()).toBeNull()
})
// happy-dom no congela de verdad: el recorrido (portal → otro sitio → /alta → atrás ×2) está hecho en Chrome; la copia vieja del
// almacén se imita en portalToken.test.ts
const congelar = (persisted = true) => window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted }))
const vacia = () => document.getElementById('app')!.childNodes.length === 0 && document.getElementById('aviso')!.textContent === ''
test('el portal se saca de la pantalla al congelarse; al volver, su dueño lo encuentra igual y sin pedir nada', async () => {
  await montar(`/p/${TOK}`)
  await vi.waitFor(() => expect(boton()).toBeTruthy())
  congelar(false); expect(vacia()).toBe(false)   // recargar o cerrar: nada
  const antes = boton(), pedidos = vi.mocked(fetch).mock.calls.length
  congelar(); expect(vacia()).toBe(true)
  volver(); expect(boton()).toBe(antes); expect(vi.mocked(fetch).mock.calls.length).toBe(pedidos)
})
test.each(['p', 'w'])('/%s/ congelada y olvidada en el medio: al volver sale el inicio', async r => {
  await montar(`/${r}/${TOK}`)
  await vi.waitFor(() => expect(document.querySelector('#app button')).toBeTruthy())
  congelar(); expect(vacia()).toBe(true)
  sessionStorage.removeItem(r === 'p' ? 'club.portal' : 'club.pase')
  volver()
  expect(document.querySelector('h1')!.textContent).toBe(t.inicio); expect(document.querySelector('#app button')).toBeNull()
})
test('abrir /alta olvida también la llave del pase de Wallet', async () => {
  sessionStorage.setItem('club.pase', TOK)
  await montar('/alta')
  expect(sessionStorage.getItem('club.pase')).toBeNull()
})
test('tablet marcada con `/alta?tablet=1`: el portal no queda guardado y al volver con «atrás» sale el inicio; un `/alta` común la desmarca', async () => {
  localStorage.removeItem('club.tablet')
  await montar('/alta?tablet=1'); await montar(`/p/${TOK}`)
  await vi.waitFor(() => expect(boton()).toBeTruthy())
  expect(portalGuardado()).toBeNull()
  congelar(); volver()
  expect(boton()).toBeNull(); expect(document.querySelector('h1')!.textContent).toBe(t.inicio)
  await montar('/alta'); await montar(`/p/${TOK}`)
  await vi.waitFor(() => expect(boton()).toBeTruthy())
  expect(portalGuardado()).toBe(TOK)
  congelar(); volver(); expect(boton()).toBeTruthy()
})
test('en la página real el olvido se anota en localStorage, no en una cookie: nada viaja al servidor', async () => {
  localStorage.removeItem('club.olvido.p'); const antes = document.cookie
  await montar(`/p/${TOK}`)
  await vi.waitFor(() => expect(boton()).toBeTruthy())
  expect(JSON.parse(localStorage.getItem('club.olvido.p')!)).toEqual([[sessionStorage.getItem('club.pestana'), Number(sessionStorage.getItem('club.portal.h'))]])
  expect(document.cookie).toBe(antes); expect(JSON.stringify({ ...localStorage })).not.toContain(TOK)
  const copiaVieja = { ...sessionStorage } as Record<string, string>
  await montar('/alta')
  for (const [k, v] of Object.entries(copiaVieja)) sessionStorage.setItem(k, v)   // Chrome vuelve con la copia vieja
  await montar('/p/')
  expect(document.querySelector('h1')!.textContent).toBe(t.inicio)
})
