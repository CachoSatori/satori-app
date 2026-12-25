// Revisión de seguridad #214, hallazgo 2: el token del portal sale de la barra de direcciones (como /b/).
import { test, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { ALTA_LISTA_MS, CLAVE_ALTA_LISTA, crearAltaLista, crearOlvido, crearTokenPortal, crearTokenPase, CLAVE_TOKEN_PORTAL, CLAVE_TOKEN_PASE, type Almacen } from './portalToken'

function almacen(): Almacen & { m: Map<string, string> } {
  const m = new Map<string, string>()
  return { m, getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v) }, removeItem: k => { m.delete(k) } }
}
function historial() {
  const urls: string[] = []
  return { urls, replaceState: (_d: unknown, _u: string, url?: string | URL | null) => { urls.push(String(url)) } }
}
const TOK = 'tokficticio0123456789abcdef'

test('/p/{token}: devuelve el token y lo saca de la barra (replaceState a /p/)', () => {
  const al = almacen(); const hi = historial()
  const tp = crearTokenPortal(() => al)
  expect(tp(`/p/${TOK.toUpperCase()}/`, hi)).toBe(TOK)
  expect(hi.urls).toEqual(['/p/'])
  expect(hi.urls.join()).not.toContain(TOK)
  expect(al.m.get(CLAVE_TOKEN_PORTAL)).toBe(TOK)
})

test('después del replaceState (/p/): cambiar de idioma vuelve a pintar el portal con el token en memoria', () => {
  const tp = crearTokenPortal(() => null)   // sin storage
  const hi = historial()
  tp(`/p/${TOK}`, hi)
  expect(tp('/p/', hi)).toBe(TOK)
  expect(hi.urls).toEqual(['/p/'])
})

test('recargar /p/ en la misma pestaña: el token sale de sessionStorage; sin él, null (inicio)', () => {
  const al = almacen()
  crearTokenPortal(() => al)(`/p/${TOK}`, historial())
  expect(crearTokenPortal(() => al)('/p/', historial())).toBe(TOK)          // recarga: memoria nueva, mismo storage
  expect(crearTokenPortal(() => almacen())('/p/', historial())).toBeNull()  // otra pestaña
  const roto: Almacen = { getItem: () => { throw new Error('x') }, setItem: () => { throw new Error('x') } }
  expect(crearTokenPortal(() => roto)('/p/', historial())).toBeNull()
  expect(crearTokenPortal(() => roto)(`/p/${TOK}`, historial())).toBe(TOK)
})

test('otras rutas no son el portal ni tocan la barra', () => {
  const hi = historial(); const tp = crearTokenPortal(() => almacen())
  for (const r of ['/', '/r/ABC', '/w/xyz', '/b/abc', '/p/a/b', '/alta', '/px/abc']) expect(tp(r, hi)).toBeNull()
  expect(hi.urls).toEqual([])
})

test('el portal usa tokenPortal ANTES de pintar (main.ts), así el token no queda en la barra', () => {
  const main = readFileSync(new URL('./main.ts', import.meta.url), 'utf8')
  const ruta = main.slice(main.indexOf('function ruta()'), main.indexOf('document.querySelectorAll<HTMLButtonElement>(\'[data-lang]\').forEach(b => b.addEventListener'))
  expect(ruta).toMatch(/const tokP = tokenPortal\(location\.pathname, history\)\n\s+if \(tokP\) return paginaPortal\(tokP\)/)
  expect(ruta.indexOf('tokenPortal(')).toBeLessThan(ruta.indexOf("tipo === 'r'"))
})

// (16-nov) /w/{token}: el token del botón «Canjear» del pase de Wallet también sale de la barra.
const TOKW = 'ab'.repeat(32)
test('/w/{token}: devuelve el token, lo saca de la barra (replaceState a /w/) y lo guarda aparte del portal', () => {
  const al = almacen(); const hi = historial()
  const tw = crearTokenPase(() => al)
  expect(tw(`/w/${TOKW.toUpperCase()}`, hi)).toBe(TOKW)
  expect(hi.urls).toEqual(['/w/'])
  expect(hi.urls.join()).not.toContain(TOKW)
  expect(al.m.get(CLAVE_TOKEN_PASE)).toBe(TOKW)
  expect(al.m.has(CLAVE_TOKEN_PORTAL)).toBe(false)
  expect(tw('/w/', hi)).toBe(TOKW)                                   // cambiar de idioma: desde memoria
  expect(crearTokenPase(() => al)('/w/', historial())).toBe(TOKW)    // recargar: desde sessionStorage
  expect(crearTokenPase(() => almacen())('/w/', historial())).toBeNull()
})

