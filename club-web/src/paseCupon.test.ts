// @vitest-environment happy-dom
// (24-dic) Mejora 1 del Club: el alta termina en el pase, la tablet del local no deja el QR de nadie y el cupón dice «antes de
// pedir la cuenta». Se monta la página real (main.ts) con la API simulada; el QR lo arma la librería real y se LEE con jsQR.
import { test, expect, vi, beforeEach, afterEach } from 'vitest'
import jsQR from 'jsqr'
import { TEXTOS } from './i18n'
import { CLUB_BASE_URL } from './qrFormato'
import { diasParaVencer } from './cuponVence'
import { TABLET_BORRAR_MS } from './tabletLocal'

const TOK = 'a'.repeat(64), REF = 'HJ7K2MPQ', CUPON = 'ABCDE23456'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'
const ANDROID = 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36'
const t = TEXTOS.es
const bajados: string[] = []
vi.mock('./tarjetaReferente', () => ({ bajarArchivo: (_b: Blob, n: string) => { bajados.push(n) } }))
type Pixeles = { data: Uint8ClampedArray; width: number; height: number }
const pixeles = new WeakMap<object, Pixeles>()
const leer = (c: Element | null) => { const d = c && pixeles.get(c); return d ? jsQR(d.data, d.width, d.height)?.data : null }

const en = (dias: number) => new Date(Date.now() + dias * 864e5).toISOString()
const portal = (socio = {}) => ({ nombre: 'Ana Prueba', codigo: 'ABCD2345', personas: 0, creditos: 0, personas_proximo_credito: 3, anfitrion: false, movimientos: [],
  socio: { estado: 'pendiente', desde: '2026-12-01', codigo_socio: 'SQCK27MA4', beneficio: null, visitas_mes: 0, cortesias: [], promociones: [], ...socio } })
const LOCAL = { id: 'playa', nombre: 'Playa Ejemplo', direccion: 'Calle 1', mapa: 'https://mapa.ejemplo.test/x', reserva: 'https://www.opentable.com/r/ejemplo' }
let api: Record<string, unknown>   // «MÉTODO ruta» → dato, o [estado, error], o 'red'
const pedidos: string[] = []

const oyentes: EventListener[] = []
const oir = window.addEventListener.bind(window)
window.addEventListener = ((k: string, f: EventListener) => { if (k === 'pageshow') oyentes.push(f); oir(k, f) }) as never
async function montar(ruta: string, { wallet = false, tipo = 'navigate' } = {}) {
  for (const f of oyentes.splice(0)) window.removeEventListener('pageshow', f)
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type: tipo }] as unknown as PerformanceEntryList)
  document.body.innerHTML = '<main id="app"></main><p id="aviso"></p>'
  history.replaceState(null, '', ruta)
  vi.resetModules()
  vi.doMock('./config', async orig => ({ ...(await orig<object>()), WALLET_GOOGLE_ACTIVO: wallet }))
  await import('./main')
}
const botones = () => [...document.querySelectorAll<HTMLElement>('#app button, #app a.btn')].map(b => b.textContent)
const boton = (txt: string) => [...document.querySelectorAll<HTMLElement>('#app button, #app a')].find(b => b.textContent === txt)!
const hay = (sel: string) => vi.waitFor(() => { const e = document.querySelector<HTMLElement>(sel); expect(e, sel).toBeTruthy(); return e! })
async function alta(ruta = '/alta', o = {}) {
  await montar(ruta, o); await hay('#a-ok'); await new Promise(r => setTimeout(r, 0))
  ;(document.getElementById('a-nombre') as HTMLInputElement).value = 'Ana Prueba'
  ;(document.getElementById('a-wa') as HTMLInputElement).value = '80000020'
  for (const i of ['a-ok', 'a-mayor']) (document.getElementById(i) as HTMLInputElement).checked = true
  document.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }))
}

