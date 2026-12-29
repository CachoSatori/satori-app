// Lo que el teclado del conteo está escribiendo: UN estado, atado a UN producto. Puro, sin DOM.
// `numeroQueSeVe` es la única cuenta de «qué número es este»: la fila lo muestra, «Listo» lo revisa y «Guardar y seguir» lo manda.
import { admiteFraccion, ambiguo, conNuevoValor, dudoso, enPaquetes, leerTecleado, medidasDe, medidaSola, nombreMedida, nombreUnidad, numeroTexto, pidePaquete, sumarValores, unidadTexto, valorDesde, valorTexto, VACIO, type Fraccion, type Medida, type Origen, type ProductoConteo, type ValorLinea } from './conteoLogica'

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
  /** «Lo pesé» / «Lo medí»: lo tecleado se guarda convertido a paquetes. 'sola': la elige `medidaSola` según el número. null: son paquetes. */
  medida: Medida | 'sola' | null
  /** Al volver con «‹ Contar», de qué peso salió el número que quedó (`cantidad`). Vale mientras el número sea ese, se toque lo que se toque. */
  pesado?: { n: number; medida: Medida; sola: boolean; cantidad: number }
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

/** En qué está lo que se teclea ahora. null: son paquetes, o todavía no hay número con qué elegir. */
export function medidaEnUso(t: Tecleo, p: ProductoConteo): Medida | null {
  if (t.medida !== 'sola') return t.medida
  const n = leerTecleado(t.texto)
  return n === null ? null : medidaSola(n, p)
}

/**
 * «Lo pesé», elegir g o kg, o volver a contar (`null`).
 *   · entre medidas, el número se relee (1500 g → 1500 kilos);
 *   · al entrar, solo si no puede ser de paquetes (1500 → 1500 g): un 2 ya contado queda en 2 hasta que se teclee el peso;
 *   · al volver, queda lo convertido (4 L → 0,2 cubetas), nunca el mismo número como paquetes.
 */
export function conMedida(t: Tecleo, p: ProductoConteo, medida: Medida | 'sola' | null): Tecleo {
  if (medida === null) {
    const nuevo = tecleadoEnPaquetes(t, p).cantidad
    const n = leerTecleado(t.texto)
    const en = medidaEnUso(t, p)
    if (!t.tecleado || nuevo === null || n === null || en === null) return { ...alAbrir(p, t.antes, t.sumando), tecleado: t.tecleado }
    return { ...t, medida: null, texto: numeroTexto(nuevo), cargado: true, pesado: { n, medida: en, sola: t.medida === 'sola', cantidad: nuevo } }
  }
  if (t.medida !== null) return { ...t, medida }
  if (t.tecleado && t.fraccion === null && dudoso(leerTecleado(t.texto) ?? 0, p)) return { ...t, medida, pesado: undefined }
  const antes = t.sumando ? t.antes : numeroQueSeVe(t, p)
  return { ...alAbrir(p, antes, t.sumando), texto: '', fraccion: null, medida }
}

/** Solo lo tecleado (sin sumarlo a lo que había), ya en paquetes. */
export function tecleadoEnPaquetes(t: Tecleo, p: ProductoConteo): ValorLinea {
  if (t.medida === null) return valorDesde(t.texto, t.fraccion)
  const n = leerTecleado(t.texto)
  const m = medidaEnUso(t, p)
  return { ...VACIO, cantidad: n === null || m === null ? null : enPaquetes(n, m, p) }
}

/** El número que se ve. Sin teclear nada (o solo la coma), el que había. */
export function numeroQueSeVe(t: Tecleo, p: ProductoConteo): ValorLinea {
  if (!t.tecleado) return t.antes
  const nuevo = tecleadoEnPaquetes(t, p)
  const v = t.sumando ? sumarValores(t.antes, nuevo, admiteFraccion(p)) : conNuevoValor(t.antes, nuevo)
  // si va a preguntar, el aviso necesita saber qué se tecleó: en 3 + 1500 lo pesado son los 1500, no los 1503
  const n = leerTecleado(t.texto)
  const medida = medidaEnUso(t, p)
  const convertido = medida === null && t.pesado?.cantidad === nuevo.cantidad ? t.pesado : undefined
  const pesado = convertido ? { n: convertido.n, medida: convertido.medida, sola: convertido.sola } : n !== null && medida ? { n, medida, sola: t.medida === 'sola' } : null
  if (n === null || (!pesado && !t.sumando)) return v
  const de: Origen = { n, antes: t.sumando ? t.antes : null, ...pesado }
  return pidePaquete({ ...v, de }, p) ? { ...v, de } : { ...v, de: undefined }
}

/** Lo que el teclado muestra de este tecleo: el número, en qué medida y a cuánto equivale. */
export function vistaTeclado(t: Tecleo, p: ProductoConteo) {
  const medidas = medidasDe(p)
  // «Lo pesé» sin decir en qué, y pueden ser las dos: no se muestra una como si se supiera
  const sinDecidir = t.medida === 'sola' && ambiguo(leerTecleado(t.texto) ?? 0, p)
  const nuevo = tecleadoEnPaquetes(t, p)
  return { texto: t.texto, fraccion: t.fraccion, conFraccion: admiteFraccion(p), unidad: unidadTexto(p), medidas, pesando: t.medida !== null,
    medida: sinDecidir ? null : medidaEnUso(t, p),
    equivale: sinDecidir ? `¿${medidas.map(nombreMedida).join(' o ')}?` : t.tecleado ? `= ${valorTexto(nuevo)} ${nombreUnidad(p.unidad, nuevo.cantidad)}`
      : t.antes.cantidad !== null && !t.sumando ? `hay ${valorTexto(t.antes)} ${nombreUnidad(p.unidad, t.antes.cantidad)}` : p.unidad_base === 'g' ? 'poné el peso' : 'poné la medida' }
}
