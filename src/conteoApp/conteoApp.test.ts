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
    const fetchF = vi.fn(async () => ({ ok: true, type: 'basic', clone() { return this }, text: async () => '' }))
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

// (16-dic, menores de #546) Poda de /assets/ viejos y primera visita sin SW.
describe('sw.js de Conteo · poda y primera visita', () => {
  // Caché y red de mentira, con Response mínimas (text/clone) y llaves por URL.
  type Resp = { ok: boolean; type: string; cuerpo: string; text: () => Promise<string>; clone: () => Resp }
  const resp = (cuerpo: string, ok = true): Resp => ({ ok, type: 'basic', cuerpo, text: async () => cuerpo, clone() { return resp(cuerpo, ok) } })
  const ORIGEN = 'https://ejemplo.test'
  const portadaHtml = (js: string, css: string) =>
    `<html><head><link rel="manifest" href="/satori-app/conteo/manifest.webmanifest"><script type="module" src="/satori-app/assets/${js}"></script>` +
    `<link rel="modulepreload" href="/satori-app/assets/comun-AAA.js"><link rel="stylesheet" href="/satori-app/assets/${css}"></head></html>`
  function montar(red: Record<string, string>) {
    const guardado = new Map<string, Resp>()
    const url = (r: string | { url: string }) => new URL(typeof r === 'string' ? r : r.url, ORIGEN + '/satori-app/conteo/').href
    const cache = {
      match: async (r: string | { url: string }) => guardado.get(url(r)),
      put: async (r: string | { url: string }, v: Resp) => { guardado.set(url(r), v) },
      add: async (r: string | { url: string }) => { const v = await fetchF(r); if (!v.ok) throw new Error('404'); guardado.set(url(r), v) },
      keys: async () => [...guardado.keys()].map(u => ({ url: u })),
      delete: async (r: { url: string }) => guardado.delete(url(r)),
    }
    const fetchF = vi.fn(async (r: string | { url: string }) => { const c = red[new URL(url(r)).pathname]; return c === undefined ? resp('', false) : resp(c) })
    const oyentes: Record<string, (e: unknown) => void> = {}
    const self = { location: new URL(ORIGEN + '/satori-app/conteo/sw.js'), addEventListener: (t: string, f: (e: unknown) => void) => { oyentes[t] = f },
      skipWaiting: vi.fn(), clients: { claim: vi.fn() } }
    const caches = { open: async () => cache, keys: async () => ['satori-conteo-v1'], delete: vi.fn() }
    new Function('self', 'caches', 'fetch', 'Request', leer('public/conteo/sw.js'))(self, caches, fetchF,
      class { url: string; constructor(u: string) { this.url = new URL(u, ORIGEN + '/satori-app/conteo/').href } })
    const instalar = async () => { let p: Promise<unknown> = Promise.resolve(); oyentes.install({ waitUntil: (x: Promise<unknown>) => { p = x } }); await p }
    const navegar = async () => {
      let p: Promise<unknown> = Promise.resolve()
      oyentes.fetch({ request: { method: 'GET', url: ORIGEN + '/satori-app/conteo/', mode: 'navigate' }, respondWith: (x: Promise<unknown>) => { p = x }, waitUntil: () => {} })
      await p
    }
    const enCache = () => [...guardado.keys()].map(u => new URL(u).pathname).sort()
    return { red, instalar, navegar, enCache, fetchF }
  }
  const V1 = { '/satori-app/conteo/': portadaHtml('conteo-V1.js', 'estilo-V1.css'), '/satori-app/assets/conteo-V1.js': 'js1',
    '/satori-app/assets/comun-AAA.js': 'comun', '/satori-app/assets/estilo-V1.css': 'css1' }

  it('al instalar guarda la portada y TODOS sus /assets/ (la primera visita ya abre sin señal)', async () => {
    const m = montar({ ...V1 })
    await m.instalar()
    expect(m.enCache()).toEqual(['/satori-app/assets/comun-AAA.js', '/satori-app/assets/conteo-V1.js', '/satori-app/assets/estilo-V1.css', '/satori-app/conteo/'])
  })
  it('deploy nuevo: la portada nueva poda los /assets/ que ya no nombra y deja los que siguen', async () => {
    const m = montar({ ...V1 })
    await m.instalar()
    Object.assign(m.red, { '/satori-app/conteo/': portadaHtml('conteo-V2.js', 'estilo-V1.css'), '/satori-app/assets/conteo-V2.js': 'js2' })
    await m.navegar()
    expect(m.enCache()).toEqual(['/satori-app/assets/comun-AAA.js', '/satori-app/assets/estilo-V1.css', '/satori-app/conteo/'])
  })
  it('misma portada: no borra nada · portada sin /assets/ (HTML raro): no borra nada · sin señal: no borra nada', async () => {
    const m = montar({ ...V1 })
    await m.instalar()
    await m.navegar()
    expect(m.enCache()).toHaveLength(4)
    m.red['/satori-app/conteo/'] = '<html>mantenimiento</html>'
    await m.navegar()
    expect(m.enCache()).toHaveLength(4)
    m.fetchF.mockRejectedValue(new Error('sin red'))
    await m.navegar()
    expect(m.enCache()).toHaveLength(4)
  })
  it('una portada que no llega (404 o 500) no se guarda ni poda', async () => {
    const m = montar({ ...V1 })
    await m.instalar()
    delete (m.red as Record<string, string>)['/satori-app/conteo/']
    await m.navegar()
    expect(m.enCache()).toHaveLength(4)
  })
})

describe('404.html (GitHub Pages) · primera visita sin el SW de Conteo', () => {
  const correr = (pathname: string, search = '') => {
    const replace = vi.fn()
    const l = { protocol: 'https:', hostname: 'ejemplo.test', port: '', pathname, search, hash: '', replace }
    const js = leer('public/404.html').match(/<script>([\s\S]*?)<\/script>/)![1]
    new Function('window', js)({ location: l })
    expect(replace).toHaveBeenCalledTimes(1)
    return replace.mock.calls[0][0] as string
  }
  it('/conteo/lo-que-sea abre la portada de Conteo (no la app grande)', () => {
    expect(correr('/satori-app/conteo/caja')).toBe('https://ejemplo.test/satori-app/conteo/')
    expect(correr('/satori-app/conteo/a/b')).toBe('https://ejemplo.test/satori-app/conteo/')
  })
  it('el resto sigue con el truco de siempre de la app grande', () => {
    expect(correr('/satori-app/caja', '?x=1')).toBe('https://ejemplo.test/satori-app/?/caja&x=1')
    expect(correr('/satori-app/conteos')).toBe('https://ejemplo.test/satori-app/?/conteos')
  })
})