beforeEach(() => {
  // el iframe de OpenTable del portal no sale a la red en la prueba
  Object.assign((window as unknown as { happyDOM: { settings: object } }).happyDOM.settings, { disableIframePageLoading: true, handleDisabledFileLoadingAsSuccess: true,
    navigation: { disableMainFrameNavigation: true, disableChildFrameNavigation: true, disableChildPageNavigation: true, disableFallbackToSetURL: true, crossOriginPolicy: 'anyOrigin' } })
  bajados.length = pedidos.length = 0
  localStorage.clear(); sessionStorage.clear(); localStorage.setItem('club.lang', 'es')
  Object.defineProperty(navigator, 'userAgent', { value: ANDROID, configurable: true })
  HTMLCanvasElement.prototype.getContext = function (this: object) {
    return new Proxy({}, { get: (_o, k) => ({ measureText: (x: string) => ({ width: x.length * 20 }), putImageData: (d: Pixeles) => { pixeles.set(this, d) },
      createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4), width, height }) } as Record<string | symbol, unknown>)[k] ?? (() => {}) })
  } as never
  HTMLCanvasElement.prototype.toBlob = (cb: BlobCallback) => cb(new Blob(['x'], { type: 'image/png' }))
  HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,AA=='
  ;(window as unknown as { turnstile: unknown }).turnstile = { render: (_e: HTMLElement, o: { callback: (v: string) => void }) => { o.callback('token-de-prueba'); return 'w' }, reset: () => {} }
  api = { 'GET locales': [LOCAL], 'POST alta': { ok: true, portal: `${CLUB_BASE_URL}/p/${TOK}` }, [`GET portal/${TOK}`]: portal(),
    'POST cupon': [{ codigo: CUPON, vence_en: en(5) }], [`GET cupon/${CUPON}`]: { estado: 'vigente', vence_en: en(5), referente: 'Lucía', local: LOCAL } }
  globalThis.fetch = vi.fn(async (u: string | URL | Request, i?: RequestInit) => {
    const k = `${i?.method ?? 'GET'} ${String(u).split('/api/')[1]}`, v = api[k]
    pedidos.push(k)
    if (v === 'red') throw new TypeError('red')
    if (Array.isArray(v) && typeof v[0] === 'number') return new Response(JSON.stringify({ error: v[1] }), { status: v[0] })
    return v === undefined ? new Response('{"error":"servicio"}', { status: 502 }) : new Response(JSON.stringify({ data: v }), { status: 200 })
  }) as unknown as typeof fetch
})
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); vi.doUnmock('./config') })

