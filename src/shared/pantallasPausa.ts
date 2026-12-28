// Compras · pieza 1 (SPEC-bandeja-compras-ia §2.2 y §6 fila 1, D1; firmada el 2-dic): «pantallas en pausa».
//
// Las pestañas de Inventario que no se usan o no pueden decir nada cierto hasta que exista el conteo salen de la barra
// para TODOS los roles. El código y la pantalla siguen: solo el owner las vuelve a ver, prendiendo «Ver pantallas en
// pausa» en Admin → Locales, local por local.
//
// Dónde se guarda (sin esquema en esta pieza): la LISTA es esta constante; el interruptor del owner se recuerda por
// navegador (localStorage, como el local del Club en `api/club.ts`), por usuario y por local. No es un permiso: las
// pestañas en pausa ya las podía ver ese rol y la base sigue validando cada lectura y escritura. Un navegador sin
// storage (modo privado) deja todo en pausa, que es lo seguro.

/** Pestañas de Inventario (`InventarioModule`). `dashboard` es «📊 Stock». */
export type PestanaInventario =
  | 'dashboard' | 'revision' | 'ingredientes' | 'recetas' | 'consumo' | 'foodcost' | 'movimientos'
  | 'pendientes' | 'productos' | 'fe' | 'cruce' | 'costos'

/** Las que la spec pone en pausa (§6 fila 1): Stock, Revisión, Ingredientes, Recetas, Consumo, Food cost, Movimientos. */
export const PANTALLAS_EN_PAUSA: readonly PestanaInventario[] = Object.freeze([
  'dashboard', 'revision', 'ingredientes', 'recetas', 'consumo', 'foodcost', 'movimientos',
] as const)

const EN_PAUSA = new Set<string>(PANTALLAS_EN_PAUSA)
export const estaEnPausa = (id: string): boolean => EN_PAUSA.has(id)

/** «📊 Stock» en pausa: el Inicio no avisa «sin stock» ni «stock bajo» (llevarían a una pantalla en pausa). */
export const STOCK_EN_PAUSA = estaEnPausa('dashboard')

/** Solo el owner usa el interruptor (spec §5.1). */
export const puedeVerPausa = (rol: string | null | undefined): boolean => rol === 'owner'

const PREFIJO = 'inv.pausa.ver'
const clave = (usuario: string, local: string) => `${PREFIJO}:${usuario}:${local}`
const almacen = (): Storage | null => { try { return globalThis.localStorage ?? null } catch { return null } }

/** ¿Este usuario ve las pantallas en pausa en este local? Fuera del owner, siempre no. */
export function leerVerPausa(rol: string | null | undefined, usuario: string | null | undefined,
  local: string | null | undefined): boolean {
  if (!puedeVerPausa(rol) || !usuario || !local) return false
  try { return almacen()?.getItem(clave(usuario, local)) === '1' } catch { return false }
}

/** Prende o apaga el interruptor. Fuera del owner no guarda nada (devuelve false). */
export function guardarVerPausa(rol: string | null | undefined, usuario: string | null | undefined,
  local: string | null | undefined, ver: boolean): boolean {
  if (!puedeVerPausa(rol) || !usuario || !local) return false
  try {
    const s = almacen()
    if (!s) return false
    if (ver) s.setItem(clave(usuario, local), '1'); else s.removeItem(clave(usuario, local))
    return true
  } catch { return false }
}

export type EstadoPestana = 'visible' | 'en_pausa' | 'sin_permiso'

/**
 * Qué pasa con una pestaña para este rol: `sin_permiso` si el rol nunca la vio (se ignora, como cualquier `?vista=`),
 * `en_pausa` si la vería pero está en pausa y el interruptor está apagado, `visible` si va a la barra.
 */
export function estadoPestana(id: string, rolesDeLaPestana: readonly string[], rol: string | null | undefined,
  verPausa: boolean): EstadoPestana {
  if (!rol || !rolesDeLaPestana.includes(rol)) return 'sin_permiso'
  if (estaEnPausa(id) && !(verPausa && puedeVerPausa(rol))) return 'en_pausa'
  return 'visible'
}

/** Texto del aviso de una ruta directa a una pestaña en pausa (voseo, corto). */
export const AVISO_PAUSA_TITULO = 'Esta pantalla está en pausa'
export const AVISO_PAUSA_TEXTO =
  'La sacamos de la barra mientras ordenamos Compras. No se borró nada. Seguí en Inventario con lo que está activo.'

// ── Novedades detrás del interruptor (SPEC-flujo-compras-stock §3.3 regla 4) ─────────────────────────────────────────
// Mismo mecanismo que «Ver pantallas en pausa»: solo el owner, por usuario y por local, en este navegador. Sirve para
// las piezas que entran ocultas hasta la validación física del dueño. Apagado (o sin storage), todos ven lo de antes.
// No es un permiso ni toca la base: las correcciones de integridad de la base valen para todos igual.

/** `cruce226`: lo nuevo de PANTALLA del cruce «exacta» (mig 226, PASE-226 §9 opción b): el aviso «exacta, con tu
 *  toque» y el bloque «Pedido repetido» con «Cruzar las dos». */
/** `cobertura239`: el bloque «📷 Cobertura de fotos» arriba de los «Controles» de «Facturas» (y de «🔗 Cruce de compras», mig 239, fotos sin confirmar
 *  pieza 1): medidor solo owner y solo lectura. Apagado, no se muestra (y la base igual responde 42501 a otro rol). */
/** `recetas280`: el bloque «📝 Recetas · lo que falta» (mig 280) arriba de «Stock y conteos / Ver conteos»: lo que
 *  respondieron los jefes en Satori Conteo, el interruptor de la lista en el aparato y «Actualizar preguntas». Solo owner. */
/** `fichas248`: el bloque «📥 Importar fichas» (R3, RPC de la mig 248) arriba de «Stock y conteos / Ver conteos»: carga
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
  if (!puedeVerPausa(rol) || !usuario || !local) return false
  try { return almacen()?.getItem(claveNovedad(n, usuario, local)) === '1' } catch { return false }
}

/** Prende o apaga la novedad. Fuera del owner no guarda nada (devuelve false). */
export function guardarVerNovedad(n: Novedad, rol: string | null | undefined, usuario: string | null | undefined,
  local: string | null | undefined, ver: boolean): boolean {
  if (!puedeVerPausa(rol) || !usuario || !local) return false
  try {
    const s = almacen()
    if (!s) return false
    if (ver) s.setItem(claveNovedad(n, usuario, local), '1'); else s.removeItem(claveNovedad(n, usuario, local))
    return true
  } catch { return false }
}
