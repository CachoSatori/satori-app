// @vitest-environment happy-dom
// (24-dic) Mejora 3 del Club, «un pase, dos modos»: el anfitrión ve en una pantalla su saldo, cuánto le falta e «Invitar»; con dos
// roles, el saldo está en los dos modos; un solo botón de WhatsApp. Se monta la página real (main.ts) con la API simulada.
import { test, expect, vi, beforeEach, afterEach } from 'vitest'
import jsQR from 'jsqr'
import { TEXTOS } from './i18n'
import { CLUB_BASE_URL } from './qrFormato'
import { puntosCredito } from './portalModos'

const t = TEXTOS.es
const TOK = 'a'.repeat(64)
const OT = 'https://www.opentable.com/r/ejemplo?restref=1&ot_source=Club'
type Pixeles = { data: Uint8ClampedArray; width: number; height: number }
const pixeles = new WeakMap<object, Pixeles>()
const leer = (c: Element | null) => { const d = c && pixeles.get(c); return d ? jsQR(d.data, d.width, d.height)?.data : null }

const mov = (tipo: string, personas: number, creditos: number | null = null) => ({ tipo, personas, creditos, fecha: '2026-12-20T18:00:00Z' })
const SOCIO = { estado: 'activo', desde: '2026-12-01', codigo_socio: 'SQCK27MA4', beneficio: null, visitas_mes: 1, cortesias: [], promociones: [{ para: ['socio'], beneficio: '15 %' }], reserva_url: OT }
const anfitrion = (o = {}) => ({ nombre: 'Lucía Ejemplo', codigo: 'HJ7K2MPQ', negocio: 'Hotel Ejemplo', personas: 15, creditos: 2.5, valor_credito_crc: 10000, personas_proximo_credito: 3,
  vencimiento_meses: 12, anfitrion: true, reserva_url: OT, socio: null, resena: null, movimientos: [mov('tarjeta', 4), mov('tarjeta', 2), mov('canje', -6, 1), mov('tarjeta', 5), mov('tarjeta', 1)], ...o })
const doble = (o = {}) => anfitrion({ socio: SOCIO, ...o })
const EQUIPO = [{ negocio: 'Hotel Ejemplo', mes: '2026-12', meta: 10, tarjetas: 6, equipo: [{ nombre: 'Lucía', tarjetas: 4 }, { nombre: 'Iván', tarjetas: 0 }], invitaciones: [], beneficios: [] }]

let api: Record<string, unknown>
const pedidos: string[] = []
async function montar(portal: unknown, ...[encargado, { wallet = false } = {}]: [unknown?, { wallet?: boolean }?]) {
  const conEnc = arguments.length < 2 ? [] : encargado
  api = { 'GET locales': [{ id: 'playa', nombre: 'Playa Ejemplo' }], [`GET portal/${TOK}`]: portal, [`GET portal/${TOK}/encargado`]: conEnc }
  pedidos.length = 0
  document.body.innerHTML = '<button data-lang="en"></button><main id="app"></main><p id="aviso"></p>'
  history.replaceState(null, '', `/p/${TOK}`)
  vi.resetModules()
  vi.doMock('./config', async orig => ({ ...(await orig<object>()), WALLET_GOOGLE_ACTIVO: wallet }))
  await import('./main')
  await vi.waitFor(() => expect(document.querySelector('#app h1')).toBeTruthy())
}
const $ = (s: string) => document.querySelector<HTMLElement>(s)
/** Lo que se ve: sin lo que está en un panel oculto, en una hoja cerrada o en un <details> plegado. */
const seVe = (e: Element) => !e.closest('[hidden], dialog:not([open])') && !(e.closest('details:not([open])') && !e.closest('summary'))
const visibles = (s: string) => [...document.querySelectorAll<HTMLElement>(`#app ${s}`)].filter(seVe)
const textoVisible = () => visibles('p, h1, h2, button, a, li').map(e => e.textContent).join(' | ')
const boton = (txt: string) => visibles('button, a').find(b => b.textContent === txt)!
const antesQue = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