// ── El alta termina en el pase ──
test('tras el alta, sin tocar nada: el QR de socio (el que lee la caja), su nombre, el beneficio y «Cómo se usa»', async () => {
  await alta()
  const c = await hay('.pase canvas')
  expect(leer(c)).toBe(`${CLUB_BASE_URL}/s/SQCK27MA4`)
  expect(document.querySelector('h1')!.textContent).toBe('Listo, Ana. Este es su pase.')
  const pase = document.querySelector('.pase')!.textContent!
  for (const x of ['Ana Prueba', '15\u00a0% de descuento para su mesa', 'SQC K27 MA4', t.pase_activa]) expect(pase).toContain(x)
  expect([...document.querySelectorAll('.pasos li')].map(e => e.textContent)).toEqual(t.pase_pasos)
  expect(botones()).toEqual([t.guardar_telefono, t.reservar_titulo, t.pase_datos])   // ni «Anotar a otra persona» ni «Abrir mi portal»
})
test('el link privado no está en la pantalla, ni en la barra, ni en el historial', async () => {
  const push = vi.spyOn(history, 'pushState'), rep = vi.spyOn(history, 'replaceState')
  await alta(); await hay('.pase canvas')
  expect(document.documentElement.outerHTML).not.toContain(TOK)
  expect(JSON.stringify([...push.mock.calls, ...rep.mock.calls, location.href])).not.toContain(TOK)
})
test.each(['es', 'en'] as const)('%s: «Mis datos y privacidad», abajo de todo, abre su portal sin que el link privado pase por la barra ni el historial', async l => {
  localStorage.setItem('club.lang', l)
  await alta(); await hay('.pase canvas')
  const b = document.querySelector('#app')!.lastElementChild as HTMLElement
  expect(b.textContent).toBe(l === 'es' ? 'Mis datos y privacidad' : 'My data and privacy')
  const largo = history.length
  const push = vi.spyOn(history, 'pushState').mockClear(), rep = vi.spyOn(history, 'replaceState').mockClear()
  b.click()
  await vi.waitFor(() => expect(boton(TEXTOS[l].socio_baja_boton)).toBeTruthy())
  expect([push.mock.calls, rep.mock.calls.map(c => c[2])]).toEqual([[], ['/p/']])
  expect([location.pathname, history.length]).toEqual(['/p/', largo])
  expect(document.documentElement.outerHTML).not.toContain(TOK)
  expect(sessionStorage.getItem('club.alta')).toBeNull()
})
test('si recarga cuando ya está activo: la promo vigente de la base, no la del alta; sin promo, ninguna', async () => {
  const conPromos = async (promociones: unknown[]) => {
    api[`GET portal/${TOK}`] = portal({ estado: 'activo', promociones }); await alta(); await hay('.pase canvas'); return document.querySelector('.pase .benef')?.textContent
  }
  expect(await conPromos([{ para: ['socio'], beneficio: '12 %' }])).toBe('12\u00a0% de descuento para su mesa')
  expect(await conPromos([])).toBeUndefined()
})
test('ya era socio (el alta no da link): lo dice, sin QR y sin «Anotar a otra persona»', async () => {
  api['POST alta'] = { ok: true }
  await alta(); await hay('.aviso.ok')
  expect(document.querySelector('.aviso.ok')!.textContent).toBe(t.alta_listo_sin_link)
  expect(botones()).toEqual([])
})
test('sin señal al enviar: los datos siguen en el formulario; sin señal después: el alta quedó hecha', async () => {
  api['POST alta'] = 'red'
  await alta(); expect((await hay('.aviso.err')).textContent).toBe(t.alta_sin_senal)
  expect((document.getElementById('a-nombre') as HTMLInputElement).value).toBe('Ana Prueba')
  expect(botones()).toEqual([t.reintentar])
  api['POST alta'] = { ok: true, portal: `${CLUB_BASE_URL}/p/${TOK}` }; api[`GET portal/${TOK}`] = 'red'
  await alta(); expect((await hay('.aviso.err')).textContent).toBe(t.pase_sin_senal)
})
test('con billetera: un botón abre dos opciones; en iPhone, solo la imagen', async () => {
  await alta('/alta', { wallet: true }); await hay('.pase canvas')
  const hoja = document.querySelector<HTMLDialogElement>('dialog.hoja')!
  expect(hoja.open).toBe(false)
  boton(t.guardar_telefono).click()
  expect(hoja.open).toBe(true)
  expect([...hoja.querySelectorAll('.btn')].map(b => b.textContent)).toEqual([t.wallet_boton, t.donde_imagen])
  Object.defineProperty(navigator, 'userAgent', { value: IPHONE, configurable: true })
  await alta('/alta', { wallet: true }); await hay('.pase canvas')
  expect(document.querySelector('dialog')).toBeNull()
  expect(document.body.textContent).not.toContain('Google')
})

