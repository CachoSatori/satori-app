/**
 * Club Satori — páginas públicas (sin login, sin el bundle de la app):
 *   /r/{codigo8}  turista: obtiene su cupón 10 % (o ve el que ya tiene en este teléfono)
 *   /c/{codigo10} cupón: vigente → lo muestra (y se fija cada ~20 s si ya se usó); usado hace < 7 días → «Gracias por su
 *                 visita» con la reseña de Google del local (158); si no, el aviso de siempre
 *   /p/{token}    portal del referente: saldo, QR para compartir, «Canjear» (código de 10 min) e historial
 *   /k/{codigo6}  código de canje: lo lee la caja; abierto en un navegador, solo un aviso
 *   /s/{codigo9}  QR fijo del socio del Local Club: lo lee la caja; abierto en un navegador, solo un aviso
 *   /alta         autoalta del socio (LC-DES-07): nombre + WhatsApp + mayor de 18 + aviso de privacidad + Turnstile →
 *                 pendiente (con cumpleaños opcional; al terminar, «Guardar mi QR»)
 *   /w/{token}    botón «Canjear» del pase de Wallet (token de pase, CLUB-AUD-69): solo genera el código de canje; el
 *                 token sale de la barra apenas carga (como /p/ y /b/)
 *   /b/{llave32}  baja del turista (LC-PRIV + 136): borra su contacto con la llave de baja que trae cada mensaje
 *   /privacidad   aviso de privacidad completo (la versión vigente)
 *   /e/{token32}  (mig 279) inscripción del equipo de un negocio: el empleado se anota como REFERENTE de ese negocio
 *                 (nombre + WhatsApp + correo opcional + permisos + mayor de 18 + cumpleaños opcional + aviso + Turnstile) y queda activo
 *                 enseguida; al terminar, el botón a su portal (QR, tarjeta y «Compartir por WhatsApp» de la A-008)
 * Todo pasa por /api/* (Pages Function con tope por IP). El DOM se arma sin innerHTML.
 */
import './styles.css'
import { CLUB_BASE_URL, urlCanje, urlCupon, urlReferente, urlSocio } from './qrFormato'
import { esIPhone } from './guardarQr'
import { LOCAL, AVISO_PRIVACIDAD_VERSION, TURNSTILE_SITEKEY, WALLET_GOOGLE_ACTIVO } from './config'
import { TEXTOS, idiomaInicial, guardarIdioma, type Idioma } from './i18n'
import { validarCumple, leerEstadoCumple, vistaCumple } from './cumple'
import { esUrlResena, marcarClicResena, rutaSondeo, sondearCupon, vistaDelCupon } from './resena'
import { modoPortal } from './portalEquipo'
import { marcarResenaSocio, tarjetaResenaSocio, type ResenaSocio } from './resenaSocio'
import { leerAvance, textosAvance } from './avance'
import { leerRetos, textosReto } from './retos'
import { crearAltaLista, crearTokenPase, crearTokenPortal } from './portalToken'
import { tarjetaReservar, urlReservaSocio, urlWidgetOpenTable } from './reservar'
import { botonReservaCupon } from './reservaCupon'
import { urlReservaAnfitrion } from './reservaAnfitrion'
import { linkAnfitrion, lugarDelMensaje, mensajeWhatsapp, urlWhatsapp } from './compartir'
import { accionCompartirTarjeta, comparteImagenes, nombreTarjeta, prepararAlVer, type EntornoDiferido } from './tarjetaCompartir'
import { BENEFICIO_ALTA, beneficioVigente } from './beneficio'
import { IMAGEN, accionGuardar, archivoQrSocio, esIOS, imagenQrSocio } from './guardarQr'
import { leerEncargado, textosEncargado } from './encargado'

let idioma: Idioma = idiomaInicial()
let t = TEXTOS[idioma]
const app = document.getElementById('app') as HTMLElement
const aviso = document.getElementById('aviso') as HTMLElement

// ── DOM mínimo ───────────────────────────────────────────────────────────────
type Hijo = Node | string | null | undefined | false
function h(tag: string, attrs: Record<string, string | boolean | ((e: Event) => void)> = {}, ...hijos: Hijo[]): HTMLElement {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (typeof v === 'function') el.addEventListener(k.slice(2), v)
    else if (v === true) el.setAttribute(k, '')
    else if (v !== false) el.setAttribute(k, v)
  }
  for (const c of hijos) if (c !== null && c !== undefined && c !== false) el.append(c)
  return el
}
function pintar(...nodos: Hijo[]) {
  app.replaceChildren(...(nodos.filter(Boolean) as Node[]))
  app.focus({ preventScroll: true })
}
const avisoEl = (tono: 'ok' | 'err', txt: string) => h('p', { class: `aviso ${tono}`, role: tono === 'err' ? 'alert' : 'status' }, txt)
function anunciar(txt: string) { aviso.textContent = txt }

// ── API ──────────────────────────────────────────────────────────────────────
type Res<T> = { ok: true; data: T } | { ok: false; error: string }
async function api<T>(path: string, init?: RequestInit): Promise<Res<T>> {
  try {
    const r = await fetch(`/api/${path}`, { ...init, headers: { 'Content-Type': 'application/json' } })
    const j = await r.json().catch(() => ({}))
    return r.ok ? { ok: true, data: j.data as T } : { ok: false, error: j.error || 'servicio' }
  } catch {
    return { ok: false, error: 'red' }
  }
}
const msgError = (e: string) =>
  ({ referente_invalido: t.ref_invalido, cupon_invalido: t.cupon_invalido, portal_invalido: t.portal_invalido,
     tope_referente: t.tope_ref, demasiados_pedidos: t.demasiados, red: t.red, tope_canje: t.tope_canje,
     sin_saldo_canje: t.sin_saldo_canje, tope_altas: t.tope_altas, verificacion: t.alta_verificacion,
     datos_invalidos: t.alta_falta, elegir_local: t.alta_local_falta, local_no_disponible: t.local_no_disponible,
     equipo_sin_canje: t.equipo_sin_canje, cumple_ya_cargado: t.cumple_ya_cargado } as Record<string, string>)[e] ?? t.servicio

// ── Formatos ─────────────────────────────────────────────────────────────────
const fecha = (iso: string, conHora = true) =>
  new Intl.DateTimeFormat(idioma === 'es' ? 'es-CR' : 'en-US', {
    day: 'numeric', month: 'long', ...(conHora ? { hour: 'numeric', minute: '2-digit' } : { year: 'numeric' }),
    timeZone: 'America/Costa_Rica',
  }).format(new Date(iso))
const num = (n: number) => new Intl.NumberFormat(idioma === 'es' ? 'es-CR' : 'en-US', { maximumFractionDigits: 1 }).format(n)
/** ₡ con separador de miles fijo, igual que el pase: «₡36.000» (ES) / «₡36,000» (EN). */
const colones = (n: number) => '₡' + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, idioma === 'es' ? '.' : ',')

async function qr(texto: string, etiqueta: string, ancho = 560, margin = 2): Promise<HTMLCanvasElement> {
  const { toCanvas } = await import('qrcode')
  const c = document.createElement('canvas')
  c.setAttribute('role', 'img'); c.setAttribute('aria-label', etiqueta)
  await toCanvas(c, texto, { width: ancho, margin, errorCorrectionLevel: 'M', color: { dark: '#0d0d0d', light: '#ffffff' } })
  // qrcode fija width/height en línea y pisa el CSS: se quitan para que el QR entre en la pantalla.
  c.style.removeProperty('width'); c.style.removeProperty('height')
  return c
}

// ── Almacenamiento local (con try/catch: modo privado, storage bloqueado) ───
interface CuponGuardado { codigo: string; vence_en: string }
const claveRef = (ref: string) => `club.cupon.${ref}`
function leerCupon(ref: string): CuponGuardado | null {
  try {
    const v = JSON.parse(localStorage.getItem(claveRef(ref)) || 'null')
    return v && typeof v.codigo === 'string' && typeof v.vence_en === 'string' ? v : null
  } catch { return null }
}
function guardarCupon(ref: string, c: CuponGuardado) { try { localStorage.setItem(claveRef(ref), JSON.stringify(c)) } catch { /* nada */ } }
function borrarCupon(ref: string) { try { localStorage.removeItem(claveRef(ref)) } catch { /* nada */ } }
const optinHecho = (c: string) => { try { return localStorage.getItem(`club.optin.${c}`) === '1' } catch { return false } }
const marcarOptin = (c: string) => { try { localStorage.setItem(`club.optin.${c}`, '1') } catch { /* nada */ } }

// ── Vistas ───────────────────────────────────────────────────────────────────
interface LocalPub { id: string; nombre: string; direccion: string | null; mapa: string | null
  /** mig 180: link de reservas (OpenTable) del local del cupón, tal cual; null si el local no tiene */
  reserva?: string | null }
interface CuponVer { estado: 'vigente' | 'usado' | 'vencido'; vence_en: string; referente: string | null; local?: LocalPub | null
  /** 158: link de reseña de Google del local, solo con el cupón usado hace menos de 7 días */
  resena?: string | null }

