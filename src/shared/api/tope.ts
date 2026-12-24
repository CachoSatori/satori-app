// Topes de espera (Recetario PR 8): una conexión colgada no contesta ni falla. Vencido el tope se cancela el
// pedido (`cortar`), pero puede haber salido: no se sabe si la acción entró, y
// quien llama lo trata como «sin señal» y lo comprueba.
export const TOPE_LEER_MS = 20_000
export const TOPE_ESCRIBIR_MS = 30_000
export function conTope<T, V>(p: Promise<T>, ms: number, vencido: V, cortar?: () => void): Promise<T | V> {
  let t: ReturnType<typeof setTimeout>
  return Promise.race([p, new Promise<V>(r => { t = setTimeout(() => { r(vencido); cortar?.() }, ms) })]).finally(() => clearTimeout(t))
}
