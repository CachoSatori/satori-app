/**
 * Club Satori — páginas públicas (sin login, sin el bundle de la app):
 *   /r/{codigo8}  turista: obtiene su cupón 10 % (o ve el que ya tiene en este teléfono)
 *   /c/{codigo10} cupón: vigente → lo muestra (y se fija cada ~20 s si ya se usó); usado hace < 7 días → «Gracias por su
 *                 visita» con la reseña de Google del local (158); si no, el aviso de siempre
 *   /p/{token}    portal: un pase, dos modos (24-dic). Anfitrión: saldo, «Invitar a un huésped», «Usar mis créditos» (código de
 *                 10 min) y su gente; si es encargado, «Mi equipo». Socio: su pase. Con los dos roles, el interruptor de abajo
 *   /k/{codigo6}  código de canje: lo lee la caja; abierto en un navegador, solo un aviso
 *   /s/{codigo9}  QR fijo del socio del Local Club: lo lee la caja; abierto en un navegador, solo un aviso
 *   /alta         autoalta del socio (LC-DES-07): nombre + WhatsApp + mayor de 18 + aviso de privacidad + Turnstile →
 *                 pendiente (con cumpleaños opcional); al terminar se ve su pase. `?tablet=1` (la tablet del local): sigue
 *                 «¡Listo!» con «Anotar a otra persona», y no queda el QR de nadie (tabletLocal.ts)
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
import { LOCAL, AVISO_PRIVACIDAD_VERSION, TURNSTILE_SITEKEY, WALLET_GOOGLE_ACTIVO } from './config'
import { TEXTOS, idiomaInicial, guardarIdioma, type Idioma } from './i18n'
import { validarCumple, leerEstadoCumple, vistaCumple } from './cumple'
import { esUrlResena, marcarClicResena, rutaSondeo, sondearCupon, vistaDelCupon } from './resena'
import { modoPortal } from './portalEquipo'
import { marcarResenaSocio, tarjetaResenaSocio, type ResenaSocio } from './resenaSocio'
import { leerAvance, textosAvance } from './avance'
import { puntosCredito, type Vista } from './portalModos'
import { leerRetos, textosReto } from './retos'
import { crearAltaLista, CLAVE_APARATO_LOCAL, crearOlvido, crearTokenPase, crearTokenPortal } from './portalToken'
import { tarjetaReservar, urlReservaSocio, urlWidgetOpenTable } from './reservar'
import { botonReservaCupon } from './reservaCupon'
import { urlReservaAnfitrion } from './reservaAnfitrion'
import { linkAnfitrion, lugarDelMensaje, mensajeWhatsapp, urlWhatsapp, type IdiomaMensaje } from './compartir'
import { nombreTarjeta } from './tarjetaCompartir'
import { BENEFICIO_ALTA, beneficioVigente, textoBeneficio } from './beneficio'
import { IMAGEN, accionGuardar, archivoCupon, archivoQrSocio, esIOS, imagenQrSocio } from './guardarQr'
import { leerEncargado, textosEncargado, type SeccionEncargado } from './encargado'
import { FORM_AVISAR_MS, FORM_BORRAR_MS, esTablet, vigilarInactividad } from './tabletLocal'
import { diasParaVencer } from './cuponVence'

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
const avisoEl = (tono: 'ok' | 'err' | 'inf', txt: string) => h('p', { class: `aviso ${tono}`, role: tono === 'err' ? 'alert' : 'status' }, txt)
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
/** «martes 29 de diciembre, 3:00 p. m.»: con la hora, porque el cupón vence a esa hora y no al final del día. */
const fechaVence = (iso: string) => {
  const f = new Intl.DateTimeFormat(idioma === 'es' ? 'es-CR' : 'en-US', { weekday: 'long', day: 'numeric', month: 'long',
    hour: 'numeric', minute: '2-digit', timeZone: 'America/Costa_Rica' }).format(new Date(iso))
  return idioma === 'es' ? f.replace(',', '') : f
}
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

// ── Vistas ───────────────────────────────────────────────────────────────────
interface LocalPub { id: string; nombre: string; direccion: string | null; mapa: string | null
  /** mig 180: link de reservas (OpenTable) del local del cupón, tal cual; null si el local no tiene */
  reserva?: string | null }
interface CuponVer { estado: 'vigente' | 'usado' | 'vencido'; vence_en: string; referente: string | null; local?: LocalPub | null
  /** 158: link de reseña de Google del local, solo con el cupón usado hace menos de 7 días */
  resena?: string | null }

/** El código en grupos, para leerlo en voz alta: «ABCDE 23456», «SQC K27 MA4». */
const enGrupos = (codigo: string, n: number) => codigo.replace(new RegExp(`(.{${n}})(?=.)`, 'g'), '$1 ')