async function vistaCupon(codigo: string, venceEn: string, referente: string | null, titulo = true, local: LocalPub | null = null) {
  const canvas = await qr(urlCupon(codigo), `QR ${codigo}`)
  pintar(
    titulo && h('h1', {}, t.titulo_r),
    titulo && h('p', { class: 'sub' }, t.sub_r(referente)),
    h('section', { class: 'tarjeta cupon', 'aria-label': t.cupon_titulo },
      h('p', { class: 'etq' }, t.cupon_titulo),
      canvas,
      h('p', { class: 'codigo' }, codigo.replace(/(.{5})/, '$1 ')),
      h('p', {}, h('strong', {}, t.vale_hasta(fecha(venceEn)))),
      h('p', {}, t.un_uso),
      // LC-ML: el local del cupón viene de la base; sin señal, solo la marca
      h('p', { class: 'local' }, [local?.nombre ? `${LOCAL.nombre} · ${local.nombre}` : LOCAL.nombre, local?.direccion].filter(Boolean).join(' · '),
        local?.mapa?.startsWith('https://') ? ' · ' : '',
        local?.mapa?.startsWith('https://') ? h('a', { href: local.mapa, target: '_blank', rel: 'noopener' }, t.ver_mapa) : ''),
      // 180: «Reservar una mesa» con el OpenTable del local del cupón (Club → Locales); sin link, no aparece
      botonReservaCupon(local, t.reservar_titulo) ?? ''),
    optinHecho(codigo) ? avisoEl('ok', t.optin_gracias) : formOptin(codigo),
  )
  // 158: mientras el cupón está vigente y la página abierta, se fija cada ~20 s (máx. 10 min) si la caja ya lo usó
  pararSondeo?.()
  pararSondeo = sondearCupon<CuponVer>({
    consultar: async () => { const r = await api<CuponVer>(rutaSondeo(codigo)); return r.ok ? r.data : null },
    alCambiar: c => { pararSondeo = null; trasUso(codigo, c) },
    visible: () => document.visibilityState !== 'hidden',
  })
}

let pararSondeo: (() => void) | null = null

/** 158: el cupón ya no está vigente: agradecimiento con la reseña (usado < 7 días y local con link) o el aviso corto. */
function trasUso(codigo: string, c: CuponVer) {
  const v = vistaDelCupon(c)
  if (v === 'gracias') { vistaGracias(codigo, c.resena as string, c.local ?? null); anunciar(t.resena_txt); return }
  pintar(h('h1', {}, t.cupon_titulo), avisoEl('err', v === 'usado' ? t.cupon_usado : t.cupon_vencido))
}

/** 158 · «Gracias por su visita» + «Escribir una reseña en Google». Sin pedir datos; el clic se marca en el cupón (sin datos
 * personales) y la reseña se abre en Google. Se le muestra a todos: sin premio y sin filtrar por satisfacción. */
function vistaGracias(codigo: string, resena: string, local: LocalPub | null) {
  if (!esUrlResena(resena)) return pintar(h('h1', {}, t.cupon_titulo), avisoEl('ok', t.cupon_usado))
  const boton = h('a', { class: 'btn', href: resena, target: '_blank', rel: 'noopener noreferrer' }, t.resena_boton)
  // sin esperar la respuesta: el link se abre igual aunque la marca no llegue (sin señal, tope o error)
  boton.addEventListener('click', () => marcarClicResena(codigo))
  pintar(
    h('h1', {}, local?.nombre ? `${LOCAL.nombre} · ${local.nombre}` : LOCAL.nombre),
    h('section', { class: 'tarjeta', 'aria-label': t.resena_boton },
      h('p', {}, t.resena_txt),
      boton),
  )
}

function formOptin(codigo: string): HTMLElement {
  const err = h('div')
  const nombre = h('input', { type: 'text', id: 'o-nombre', autocomplete: 'given-name', maxlength: '80' }) as HTMLInputElement
  const wa = h('input', { type: 'tel', id: 'o-wa', autocomplete: 'tel', inputmode: 'tel', maxlength: '32' }) as HTMLInputElement
  const em = h('input', { type: 'email', id: 'o-em', autocomplete: 'email', maxlength: '254' }) as HTMLInputElement
  const ok = h('input', { type: 'checkbox', id: 'o-ok' }) as HTMLInputElement
  const enviar = h('button', { type: 'submit', class: 'btn sec' }, t.optin_enviar) as HTMLButtonElement
  const form = h('form', {
    onsubmit: async (e: Event) => {
      e.preventDefault()
      err.replaceChildren()
      if (!ok.checked || (!wa.value.trim() && !em.value.trim())) { err.append(avisoEl('err', t.optin_falta)); return }
      enviar.disabled = true
      const r = await api<{ ok: boolean; baja?: string }>(`cupon/${codigo}/contacto`, { method: 'POST',
        body: JSON.stringify({ contacto: { nombre: nombre.value, whatsapp: wa.value, email: em.value, optin: true, acepto: AVISO_PRIVACIDAD_VERSION } }) })
      enviar.disabled = false
      if (r.ok) {
        marcarOptin(codigo)
        // Grok 182: la base devuelve la llave de baja UNA sola vez; se muestra acá para que la guarde
        const baja = typeof r.data?.baja === 'string' && /^[0-9a-f]{32}$/.test(r.data.baja) ? `${CLUB_BASE_URL}/b/${r.data.baja}` : null
        form.replaceWith(h('div', {}, avisoEl('ok', t.optin_gracias),
          baja ? h('p', { class: 'sub' }, t.optin_baja_link, ' ', h('a', { href: baja, rel: 'noreferrer' }, baja)) : ''))
        anunciar(t.optin_gracias)
      }
      else err.append(avisoEl('err', r.error === 'datos_invalidos' ? t.optin_falta : msgError(r.error)))
    },
  },
    h('label', { for: 'o-nombre' }, t.optin_nombre), nombre,
    h('label', { for: 'o-wa' }, t.optin_whatsapp), wa,
    h('label', { for: 'o-em' }, t.optin_email), em,
    avisoCorto(),
    h('label', { class: 'check', for: 'o-ok' }, ok, h('span', {}, t.optin_acepto)),
    err, enviar)
  return h('details', { class: 'tarjeta' }, h('summary', {}, t.optin_titulo), form)
}

/** LC-PRIV (Grok 63): el aviso corto del turista, con link al aviso v1 completo. 136: la baja ya no va con el código del
 * cupón; cada mensaje de ofertas trae su propio link de baja. */
function avisoCorto(): HTMLElement {
  return h('div', { class: 'aviso-priv corto' },
    h('p', {}, t.optin_aviso),
    h('p', { class: 'sub' },
      h('a', { href: '/privacidad', target: '_blank', rel: 'noopener' }, `${t.optin_aviso_completo} (${AVISO_PRIVACIDAD_VERSION})`),
      ' · ', t.optin_baja_en_mensajes))
}

function paginaPrivacidad() {
  pintar(h('h1', {}, t.priv_titulo),
    h('section', { class: 'tarjeta aviso-priv' }, ...t.alta_aviso.split('\n').map((p) => h('p', {}, p)),
      h('p', { class: 'sub' }, `(${AVISO_PRIVACIDAD_VERSION})`)))
}

/** LC-PRIV (Grok 63) + 136: baja del turista: /b/{llave de baja, 32 hex}. 183 (10-nov): la llave se manda en el CUERPO del
 * POST y se saca de la barra de direcciones apenas carga la página (queda solo en memoria); /b/* va con no-referrer. */
function paginaBajaTurista(llave: string) {
  const tok = llave.toLowerCase()
  if (/^\/b\/./.test(location.pathname)) history.replaceState(null, '', '/b/')
  if (!/^[0-9a-f]{32}$/.test(tok)) return pintar(h('h1', {}, t.baja_t_titulo), avisoEl('err', t.baja_t_invalida))
  const err = h('div')
  const boton = h('button', { type: 'button', class: 'btn sec' }, t.baja_t_boton) as HTMLButtonElement
  boton.addEventListener('click', async () => {
    boton.disabled = true; err.replaceChildren()
    const r = await api<boolean>('baja', { method: 'POST', body: JSON.stringify({ llave: tok }) })
    if (r.ok) { boton.replaceWith(avisoEl('ok', t.baja_t_listo)); anunciar(t.baja_t_listo); return }
    boton.disabled = false; err.append(avisoEl('err', msgError(r.error)))
  })
  pintar(h('h1', {}, t.baja_t_titulo), h('p', { class: 'sub' }, t.baja_t_txt), err, boton)
}

async function paginaReferente(ref: string) {
  const guardado = leerCupon(ref)
  // 158: el cupón guardado se consulta aunque ya haya pasado su fecha: si se usó hace < 7 días, toca el agradecimiento
  if (guardado) {
    const r = await api<CuponVer>(`cupon/${guardado.codigo}`)
    if (r.ok && r.data.estado === 'vigente') return vistaCupon(guardado.codigo, r.data.vence_en, r.data.referente, true, r.data.local ?? null)
    if (r.ok && vistaDelCupon(r.data) === 'gracias') return vistaGracias(guardado.codigo, r.data.resena as string, r.data.local ?? null)   // 158
    if (!r.ok && r.error === 'red' && new Date(guardado.vence_en) > new Date()) return vistaCupon(guardado.codigo, guardado.vence_en, null)   // sin señal: el guardado sirve igual
    borrarCupon(ref)
  }
  const err = h('div')
  const boton = h('button', { type: 'button', class: 'btn' }, t.obtener) as HTMLButtonElement
  // Grok 24: Turnstile también al crear el cupón (como en el alta). El script se carga solo si hay que pedir uno.
  const caja = h('div', { class: 'turnstile' })
  let token = ''
  const widget: { id?: string; ts?: TurnstileApi | null } = {}
  boton.addEventListener('click', async () => {
    err.replaceChildren()
    if (!token) { err.append(avisoEl('err', widget.ts === null ? t.alta_verificacion : t.cupon_verifica)); return }
    boton.disabled = true; boton.textContent = t.obteniendo
    const r = await api<Array<{ codigo: string; vence_en: string }>>('cupon', { method: 'POST', body: JSON.stringify({ referente: ref, turnstile: token }) })
    token = ''; widget.ts?.reset(widget.id)
    if (r.ok && r.data?.[0]) {
      const c = r.data[0]
      guardarCupon(ref, c)
      const v = await api<CuponVer>(`cupon/${c.codigo}`)
      await vistaCupon(c.codigo, c.vence_en, v.ok ? v.data.referente : null, true, v.ok ? v.data.local ?? null : null)
      anunciar(t.cupon_titulo)
      return
    }
    boton.disabled = false; boton.textContent = r.ok ? t.obtener : t.reintentar
    const e = r.ok ? 'servicio' : r.error
    err.append(avisoEl('err', msgError(e)))
    if (e === 'referente_invalido') boton.remove()
  })
  pintar(h('h1', {}, t.titulo_r), h('p', { class: 'sub' }, t.sub_r(null)), caja, err, boton)
  widget.ts = await cargarTurnstile()
  if (!widget.ts) { err.append(avisoEl('err', t.alta_verificacion)); return }
  widget.id = widget.ts.render(caja, { sitekey: TURNSTILE_SITEKEY, language: idioma,
    callback: (v: string) => { token = v }, 'expired-callback': () => { token = '' }, 'error-callback': () => { token = '' } })
}

