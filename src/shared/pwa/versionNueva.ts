// Aviso «Hay una versión nueva de la app» (R47, incidente del 9-dic).
//
// Antes: el sw.js se activaba solo (skipWaiting) y main.tsx recargaba en `controllerchange`; la revisión corría solo al
// arrancar y cada 60 min, nunca al volver a primer plano. La PWA de la PC, abierta días enteros y minimizada (timers
// frenados), siguió mostrando la versión vieja horas después del deploy. Y si la recarga automática llegaba, se llevaba
// puesto lo que la persona tuviera a medio llenar.
//
// Ahora: el SW nuevo se instala y ESPERA (skipWaiting: false en vite.config.ts). Este detector lo ve (al abrir, al volver
// a primer plano, al volver la red y cada INTERVALO_MS) y prende el aviso; de día la recarga ocurre SOLO cuando la persona
// toca «Actualizar». Sin conexión no revisa ni muestra nada nuevo.
//
// Excepción (decisión del dueño, 10-dic): los equipos que nadie toca (tablet, PC de caja abierta días) se actualizan SOLOS
// de madrugada, de 03:00 a 05:00 hora de Costa Rica, si hay una versión esperando y nadie tocó el equipo en QUIETO_MS.
//
// Todo lo del navegador entra por `DepsDetector` para que la lógica se pruebe sin un SW real (versionNueva.test.ts).

import { horaCR } from '../utils'

export interface SwLike {
  state: string
  postMessage(msg: unknown): void
  addEventListener(type: 'statechange', fn: () => void): void
}
export interface RegistroLike {
  waiting: SwLike | null
  installing: SwLike | null
  update(): Promise<unknown>
  addEventListener(type: 'updatefound', fn: () => void): void
}
export interface DepsDetector {
  /** El registro del SW de la app (undefined si no hay). */
  registro: () => Promise<RegistroLike | undefined>
  /** ¿Hay un SW controlando la página? Sin control es la primera instalación: no hay versión «vieja». */
  hayControlador: () => boolean
  onControllerChange: (fn: () => void) => void
  /** Commit desplegado según {BASE}version.json (con cache-bust); null si no se pudo leer. */
  commitDesplegado: () => Promise<string | null>
  commitActual: string
  enLinea: () => boolean
  recargar: () => void
  ahora: () => number
  programar: (fn: () => void, ms: number) => void
  /** Momento (ms) del último toque o tecla de la persona en este equipo; -Infinity si nunca. */
  ultimoToque: () => number
}

export interface EstadoVersion {
  /** Hay una versión nueva lista: se muestra el aviso. */
  hayNueva: boolean
  /** La persona tocó «Actualizar» y se está activando. */
  actualizando: boolean
}

/** Revisión periódica con la app abierta (además de al abrir, al volver a primer plano y al volver la red). */
export const INTERVALO_MS = 10 * 60_000
/** Dos revisiones seguidas (foco + visibilidad) no se repiten antes de esto. */
export const ESPACIO_MIN_MS = 30_000
/** version.json ya cambió pero el sw.js todavía no (CDN de Pages, max-age=600): reintentos cortos. */
export const REINTENTO_MS = 60_000
export const MAX_REINTENTOS = 15
/** Respaldo: si tras pedir la activación no llega ni `activated` ni `controllerchange`, se recarga igual. Largo a propósito:
 *  el SW viejo no se suelta mientras tenga pedidos en curso, y recargar antes deja la página vieja bajo el SW nuevo
 *  (visto en el E2E con 4 s). */
export const ESPERA_ACTIVACION_MS = 30_000

/** Franja de actualización sola, hora de Costa Rica: [03:00, 05:00). */
export const MADRUGADA_DESDE_H = 3
export const MADRUGADA_HASTA_H = 5
/** «Nadie lo toca»: sin toques ni teclas en este tiempo. */
export const QUIETO_MS = 15 * 60_000

/** ¿El instante `t` cae entre las 03:00 y las 05:00 de Costa Rica? Independiente de la zona horaria del equipo (R10). */
export function esMadrugadaCR(t: number): boolean {
  const h = Number(horaCR(t).slice(0, 2))
  return h >= MADRUGADA_DESDE_H && h < MADRUGADA_HASTA_H
}

export const MSG_SKIP_WAITING = { type: 'SKIP_WAITING' } as const

export interface DetectorVersion {
  revisar(forzar?: boolean): Promise<void>
  actualizar(): Promise<void>
  getSnapshot(): EstadoVersion
  subscribe(fn: () => void): () => void
}