test('el pase no toma rutas ajenas ni el portal toma /w/', () => {
  const hi = historial(); const tw = crearTokenPase(() => almacen())
  for (const r of ['/', '/p/abc', '/p/', '/b/abc', '/w/a/b', '/wx/abc', '/alta']) expect(tw(r, hi)).toBeNull()
  expect(hi.urls).toEqual([])
  expect(crearTokenPortal(() => almacen())(`/w/${TOKW}`, hi)).toBeNull()
})

test('main.ts limpia /w/ ANTES de pintar la página del pase', () => {
  const main = readFileSync(new URL('./main.ts', import.meta.url), 'utf8')
  const ruta = main.slice(main.indexOf('function ruta()'), main.indexOf('document.querySelectorAll<HTMLButtonElement>(\'[data-lang]\').forEach(b => b.addEventListener'))
  expect(ruta).toMatch(/const tokW = tokenPase\(location\.pathname, history\)\n\s+if \(tokW\) return paginaPase\(tokW\)/)
  expect(ruta.indexOf('tokenPase(')).toBeLessThan(ruta.indexOf('location.pathname.match('))
})

// E8 · «¡Listo!» del alta sobrevive a la recarga de esta pestaña, por poco tiempo y con lo mínimo guardado.
test('alta lista: guarda solo token y vencimiento; se recupera al recargar y vence a los 10 minutos', () => {
  const al = almacen(); const tok = 'b'.repeat(64); let hora = 1_000_000
  crearAltaLista(() => al, () => hora).guardar(tok)
  expect(JSON.parse(al.m.get(CLAVE_ALTA_LISTA)!)).toEqual({ t: tok, h: hora + ALTA_LISTA_MS })
  hora += ALTA_LISTA_MS - 1
  expect(crearAltaLista(() => al, () => hora).leer(true)).toBe(tok)
  hora += 1
  expect(crearAltaLista(() => al, () => hora).leer(true)).toBeNull()
  expect(al.m.size).toBe(0)
  // un vencimiento más lejos que 10 minutos (reloj atrasado o dato tocado) no vale
  al.m.set(CLAVE_ALTA_LISTA, JSON.stringify({ t: tok, h: hora + ALTA_LISTA_MS + 1 }))
  expect(crearAltaLista(() => al, () => hora).leer(true)).toBeNull()
})
test('alta lista: abrir /alta de nuevo (sin recargar) la borra; borrar también; dato roto o sin storage no rompe', () => {
  const al = almacen(); const tok = 'b'.repeat(64)
  crearAltaLista(() => al).guardar(tok)
  expect(crearAltaLista(() => al).leer(false)).toBeNull()
  expect(al.m.size).toBe(0)
  const a = crearAltaLista(() => al); a.guardar(tok); a.borrar()
  expect(a.leer(true)).toBeNull(); expect(al.m.size).toBe(0)
  for (const roto of ['{', '{"t":"/p/x","h":9e99}', 'null']) { al.m.set(CLAVE_ALTA_LISTA, roto); expect(crearAltaLista(() => al).leer(true)).toBeNull() }
  const sin = crearAltaLista(() => null); sin.guardar(tok)
  expect(sin.leer(false)).toBe(tok)   // en pantalla: cambiar de idioma no la pierde
})

test('portal: olvidar lo borra de memoria y pestaña', () => {
  const al = almacen(); const hi = historial(); const tp = crearTokenPortal(() => al)
  tp(`/p/${TOK}`, hi)
  tp.olvidar()
  expect(al.m.size).toBe(0)
  expect(tp('/p/', hi)).toBeNull()
})

