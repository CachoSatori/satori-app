import { ventaPorPersonaDeTotales } from './indicadores'
import type { ProductoComandado } from '../../shared/ndf/ingestNdf'
import type { DiaData, ProductMap } from '../../shared/types/ventas'

// ╔══════════════════════════════════════════════════════════════════════════════════════╗
// ║ Ventas · pestaña EN VIVO — extensión ADITIVA del modelo que ya existe                  ║
// ╚══════════════════════════════════════════════════════════════════════════════════════╝
//
// ── LA REGLA ───────────────────────────────────────────────────────────────────────────────
// El día vive en `DiaData`, el MISMO tipo que produce `xlsParser` y que guarda `ventas_dias`.
// No hay un modelo paralelo: si «En vivo» inventara su propio total del día, tarde o temprano
// diría un número distinto del que dice «Hoy» para la misma fecha, y nadie sabría cuál vale.
//
// Lo que se agrega acá es SOLO lo que el import de xls no puede saber, porque solo existe
// mientras el servicio corre: el ritmo hora por hora, si el local está abierto, la proyección
// de cierre. Todo eso son campos NUEVOS en tipos NUEVOS — no se toca ni se reinterpreta ningún
// campo de `DiaData`, `SaloneroDay` ni `CajeroDay`.
//
// ── POR QUÉ ES BACKWARD-COMPATIBLE ─────────────────────────────────────────────────────────
//   · `DiaData` no cambia: ni un campo agregado, ni uno cambiado de tipo o de significado.
//   · Nada de acá se importa desde `xlsParser`, `ventasUtils` ni ninguna pestaña existente.
//     La dependencia va en un solo sentido: En vivo → el modelo. Nunca al revés.
//   · Los derivados del día NO se recalculan acá: salen de `getDayStats(dia)`, la función que
//     ya usan «Hoy» y Contabilidad.
//
// ── EL ARTÍCULO PAX ────────────────────────────────────────────────────────────────────────
// En el xls, el pax viaja como una línea de producto llamada `PAX`, y `xlsParser` la SACA del
// mix (`if (prod === 'PAX') return`, xlsParser.ts): cuenta comensales, no es algo que se venda.
// El mock respeta eso: `prods` nunca trae `PAX`. Si apareciera, inflaría las unidades del mix
// y el «lo que más se vendió» arrancaría con un artículo que no es un plato.

/** Los dos locales. Mismos slugs que `locations.id`, `work_days.local` y el biotime-bridge. */
export type LocalId = 'santa-teresa' | 'nosara'

export const LOCALES: { id: LocalId; label: string }[] = [
  { id: 'santa-teresa', label: 'Santa Teresa' },
  { id: 'nosara',       label: 'Nosara' },
]

/** El nombre del artículo que el PoS usa para los comensales. Ver el bloque de arriba. */
export const ARTICULO_PAX = 'PAX'

/**
 * El ritmo del día, hora por hora. LIVE-ONLY: el import de xls trae el día entero, sin
 * repartirlo por hora, así que esto no existe en `DiaData`.
 *
 * `hora` es hora de RELOJ de Costa Rica (UTC−6 fijo, sin horario de verano — misma regla que
 * el biotime-bridge y la mig 059), en 24 h.
 *
 * FUENTE FUTURA (PoS `ndf`): hora de cierre de la cuenta · Σ del total · conteo de cuentas.
 */
export interface VentaPorHora {
  hora:    number    // 0–23, hora CR
  monto:   number    // CRC
  tickets: number
}

/**
 * La comparación contra el histórico, sobre la venta acumulada A LA MISMA HORA. Comparar las
 * 19:00 de hoy contra un día entero diría que siempre vamos mal.
 *
 * Fuente: las facturas cerradas de las 4 jornadas comparables (`pos_ndf_*`), con la misma neta
 * que el día (`compararAMismaHora` en `ventasEnVivoDatos.ts`).
 */