async function vistaCupon(codigo: string, venceEn: string, referente: string | null, local: LocalPub | null = null, sinSenal = false) {
  const canvas = await qr(urlCupon(codigo), `QR ${codigo}`).catch(() => null)   // sin el archivo del QR: el código sirve igual
  const vence = fechaVence(venceEn)
  const mapa = local?.mapa?.startsWith('https://') ? local.mapa : null
  // 180: «Reservar una mesa» con el OpenTable del local del cupón (Club → Locales); sin link, no aparece. El mapa, igual
  const botones = [botonReservaCupon(local, t.reservar_titulo),
    mapa && h('a', { class: 'btn sec', href: mapa, target: '_blank', rel: 'noopener' }, t.ver_mapa)].filter(Boolean) as HTMLElement[]
  pintar(
    h('h1', {}, t.cupon_suyo),
    sinSenal && avisoEl('inf', t.cupon_sin_senal),
    h('section', { class: 'pase cupon', 'aria-label': t.cupon_titulo },
      // LC-ML: el local del cupón viene de la base; sin señal, solo la marca
      h('p', { class: 'ceja' }, local?.nombre ? `${LOCAL.nombre} · ${local.nombre}` : LOCAL.nombre),
      h('p', { class: 'benef' }, t.cupon_off),
      canvas ?? h('p', { class: 'sub' }, t.pase_sin_qr),
      h('p', { class: 'codigo' }, enGrupos(codigo, 5)),
      h('p', {}, h('strong', {}, t.vale_hasta(vence))),
      h('p', { class: 'sub chico' }, t.quedan(diasParaVencer(venceEn)))),
    // (24-dic) la frase que evita rehacer la factura: antes de pedir la cuenta, no al pagar
    h('p', { class: 'aviso inf muestre' }, t.cupon_muestre, ' ', h('strong', {}, `${t.antes_cuenta}.`)),
    guardarImagen({ codigo, url: urlCupon(codigo), archivo: archivoCupon(codigo), titulo: t.cupon_titulo, uso: t.cupon_img_uso(vence),
      boton: t.guardar_telefono, principal: true, aLaVista: true }),
    botones.length > 0 && h('div', { class: 'fila' }, ...botones),
    h('p', { class: 'sub chico centro' }, t.cupon_de(referente)),
    !mapa && local?.direccion && h('p', { class: 'sub chico centro' }, local.direccion),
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
  // «vencido» también es anulado o de un anfitrión de baja: la fecha se dice solo si de verdad pasó
  const vencio = new Date(c.vence_en) <= new Date()
  pintar(h('h1', {}, t.cupon_suyo), v === 'usado' ? avisoEl('ok', t.cupon_usado)
    : avisoEl('err', vencio ? t.cupon_vencio(fecha(c.vence_en, false), c.referente) : t.cupon_vencido))
}

/** 158 · «Gracias por su visita» + «Escribir una reseña en Google». Sin pedir datos; el clic se marca en el cupón (sin datos
 * personales) y la reseña se abre en Google. Se le muestra a todos: sin premio y sin filtrar por satisfacción. */
function vistaGracias(codigo: string, resena: string, local: LocalPub | null) {
  if (!esUrlResena(resena)) return pintar(h('h1', {}, t.cupon_suyo), avisoEl('ok', t.cupon_usado))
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
    if (r.ok && r.data.estado === 'vigente') return vistaCupon(guardado.codigo, r.data.vence_en, r.data.referente, r.data.local ?? null)
    if (r.ok && vistaDelCupon(r.data) === 'gracias') return vistaGracias(guardado.codigo, r.data.resena as string, r.data.local ?? null)   // 158
    // sin señal, tope de la red del hotel o un error nuestro: el guardado sirve igual. Solo se borra si la base dice que no vale
    if (!r.ok && r.error !== 'cupon_invalido' && new Date(guardado.vence_en) > new Date()) return vistaCupon(guardado.codigo, guardado.vence_en, null, null, r.error === 'red')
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
      await vistaCupon(c.codigo, c.vence_en, v.ok ? v.data.referente : null, v.ok ? v.data.local ?? null : null)
      anunciar(t.cupon_titulo)
      return
    }
    boton.disabled = false; boton.textContent = r.ok ? t.obtener : t.reintentar
    const e = r.ok ? 'servicio' : r.error
    // el tope es por red: en el wifi de un hotel lo alcanzan otros huéspedes. Se dice qué hacer, no «demasiados intentos»
    err.append(avisoEl('err', e === 'demasiados_pedidos' ? t.tope_red : msgError(e)))
    if (e === 'referente_invalido') { boton.remove(); caja.remove() }
  })
  const llegar = h('div')
  pintar(h('p', { class: 'ceja' }, t.recomendado), h('h1', {}, t.titulo_r), h('p', { class: 'destaca' }, t.cupon_para), caja, err, boton, llegar)
  // antes del cupón no se sabe de qué local es: «Cómo llegar» solo si hay un único local encendido (LC-ML)
  void api<LocalPub[]>('locales').then(r => {
    const mapa = r.ok && Array.isArray(r.data) && r.data.length === 1 ? r.data[0].mapa : null
    if (mapa?.startsWith('https://')) llegar.append(h('a', { class: 'btn liso', href: mapa, target: '_blank', rel: 'noopener' }, t.ver_mapa))
  })
  widget.ts = await cargarTurnstile()
  if (!widget.ts) { err.append(avisoEl('err', t.alta_verificacion)); return }
  widget.id = widget.ts.render(caja, { sitekey: TURNSTILE_SITEKEY, language: idioma,
    callback: (v: string) => { token = v }, 'expired-callback': () => { token = '' }, 'error-callback': () => { token = '' } })
}