// (24-dic) En Chrome, volver con «atrás» después de otro sitio trae una copia VIEJA de sessionStorage: se imita con dos almacenes.
// localStorage es uno solo y vuelve al día (medido en Chrome).
const OTRO = 'otroficticio0123456789abcdef'
const TOK64 = 'c'.repeat(64)
function navegador() {
  const comun = almacen(); let hora = 1000
  return { comun, pagina: (al: ReturnType<typeof almacen> | null, tablet = false) => crearTokenPortal(() => al, crearOlvido('p', () => al, () => comun, () => ++hora), () => tablet) }
}
const copia = (al: ReturnType<typeof almacen>) => { const c = almacen(); for (const [k, v] of al.m) c.m.set(k, v); return c }
test('atrás con el almacén viejo: lo que se olvidó en /alta no vuelve, ni congelado, ni recargando, ni cambiando de idioma', () => {
  const n = navegador(), vieja = almacen(), tp = n.pagina(vieja); tp(`/p/${TOK}`, historial())
  expect(tp.soltarSiCambio()).toBe(false)              // su dueño vuelve de otro sitio: sigue
  expect(n.pagina(vieja)('/p/', historial())).toBe(TOK)        // y recargando también
  const alDia = copia(vieja); n.pagina(alDia).olvidar()        // /alta corre en otro proceso, con su copia
  expect(alDia.m.has(CLAVE_TOKEN_PORTAL)).toBe(false); expect(vieja.m.get(CLAVE_TOKEN_PORTAL)).toBe(TOK)
  expect(tp.soltarSiCambio()).toBe(true)
  expect(tp('/p/', historial())).toBeNull()
  expect(n.pagina(vieja)('/p/', historial())).toBeNull()
})
test('abrir el portal de otra persona en la misma pestaña olvida el anterior; /alta en otra pestaña no', () => {
  const n = navegador(), una = almacen(), ana = n.pagina(una); ana(`/p/${TOK}`, historial())
  const otraPestana = almacen(); n.pagina(otraPestana)('/p/x', historial()); n.pagina(otraPestana).olvidar()
  expect(ana.soltarSiCambio()).toBe(false)
  const beto = n.pagina(copia(una)); beto(`/p/${OTRO}`, historial())
  expect(ana.soltarSiCambio()).toBe(true); expect(ana('/p/', historial())).toBeNull()
  expect(beto.soltarSiCambio()).toBe(false)
})
test('si alguien borra los datos del sitio, la copia vieja no repone nada; sin poder anotar, recargar sigue andando', () => {
  const n = navegador(), al = almacen(), tp = n.pagina(al); tp(`/p/${TOK}`, historial())
  n.comun.m.clear()
  expect(tp.soltarSiCambio()).toBe(true); expect(tp('/p/', historial())).toBeNull()
  expect(n.pagina(al)('/p/', historial())).toBeNull()
  // localStorage lleno o bloqueado: no se pudo anotar
  const b = almacen(), lleno = { getItem: () => null, setItem: () => { throw new Error('lleno') } }
  const sin = () => crearTokenPortal(() => b, crearOlvido('p', () => b, () => lleno)); const x = sin(); x(`/p/${TOK}`, historial())
  expect(sin()('/p/', historial())).toBe(TOK); expect(x.soltarSiCambio()).toBe(true)
  const mudo = n.pagina(null); mudo(`/p/${TOK}`, historial())
  expect(mudo('/p/', historial())).toBe(TOK); expect(mudo.soltarSiCambio()).toBe(true)
})
test('lo que queda en localStorage: pestaña al azar y hora, hasta 50; ni la llave ni nada de la persona; lo de la versión anterior sigue', () => {
  const n = navegador(), vieja = almacen(); vieja.m.set(CLAVE_TOKEN_PORTAL, TOK64)
  expect(n.pagina(vieja)('/p/', historial())).toBe(TOK64)
  const primera = almacen(); n.pagina(primera)(`/p/${TOK64}`, historial())
  for (let i = 0; i < 49; i++) n.pagina(almacen())(`/p/${TOK64}`, historial())
  expect(n.pagina(primera)('/p/', historial())).toBe(TOK64)   // con 50 pestañas, la primera sigue
  n.pagina(almacen())(`/p/${TOK64}`, historial())
  expect([...n.comun.m.keys()]).toEqual(['club.olvido.p'])
  const v = JSON.parse(n.comun.m.get('club.olvido.p')!) as Array<[string, number]>
  expect(v).toHaveLength(50); for (const [id, h] of v) { expect(id).toMatch(/^[a-z0-9]{16}$/); expect(h).toBeLessThan(2000) }
})
test('tablet del local: la llave no se guarda; recargar o salir de la página da el inicio; cambiar de idioma, no', () => {
  const n = navegador(), al = almacen(); al.m.set(CLAVE_TOKEN_PORTAL, OTRO)
  const tp = n.pagina(al, true)
  expect(tp(`/p/${TOK}`, historial())).toBe(TOK); expect(tp('/p/', historial())).toBe(TOK)
  expect(al.m.has(CLAVE_TOKEN_PORTAL)).toBe(false); expect(n.pagina(al, true)('/p/', historial())).toBeNull()
  expect(tp.soltarSiCambio()).toBe(true); expect(tp('/p/', historial())).toBeNull()
})