async function paginaCupon(codigo: string) {
  const r = await api<CuponVer>(`cupon/${codigo}`)
  if (!r.ok) return pintar(h('h1', {}, t.cupon_titulo), avisoEl('err', msgError(r.error)))
  if (r.data.estado === 'vigente') return vistaCupon(codigo, r.data.vence_en, r.data.referente, false, r.data.local ?? null)
  trasUso(codigo, r.data)   // 158: usado hace < 7 días → «Gracias por su visita» con la reseña; si no, el aviso de siempre
}

interface Portal {
  nombre: string; codigo: string; personas: number; creditos: number; personas_proximo_credito: number
  /** (08-nov noche) «vencen a los N meses sin actividad» */
  vencimiento_meses?: number
  /** (08-nov) créditos y colones juntos, como el pase y la caja */
  valor_credito_crc?: number
  anfitrion?: boolean
  /** (mig 182) el OpenTable del local del anfitrión, para todo anfitrión (sea socio o no); null sin link. Se usa primero. */
  reserva_url?: string | null
  /** (mig 278) el nombre del negocio del anfitrión, para la tarjeta QR; null sin negocio (y sin la 278, no viene) */
  negocio?: string | null
  socio?: {
    estado: 'pendiente' | 'activo'; desde: string; codigo_socio: string | null; beneficio: string | null; visitas_mes: number | null
    cortesias: Array<{ sorpresa: boolean; cantidad: number; motivo: string; vence_en: string | null }> | null
    /** mig 179: el link de reserva (OpenTable) del local del socio, tal cual; null si el local no tiene */
    reserva_url?: string | null
    /** las promociones vigentes ahora para sus roles (A3); de acá sale «Su beneficio hoy» (beneficio.ts) */
    promociones?: unknown
  } | null
  /** 167: reseña de Google cada N visitas (la base decide si toca y de qué local); null si no toca */
  resena?: ResenaSocio | null
  movimientos: Array<{ tipo: string; personas: number; creditos: number | null; fecha: string }>
  /** D7 A (mig 157): cuenta del equipo → personas registradas, sin créditos ni «Canjear». */
  equipo?: boolean; personas_registradas?: number | null; personas_registradas_mes?: number | null
}

// R-01: código de canje de un solo uso (10 min). El QR del portal (/r/) ya no sirve para canjear.
let reloj: ReturnType<typeof setInterval> | null = null
function pararReloj() { if (reloj) { clearInterval(reloj); reloj = null } }

// Mig 283 (ronda 2): el encargado genera con la misma sección el código /k/ para la invitación grupal del equipo
// (`ruta` = 'invitacion-codigo', con sus textos); la caja lo escanea igual que el de un canje.
interface OpcionesCanje { ruta: string; titulo: string; txt: string; boton: string }
function seccionCanje(token: string, via: 'portal' | 'pase' = 'portal', o: OpcionesCanje = { ruta: 'canje', titulo: t.canje_titulo, txt: t.canje_txt, boton: t.canje_boton }): HTMLElement {
  const sec = h('section', { class: 'tarjeta canje', 'aria-label': o.titulo })
  const inicial = () => {
    pararReloj()
    const err = h('div')
    const boton = h('button', { type: 'button', class: 'btn' }, o.boton) as HTMLButtonElement
    boton.addEventListener('click', async () => {
      boton.disabled = true; boton.textContent = t.canje_generando; err.replaceChildren()
      const r = await api<Array<{ codigo: string; vence_en: string }>>(`${via}/${token}/${o.ruta}`, { method: 'POST' })
      if (r.ok && r.data?.[0]) return mostrar(r.data[0].codigo, r.data[0].vence_en)
      boton.disabled = false; boton.textContent = o.boton
      err.append(avisoEl('err', msgError(r.ok ? 'servicio' : r.error)))
    })
    sec.replaceChildren(h('h2', {}, o.titulo), h('p', {}, o.txt), err, boton)
  }
  const mostrar = async (codigo: string, venceEn: string) => {
    const canvas = await qr(urlCanje(codigo), `QR ${codigo}`)
    const cuenta = h('p', { class: 'cuenta', role: 'timer', 'aria-live': 'off' })
    const otro = h('button', { type: 'button', class: 'btn sec' }, t.canje_otro)
    otro.addEventListener('click', () => { inicial(); (sec.querySelector('button') as HTMLButtonElement | null)?.click() })
    const fin = new Date(venceEn).getTime()
    const tic = () => {
      const s = Math.max(0, Math.round((fin - Date.now()) / 1000))
      if (s === 0) {
        pararReloj()
        canvas.remove(); codigoEl.remove()
        cuenta.replaceWith(avisoEl('err', t.canje_vencido)); anunciar(t.canje_vencido)
        return
      }
      cuenta.textContent = t.canje_vence(`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`)
    }
    const codigoEl = h('p', { class: 'codigo', style: 'text-align:center' }, codigo)
    sec.replaceChildren(h('h2', {}, t.canje_qr), canvas, codigoEl, cuenta, h('p', { class: 'sub' }, t.canje_privado), otro)
    pararReloj(); tic(); reloj = setInterval(tic, 1000)
    anunciar(t.canje_qr)
  }
  inicial()
  return sec
}

/**
 * (Piloto, del #117; puesta al día 16-nov) El link del anfitrión para WhatsApp (check-in de Airbnb): lo MISMO que codifica
 * su QR (`/r/<código>`), nunca el link de este portal. «Copiar link» y un botón de WhatsApp por idioma del huésped.
 */
function seccionLink(codigo: string, locales: LocalPub[] | null): HTMLElement[] {
  const link = linkAnfitrion(CLUB_BASE_URL, codigo)
  if (!link) return []
  const lugar = lugarDelMensaje(locales)
  const campo = h('input', { type: 'text', id: 'p-link', class: 'link', readonly: true, value: link, 'aria-label': t.portal_link }) as HTMLInputElement
  campo.addEventListener('focus', () => campo.select())
  const estado = h('p', { class: 'sub', role: 'status' })
  const copiar = h('button', { type: 'button', class: 'btn sec' }, t.copiar_link)
  copiar.addEventListener('click', async () => {
    let ok = false
    try { await navigator.clipboard.writeText(link); ok = true } catch { /* sin permiso o sin API: se selecciona el campo */ }
    if (!ok) { campo.focus(); campo.select() }
    estado.textContent = ok ? t.link_copiado : t.link_no_copiado
    anunciar(estado.textContent)
  })
  const wa = (idiomaMsj: 'es' | 'en', rotulo: string) => h('a', { class: 'btn sec', target: '_blank', rel: 'noopener noreferrer',
    href: urlWhatsapp(mensajeWhatsapp(idiomaMsj, LOCAL.nombre, lugar, link)) }, rotulo)
  return [
    h('h3', {}, t.portal_link),
    h('p', { class: 'sub' }, t.portal_link_ayuda),
    campo,
    h('div', { class: 'fila' }, copiar),
    h('div', { class: 'fila' }, wa('es', t.whatsapp_es), wa('en', t.whatsapp_en)),
    estado,
  ]
}

/**
 * IDEA A-008 (18-dic): «Su tarjeta para los huéspedes». La tarjeta de Satori con el MISMO QR de arriba (`urlReferente`):
 * «Descargar para imprimir» (PDF A5) y «Compartir por WhatsApp» (imagen 1080×1920; ver tarjetaCompartir.ts). El nombre
 * grande es el del negocio del anfitrión (mig 278, el mismo de la ficha del manager); sin negocio, o sin la 278, el de la
 * persona. El pie nombra el local solo con uno encendido (LC-ML). La imagen se prepara a pedido (`prepararAlVer`): no al
 * abrir el portal, sino cuando la sección se ve o al apoyar el dedo en «Compartir», para poder compartirla dentro del
 * toque (iOS). En la computadora (sin compartir archivos) no se prepara nunca: va a wa.me con el texto.
 */
