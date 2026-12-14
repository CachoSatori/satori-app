// «Satori Conteo» (14-dic): entrada instalable aparte. Manifiesto, íconos, SW de alcance propio y vuelta a «Contar».
import { describe, expect, it, vi } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { carpetaConteo, linkAppConteo, registrarSwConteo, rutaAVolver } from './rutaConteo'

const raiz = new URL('../../', import.meta.url)
const leer = (p: string) => readFileSync(new URL(p, raiz), 'utf8')

describe('rutas de Conteo', () => {
  it('la carpeta respeta la base de prod y de staging', () => {
    expect(carpetaConteo('/satori-app/')).toBe('/satori-app/conteo/')
    expect(carpetaConteo('/')).toBe('/conteo/')
    expect(linkAppConteo('https://ejemplo.test', '/satori-app/')).toBe('https://ejemplo.test/satori-app/conteo/')
  })
  it('cualquier otra ruta vuelve a la portada; la portada se queda', () => {
    expect(rutaAVolver('/satori-app/conteo/', '/satori-app/')).toBeNull()
    expect(rutaAVolver('/satori-app/conteo/index.html', '/satori-app/')).toBeNull()
    expect(rutaAVolver('/satori-app/conteo/caja', '/satori-app/')).toBe('/satori-app/conteo/')
    expect(rutaAVolver('/satori-app/', '/satori-app/')).toBe('/satori-app/conteo/')
    expect(rutaAVolver('/conteo/x/y', '/')).toBe('/conteo/')
  })
  it('el SW se registra con alcance SOLO de /conteo/ (no pisa el de la app grande)', async () => {
    const register = vi.fn().mockResolvedValue({})
    await registrarSwConteo('/satori-app/', { register } as never)
    expect(register).toHaveBeenCalledWith('/satori-app/conteo/sw.js', { scope: '/satori-app/conteo/', updateViaCache: 'none' })
    expect(registrarSwConteo('/satori-app/', undefined)).toBeNull()
  })
})

