// Lo que el teclado del conteo está escribiendo: UN estado, atado a UN producto. Puro, sin DOM.
// `numeroQueSeVe` es la única cuenta de «qué número es este»: la fila lo muestra, «Listo» lo revisa y «Guardar y seguir» lo manda.
import { admiteFraccion, conNuevoValor, enPaquetes, leerTecleado, numeroTexto, pidePaquete, sumarValores, valorDesde, VACIO, type Fraccion, type Medida, type ProductoConteo, type ValorLinea } from './conteoLogica'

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
  /** «Lo pesé» / «Lo medí»: lo tecleado está en esto y se guarda convertido a paquetes. null: son paquetes. */
  medida: Medida | null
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
  return { producto: p.id, antes: v, sumando, texto, fraccion: !sumando && abierta ? v.fraccion : null, tecleado: false, cargado: true, medida: null }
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

/**
 * «Lo pesé» (y elegir g o kg), o volver a paquetes (`null`). Lo recién tecleado se relee en la medida nueva (1500 → 1500 g); lo que
 * ya estaba anotado no cambia hasta que se teclee.
 */
export function conMedida(t: Tecleo, p: ProductoConteo, medida: Medida | null): Tecleo {
  if (t.tecleado && t.fraccion === null) return { ...t, medida }
  if (t.sumando) return { ...t, texto: '', fraccion: null, medida }
  const abierto = alAbrir(p, numeroQueSeVe(t, p))
  return medida === null ? abierto : { ...abierto, texto: '', fraccion: null, medida }
}

/** Solo lo tecleado (sin sumarlo a lo que había), ya en paquetes. */
export function tecleadoEnPaquetes(t: Tecleo, p: ProductoConteo): ValorLinea {
  if (t.medida === null) return valorDesde(t.texto, t.fraccion)
  const n = leerTecleado(t.texto)
  return { ...VACIO, cantidad: n === null ? null : enPaquetes(n, t.medida, p) }
}

/** El número que se ve. Sin teclear nada (o solo la coma), el que había. */
export function numeroQueSeVe(t: Tecleo, p: ProductoConteo): ValorLinea {
  if (!t.tecleado) return t.antes
  const nuevo = tecleadoEnPaquetes(t, p)
  const v = t.sumando ? sumarValores(t.antes, nuevo, admiteFraccion(p)) : conNuevoValor(t.antes, nuevo)
  // si va a preguntar, el aviso necesita saber qué se tecleó: en 3 + 1500 lo pesado son los 1500, no los 1503
  const n = t.medida !== null || t.sumando ? leerTecleado(t.texto) : null
  return n !== null && pidePaquete(v, p) ? { ...v, de: { n, antes: t.sumando ? t.antes : null } } : v
}
