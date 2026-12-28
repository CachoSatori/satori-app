// Novedades de Inventario detrás de un interruptor (SPEC-flujo-compras-stock §3.3 regla 4): solo el owner, por usuario y por
// local, en este navegador (Admin → Locales). Sirve para las piezas que entran ocultas hasta la validación física del dueño.
// Apagado (o sin storage, p. ej. modo privado), todos ven lo de antes. No es un permiso ni toca la base: las correcciones de
// integridad de la base valen para todos igual.
// 28-dic: el otro interruptor que vivía acá («Ver pantallas en pausa», compras P1) salió junto con esas pantallas.

/** Solo el owner usa los interruptores. */
export const puedeVerNovedades = (rol: string | null | undefined): boolean => rol === 'owner'

const almacen = (): Storage | null => { try { return globalThis.localStorage ?? null } catch { return null } }

/** `cruce226`: lo nuevo de PANTALLA del cruce «exacta» (mig 226, PASE-226 §9 opción b): el aviso «exacta, con tu
 *  toque» y el bloque «Pedido repetido» con «Cruzar las dos». */
/** `cobertura239`: el bloque «📷 Cobertura de fotos» arriba de «🔗 Cruce de compras» (mig 239, fotos sin confirmar
 *  pieza 1): medidor solo owner y solo lectura. Apagado, no se muestra (y la base igual responde 42501 a otro rol). */
/** `recetas280`: el bloque «📝 Recetas · lo que falta» (mig 280) arriba de «Ver conteos»: lo que
 *  respondieron los jefes en Satori Conteo, el interruptor de la lista en el aparato y «Actualizar preguntas». Solo owner. */
/** `fichas248`: el bloque «📥 Importar fichas» (R3, RPC de la mig 248) arriba de «Ver conteos»: carga
 *  el lote.json de las fichas de Drive en el recetario de la marca. Solo owner (la base igual responde 42501 a otro rol). */
export type Novedad = 'cruce226' | 'cobertura239' | 'recetas280' | 'fichas248'
export const NOVEDADES: Readonly<Record<Novedad, string>> = Object.freeze({
  cruce226: 'Cruce: «exacta» y «Pedido repetido»',
  cobertura239: 'Cobertura de fotos',
  recetas280: 'Recetas · lo que falta',
  fichas248: 'Importar fichas',
})
const claveNovedad = (n: Novedad, usuario: string, local: string) => `inv.novedad.${n}:${usuario}:${local}`

/** ¿Este usuario ve la novedad en este local? Fuera del owner, siempre no. */
export function leerVerNovedad(n: Novedad, rol: string | null | undefined, usuario: string | null | undefined,
  local: string | null | undefined): boolean {
  if (!puedeVerNovedades(rol) || !usuario || !local) return false
  try { return almacen()?.getItem(claveNovedad(n, usuario, local)) === '1' } catch { return false }
}

/** Prende o apaga la novedad. Fuera del owner no guarda nada (devuelve false). */
export function guardarVerNovedad(n: Novedad, rol: string | null | undefined, usuario: string | null | undefined,
  local: string | null | undefined, ver: boolean): boolean {
  if (!puedeVerNovedades(rol) || !usuario || !local) return false
  try {
    const s = almacen()
    if (!s) return false
    if (ver) s.setItem(claveNovedad(n, usuario, local), '1'); else s.removeItem(claveNovedad(n, usuario, local))
    return true
  } catch { return false }
}
