/** Cuántos renglones tuvo «Para hacer hoy» la última vez, por usuario y en este aparato. Solo el número. */
export const MAX_RENGLONES = 4
export const claveRenglones = (usuario: string) => `satori-inicio-renglones:${usuario}`

/** Sin nada guardado, 2: lo más común. */
export function leerRenglones(usuario: string): number {
  try {
    const n = Number(localStorage.getItem(claveRenglones(usuario)) ?? NaN)
    return Number.isInteger(n) && n >= 0 && n <= 99 ? n : 2
  } catch { return 2 }
}
export function guardarRenglones(usuario: string, n: number): void {
  try { localStorage.setItem(claveRenglones(usuario), String(n)) } catch { /* sin almacenamiento: la próxima reserva 2 */ }
}
