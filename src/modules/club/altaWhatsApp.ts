/**
 * D1 (14-nov, el dueño) · Alta de socio en caja: al terminar, el enlace «Mandarle su link por WhatsApp ↗».
 *
 * Mismo mecanismo que el aviso de canje (`avisoCanje`: un `https://wa.me/<tel>?text=…` que abre WhatsApp con el
 * texto armado; lo manda el cajero a mano) y el mismo link que «⎘ Link del portal» de Miembros.
 *
 * Mig 156 (firma del dueño, 14-nov 06:04): `club_socio_alta_caja` devuelve `token_portal` del socio que ESA alta acaba
 * de crear, también al cajero. Si el número ya era de alguien (socio dado de baja que vuelve, anfitrión), viene null:
 * owner y manager lo piden con `club_miembro_token` (solo para ellos, mig 150); al cajero no se le muestra el enlace y
 * el link lo manda un manager desde Miembros.
 *
 * El texto lo lee el CLIENTE: va de «usted» (lo cuida `altaWhatsApp.test.ts` con la misma expresión que el pase).
 */
import { waNumber } from '../cash/comprobante'

/** Primer nombre, para el saludo («Ana María Pérez» → «Ana»). */
const nombrePila = (nombre: string) => nombre.trim().split(/\s+/)[0] ?? ''

/** Texto del mensaje de bienvenida con el link del portal. */
export function textoAltaWhatsApp(nombre: string, urlPortal: string): string {
  const pila = nombrePila(nombre)
  return `${pila ? `Hola, ${pila}. ` : 'Hola. '}Le damos la bienvenida al Local Club de Satori. ` +
    `Este es su portal, con su QR de socio: ${urlPortal}\n` +
    'Guárdelo y muéstrelo en caja en cada visita.'
}

/**
 * Hallazgo 230 (D 16-nov, el dueño): el número como se lo lee el cajero al cliente antes de mandarle el link del portal.
 * CR (8 dígitos o 506 + 8): «+506 8000 0000». Otro país: «+<dígitos>» tal cual (no adivinamos su formato). Sin dígitos: ''.
 */
export function formatoWhatsApp(tel: string): string {
  const n = waNumber(tel)
  if (!n) return ''
  if (n.startsWith('506') && n.length === 11) return `+506 ${n.slice(3, 7)} ${n.slice(7)}`
  return `+${n}`
}

/**
 * `https://wa.me/<número internacional>?text=…`, o `null` si el WhatsApp cargado no tiene dígitos.
 * Hallazgo 230: el link del portal da acceso a la cuenta del socio, así que solo sale con el número CONFIRMADO con el
 * cliente («¿Este es su WhatsApp?» → «Sí, es este»). `telConfirmado` es el número que el cajero confirmó; si no hay
 * confirmación o no es el mismo número que se va a usar, no hay link.
 */
export function linkAltaWhatsApp(tel: string, nombre: string, urlPortal: string, telConfirmado: string | null): string | null {
  const n = waNumber(tel)
  if (!n || telConfirmado == null || waNumber(telConfirmado) !== n) return null
  return `https://wa.me/${n}?text=${encodeURIComponent(textoAltaWhatsApp(nombre, urlPortal))}`
}

/**
 * Ficha del socio en Miembros («Portal del socio» → «Mandar por WhatsApp»): el link del portal a un socio que ya existe
 * (dado de alta antes del WhatsApp con link, o al que no le llegó). Lo lee el CLIENTE: «usted».
 */
export function textoLinkPortalWhatsApp(nombre: string, urlPortal: string): string {
  const pila = nombrePila(nombre)
  return `${pila ? `Hola, ${pila}. ` : 'Hola. '}Este es el link de su portal del Local Club de Satori, con su QR de socio: ${urlPortal}\n` +
    'Guárdelo y muéstrelo en caja en cada visita.'
}

/** Igual que `linkAltaWhatsApp` (hallazgo 230): sin el número confirmado, o con otro número, no hay link. */
export function linkPortalWhatsApp(tel: string, nombre: string, urlPortal: string, telConfirmado: string | null): string | null {
  const n = waNumber(tel)
  if (!n || telConfirmado == null || waNumber(telConfirmado) !== n) return null
  return `https://wa.me/${n}?text=${encodeURIComponent(textoLinkPortalWhatsApp(nombre, urlPortal))}`
}

/** Solo owner y manager pueden pedir el token de CUALQUIER miembro (`club_miembro_token`, mig 150). */
export const puedeMandarLinkPortal = (rol: string | null | undefined) => rol === 'owner' || rol === 'manager'

