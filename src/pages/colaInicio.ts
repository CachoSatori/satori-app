/**
 * E5 (22-dic): las lecturas del Inicio van en orden y de a una. Salían todas juntas (la Caja entera, las excepciones del
 * Club y las facturas sueltas) y 1 de cada 4 veces alguna se cortaba por tiempo: el procesador de la base tiene pocos núcleos.
 * Lo del día (liviano) va primero; lo pesado, después. Si la pantalla se cierra, lo que no salió no se pide.
 */
export const ORDEN = { dia: 0, cierres: 1, club: 2, alertasClub: 3, sueltas: 4, cumples: 5 } as const

/** Una lectura colgada (sin red) no tranca a las demás para siempre. La base corta cada consulta a los 8 s. */
export const TOPE_TURNO_MS = 45_000

interface Turno { orden: number; correr: () => Promise<unknown> }
let espera: Turno[] = []
let corriendo = false

async function correr(): Promise<void> {
  if (corriendo) return
  corriendo = true
  await Promise.resolve()   // deja que se anoten todas las tarjetas del primer dibujo: el orden es por `orden`, no por llegada
  while (espera.length > 0) {
    const sig = espera.reduce((a, b) => (b.orden < a.orden ? b : a))
    espera = espera.filter(t => t !== sig)
    let reloj: ReturnType<typeof setTimeout> | undefined
    await Promise.race([sig.correr(), new Promise(r => { reloj = setTimeout(r, TOPE_TURNO_MS) })])
    clearTimeout(reloj)
  }
  corriendo = false
}

/** Pide `leer` cuando le toque. `soltar` la saca de la fila si todavía no salió (y entonces `lectura` no se resuelve). */
export function pedirTurno<T>(orden: number, leer: () => Promise<T>): { lectura: Promise<T>; soltar: () => void } {
  let turno: Turno | null = null
  const lectura = new Promise<T>((ok, ko) => {
    turno = { orden, correr: () => Promise.resolve().then(leer).then(ok, ko) }
    espera.push(turno)
  })
  void correr()
  return { lectura, soltar: () => { espera = espera.filter(t => t !== turno) } }
}
