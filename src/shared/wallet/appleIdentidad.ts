/**
 * Identidad de Apple del Edge `club-pase`: lee los secretos y comprueba que sirvan JUNTOS antes de firmar nada. Módulo PURO.
 *
 * Falla cerrada, con un motivo corto y fijo (`ErrorIdentidad.motivo`): nunca el valor de un secreto ni el mensaje de WebCrypto.
 *  · el Pass Type ID es el de ESTE ambiente (`WALLET_ENTORNO`): staging no firma pases de prod, ni al revés;
 *  · el certificado es de ese Pass Type ID (UID) y de ese equipo (OU), está vigente y lo FIRMÓ el intermedio WWDR cargado;
 *  · la clave privada es la de ese certificado.
 */
import { leerDer, pemADer } from './applePase.ts'
import type { Entorno } from './googlePase.ts'

/** Decisión del dueño (28-dic): un Pass Type ID por ambiente. No son secretos: van a la vista en cada pase. */
export const PASS_TYPE_ID: Record<Entorno, string> = {
  prod: 'pass.com.satoricostarica.club',
  stg: 'pass.com.satoricostarica.club.staging',
}

export interface SecretosApple {
  APPLE_PASS_TYPE_ID?: string
  APPLE_TEAM_ID?: string
  /** PEM del certificado del Pass Type ID. */
  APPLE_PASS_CERT?: string
  /** PEM de su clave privada, sin contraseña (PKCS#8: «BEGIN PRIVATE KEY»). */
  APPLE_PASS_KEY?: string
  /** PEM del intermedio de Apple (WWDR) que emitió el certificado. */
  APPLE_WWDR_CERT?: string
  /** Al azar, 32 caracteres o más: de acá sale el token de cada pase para el servicio de actualización. */
  APPLE_PASS_WS_SECRET?: string
}
export interface IdentidadApple { passTypeId: string; teamId: string; cert: string; clave: string; wwdr: string; secretoWs: string }
export class ErrorIdentidad extends Error {
  readonly motivo: string
  constructor(motivo: string) { super(`identidad de Apple: ${motivo}`); this.motivo = motivo }
}

const OID_UID = '09 92 26 89 93 f2 2c 64 01 01'   // 0.9.2342.19200300.100.1.1
const OID_OU = '55 04 0b'                         // 2.5.4.11
const hex = (b: Uint8Array) => [...b].map(x => x.toString(16).padStart(2, '0')).join(' ')

/** Los hijos directos de un elemento DER. */
function hijos(contenido: Uint8Array) {
  const out: ReturnType<typeof leerDer>[] = []
  for (let i = 0; i < contenido.length;) { const e = leerDer(contenido, i); if (e.siguiente <= i) throw new Error('DER'); out.push(e); i = e.siguiente }
  return out
}
function fecha(e: ReturnType<typeof leerDer>): number {
  const t = new TextDecoder().decode(e.contenido)
  const m = /^(\d{2}|\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(t)
  if (!m) return NaN
  const a = m[1].length === 4 ? +m[1] : +m[1] < 50 ? 2000 + +m[1] : 1900 + +m[1]
  return Date.UTC(a, +m[2] - 1, +m[3], +m[4], +m[5], +m[6])
}
export function leerCertificado(der: Uint8Array) {
  const [tbs, algoritmo, firma] = hijos(leerDer(der).contenido)
  let c = hijos(tbs.contenido)
  if (c[0]?.tag === 0xa0) c = c.slice(1)                    // [0] version
  const [, , emisor, vigencia, sujeto, spki] = c
  if (!spki || firma?.tag !== 0x03 || firma.contenido[0] !== 0) throw new Error('DER')
  const [desde, hasta] = hijos(vigencia.contenido).map(fecha)
  const valor = (oid: string) => {
    for (const conjunto of hijos(sujeto.contenido)) for (const par of hijos(conjunto.contenido)) {
      const [k, v] = hijos(par.contenido)
      if (hex(k.contenido) === oid) return new TextDecoder().decode(v.contenido)
    }
    return null
  }
  return { emisor: hex(emisor.todo), sujeto: hex(sujeto.todo), desde, hasta, spki: spki.todo, uid: valor(OID_UID), ou: valor(OID_OU),
           tbs: tbs.todo, algoritmo: hex(hijos(algoritmo.contenido)[0].contenido), firma: firma.contenido.subarray(1) }
}

// sha256, sha384 y sha512 WithRSAEncryption
const FIRMA_RSA: Record<string, string> = { '2a 86 48 86 f7 0d 01 01 0b': 'SHA-256', '2a 86 48 86 f7 0d 01 01 0c': 'SHA-384', '2a 86 48 86 f7 0d 01 01 0d': 'SHA-512' }
type Certificado = ReturnType<typeof leerCertificado>
/** ¿El certificado lo firmó la clave de `emisor`? El nombre solo no alcanza: dos intermedios pueden llamarse igual. */
async function loFirmo(emisor: Certificado, c: Certificado): Promise<boolean> {
  const hash = FIRMA_RSA[c.algoritmo]
  if (!hash) return false
  const pub = await crypto.subtle.importKey('spki', new Uint8Array(emisor.spki), { name: 'RSASSA-PKCS1-v1_5', hash }, false, ['verify'])
  return crypto.subtle.verify('RSASSA-PKCS1-v1_5', pub, new Uint8Array(c.firma), new Uint8Array(c.tbs))
}
const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } as const
async function claveEsDelCertificado(clave: string, spki: Uint8Array): Promise<boolean> {
  const priv = await crypto.subtle.importKey('pkcs8', new Uint8Array(pemADer(clave, 'PRIVATE KEY')), RSA, false, ['sign'])
  const pub = await crypto.subtle.importKey('spki', new Uint8Array(spki), RSA, false, ['verify'])
  const x = new TextEncoder().encode('club-pase')
  return crypto.subtle.verify(RSA, pub, await crypto.subtle.sign(RSA, priv, x), x)
}