function seccionTarjeta(p: Portal, locales: LocalPub[] | null): HTMLElement {
  const lugar = lugarDelMensaje(locales)
  const link = urlReferente(p.codigo)
  const datos = { negocio: nombreTarjeta(p), codigo: p.codigo, url: link, lugar }
  const estado = h('p', { class: 'sub', role: 'status' })
  const decir = (txt: string) => { estado.textContent = txt; anunciar(txt) }
  let png: File | null = null
  let preparando: Promise<File> | null = null
  // la plantilla (y qrcode) se cargan aparte, recién cuando hacen falta
  const tarjeta = () => import('./tarjetaReferente')
  const prepararPng = () => (preparando ??= tarjeta()
    .then(async m => (png = new File([await m.tarjetaPng(datos)], m.archivoTarjeta(p.codigo, 'png'), { type: 'image/png' })))
    .catch(e => { preparando = null; throw e }))
  const prepararCallado = () => { void prepararPng().catch(() => { /* se reintenta al tocar */ }) }
  const imprimir = h('button', { type: 'button', class: 'btn' }, t.tarjeta_imprimir) as HTMLButtonElement
  imprimir.addEventListener('click', async () => {
    imprimir.disabled = true; decir(t.tarjeta_generando)
    try {
      const m = await tarjeta()
      m.bajarArchivo(await m.tarjetaPdf(datos), m.archivoTarjeta(p.codigo, 'pdf')); decir(t.tarjeta_descargada)
    }
    catch { decir(t.tarjeta_error) }
    finally { imprimir.disabled = false }
  })
  const compartir = h('button', { type: 'button', class: 'btn sec' }, t.tarjeta_compartir) as HTMLButtonElement
  compartir.addEventListener('click', async () => {
    // todo lo que abre algo va primero, sin esperar: el navegador solo lo permite dentro del toque
    const accion = accionCompartirTarjeta(navigator, png, mensajeWhatsapp(idioma, LOCAL.nombre, lugar, link))
    if (accion.tipo === 'whatsapp') { window.open(accion.url, '_blank', 'noopener'); return }
    if (accion.tipo === 'archivo') {
      try { await navigator.share(accion.datos) }
      catch (e) { if ((e as { name?: string })?.name !== 'AbortError') decir(t.tarjeta_error) }
      return
    }
    compartir.disabled = true; decir(t.tarjeta_generando)
    try { await prepararPng(); decir(t.tarjeta_otra_vez) }
    catch { decir(t.tarjeta_error) }
    finally { compartir.disabled = false }
  })
  const seccion = h('section', { class: 'tarjeta', id: 'tarjeta', 'aria-label': t.tarjeta_titulo },
    h('h2', {}, t.tarjeta_titulo),
    h('p', {}, t.tarjeta_txt),
    h('div', { class: 'fila' }, imprimir, compartir),
    estado)
  // solo donde se comparte la imagen (celular): a pedido, nunca al abrir
  if (comparteImagenes(navigator)) {
    compartir.addEventListener('pointerdown', prepararCallado, { once: true })
    prepararAlVer(seccion, prepararCallado, window as unknown as EntornoDiferido)
  }
  return seccion
}

/** (16-nov) «Reservar una mesa» en la pestaña del anfitrión: el OpenTable de su local con la campaña `referente`; sin link, nada. */
function tarjetaReservaAnfitrion(p: Portal): HTMLElement | null {
  const tarjeta = tarjetaReservar({ titulo: t.reservar_titulo, txt: t.reservar_anfitrion_txt, boton: t.reservar_boton, abrir: t.reservar_abrir,
    falla: t.reservar_falla, marco: t.reservar_marco }, urlReservaAnfitrion(p), null)
  return tarjeta ? h('section', { class: 'tarjeta' }, tarjeta) : null
}

async function paginaPortal(token: string) {
  // los locales encendidos, solo para nombrar el lugar en el mensaje de WhatsApp (LC-ML); si falla, sin lugar
  const [r, locs] = await Promise.all([api<Portal>(`portal/${token}`), api<LocalPub[]>('locales')])
  if (!r.ok) return pintar(h('h1', {}, t.inicio), avisoEl('err', msgError(r.error)))
  const p = r.data
  const canvas = await qr(urlReferente(p.codigo), `QR ${p.codigo}`)
  const compartir = h('button', { type: 'button', class: 'btn sec' }, t.compartir)
  compartir.addEventListener('click', () => canvas.toBlob(async b => {
    if (!b) return
    const f = new File([b], `satori-${p.codigo}.png`, { type: 'image/png' })
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean }
    try {
      if (nav.canShare?.({ files: [f] })) await navigator.share({ files: [f], title: 'Satori', url: urlReferente(p.codigo) })
      else if (navigator.share) await navigator.share({ title: 'Satori', url: urlReferente(p.codigo) })
      else descargar.click()
    } catch { /* cancelado */ }
  }, 'image/png'))
  const descargar = h('a', { class: 'btn sec', href: canvas.toDataURL('image/png'), download: `satori-${p.codigo}.png` }, t.descargar)
  const esAnfitrion = p.anfitrion !== false
  const modo = modoPortal(p)   // D7 A (mig 157): el equipo ve personas registradas; nunca «Canjear»
  const saldo = modo.equipo
    ? h('section', { class: 'tarjeta' },
        h('h2', {}, t.equipo_titulo),
        h('p', {}, h('strong', {}, t.equipo_mes(Number(p.personas_registradas_mes ?? 0)))),
        h('p', { class: 'sub' }, t.equipo_total(Number(p.personas_registradas ?? 0))))
    : h('section', { class: 'tarjeta' },
        h('p', { class: 'saldo' }, h('span', { class: 'num' }, num(p.creditos)),
          h('span', {}, (p.creditos === 1 ? t.portal_creditos_uno : t.portal_creditos) + (p.valor_credito_crc ? ` · ${colones(p.creditos * p.valor_credito_crc)}` : ''))),
        h('p', { class: 'sub' }, t.portal_personas(p.personas)),
        h('p', {}, h('strong', {}, t.portal_faltan(p.personas_proximo_credito))),
        p.vencimiento_meses ? h('p', { class: 'sub' }, t.portal_vence(p.vencimiento_meses)) : null)
  const anfitrion: HTMLElement[] = !esAnfitrion ? [] : [
    saldo,
    ...(modo.canje ? [seccionCanje(token)] : []),
    h('section', { class: 'tarjeta portal-qr' },
      h('h2', {}, t.portal_qr), canvas, h('p', { class: 'codigo', style: 'text-align:center' }, p.codigo),
      h('p', {}, modo.equipo ? t.equipo_indicaciones : t.portal_indicaciones),
      h('div', { class: 'fila' }, compartir, descargar),
      ...seccionLink(p.codigo, locs.ok && Array.isArray(locs.data) ? locs.data : null),
    ),
    seccionTarjeta(p, locs.ok && Array.isArray(locs.data) ? locs.data : null),
    ...[tarjetaReservaAnfitrion(p)].filter((x): x is HTMLElement => !!x),
    h('section', { class: 'tarjeta' },
      h('h2', {}, t.historial),
      p.movimientos.length === 0 ? h('p', { class: 'sub' }, t.sin_movimientos) :
        h('ul', { class: 'movs' }, ...p.movimientos.map(m => h('li', {},
          h('span', {}, h('span', {}, t.mov[m.tipo] ?? m.tipo), h('br'), h('span', { class: 'f' }, fecha(m.fecha, false))),
          h('span', { class: m.personas > 0 ? 'mas' : 'menos' },
            // el canje se muestra en créditos (lo que el referente canjeó); el resto, en personas
            m.tipo === 'canje' && m.creditos != null ? t.canje_creditos(num(Number(m.creditos)), Number(m.creditos))
              : `${m.personas > 0 ? '+' : '−'}${Math.abs(m.personas)}`)))),
    ),
  ]
  pintar(
    h('h1', {}, t.portal_hola(p.nombre)),
    botonWalletApple(token),    // 28-dic: solo en iPhone y con Apple encendido en su local; si no, nada
    botonWallet(token, !!p.socio),   // B2: un pase por persona (socio y/o anfitrión)
    p.socio?.codigo_socio ? seccionGuardarQr(p.socio.codigo_socio) : null,   // E8: a la vista sin bajar; con Wallet, segundo
    seccionEncargado(token),    // mig 283: si es encargado de algún negocio, una sección por negocio (si no, nada)
    ...pestanas(p.socio ? [tarjetaResena(token, p), seccionSocio(token, p.socio)].filter((x): x is HTMLElement => !!x) : [], anfitrion),
    botonActualizarPase(token),   // E8: al final, ya no compite con los botones principales
  )
}

/**
 * E8 (22-dic) · «Guardar mi QR»: el socio se queda con su QR aunque cierre la página (guardarQr.ts). La imagen se prepara al
 * dibujar el botón (es solo un QR y texto) para poder compartirla DENTRO del toque, que es lo que exige iOS.
 */
function seccionGuardarQr(codigo: string): HTMLElement {
  const x = t   // el idioma con el que se dibujó
  const estado = h('p', { class: 'sub', role: 'status' })
  const vista = h('div', { class: 'qr-imagen' })
  const decir = (txt: string) => { estado.textContent = txt; anunciar(txt) }
  let lista: { archivo: File; src: string } | null = null
  const preparar = async () => {
    if (lista) return lista
    const c = await imagenQrSocio(await qr(urlSocio(codigo), `QR ${codigo}`, IMAGEN.qr, IMAGEN.margen), codigo, { titulo: x.qr_img_titulo, uso: x.qr_img_uso })
    const b = await new Promise<Blob>((ok, mal) => c.toBlob(v => (v ? ok(v) : mal(new Error('sin imagen'))), 'image/png'))
    return (lista = { archivo: new File([b], archivoQrSocio(codigo), { type: 'image/png' }), src: c.toDataURL('image/png') })
  }
  const mostrar = (src: string, txt: string) => {
    vista.replaceChildren(h('img', { src, alt: `${x.qr_img_titulo}: ${codigo}`, width: String(IMAGEN.ancho), height: String(IMAGEN.alto) }))
    decir(txt)
  }
  const boton = h('button', { type: 'button', class: WALLET_GOOGLE_ACTIVO ? 'btn sec' : 'btn' }, x.qr_guardar) as HTMLButtonElement
  boton.addEventListener('click', async () => {
    boton.disabled = true
    try {
      const { archivo, src } = lista ?? await preparar()
      const accion = accionGuardar(navigator)
      if (accion === 'descargar') {
        mostrar(src, x.qr_guardar_listo)
        // si la descarga no arranca, la imagen ya está a la vista con qué hacer
        try { (await import('./tarjetaReferente')).bajarArchivo(archivo, archivo.name) } catch { /* nada */ }
      } else if (accion === 'mostrar') mostrar(src, x.qr_guardar_presione)
      else {
        try { await navigator.share({ files: [archivo] }) }
        catch (e) { if ((e as { name?: string })?.name !== 'AbortError') mostrar(src, x.qr_guardar_presione) }
      }
    } catch { await sinImagen() }
    finally { boton.disabled = false }
  })
  // sin la imagen: el QR solo, a la vista, para una captura; si ni eso sale, el código (la caja lo escribe a mano) y reintentar
  const sinImagen = async () => {
    const cod = h('p', { class: 'codigo' }, codigo)
    try { vista.replaceChildren(await qr(urlSocio(codigo), `QR ${codigo}`), cod); decir(x.qr_guardar_captura) }
    catch { vista.replaceChildren(cod); decir(x.qr_guardar_error) }
  }
  void preparar().catch(() => { /* se reintenta al tocar */ })
  return h('div', { class: 'guardar-qr' }, boton,
    h('p', { class: 'sub' }, x.qr_guardar_txt, esIOS(navigator) && accionGuardar(navigator) === 'compartir' ? ` ${x.qr_guardar_ios}` : ''),
    estado, vista)
}