export interface ComparativaHistorico {
  /** Neta de la jornada de hace 7 días HASTA la misma hora (o entera, mirando un día cerrado). */
  mismoDiaSemanaPasada: number    // CRC
  /** Promedio de las jornadas comparables que existieron, HASTA la misma hora. */
  promedio4Semanas:     number    // CRC
  /** El cierre ENTERO de la semana pasada. Renglón aparte, nunca la vara del delta en servicio. */
  cierreSemanaPasada?:     number
  /** El promedio del cierre ENTERO de las comparables. */
  cierrePromedio4Semanas?: number
  /** 'HH:MM' CR del corte; `null`/ausente = jornada completa contra jornada completa. */
  aLaHora?: string | null
}

/**
 * ── EL INDICADOR ───────────────────────────────────────────────────────────────────────
 *
 * No mide ventas: mide si se puede confiar en `promPax`. Existe porque en el modelo actual el
 * pax sale del artículo `PAX` del xls, y si el salonero no lo carga, `xlsParser` directamente
 * DESCARTA al salonero del día (`if (!pax || !total) return`). O sea: hoy un pax mal cargado
 * no se ve como un error, se ve como un salonero que no trabajó.
 *
 * Con el PoS en línea se puede medir antes de que eso pase.
 *
 *   pctPaxNativoCargado   → % de mesas con el pax en el campo NATIVO del PoS
 *   matchArticuloVsNativo → cuando además se carga como artículo, % de mesas donde coinciden
 *
 * ⚠ FASE B: necesita el campo nativo de comensales de `ndf` y el puente mesero ↔ `employees`.
 */
export interface CalidadPax {
  salonero:              string
  mesas:                 number
  pctPaxNativoCargado:   number    // 0–100
  matchArticuloVsNativo: number    // 0–100
}

/**
 * Todo lo que la pestaña consume. `dia` es un `DiaData` EXACTAMENTE igual al que produce el
 * import de xls — mismo tipo, misma forma, mismos campos. El resto son los extras live-only.
 *
 * `pm` viaja con el snapshot porque el mix por categoría se arma con `clasificacion`, igual
 * que en Mix Ventas. Cuando el feed sea real, este `pm` se reemplaza por el que ya carga el
 * módulo y el código de la pantalla no cambia.
 */
/**
 * Una mesa abierta, fila por fila.
 *
 * ── EL MONTO ES UN ESTIMADO ────────────────────────────────────────────────────────────────
 * `pos_ndf_open.monto_estimado_crc` (Frente C) es un estimado por catálogo mientras la mesa
 * sigue abierta, no venta. Cuando no viene (`null`), la pantalla muestra «sin total» y nunca
 * «₡0»: un cero se leería como «esta mesa no consumió nada», que es falso.
 */
export interface MesaAbiertaDetalle {
  /** `pedido:<NumeroPedido>` — la identidad estable de la mesa dentro del local. */
  clave:    string
  /** `FAC_Pedidos.NumeroPedido`. Es la llave que cruza con `pos_ndf_tickets.numero_pedido`. */
  idPedido: string | null
  /** Número de mesa del PoS. `null` en delivery y para llevar, que no tienen. */
  mesa:     string | null
  /** El nombre ya resuelto; nunca un login crudo y nunca un nombre inventado. */
  salonero: string
  canal:    string | null
  pax:      number
  /**
   * Desde cuándo está abierta, en ISO. Alias de LECTURA de `pos_ndf_open.updated_at`, cuyo
   * nombre miente: no es la frescura del snapshot sino la hora en que se abrió el pedido.
   * Renombrar la columna sería esquema, así que la verdad se dice acá.
   *
   * `null` cuando la guarda de `tiempoAbiertaConfiable` no puede afirmar que el valor sea
   * la hora de apertura. La pantalla muestra «—», no una duración inventada.
   */
  abiertaDesde: string | null
  /**
   * `true` = la mesa se abrió en una JORNADA ANTERIOR a la que se está mirando. Un servicio no
   * cruza jornadas: una mesa así o se le olvidó cerrarla al personal, o el puente la está
   * reportando abierta cuando ya no lo está.
   *
   * La fila se MARCA, nunca se esconde. Es a propósito: el filtro que debería atajar una mesa
   * ya cobrada (`excluirCerradas`) se apoya en el mismo back-link del PoS que viene vacío
   * justo en los casos raros, así que esta marca es la única defensa que le queda a la
   * pantalla. Tapar la fila sería tapar la evidencia.
   *
   * Se calcula sobre el `updated_at` CRUDO, no sobre `abiertaDesde`: ese llega en `null`
   * cuando la guarda de semántica no concluye, y ahí la marca se perdería justo cuando el
   * feed está más raro. Un sello ilegible NO se marca — no se puede ubicar en ninguna jornada
   * y afirmarlo sería inventar.
   */
  deJornadaAnterior: boolean