const volver = () => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
test('«atrás» desde Google Wallet: otra vez el pase, congelado o cargado de nuevo; una sola vez, y nada fuera de la pestaña', async () => {
  api[`POST portal/${TOK}/wallet`] = { url: 'https://pay.google.com/gp/v/save/x' }
  const ir = async () => {   // la salida a Google no navega en la prueba
    await alta('/alta', { wallet: true }); await hay('.pase canvas')
    boton(t.wallet_boton).click()
    await vi.waitFor(() => expect(sessionStorage.getItem('club.alta')).toContain('"b":1'))
    history.replaceState(null, '', '/alta')
  }
  await ir(); volver()
  await vi.waitFor(() => expect(boton(t.wallet_boton)).toBeTruthy())
  expect(document.querySelector('form')).toBeNull()
  expect(JSON.stringify({ ...localStorage })).not.toContain(TOK)
  volver()   // de otra página cualquiera: el formulario, como siempre
  expect(document.querySelector('form')).toBeTruthy()
  await ir(); await montar('/alta', { wallet: true, tipo: 'back_forward' })
  expect(leer(await hay('.pase canvas'))).toBe(`${CLUB_BASE_URL}/s/SQCK27MA4`)
  await ir(); await montar('/alta', { tipo: 'navigate' }); await hay('form')
  expect(sessionStorage.getItem('club.alta')).toBeNull()
  // en la tablet, nunca: ni con la marca puesta
  for (const tipo of ['back_forward', 'congelada']) {
    await ir(); const marca = sessionStorage.getItem('club.alta')!
    if (tipo === 'congelada') { history.replaceState(null, '', '/alta?tablet=1'); volver() } else await montar('/alta?tablet=1', { tipo })
    expect(marca).toContain(TOK)
    await hay('form'); expect(document.querySelector('.pase')).toBeNull()
  }
})
test('al volver al formulario, el texto oculto del lector de pantalla no nombra a la persona anterior', async () => {
  await alta(); await hay('.pase canvas')
  expect(document.getElementById('aviso')!.textContent).toContain('Ana')
  volver()
  expect(document.getElementById('aviso')!.textContent).toBe('')
})

// ── La tablet del local ──
test('tablet: sin QR hasta pedirlo; se muestra para la foto, sin descargar, sin billetera y sin portal', async () => {
  await alta('/alta?tablet=1', { wallet: true }); await hay('.guardar-qr')
  expect(botones()).toEqual([t.tablet_ver, t.alta_otra])
  expect(document.querySelector('#app canvas, #app img')).toBeNull()
  boton(t.tablet_ver).click(); await hay('.qr-imagen img')
  expect(document.body.textContent).toContain(t.tablet_foto)
  expect(bajados).toEqual([])
  expect(document.body.innerHTML).not.toContain(TOK)
})
test('tablet: al minuto sin tocarla vuelve el formulario; tocarla lo corre; dormida, el primer toque borra', async () => {
  const pasar = async () => { await alta('/alta?tablet=1'); await hay('.guardar-qr'); boton(t.tablet_ver).click(); await hay('.qr-imagen img') }
  const real = Date.now; let mas = 0
  const reloj = vi.spyOn(Date, 'now').mockImplementation(() => real() + mas)
  const tocarPantalla = () => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
  await pasar()
  mas = TABLET_BORRAR_MS - 5000; tocarPantalla()
  mas += TABLET_BORRAR_MS - 5000; document.dispatchEvent(new Event('visibilitychange'))
  expect(document.querySelector('.qr-imagen img')).toBeTruthy()
  mas += 6000; document.dispatchEvent(new Event('visibilitychange'))
  expect(document.querySelector('.qr-imagen img')).toBeNull()
  expect(document.querySelector('form')).toBeTruthy()
  await pasar(); mas += TABLET_BORRAR_MS
  const otroOyente = vi.fn(); document.body.addEventListener('pointerdown', otroOyente); tocarPantalla()
  expect(document.querySelector('.qr-imagen img')).toBeNull()
  expect(otroOyente).not.toHaveBeenCalled()   // ese toque solo borra: no actúa sobre la pantalla nueva
  expect(TABLET_BORRAR_MS).toBe(60_000)       // lo que promete `tablet_borra`
  reloj.mockRestore()
})
test('tablet: el formulario a medio llenar se vacía al minuto; vacío, mientras se escribe o se envía, no se toca; en un teléfono, nunca', async () => {
  const real = Date.now; let mas = 0
  const reloj = vi.spyOn(Date, 'now').mockImplementation(() => real() + mas)
  const pasa = (ms: number) => { mas += ms; document.dispatchEvent(new Event('visibilitychange')) }
  const nombre = () => document.getElementById('a-nombre') as HTMLInputElement
  const escribir = (v: string) => { nombre().value = v; nombre().dispatchEvent(new Event('input', { bubbles: true })) }
  // el reloj de «¡Listo!» no sigue vivo: el formulario vacío que sigue no se dibuja de nuevo
  await alta('/alta?tablet=1'); await hay('.guardar-qr'); boton(t.alta_otra).click()
  const form = await hay('form')
  pasa(TABLET_BORRAR_MS); pasa(TABLET_BORRAR_MS)
  expect(document.querySelector('form')).toBe(form)
  escribir('Lu'); pasa(TABLET_BORRAR_MS - 5000); escribir('Luis'); pasa(TABLET_BORRAR_MS - 5000)
  expect(nombre().value).toBe('Luis')
  const enviar = document.querySelector<HTMLButtonElement>('form button[type=submit]')!
  enviar.disabled = true; pasa(TABLET_BORRAR_MS); expect(nombre().value).toBe('Luis')
  enviar.disabled = false; pasa(TABLET_BORRAR_MS); expect(nombre().value).toBe('')
  await montar('/alta'); await hay('form'); escribir('Luis'); pasa(10 * TABLET_BORRAR_MS)
  expect(nombre().value).toBe('Luis')
  reloj.mockRestore()
})
test('tablet: recargar no trae a la persona anterior y no queda nada guardado', async () => {
  await alta('/alta?tablet=1'); await hay('.guardar-qr')
  expect(sessionStorage.length).toBe(0)
  await montar('/alta?tablet=1', { tipo: 'reload' })
  await hay('form')
  expect(document.querySelector('.guardar-qr')).toBeNull()
})

