import { defineConfig, loadEnv } from 'vite'
import { clubUrlValida, errorDeSitio, ERROR_SIN_CLUB_URL, marcarPrueba } from './src/clubUrl'

// Mini-sitio aparte de la app: sin PWA ni service worker. Se publica en su propio
// proyecto de Cloudflare Pages (dist/ + functions/).
export default defineConfig(({ command, mode }) => {
  // (09-nov, auditoría) El build de producción no sale sin VITE_CLUB_URL válida (variable de entorno o archivo .env*).
  const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...process.env }
  if (command === 'build' && mode === 'production') {
    if (!clubUrlValida(env.VITE_CLUB_URL)) throw new Error(ERROR_SIN_CLUB_URL)
    // (28-dic) CF_PAGES_URL la pone Cloudflare Pages en cada build: dice en qué proyecto se está publicando
    const mal = errorDeSitio(env.VITE_CLUB_URL, env.CF_PAGES_URL)
    if (mal) throw new Error(mal)
  }
  return {
    base: '/',
    plugins: [{ name: 'sitio-de-prueba', transformIndexHtml: (html: string) => marcarPrueba(html, env.VITE_CLUB_URL) }],
    build: { target: 'es2020', outDir: 'dist', emptyOutDir: true, sourcemap: false },
  }
})
