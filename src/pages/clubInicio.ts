/**
 * E5: la cuenta de excepciones abiertas del Club que usa el Inicio, guardada 5 minutos en el equipo, con el mismo patrón que
 * la fila de compras (`shared/fe/comprasInicio.ts`). La clave lleva usuario, rol y local. Solo números: los avisos de «Club · Para
 * revisar hoy» traen nombres de personas, así que no se guardan en el equipo y se leen siempre.
 */
import { MEMORIA_MS } from '../shared/fe/comprasInicio'

/** `canjes`: los que ya mostraba el bloque del Club al contar (no salen dos veces). `en`: cuándo se contó. */
export interface CuentaClub { abiertas: number; canjes: number; en: number }
export const PREFIJO_CLUB = 'satori-club-inicio:'
export const claveClub = (usuario: string, rol: string, local: string | null) => `${PREFIJO_CLUB}${usuario}:${rol}:${local ?? ''}`

const cuenta = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 0

export function leerCuentaClub(usuario: string, rol: string, local: string | null, ahora: number): CuentaClub | null {
  try {
    const o = JSON.parse(localStorage.getItem(claveClub(usuario, rol, local)) ?? 'null') as Partial<CuentaClub> | null
    if (!o || !cuenta(o.abiertas) || !cuenta(o.canjes) || !cuenta(o.en)) return null
    return ahora - o.en >= MEMORIA_MS || ahora < o.en ? null : { abiertas: o.abiertas, canjes: o.canjes, en: o.en }
  } catch {
    return null
  }
}
export function guardarCuentaClub(usuario: string, rol: string, local: string | null, c: CuentaClub): void {
  try { localStorage.setItem(claveClub(usuario, rol, local), JSON.stringify(c)) } catch { /* sin almacenamiento: se relee */ }
}
/** Al entrar al Club (ahí se resuelven las excepciones): el Inicio vuelve a contar. */
export function olvidarCuentaClub(): void {
  try {
    const claves: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k?.startsWith(PREFIJO_CLUB)) claves.push(k)
    }
    claves.forEach(k => localStorage.removeItem(k))
  } catch { /* nada que olvidar */ }
}
