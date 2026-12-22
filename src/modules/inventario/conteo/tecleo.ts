// Lo que el teclado del conteo está escribiendo: UN estado, atado a UN producto. Puro, sin DOM.
// `numeroQueSeVe` es la única cuenta de «qué número es este»: la fila lo muestra, «Listo» lo revisa y «Guardar y seguir» lo manda.
import { admiteFraccion, conNuevoValor, numeroTexto, sumarValores, valorDesde, VACIO, type Fraccion, type ProductoConteo, type ValorLinea } from './conteoLogica'

export interface Tecleo {
  producto: string
  /** Lo que el producto tenía al abrirlo. Con `sumando`, es la base a la que se le suma lo tecleado. */
  antes: ValorLinea
  sumando: boolean
  texto: string
  fraccion: Fraccion | null
  /** La persona ya cambió algo (la coma sola no cuenta: no es un número). */
  tecleado: boolean
  /** El entero que se ve todavía es el que había: la próxima tecla de número lo reemplaza (12 y «5» → 5, no 125). */
  cargado: boolean
}
export type Tecla = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | ',' | 'borrar'

/**
 * Abrir un producto: el teclado muestra lo que ya tiene (o nada, con «+ Sumar»). Un ¼ ½ ¾ guardado antes en un producto que no
 * los lleva se abre como número (3 ½ → «3,5»): se corrige con el teclado y no cambia por abrirlo.
 */
export function alAbrir(p: ProductoConteo, valor: ValorLinea | undefined, sumando = false): Tecleo {
  const v = valor ?? VACIO
  const abierta = v.fraccion !== null && admiteFraccion(p)
  const texto = sumando || v.cantidad === null ? '' : abierta ? (v.cerradas ? String(v.cerradas) : '') : numeroTexto(v.cantidad)
  return { producto: p.id, antes: v, sumando, texto, fraccion: !sumando && abierta ? v.fraccion : null, tecleado: false, cargado: true }
}

export function conTecla(t: Tecleo, k: Tecla): Tecleo {
  if (k === 'borrar') return t.texto === '' ? t : { ...t, texto: t.texto.slice(0, -1), tecleado: true, cargado: false }
  const intacto = t.cargado && !t.tecleado
  if (k === ',') {
    if (intacto) return { ...t, texto: ',', fraccion: null, cargado: false }
    return t.fraccion !== null || t.texto.includes(',') ? t : { ...t, texto: `${t.texto},`, cargado: false }
  }
  const habia = t.cargado ? '' : t.texto
  const [enteros, decimales] = habia.split(',')
  if (decimales !== undefined ? decimales.length >= 3 : enteros.length >= 6) return t
  return { ...t, texto: habia === '0' ? k : habia + k, fraccion: intacto ? null : t.fraccion, tecleado: true, cargado: false }
}

/** ¼ ½ ¾: va con las cerradas enteras (sin decimales); tocar la misma la saca. */
export const conFraccion = (t: Tecleo, f: Fraccion): Tecleo =>
  ({ ...t, texto: t.texto.split(',')[0], fraccion: t.fraccion === f ? null : f, tecleado: true })

/** El número que se ve. Sin teclear nada (o solo la coma), el que había. */
export function numeroQueSeVe(t: Tecleo, p: ProductoConteo): ValorLinea {
  if (!t.tecleado) return t.antes
  const v = valorDesde(t.texto, t.fraccion)
  return t.sumando ? sumarValores(t.antes, v, admiteFraccion(p)) : conNuevoValor(t.antes, v)
}
