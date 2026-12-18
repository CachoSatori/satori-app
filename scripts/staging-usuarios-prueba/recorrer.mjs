// Recorre pantallas de STAGING con una sesión ya abierta (la llama sesion-nube.sh; no se corre solo).
//   node recorrer.mjs <archivo_sesion> <url_app> <dir_capturas> <rol> <ref> [ruta ...]
// Carga la sesión en localStorage (`sb-<ref>-auth-token`), carga «/», ESPERA a que la app esté lista (menú de AppShell,
// y red quieta) y recién ahí navega a cada ruta; si la app vuelve a otra ruta, una carga completa de esa ruta. Una captura por ruta.
// Imprime solo: rol, ruta final, si quedó en el login y los textos del menú. Nunca la sesión ni el token.
// Chrome del sistema (/usr/bin/google-chrome) por el proxy de la sesión; confía en la CA del proxy (store NSS). Nunca sin TLS.
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
// Playwright NO es dependencia del repo (no toca package.json ni `npm ci`): se toma el global (`npm root -g`, vía NODE_PATH).
const require = createRequire(import.meta.url);
const { chromium } = require(require.resolve('playwright', { paths: (process.env.NODE_PATH || '').split(':').filter(Boolean) }));

const [sesionPath, app, caps, rol, ref, ...rutasArg] = process.argv.slice(2);
if (ref !== 'hwiatgicyyqyezqwldia') { console.error('ABORT: solo staging'); process.exit(2); }
if (!/^https:\/\/([a-z0-9-]+\.)?satori-staging\.pages\.dev$/.test(app)) { console.error('ABORT: url que no es de staging'); process.exit(2); }
const rutas = rutasArg.length ? rutasArg : ['/'];
const movil = process.env.MOVIL === '1';
const sesion = readFileSync(sesionPath, 'utf8');
// Selector estable del layout autenticado: el <nav aria-label="Menú principal"> de src/shared/layout/AppShell.tsx.
const LAYOUT = 'nav[aria-label="Menú principal"]';
const enElLogin = async page => new URL(page.url()).pathname.startsWith('/login') || (await page.locator('input[type=password]').count()) > 0;
// Navegación dentro de la app (React Router) y espera a que la ruta quede quieta 3 s (la app puede redirigir sola).
async function irDentro(page, ruta) {
  await page.evaluate(r => { history.pushState({}, '', r); dispatchEvent(new PopStateEvent('popstate')); }, ruta);
  let antes = '', quieta = 0;
  for (let t = 0; t < 20 && quieta < 3; t++) {
    const ahora = new URL(page.url()).pathname;
    quieta = ahora === antes ? quieta + 1 : 0; antes = ahora;
    await page.waitForTimeout(1000);
  }
}