// ── Mig 283: el portal del ENCARGADO de un negocio ──
// Se pide aparte (GET /api/portal/:token/encargado); si falla o no es encargado de nada, no se muestra nada. Una sección
// por negocio a su cargo: avance hacia la meta del mes, el ranking del equipo (nombre de pila y tarjetas; nunca datos de
// clientes), lo ganado (invitaciones y sorpresas) y dónde está su QR.
function seccionEncargado(token: string): HTMLElement {
  const caja = h('div', { class: 'encargado' })
  void api<unknown>(`portal/${token}/encargado`).then(r => {
    const secciones = r.ok ? leerEncargado(r.data) : []
    caja.replaceChildren(...secciones.map(s => {
      const x = textosEncargado(s, t, iso => fecha(iso, false))
      const barra = h('div', { class: 'avance-barra', role: 'img', 'aria-label': x.avance },
        ...Array.from({ length: s.meta }, (_, i) => h('span', { class: i < x.llenos ? 'lleno' : '' })))
      return h('section', { class: 'tarjeta', 'aria-label': x.titulo },
        h('h2', {}, x.titulo),
        h('p', { class: 'sub' }, t.enc_rol),
        h('div', { class: 'avance' + (s.tarjetas >= s.meta ? ' ganada' : '') },
          h('p', {}, h('strong', {}, x.avance)), barra, h('p', {}, x.meta), h('p', { class: 'sub' }, t.enc_meta_txt)),
        h('h3', {}, t.enc_ranking),
        s.equipo.length === 0 ? h('p', { class: 'sub' }, t.enc_sin_equipo)
          : h('ol', { class: 'ranking-equipo' }, ...s.equipo.map(m => h('li', {}, h('span', {}, m.nombre), ' · ', h('strong', {}, t.enc_tarjetas(m.tarjetas))))),
        h('h3', {}, t.enc_ganado),
        x.ganado.length === 0 ? h('p', { class: 'sub' }, t.enc_nada) : h('ul', {}, ...x.ganado.map(g => h('li', {}, g))),
        // ronda 2: con una invitación disponible, el código /k/ para la caja (el mismo mecanismo que «Canjear»)
        ...(s.invitaciones.some(i => i.estado === 'disponible')
          ? [seccionCanje(token, 'portal', { ruta: 'invitacion-codigo', titulo: t.enc_codigo_titulo, txt: t.enc_codigo_txt, boton: t.enc_codigo_boton })]
          : []))
    }))
  })
  return caja
}

// ── B2: «Agregar a Google Wallet» (apagado por flag hasta desplegar el Edge) ──
function botonWallet(token: string, principal = false): HTMLElement | null {
  if (!WALLET_GOOGLE_ACTIVO || !/^[0-9a-f]{64}$/.test(token)) return null
  const err = h('div')
  const b = h('button', { type: 'button', class: principal ? 'btn' : 'btn sec' }, t.wallet_boton) as HTMLButtonElement
  b.addEventListener('click', async () => {
    b.disabled = true; b.textContent = t.wallet_generando; err.replaceChildren()
    const r = await api<{ url: string }>(`portal/${token}/wallet`, { method: 'POST' })
    if (r.ok && r.data?.url?.startsWith('https://pay.google.com/gp/v/save/')) { location.href = r.data.url; return }
    b.disabled = false; b.textContent = t.wallet_boton
    err.append(avisoEl('err', r.ok ? t.wallet_error : r.error === 'servicio' || r.error === 'servicio_no_disponible' ? t.wallet_error : msgError(r.error)))
  })
  return h('div', { class: 'wallet' }, b, err)
}

/**
 * (28-dic) «Agregar a Apple Wallet». Solo en iPhone, y recién cuando el servidor dice que está encendido en el local de la
 * persona (`club_config.wallet_apple_activo`): apagado o ante cualquier error no aparece nada. El iPhone tiene que ABRIR la
 * dirección para ofrecer la tarjeta: por eso el botón navega y no usa fetch.
 * Pendiente: cambiar el texto por la insignia oficial, bajada de Apple (docs/club-satori/WALLET-APPLE-ACTIVACION.md).
 */
function botonWalletApple(token: string): HTMLElement | null {
  if (!esIPhone(navigator) || !/^[0-9a-f]{64}$/.test(token)) return null
  const caja = h('div', { class: 'wallet' }), x = t
  void api<{ activo: boolean }>(`portal/${token}/wallet/apple/estado`).then(r => {
    if (!r.ok || r.data?.activo !== true) return
    const b = h('button', { type: 'button', class: 'btn' }, x.wallet_apple_boton) as HTMLButtonElement
    b.addEventListener('click', () => {
      b.disabled = true; b.textContent = x.wallet_generando
      setTimeout(() => { b.disabled = false; b.textContent = x.wallet_apple_boton }, 5000)   // la página sigue acá detrás de la tarjeta
      location.href = `/api/portal/${token}/wallet/apple`
    })
    caja.append(b, h('p', { class: 'sub' }, x.wallet_apple_txt))
  })
  return caja
}

/** (12-nov) «Actualizar mi pase»: el piloto no tiene sincronización automática. E8: secundario, al final del portal. */
function botonActualizarPase(token: string): HTMLElement | null {
  if (!WALLET_GOOGLE_ACTIVO || !/^[0-9a-f]{64}$/.test(token)) return null
  const err = h('div')
  const act = h('button', { type: 'button', class: 'btn sec' }, t.wallet_actualizar) as HTMLButtonElement
  act.addEventListener('click', async () => {
    act.disabled = true; act.textContent = t.wallet_actualizando; err.replaceChildren()
    const r = await api<{ resultado: 'actualizado' | 'sin_pase' | 'baja' }>(`portal/${token}/wallet/actualizar`, { method: 'POST' })
    act.disabled = false; act.textContent = t.wallet_actualizar
    if (r.ok && r.data?.resultado === 'actualizado') { err.append(avisoEl('ok', t.wallet_actualizado)); return }
    if (r.ok && r.data?.resultado === 'sin_pase') { err.append(avisoEl('ok', t.wallet_sin_pase)); return }
    if (r.ok && r.data?.resultado === 'baja') { err.append(avisoEl('ok', t.wallet_baja)); return }
    err.append(avisoEl('err', !r.ok && r.error !== 'servicio' && r.error !== 'servicio_no_disponible' ? msgError(r.error) : t.wallet_actualizar_error))
  })
  return h('div', { class: 'wallet-actualizar' }, act, err)
}

// ── LC-A2: socio del Local Club ──────────────────────────────────────────────
/** 167: la tarjeta «¿Nos cuenta cómo le fue?» arriba de «Mi Club», solo con el socio activo y si la base dice que toca. */
function tarjetaResena(token: string, p: Portal): HTMLElement | null {
  if (p.socio?.estado !== 'activo') return null
  return tarjetaResenaSocio(p.resena, { titulo: t.resena_socio_titulo, txt: t.resena_socio_txt, boton: t.resena_boton,
    cerrar: t.resena_socio_cerrar }, a => marcarResenaSocio(token, a))
}

