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

/**
 * (24-dic) Cuándo se olvidó por última vez la llave en ESTA pestaña. Hace falta aparte de sessionStorage: si en el medio hubo otro sitio,
 * Chrome vuelve con «atrás» a la página de antes con una copia VIEJA de sessionStorage, y recargarla también lee esa copia. localStorage
 * sí vuelve al día (medido en Chrome, congelada y recargada) y, a diferencia de una cookie, no viaja al servidor. Guarda solo un número al
 * azar por pestaña y una hora: ni la llave ni datos de nadie. Por pestaña, para que abrir /alta en otra no cierre el portal de esta.
 */
export interface Olvido {
  /** La hora anotada; 0 si no se pudo. `crear`: si la pestaña todavía no tiene número, se le pone. Al olvidar no hace falta: sin
   *  número, nunca hubo una llave. */
  anotar(crear: boolean): number
  /** null = no se sabe (sin almacén, o alguien borró los datos del sitio). */
  desde(): number | null
}
export const CLAVE_PESTANA = 'club.pestana'
const PESTANAS_MAX = 50
export function crearOlvido(prefijo: 'p' | 'w', almacen: () => Almacen | null, comun: () => Almacen | null, ahora: () => number = Date.now): Olvido {
  const clave = `club.olvido.${prefijo}`
  const pestana = (crear = false) => {
    const a = almacen(), v = a?.getItem(CLAVE_PESTANA)
    if (v || !crear) return v || null
    const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), x => x.toString(36).padStart(2, '0')).join('')
    a?.setItem(CLAVE_PESTANA, id)
    return a?.getItem(CLAVE_PESTANA) ?? null
  }
  const leer = (): Array<[string, number]> => {
    try { const v = JSON.parse(comun()?.getItem(clave) || '[]'); return Array.isArray(v) ? v.filter(x => Array.isArray(x) && typeof x[1] === 'number') : [] } catch { return [] }
  }
  const desde = () => { try { const id = pestana(); return leer().find(x => x[0] === id)?.[1] ?? null } catch { return null } }
  return {
    anotar(crear) {
      try {
        const id = pestana(crear), h = ahora()
        if (!id) return 0
        comun()?.setItem(clave, JSON.stringify([[id, h], ...leer().filter(x => x[0] !== id)].slice(0, PESTANAS_MAX)))
        return desde() === h ? h : 0
      } catch { return 0 }
    },
    desde,
  }
}

/** La tablet del local queda marcada al abrir `/alta?tablet=1` (y se desmarca con un `/alta` común): ahí no se guarda ninguna llave. */
export const CLAVE_APARATO_LOCAL = 'club.tablet'

/** El token de /{prefijo}/{token}: lo saca de la barra (replaceState a /{prefijo}/) y lo guarda en memoria y en el
 *  almacén de esta pestaña; en /{prefijo}/ (después de limpiar, al cambiar de idioma o al recargar) lo devuelve de ahí. */