async function paginaCupon(codigo: string) {
  const r = await api<CuponVer>(`cupon/${codigo}`)
  if (!r.ok) return pintar(h('h1', {}, t.cupon_suyo), avisoEl('err', msgError(r.error)))
  if (r.data.estado === 'vigente') return vistaCupon(codigo, r.data.vence_en, r.data.referente, r.data.local ?? null)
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
  const sec = h('section', { class: 'tarjeta canje', 'aria-label': o.titulo || t.canje_titulo })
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
    sec.replaceChildren(...[o.titulo && h('h2', {}, o.titulo)].filter(Boolean) as Node[], h('p', {}, o.txt), err, boton)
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

// ── El portal: un pase, dos modos (24-dic) ───────────────────────────────────
/** Botones de «uno u otro»: el modo del pase, «Mis invitados / Mi equipo» y el idioma del huésped. */
function unoDe<V extends string>(clase: string, rotulo: string, opciones: Array<[V, string]>, actual: V | null, alElegir: (v: V) => void) {
  const botones = opciones.map(([v, txt]) => h('button', { type: 'button', onclick: () => { marcar(v); alElegir(v) } }, txt))
  const marcar = (v: V | null) => botones.forEach((b, i) => b.setAttribute('aria-pressed', String(opciones[i][0] === v)))
  marcar(actual)
  return { el: h('div', { class: clase, role: 'group', 'aria-label': rotulo }, ...botones), marcar }
}

/** Una hoja desde abajo y su botón. No toca el historial: «atrás» sale del portal, igual que antes. */
function crearHoja(id: string, titulo: string, boton: HTMLElement, ...dentro: Hijo[]): HTMLDialogElement {
  const cerrar = h('button', { type: 'button', class: 'cerrar', 'aria-label': t.resena_socio_cerrar }, '×')
  const hoja = h('dialog', { class: 'hoja', 'aria-labelledby': id },
    h('div', { class: 'hoja-dentro' }, h('div', { class: 'hoja-cab' }, h('h2', { id }, titulo), cerrar), ...dentro)) as HTMLDialogElement
  cerrar.addEventListener('click', () => hoja.close())
  hoja.addEventListener('click', e => { if (e.target === hoja) hoja.close() })   // tocar afuera
  boton.setAttribute('aria-haspopup', 'dialog')
  boton.addEventListener('click', () => { if (hoja.showModal) hoja.showModal(); else hoja.setAttribute('open', '') })
  return hoja
}

/** El botón que se tocó ya no está: el foco sigue en lo que mostró (teclado y lector de pantalla). */
function enfocar(el: HTMLElement) { el.tabIndex = -1; el.focus({ preventScroll: true }) }

/** Avance en puntos («3 de 6»). */
const puntos = (n: number, de: number, rotulo: string) => h('div', { class: 'puntos', role: 'img', 'aria-label': rotulo },
  ...Array.from({ length: de }, (_, i) => h('span', { class: i < n ? 'lleno' : '' })))

/**
 * «Invitar a un huésped»: el mensaje listo en el idioma del HUÉSPED (no el de la pantalla) y UN botón de WhatsApp. El link es lo
 * MISMO que codifica su QR (`/r/<código>`), nunca el de este portal. En «Otras formas», el QR en pantalla y la tarjeta A5 (A-008).
 */
function invitar(p: Portal, locales: LocalPub[] | null): HTMLElement[] {
  const link = linkAnfitrion(CLUB_BASE_URL, p.codigo) ?? urlReferente(p.codigo)
  const lugar = lugarDelMensaje(locales)
  const lienzo = qr(urlReferente(p.codigo), `QR ${p.codigo}`).catch(() => null)   // desde ya: sin señal, el QR sirve igual
  const estado = h('p', { class: 'sub', role: 'status' })
  const decir = (txt: string) => { estado.textContent = txt; anunciar(txt) }
  const elLink = h('span', { class: 'link' }, link)
  const mensaje = h('p', { class: 'msj' })
  const enviar = h('a', { class: 'btn', target: '_blank', rel: 'noopener noreferrer' }, t.wa_enviar)
  const enIdioma = (i: IdiomaMensaje) => {
    const txt = mensajeWhatsapp(i, LOCAL.nombre, lugar, link)
    mensaje.lang = i; mensaje.replaceChildren(txt.slice(0, -link.length), elLink)   // el mensaje termina en el link (compartir.ts)
    enviar.setAttribute('href', urlWhatsapp(txt))
  }
  enIdioma('en')
  const copiar = h('button', { type: 'button', class: 'btn sec' }, t.copiar_link)
  copiar.addEventListener('click', async () => {
    let ok = false
    try { await navigator.clipboard.writeText(link); ok = true } catch { getSelection()?.selectAllChildren(elLink) }   // sin permiso o sin API
    decir(ok ? t.link_copiado : t.link_no_copiado)
  })
  const verQr = h('button', { type: 'button', class: 'btn sec' }, t.mostrar_qr)
  verQr.addEventListener('click', async () => {
    const caja = h('div', { class: 'portal-qr' }, await lienzo ?? h('p', { class: 'sub' }, t.qr_sin_dibujo),
      h('p', { class: 'codigo centro' }, p.codigo), h('p', { class: 'sub' }, p.equipo ? t.equipo_indicaciones : t.portal_indicaciones))
    verQr.replaceWith(caja); enfocar(caja); caja.scrollIntoView?.({ block: 'nearest' })
  })
  const imprimir = h('button', { type: 'button', class: 'btn sec' }, t.tarjeta_imprimir) as HTMLButtonElement
  imprimir.addEventListener('click', async () => {
    imprimir.disabled = true; decir(t.tarjeta_generando)
    try {
      const m = await import('./tarjetaReferente')   // la plantilla (fuentes y fotos) baja solo si la piden
      m.bajarArchivo(await m.tarjetaPdf({ negocio: nombreTarjeta(p), codigo: p.codigo, url: urlReferente(p.codigo), lugar }), m.archivoTarjeta(p.codigo, 'pdf'))
      decir(t.tarjeta_descargada)
    }
    catch { decir(t.tarjeta_error) }
    finally { imprimir.disabled = false }
  })
  const boton = h('button', { type: 'button', class: 'btn' }, t.invitar)
  return [boton, crearHoja('hoja-invitar', t.invitar, boton,
    h('p', { class: 'rotulo' }, t.huesped_habla),
    unoDe<IdiomaMensaje>('seg', t.huesped_habla, [['en', t.ingles], ['es', t.espanol]], 'en', enIdioma).el,
    h('p', { class: 'ceja' }, t.mensaje_envia), mensaje, enviar, copiar, estado,
    h('details', {}, h('summary', {}, t.otras_formas), verQr, imprimir))]
}

/** «Usar mis créditos»: el código de canje de siempre, o cuánto falta para el primer crédito. */
function usarCreditos(token: string, p: Portal, porCredito: number | null): HTMLElement[] {
  if (p.equipo || !(p.creditos > 0)) return []
  const boton = h('button', { type: 'button', class: 'btn liso' }, t.usar_creditos)
  return [boton, crearHoja('hoja-creditos', t.usar_creditos, boton,
    modoPortal(p).canje ? seccionCanje(token, 'portal', { ruta: 'canje', titulo: '', txt: t.canje_txt, boton: t.canje_boton })
      : avisoEl('inf', t.canje_no_alcanza(porCredito ? porCredito - p.personas : null)),
    p.vencimiento_meses ? h('p', { class: 'sub chico' }, t.portal_vence(p.vencimiento_meses)) : null)]
}

/** Los movimientos: los 3 últimos y «Ver todo». Nunca nombres de huéspedes (la base no los manda). */
function suGente(p: Portal): HTMLElement {
  const filas = p.movimientos.map((m, i) => h('li', { hidden: i >= 3 },
    h('span', {}, t.mov[m.tipo] ?? m.tipo, h('span', { class: 'f' }, fecha(m.fecha, false))),
    h('span', { class: m.personas > 0 ? 'mas' : 'menos' },
      // el canje se muestra en créditos (lo que el referente canjeó); el resto, en personas
      m.tipo === 'canje' && m.creditos != null ? t.canje_creditos(num(Number(m.creditos)), Number(m.creditos))
        : `${m.personas > 0 ? '+' : '−'}${Math.abs(m.personas)}`)))
  // la base manda hasta 10: con 10 puede haber más, y el botón dice lo que hace
  const todo = h('button', { type: 'button', class: 'btn liso' }, filas.length < 10 ? t.ver_todo : t.ver_ultimos(filas.length))
  todo.addEventListener('click', () => { filas.forEach(f => { f.hidden = false }); todo.remove(); enfocar(filas[3]) })
  return h('section', { class: 'tarjeta su-gente' }, h('h2', {}, t.su_gente),
    filas.length === 0 ? h('p', { class: 'sub' }, t.sin_movimientos) : h('ul', { class: 'movs' }, ...filas), filas.length > 3 && todo)
}

const creditosTxt = (p: Portal) => `${num(p.creditos)} ${p.creditos === 1 ? t.portal_creditos_uno : t.portal_creditos}`

/** Lo del anfitrión en una pantalla: cuánto tiene, cuánto le falta e «Invitar». D7 A (mig 157): el equipo ve personas, no créditos. */
function panelInvitados(token: string, p: Portal, locales: LocalPub[] | null): Hijo[] {
  const x = p.equipo ? null : puntosCredito(p)
  const reserva = urlReservaAnfitrion(p)   // (16-nov) el OpenTable de su local, campaña `referente`; sin link, nada
  return [
    p.equipo
      ? h('section', { class: 'recuadro' },
          h('p', { class: 'ceja' }, t.equipo_titulo),
          h('p', {}, h('strong', {}, t.equipo_mes(Number(p.personas_registradas_mes ?? 0)))),
          h('p', { class: 'sub' }, t.equipo_total(Number(p.personas_registradas ?? 0))))
      : h('section', { class: 'recuadro' },
          h('p', { class: 'saldo' }, h('span', { class: 'num' }, num(p.creditos)),
            h('span', {}, (p.creditos === 1 ? t.portal_creditos_uno : t.portal_creditos) + (p.valor_credito_crc ? ` · ${colones(p.creditos * p.valor_credito_crc)}` : ''))),
          x && puntos(x.llenos, x.de, t.puntos_de(x.llenos, x.de)),
          h('p', {}, h('strong', {}, t.portal_faltan(p.personas_proximo_credito))),
          h('p', { class: 'sub chico' }, t.credito_regla(x?.de ?? 6, p.vencimiento_meses ?? null))),
    ...invitar(p, locales),
    ...usarCreditos(token, p, x?.de ?? null),
    suGente(p),
    reserva && h('a', { class: 'btn sec', href: reserva, target: '_blank', rel: 'noopener noreferrer' }, t.reservar_titulo),
    // el pase es uno por persona: si también es socio, sus botones están en el modo «Socio»
    !p.socio && WALLET_GOOGLE_ACTIVO && h('details', { class: 'en-telefono' }, h('summary', {}, t.pase_telefono), botonWallet(token), botonActualizarPase(token)),
  ]
}

/** Lo último que miraba (modo o «Mi equipo»): cambiar de idioma no lo mueve. En memoria y solo para ESE portal. */
let vistaPortal: { token: string; vista: Vista } | null = null

/** Cuánto se espera a la consulta de encargado antes de dibujar sin ella. */
const ESPERA_EQUIPO_MS = 300

async function paginaPortal(token: string) {
  // mig 283: si es encargado de algún negocio, «Mi equipo». El portal no lo espera: si tarda, se suma al llegar, en un lugar ya
  // guardado (nada se corre bajo el dedo); si falla, nada
  const pedidoEquipo = api<unknown>(`portal/${token}/encargado`)
  // los locales encendidos, solo para nombrar el lugar en el mensaje de WhatsApp (LC-ML); si falla, sin lugar
  const [r, locs] = await Promise.all([api<Portal>(`portal/${token}`), api<LocalPub[]>('locales')])
  if (!r.ok) return pintar(h('h1', {}, t.inicio), avisoEl('err', msgError(r.error)))
  const p = r.data, x = t   // el idioma con el que se dibujó
  const aTiempo = await Promise.race([pedidoEquipo, new Promise<null>(ok => setTimeout(() => ok(null), ESPERA_EQUIPO_MS))])
  const esAnfitrion = p.anfitrion !== false
  // el saldo, también fuera de su pantalla: tocarlo lleva ahí
  const saldo = () => esAnfitrion && h('button', { type: 'button', class: 'recuadro saldo-corto', onclick: () => ir('invitados') },
    p.equipo ? h('span', {}, h('strong', {}, t.equipo_mes(Number(p.personas_registradas_mes ?? 0)))) : h('span', {}, h('strong', {}, creditosTxt(p)), ` ${t.como_anfitrion}`),
    h('span', { 'aria-hidden': 'true' }, '›'))
  // cada panel se arma al abrirlo: la reseña no se marca «mostrada» ni OpenTable carga si no se ve
  const paneles = new Map<Vista, { el: HTMLElement; armar: () => Hijo[] }>()
  const zona = h('div'), lugarEquipo = h('div'), lugarModo = h('div')
  const sumar = (v: Vista, armar: () => Hijo[]) => { const el = h('div', { id: `panel-${v}`, hidden: true }); paneles.set(v, { el, armar }); zona.append(el) }
  if (esAnfitrion) sumar('invitados', () => panelInvitados(token, p, locs.ok && Array.isArray(locs.data) ? locs.data : null))
  if (p.socio) sumar('socio', () => [saldo(), tarjetaResena(token, p), seccionSocio(token, p, p.socio as NonNullable<Portal['socio']>)])
  const grupos: Partial<Record<'segmento' | 'modos', ReturnType<typeof unoDe<Vista>>>> = {}
  let actual: Vista | null = null
  const deAnfitrion = h('div', {}, p.negocio && h('p', { class: 'sub negocio-de' }, p.negocio), lugarEquipo)
  const ponerModos = (inicio: Vista, rotulo: string) => {   // fijo abajo; `modo-lugar` le guarda el espacio
    grupos.modos = unoDe<Vista>('modo', x.modo_rotulo, [[inicio, rotulo], ['socio', x.modo_socio]], null, v => ir(v))
    lugarModo.replaceChildren(h('div', { class: 'modo-lugar' }, grupos.modos.el))
  }
  if (esAnfitrion && p.socio) ponerModos('invitados', x.modo_anfitrion)
  const marcar = () => { grupos.segmento?.marcar(actual); grupos.modos?.marcar(actual === 'equipo' && esAnfitrion ? 'invitados' : actual) }
  const mostrar = (v: Vista) => {
    actual = v; vistaPortal = { token, vista: v }
    for (const [k, panel] of paneles) {
      if (k === v && !panel.el.hasChildNodes()) panel.el.append(...panel.armar().filter(Boolean) as Node[])
      panel.el.hidden = k !== v
    }
    deAnfitrion.hidden = v === 'socio'
    marcar()
  }
  const ir = (v: Vista) => { mostrar(v); scrollTo(0, 0) }
  const conEquipo = (e: Res<unknown>) => {
    const equipo = e.ok ? leerEncargado(e.data) : []
    if (equipo.length > 0) {
      sumar('equipo', () => [saldo(), ...equipo.map(s => seccionEquipo(token, s))])
      if (esAnfitrion) {
        grupos.segmento = unoDe<Vista>('seg', x.que_ver, [['invitados', x.mis_invitados], ['equipo', x.mi_equipo]], null, v => ir(v))
        lugarEquipo.className = 'seg-lugar'; lugarEquipo.replaceChildren(grupos.segmento.el)
      } else if (p.socio) ponerModos('equipo', x.mi_equipo)
      else mostrar('equipo')
      marcar()
    } else if (paneles.size === 0) zona.replaceChildren(e.ok ? avisoEl('inf', x.sin_pase) : avisoEl('err', msgError(e.error)))   // p. ej., se dio de baja y recargó
  }
  if (aTiempo) conEquipo(aTiempo)
  else { if (esAnfitrion) lugarEquipo.className = 'seg-lugar'; void pedidoEquipo.then(conEquipo) }
  const antes = vistaPortal?.token === token && paneles.has(vistaPortal.vista) ? vistaPortal.vista : null
  const primera = antes ?? (esAnfitrion ? 'invitados' : p.socio ? 'socio' : null)
  if (primera) mostrar(primera)
  pintar(h('h1', {}, t.portal_hola(p.nombre)), deAnfitrion, zona, lugarModo)
}

/** Qué guarda «Guardar en mi teléfono» / «Guardar mi QR» y cómo se dice. */
interface ImagenQr {
  codigo: string; url: string; archivo: string; titulo: string; uso: string
  boton: string; principal: boolean; nota?: string
  /** el QR ya está a la vista en la misma pantalla: si la imagen no sale, alcanza con una captura */
  aLaVista?: boolean
  /** la tablet del local: la imagen solo se muestra, con este texto; no se descarga ni se comparte (es un aparato ajeno) */
  soloMostrar?: string
}

/**
 * E8 (22-dic) · «Guardar mi QR»: la persona se queda con su QR aunque cierre la página (guardarQr.ts). La imagen se prepara al
 * dibujar el botón (es solo un QR y texto) para poder compartirla DENTRO del toque, que es lo que exige iOS.
 * (24-dic) También guarda el cupón del turista.
 */
function guardarImagen(o: ImagenQr): HTMLElement {
  const x = t   // el idioma con el que se dibujó
  const estado = h('p', { class: 'sub', role: 'status' })
  const vista = h('div', { class: 'qr-imagen' })
  const decir = (txt: string) => { estado.textContent = txt; anunciar(txt) }
  let lista: { archivo: File; src: string } | null = null
  let enCurso: Promise<{ archivo: File; src: string }> | null = null   // tocar antes de que termine no la arma dos veces
  const preparar = () => (enCurso ??= armar().catch(e => { enCurso = null; throw e }))
  const armar = async () => {
    const c = await imagenQrSocio(await qr(o.url, `QR ${o.codigo}`, IMAGEN.qr, IMAGEN.margen), o.codigo, { titulo: o.titulo, uso: o.uso })
    const b = await new Promise<Blob>((ok, mal) => c.toBlob(v => (v ? ok(v) : mal(new Error('sin imagen'))), 'image/png'))
    return (lista = { archivo: new File([b], o.archivo, { type: 'image/png' }), src: c.toDataURL('image/png') })
  }
  const mostrar = (src: string, txt: string) => {
    vista.replaceChildren(h('img', { src, alt: `${o.titulo}: ${o.codigo}`, width: String(IMAGEN.ancho), height: String(IMAGEN.alto) }))
    decir(txt)
  }
  const boton = h('button', { type: 'button', class: o.principal ? 'btn' : 'btn sec' }, o.boton) as HTMLButtonElement
  boton.addEventListener('click', async () => {
    boton.disabled = true
    try {
      const { archivo, src } = lista ?? await preparar()
      const accion = accionGuardar(navigator)
      if (o.soloMostrar) mostrar(src, o.soloMostrar)
      else if (accion === 'descargar') {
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
    if (o.aLaVista) { decir(x.guardar_captura); return }
    const cod = h('p', { class: 'codigo' }, o.codigo)
    try { vista.replaceChildren(await qr(o.url, `QR ${o.codigo}`), cod); decir(o.soloMostrar ?? x.qr_guardar_captura) }
    catch { vista.replaceChildren(cod); decir(x.qr_guardar_error) }
  }
  void preparar().catch(() => { /* se reintenta al tocar */ })
  const comoEnIphone = !o.soloMostrar && esIOS(navigator) && accionGuardar(navigator) === 'compartir' ? x.qr_guardar_ios : ''
  return h('div', { class: 'guardar-qr' }, boton, h('p', { class: 'sub' }, [o.nota, comoEnIphone].filter(Boolean).join(' ')), estado, vista)
}

/** «Guardar mi QR» del socio (el portal y la tablet del local). */
const seccionGuardarQr = (codigo: string, o: Partial<ImagenQr> = {}) => guardarImagen({ codigo, url: urlSocio(codigo), archivo: archivoQrSocio(codigo),
  titulo: t.qr_img_titulo, uso: t.qr_img_uso, boton: t.qr_guardar, principal: !WALLET_GOOGLE_ACTIVO, nota: t.qr_guardar_txt, ...o })

// ── Mig 283: «Mi equipo», para el ENCARGADO de uno o más negocios ──
// Una sección por negocio a su cargo: avance hacia la meta del mes, el ranking del equipo (nombre de pila y tarjetas; nunca
// datos de clientes), lo ganado (invitaciones y sorpresas) y, con una invitación disponible, su código para la caja.
function seccionEquipo(token: string, s: SeccionEncargado): HTMLElement {
  const x = textosEncargado(s, t, iso => fecha(iso, false))
  return h('section', { class: 'equipo', 'aria-label': x.titulo },
    h('h2', {}, x.titulo),
    h('p', { class: 'sub' }, t.enc_rol),
    h('div', { class: 'recuadro' + (s.tarjetas >= s.meta ? ' ganada' : '') },
      h('p', {}, h('strong', {}, x.avance)), puntos(x.llenos, s.meta, x.avance), h('p', {}, x.meta), h('p', { class: 'sub chico' }, t.enc_meta_txt)),
    // ronda 2: con una invitación disponible, el código /k/ para la caja (el mismo mecanismo que «Canjear»)
    s.invitaciones.some(i => i.estado === 'disponible')
      && seccionCanje(token, 'portal', { ruta: 'invitacion-codigo', titulo: t.enc_codigo_titulo, txt: t.enc_codigo_txt, boton: t.enc_codigo_boton }),
    h('h3', {}, t.enc_ranking),
    s.equipo.length === 0 ? h('p', { class: 'sub' }, t.enc_sin_equipo)
      : h('ol', { class: 'movs' }, ...s.equipo.map((m, i) => h('li', {}, h('span', {}, `${i + 1} · ${m.nombre}`), h('span', { class: m.tarjetas > 0 ? 'mas' : 'sub' }, t.enc_tarjetas(m.tarjetas))))),
    h('h3', {}, t.enc_ganado),
    x.ganado.length === 0 ? h('p', { class: 'sub' }, t.enc_nada) : h('ul', {}, ...x.ganado.map(g => h('li', {}, g))))
}

// ── B2: «Agregar a Google Wallet» (apagado por flag hasta desplegar el Edge) ──
/** Google Wallet va en OTRA pestaña: el pase (o el portal) queda en la suya y no hay nada que recuperar con «atrás». Si el navegador
 * bloquea la pestaña nueva, el botón ya es un link de verdad: el segundo toque la abre siempre. */
function botonWallet(token: string, principal = false): HTMLElement | null {
  if (!WALLET_GOOGLE_ACTIVO || !/^[0-9a-f]{64}$/.test(token)) return null
  const err = h('div')
  const b = h('button', { type: 'button', class: principal ? 'btn' : 'btn sec' }, t.wallet_boton) as HTMLButtonElement
  b.addEventListener('click', async () => {
    b.disabled = true; b.textContent = t.wallet_generando; err.replaceChildren()
    const r = await api<{ url: string }>(`portal/${token}/wallet`, { method: 'POST' })
    if (r.ok && r.data?.url?.startsWith('https://pay.google.com/gp/v/save/')) {
      const link = h('a', { class: b.className, href: r.data.url, target: '_blank', rel: 'noopener noreferrer' }, t.wallet_boton)
      b.replaceWith(link); link.focus(); err.append(h('p', { class: 'sub chico', role: 'status' }, t.wallet_otra_pestana))
      window.open(r.data.url, '_blank', 'noopener,noreferrer')
      return
    }
    b.disabled = false; b.textContent = t.wallet_boton
    err.append(avisoEl('err', r.ok ? t.wallet_error : r.error === 'servicio' || r.error === 'servicio_no_disponible' ? t.wallet_error : msgError(r.error)))
  })
  return h('div', { class: 'wallet' }, b, err)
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

/** El OpenTable del local del socio, con la campaña «local» (el portal y el pase al terminar el alta). */
const reservaDelSocio = (socio: NonNullable<Portal['socio']>) => urlReservaSocio(socio.reserva_url, 'local')

function seccionSocio(token: string, p: Portal, socio: NonNullable<Portal['socio']>): HTMLElement {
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
  // (24-dic) el pase es lo primero: el mismo del alta, con el QR que lee la caja
  const cod = socio.codigo_socio
  const qrBox = h('div', { class: 'socio-qr' })
  if (cod) void qr(urlSocio(cod), `QR ${cod}`).catch(() => null).then(c => qrBox.replaceChildren(c ?? h('p', { class: 'sub' }, t.pase_sin_qr)))
  const pase = cod ? tarjetaPase(p.nombre, cod, qrBox, beneficio && h('p', { class: 'benef beneficio' }, beneficio), activo) : null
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
    !pase && beneficio && h('p', { class: 'beneficio' }, h('strong', {}, beneficio)),
    h('p', {}, activo ? t.socio_activo : t.socio_pendiente),
    // Club compartido (08-nov): texto genérico, no la promo de un local
    activo && vigente !== '' && h('p', {}, t.socio_vale_todos),
    activo && sorpresas > 0 && h('p', {}, t.socio_sorpresa(sorpresas)),
    ...premios.map(p => h('p', {}, t.socio_premio(p.vence_en ? fecha(p.vence_en + 'T12:00:00-06:00', false) : '—'))),
    activo && socio.visitas_mes != null && h('p', { class: 'sub' }, t.socio_visitas(socio.visitas_mes)),
    activo && avanceBox,
    // D 16-nov (el dueño): «Reservar» con el widget de OpenTable armado desde el link del local del socio (mig 179), en el
    // idioma del portal; debajo, el link tal cual. Sin link del local, el rid por defecto. Nada del socio va a OpenTable.
    // Opción B (16-nov): campaña «local» (esta tarjeta vive solo en «Mi Club», que existe solo si hay socio de Local Club).
    tarjetaReservar({ titulo: t.reservar_titulo, txt: t.reservar_txt, boton: t.reservar_boton, abrir: t.reservar_abrir, falla: t.reservar_falla, marco: t.reservar_marco },
      reservaDelSocio(socio), urlWidgetOpenTable(socio.reserva_url, idioma, 'local')),
    activo && retosBox,
    cumpleBox,
    err, baja)
  baja.addEventListener('click', async () => {
    if (!window.confirm(t.socio_baja_confirmar)) return
    baja.disabled = true; err.replaceChildren()
    const r = await api<boolean>(`portal/${token}/baja`, { method: 'POST' })
    if (r.ok) {   // ya no es socio: su QR no identifica nada
      todo.replaceChildren(h('section', { class: 'tarjeta' }, h('h2', {}, t.socio_titulo), avisoEl('ok', t.socio_baja_listo))); anunciar(t.socio_baja_listo); return
    }
    baja.disabled = false; err.append(avisoEl('err', msgError(r.error)))
  })
  // B2 y E8: la billetera y «Guardar mi QR» pegados al pase; «Actualizar mi pase», al final
  const todo = h('div', {}, pase, botonWallet(token, true), cod && seccionGuardarQr(cod), sec, botonActualizarPase(token))
  return todo
}

/** El pase del socio: el del alta y el del portal. */
const tarjetaPase = (nombre: string, cod: string, elQr: HTMLElement, beneficio: Hijo, activo: boolean) =>
  h('section', { class: 'pase', 'aria-label': t.qr_img_titulo },
    h('div', { class: 'cab' },
      h('div', {}, h('p', { class: 'ceja' }, t.socio_titulo), h('p', { class: 'nom' }, nombre)),
      h('img', { src: '/marca/daruma.png', alt: '', width: '29', height: '32' })),
    beneficio, elQr,
    h('p', { class: 'codigo' }, enGrupos(cod, 3)),
    h('p', { class: 'sub chico' }, activo ? t.pase_muestre : t.pase_activa))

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

// ── El alta termina en el pase (24-dic) ─────────────────────────────────────
/** Los datos del pase recién creado, en memoria: cambiar de idioma no lo pide otra vez (y funciona sin señal). */
let paseNuevo: { tok: string; p: Portal } | null = null
let pararTablet: (() => void) | null = null
function olvidarAlta() { altaLista.borrar(); paseNuevo = null }

/** Lo del socio nuevo, por su portal: el alta devuelve solo el link. El token viaja en el pedido, nunca en la pantalla ni en la barra. */
async function traerPase(tok: string): Promise<Res<Portal>> {
  if (paseNuevo?.tok === tok) return { ok: true, data: paseNuevo.p }
  const r = await api<Portal>(`portal/${tok}`)
  if (r.ok && !r.data?.socio?.codigo_socio) return { ok: false, error: 'servicio' }
  if (r.ok) paseNuevo = { tok, p: r.data }
  return r
}

/** Terminó el alta. `tok` = token del portal de la persona nueva; '' si el alta no dio link (ya era socio). */
function pintarAltaLista(tok: string) {
  if (esTablet(location.search)) return pintarAltaTablet(tok)
  if (!tok) {
    pintar(h('h1', {}, t.alta_titulo), avisoEl('ok', t.alta_listo_sin_link))
    anunciar(t.alta_listo_sin_link)
    return
  }
  const espera = h('p', { class: 'cargando' }, t.wallet_generando)
  pintar(h('h1', {}, t.pase_listo('')), espera)
  void traerPase(tok).then(async r => {
    if (!espera.isConnected) return   // cambió de idioma o de página: la dibuja el otro pedido
    if (r.ok) return pintarPase(tok, r.data, espera)
    const otra = h('button', { type: 'button', class: 'btn' }, t.reintentar)
    otra.addEventListener('click', () => pintarAltaLista(tok))
    pintar(h('h1', {}, t.alta_titulo), avisoEl('err', r.error === 'red' ? t.pase_sin_senal : t.pase_error), otra)
  })
}

/** El pase: lo primero que ve el socio nuevo es lo que va a mostrar en la mesa. */
async function pintarPase(tok: string, p: Portal, espera: HTMLElement) {
  const socio = p.socio as NonNullable<Portal['socio']>
  const cod = socio.codigo_socio as string
  const canvas = await qr(urlSocio(cod), `QR ${cod}`).catch(() => null)
  if (!espera.isConnected) return
  // activo (si ya lo usó y recarga): la promo vigente de la base; pendiente: la del alta, que la base todavía no manda
  const activo = socio.estado === 'activo'
  const vigente = activo ? beneficioVigente(socio.promociones) : BENEFICIO_ALTA
  const titulo = t.pase_listo(p.nombre.trim().split(/\s+/)[0] ?? '')
  const reserva = reservaDelSocio(socio)
  // iPhone: solo la imagen hasta que Apple apruebe la billetera
  const conBilletera = WALLET_GOOGLE_ACTIVO && !esIOS(navigator)
  // su portal (baja, cumpleaños, sus datos). Es un botón y no un <a href>: el token pasa directo a la memoria de la pestaña y la
  // barra va de /alta a /p/, así que el link privado no aparece en la pantalla, ni en la barra, ni en el historial
  const datos = h('button', { type: 'button', class: 'btn liso chico' }, t.pase_datos)
  datos.addEventListener('click', () => { tokenPortal(`/p/${tok}`, history); scrollTo(0, 0); void ruta() })
  const imagen = (o: Partial<ImagenQr>) => seccionGuardarQr(cod, { principal: true, aLaVista: true, boton: t.guardar_telefono, nota: t.alta_guarde, ...o })
  pintar(
    h('h1', {}, titulo),
    tarjetaPase(p.nombre, cod, canvas ?? h('p', { class: 'sub' }, t.pase_sin_qr), vigente && h('p', { class: 'benef' }, t.pase_beneficio(vigente)), activo),
    ...(conBilletera ? guardarConBilletera(tok, imagen({ principal: false, boton: t.donde_imagen, nota: t.donde_imagen_txt })) : [imagen({})]),
    reserva && h('a', { class: 'btn sec', href: reserva, target: '_blank', rel: 'noopener noreferrer' }, t.reservar_titulo),
    h('section', { class: 'tarjeta' },
      h('h2', {}, t.pase_como),
      h('ol', { class: 'pasos' }, ...t.pase_pasos.map(x => h('li', {}, x)))),
    datos,
  )
  anunciar(titulo)
}

/** «Guardar en mi teléfono» con billetera: un botón y dos opciones (la billetera o la imagen). */
function guardarConBilletera(tok: string, imagen: HTMLElement): HTMLElement[] {
  const abrir = h('button', { type: 'button', class: 'btn' }, t.guardar_telefono)
  const hoja = crearHoja('hoja-titulo', t.donde_titulo, abrir, botonWallet(tok, true), h('p', { class: 'sub chico' }, t.donde_billetera_txt), imagen)
  return [h('div', { class: 'guardar-qr' }, abrir, h('p', { class: 'sub' }, t.alta_guarde)), hoja]
}

/**
 * «¡Listo!» en la tablet del local (`?tablet=1`): la persona siguiente no ve nada de la anterior. El QR sale solo si lo piden,
 * para sacarle una foto; no se descarga, no va a la billetera ni al portal de la tablet, no sobrevive a una recarga y, si nadie
 * toca la pantalla durante un minuto, vuelve el formulario.
 */
function pintarAltaTablet(tok: string) {
  const txt = tok ? t.alta_listo : t.alta_listo_sin_link
  const guardar = h('div')
  const siguiente = () => { olvidarAlta(); void ruta() }
  const otra = h('button', { type: 'button', class: 'btn sec otra' }, t.alta_otra)
  otra.addEventListener('click', siguiente)
  pintar(h('h1', {}, t.alta_titulo), avisoEl('ok', txt), guardar, otra, h('p', { class: 'sub chico centro' }, t.tablet_borra))
  anunciar(txt)
  pararTablet?.(); pararTablet = vigilarInactividad(siguiente)
  if (!tok) return
  void traerPase(tok).then(r => {
    if (!guardar.isConnected) return
    if (r.ok) { guardar.replaceWith(seccionGuardarQr(r.data.socio?.codigo_socio as string, { principal: true, boton: t.tablet_ver, nota: '', soloMostrar: t.tablet_foto })); return }
    const otraVez = h('button', { type: 'button', class: 'btn' }, t.reintentar)
    otraVez.addEventListener('click', () => pintarAltaTablet(tok))
    guardar.replaceWith(avisoEl('err', r.error === 'red' ? t.pase_sin_senal : t.pase_error), otraVez)
  })
}

/**
 * El formulario en la tablet del local: a medio llenar y sin tocar, a los 2 minutos pregunta y a los 3 se vacía. `hayDatos` mira solo
 * los campos de la persona (Turnstile agrega uno propio) y es falso mientras se envía: vacío o enviando, el reloj no corre. Tocar
 * o escribir lo pone en cero, así que quien lee el aviso de privacidad no pierde nada sin que se le pregunte.
 */
function vigilarFormulario(hayDatos: () => boolean) {
  const vaciar = () => { olvidarAlta(); scrollTo(0, 0); void ruta() }
  const sigue = h('button', { type: 'button', class: 'btn', onclick: () => pregunta.remove() }, t.tablet_sigo)
  const nuevo = h('button', { type: 'button', class: 'btn sec', onclick: vaciar }, t.tablet_nuevo)
  const pregunta = h('div', { class: 'pregunta', role: 'group', 'aria-label': t.tablet_sigue }, h('p', {}, t.tablet_sigue), h('div', { class: 'fila' }, sigue, nuevo))
  pararTablet?.()
  pararTablet = vigilarInactividad(vaciar, { ms: FORM_BORRAR_MS, corre: hayDatos,
    antes: { ms: FORM_AVISAR_MS, mostrar: () => { app.append(pregunta); anunciar(t.tablet_sigue) }, el: pregunta } })
}

async function paginaAlta() {
  const lista = altaLista.leer((performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'reload')
  if (lista !== null) return pintarAltaLista(lista)
  // Formulario a la vista = puede ser otra persona (la tablet del local): el portal que se abrió antes en esta pestaña se
  // olvida. No se distingue de quien abre /alta por error en su teléfono: gana la privacidad; vuelve a entrar con su link.
  tokenPortal.olvidar(); tokenPase.olvidar(); paseNuevo = null
  try { if (esTablet(location.search)) localStorage.setItem(CLAVE_APARATO_LOCAL, '1'); else localStorage.removeItem(CLAVE_APARATO_LOCAL) } catch { /* sin storage */ }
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
  // (24-dic) cada falta se dice al lado de su campo y se va cuando la persona lo toca
  const conFalta = (campo: HTMLInputElement, falta: () => string | null) => {
    const aviso = h('p', { class: 'falta', id: `${campo.id}-falta`, hidden: true })
    const decir = (txt: string | null) => {
      aviso.textContent = txt ?? ''; aviso.hidden = !txt
      if (txt) { campo.setAttribute('aria-invalid', 'true'); campo.setAttribute('aria-describedby', aviso.id) }
      else { campo.removeAttribute('aria-invalid'); campo.removeAttribute('aria-describedby') }
    }
    campo.addEventListener('input', () => decir(null)); campo.addEventListener('change', () => decir(null))
    return { campo, aviso, revisar: () => { const txt = falta(); decir(txt); return !!txt } }
  }
  const fNombre = conFalta(nombre, () => (nombre.value.trim().length < 2 ? t.alta_falta_nombre : null))
  const fWa = conFalta(wa, () => (!wa.value.trim() ? t.alta_falta_whatsapp : null))
  const fMayor = conFalta(mayor, () => (!mayor.checked ? t.alta_mayor_falta : null))
  const fAviso = conFalta(ok, () => (!ok.checked ? t.alta_falta_aviso : null))
  let token = ''
  const widget: { id?: string } = {}
  const form = h('form', {
    onsubmit: async (e: Event) => {
      e.preventDefault(); err.replaceChildren()
      const faltan = [fNombre, fWa, fMayor, fAviso].filter(f => f.revisar())
      if (faltan.length > 0) { faltan[0].campo.focus(); return }
      if (!token) { err.append(avisoEl('err', t.cupon_verifica)); return }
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
        altaLista.guardar(/^[0-9a-f]{64}$/.test(tok) ? tok : '', esTablet(location.search))
        pintarAltaLista(/^[0-9a-f]{64}$/.test(tok) ? tok : '')
        return
      }
      enviar.disabled = false; enviar.textContent = r.error === 'red' ? t.reintentar : t.alta_enviar
      token = ''; ts?.reset(widget.id)
      err.append(avisoEl('err', r.error === 'red' ? t.alta_sin_senal : msgError(r.error)))
    },
  },
    h('label', { for: 'a-nombre' }, t.alta_nombre), nombre, fNombre.aviso,
    h('label', { for: 'a-wa' }, t.alta_whatsapp, h('span', { class: 'ayuda' }, t.alta_whatsapp_ayuda)), wa, fWa.aviso,
    h('fieldset', { class: 'cumple' }, h('legend', {}, t.alta_cumple),
      h('p', { class: 'sub' }, t.alta_cumple_ayuda),
      h('label', { for: 'a-cdia' }, t.alta_cumple_dia), cDia,
      h('label', { for: 'a-cmes' }, t.alta_cumple_mes), cMes,
      h('label', { class: 'check', for: 'a-cpermiso' }, cPermiso, h('span', {}, t.alta_cumple_permiso))),
    filaLocal,
    h('label', { class: 'check', for: 'a-mayor' }, mayor, h('span', {}, t.alta_mayor)), fMayor.aviso,
    h('details', { class: 'aviso-priv' }, h('summary', {}, t.alta_aviso_titulo), ...t.alta_aviso.split('\n').map((p) => h('p', {}, p)),
      h('p', { class: 'sub' }, `(${AVISO_PRIVACIDAD_VERSION})`)),
    h('label', { class: 'check', for: 'a-ok' }, ok, h('span', {}, t.alta_acepto)), fAviso.aviso,
    caja, err, enviar, h('p', { class: 'sub chico centro' }, t.alta_activa))
  pintar(h('h1', {}, t.alta_titulo), h('p', { class: 'beneficio destaca' }, h('strong', {}, textoBeneficio(BENEFICIO_ALTA, idioma)), ' ', t.alta_para),
    h('p', { class: 'sub' }, t.alta_sub), h('section', { class: 'tarjeta alta' }, form))
  if (esTablet(location.search)) vigilarFormulario(() => !enviar.disabled
    && ([nombre, wa, cDia, cMes, selLocal].some(c => c.value !== '') || [ok, mayor, cPermiso].some(c => c.checked)))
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
const deLaPestana = () => { try { return sessionStorage } catch { return null } }
const delNavegador = () => { try { return localStorage } catch { return null } }
/** La tablet del local: la llave no se guarda en la pestaña, solo en memoria: al volver con «atrás» no está (`soltarSiCambio`) y sale el inicio; al recargar, también. */
const enTablet = () => { try { return localStorage.getItem(CLAVE_APARATO_LOCAL) === '1' } catch { return false } }
const tokenPortal = crearTokenPortal(deLaPestana, crearOlvido('p', deLaPestana, delNavegador), enTablet)
const tokenPase = crearTokenPase(deLaPestana, crearOlvido('w', deLaPestana, delNavegador), enTablet)
const altaLista = crearAltaLista(deLaPestana)
// «atrás» y «adelante» pueden devolver una página tal como quedó, con el QR o el portal de otra persona a la vista. El portal (y /w/)
// se saca de la pantalla al congelarse; al volver se repone solo si en esta pestaña sigue siendo el mismo (portalToken.ts), y si no,
// sale el inicio. Así no se ve ni un instante, y quien vuelve a SU portal lo encuentra como lo dejó.
const CON_LLAVE = /^\/[pw]\/?$/
let congelado: Node[] = []
window.addEventListener('pagehide', e => {
  if (!e.persisted || !CON_LLAVE.test(location.pathname)) return
  document.querySelectorAll('dialog').forEach(d => { if (d.open) d.close() })
  congelado = [...app.childNodes]; app.replaceChildren(); aviso.textContent = ''
})
window.addEventListener('pageshow', e => {
  if (!e.persisted) return
  if (CON_LLAVE.test(location.pathname)) {
    const antes = congelado; congelado = []
    if ((/^\/p/.test(location.pathname) ? tokenPortal : tokenPase).soltarSiCambio()) void ruta()
    else app.replaceChildren(...antes)
    return
  }
  if (!/^\/alta\/?$/.test(location.pathname)) return
  olvidarAlta(); tokenPortal.olvidar(); tokenPase.olvidar()
  if (!document.querySelector('#app form')) void ruta()   // estaba en «¡Listo!»; el formulario a medio llenar se respeta
})

function ruta() {
  pararReloj(); pararTablet?.(); pararTablet = null
  aviso.textContent = ''   // lo último que se anunció puede nombrar a la persona anterior
  document.documentElement.lang = idioma
  document.querySelectorAll<HTMLButtonElement>('[data-lang]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.lang === idioma)))
  if (/^\/alta\/?$/.test(location.pathname)) return paginaAlta()
  olvidarAlta()   // E8: al salir del alta a otra página del Club no queda nada de «¡Listo!»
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
