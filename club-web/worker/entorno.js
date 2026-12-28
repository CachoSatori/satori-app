// (28-dic) Portal de PRUEBA (staging) separado del de verdad: que ninguno de los dos pueda terminar en la base del otro por un error en el
// panel. Lo usan la Pages Function y el Worker. Pasos: docs/club-satori/PORTAL-STAGING.md.
// · El sitio de prueba se reconoce por su dirección (satori-club-staging….pages.dev), no por una variable que se pueda olvidar.
// · El Worker de prueba lleva CLUB_ENTORNO = "staging" y la base escritos en worker-staging/wrangler.toml, no en el panel.
// · Cada pedido dice de qué sitio viene; un Worker rechaza los del otro (binding CLUB_API mal elegido).
export const REF_STAGING = 'hwiatgicyyqyezqwldia'
export const ENCABEZADO_ENTORNO = 'x-club-entorno'
const URL_STAGING = `https://${REF_STAGING}.supabase.co`

/** ¿Es la dirección del sitio de prueba? Cloudflare le agrega un sufijo si el nombre está tomado. */
export const esSitioDePrueba = host => /(^|\.)satori-club-staging(-[a-z0-9]+)?\.pages\.dev$/.test(String(host || '').toLowerCase())

/** 'prod' (sin la variable: el Worker de siempre), 'staging' o null si la variable tiene otra cosa. */
export function entornoDe(env) {
  const v = env.CLUB_ENTORNO
  return v === undefined || v === '' || v === 'prod' ? 'prod' : v === 'staging' ? 'staging' : null
}

/** El de prueba, SOLO con la base de staging; el de verdad, nunca con ella. */
export function baseCorrecta(env) {
  const url = String(env.SUPABASE_URL || '').trim().toLowerCase().replace(/\/+$/, '')
  const e = entornoDe(env)
  return e === 'staging' ? url === URL_STAGING : e === 'prod' && url !== URL_STAGING
}