export function crearTokenRuta(prefijo: 'p' | 'w', clave: string, almacen: () => Almacen | null, olvido?: Olvido, soloMemoria: () => boolean = () => false) {
  let enMemoria: string | null = null
  let hora = 0           // cuándo se abrió el link: lo olvidado después de esa hora no vuelve
  let cerrado = false    // volvió congelada y no se pudo saber: no se vuelve a leer del almacén
  const borrar = () => { try { almacen()?.removeItem?.(clave); almacen()?.removeItem?.(`${clave}.h`) } catch { /* sin storage */ } }
  const conToken = new RegExp(`^/${prefijo}/([^/]+)/?$`)
  const sinToken = new RegExp(`^/${prefijo}/?$`)
  /** El token para esta ruta (o null si no es la ruta). Si viene en la ruta, la limpia. */
  function token(pathname: string, historial: Historial): string | null {
    const m = pathname.match(conToken)
    if (m) {
      const tok = m[1].toLowerCase()
      enMemoria = tok; cerrado = false
      hora = olvido?.anotar(true) ?? 0   // el portal que se abrió antes en esta pestaña tampoco vuelve
      if (soloMemoria()) borrar()
      else try { almacen()?.setItem(clave, tok); almacen()?.setItem(`${clave}.h`, String(hora)) } catch { /* sin storage: queda en memoria */ }
      historial.replaceState(null, '', `/${prefijo}/`)
      return tok
    }
    if (!sinToken.test(pathname) || cerrado) return null
    if (enMemoria) return enMemoria
    try {
      const tok = almacen()?.getItem(clave) || null
      hora = Number(almacen()?.getItem(`${clave}.h`) || 0)
      // hora 0 = no se pudo anotar, o lo guardó la versión anterior: vale mientras no haya un olvido. Con hora, tiene que estar la anotación
      const desde = olvido ? olvido.desde() ?? (hora ? Infinity : 0) : 0
      enMemoria = tok && desde <= hora ? tok : null
    } catch { enMemoria = null }
    return enMemoria
  }
  return Object.assign(token, {
    /** Lo borra de la memoria y de la pestaña (E8: la persona siguiente en la tablet del local). */
    olvidar() {
      enMemoria = null
      olvido?.anotar(false)
      borrar()
    },
    /** Al volver con «atrás» o «adelante» a una página congelada: si en la pestaña ya no está ESTE token (se olvidó o es de
     *  otra persona), suelta el de la memoria y devuelve true: hay que dibujar de nuevo. Si no se puede saber: también. */
    soltarSiCambio(): boolean {
      let guardado: string | null = null
      try { guardado = almacen()?.getItem(clave) || null } catch { /* sin storage */ }
      const desde = olvido ? olvido.desde() : 0
      if (enMemoria !== null && guardado === enMemoria && desde !== null && desde <= hora) return false
      enMemoria = null; cerrado = desde === null
      return true
    },
  })
}

export const crearTokenPortal = (almacen: () => Almacen | null, olvido?: Olvido, soloMemoria?: () => boolean) => crearTokenRuta('p', CLAVE_TOKEN_PORTAL, almacen, olvido, soloMemoria)
export const crearTokenPase = (almacen: () => Almacen | null, olvido?: Olvido, soloMemoria?: () => boolean) => crearTokenRuta('w', CLAVE_TOKEN_PASE, almacen, olvido, soloMemoria)

/**
 * E8 (22-dic) · La pantalla «¡Listo!» del alta. Cambiar de idioma o recargar volvía al formulario y el socio nuevo perdía
 * su QR y su link (anotarse otra vez no se los devuelve). Mismo cuidado que el token del portal: en memoria y en el
 * sessionStorage de ESTA pestaña, nunca en la barra. Se guarda lo mínimo: el token ('' si el alta no dio link) y hasta
 * cuándo vale (10 minutos). Ni nombre, ni teléfono, ni código.
 *
 *  · Al cargar /alta solo se recupera si la persona RECARGÓ; si se abre /alta de nuevo o se vuelve con «atrás» (la tablet
 *    del local con otra persona), se borra y sale el formulario.
 *  · Lo borran también las demás páginas del Club y «Anotar a otra persona» (main.ts).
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
  return {
    /** `soloMemoria` (24-dic, la tablet del local): no sobrevive a una recarga; la puede hacer la persona siguiente. */
    guardar(token: string, soloMemoria = false) {
      if (soloMemoria) borrar()
      enMemoria = token
      if (soloMemoria) return
      try { almacen()?.setItem(CLAVE_ALTA_LISTA, JSON.stringify({ t: token, h: ahora() + ALTA_LISTA_MS })) } catch { /* queda en memoria */ }
    },
    /** El token ('' = alta sin link) o null si no hay un alta recién terminada. */
    leer(recargada: boolean): string | null {
      if (enMemoria !== null) return enMemoria
      try {
        const v = JSON.parse(almacen()?.getItem(CLAVE_ALTA_LISTA) || 'null') as { t?: unknown; h?: unknown } | null
        if (recargada && v && typeof v.t === 'string' && TOKEN_ALTA.test(v.t) && typeof v.h === 'number'
            && v.h > ahora() && v.h <= ahora() + ALTA_LISTA_MS) return (enMemoria = v.t)
      } catch { /* dato roto o sin storage */ }
      borrar()
      return null
    },
    borrar,
  }
}