beforeEach(() => {
  Object.assign((window as unknown as { happyDOM: { settings: object } }).happyDOM.settings, { disableIframePageLoading: true, handleDisabledFileLoadingAsSuccess: true })
  localStorage.clear(); sessionStorage.clear(); localStorage.setItem('club.lang', 'es')
  HTMLCanvasElement.prototype.getContext = function (this: object) {
    return new Proxy({}, { get: (_o, k) => ({ measureText: (x: string) => ({ width: x.length * 20 }), putImageData: (d: Pixeles) => { pixeles.set(this, d) },
      createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4), width, height }) } as Record<string | symbol, unknown>)[k] ?? (() => {}) })
  } as never
  HTMLCanvasElement.prototype.toBlob = (cb: BlobCallback) => cb(new Blob(['x'], { type: 'image/png' }))
  HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,AA=='
  globalThis.fetch = vi.fn(async (u: string | URL | Request, i?: RequestInit) => {
    const k = `${i?.method ?? 'GET'} ${String(u).split('/api/')[1]}`; pedidos.push(k)
    return api[k] === undefined ? new Response('{"error":"servicio"}', { status: 502 }) : new Response(JSON.stringify({ data: api[k] }), { status: 200 })
  }) as unknown as typeof fetch
})
afterEach(() => { vi.restoreAllMocks(); vi.doUnmock('./config') })

