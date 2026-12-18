import { defineConfig } from 'vitest/config'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { execSync } from 'node:child_process'

// Base dinámico: producción (GitHub Pages) sirve bajo /satori-app/; staging (Cloudflare
// Pages) sirve en la raíz /. Se decide por VITE_APP_ENV (build:staging lo setea).
// Todo lo del PWA (manifest, iconos, scope, fallback) usa BASE → no más rutas clavadas.
const BASE = process.env.VITE_APP_ENV === 'staging' ? '/' : '/satori-app/'

// Identidad del build, para el chequeo de versión con cache-bust (ver main.tsx + _handoff/
// PROD-SW-RCA.md). En CI usamos GITHUB_SHA; en local, el hash corto de git; si nada, timestamp.
function appCommit(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 7)
  try { return execSync('git rev-parse --short HEAD').toString().trim() } catch { return String(Date.now()) }
}
const APP_COMMIT = appCommit()
const BUILT_AT = new Date().toISOString()

// Emite dist/version.json (servido en {BASE}version.json) con la identidad del build.
// NO entra al precache de workbox (globPatterns no incluye .json) → siempre se pide a red.
function versionJsonPlugin(): Plugin {
  return {
    name: 'satori-version-json',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify({ commit: APP_COMMIT, builtAt: BUILT_AT }),
      })
    },
  }
}

