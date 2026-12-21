/**
 * Saludo de cumpleaños pendiente de marcar «enviado» (Inicio de owner y manager, mig 290). Se guarda en el teléfono: la
 * PWA del iPhone puede recargar al volver de WhatsApp. Sin dependencias, para que `useAuth` lo borre al cerrar sesión.
 * Ronda 3 (19-dic): lleva el id del usuario y el local; solo se muestra a ese mismo usuario en ese mismo local. Guarda
 * solo ids y el nombre de pila que ya muestra la lista; vence a las 6 horas.
 * `abierto` = WhatsApp ya se abrió (computadora) y falló el marcado: el reintento es solo «Marcar enviado».
 */
export interface CumplePendiente { miembro: string; nombre: string; usuario: string; local: string; en: number; abierto?: boolean }
export const CLAVE_PENDIENTE = 'club.cumple.pendiente'
const VENCE_PENDIENTE_MS = 6 * 3600_000

export function leerPendiente(ahora = Date.now()): CumplePendiente | null {
  try {
    const p = JSON.parse(globalThis.localStorage?.getItem(CLAVE_PENDIENTE) ?? 'null') as CumplePendiente | null
    return p && typeof p.miembro === 'string' && typeof p.usuario === 'string' && p.usuario !== '' && typeof p.local === 'string'
      && p.local !== '' && typeof p.en === 'number' && ahora - p.en < VENCE_PENDIENTE_MS ? p : null
  } catch { return null }
}

/** ¿Es de este usuario y de este local? Si falta cualquiera de los dos, no. */
export const pendienteDe = (p: CumplePendiente | null, usuario: string | null | undefined, local: string | null | undefined): boolean =>
  !!p && !!usuario && !!local && p.usuario === usuario && p.local === local

/** Pendiente nueva con la hora de ahora. */
export const nuevaPendiente = (miembro: string, nombre: string, usuario: string, local: string, abierto = false): CumplePendiente =>
  ({ miembro, nombre, usuario, local, en: Date.now(), ...(abierto ? { abierto: true } : {}) })

export function guardarPendiente(p: CumplePendiente | null): void {
  try {
    if (p) globalThis.localStorage?.setItem(CLAVE_PENDIENTE, JSON.stringify(p))
    else globalThis.localStorage?.removeItem(CLAVE_PENDIENTE)
  } catch { /* sin almacenamiento: se pregunta solo mientras la página siga abierta */ }
}

/** Al cerrar sesión (useAuth, evento SIGNED_OUT): se borra. */
export const olvidarPendienteCumple = () => guardarPendiente(null)