function seccionSocio(token: string, socio: NonNullable<Portal['socio']>): HTMLElement {
  const err = h('div')
  const baja = h('button', { type: 'button', class: 'btn sec' }, t.socio_baja_boton) as HTMLButtonElement
  const activo = socio.estado === 'activo'
  const cort = socio.cortesias ?? []
  // E8: activo → la promo vigente que manda la base (la misma que aplica la caja); pendiente → lo que dice el alta
  const vigente = beneficioVigente(socio.promociones)
  const beneficio = !activo ? t.alta_beneficio(BENEFICIO_ALTA)
    : vigente === null ? null : vigente ? t.socio_beneficio(vigente) : t.socio_sin_beneficio
  const sorpresas = cort.filter(c => c.motivo === 'promo').reduce((n, c) => n + c.cantidad, 0)
  const premios = cort.filter(c => c.motivo === 'premio_referido')
  // mig 168: «Visita 2 de 4» de los primeros 90 días; se pide aparte y, si falla o no corresponde, no se muestra nada
  const avanceBox = h('div')
  if (activo) {
    void api<unknown>(`portal/${token}/avance`).then(r => {
      const a = r.ok ? leerAvance(r.data) : null
      if (!a) return
      const x = textosAvance(a, t, d => fecha(d + 'T12:00:00-06:00', false))
      const barra = h('div', { class: 'avance-barra', role: 'img', 'aria-label': x.principal },
        ...Array.from({ length: x.de }, (_, i) => h('span', { class: i < x.visita ? 'lleno' : '' })))
      avanceBox.replaceChildren(h('div', { class: 'avance' + (x.ganada ? ' ganada' : '') },
        h('h3', {}, x.titulo), h('p', {}, h('strong', {}, x.principal)), barra, h('p', { class: 'sub' }, x.detalle)))
    })
  }
  const qrBox = h('div', { class: 'socio-qr' })
  if (socio.codigo_socio) {
    const cod = socio.codigo_socio
    void qr(urlSocio(cod), `QR ${cod}`).then(c => qrBox.replaceChildren(
      h('h2', {}, t.socio_qr), c, h('p', { class: 'codigo', style: 'text-align:center' }, cod), h('p', { class: 'sub' }, t.socio_qr_txt)))
  }
  // mig 169: retos de temporada baja («3 almuerzos este mes»); se piden aparte y, si fallan o no hay, no se muestra nada
  const retosBox = h('div')
  if (activo) {
    void api<unknown>(`portal/${token}/retos`).then(r => {
      const lista = r.ok ? leerRetos(r.data) : []
      const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(new Date())   // YYYY-MM-DD en CR
      retosBox.replaceChildren(...lista.map(reto => {
        const x = textosReto(reto, t, idioma, d => fecha(d + 'T12:00:00-06:00', false), hoy)
        const barra = h('div', { class: 'avance-barra', role: 'img', 'aria-label': x.principal },
          ...Array.from({ length: x.meta }, (_, i) => h('span', { class: i < x.avance ? 'lleno' : '' })))
        return h('div', { class: 'avance reto' + (x.ganada ? ' ganada' : '') },
          h('h3', {}, t.reto_titulo + ': ' + x.titulo), h('p', {}, h('strong', {}, x.principal)), barra, h('p', { class: 'sub' }, x.detalle))
      }))
    })
  }
  // 173 (D-cumple-1 A): el cumpleaños se agrega UNA vez desde acá si no lo dio en el alta; la base no devuelve la fecha
  const cumpleBox = seccionCumple(token)
  const sec = h('section', { class: 'tarjeta', 'aria-label': t.socio_titulo },
    h('h2', {}, t.socio_titulo),
    beneficio && h('p', { class: 'beneficio' }, h('strong', {}, beneficio)),
    h('p', {}, activo ? t.socio_activo : t.socio_pendiente),
    // Club compartido (08-nov): texto genérico, no la promo de un local
    activo && vigente !== '' && h('p', {}, t.socio_vale_todos),
    activo && sorpresas > 0 && h('p', {}, t.socio_sorpresa(sorpresas)),
    ...premios.map(p => h('p', {}, t.socio_premio(p.vence_en ? fecha(p.vence_en + 'T12:00:00-06:00', false) : '—'))),
    activo && socio.visitas_mes != null && h('p', { class: 'sub' }, t.socio_visitas(socio.visitas_mes)),
    activo && avanceBox,
    qrBox,
    // D 16-nov (el dueño): «Reservar» con el widget de OpenTable armado desde el link del local del socio (mig 179), en el
    // idioma del portal; debajo, el link tal cual. Sin link del local, el rid por defecto. Nada del socio va a OpenTable.
    // Opción B (16-nov): campaña «local» (esta tarjeta vive solo en «Mi Club», que existe solo si hay socio de Local Club).
    tarjetaReservar({ titulo: t.reservar_titulo, txt: t.reservar_txt, boton: t.reservar_boton, abrir: t.reservar_abrir, falla: t.reservar_falla, marco: t.reservar_marco },
      urlReservaSocio(socio.reserva_url, 'local'), urlWidgetOpenTable(socio.reserva_url, idioma, 'local')),
    activo && retosBox,
    cumpleBox,
    err, baja)
  baja.addEventListener('click', async () => {
    if (!window.confirm(t.socio_baja_confirmar)) return
    baja.disabled = true; err.replaceChildren()
    const r = await api<boolean>(`portal/${token}/baja`, { method: 'POST' })
    if (r.ok) {
      document.querySelector('.guardar-qr')?.remove()   // ya no es socio: su QR no identifica nada
      sec.replaceChildren(h('h2', {}, t.socio_titulo), avisoEl('ok', t.socio_baja_listo)); anunciar(t.socio_baja_listo); return
    }
    baja.disabled = false; err.append(avisoEl('err', msgError(r.error)))
  })
  return sec
}

/** 173: «Su cumpleaños» en «Mi Club». Se pide aparte; si falla o no corresponde, no se muestra nada. */
function seccionCumple(token: string): HTMLElement {
  const box = h('div')
  void api<unknown>(`portal/${token}/cumple`).then(r => {
    const vista = vistaCumple(r.ok ? leerEstadoCumple(r.data) : null)
    if (vista === 'ya') { box.replaceChildren(h('div', { class: 'avance' }, h('h3', {}, t.cumple_titulo), h('p', { class: 'sub' }, t.cumple_ya))); return }
    if (vista !== 'form') return
    const err = h('div')
    const cDia = h('select', { id: 'p-cdia' }, h('option', { value: '' }, '—'),
      ...Array.from({ length: 31 }, (_, i) => h('option', { value: String(i + 1) }, String(i + 1)))) as HTMLSelectElement
    const cMes = h('select', { id: 'p-cmes' }, h('option', { value: '' }, '—'),
      ...t.meses.map((m, i) => h('option', { value: String(i + 1) }, m))) as HTMLSelectElement
    const cPermiso = h('input', { type: 'checkbox', id: 'p-cpermiso' }) as HTMLInputElement
    const boton = h('button', { type: 'submit', class: 'btn' }, t.cumple_guardar) as HTMLButtonElement
    const form = h('form', {
      onsubmit: async (e: Event) => {
        e.preventDefault(); err.replaceChildren()
        const c = validarCumple(cDia.value, cMes.value, cPermiso.checked)
        if (!c.ok || !c.cumple) { err.append(avisoEl('err', c.ok || c.error === 'falta' ? t.alta_cumple_falta : t.alta_cumple_invalido)); return }
        boton.disabled = true
        const x = await api<{ ok: boolean }>(`portal/${token}/cumple`, { method: 'POST',
          body: JSON.stringify({ dia: c.cumple.dia, mes: c.cumple.mes, permiso: true }) })
        if (x.ok) { box.replaceChildren(h('div', { class: 'avance' }, h('h3', {}, t.cumple_titulo), avisoEl('ok', t.cumple_listo))); anunciar(t.cumple_listo); return }
        boton.disabled = false
        err.append(avisoEl('err', x.error === 'datos_invalidos' ? t.alta_cumple_falta : msgError(x.error)))
      },
    },
      h('fieldset', { class: 'cumple' }, h('legend', {}, t.cumple_titulo),
        h('p', { class: 'sub' }, t.cumple_txt),
        h('label', { for: 'p-cdia' }, t.alta_cumple_dia), cDia,
        h('label', { for: 'p-cmes' }, t.alta_cumple_mes), cMes,
        h('label', { class: 'check', for: 'p-cpermiso' }, cPermiso, h('span', {}, t.alta_cumple_permiso))),
      err, boton)
    box.replaceChildren(form)
  })
  return box
}

/** A4.5: con los dos roles, dos pestañas («Mi Club» y «Anfitrión»); con uno, una sola sección. */
function pestanas(miClub: HTMLElement[], anfitrion: HTMLElement[]): HTMLElement[] {
  if (miClub.length === 0) return anfitrion
  if (anfitrion.length === 0) return miClub
  const panelA = h('div', { role: 'tabpanel', id: 'panel-mi-club', 'aria-labelledby': 'tab-mi-club' }, ...miClub)
  const panelB = h('div', { role: 'tabpanel', id: 'panel-anfitrion', 'aria-labelledby': 'tab-anfitrion', hidden: true }, ...anfitrion)
  const bA = h('button', { type: 'button', role: 'tab', id: 'tab-mi-club', 'aria-controls': 'panel-mi-club', 'aria-selected': 'true', class: 'tab' }, t.pestana_mi_club) as HTMLButtonElement
  const bB = h('button', { type: 'button', role: 'tab', id: 'tab-anfitrion', 'aria-controls': 'panel-anfitrion', 'aria-selected': 'false', class: 'tab' }, t.pestana_anfitrion) as HTMLButtonElement
  const elegir = (a: boolean) => {
    bA.setAttribute('aria-selected', String(a)); bB.setAttribute('aria-selected', String(!a))
    panelA.hidden = !a; panelB.hidden = a
  }
  bA.addEventListener('click', () => elegir(true)); bB.addEventListener('click', () => elegir(false))
  return [h('div', { class: 'tabs', role: 'tablist' }, bA, bB), panelA, panelB]
}

// Turnstile (Cloudflare): el script se carga solo en /alta y al pedir un cupón (/r/).
type TurnstileApi = { render: (el: HTMLElement, o: Record<string, unknown>) => string; reset: (id?: string) => void }
function cargarTurnstile(): Promise<TurnstileApi | null> {
  const w = window as unknown as { turnstile?: TurnstileApi }
  if (w.turnstile) return Promise.resolve(w.turnstile)
  return new Promise(res => {
    const sc = document.createElement('script')
    sc.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    sc.async = true
    sc.onload = () => res(w.turnstile ?? null)
    sc.onerror = () => res(null)
    document.head.append(sc)
  })
}