export function crearDetectorVersion(d: DepsDetector): DetectorVersion {
  let estado: EstadoVersion = { hayNueva: false, actualizando: false }
  const oyentes = new Set<() => void>()
  const vigilados = new WeakSet<object>()
  let ultima = -Infinity
  let reintentos = 0
  let reintentoProgramado = false
  let pedido = false
  let recargado = false

  const set = (p: Partial<EstadoVersion>) => {
    const nuevo = { ...estado, ...p }
    if (nuevo.hayNueva === estado.hayNueva && nuevo.actualizando === estado.actualizando) return
    estado = nuevo
    oyentes.forEach(f => f())
    if (estado.hayNueva) quizasMadrugada()
  }
  // De madrugada y sin nadie usando el equipo, se actualiza sin esperar el toque.
  const quizasMadrugada = () => {
    if (!estado.hayNueva || estado.actualizando) return
    const t = d.ahora()
    if (esMadrugadaCR(t) && t - d.ultimoToque() >= QUIETO_MS) void actualizar()
  }
  const recargarUnaVez = () => {
    if (recargado) return
    recargado = true
    d.recargar()
  }
  const mirarEspera = (reg: RegistroLike) => {
    if (reg.waiting && d.hayControlador()) set({ hayNueva: true })
  }
  const vigilar = (reg: RegistroLike) => {
    if (vigilados.has(reg)) return
    vigilados.add(reg)
    reg.addEventListener('updatefound', () => {
      const nuevo = reg.installing
      if (!nuevo) return
      nuevo.addEventListener('statechange', () => { if (nuevo.state === 'installed') mirarEspera(reg) })
    })
  }

  // Otra pestaña tocó «Actualizar» (o primera instalación): solo recargamos si lo pidió ESTA página. Si había una versión
  // controlando y cambió sin pedirlo, esta página sigue con el código viejo: se avisa para que la persona recargue.
  let habiaControlador = d.hayControlador()
  d.onControllerChange(() => {
    if (pedido) { recargarUnaVez(); return }
    if (habiaControlador) set({ hayNueva: true })
    habiaControlador = true
  })

  const reintentar = () => {
    if (reintentoProgramado || estado.hayNueva || reintentos >= MAX_REINTENTOS) return
    reintentoProgramado = true
    d.programar(() => {
      reintentoProgramado = false
      reintentos += 1
      void revisarSw().then(() => { if (!estado.hayNueva) reintentar() })
    }, REINTENTO_MS)
  }

  const revisarSw = async (): Promise<RegistroLike | undefined> => {
    const reg = await d.registro().catch(() => undefined)
    if (!reg) return undefined
    vigilar(reg)
    mirarEspera(reg)
    await reg.update().catch(() => {})
    mirarEspera(reg)
    return reg
  }

  const revisar = async (forzar = false) => {
    quizasMadrugada()   // el SW que espera ya está instalado: activarlo no necesita red
    if (estado.actualizando || !d.enLinea()) return
    const t = d.ahora()
    if (!forzar && t - ultima < ESPACIO_MIN_MS) return
    ultima = t
    await revisarSw()
    if (estado.hayNueva) return
    const commit = await d.commitDesplegado().catch(() => null)
    if (commit && commit !== d.commitActual) { reintentos = 0; reintentar() }
  }

  async function actualizar() {
    if (estado.actualizando) return
    set({ actualizando: true })
    pedido = true
    const reg = await d.registro().catch(() => undefined)
    const nuevo = reg?.waiting
    if (nuevo) {
      // Se recarga cuando ESTE SW quedó activo (la navegación ya la atiende él), o en `controllerchange`, lo que llegue primero.
      nuevo.addEventListener('statechange', () => { if (nuevo.state === 'activated') recargarUnaVez() })
      nuevo.postMessage(MSG_SKIP_WAITING)
      d.programar(recargarUnaVez, ESPERA_ACTIVACION_MS)
    } else {
      recargarUnaVez()
    }
  }

  return {
    revisar,
    actualizar,
    getSnapshot: () => estado,
    subscribe: fn => { oyentes.add(fn); return () => { oyentes.delete(fn) } },
  }
}

// ── Instancia de la app ────────────────────────────────────────────────────────────────────────────────────────────
let actual: DetectorVersion | null = null
export function detectorVersion(): DetectorVersion | null { return actual }
/** Solo pruebas. */
export function _ponerDetector(d: DetectorVersion | null) { actual = d }

/** Registra el SW y arranca el detector. Lo llama main.tsx una vez. */
export function iniciarAvisoVersion(base: string, commitActual: string): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
  const sw = navigator.serviceWorker
  let ultimoToque = -Infinity
  const toque = () => { ultimoToque = Date.now() }
  window.addEventListener('pointerdown', toque, { capture: true, passive: true })
  window.addEventListener('keydown', toque, { capture: true, passive: true })
  // updateViaCache:'none': el navegador revalida sw.js sin su caché HTTP en cada chequeo (Pages da max-age=600;
  // _handoff/PROD-SW-RCA.md). El plugin no expone esa opción: por eso el registro es manual (injectRegister: null).
  sw.register(`${base}sw.js`, { updateViaCache: 'none', scope: base })
    .catch(err => console.error('SW register falló:', err))

  const det = crearDetectorVersion({
    registro: () => sw.getRegistration(base) as Promise<RegistroLike | undefined>,
    hayControlador: () => !!sw.controller,
    onControllerChange: fn => sw.addEventListener('controllerchange', fn),
    commitDesplegado: () => fetch(`${base}version.json?t=${Date.now()}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((v: { commit?: unknown } | null) => (v && typeof v.commit === 'string' ? v.commit : null))
      .catch(() => null),
    commitActual,
    enLinea: () => navigator.onLine !== false,
    recargar: () => window.location.reload(),
    ahora: () => Date.now(),
    programar: (fn, ms) => { window.setTimeout(fn, ms) },
    ultimoToque: () => ultimoToque,
  })
  actual = det

  void det.revisar(true)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void det.revisar() })
  window.addEventListener('focus', () => void det.revisar())
  window.addEventListener('online', () => void det.revisar(true))
  window.setInterval(() => void det.revisar(), INTERVALO_MS)
}