  // ── Frente C v1: PROVISIONALES ────────────────────────────────────────────────────────
  // Los tres se COPIAN de `pos_ndf_open` y no se suman a nada. Son un ESTIMADO por catálogo
  // mientras la mesa sigue abierta, y la pantalla lo rotula así («≈ … estimado»). Nunca entran
  // en la neta, en «Hoy» ni en el cuadre: el candado está en los tests.
  /** Bruto estimado. `null` = sin total (no se pudo calcular); `0` = cero real (cortesía). */
  montoEstimado: number | null
  /** Pax por artículo (677 + 2×678). `null` = el pedido no trae esas líneas. */
  paxPedido:     number | null
  /** Líneas con valor servido. `null` = sin líneas usables. */
  itemsValor:    number | null
  /**
   * Productos comandados, agrupados por producto (mig 065). Es lo que abre el desplegable de
   * la fila. Se COPIA de `pos_ndf_open.detalle_productos` y no se suma a nada: es una lista,
   * no plata. `null` = sin detalle → la fila no se despliega.
   */
  productos:     ProductoComandado[] | null
}

/** Qué tan viejo es lo que se está mirando. Sale de `pos_ndf_cursor` (poll + último fallo). */
export interface FrescuraPoS {
  /** Último poll del agente, ISO. `null` = nunca corrió para este local. */
  ultimoPollAt: string | null
  /** Minutos desde ese poll. `null` cuando no hay contra qué medir. */
  minutos:      number | null
  /**
   * `true` = no se puede afirmar que lo que se ve sea de ahora. Lo disparan DOS cosas: que el
   * último poll haya pasado el umbral, o que el agente haya dejado un `last_error`. La pantalla
   * se degrada sola en los dos casos.
   */
  desactualizado: boolean
  /**
   * `pos_ndf_cursor.last_error` — el último fallo que dejó el agente, `null` si el último lote
   * entró limpio. Un poll reciente CON error es un feed roto que se ve sano mirando solo la
   * hora: por eso el motivo viaja hasta la pantalla en vez de quedarse en un booleano.
   */
  error: string | null
}

/** Ver `cajaAbiertaDe` en `ventasEnVivoDatos.ts`. */
export interface CajaAbiertaResumen {
  monto:   number
  cuentas: number
  huerfanas: { cuentas: number; monto: number }
}

export interface SnapshotEnVivo {
  local:           LocalId
  fecha:           string    // 'YYYY-MM-DD' · la JORNADA de servicio, no el día civil
  /** Instante en que se armó el snapshot. La pantalla lo muestra como «actualizado hace…». */
  generadoEn:      string    // ISO
  /**
   * `true` mientras el local está en servicio; `false` fuera de horario, cuando lo que se ve
   * es el ÚLTIMO servicio cerrado. Un dashboard «en vivo» abierto a las 3 de la mañana no
   * puede mostrar un día vacío como si fuera el de hoy.
   */
  servicioEnCurso: boolean
  /**
   * La `fecha_cierra` más nueva de las facturas cerradas (ISO), o `null` sin cierre de caja
   * todavía. Informativo desde la Fase B: ya no decide el % ni el corte de las comparables.
   * Opcional: el generador de ejemplo no lo trae.
   */
  ultimoCierreCaja?: string | null

  /** ── El día, en el modelo de siempre ── */
  dia: DiaData
  pm:  ProductMap

  /** ── Extras que solo existen en vivo ── */
  porHora:          VentaPorHora[]
  // Sin `proyeccionCierre` (Fase A, A-01): se llenaba con el neto cobrado y la pantalla lo
  // mostraba como proyección. La proyección real (decisión del dueño, 30-nov) va a traer DOS
  // cifras con nombre propio: «cierre estimado» y «cierre estimado incluyendo lo comandado ≈».
  historico:        ComparativaHistorico
  /** ⚠ Fase B — hoy son datos de ejemplo, la pantalla los marca como tales. */
  calidadPax:       CalidadPax[]

