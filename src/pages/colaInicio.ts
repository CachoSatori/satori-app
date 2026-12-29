/**
 * E5 (22-dic): las lecturas del Inicio van en orden y las pesadas de a una. Salían todas juntas (la Caja entera, las
 * excepciones del Club y las facturas de compra) y 1 de cada 4 veces alguna se cortaba por tiempo: el procesador de la base
 * tiene pocos núcleos.
 * Lo del día sale siempre en el acto. Las pesadas esperan a que termine y a la anterior, también a la que quedó en vuelo de
 * una visita abandonada (salir de la pantalla no la corta en la base). Lo que no salió de una visita cerrada no se pide.
 */
export const ORDEN = { pedidos: 0, cierres: 1, club: 2, alertasClub: 3, vencidas: 4, cumples: 5, compras: 6 } as const

/** Pasado este tiempo la lectura se da por fallada («sin comprobar») y sigue la próxima. La base corta cada consulta a los 8 s. */
export const TOPE_MS = 45_000

/** Rechaza si `leer` no contesta en TOPE_MS: una red colgada termina en «sin comprobar», no en «revisando…» para siempre. */
export function conTope<T>(leer: () => Promise<T>): Promise<T> {
  return new Promise<T>((ok, ko) => {
    const reloj = setTimeout(() => ko(new Error('Inicio: la lectura no contestó a tiempo')), TOPE_MS)
    Promise.resolve().then(leer).then(ok, ko).finally(() => clearTimeout(reloj))
  })
}

interface Turno { orden: number; correr: () => Promise<unknown> }
let espera: Turno[] = []
let corriendo = false
let delDia: Promise<unknown> | null = null

async function correr(): Promise<void> {
  if (corriendo) return
  corriendo = true
  await Promise.resolve()   // deja que se anoten todas las tarjetas del primer dibujo: el orden es por `orden`, no por llegada
  while (espera.length > 0) {
    if (delDia) { await delDia; continue }   // mientras tanto pudo cambiar la fila (se salió o se volvió)
    const sig = espera.reduce((a, b) => (b.orden < a.orden ? b : a))
    espera = espera.filter(t => t !== sig)
    await sig.correr()
  }
  corriendo = false
}

/** Lo del día: sale ya, sin esperar a nadie. Las pesadas que todavía no salieron lo esperan. */
export function leerDelDia<T>(leer: () => Promise<T>): Promise<T> {
  const lectura = conTope(leer)
  const fin: Promise<unknown> = lectura.then(() => {}, () => {}).then(() => { if (delDia === fin) delDia = null })
  delDia = fin
  return lectura
}

/** Pide `leer` cuando le toque. `soltar` la saca de la fila si todavía no salió (y entonces `lectura` no se resuelve). */
export function pedirTurno<T>(orden: number, leer: () => Promise<T>): { lectura: Promise<T>; soltar: () => void } {
  let turno: Turno | null = null
  const lectura = new Promise<T>((ok, ko) => {
    turno = { orden, correr: () => conTope(leer).then(ok, ko) }
    espera.push(turno)
  })
  void correr()
  return { lectura, soltar: () => { espera = espera.filter(t => t !== turno) } }
}

let livianas: Promise<unknown> = Promise.resolve()
/** Las que a la base le cuestan casi nada (milisegundos y sin `fe_conciliacion`; se va todo en el viaje): por su propio carril, también de a una, sin esperar a las
 *  pesadas ni hacerlas esperar. Una pesada nunca va acá. */
export function pedirLiviana<T>(leer: () => Promise<T>): { lectura: Promise<T>; soltar: () => void } {
  let suelta = false
  const lectura = new Promise<T>((ok, ko) => {
    livianas = livianas.then(() => (suelta ? undefined : conTope(leer).then(ok, ko)))
  })
  return { lectura, soltar: () => { suelta = true } }
}