describe('manifiesto e íconos propios', () => {
  const m = JSON.parse(leer('public/conteo/manifest.webmanifest'))
  it('nombre, standalone y start_url/scope/id relativos a la carpeta /conteo/', () => {
    expect(m.name).toBe('Satori Conteo')
    expect(m.short_name).toBe('Conteo')
    expect(m.display).toBe('standalone')
    expect([m.start_url, m.scope, m.id]).toEqual(['./', './', './'])
  })
  it('íconos propios (no los de la app grande) con su tamaño real', () => {
    for (const ic of m.icons as { src: string; sizes: string }[]) {
      expect(ic.src.startsWith('/') || ic.src.startsWith('..')).toBe(false)
      const png = readFileSync(new URL(`public/conteo/${ic.src}`, raiz))
      const [w, h] = [png.readUInt32BE(16), png.readUInt32BE(20)]
      expect(`${w}x${h}`).toBe(ic.sizes)
    }
    expect(m.icons.some((i: { purpose: string }) => i.purpose === 'maskable')).toBe(true)
    const apple = readFileSync(new URL('public/conteo/apple-touch-icon.png', raiz))
    expect([apple.readUInt32BE(16), apple.readUInt32BE(20)]).toEqual([180, 180])
    expect(existsSync(new URL('docs/club-satori/img/daruma/iconos_conteo.py', raiz))).toBe(true)
  })
  it('el ícono de Conteo NO es el de la app grande', () => {
    expect(readFileSync(new URL('public/conteo/icon-512.png', raiz)).equals(readFileSync(new URL('public/icon-512.png', raiz)))).toBe(false)
  })
  it('conteo/index.html enlaza su manifiesto, su apple-touch-icon y su entrada (no main.tsx)', () => {
    const html = leer('conteo/index.html')
    expect(html).toContain('href="/conteo/manifest.webmanifest"')
    expect(html).toContain('href="/conteo/apple-touch-icon.png"')
    expect(html).toContain('src="/src/conteoApp/main.tsx"')
    expect(html).not.toContain('/src/main.tsx')
  })
  it('vite: segunda entrada, el SW grande no le sirve su index.html, y se saca el manifiesto grande del HTML de Conteo', () => {
    const cfg = leer('vite.config.ts')
    expect(cfg).toMatch(/conteo:\s*'conteo\/index\.html'/)
    expect(cfg).toMatch(/navigateFallbackDenylist:[^\n]*conteo\//)
    expect(cfg).toContain('conteoManifiestoPropio()')
  })
  it('staging (Cloudflare): /conteo/* va al HTML de Conteo ANTES del comodín de la app grande', () => {
    const r = leer('public/_redirects').split('\n').filter(l => l.startsWith('/'))
    expect(r[0]).toMatch(/^\/conteo\/\*\s+\/conteo\/index\.html\s+200$/)
  })
})

// El SW real (public/conteo/sw.js) corrido con un «navegador» simulado: qué atiende y qué deja pasar.
describe('sw.js de Conteo', () => {
  type Ev = { request: { method: string; url: string; mode: string }; respondWith: ReturnType<typeof vi.fn>; waitUntil: () => void }
  function cargar(swUrl: string) {
    const oyentes: Record<string, (e: Ev) => void> = {}
    const self = { location: new URL(swUrl), addEventListener: (t: string, f: (e: Ev) => void) => { oyentes[t] = f }, skipWaiting: vi.fn(), clients: { claim: vi.fn() } }
    const caches = { open: vi.fn(async () => ({ match: vi.fn(), put: vi.fn(), add: vi.fn() })), keys: vi.fn(async () => []), delete: vi.fn() }
    const fetchF = vi.fn(async () => ({ ok: true, type: 'basic', clone() { return this } }))
    new Function('self', 'caches', 'fetch', 'Request', leer('public/conteo/sw.js'))(self, caches, fetchF, class { url: string; constructor(u: string) { this.url = u } })
    const pedir = (url: string, mode = 'cors', method = 'GET') => {
      const e: Ev = { request: { method, url, mode }, respondWith: vi.fn(), waitUntil: () => {} }
      oyentes.fetch(e)
      return e.respondWith.mock.calls.length > 0
    }
    return { pedir }
  }
  it('prod: atiende páginas y archivos de /satori-app/conteo/ y /assets/; NO la base, la app grande ni POST', () => {
    const { pedir } = cargar('https://ejemplo.test/satori-app/conteo/sw.js')
    expect(pedir('https://ejemplo.test/satori-app/conteo/', 'navigate')).toBe(true)
    expect(pedir('https://ejemplo.test/satori-app/conteo/caja', 'navigate')).toBe(true)
    expect(pedir('https://ejemplo.test/satori-app/assets/conteo-abc.js')).toBe(true)
    expect(pedir('https://ejemplo.test/satori-app/conteo/icon-192.png')).toBe(true)
    expect(pedir('https://ejemplo.test/satori-app/caja', 'navigate')).toBe(false)
    expect(pedir('https://ejemplo.test/satori-app/version.json')).toBe(false)
    expect(pedir('https://base.ejemplo.test/rest/v1/rpc/inv_algo')).toBe(false)
    expect(pedir('https://otro.ejemplo.test/satori-app/assets/x.js')).toBe(false)          // otro dominio, mismo camino
    expect(pedir('https://otro.ejemplo.test/satori-app/conteo/', 'navigate')).toBe(false)
    expect(pedir('https://ejemplo.test/satori-app/assets/x.js', 'cors', 'POST')).toBe(false)
  })
  it('staging (base /): mismo criterio con /conteo/', () => {
    const { pedir } = cargar('https://ejemplo.test/conteo/sw.js')
    expect(pedir('https://ejemplo.test/conteo/', 'navigate')).toBe(true)
    expect(pedir('https://ejemplo.test/assets/a.js')).toBe(true)
    expect(pedir('https://ejemplo.test/inbox', 'navigate')).toBe(false)
  })
})
