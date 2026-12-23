/**
 * Los envíos de los que todavía no se sabe el final, anotados en el aparato: si se cierra la app, al volver se sigue sabiendo
 * que están en duda. Una entrada por envío (dos pestañas no se pisan) y por persona: otra cuenta no los lee ni los borra.
 * Se anota ANTES de mandar. Van solo los ids y las cantidades que se mandaron: ni nombres ni plata.
 */
const TREINTA_DIAS = 30 * 86_400_000   // lo que la base muestra y deja deshacer un lote
const prefijo = (pantalla: string, usuario: string, local: string) => `satori.envio|${[pantalla, usuario, local].map(encodeURIComponent).join('|')}|`

export interface Anotado { lote: string; en: number; valor: Record<string, unknown> }
export function anotarEnvio(pantalla: string, usuario: string, local: string, lote: string, en: number, valor: Record<string, unknown>) {
  try { localStorage.setItem(prefijo(pantalla, usuario, local) + lote, JSON.stringify({ en, valor })) } catch { /* sin lugar o bloqueado: queda solo en memoria */ }
}
export function borrarEnvio(pantalla: string, usuario: string, local: string, lote: string) {
  try { localStorage.removeItem(prefijo(pantalla, usuario, local) + lote) } catch { /* bloqueado */ }
}
/** Del más viejo al más nuevo. */
export function enviosAnotados(pantalla: string, usuario: string, local: string): Anotado[] {
  const p = prefijo(pantalla, usuario, local)
  const out: Anotado[] = []
  try {
    for (const k of Object.keys(localStorage).filter(x => x.startsWith(p))) {
      try {
        const x = JSON.parse(localStorage.getItem(k) ?? '') as { en?: unknown; valor?: unknown }
        if (typeof x.en !== 'number' || Date.now() - x.en > TREINTA_DIAS || typeof x.valor !== 'object' || x.valor === null) throw new Error('vencido o ilegible')
        out.push({ lote: k.slice(p.length), en: x.en, valor: x.valor as Record<string, unknown> })
      } catch { localStorage.removeItem(k) }
    }
  } catch { /* bloqueado */ }
  return out.sort((a, b) => a.en - b.en || a.lote.localeCompare(b.lote))
}