  // ── Extras del feed real (OPCIONALES) ───────────────────────────────────────────────────
  // Aditivos a propósito: el mock no los trae y sigue cumpliendo el tipo sin cambiar una línea.
  // `DiaData` no tiene dónde guardarlos (su `iva`/`serv` son por salonero), así que viajan acá.

  /** Bruto del día: Σ medios de pago − vuelto (`total_crc`). */
  bruto?:    number
  /** Servicio 10 % cobrado (`Σ servicio_crc`). */
  servicio?: number
  /** IVA informado por el PoS (`Σ iva_crc`). Ver `ivaPendiente`. */
  iva?:      number
  /** Lo regalado, en neto (`Σ regalia_crc`). */
  regalia?:  number
  /**
   * `true` = el PoS todavía no informa IVA (llega en 0 en todo el histórico). La pantalla lo
   * muestra como PENDIENTE en vez de como "₡0": **no se deriva** de neto × 0,13, porque
   * calcular un impuesto que nadie cobró sería inventar plata (SPEC-valor-servido-regalias).
   */
  ivaPendiente?: boolean

  /** Mesas abiertas AHORA (snapshot de `pos_ndf_open`). Solo cuando se mira el día en curso. */
  mesasAbiertas?: number
  /** Comensales sentados en esas mesas. */
  paxAbierto?:    number
  /**
   * De dónde salieron los números. `'pos'` = leídos de `pos_ndf_*`; `'simulado'` = el
   * generador de ejemplo. La pantalla lo dice en pantalla en vez de asumirlo.
   */
  fuente?: 'pos' | 'simulado'

  /**
   * El día partido por LOTE DE CIERRE de caja. Los turnos salen del MAPA de cajas
   * (`CAJAS_POR_LOGIN` en `shared/ndf/jornada.ts`), así que sumar una caja de barra agrega su
   * fila sola. `sinTurno` son las facturas que no cerró ninguna caja conocida — no se reparten
   * a ojo, pero SÍ cuentan: Σ turnos + sinTurno = el neto del día.
   * Opcional: el generador de ejemplo no lo trae.
   */
  turnos?: {
    turnos:   { turno: string | null; etiqueta: string; neto: number; tickets: number; pax: number }[]
    sinTurno: { turno: string | null; etiqueta: string; neto: number; tickets: number; pax: number }
  }

  /**
   * El neto partido en salón / delivery, **por el canal de cada factura**. El modelo del xls
   * solo puede ver el delivery a través del cajero que lo cobró; el PoS lo sabe ticket a ticket.
   */
  canales?: { salon: number; delivery: number }

  /**
   * El mismo día leído por el turno que GUARDA el PoS (el que deciden los cajeros 111/222), en
   * vez de por el corte de las 16:00. Sirve de contraste: si las dos lecturas no coinciden, hay
   * algo que mirar. La etiqueta ya viene traducida — el 222 se dice «Tarde».
   */
  turnosPoS?: { turno: string; neto: number; tickets: number }[]

  /** Quién tiene abierta cada mesa AHORA (conteo y pax; el estimado va en `abiertoEstimado`). */
  abiertasPorSalonero?: { salonero: string; mesas: number; pax: number }[]

  /**
   * Las mesas abiertas UNA POR UNA, ya excluidas las que se cobraron (ver `excluirCerradas`).
   * Es el mismo universo que `abiertasPorSalonero`, sin agrupar.
   */
  mesasDetalle?: MesaAbiertaDetalle[]

  /**
   * «Abierto ≈»: Σ de `monto_estimado_crc` de las mesas abiertas de la jornada que traen total,
   * llevada a NETO. ESTIMADO por catálogo, no venta: nunca se suma a «Cobrado» (ni a la venta
   * oficial `dia` ni a la caja abierta `cajaAbierta`). Las mesas sin total y las de una jornada anterior se cuentan aparte.
   */
  abiertoEstimado?: {
    /** NETO (sin IVA ni servicio): misma base que Cobrado. */
    monto: number
    /** El estimado tal como lo manda el agente (con IVA y servicio según el canal). */
    montoBruto: number
    mesasConTotal: number; mesasSinTotal: number; deJornadaAnterior: number
  }

