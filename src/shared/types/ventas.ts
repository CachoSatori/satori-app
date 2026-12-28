// ── Types for SATORI VENTAS / DASHBOARD module ────────────────

export interface SaloneroDay {
  pax:         number
  total:       number
  com:         number
  beb:         number
  iCom:        number
  iBeb:        number
  iva:         number
  serv:        number
  promPax:     number
  promPlato:   number
  promBebida:  number
  ratioCB:     number
  ratioU:      number
  bebPax:      number
  prods:       [string, number, number][]  // [nombre, qty, monto]
  /**
   * La parte de `total` que fue DELIVERY (canal del ticket). OPCIONAL: solo la fuente PoS la
   * llena, y solo cuando hubo; el `xlsParser` nunca la tuvo, así que sus días quedan iguales
   * (`?? 0`). Sirve para que `getDayStats` no cuente como salón el delivery de un mesero.
   */
  delivery?:   number
  /**
   * Los mismos montos SIN redondear, en céntimos enteros (Σ por ticket de `round(valor × 100)`).
   * OPCIONAL: solo `armarDia` (PoS) lo llena. Existe para que el TOTAL del día y del período se
   * redondee UNA vez sobre la suma cruda (decisión del dueño 18-nov, opción A) y no dependa de
   * cómo se reparten las facturas entre personas. Los campos redondeados de arriba siguen siendo
   * los que se muestran por persona.
   */
  crudoCts?:   CrudoCts
}

/** Montos crudos de un balde (o de un día) en céntimos enteros. Ver `SaloneroDay.crudoCts`. */
export interface CrudoCts {
  neta:     number
  iva:      number
  serv:     number
  delivery: number
}

export interface CajeroDay {
  esCajero:   true
  /**
   * Comensales de los tickets que cayeron en este bucket.
   *
   * OPCIONAL porque solo la fuente PoS lo llena: el `xlsParser` nunca calculó el pax de un
   * bucket de caja, así que sus días quedan exactamente como estaban (`?? 0`).
   *
   * Existe porque en el PoS hay tickets de SALÓN registrados bajo un login de caja
   * (`111`/`222`/`388`). Su plata siempre contó en el total del día; su pax se descartaba, y
   * eso hacía que el PAX del PoS saliera ~9% por debajo del xls en la Paridad aunque el crudo
   * (`pos_ndf_tickets.pax_articulo`) diera exactamente lo mismo.
   */
  pax?:       number
  total:      number
  salon:      number
  delivery:   number
  iva:        number
  serv:       number
  ordenes:    number
  ticketProm: number
  prods:      [string, number, number][]
  /**
   * Los mismos montos SIN redondear, en céntimos enteros (Σ por ticket de `round(valor × 100)`).
   * OPCIONAL: solo `armarDia` (PoS) lo llena. Existe para que el TOTAL del día y del período se
   * redondee UNA vez sobre la suma cruda (decisión del dueño 18-nov, opción A) y no dependa de
   * cómo se reparten las facturas entre personas. Los campos redondeados de arriba siguen siendo
   * los que se muestran por persona.
   */
  crudoCts?:   CrudoCts
}

export interface DiaData {
  fileName:   string
  uploadedAt: string
  saloneros:  Record<string, SaloneroDay | CajeroDay>
}

export type DiasMap = Record<string, DiaData>

export interface HistDay {
  ventaBruta: number
  ventaNeta:  number
  iva:        number
  serv:       number
  salon:      number
  delivery:   number
  pax:        number
  promPax:    number
  source:     'hist'
}

export type HistMap = Record<string, HistDay>

export interface ProductInfo {
  tipo:             string  // 'comida'|'bebida'|'cortesia'|'personal'|'nofood'|'desconocido'
  clasificacion:    string
  subclasificacion: string
  multiplicador:    number
  costo_unitario:   number  // costo de insumos por unidad vendida (food cost)
  /**
   * `true` si el `tipo` lo puso la FAMILIA del PoS y no una persona.
   *
   * Existe para CONGELAR `aggSalonero.iBebAdj`: ese cálculo aplica el `multiplicador` a los
   * productos de tipo `bebida`, y antes de la fusión los del PoS no estaban en el mapa, así
   * que nunca entraban. Sin esta marca, la fusión los activaría de golpe y movería
   * `bebPax` / `promBebida` / `ratioU` / `promTicket` en los días del PoS. El multiplicador
   * sigue aplicándose donde siempre se aplicó: los productos clasificados a mano.
   */
  tipoDeFamilia?:   boolean
}

export type ProductMap = Record<string, ProductInfo>

export interface Meta {
  restaurante: Record<string, number>    // "YYYY-MM" → meta ₡
  margen:      Record<string, number>    // "YYYY-MM" → %
  global: {
    promPax:    number
    bebPax:     number
    ratioCB:    number
    ticketItem: number
    ventas:     number
  }
  salMetas: Record<string, {
    promPax?:    number
    bebPax?:     number
    ratioCB?:    number
    ticketItem?: number
    ventas?:     number
  }>
}

export interface Comp {
  id:     string
  nombre: string
  tipo:   'semanal' | 'mensual' | 'especial'
  inicio: string
  fin:    string
  premio: string
  prods:  { name: string; pts: number }[]
  parts:  string[]
  /** Mínimos para calificar (dueño, 28-dic). Opcionales: sin ellos (o en 0) la competencia es la de siempre. */
  minPuntos?:   number | null
  /** Unidades vendidas sumando todos los productos que participan. */
  minUnidades?: number | null
  /** Cómo se llama lo que se vende, en singular («sake»). Sin él, «producto». */
  nombreUnidad?: string | null
}

// ── Aggregated results ────────────────────────────────────────

export interface AggSalonero {
  nombre:      string
  days:        number
  total:       number
  com:         number
  beb:         number
  pax:         number
  iCom:        number
  iBeb:        number
  promPax:     number
  promPlato:   number
  promBebida:  number
  ratioCB:     number
  ratioU:      number
  bebPax:      number
  promTicket:  number
  prods:       Record<string, { q: number; m: number }>
}

export interface AggGeneral {
  total:       number
  cajTotal:    number
  cajDelivery: number
  cajSalon:    number
  totalRest:   number
  salon:       number
  /** Comensales de TODO el día: los de los meseros MÁS los de los buckets de caja. */
  pax:         number
  /**
   * Solo los comensales de los MESEROS. Es el denominador de `promPax` y `bebPax`.
   *
   * No es lo mismo que `pax` a propósito: esos dos ratios son el BENCHMARK contra el que se
   * compara a un mesero (`aggSalonero`), y el numerador de los dos —`total`, `iBeb`— es de
   * meseros. Meter el pax de caja abajo y dejar la plata de caja afuera arriba desinflaría el
   * benchmark y movería las evaluaciones. `pax` sirve para "cuánta gente vino"; estos dos, para
   * "cómo vende un mesero".
   */
  paxSaloneros: number
  promPax:     number
  iCom:        number
  iBeb:        number
  ratioCB:     number
  ratioU:      number
  bebPax:      number
  promTicket:  number
  cortTotal:   number
  persTotal:   number
  prods:       Record<string, { q: number; m: number }>
}

export interface AggCajero {
  nombre:     string
  days:       number
  total:      number
  salon:      number
  delivery:   number
  ordenes:    number
  ticketProm: number
  prods:      Record<string, { q: number; m: number }>
}

export interface ContabilidadDay {
  fecha:      string
  ventaBruta: number
  ventaNeta:  number
  iva:        number
  serv:       number
  salon:      number
  delivery:   number
  pax:        number
  promPax:    number
}