const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const exe = process.env.CHROME || ['/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);
// Sin tráfico propio de Chrome (cuentas de Google, sync, etc.): el proxy solo permite staging.
const args = ['--no-first-run', '--disable-background-networking', '--disable-sync', '--disable-component-update',
              '--disable-default-apps', '--disable-domain-reliability', '--disable-features=OptimizationHints,MediaRouter'];
const browser = await chromium.launch({ headless: true, args, ...(exe ? { executablePath: exe } : {}), ...(proxy ? { proxy: { server: proxy } } : {}) });
let fallo = false;
try {
  const ctx = await browser.newContext(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
                                             : { viewport: { width: 1280, height: 860 } });
  const page = await ctx.newPage();
  await page.goto(app + '/login', { waitUntil: 'domcontentloaded' });
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [`sb-${ref}-auth-token`, sesion]);
  // La app está lista cuando muestra el layout autenticado (menú principal de AppShell). Antes de eso, un pushState lo pisa el
  // arranque de la app y se termina en «/» o en «/login» (la app muestra el login un instante mientras restaura la sesión).
  // Por eso no alcanza con «hay un input de contraseña»: se espera el menú (tope 45 s) y después la red quieta. Si no aparece,
  // una segunda carga de «/»; si tampoco, se sigue y el login queda reportado (entro: false).
  const esperarLista = async () => {
    const ok = await page.waitForSelector(LAYOUT, { state: 'attached', timeout: 45000 }).then(() => true, () => false)
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {})
    return ok
  }
  await page.goto(app + '/', { waitUntil: 'domcontentloaded', timeout: 45000 })
  let lista = await esperarLista()
  if (!lista) {
    await page.goto(app + '/', { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {})
    lista = await esperarLista()
  }
  for (const [i, ruta] of rutas.entries()) {
    if (ruta !== '/' || i > 0) {
      await irDentro(page, ruta)
      // Si la app igual volvió a otra ruta (p. ej. todavía resolviendo el rol), una carga completa de esa ruta y otra vuelta.
      if (lista && new URL(page.url()).pathname !== ruta && !(await enElLogin(page))) {
        await page.goto(app + ruta, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {})
        await esperarLista()
        if (new URL(page.url()).pathname !== ruta) await irDentro(page, ruta)
      }
    }
    // La app puede redirigir sola (p. ej. al turno activo): esperá a que la ruta quede quieta 3 s.
    let antes = '', quieta = 0;
    for (let t = 0; t < 20 && quieta < 3; t++) {
      const ahora = new URL(page.url()).pathname;
      quieta = ahora === antes ? quieta + 1 : 0; antes = ahora;
      await page.waitForTimeout(1000);
    }
    const enLogin = await enElLogin(page);
    const menu = await page.$$eval('nav a, aside a, [role=navigation] a, a[href^="/"], nav button, aside button',
      els => [...new Set(els.map(e => (e.innerText || e.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ')).filter(Boolean))]);
    const fin = new URL(page.url()).pathname;
    const archivo = `${caps}/${String(i + 1).padStart(2, '0')}${ruta.replace(/[^a-z0-9]+/gi, '_')}-en${fin.replace(/[^a-z0-9]+/gi, '_')}.png`;
    await page.screenshot({ path: archivo });
    if (enLogin) fallo = true;
    console.log(JSON.stringify({ rol, ruta, final: fin, llego: fin === ruta, appLista: lista, entro: !enLogin, menu, captura: archivo }));
    // (281) Pasos opcionales dentro de la ruta, para llegar a pantallas sin URL propia (p. ej. la ficha de un negocio):
    // PASOS='{"/club": [{"click": "Negocios"}, {"fill": ["placeholder", "valor"]}, {"shot": "ficha"}]}'. Solo clics por
    // texto visible, rellenar por placeholder y capturas; nunca escribe en la base por su cuenta (lo que haga la pantalla
    // con un clic, sí: usalo solo con datos de prueba).
    const pasos = (() => { try { return JSON.parse(process.env.PASOS || '{}')[ruta] || [] } catch { return [] } })();
    for (const [j, p] of pasos.entries()) {
      try {
        if (p.click) await page.getByText(p.click, { exact: !!p.exacto }).nth(p.nth ?? 0).click({ timeout: 15000 });
        if (p.fill) await page.getByPlaceholder(p.fill[0]).first().fill(p.fill[1], { timeout: 15000 });
        if (p.esperar) await page.getByText(p.esperar).first().waitFor({ timeout: 20000 });
        await page.waitForTimeout(p.ms ?? 1500);
        if (p.shot) {
          const a = `${caps}/${String(i + 1).padStart(2, '0')}-${String(j + 1).padStart(2, '0')}-${p.shot.replace(/[^a-z0-9]+/gi, '_')}.png`;
          await page.screenshot({ path: a, fullPage: !!p.completa });
          const texto = p.leer ? (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 4000) : undefined;
          console.log(JSON.stringify({ rol, ruta, paso: p.shot, captura: a, texto }));
        }
      } catch (e) { console.log(JSON.stringify({ rol, ruta, paso: j + 1, error: String(e).slice(0, 200) })); }
    }
  }
  await page.evaluate(() => localStorage.clear());   // la sesión no queda en el perfil (igual es efímero)
} finally {
  await browser.close();
}
process.exit(fallo ? 1 : 0);