  /**
   * Cuántas de esas mesas vienen de una jornada anterior (ver `MesaAbiertaDetalle.deJornadaAnterior`).
   * Es el contador de la nota de panel; las filas siguen listadas, marcadas una por una.
   *
   * NO resta de `mesasAbiertas` ni de ninguna cifra de plata: es un rótulo, no un filtro.
   */
  mesasJornadaAnterior?: number

  /**
   * Frescura del feed. Es lo que permite que la pantalla diga «última lectura hace X» y se
   * apague sola cuando el agente dejó de reportar, en vez de pintar mesas viejas como si
   * fueran de ahora.
   */
  frescura?: FrescuraPoS

  /**
   * `false` = no se puede afirmar que `updated_at` sea la hora de apertura (ver la guarda en
   * `tiempoAbiertaConfiable`), así que las duraciones se muestran como «—».
   */
  tiempoAbiertaConfiable?: boolean

  /**
   * Fase B: cuentas COBRADAS con la caja todavía abierta (`estado = 'R'`) que cuentan en
   * «Cobrado» durante el servicio, y las huérfanas (punto 7), que no cuentan y se avisan. NO
   * están en `dia` ni en ninguna cifra oficial: la tarjeta las suma con `cobradoAlMomento`.
   * Misma neta por ticket que la oficial. El generador de ejemplo no lo trae.
   */
  cajaAbierta?: CajaAbiertaResumen

  /**
   * Cuántas FACTURAS lleva cada clave de `dia.saloneros`. `SaloneroDay` no tiene el campo —el
   * modelo del xls nunca contó órdenes por mesero—, así que viaja aparte. Es el denominador
   * del ticket promedio "neto ÷ órdenes".
   */
  ordenes?: Record<string, number>

  /**
   * La jornada partida por TURNO, cada uno con su `DiaData` completo (mismo `armarDia`).
   *
   * Es la partición que va a reusar el dashboard por empleado: **por turno + general**. Todo lo
   * que sabe leer un `DiaData` funciona igual sobre un turno suelto.
   */
  porTurno?: {
    turno:    string | null
    etiqueta: string
    dia:      DiaData
    pm:       ProductMap
    ordenes:  Record<string, number>
    neto:     number
    tickets:  number
    pax:      number
  }[]
}

// ── Derivados live-only ─────────────────────────────────────────────────────────
// Los del DÍA (venta neta, bruta, iva, servicio, salón, delivery, pax, promPax) NO están acá:
// salen de `getDayStats(dia)` de `ventasUtils`, la misma que usan «Hoy» y Contabilidad. Estos
// tres son los que el modelo del xls no puede dar.

/**
 * Cuántas cuentas se cerraron. En el modelo del xls solo los CAJEROS traen conteo
 * (`CajeroDay.ordenes`); los saloneros traen pax, no tickets. En vivo el PoS sí sabe cuántas
 * cuentas cerró cada hora, así que el total sale de ahí.
 */
export function ticketsDelDia(porHora: VentaPorHora[]): number {
  return porHora.reduce((s, h) => s + h.tickets, 0)
}

/** Ticket promedio = venta / tickets. Sin tickets es `0`, no `NaN`: la pantalla muestra «—». */
export function ticketPromedioDe(venta: number, tickets: number): number {
  if (!tickets || tickets <= 0) return 0
  return Math.round(venta / tickets)
}

/**
 * Promedio por pax de una mesa abierta = montoEstimado ÷ paxPedido. `null` cuando falta
 * cualquiera de los dos o el pax es 0: no se divide por cero ni se inventa un promedio, y la
 * pantalla muestra «—». Un estimado de ₡0 con pax sí da 0 (cortesía real, no dato ausente).
 */
