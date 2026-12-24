/**
 * (24-dic) «Un pase, dos modos»: el portal del anfitrión en una pantalla y, para quien también es socio, un interruptor abajo.
 *
 *  · `invitados` y `equipo` («Mi equipo», solo el encargado de un negocio) son el modo Anfitrión; `socio`, el otro.
 *  · Con los dos roles abre en `invitados`: el saldo e «Invitar» a la vista. El QR de socio queda a un toque.
 */
export type Vista = 'invitados' | 'equipo' | 'socio'

/**
 * Los puntos del saldo: cuántas personas lleva hacia el próximo crédito entero («3 de 6»). La base no manda cuántas personas valen
 * un crédito (es configurable), pero sale de lo que sí manda: a las `personas + personas_proximo_credito` suma medio más.
 * Datos que no cierran → null (sin puntos; el saldo y lo que falta van igual, en texto).
 */
export function puntosCredito(p: { personas: number; creditos: number; personas_proximo_credito: number }): { llenos: number; de: number } | null {
  const de = (Number(p.personas) + Number(p.personas_proximo_credito)) / (Number(p.creditos) + 0.5)
  if (!Number.isInteger(de) || de < 2 || de > 12 || p.personas < 0) return null
  return { llenos: p.personas % de, de }
}