test('anfitrión: su saldo, cuánto le falta e «Invitar», en ese orden y antes de los movimientos; sin interruptor', async () => {
  await montar(anfitrion())
  const saldo = visibles('.saldo')[0], invitar = boton(t.invitar), gente = visibles('.su-gente')[0]
  expect(saldo.textContent).toBe('2,5créditos · ₡25.000')
  expect(textoVisible()).toContain(t.portal_faltan(3))
  expect(antesQue(saldo, invitar) && antesQue(invitar, gente)).toBe(true)
  expect(visibles('.puntos')[0].getAttribute('aria-label')).toBe('3 de 6 personas para el próximo crédito')
  expect(visibles('.puntos .lleno')).toHaveLength(3)
  expect($('.modo')).toBeNull(); expect(visibles('.seg')).toEqual([])
  expect(textoVisible()).toContain('Hotel Ejemplo')
  expect(document.body.textContent).not.toMatch(/Reservar para mi huésped/i)   // todavía no existe
  expect(boton(t.reservar_titulo).getAttribute('href')).toContain('ot_campaign=referente')
})
test('dos roles: abre como anfitrión y el saldo se ve en los dos modos; el interruptor va abajo y marca dónde está', async () => {
  await montar(doble())
  const marcado = () => visibles('.modo [aria-pressed=true]').map(b => b.textContent)
  expect(visibles('.modo button').map(b => b.textContent)).toEqual(['Anfitrión', 'Socio'])
  expect($('#app')!.lastElementChild!.contains($('.modo'))).toBe(true)
  expect(marcado()).toEqual(['Anfitrión']); expect(textoVisible()).toContain('2,5créditos')
  boton('Socio').click()
  expect(marcado()).toEqual(['Socio'])
  const corto = visibles('.saldo-corto')
  expect(corto.map(b => b.textContent)).toEqual(['2,5 créditos como anfitrión›'])
  expect(antesQue(corto[0], visibles('.pase')[0])).toBe(true)
  await vi.waitFor(() => expect(leer(visibles('.pase canvas')[0] ?? null)).toBe(`${CLUB_BASE_URL}/s/SQCK27MA4`))
  expect(textoVisible()).toContain('Su beneficio hoy: 15\u00a0% de descuento.')
  corto[0].click()   // el saldo lleva a su pantalla
  expect(marcado()).toEqual(['Anfitrión']); expect(boton(t.invitar)).toBeTruthy()
})
test('cambiar de modo no toca el historial ni la barra: «atrás» sale del portal, igual que antes', async () => {
  await montar(doble(), EQUIPO)
  const largo = history.length, push = vi.spyOn(history, 'pushState'), rep = vi.spyOn(history, 'replaceState')
  for (const b of ['Socio', 'Anfitrión', t.mi_equipo, t.mis_invitados, t.invitar]) boton(b).click()
  expect([push.mock.calls.length, rep.mock.calls.length, history.length, location.pathname + location.hash]).toEqual([0, 0, largo, '/p/'])
  expect(document.documentElement.outerHTML).not.toContain(TOK)
  expect(Object.keys(sessionStorage).filter(k => k.startsWith('club.')).sort()).toEqual(['club.pestana', 'club.portal', 'club.portal.h'])
})
test('un solo botón de WhatsApp en todo el portal; el mensaje va en el idioma del huésped, con el link de su QR y nunca el del portal', async () => {
  await montar(doble(), EQUIPO)
  boton('Socio').click(); boton('Anfitrión').click(); boton(t.invitar).click()
  const wa = [...document.querySelectorAll<HTMLAnchorElement>('#app a, #app button')].filter(e => /whatsapp|wa\.me/i.test(`${e.textContent}${e.getAttribute('href')}`))
  expect(wa.map(e => e.textContent)).toEqual([t.wa_enviar])
  const enviado = () => decodeURIComponent(wa[0].href.split('?text=')[1])
  expect(enviado()).toMatch(/^Welcome!/); expect(visibles('.msj')[0].textContent).toBe(enviado()); expect(visibles('.msj')[0].lang).toBe('en')
  boton(t.espanol).click()
  expect(enviado()).toMatch(/^¡Bienvenidos!/); expect(visibles('.msj')[0].textContent).toBe(enviado()); expect(visibles('.msj')[0].lang).toBe('es')
  expect(enviado()).toContain('(Playa Ejemplo)'); expect(enviado().endsWith(`${CLUB_BASE_URL}/r/HJ7K2MPQ`)).toBe(true)
  expect(enviado()).not.toMatch(/\/p\/|a{64}/)
  expect([wa[0].target, wa[0].rel]).toEqual(['_blank', 'noopener noreferrer'])
})
test('«Copiar el link» y «Otras formas»: el QR en pantalla es el mismo de siempre (`/r/`) y la tarjeta para imprimir', async () => {
  const copiado = vi.fn(async () => {})
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: copiado }, configurable: true })
  await montar(anfitrion()); boton(t.invitar).click(); boton(t.copiar_link).click()
  await vi.waitFor(() => expect(textoVisible()).toContain(t.link_copiado))
  expect(copiado.mock.calls).toEqual([[`${CLUB_BASE_URL}/r/HJ7K2MPQ`]])
  $('dialog details')!.setAttribute('open', '')
  expect(boton(t.tarjeta_imprimir)).toBeTruthy()
  boton(t.mostrar_qr).click()
  await vi.waitFor(() => expect(leer($('.portal-qr canvas'))).toBe(`${CLUB_BASE_URL}/r/HJ7K2MPQ`))
  expect($('.portal-qr')!.textContent).toContain('HJ7K2MPQ'); expect(document.activeElement).toBe($('.portal-qr'))
})
test('«Usar mis créditos»: el código de siempre; con medio crédito dice cuánto falta; sin créditos no aparece', async () => {
  await montar(anfitrion()); api[`POST portal/${TOK}/canje`] = [{ codigo: 'K7P2QX', vence_en: new Date(Date.now() + 6e5).toISOString() }]
  boton(t.usar_creditos).click(); boton(t.canje_boton).click()
  await vi.waitFor(() => expect(leer($('.canje canvas'))).toBe(`${CLUB_BASE_URL}/k/K7P2QX`))
  expect(textoVisible()).toContain(t.portal_vence(12))
  await montar(anfitrion({ personas: 4, creditos: 0.5, personas_proximo_credito: 2 })); boton(t.usar_creditos).click()
  expect(textoVisible()).toContain('los créditos se usan desde 1. Le faltan 2 personas.')
  expect(boton(t.canje_boton)).toBeUndefined()
  await montar(anfitrion({ personas: 0, creditos: 0, movimientos: [] }))
  expect(boton(t.usar_creditos)).toBeUndefined()
  expect(textoVisible()).toContain(t.sin_movimientos)
})
test('«Su gente»: los 3 últimos y «Ver todo»; el canje, en créditos', async () => {
  await montar(anfitrion())
  expect(visibles('.movs li').map(l => l.lastElementChild!.textContent)).toEqual(['+4', '+2', '−1 crédito'])
  boton(t.ver_todo).click()
  expect(visibles('.movs li')).toHaveLength(5); expect(boton(t.ver_todo)).toBeUndefined()
  expect(document.activeElement).toBe(visibles('.movs li')[3])   // el foco sigue en lo que apareció
  await montar(anfitrion({ movimientos: Array.from({ length: 10 }, () => mov('tarjeta', 1)) }))   // la base corta en 10: puede haber más
  expect(boton(t.ver_todo)).toBeUndefined(); boton('Ver los últimos 10').click(); expect(visibles('.movs li')).toHaveLength(10)
})
test('encargado: abre en «Mis invitados» con «Invitar»; «Mi equipo» trae la meta, el ranking y el saldo; quien no lo es no lo ve', async () => {
  await montar(doble(), EQUIPO)
  expect(boton(t.invitar)).toBeTruthy(); expect(textoVisible()).not.toContain('tarjetas este mes')
  boton(t.mi_equipo).click()
  const txt = textoVisible()
  for (const x of ['Su equipo de Hotel Ejemplo', '6 de 10 tarjetas este mes', '1 · Lucía4 tarjetas', '2 · Iván0 tarjetas']) expect(txt).toContain(x)
  expect(visibles('.saldo-corto')).toHaveLength(1)
  expect(visibles('.modo [aria-pressed=true]').map(b => b.textContent)).toEqual(['Anfitrión'])
  await montar(doble()); expect(boton(t.mi_equipo)).toBeUndefined()
})
test('la consulta de encargado lenta no frena el portal: abre con el lugar guardado y «Mi equipo» se suma sin mover nada ni cambiar de pantalla', async () => {
  let llega: (d: unknown) => void = () => {}
  const normal = globalThis.fetch
  globalThis.fetch = vi.fn((u: string, i?: RequestInit) => (String(u).endsWith('/encargado') ? new Promise(ok => { llega = d => ok(new Response(JSON.stringify({ data: d }))) }) : normal(u, i))) as never
  await montar(doble())
  const invitar = boton(t.invitar), lugar = $('.seg-lugar')!
  expect(lugar.childElementCount).toBe(0); expect(visibles('.saldo')).toHaveLength(1)
  llega(EQUIPO); await vi.waitFor(() => expect(boton(t.mi_equipo)).toBeTruthy())
  expect(lugar.contains(boton(t.mi_equipo))).toBe(true); expect(boton(t.invitar)).toBe(invitar)
  expect(visibles('.seg [aria-pressed=true]').map(b => b.textContent)).toEqual([t.mis_invitados])
  boton(t.mi_equipo).click(); expect(textoVisible()).toContain('6 de 10')
  await montar(doble()); boton('Socio').click(); llega(EQUIPO); await new Promise(r => setTimeout(r, 0))
  expect(visibles('.pase')).toHaveLength(1); expect(visibles('.modo [aria-pressed=true]').map(b => b.textContent)).toEqual(['Socio'])
  await montar(doble()); llega([]); await new Promise(r => setTimeout(r, 0))
  expect(boton(t.mi_equipo)).toBeUndefined(); expect($('.seg-lugar')).toBeTruthy()   // el lugar queda: sacarlo correría todo
})
test('sin ningún rol (se dio de baja y recargó): lo dice; si no se pudo consultar, el error', async () => {
  await montar(anfitrion({ anfitrion: false }))
  await vi.waitFor(() => expect(textoVisible()).toContain(t.sin_pase))
  await montar(anfitrion({ anfitrion: false }), undefined)
  await vi.waitFor(() => expect(textoVisible()).toContain(t.servicio)); expect(textoVisible()).not.toContain(t.sin_pase)
})
test('encargado que no es anfitrión: con pase de socio abre en su pase y cambia a «Mi equipo»; sin nada más, solo su equipo', async () => {
  await montar(doble({ anfitrion: false }), EQUIPO)
  expect(visibles('.modo button').map(b => b.textContent)).toEqual([t.mi_equipo, 'Socio'])
  expect(visibles('.pase')).toHaveLength(1); expect($('.saldo-corto')).toBeNull()
  boton(t.mi_equipo).click(); expect(textoVisible()).toContain('6 de 10'); expect($('.saldo-corto')).toBeNull()
  await montar(anfitrion({ anfitrion: false }), EQUIPO)
  expect($('.modo')).toBeNull(); expect(textoVisible()).toContain('6 de 10'); expect(document.body.textContent).not.toContain(t.invitar)
})
test('solo socio: su pase, sin saldo, sin «Invitar» y sin interruptor', async () => {
  await montar(doble({ anfitrion: false }))
  expect(visibles('.pase')).toHaveLength(1)
  for (const s of ['.modo', '.seg', '.saldo', '.saldo-corto', 'a[href*="wa.me"]']) expect($(`#app ${s}`), s).toBeNull()
})
test('equipo de Satori (sin créditos): personas registradas en los dos modos y nunca créditos, aunque la base los mande', async () => {
  await montar(doble({ equipo: true, personas_registradas: 40, personas_registradas_mes: 7 }))
  expect(textoVisible()).toContain('7 personas este mes'); expect(boton(t.invitar)).toBeTruthy()
  boton('Socio').click(); expect(visibles('.saldo-corto')[0].textContent).toContain('7 personas este mes')
  expect(document.body.textContent).not.toMatch(/2,5|Usar mis créditos/)
})
test('el modo Socio se arma al abrirlo: hasta entonces no se marca la reseña como mostrada ni se pide nada de Mi Club', async () => {
  await montar(doble({ resena: { url: 'https://g.page/r/PRUEBA/review', local: 'Playa Ejemplo' } }))
  expect(pedidos.filter(p => /resena|avance|retos|cumple/.test(p))).toEqual([])
  boton('Socio').click()
  expect(pedidos.filter(p => p === `POST portal/${TOK}/resena`)).toHaveLength(1)
  boton('Anfitrión').click(); boton('Socio').click()
  expect(pedidos.filter(p => p === `POST portal/${TOK}/resena`)).toHaveLength(1)
})
test('cambiar de idioma conserva el modo; el saldo sigue a la vista, en inglés', async () => {
  await montar(doble()); boton('Socio').click()
  document.querySelector<HTMLButtonElement>('[data-lang=en]')!.click()
  await vi.waitFor(() => expect(visibles('.modo [aria-pressed=true]').map(b => b.textContent)).toEqual(['Member']))
  expect(visibles('.saldo-corto')[0].textContent).toBe('2.5 credits as a host›')
})
test('la billetera: una vez por persona. Solo anfitrión, plegada al final; con dos roles, en el modo Socio', async () => {
  const wallet = () => [...document.querySelectorAll('#app button')].filter(b => b.textContent === t.wallet_boton)
  await montar(anfitrion(), [], { wallet: true })
  expect(wallet()).toHaveLength(1); expect(wallet()[0].closest('details')!.textContent).toContain(t.wallet_actualizar)
  await montar(doble(), [], { wallet: true })
  expect(wallet()).toHaveLength(0); boton('Socio').click(); expect(wallet()).toHaveLength(1)
})
test('puntosCredito: con 6 o con otra cantidad por crédito; datos que no cierran → sin puntos', () => {
  const x = (personas: number, creditos: number, personas_proximo_credito: number) => puntosCredito({ personas, creditos, personas_proximo_credito })
  expect([x(0, 0, 3), x(2, 0, 1), x(3, 0.5, 3), x(5, 0.5, 1), x(6, 1, 3), x(15, 2.5, 3)]).toEqual([0, 2, 3, 5, 0, 3].map(llenos => ({ llenos, de: 6 })))
  expect(x(9, 1, 3)).toEqual({ llenos: 1, de: 8 })   // 8 por crédito
  expect([x(1, 0, 3), x(40, 0, 3), x(NaN, 0, 3)]).toEqual([{ llenos: 1, de: 8 }, null, null])
})