const SECRETOS = ['APPLE_PASS_TYPE_ID', 'APPLE_TEAM_ID', 'APPLE_PASS_CERT', 'APPLE_PASS_KEY', 'APPLE_WWDR_CERT', 'APPLE_PASS_WS_SECRET'] as const
/** Apple todavía sin configurar: no hay NINGÚN secreto. Es lo normal hasta que Apple active la cuenta; no es un error. */
export const sinConfigurar = (s: SecretosApple) => SECRETOS.every(k => !s[k]?.trim())

// Lo ya comprobado con estos mismos secretos: leer, comparar y verificar firmas en cada pedido saldría caro. La vigencia, siempre.
let comprobada: { huella: string; id: IdentidadApple; desde: number; hasta: number } | null = null

export async function cargarIdentidad(s: SecretosApple, entorno: Entorno, ahora = new Date()): Promise<IdentidadApple> {
  const passTypeId = s.APPLE_PASS_TYPE_ID?.trim(), teamId = s.APPLE_TEAM_ID?.trim()
  const cert = s.APPLE_PASS_CERT, clave = s.APPLE_PASS_KEY, wwdr = s.APPLE_WWDR_CERT, secretoWs = s.APPLE_PASS_WS_SECRET
  if (!passTypeId || !teamId || !cert || !clave || !wwdr || !secretoWs) throw new ErrorIdentidad('falta un secreto')
  if (passTypeId !== PASS_TYPE_ID[entorno]) throw new ErrorIdentidad('el Pass Type ID no es el de este ambiente')
  const t = ahora.getTime(), huella = JSON.stringify([passTypeId, teamId, cert, clave, wwdr, secretoWs])
  if (comprobada?.huella === huella) {
    if (t >= comprobada.desde && t < comprobada.hasta) return comprobada.id
    throw new ErrorIdentidad('certificado vencido')
  }
  if (secretoWs.length < 32) throw new ErrorIdentidad('APPLE_PASS_WS_SECRET es corto')
  let c, w
  try { c = leerCertificado(pemADer(cert, 'CERTIFICATE')); w = leerCertificado(pemADer(wwdr, 'CERTIFICATE')) }
  catch { throw new ErrorIdentidad('no se pudo leer un certificado') }
  if (c.uid !== passTypeId) throw new ErrorIdentidad('el certificado es de otro Pass Type ID')
  if (c.ou !== teamId) throw new ErrorIdentidad('el certificado es de otro equipo')
  if (c.emisor !== w.sujeto || !await loFirmo(w, c).catch(() => false)) throw new ErrorIdentidad('el intermedio WWDR no es el que emitió el certificado')
  if (!(t >= c.desde && t < c.hasta) || !(t < w.hasta)) throw new ErrorIdentidad('certificado vencido')
  let suya: boolean
  try { suya = await claveEsDelCertificado(clave, c.spki) } catch { throw new ErrorIdentidad('no se pudo leer la clave privada') }
  if (!suya) throw new ErrorIdentidad('la clave privada no es la del certificado')
  const id = { passTypeId, teamId, cert, clave, wwdr, secretoWs }
  comprobada = { huella, id, desde: c.desde, hasta: Math.min(c.hasta, w.hasta) }
  return id
}
