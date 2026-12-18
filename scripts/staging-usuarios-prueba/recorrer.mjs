// Recorre pantallas de STAGING con una sesión ya abierta (la llama sesion-nube.sh; no se corre solo).
//   node recorrer.mjs <archivo_sesion> <url_app> <dir_capturas> <rol> <ref> [ruta ...]
// Carga la sesión en localStorage (`sb-<ref>-auth-token`), recarga y saca una captura por ruta (por defecto «/»).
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
  for (const [i, ruta] of rutas.entries()) {
    // 1.ª: carga completa de «/» (la app recargada vuelve al inicio). Después: navegación dentro de la app (React Router).
    if (i === 0) await page.goto(app + '/', { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {});
    if (ruta !== '/' || i > 0) {
      await page.waitForTimeout(1000);
      await page.evaluate(r => { history.pushState({}, '', r); dispatchEvent(new PopStateEvent('popstate')); }, ruta);
    }
    // Espera a que se vaya el Daruma de carga: hay contenido (enlaces/botones) o el login. Tope 40 s.
    for (let t = 0; t < 40; t++) {
      const listo = await page.evaluate(() => document.querySelectorAll('a[href], button, input[type=password]').length > 2);
      if (listo) break;
      await page.waitForTimeout(1000);
    }
    // La app puede redirigir sola (p. ej. al turno activo): esperá a que la ruta quede quieta 3 s.
    let antes = '', quieta = 0;
    for (let t = 0; t < 20 && quieta < 3; t++) {
      const ahora = new URL(page.url()).pathname;
      quieta = ahora === antes ? quieta + 1 : 0; antes = ahora;
      await page.waitForTimeout(1000);
    }
    const enLogin = new URL(page.url()).pathname.startsWith('/login') || (await page.locator('input[type=password]').count()) > 0;
    const menu = await page.$$eval('nav a, aside a, [role=navigation] a, a[href^="/"], nav button, aside button',
      els => [...new Set(els.map(e => (e.innerText || e.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ')).filter(Boolean))]);
    const fin = new URL(page.url()).pathname;
    const archivo = `${caps}/${String(i + 1).padStart(2, '0')}${ruta.replace(/[^a-z0-9]+/gi, '_')}-en${fin.replace(/[^a-z0-9]+/gi, '_')}.png`;
    await page.screenshot({ path: archivo });
    if (enLogin) fallo = true;
    console.log(JSON.stringify({ rol, ruta, final: new URL(page.url()).pathname, entro: !enLogin, menu, captura: archivo }));
  }
  await page.evaluate(() => localStorage.clear());   // la sesión no queda en el perfil (igual es efímero)
} finally {
  await browser.close();
}
process.exit(fallo ? 1 : 0);
