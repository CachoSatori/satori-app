// Una respuesta 200 que no trae lo que tiene que traer (null, [], {} o algo a medias) no es «cero»: es una lectura que falló. Los lectores
// de cada pantalla toleran lo que falta; el Inicio, que solo muestra cantidades, lo exige con esto.
type Tipo = 'lista' | 'numero' | 'texto'
export function exigirForma(raw: unknown, forma: Readonly<Record<string, Tipo>>): void {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null
  for (const [clave, tipo] of Object.entries(forma)) {
    const x = o?.[clave]
    if (tipo === 'lista' ? !Array.isArray(x) : tipo === 'numero' ? typeof x !== 'number' || !Number.isFinite(x) : typeof x !== 'string' || x === '') {
      throw new Error(`La respuesta vino sin «${clave}».`)
    }
  }
}
/** `leer`, pero solo si la respuesta tiene esa forma; si no, tira y quien llama dice «no se pudo leer». Con `exige` false, `leer` tal cual. */
export const conForma = <T>(exige: boolean, forma: Readonly<Record<string, Tipo>>, leer: (d: unknown) => T) => (d: unknown): T => {
  if (exige) exigirForma(d, forma)
  return leer(d)
}