/** «¡Listo!» del alta. `tok` = token del portal de la persona nueva; '' si el alta no dio link (ya era socio). */
function pintarAltaLista(tok: string) {
  const txt = tok ? t.alta_listo : t.alta_listo_sin_link
  const guardar = h('div')
  const abrir = tok ? h('a', { class: WALLET_GOOGLE_ACTIVO ? 'btn sec' : 'btn', href: `/p/${tok}` }, t.alta_portal) : null
  // la tablet del local: la persona siguiente no ve el QR de la anterior
  const otra = h('button', { type: 'button', class: 'btn sec otra' }, t.alta_otra)
  otra.addEventListener('click', () => { altaLista.borrar(); void ruta() })
  pintar(h('h1', {}, t.alta_titulo), avisoEl('ok', txt), tok ? h('p', {}, t.alta_guarde) : null,
    // B2: el pase en estado pendiente, al final de la autoalta (solo con el link del portal de una persona nueva)
    tok ? botonWallet(tok, true) : null, guardar, abrir, otra)
  // E8: «Guardar mi QR» apenas termina. El código de socio lo da su portal; si no llega, queda «Abrir mi portal»
  if (tok) void api<Portal>(`portal/${tok}`).then(x => {
    const cod = x.ok ? x.data?.socio?.codigo_socio : null
    if (cod && guardar.isConnected) { guardar.replaceWith(seccionGuardarQr(cod)); abrir?.classList.add('sec') }
  })
  anunciar(txt)
}