/**
 * Token para el link del alta: el que devolvió el alta (mig 156, también al cajero); si no vino, owner y manager lo
 * piden con `pedirToken`; el resto, null (sin pedir nada: la base se lo negaría).
 */
export async function tokenDelAlta(
  alta: { miembro_id: string; token_portal?: string | null },
  rol: string | null | undefined,
  pedirToken: (miembro: string) => Promise<string>,
): Promise<string | null> {
  if (alta.token_portal) return alta.token_portal
  if (puedeMandarLinkPortal(rol)) return pedirToken(alta.miembro_id)
  return null
}

/**
 * «Portal del socio» en la ficha: owner siempre; manager solo si el socio es de uno de sus locales (`mis_locales`, la
 * misma regla que la base aplica en `club_miembro_token` desde la 172). `misLocales` null = todavía no se sabe o no se
 * pudo leer: no se muestra. Socio sin local (`locationId` null): la base no lo frena, se muestra.
 */
export function puedeLinkPortalDe(rol: string | null | undefined, locationId: string | null | undefined, misLocales: string[] | null): boolean {
  if (rol === 'owner') return true
  if (rol !== 'manager' || misLocales == null) return false
  return locationId == null || misLocales.includes(locationId)
}

/**
 * IDEA A-008 (18-dic) · Ficha del referente («Tarjeta para huéspedes» → «Enviar tarjeta por WhatsApp»): el link de SU
 * portal, donde invita por WhatsApp o baja la tarjeta para imprimir. Mismo mecanismo que el aviso de canje y que
 * «Portal del socio» (wa.me con el texto armado; lo manda el manager a mano). Lo lee el ANFITRIÓN (cliente): «usted».
 */
export function textoTarjetaWhatsApp(nombre: string, urlPortal: string): string {
  const pila = nombrePila(nombre)
  return `${pila ? `Hola, ${pila}. ` : 'Hola. '}Le compartimos su tarjeta del Club Satori para sus huéspedes, con su QR. ` +
    `En su portal puede invitar por WhatsApp o descargar la tarjeta para imprimir: ${urlPortal}\n` +
    'Cada huésped que muestre el código en Satori antes de pedir la cuenta le suma personas a su cuenta.'
}

/** Igual que `linkPortalWhatsApp` (hallazgo 230): el link lleva al portal, así que sin el número confirmado no hay link. */
export function linkTarjetaWhatsApp(tel: string, nombre: string, urlPortal: string, telConfirmado: string | null): string | null {
  const n = waNumber(tel)
  if (!n || telConfirmado == null || waNumber(telConfirmado) !== n) return null
  return `https://wa.me/${n}?text=${encodeURIComponent(textoTarjetaWhatsApp(nombre, urlPortal))}`
}

/**
 * Mig 279 (18-dic, el dueño) · Ficha del negocio → «Enviar link a sus empleados por WhatsApp»: el link de inscripción
 * del equipo del negocio (`/e/<token>`) al teléfono de contacto que gerencia cargó en la ficha (el dueño o encargado del
 * negocio). Mismo mecanismo que la tarjeta del referente (wa.me con el texto armado; lo manda el manager a mano). Lo lee
 * el CONTACTO del negocio (cliente): «usted».
 */
export function textoLinkEquipoWhatsApp(contacto: string | null, negocio: string, urlLink: string): string {
  const pila = nombrePila(contacto ?? '')
  return `${pila ? `Hola, ${pila}. ` : 'Hola. '}Le compartimos el link para que el equipo de ${negocio.trim()} se inscriba en el Club Satori: ${urlLink}\n` +
    'Cada persona se anota con su nombre y su WhatsApp y recibe su propio QR para recomendar Satori a sus clientes. ' +
    'Puede reenviárselo a su equipo.'
}

/** `https://wa.me/<número internacional>?text=…` al contacto del negocio, o `null` si el teléfono no tiene dígitos. */
export function linkEquipoWhatsApp(tel: string | null, contacto: string | null, negocio: string, urlLink: string): string | null {
  const n = waNumber(tel ?? '')
  if (!n) return null
  return `https://wa.me/${n}?text=${encodeURIComponent(textoLinkEquipoWhatsApp(contacto, negocio, urlLink))}`
}

/** Cómo llegó cada cuenta al Club (ficha del negocio). */
export const ORIGEN_MIEMBRO_LABEL: Record<string, string> = {
  app: 'Alta desde la app', migracion: 'Carga inicial', link_negocio: 'Se inscribió con el link',
}
