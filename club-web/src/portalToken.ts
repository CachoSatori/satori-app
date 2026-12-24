/**
 * Revisión de seguridad #214, hallazgo 2 (privacidad): el link del portal (/p/{token}) es una llave. Apenas carga, se saca
 * de la barra de direcciones (history.replaceState a /p/, el mismo patrón que /b/ de la baja del turista) para que no
 * quede a la vista, en el historial ni al copiar la barra. A diferencia de /b/, el portal se recorre (idioma, pestañas) y
 * se recarga: el token queda en memoria y en sessionStorage de ESTA pestaña (se borra al cerrarla; ningún script de
 * terceros corre en el origen del Club). Recargar /p/ en la misma pestaña vuelve al portal; en otra pestaña, /p/ sin token
 * muestra el inicio (el socio vuelve a entrar por su link de WhatsApp).
 */
export const CLAVE_TOKEN_PORTAL = 'club.portal'

export interface Almacen { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem?(k: string): void }
export interface Historial { replaceState(data: unknown, unused: string, url?: string | URL | null): void }

/** (16-nov) Mismo cuidado para /w/{token}, el botón «Canjear» del pase de Wallet: su token también es una llave. */
export const CLAVE_TOKEN_PASE = 'club.pase'

/** El token de /{prefijo}/{token}: lo saca de la barra (replaceState a /{prefijo}/) y lo guarda en memoria y en el
 *  almacén de esta pestaña; en /{prefijo}/ (después de limpiar, al cambiar de idioma o al recargar) lo devuelve de ahí. */
export function crearTokenRuta(prefijo: 'p' | 'w', clave: string, almacen: () => Almacen | null) {
  let enMemoria: string | null = null
  const conToken = new RegExp(`^/${prefijo}/([^/]+)/?$`)
  const sinToken = new RegExp(`^/${prefijo}/?$`)
  /** El token para esta ruta (o null si no es la ruta). Si viene en la ruta, la limpia. */
  function token(pathname: string, historial: Historial): string | null {
    const m = pathname.match(conToken)
    if (m) {
      const tok = m[1].toLowerCase()
      enMemoria = tok
      try { almacen()?.setItem(clave, tok) } catch { /* sin storage: queda en memoria */ }
      historial.replaceState(null, '', `/${prefijo}/`)
      return tok
    }
    if (!sinToken.test(pathname)) return null
    if (enMemoria) return enMemoria
    try { enMemoria = almacen()?.getItem(clave) || null } catch { enMemoria = null }
    return enMemoria
  }
  return Object.assign(token, {
    /** Lo borra de la memoria y de la pestaña (E8: la persona siguiente en la tablet del local). */
    olvidar() {
      enMemoria = null
      try { almacen()?.removeItem?.(clave) } catch { /* sin storage */ }
    },
    /** Al volver con «atrás» o «adelante» a una página congelada: si en la pestaña ya no está ESTE token (se borró o es de
     *  otra persona), suelta el de la memoria y devuelve true: hay que dibujar de nuevo. Sin storage no se sabe: también. */
    soltarSiCambio(): boolean {
      let guardado: string | null = null
      try { guardado = almacen()?.getItem(clave) || null } catch { /* sin storage */ }
      if (enMemoria !== null && guardado === enMemoria) return false
      enMemoria = null
      return true
    },
  })
}

export const crearTokenPortal = (almacen: () => Almacen | null) => crearTokenRuta('p', CLAVE_TOKEN_PORTAL, almacen)
export const crearTokenPase = (almacen: () => Almacen | null) => crearTokenRuta('w', CLAVE_TOKEN_PASE, almacen)

/**
 * E8 (22-dic) · La pantalla «¡Listo!» del alta. Cambiar de idioma o recargar volvía al formulario y el socio nuevo perdía
 * su QR y su link (anotarse otra vez no se los devuelve). Mismo cuidado que el token del portal: en memoria y en el
 * sessionStorage de ESTA pestaña, nunca en la barra. Se guarda lo mínimo: el token ('' si el alta no dio link) y hasta
 * cuándo vale (10 minutos). Ni nombre, ni teléfono, ni código.
 *
 *  · Al cargar /alta solo se recupera si la persona RECARGÓ; si se abre /alta de nuevo o se vuelve con «atrás» (la tablet
 *    del local con otra persona), se borra y sale el formulario.
 *  · Lo borran también las demás páginas del Club y «Anotar a otra persona» (main.ts).
 *  · La excepción es volver de Google Wallet (la marca `b`): sin guardar allá, la persona perdía su QR. Nunca en la tablet.
 *  · En la tablet del local (`?tablet=1`) no se guarda en la pestaña: ni recargando vuelve (tabletLocal.ts).
 */
export const CLAVE_ALTA_LISTA = 'club.alta'
export const ALTA_LISTA_MS = 10 * 60_000
const TOKEN_ALTA = /^([0-9a-f]{64})?$/

export function crearAltaLista(almacen: () => Almacen | null, ahora: () => number = Date.now) {
  let enMemoria: string | null = null   // mientras la pantalla sigue abierta no vence: ya está a la vista
  const borrar = () => {
    enMemoria = null
    try { almacen()?.removeItem?.(CLAVE_ALTA_LISTA) } catch { /* sin storage */ }
  }
  /** Lo guardado en la pestaña, si está sano y no venció. */
  const guardado = (): { t: string; h: number; b?: unknown } | null => {
    try {
      const v = JSON.parse(almacen()?.getItem(CLAVE_ALTA_LISTA) || 'null') as { t?: unknown; h?: unknown; b?: unknown } | null
      if (v && typeof v.t === 'string' && TOKEN_ALTA.test(v.t) && typeof v.h === 'number' && v.h > ahora() && v.h <= ahora() + ALTA_LISTA_MS) return { t: v.t, h: v.h, b: v.b }
    } catch { /* dato roto o sin storage */ }
    return null
  }
  return {
    /** `soloMemoria` (24-dic, la tablet del local): no sobrevive a una recarga; la puede hacer la persona siguiente. */
    guardar(token: string, soloMemoria = false) {
      if (soloMemoria) borrar()
      enMemoria = token
      if (soloMemoria) return
      try { almacen()?.setItem(CLAVE_ALTA_LISTA, JSON.stringify({ t: token, h: ahora() + ALTA_LISTA_MS })) } catch { /* queda en memoria */ }
    },
    /** Sale a Google Wallet desde el pase: si vuelve con «atrás» en los próximos 10 minutos, sigue siendo la misma persona. */
    irABilletera() {
      if (!enMemoria) return
      try { almacen()?.setItem(CLAVE_ALTA_LISTA, JSON.stringify({ t: enMemoria, h: ahora() + ALTA_LISTA_MS, b: 1 })) } catch { /* queda en memoria */ }
    },
    /** ¿Volvió con «atrás» de la billetera? Vale una sola vez: la marca se gasta. */
    volvioDeBilletera(): boolean {
      const v = guardado()
      if (!v || v.b !== 1 || (enMemoria !== null && enMemoria !== v.t)) return false
      enMemoria = v.t
      try { almacen()?.setItem(CLAVE_ALTA_LISTA, JSON.stringify({ t: v.t, h: v.h })) } catch { /* queda en memoria */ }
      return true
    },
    /** El token ('' = alta sin link) o null si no hay un alta recién terminada. */
    leer(recargada: boolean): string | null {
      if (enMemoria !== null) return enMemoria
      const v = recargada ? guardado() : null
      if (v) return (enMemoria = v.t)
      borrar()
      return null
    },
    borrar,
  }
}