export function promPorPaxDe(montoEstimado: number | null, paxPedido: number | null): number | null {
  if (montoEstimado === null || paxPedido === null) return null
  if (!Number.isFinite(montoEstimado) || !Number.isFinite(paxPedido)) return null
  if (paxPedido <= 0) return null
  return Math.round(montoEstimado / paxPedido)
}

/**
 * Variación porcentual contra una referencia. `null` cuando no hay contra qué comparar —
 * distinto de `0`, que sería «igual que la referencia».
 */
export function variacionPct(actual: number, referencia: number): number | null {
  if (!referencia || referencia <= 0) return null
  return ((actual - referencia) / referencia) * 100
}

/**
 * ¿Se puede confiar en el pax? Umbral deliberadamente exigente: por debajo del 90 % de mesas
 * con pax nativo cargado, el denominador tiene demasiados huecos y la pantalla lo dice en vez
 * de mostrar un número que parece preciso.
 */
export const UMBRAL_PAX_CONFIABLE = 90

export function paxEsConfiable(c: Pick<CalidadPax, 'pctPaxNativoCargado'>): boolean {
  return c.pctPaxNativoCargado >= UMBRAL_PAX_CONFIABLE
}

/**
 * El mix por categoría, armado desde `DiaData` + `ProductMap` — el mismo par que usa Mix
 * Ventas. Se agrupa por `clasificacion`, con el mismo fallback (`SIN CLASIFICAR`).
 *
 * El artículo `PAX` no llega nunca acá porque `xlsParser` ya lo saca de `prods`; el guard
 * explícito está igual, para que el día que el feed venga del PoS —donde el pax puede venir
 * como artículo— no se cuele al mix por la puerta de atrás.
 */
export interface MixCategoria {
  categoria: string
  monto:     number
  unidades:  number
  pctMix:    number    // 0–100
}

export function mixPorCategoria(dia: DiaData, pm: ProductMap): MixCategoria[] {
  const acc = new Map<string, { monto: number; unidades: number }>()

  for (const s of Object.values(dia.saloneros)) {
    for (const [nombre, qty, monto] of (s.prods ?? [])) {
      if (nombre.trim().toUpperCase() === ARTICULO_PAX) continue
      const cat = pm[nombre]?.clasificacion || 'SIN CLASIFICAR'
      const e = acc.get(cat) ?? { monto: 0, unidades: 0 }
      e.monto    += monto
      e.unidades += qty
      acc.set(cat, e)
    }
  }

  const total = [...acc.values()].reduce((s, e) => s + e.monto, 0)
  return [...acc.entries()]
    .map(([categoria, e]) => ({
      categoria,
      monto:    e.monto,
      unidades: e.unidades,
      pctMix:   total > 0 ? (e.monto / total) * 100 : 0,
    }))
    .sort((a, b) => b.monto - a.monto)
}

/**
 * ── VENTA POR PAX (§3.F del SPEC) ──────────────────────────────────────────────────────
 * La fuente PRIMARIA de comensales es el **artículo pax**, no el campo nativo del PoS:
 * el nativo no es obligatorio y hoy no es confiable. Cuando el nativo llegue al 100 %
 * (§3.F) esto se invierte y el artículo se retira.
 */
export function ventaPorPax(ventaSalon: number, pax: number): number {
  // La cuenta es la de `indicadores.ts` (D4): quien llama pasa la venta de SALÓN.
  const v = ventaPorPersonaDeTotales(ventaSalon, pax)
  return v === null ? 0 : Math.round(v)
}

/**
 * Los productos del día en el formato que come `topProds` de `ventasUtils`. Se reusa esa
 * función en vez de escribir otro ordenamiento: es la que ya decide qué es «lo que más se
 * vendió» en el resto del módulo.
 */
export function prodsDelDia(dia: DiaData): Record<string, { q: number; m: number }> {
  const out: Record<string, { q: number; m: number }> = {}
  for (const s of Object.values(dia.saloneros)) {
    for (const [nombre, qty, monto] of (s.prods ?? [])) {
      if (nombre.trim().toUpperCase() === ARTICULO_PAX) continue
      if (!out[nombre]) out[nombre] = { q: 0, m: 0 }
      out[nombre].q += qty
      out[nombre].m += monto
    }
  }
  return out
}