async function paginaAlta() {
  const lista = altaLista.leer((performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'reload')
  if (lista !== null) return pintarAltaLista(lista)
  // Formulario a la vista = puede ser otra persona (la tablet del local): el portal que se abrió antes en esta pestaña se
  // olvida. No se distingue de quien abre /alta por error en su teléfono: gana la privacidad; vuelve a entrar con su link.
  tokenPortal.olvidar()
  const ref = (new URLSearchParams(location.search).get('ref') || '').toUpperCase()
  // LC-ML: el local viene en el enlace o el QR del local (`?local=<id>`); si hay más de uno encendido y no vino, se elige
  const localUrl = (new URLSearchParams(location.search).get('local') || '').toLowerCase()
  let localElegido = /^[a-z0-9-]{2,40}$/.test(localUrl) ? localUrl : ''
  const selLocal = h('select', { id: 'a-local' }) as HTMLSelectElement
  const filaLocal = h('div')
  const err = h('div')
  const nombre = h('input', { type: 'text', id: 'a-nombre', autocomplete: 'name', maxlength: '80' }) as HTMLInputElement
  const wa = h('input', { type: 'tel', id: 'a-wa', autocomplete: 'tel', inputmode: 'tel', maxlength: '32' }) as HTMLInputElement
  const ok = h('input', { type: 'checkbox', id: 'a-ok' }) as HTMLInputElement
  // D6 A (14-nov): mayor de 18 obligatorio; cumpleaños opcional (día y mes, sin año) con permiso explícito. El dueño lo pidió
  // de vuelta (22-dic): es clave para el seguimiento del socio. `bday-*`: el teléfono lo completa solo si sabe hacerlo.
  const mayor = h('input', { type: 'checkbox', id: 'a-mayor' }) as HTMLInputElement
  const cDia = h('select', { id: 'a-cdia', autocomplete: 'bday-day' }, h('option', { value: '' }, '—'),
    ...Array.from({ length: 31 }, (_, i) => h('option', { value: String(i + 1) }, String(i + 1)))) as HTMLSelectElement
  const cMes = h('select', { id: 'a-cmes', autocomplete: 'bday-month' }, h('option', { value: '' }, '—'),
    ...t.meses.map((m, i) => h('option', { value: String(i + 1) }, m))) as HTMLSelectElement
  const cPermiso = h('input', { type: 'checkbox', id: 'a-cpermiso' }) as HTMLInputElement
  const caja = h('div', { class: 'turnstile' })
  const enviar = h('button', { type: 'submit', class: 'btn' }, t.alta_enviar) as HTMLButtonElement
  let token = ''
  const widget: { id?: string } = {}
  const form = h('form', {
    onsubmit: async (e: Event) => {
      e.preventDefault(); err.replaceChildren()
      if (nombre.value.trim().length < 2 || !wa.value.trim() || !ok.checked || !token) { err.append(avisoEl('err', t.alta_falta)); return }
      if (!mayor.checked) { err.append(avisoEl('err', t.alta_mayor_falta)); return }
      const cumple = validarCumple(cDia.value, cMes.value, cPermiso.checked)
      if (!cumple.ok) { err.append(avisoEl('err', cumple.error === 'falta' ? t.alta_cumple_falta : t.alta_cumple_invalido)); return }
      if (filaLocal.childElementCount > 0) localElegido = selLocal.value
      if (filaLocal.childElementCount > 0 && !localElegido) { err.append(avisoEl('err', t.alta_local_falta)); return }
      enviar.disabled = true; enviar.textContent = t.alta_enviando
      const r = await api<{ ok: boolean; portal?: string }>('alta', { method: 'POST', body: JSON.stringify({
        nombre: nombre.value, whatsapp: wa.value, acepto: AVISO_PRIVACIDAD_VERSION, ref: /^[A-HJ-NP-Z2-9]{8}$/.test(ref) ? ref : '', turnstile: token,
        mayor_edad: true,
        ...(cumple.cumple ? { cumple_dia: cumple.cumple.dia, cumple_mes: cumple.cumple.mes, cumple_permiso: true } : {}),
        ...(localElegido ? { local: localElegido } : {}) }) })
      if (r.ok) {
        const portal = r.data?.portal
        const tok = portal?.startsWith(`${CLUB_BASE_URL}/p/`) ? new URL(portal).pathname.split('/').pop() ?? '' : ''
        altaLista.guardar(/^[0-9a-f]{64}$/.test(tok) ? tok : '')
        pintarAltaLista(/^[0-9a-f]{64}$/.test(tok) ? tok : '')
        return
      }
      enviar.disabled = false; enviar.textContent = t.alta_enviar
      token = ''; ts?.reset(widget.id)
      err.append(avisoEl('err', msgError(r.error)))
    },
  },
    h('label', { for: 'a-nombre' }, t.alta_nombre), nombre,
    h('label', { for: 'a-wa' }, t.alta_whatsapp), wa,
    h('fieldset', { class: 'cumple' }, h('legend', {}, t.alta_cumple),
      h('p', { class: 'sub' }, t.alta_cumple_ayuda),
      h('label', { for: 'a-cdia' }, t.alta_cumple_dia), cDia,
      h('label', { for: 'a-cmes' }, t.alta_cumple_mes), cMes,
      h('label', { class: 'check', for: 'a-cpermiso' }, cPermiso, h('span', {}, t.alta_cumple_permiso))),
    filaLocal,
    h('label', { class: 'check', for: 'a-mayor' }, mayor, h('span', {}, t.alta_mayor)),
    h('details', { class: 'aviso-priv' }, h('summary', {}, t.alta_aviso_titulo), ...t.alta_aviso.split('\n').map((p) => h('p', {}, p)),
      h('p', { class: 'sub' }, `(${AVISO_PRIVACIDAD_VERSION})`)),
    h('label', { class: 'check', for: 'a-ok' }, ok, h('span', {}, t.alta_acepto)),
    caja, err, enviar)
  pintar(h('h1', {}, t.alta_titulo), h('p', { class: 'beneficio' }, h('strong', {}, t.alta_beneficio(BENEFICIO_ALTA))), h('p', { class: 'sub' }, t.alta_sub), h('section', { class: 'tarjeta' }, form))
  // LC-ML: con más de un local encendido (y sin uno válido en el enlace), la persona elige
  void api<LocalPub[]>('locales').then(r => {
    if (!r.ok || !Array.isArray(r.data) || r.data.length < 2 || r.data.some(l => l.id === localElegido)) return
    localElegido = ''
    selLocal.append(h('option', { value: '' }, t.alta_local_elegir), ...r.data.map(l => h('option', { value: l.id }, l.nombre)))
    filaLocal.append(h('label', { for: 'a-local' }, t.alta_local), selLocal)
  })
  const ts = await cargarTurnstile()
  if (!ts) { err.append(avisoEl('err', t.alta_verificacion)); return }
  widget.id = ts.render(caja, { sitekey: TURNSTILE_SITEKEY, language: idioma,
    callback: (v: string) => { token = v }, 'expired-callback': () => { token = '' }, 'error-callback': () => { token = '' } })
}

/**
 * Mig 279 (18-dic, el dueño) · /e/{token32}: el link de inscripción del equipo de un negocio. Arriba, el negocio (lo da la
 * base por el token: `club_negocio_inscripcion_ver`). Pide lo MISMO que el alta de un referente desde la app (ronda 2):
 * nombre, WhatsApp, correo opcional, permisos de WhatsApp y correo, mayor de 18 (obligatorio), cumpleaños opcional con
 * permiso y el aviso de privacidad vigente (D2). El referente queda activo (D1) y va a su portal, donde están su QR, la tarjeta para
 * imprimir y «Compartir por WhatsApp» (A-008). Si el WhatsApp ya estaba en el Club, la base no toca nada y no da link.
 */
const RE_CORREO = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
async function paginaEquipo(token: string) {
  if (!/^[0-9a-f]{32}$/.test(token)) return pintar(h('h1', {}, t.e_titulo), avisoEl('err', t.e_invalido))
  const info = await api<{ negocio: string; local: string | null }>(`equipo/${token}`)
  if (!info.ok) {
    return pintar(h('h1', {}, t.e_titulo),
      avisoEl('err', info.error === 'portal_invalido' ? t.e_invalido : msgError(info.error)))
  }
  const negocio = info.data.negocio
  const err = h('div')
  const nombre = h('input', { type: 'text', id: 'e-nombre', autocomplete: 'name', maxlength: '80' }) as HTMLInputElement
  const wa = h('input', { type: 'tel', id: 'e-wa', autocomplete: 'tel', inputmode: 'tel', maxlength: '32' }) as HTMLInputElement
  const correo = h('input', { type: 'email', id: 'e-correo', autocomplete: 'email', inputmode: 'email', maxlength: '254' }) as HTMLInputElement
  const optWa = h('input', { type: 'checkbox', id: 'e-optwa' }) as HTMLInputElement
  const optCorreo = h('input', { type: 'checkbox', id: 'e-optcorreo' }) as HTMLInputElement
  const cDia = h('select', { id: 'e-cdia' }, h('option', { value: '' }, '—'),
    ...Array.from({ length: 31 }, (_, i) => h('option', { value: String(i + 1) }, String(i + 1)))) as HTMLSelectElement
  const cMes = h('select', { id: 'e-cmes' }, h('option', { value: '' }, '—'),
    ...t.meses.map((m, i) => h('option', { value: String(i + 1) }, m))) as HTMLSelectElement
  const cPermiso = h('input', { type: 'checkbox', id: 'e-cpermiso' }) as HTMLInputElement
  const ok = h('input', { type: 'checkbox', id: 'e-ok' }) as HTMLInputElement
  const mayor = h('input', { type: 'checkbox', id: 'e-mayor' }) as HTMLInputElement   // ronda 2: obligatorio, como el alta de socios
  const caja = h('div', { class: 'turnstile' })
  const enviar = h('button', { type: 'submit', class: 'btn' }, t.e_enviar) as HTMLButtonElement
  let tsToken = ''
  const widget: { id?: string } = {}
  let ts: TurnstileApi | null = null
  const form = h('form', {
    onsubmit: async (e: Event) => {
      e.preventDefault(); err.replaceChildren()
      if (nombre.value.trim().length < 2 || !wa.value.trim() || !ok.checked || !tsToken) { err.append(avisoEl('err', t.e_falta)); return }
      if (!mayor.checked) { err.append(avisoEl('err', t.e_mayor_falta)); return }
      const mail = correo.value.trim()
      if (mail && !RE_CORREO.test(mail)) { err.append(avisoEl('err', t.e_correo_invalido)); return }
      const cumple = validarCumple(cDia.value, cMes.value, cPermiso.checked)
      if (!cumple.ok) { err.append(avisoEl('err', cumple.error === 'falta' ? t.alta_cumple_falta : t.alta_cumple_invalido)); return }
      enviar.disabled = true; enviar.textContent = t.alta_enviando
      const r = await api<{ ok: boolean; portal?: string }>(`equipo/${token}`, { method: 'POST', body: JSON.stringify({
        nombre: nombre.value, whatsapp: wa.value, email: mail, acepto: AVISO_PRIVACIDAD_VERSION, turnstile: tsToken,
        optin_whatsapp: optWa.checked, optin_email: optCorreo.checked && !!mail, mayor_edad: true,
        ...(cumple.cumple ? { cumple_dia: cumple.cumple.dia, cumple_mes: cumple.cumple.mes, cumple_permiso: true } : {}) }) })
      if (r.ok) {
        const portal = r.data?.portal
        const conLink = !!portal && portal.startsWith(`${CLUB_BASE_URL}/p/`)
        pintar(h('h1', {}, t.e_titulo), h('p', { class: 'sub' }, t.e_negocio(negocio)),
          avisoEl('ok', conLink ? t.e_listo : t.e_listo_sin_link),
          conLink ? h('a', { class: 'btn', href: new URL(portal as string).pathname }, t.e_portal) : null)
        anunciar(conLink ? t.e_listo : t.e_listo_sin_link)
        return
      }
      enviar.disabled = false; enviar.textContent = t.e_enviar
      tsToken = ''; ts?.reset(widget.id)
      err.append(avisoEl('err', r.error === 'portal_invalido' ? t.e_invalido : r.error === 'tope_altas' ? t.e_tope : msgError(r.error)))
    },
  },
    h('label', { for: 'e-nombre' }, t.alta_nombre), nombre,
    h('label', { for: 'e-wa' }, t.alta_whatsapp), wa,
    h('label', { for: 'e-correo' }, t.e_correo), correo,
    h('label', { class: 'check', for: 'e-optwa' }, optWa, h('span', {}, t.e_optin_wa)),
    h('label', { class: 'check', for: 'e-optcorreo' }, optCorreo, h('span', {}, t.e_optin_correo)),
    h('label', { class: 'check', for: 'e-mayor' }, mayor, h('span', {}, t.alta_mayor)),
    h('fieldset', { class: 'cumple' }, h('legend', {}, t.alta_cumple),
      h('p', { class: 'sub' }, t.e_cumple_ayuda),   // ronda 3: el portal de un referente no permite cargarlo después
      h('label', { for: 'e-cdia' }, t.alta_cumple_dia), cDia,
      h('label', { for: 'e-cmes' }, t.alta_cumple_mes), cMes,
      h('label', { class: 'check', for: 'e-cpermiso' }, cPermiso, h('span', {}, t.alta_cumple_permiso))),
    h('details', { class: 'aviso-priv', open: true }, h('summary', {}, t.alta_aviso_titulo), ...t.alta_aviso.split('\n').map((p) => h('p', {}, p)),
      h('p', { class: 'sub' }, `(${AVISO_PRIVACIDAD_VERSION})`)),
    h('label', { class: 'check', for: 'e-ok' }, ok, h('span', {}, t.alta_acepto)),
    caja, err, enviar)
  pintar(h('h1', {}, t.e_titulo), h('p', { class: 'negocio' }, h('strong', {}, t.e_negocio(negocio))),
    h('p', { class: 'sub' }, t.e_sub), h('section', { class: 'tarjeta' }, form))
  ts = await cargarTurnstile()
  if (!ts) { err.append(avisoEl('err', t.alta_verificacion)); return }
  widget.id = ts.render(caja, { sitekey: TURNSTILE_SITEKEY, language: idioma,
    callback: (v: string) => { tsToken = v }, 'expired-callback': () => { tsToken = '' }, 'error-callback': () => { tsToken = '' } })
}

function paginaPase(token: string) {
  if (!/^[0-9a-f]{64}$/.test(token)) return pintar(h('h1', {}, t.w_titulo), avisoEl('err', t.portal_invalido))
  pintar(h('h1', {}, t.w_titulo), h('p', { class: 'sub' }, t.w_txt), seccionCanje(token, 'pase'))
}

// ── Router ───────────────────────────────────────────────────────────────────
const tokenPortal = crearTokenPortal(() => { try { return sessionStorage } catch { return null } })
const tokenPase = crearTokenPase(() => { try { return sessionStorage } catch { return null } })
const altaLista = crearAltaLista(() => { try { return sessionStorage } catch { return null } })
// «atrás» y «adelante» pueden devolver una página tal como quedó, con el QR o el portal de otra persona a la vista
window.addEventListener('pageshow', e => {
  if (!e.persisted) return
  if (/^\/p\/?$/.test(location.pathname)) { if (tokenPortal.soltarSiCambio()) void ruta(); return }
  if (!/^\/alta\/?$/.test(location.pathname)) return
  altaLista.borrar(); tokenPortal.olvidar()
  if (!document.querySelector('#app form')) void ruta()   // estaba en «¡Listo!»; el formulario a medio llenar se respeta
})

function ruta() {
  pararReloj()
  document.documentElement.lang = idioma
  document.querySelectorAll<HTMLButtonElement>('[data-lang]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.lang === idioma)))
  if (/^\/alta\/?$/.test(location.pathname)) return paginaAlta()
  altaLista.borrar()   // E8: al salir del alta a otra página del Club no queda nada de «¡Listo!»
  if (/^\/privacidad\/?$/.test(location.pathname)) return paginaPrivacidad()
  // #214 hallazgo 2: /p/{token} → /p/ en la barra; el token sigue en memoria y en sessionStorage de esta pestaña
  const tokP = tokenPortal(location.pathname, history)
  if (tokP) return paginaPortal(tokP)
  // (16-nov) /w/{token} del pase de Wallet → /w/ en la barra, igual que el portal
  const tokW = tokenPase(location.pathname, history)
  if (tokW) return paginaPase(tokW)
  // mig 279: /e/{token} — inscripción del equipo de un negocio (el link se comparte: queda en la barra)
  const mE = location.pathname.match(/^\/e\/([^/]+)\/?$/)
  if (mE) return paginaEquipo(mE[1].toLowerCase())
  const m = location.pathname.match(/^\/([rcpkswb])\/([^/]+)\/?$/)
  if (!m) return pintar(h('h1', {}, t.inicio), h('p', { class: 'sub' }, t.inicio_txt))
  const [, tipo, cod] = m
  if (tipo === 'r') return paginaReferente(cod.toUpperCase())
  if (tipo === 'c') return paginaCupon(cod.toUpperCase())
  if (tipo === 'k') return pintar(h('h1', {}, t.canje_qr), h('p', { class: 'sub' }, t.k_txt))
  if (tipo === 's') return pintar(h('h1', {}, t.s_titulo), h('p', { class: 'sub' }, t.s_txt))
  if (tipo === 'w') return paginaPase(cod.toLowerCase())
  if (tipo === 'b') return paginaBajaTurista(cod.toLowerCase())
  return paginaPortal(cod.toLowerCase())
}

document.querySelectorAll<HTMLButtonElement>('[data-lang]').forEach(b => b.addEventListener('click', () => {
  idioma = b.dataset.lang as Idioma; t = TEXTOS[idioma]; guardarIdioma(idioma); ruta()
}))
ruta()
