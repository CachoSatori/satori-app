// SOLO PRUEBAS: certificados FALSOS generados en memoria, con la forma de los de Apple (UID = Pass Type ID, OU = equipo,
// emitidos por un «WWDR» falso). Nada se guarda en disco ni en el repo.
import { entero, oid, seq, setDe, tlv } from './applePase'
import { PASS_TYPE_ID, type SecretosApple } from './appleIdentidad'
import type { Entorno } from './googlePase'

const pem = (der: Uint8Array, tipo: string) => `-----BEGIN ${tipo}-----\n${Buffer.from(der).toString('base64').replace(/(.{64})/g, '$1\n')}\n-----END ${tipo}-----\n`
const NULO = Uint8Array.of(5, 0)
const UID = tlv(0x06, Uint8Array.of(0x09, 0x92, 0x26, 0x89, 0x93, 0xf2, 0x2c, 0x64, 0x01, 0x01))
const texto = (s: string) => tlv(0x0c, new TextEncoder().encode(s))
const campo = (k: Uint8Array, v: string) => setDe(seq(k, texto(v)))
const nombre = (cn: string, uid?: string, ou?: string) =>
  seq(...(uid ? [campo(UID, uid)] : []), campo(oid('2.5.4.3'), cn), ...(ou ? [campo(oid('2.5.4.11'), ou)] : []))
const RSA = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }

async function certificado(sujeto: Uint8Array, emisor: Uint8Array, firmante?: CryptoKey, hasta = '361101000000Z') {
  const par = await crypto.subtle.generateKey(RSA, true, ['sign', 'verify'])
  const t = (s: string) => tlv(0x17, new TextEncoder().encode(s))
  const alg = seq(oid('1.2.840.113549.1.1.11'), NULO)
  const tbs = seq(tlv(0xa0, entero(2)), entero(4242), alg, emisor, seq(t('251101000000Z'), t(hasta)), sujeto, new Uint8Array(await crypto.subtle.exportKey('spki', par.publicKey)))
  const firma = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', firmante ?? par.privateKey, new Uint8Array(tbs)))
  return { cert: pem(seq(tbs, alg, tlv(0x03, Uint8Array.of(0), firma)), 'CERTIFICATE'), par,
           clave: pem(new Uint8Array(await crypto.subtle.exportKey('pkcs8', par.privateKey)), 'PRIVATE KEY') }
}
export const EQUIPO_FALSO = 'EQUIPO0000'
/** Un juego completo de secretos falsos que sirven juntos. */
export async function secretosFalsos(entorno: Entorno = 'stg', o: { uid?: string; hasta?: string } = {}): Promise<Required<SecretosApple>> {
  const ca = nombre('WWDR FALSO', undefined, 'G0')
  const w = await certificado(ca, ca)
  const c = await certificado(nombre('Pass Type ID FALSO', o.uid ?? PASS_TYPE_ID[entorno], EQUIPO_FALSO), ca, w.par.privateKey, o.hasta)
  return { APPLE_PASS_TYPE_ID: PASS_TYPE_ID[entorno], APPLE_TEAM_ID: EQUIPO_FALSO, APPLE_PASS_CERT: c.cert, APPLE_PASS_KEY: c.clave,
           APPLE_WWDR_CERT: w.cert, APPLE_PASS_WS_SECRET: 'secreto-falso-de-prueba-0123456789abcdef' }
}
