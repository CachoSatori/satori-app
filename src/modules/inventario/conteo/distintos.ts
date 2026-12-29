// Conteo · «muy distinto a la vez pasada», preguntado de fondo: «Listo» pasa al siguiente sin esperar y la respuesta aparece después.
// Lo que dijo la base se guarda con el NÚMERO por el que se preguntó y se compara al leer: una respuesta que llega tarde no puede
// marcar otro producto ni un número que ya cambió. Puro, sin DOM.
import type { ValorLinea } from './conteoLogica'

/** «El número `cantidad` de este producto está fuera de lo de siempre»; `vez`: lo que había la vez pasada. */
export interface Distinto { cantidad: number; fecha: string | null; vez: number | null }
export type Distintos = Readonly<Record<string, Distinto>>

/** ¿Lo que dijo la base vale para este valor? Solo si es el mismo número y nadie lo confirmó. */
export const esDistinto = (v: ValorLinea | undefined, d: Distinto | undefined): boolean =>
  !!v && !!d && v.cantidad === d.cantidad && !v.fuera_confirmado

/** Los valores con la marca puesta donde corresponde (el borrador y el envío la llevan: sin confirmar no sale). */
export function conDistintos(valores: Readonly<Record<string, ValorLinea>>, ds: Distintos): Record<string, ValorLinea> {
  const out = { ...valores }
  for (const [id, d] of Object.entries(ds)) if (esDistinto(out[id], d) && !out[id].fuera) out[id] = { ...out[id], fuera: true }
  return out
}

/** En un reconteo no se dice qué número era raro: los valores, sin la marca. Lo decide el envío. */
export const sinMarcas = (valores: Readonly<Record<string, ValorLinea>>): Record<string, ValorLinea> =>
  Object.fromEntries(Object.entries(valores).map(([id, v]) => [id, v.fuera && !v.fuera_confirmado ? { ...v, fuera: false } : v]))

/** Una pregunta a la base que todavía no volvió. */
export interface Consulta {
  lugar: string; fecha: string; producto: string; cantidad: number
  respuesta: Promise<{ ok: true; data: { fuera: boolean; fecha: string | null; cantidad: number | null } } | { ok: false }>
}