// «Satori Conteo» (conteo/index.html) lleva SU manifiesto: el plugin del PWA le inyecta también el de la app grande
// (a todo HTML), y con dos el navegador toma el primero que encuentra o mezcla la instalación. Se saca solo de ese HTML.
export function sinManifiestoGrande(html: string): string {
  return html.replace(/\s*<link rel="manifest" href="[^"]*\/manifest\.webmanifest">/g, m => (m.includes('/conteo/') ? m : ''))
}
function conteoManifiestoPropio(): Plugin {
  return {
    name: 'satori-conteo-manifiesto',
    enforce: 'post',
    transformIndexHtml: {
      order: 'post',
      handler: (html, ctx) => (/(^|\/)conteo\/index\.html$/.test(ctx.path) ? sinManifiestoGrande(html) : html),
    },
  }
}

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',   // R47: el SW nuevo espera al «Actualizar» del aviso (ver workbox.skipWaiting)
      includeAssets: ['favicon-32.png', 'favicon-64.png', 'apple-touch-icon.png'],
      manifest: {
        name:             'Satori App',
        short_name:       'Satori',
        description:      'Sistema de gestión — Satori Restaurant, Santa Teresa CR',
        theme_color:      '#0a0a0a',
        background_color: '#0a0a0a',
        display:          'standalone',
        orientation:      'portrait-primary',
        start_url:        BASE,
        scope:            BASE,
        lang:             'es',
        icons: [
          // Daruma (17-nov). Se generan con docs/club-satori/img/daruma/iconos_pwa.py. «any»: cuadro tinta redondeado
          // con margen; «maskable»: tinta a sangre con el daruma dentro de la zona segura (Android lo recorta a su forma).
          { src: `${BASE}icon-192.png`,          sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: `${BASE}icon-512.png`,          sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: `${BASE}icon-maskable-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        // Long-press del ícono (Android/desktop) → atajo directo al puesto.
        // iOS no soporta shortcuts, pero el aterrizaje por rol cubre lo mismo.
        shortcuts: [
          { name: 'Registrar proveedor', url: `${BASE}proveedor`, icons: [{ src: `${BASE}icon-192.png`, sizes: '192x192' }] },
          { name: 'Comandero',           url: `${BASE}comandero`, icons: [{ src: `${BASE}icon-192.png`, sizes: '192x192' }] },
          { name: 'Caja',                url: `${BASE}caja`,      icons: [{ src: `${BASE}icon-192.png`, sizes: '192x192' }] },
          { name: 'Propinas',            url: `${BASE}propinas`,  icons: [{ src: `${BASE}icon-192.png`, sizes: '192x192' }] },
        ],
        // Compartir una foto desde WhatsApp/galería → Satori (Bandeja). El POST
        // lo intercepta sw-share.js y redirige a {BASE}inbox?shared=1.
        share_target: {
          action:  `${BASE}inbox/share`,
          method:  'POST',
          enctype: 'multipart/form-data',
          params: { files: [{ name: 'image', accept: ['image/*'] }] },
        },
      },
      // injectRegister:null → NO inyectamos el registerSW.js del plugin (registra sin
      // `updateViaCache`). Registramos a mano en main.tsx con updateViaCache:'none' para
      // que en GitHub Pages (max-age=600, sin _headers posibles) el SW nuevo se detecte
      // sin "borrar caché". vite-plugin-pwa ^1.3.0 NO expone updateViaCache por config
      // (genera register(path,{scope,type})) → el registro manual es la vía de menor diff.
      // Ver _handoff/PROD-SW-RCA.md. La generación del sw.js (workbox) NO cambia.
      injectRegister: null,
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        // 404.html es el fallback SERVER-SIDE de GitHub Pages — la app nunca lo pide.
        // En staging además se borra del dist post-build (Cloudflare usa su propio
        // fallback): si quedara en el manifest, el SW pediría un archivo inexistente
        // al instalar → instalación fallida → SW 'redundant' (bug encontrado 06-12).
        // tarjeta/: las piezas de la tarjeta del referente (IDEA A-008) se bajan solo al generarla; no van al precache.
        globIgnores: ['404.html', 'tarjeta/**'],
        importScripts: [`${BASE}sw-share.js`],   // handler del Share Target
        navigateFallback: `${BASE}index.html`,
        navigateFallbackAllowlist: [new RegExp('^' + BASE)],
        // /inbox/share: el POST de compartir lo maneja sw-share.js · /conteo/: «Satori Conteo» tiene su HTML y su SW
        // propios (alcance /conteo/); el de la app grande nunca le sirve su index.html.
        navigateFallbackDenylist: [/\/inbox\/share$/, new RegExp('^' + BASE + 'conteo/')],
        // R47 (9-dic): el SW nuevo se instala y ESPERA. La app muestra «Hay una versión nueva de la app» y lo activa
        // (mensaje SKIP_WAITING, que workbox atiende cuando skipWaiting es false) solo cuando la persona toca
        // «Actualizar». Antes (skipWaiting: true) se activaba y recargaba solo, a veces horas tarde y con un formulario
        // a medio llenar. clientsClaim sigue: la primera instalación toma control sin recargar.
        clientsClaim: true,
        skipWaiting: false,
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com/,
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'google-fonts-stylesheets' },
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com/,
            handler: 'CacheFirst',
            options: { cacheName: 'google-fonts-webfonts', expiration: { maxEntries: 20, maxAgeSeconds: 31536000 } },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
    versionJsonPlugin(),
    conteoManifiestoPropio(),
  ],
  define: {
    // Identidad del build embebida en el bundle, para comparar contra version.json.
    __APP_COMMIT__: JSON.stringify(APP_COMMIT),
  },
  base: BASE,
  build: {
    rollupOptions: {
      // Dos entradas: la app grande (index.html) y «Satori Conteo» (conteo/index.html, 14-dic), instalable aparte.
      input: { main: 'index.html', conteo: 'conteo/index.html' },
      output: {
        // xlsx (~300KB) lo importan VentasXLS y VentasHistorico — sin esto se
        // duplica dentro de ambos chunks. Como chunk propio se descarga UNA vez
        // y solo cuando se entra a esas pestañas (siguen siendo lazy).
        manualChunks(id: string) {
          if (id.includes('node_modules/xlsx')) return 'xlsx'
          // recharts pesa ~300KB y solo lo usa VentasHistorico: chunk propio para
          // que el resto de Ventas no lo arrastre y la gráfica cargue aparte.
          if (id.includes('node_modules/recharts') || id.includes('node_modules/d3-')) return 'recharts'
        },
      },
    },
  },
  // ── Vitest ───────────────────────────────────────────────────────────────────
  // Default `node` a propósito: los tests existentes (p. ej. supabase.timeout / cash.cascade /
  // cash.durability) EXPLOTAN la ausencia de window/navigator en Node (montan/borran globalThis.*),
  // así que el DOM NO puede ser el default sin reescribirlos. Los tests que SÍ necesitan DOM
  // (render con React Testing Library) lo piden por archivo con el docblock `// @vitest-environment
  // happy-dom`. El setup file es seguro en ambos entornos (cleanup guardado por typeof document).
  test: {
    environment: 'node',
    setupFiles: ['./vitest.setup.ts'],
    environmentOptions: { happyDOM: { url: 'http://localhost/' } },
    // Valores FALSOS y fijos para que los módulos que importan el cliente de Supabase
    // (src/shared/api/supabase.ts tira si faltan) se puedan cargar en los tests sin `.env.local`.
    // Pisan cualquier .env a propósito: ningún test unitario debe hablar con un proyecto real.
    // 127.0.0.1:9 (discard) → si alguien llama a la red, falla rápido y en local.
    env: {
      VITE_SUPABASE_URL: 'http://127.0.0.1:9',
      VITE_SUPABASE_ANON_KEY: 'clave-falsa-solo-tests',
    },
  },
})
