// La lectura de la jornada, igual para «Hoy, en vivo» (`ResumenHoy.tsx`) y la pestaña «En vivo»: un solo pedido a la vez, con
// tope, y qué hacer cuando la red se porta mal. Cada cuánto se pide lo decide la pantalla, llamando a `leer`.
import { useCallback, useEffect, useRef, useState } from 'react'
import { getSnapshotEnVivo } from './ventasEnVivoDatos'
import type { LocalId, SnapshotEnVivo } from './ventasEnVivoTypes'

/** Pasado esto sin un dato nuevo, lo que se ve ya no es «ahora»: se dice de qué hora es. */
export const DATO_VIEJO_MS = 120_000
/** Tope de un pedido: si no contestó, se avisa. Con la red colgada un pedido no falla: no vuelve nunca. */
export const TOPE_PEDIDO_MS = 30_000
/** Va un solo pedido a la vez. El que no volvió en este tiempo se da por perdido y recién ahí sale otro. */
export const PEDIDO_PERDIDO_MS = 5 * 60_000
/** Con la conexión que va y viene, los pedidos que dispara cada vuelta salen con este espacio: si no, uno pisa al otro. */
export const ESPACIO_CONEXION_MS = 10_000

const directo = (f: () => void) => f()

/**
 * `local` vacío = todavía no se sabe cuál: no se lee nada. `fecha` vacía = la jornada en curso; una jornada cerrada no se pone
 * vieja. `pintar` envuelve cada cambio de lo que se ve (tiene que ser estable).
 */
export function useSnapshotEnVivo(local: string | null, fecha = '', pintar: (f: () => void) => void = directo) {
  const clave = `${local ?? ''}|${fecha}`
  const [leido, setLeido] = useState<{ clave: string; snap: SnapshotEnVivo } | null>(null)
  /** La última lectura que falló, con su error (`null` = no contestó). Sin nada = la última anduvo. */
  const [fallo, setFallo] = useState<{ clave: string; error: unknown } | null>(null)
  const [releyendo, setReleyendo] = useState(false)
  /** Se volvió a la pantalla (o volvió la conexión) con un dato viejo y ya se está pidiendo el nuevo. */
  const [volviendo, setVolviendo] = useState(false)
  const turno = useRef({ pedido: 0, clave, datoDe: 0, fallo: false })
  const vuelo = useRef<{ n: number; clave: string; desde: number; tope: ReturnType<typeof setTimeout> } | null>(null)
  /** Los pedidos que dispara la conexión: cuándo salió el último, desde cuándo se espera (0 = no se espera) y el que sigue. */
  const conexion = useRef<{ ultimo: number; primero: number; luego?: ReturnType<typeof setTimeout> }>({ ultimo: 0, primero: 0 })

  /**
   * `espera`: cuánto se aguanta al pedido que ya está en vuelo antes de reemplazarlo. El vigente es siempre el último.
   * `desde`: desde cuándo corre el tope para avisar.
   */
  const leer = useCallback((espera = PEDIDO_PERDIDO_MS, desde = Date.now()) => {
    if (local === null) return
    const t = turno.current
    t.clave = clave
    const v = vuelo.current
    if (v && v.clave === clave && Date.now() - v.desde < espera) return
    if (v) clearTimeout(v.tope)
    const este = ++t.pedido
    // Lo que llega tarde (de otro local u otro día, o de un pedido ya reemplazado) no pisa ni libera nada.
    const vale = () => t.clave === clave && este === t.pedido
    const termino = (mal: { error: unknown } | null, snap?: SnapshotEnVivo) => {
      conexion.current.primero = 0
      t.fallo = mal !== null
      pintar(() => {
        if (snap) setLeido({ clave, snap })
        setFallo(mal && { clave, error: mal.error })
        setReleyendo(false)
        setVolviendo(false)
      })
    }
    const tope = setTimeout(() => { if (vale()) termino({ error: null }) }, desde + TOPE_PEDIDO_MS - Date.now())
    vuelo.current = { n: este, clave, desde: Date.now(), tope }
    const pedido = fecha ? getSnapshotEnVivo(local as LocalId, fecha) : getSnapshotEnVivo(local as LocalId)
    pedido
      .then(s => { if (vale()) { t.datoDe = Date.parse(s.generadoEn); termino(null, s) } }, (error: unknown) => { if (vale()) termino({ error }) })
      .finally(() => {
        clearTimeout(tope)
        if (vuelo.current?.n === este) vuelo.current = null
      })
  }, [local, fecha, clave, pintar])

  useEffect(() => {
    const t = turno.current, c = conexion.current
    t.datoDe = 0
    t.fallo = false
    leer()
    // Al volver a la pantalla o a tener conexión con un dato viejo, no se espera al próximo refresco.
    const alDia = () => !t.fallo && t.datoDe > 0 && (fecha !== '' || Date.now() - t.datoDe <= DATO_VIEJO_MS)
    const noHaceFalta = () => document.visibilityState === 'hidden' || alDia()
    // Al volver a la pantalla, al pedido en vuelo se le respeta el tope.
    const alVolver = () => {
      if (noHaceFalta()) return
      pintar(() => setVolviendo(true))
      leer(TOPE_PEDIDO_MS)
    }
    // Sin conexión el pedido en vuelo ya se perdió: sale otro. Si la conexión va y viene, salen espaciados y el tope corre
    // desde el primero. Con el aviso ya puesto se relee sin sacarlo, para que «Reintentar» siga a mano.
    const alConectar = () => {
      clearTimeout(c.luego)
      if (noHaceFalta()) return
      const ya = Date.now(), falta = c.ultimo + ESPACIO_CONEXION_MS - ya
      if (falta > 0) { c.luego = setTimeout(alConectar, falta); return }
      c.ultimo = ya
      if (c.primero === 0) c.primero = ya
      if (!t.fallo) pintar(() => setVolviendo(true))
      leer(0, c.primero)
    }
    document.addEventListener('visibilitychange', alVolver)
    window.addEventListener('online', alConectar)
    return () => {
      document.removeEventListener('visibilitychange', alVolver)
      window.removeEventListener('online', alConectar)
      clearTimeout(c.luego)
      c.ultimo = 0
      c.primero = 0
      t.clave = ''
      if (vuelo.current) clearTimeout(vuelo.current.tope)
      vuelo.current = null
    }
  }, [leer, fecha, pintar])

  const reintentar = () => { setReleyendo(true); leer(0) }
  return {
    snap: leido?.clave === clave ? leido.snap : null,
    fallo: fallo?.clave === clave ? fallo : null,
    releyendo, volviendo, leer, reintentar,
  }
}

/** Por qué no se pudo leer y qué hacer, para la persona. Nunca el texto de la base. */
export function queHacer(error: unknown): string {
  const m = error && typeof error === 'object' && 'message' in error ? String(error.message) : ''
  if (/JWT|token/i.test(m)) return 'Puede que la sesión se haya vencido. Tocá «Reintentar»; si sigue, salí y volvé a entrar.'
  if (error === null || /fetch|network|load failed|timeout|abort/i.test(m)) return 'La base no contestó. Revisá internet y tocá «Reintentar».'
  return 'Tocá «Reintentar». Si sigue, avisá a la gerencia.'
}