// ── El cupón del turista ──
test.each(['es', 'en'] as const)('%s: el cupón dice «antes de pedir la cuenta» y «toda su mesa»; nada de pagar ni formulario de ofertas', async l => {
  localStorage.setItem('club.lang', l)
  const x = TEXTOS[l]
  await montar(`/r/${REF}`); await hay('#app button'); await new Promise(r => setTimeout(r, 0))
  expect(document.body.textContent).toContain(x.cupon_para)
  boton(x.obtener).click()
  expect(leer(await hay('.cupon canvas'))).toBe(`${CLUB_BASE_URL}/c/${CUPON}`)
  expect(document.querySelector('.muestre')!.textContent).toBe(l === 'es' ? 'Muéstrelo a su salonero antes de pedir la cuenta.' : 'Show this to your server before you ask for the check.')
  const txt = document.body.textContent!
  for (const s of [x.cupon_off, 'ABCDE 23456', x.quedan(5), x.cupon_de('Lucía')]) expect(txt).toContain(s)
  expect(txt).not.toMatch(/al pagar|en caja|when you pay|at the register/i)
  expect(document.querySelector('#app input')).toBeNull()
  expect(botones()).toEqual([x.guardar_telefono, x.reservar_titulo, x.ver_mapa])
})
test('la imagen guardada del cupón lleva el QR del cupón; si el QR no se puede armar, sale el código y no se queda en «Generando…»', async () => {
  const dibujados: unknown[] = []
  const base = HTMLCanvasElement.prototype.getContext as unknown as (this: object) => object
  HTMLCanvasElement.prototype.getContext = function (this: object) { const c = base.call(this); return new Proxy(c, { get: (o, k) => k === 'drawImage' ? (q: Element) => { dibujados.push(leer(q)) } : Reflect.get(o, k) }) } as never
  const sacar = async () => { await montar(`/r/${REF}`); await hay('#app button'); await new Promise(r => setTimeout(r, 0)); boton(t.obtener).click(); return hay('.cupon') }
  await sacar(); boton(t.guardar_telefono).click(); await hay('.qr-imagen img')
  expect(dibujados).toEqual([`${CLUB_BASE_URL}/c/${CUPON}`])
  await vi.waitFor(() => expect(bajados).toEqual([`satori-cupon-${CUPON}.png`]))
  HTMLCanvasElement.prototype.getContext = () => { throw new Error('sin QR') }
  localStorage.removeItem(`club.cupon.${REF}`)
  const c = await sacar()
  expect(c.textContent).toContain('ABCDE 23456')
  expect(c.textContent).toContain(t.pase_sin_qr)
  expect(document.body.textContent).not.toContain(t.obteniendo)
})
test('wifi del hotel al tope: dice qué hacer; link inactivo: pedir otro, sin botón para insistir', async () => {
  const con = async (r: unknown) => { api['POST cupon'] = r; await montar(`/r/${REF}`); await hay('#app button'); await new Promise(r => setTimeout(r, 0)); boton(t.obtener).click(); return (await hay('.aviso.err')).textContent }
  expect(await con([429, 'demasiados_pedidos'])).toBe(t.tope_red)
  expect(boton(t.reintentar)).toBeTruthy()
  expect(await con([404, 'referente_invalido'])).toBe(t.ref_invalido)
  expect(document.querySelector('#app button')).toBeNull()
})
test('cupón guardado: sin señal, con tope o con un error nuestro se muestra igual y no se borra; si la base dice que no existe, sí', async () => {
  const clave = `club.cupon.${REF}`
  for (const [r, sinSenal] of [['red', true], [[429, 'demasiados_pedidos'], false], [[502, 'servicio'], false]] as const) {
    localStorage.setItem(clave, JSON.stringify({ codigo: CUPON, vence_en: en(2) }))
    api[`GET cupon/${CUPON}`] = r
    await montar(`/r/${REF}`); await hay('.cupon canvas')
    expect(document.body.textContent!.includes(t.cupon_sin_senal)).toBe(sinSenal)
    expect(localStorage.getItem(clave)).toBeTruthy()
  }
  api[`GET cupon/${CUPON}`] = [404, 'cupon_invalido']
  await montar(`/r/${REF}`); await vi.waitFor(() => expect(boton(t.obtener)).toBeTruthy())
  expect(localStorage.getItem(clave)).toBeNull()
})
test('vencido: la fecha y a quién pedirle otro; anulado antes de vencer: no inventa una fecha', async () => {
  const ver = async (vence_en: string) => { api[`GET cupon/${CUPON}`] = { estado: 'vencido', vence_en, referente: 'Lucía' }; await montar(`/c/${CUPON}`); return (await hay('.aviso.err')).textContent }
  expect(await ver('2026-01-05T18:00:00Z')).toBe('Este cupón venció el 5 de enero de 2026. Pídale un link nuevo a Lucía.')
  expect(await ver(en(2))).toBe(t.cupon_vencido)
})
test('días que quedan: por día de Costa Rica, no por el del servidor (23:30 CR ya es mañana en UTC)', () => {
  const noche = new Date('2026-12-25T05:30:00Z')   // 24-dic 23:30 CR
  expect(diasParaVencer('2026-12-25T04:00:00Z', noche)).toBe(0)   // 24-dic 22:00 CR
  expect(diasParaVencer('2026-12-25T06:30:00Z', noche)).toBe(1)   // 25-dic 00:30 CR
  expect(diasParaVencer('2026-12-30T05:00:00Z', noche)).toBe(5)
  expect([0, 1, 5].map(t.quedan)).toEqual(['Vence hoy', 'Le queda 1 día', 'Le quedan 5 días'])
})
