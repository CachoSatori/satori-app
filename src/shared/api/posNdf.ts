import type { SupabaseClient } from '@supabase/supabase-js'
import type { ProductoComandado } from '../ndf/ingestNdf'
import type { EstadoFactura } from '../ndf/mapTicket'

import { supabase } from './supabase'

// ╔══════════════════════════════════════════════════════════════════════════════════════╗
// ║ Lectura de las ventas del PoS "Nube de Fuego" (`pos_ndf_*`) — SOLO SELECT              ║
// ╚══════════════════════════════════════════════════════════════════════════════════════╝
//
// Las escribe el puente del PoS (Edge `ingest-ndf`, service-role). Desde la app son de SOLO
// LECTURA: la RLS de la mig 062 no tiene una sola policy de escritura, así que ni siquiera
// habría cómo. Acá no se calcula plata — los montos vienen ya resueltos de la ingesta.
//
// ── LA JORNADA NO ES EL DÍA CIVIL ──────────────────────────────────────────────────────────
// El corte es 07:00 → 07:00 hora de Costa Rica: lo que se factura a la 1 de la mañana pertenece
// al servicio de la noche anterior. En SQL la jornada de un ticket sería
//   ((fecha_registra at time zone 'America/Costa_Rica') - interval '7 hours')::date
// y acá se expresa como el rango equivalente sobre `fecha_registra` (timestamptz), que además
// usa el índice `pos_ndf_tickets (local, fecha_registra)` en vez de escanear la tabla.
//
// Costa Rica es UTC−6 FIJO (sin horario de verano): por eso el offset se escribe a mano y no
// se delega en la zona del navegador, que sería la del que mira la pantalla.

/** Offset de Costa Rica. Fijo, sin horario de verano. */
export const CR_OFFSET = '-06:00'

/** Hora a la que arranca y termina la jornada de servicio. */
export const HORA_CORTE_JORNADA = 7

/** `'2026-09-01'` → el rango `[inicio, fin)` de esa jornada, en instantes con zona. */
export function ventanaJornada(businessDate: string): { desde: string; hasta: string } {
  const [y, m, d] = businessDate.split('-').map(Number)
  const siguiente = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
  const hh = String(HORA_CORTE_JORNADA).padStart(2, '0')
  return {
    desde: `${businessDate}T${hh}:00:00${CR_OFFSET}`,
    hasta: `${siguiente}T${hh}:00:00${CR_OFFSET}`,
  }
}

/**
 * El rango de jornadas `[desde, hasta]` → la ventana de `fecha_registra` que hay que LEER.
 *
 * Es un SUPERSET a propósito, y por los dos lados:
 *
 * · +1 día al final — un lote de noche puede cerrar pasada la medianoche, así que la jornada
 *   `hasta` todavía tiene facturas al día siguiente. Sin este margen se perderían.
 *
 * · −1 día al principio — el que NO es obvio. La jornada de un lote es la fecha del PRIMER
 *   ticket del lote. Si el rango arranca justo después de que un turno cruzó la medianoche, y
 *   solo se leyera desde `desde`, se vería el pedazo de madrugada SIN su apertura: ese lote
 *   truncado calcularía su jornada como `desde` y se colaría en el día equivocado. Con el día
 *   de atrás, el lote entra completo, su jornada da el día anterior y el filtro lo descarta.
 *
 * Un margen de un día alcanza: un turno cierra a las horas, no a los días. Lo que sobra del
 * superset se descarta después por jornada, así que la ventana ancha no ensucia el resultado.
 */
export function ventanaRangoJornadas(desde: string, hasta: string): { desde: string; hasta: string } {
  const dia = (fecha: string, mas: number): string => {
    const [y, m, d] = fecha.split('-').map(Number)
    return new Date(Date.UTC(y, m - 1, d + mas)).toISOString().slice(0, 10)
  }
  return {
    desde: `${dia(desde, -1)}T00:00:00${CR_OFFSET}`,
    hasta: `${dia(hasta, 2)}T00:00:00${CR_OFFSET}`,
  }
}

/** El instante de un ticket → a qué jornada pertenece. Inversa de `ventanaJornada`. */
export function businessDateDe(fechaRegistra: string): string {
  const t = Date.parse(fechaRegistra)
  if (Number.isNaN(t)) return ''
  // A hora de pared CR y después se le restan las 7 h del corte.
  const cr = new Date(t - 6 * 3_600_000 - HORA_CORTE_JORNADA * 3_600_000)
  return cr.toISOString().slice(0, 10)
}

// ── Filas ──────────────────────────────────────────────────────────────────────────────────
// Escritas a mano a propósito: `supabase.gen.ts` se generó antes de las migs 062/063 y todavía
// no conoce estas tablas. Regenerarlo necesita acceso a la base; hasta entonces el cast del
// cliente (abajo) es el único punto sin tipar, y lo que sale de acá SÍ está tipado.

export interface TicketNdfRow {
  numero_factura:    string
  /**
   * `C` cerrada · `X` anulada · `R` en curso (provisional). El día OFICIAL se arma SOLO con
   * `C`; el filtro vive en `armarDia`, que es el embudo único. Viaja en la fila para que ese
   * embudo pueda decidir — sin la columna, un ticket `R` se contaría como venta cerrada.
   */
  estado:            EstadoFactura
  fecha_registra:    string
  /**
   * Cuándo cerró la caja el cajero. Junto con `cajero_login` forma el LOTE de cierre, que es
   * la unidad del turno y de la jornada (ver `shared/ndf/jornada.ts`).
   */
  fecha_cierra:      string | null
  /** `FAC_Facturas.Login`: el cajero que cobró. `111` mañana · `222` tarde. Define el turno. */
  cajero_login:      string | null
  canal:             string | null
  /**
   * Número de mesa del PoS. `null` en delivery y para llevar, que no tienen.
   *
   * Lo usa la lente de "mesa propia" para contar MESAS distintas y no confundirlas con
   * facturas: una mesa que pidió la cuenta en dos tandas son dos facturas y una sola mesa.
   */
  mesa:              string | null
  salonero_login:    string | null
  registrado_por:    string
  turno:             string | null
  con_servicio:      boolean
  servicio_crc:      number | null
  total_crc:         number | null
  valor_servido_crc: number | null
  iva_crc:           number | null
  regalia_crc:       number | null
  descuento_crc:     number | null
  clase_ingreso:     string | null
  pax:               number | null
  pax_nativo:        number | null
  pax_articulo:      number | null
  pax_alerta:        string | null
}

export interface LineaNdfRow {
  ticket_id:       string
  codigo_producto: string | null
  nombre:          string | null
  cantidad:        number | null
  monto:           number | null
  familia:         number | null
  /**
   * El mesero que COMANDÓ esta línea (`FAC_FacturasDet.UsuarioRegistra`).
   *
   * Es lo que permite atribuir la venta por línea en vez de un mesero por ticket, y con eso las
   * facturas PARTIDAS (dos meseros en la misma factura). `null` en las 10 líneas del histórico
   * que el PoS no trae con usuario.
   */
  usuario_registra: string | null
}

/** El id se pide para poder atar cada línea a su ticket. */
export interface TicketNdfConId extends TicketNdfRow { id: string }

/**
 * Lo que devuelve `pos_ventas_tickets_rango` (mig 067): SOLO las columnas que usan el cálculo de
 * ventas (`getDiasMapDesdePos` → `armarDia`) y las lentes de saloneros. Sin medios de pago ni
 * `clase_ingreso` — la función es la que lee el equipo (Mi Rendimiento), no solo gerencia.
 * La justificación de cada columna está en la migración.
 */
export type TicketVentaRow = Pick<TicketNdfConId,
  | 'id' | 'numero_factura' | 'estado' | 'fecha_registra' | 'fecha_cierra' | 'cajero_login'
  | 'canal' | 'mesa' | 'salonero_login' | 'registrado_por' | 'servicio_crc' | 'total_crc'
  | 'valor_servido_crc' | 'iva_crc' | 'regalia_crc' | 'pax' | 'pax_articulo'>

const COLS_TICKET =
  'id, numero_factura, estado, fecha_registra, fecha_cierra, cajero_login, canal, mesa, salonero_login, registrado_por, turno, ' +
  'con_servicio, servicio_crc, total_crc, valor_servido_crc, iva_crc, regalia_crc, ' +
  'descuento_crc, clase_ingreso, pax, pax_nativo, pax_articulo, pax_alerta'

/**
 * El cliente tipado con `Database` todavía no conoce `pos_ndf_*` (ver arriba), así que acá se
 * lo toma con su tipo genérico. Es el ÚNICO punto sin el esquema generado, está en el borde de
 * I/O, y lo que sale de estas funciones vuelve a estar tipado con las interfaces de arriba.
 *
 * El arreglo de fondo es regenerar `supabase.gen.ts` con las migs 062/063 ya aplicadas — hace
 * falta acceso a la base, así que se hace del lado del dueño.
 */
const sb = supabase as unknown as SupabaseClient

// ── Paginación: PostgREST corta en 1.000 filas SIN AVISAR ──────────────────────────────────
//
// Sin un `Range`, PostgREST devuelve su `max-rows` (1.000) y **no dice que hay más**: no hay
// error, no hay warning, no hay flag. La consulta parece haber traído todo. Es el mismo bug que
// ya se arregló en `getAllCashMovements` (`cash.paginado.test.ts`) y en `getAllVentasDias`
// (`ventas.limit.test.ts`), y acá pega fuerte: en staging hay **39.470 tickets y 221.639
// líneas**, así que un rango grande veía el 2,5% de los tickets y creía que ese era el día.
//
// El `.limit(n)` de las otras dos no alcanza acá: habría que adivinar un techo y volveríamos al
// mismo problema en cuanto la tabla lo pase. Se pagina con `.range()` hasta que no venga nada.
//
// ⚠️ EL ORDEN TIENE QUE SER TOTAL. `.range()` pagina por posición: si dos filas empatan en la
// clave de orden, el motor puede devolverlas en distinto orden en dos páginas distintas y la
// misma fila aparece dos veces (o ninguna). Por eso todas las consultas de acá desempatan por
// una columna ÚNICA (`id`), además de su orden natural.

/** Filas por viaje. Es el `max-rows` de PostgREST; pedir más no trae más. */
const TANDA_FILAS = 1000

/** Lo que devuelve una página de PostgREST, en lo mínimo que a este módulo le importa. */
type Pagina = PromiseLike<{ data: unknown; error: { message: string } | null }>

/**
 * Pide páginas y concatena, hasta que una vuelva con MENOS filas de las que se pidieron.
 *
 * "Menos de lo que pedí" = no hay más. Cuando el total es múltiplo exacto de `TANDA_FILAS`, la
 * última página vuelve vacía y cuesta un viaje de más; es el único caso.
 *
 * ⚠️ Esto asume que el servidor sirve las `TANDA_FILAS` completas. Vale porque el tope de
 * PostgREST acá está por arriba de 1.000: `getVentasHist`/`getAllVentasDias` piden
 * `.limit(5000)` y traen las 1.096 filas del histórico, que con un tope menor no pasaría. Si
 * algún día se baja `db_max_rows` por debajo de `TANDA_FILAS`, hay que bajar `TANDA_FILAS`
 * junto con él o esto vuelve a cortar callado.
 */
async function leerTodo<T>(pagina: (desde: number, hasta: number) => Pagina): Promise<T[]> {
  const out: T[] = []
  for (let desde = 0; ; desde += TANDA_FILAS) {
    const { data, error } = await pagina(desde, desde + TANDA_FILAS - 1)
    if (error) throw new Error(error.message)
    const filas = (data ?? []) as T[]
    out.push(...filas)
    if (filas.length < TANDA_FILAS) return out
  }
}

/** Las facturas de UNA jornada de un local, en orden cronológico. */
export async function getTicketsJornada(local: string, businessDate: string): Promise<TicketNdfConId[]> {
  const { desde, hasta } = ventanaJornada(businessDate)
  const { data, error } = await sb
    .from('pos_ndf_tickets')
    .select(COLS_TICKET)
    .eq('local', local)
    .gte('fecha_registra', desde)
    .lt('fecha_registra', hasta)
    .order('fecha_registra', { ascending: true })
  if (error) throw new Error(error.message)
  return (data ?? []) as unknown as TicketNdfConId[]
}

/** El detalle de esas facturas. Sin tickets no se hace la consulta. */
/**
 * Las facturas CERRADAS de un rango de JORNADAS, con el superset de `ventanaRangoJornadas`.
 *
 * Devuelve de más a propósito: el que llama agrupa por lote y se queda con las jornadas que
 * pedía. Filtrar acá por fecha sería imposible — la jornada de un ticket no se puede saber sin
 * ver el resto de su lote.
 *
 * Lee por la función `pos_ventas_tickets_rango` (mig 067), el MISMO camino para todos los roles:
 * filtra `estado = 'C'` y el rango adentro, y devuelve solo `TicketVentaRow` (sin medios de pago).
 * Sin acceso devuelve 0 filas, como el RLS — `getLatidoVentas` distingue ese caso.
 */
export async function getTicketsRango(
  local: string,
  rango: { desde: string; hasta: string },
): Promise<TicketVentaRow[]> {
  const v = ventanaRangoJornadas(rango.desde, rango.hasta)
  // Paginado: un mes de ventas pasa de 1.000 facturas. El orden total (`fecha_registra`, `id`)
  // y el `limit`/`offset` van DENTRO de la función, que es lo que hace que no repita ni saltee.
  return leerTodo<TicketVentaRow>((desde, hasta) => sb.rpc('pos_ventas_tickets_rango', {
    p_local: local, p_desde: v.desde, p_hasta: v.hasta,
    p_limit: hasta - desde + 1, p_offset: desde,
  }))
}

/**
 * Cuántos ids entran en un `IN (...)`. PostgREST los manda en la URL, así que una lista larga
 * (un mes de ventas son miles) la haría explotar por largo. Se pide por tandas y se concatena.
 */
const TANDA_IDS = 200

/**
 * Cuántas tandas de líneas se piden A LA VEZ. Un año de ventas son ~11.000 facturas y ~68.000 líneas
 * (prod, 16-nov): ~55 tandas × 2 páginas. De a una eran ~110 viajes en fila (P&L de un año: 10 s o
 * más); de a 4 son ~28 rondas. El resultado es el MISMO: las tandas se juntan en su orden.
 */
export const TANDAS_EN_PARALELO = 4

export async function getLineasDeTickets(ticketIds: string[]): Promise<LineaNdfRow[]> {
  if (ticketIds.length === 0) return []
  const tandas: string[][] = []
  for (let i = 0; i < ticketIds.length; i += TANDA_IDS) tandas.push(ticketIds.slice(i, i + TANDA_IDS))
  // DOS cortes distintos, por dos motivos distintos:
  //   · `TANDA_IDS` parte la lista de ids para que cada pedido quede chico.
  //   · `leerTodo` pagina las FILAS de cada tanda, porque 200 facturas son ~1.100 líneas
  //     (5,6 por factura en staging) y una sola tanda ya pasa el corte de PostgREST.
  // Sin lo segundo, cada tanda perdía sus líneas de más — callado.
  // Lee por `pos_ventas_lineas` (mig 067), el mismo camino para todos los roles. El orden
  // TOTAL (`ticket_id`, `id`) y el `limit`/`offset` van dentro de la función.
  const leerTanda = (tanda: string[]) => leerTodo<LineaNdfRow>((desde, hasta) => sb.rpc('pos_ventas_lineas', {
    p_ticket_ids: tanda, p_limit: hasta - desde + 1, p_offset: desde,
  }))
  const out: LineaNdfRow[] = []
  for (let i = 0; i < tandas.length; i += TANDAS_EN_PARALELO) {
    const grupo = await Promise.all(tandas.slice(i, i + TANDAS_EN_PARALELO).map(leerTanda))
    for (const filas of grupo) out.push(...filas)
  }
  return out
}

/** Lo que la comparativa necesita de cada factura: a qué jornada cae y con qué armar su neta. */
export interface TicketComparable {
  id:                string
  numero_factura:    string
  fecha_registra:    string
  valor_servido_crc: number | null
}

/**
 * Las facturas CERRADAS de varias jornadas, de una sola consulta, para la comparativa.
 *
 * Devuelve las FACTURAS y no un total: la neta se arma en la app desde las líneas
 * (`modules/ventas/netaVenta.ts`), igual que la del día que se compara. Sumar acá
 * `valor_servido_crc` comparaba el día contra una base ~1,3 % más baja (sin merch ni BOXING).
 *
 * Se pide el rango completo (de la jornada más vieja a la más nueva) y se descarta acá lo que no
 * cae en ninguna de las fechas pedidas: son cuatro fechas sueltas y traer cuatro rangos serían
 * cuatro viajes. Solo vuelven las facturas de esas fechas, así que las líneas se piden de pocas.
 */
export async function getTicketsDeJornadas(
  local: string,
  businessDates: string[],
): Promise<TicketComparable[]> {
  if (businessDates.length === 0) return []
  const ordenadas = [...businessDates].sort()
  const { desde } = ventanaJornada(ordenadas[0])
  const { hasta } = ventanaJornada(ordenadas[ordenadas.length - 1])

  // Paginado por el mismo motivo: un rango de varias jornadas pasa las 1.000 facturas y sin
  // esto el neto salía corto — con la pinta de un día flojo, no de una lectura incompleta.
  // El `id` además desempata el orden.
  const filas = await leerTodo<TicketComparable>(
    (d, h) => sb
      .from('pos_ndf_tickets')
      .select('id, numero_factura, fecha_registra, valor_servido_crc')
      .eq('local', local)
      // Solo CERRADAS. Una R viva en el rango (o una R huérfana que nunca cerró) inflaría el
      // «promedio de 4 semanas» con plata que no es venta.
      .eq('estado', 'C')
      .gte('fecha_registra', desde)
      .lt('fecha_registra', hasta)
      .order('fecha_registra', { ascending: true })
      .order('id', { ascending: true })
      .range(d, h))
  const pedidas = new Set(businessDates)
  return filas.filter(r => pedidas.has(businessDateDe(r.fecha_registra)))
}

// ── Mesas abiertas (snapshot del PoS, "ahora") ─────────────────────────────────────────────

export interface MesaAbiertaRow {
  clave:          string
  numero_factura: string | null
  id_pedido:      string | null
  mesa:           string | null
  salonero_login: string | null
  canal:          string | null
  pax:            number | null
  pax_alerta:     string | null
  updated_at:     string
  // ── Frente C v1: PROVISIONALES de la mesa abierta. Se COPIAN a la pantalla, no se suman a
  // nada: ni a la neta, ni a «Hoy», ni al cuadre. `null` = el agente no pudo calcular.
  monto_estimado_crc: number | null
  pax_pedido:         number | null
  items_valor:        number | null
  /** Productos comandados, agrupados (mig 065). Informativo. `null` = sin detalle. */
  detalle_productos:  ProductoComandado[] | null
}

/**
 * Lo que está abierto AHORA en el local. No lleva filtro de fecha porque no es historial: el
 * agente pisa la tabla entera en cada poll y borra la mesa que se cerró. Por eso solo tiene
 * sentido mirarla cuando se está viendo el día en curso.
 */
export async function getMesasAbiertas(local: string): Promise<MesaAbiertaRow[]> {
  const { data, error } = await sb
    .from('pos_ndf_open')
    .select('clave, numero_factura, id_pedido, mesa, salonero_login, canal, pax, pax_alerta, updated_at, monto_estimado_crc, pax_pedido, items_valor, detalle_productos')
    .eq('local', local)
    .order('updated_at', { ascending: true })
  if (error) throw new Error(error.message)
  return (data ?? []) as unknown as MesaAbiertaRow[]
}

// ── Saloneros: el login del PoS → la persona ───────────────────────────────────────────────

/**
 * Login del PoS de UN local → `full_name` (mig 252: principal y adicionales, por local). Es el puente que
 * convierte un «026» en «MAXO», el mismo rol que cumple `biotime_emp_code` para el reloj.
 *
 * La vista `pos_login_empleado` todavía no está en `supabase.gen.ts`, así que va por el mismo cliente
 * destipado que las tablas `pos_ndf_*`.
 *
 * Esta es la **primera capa** de la resolución, no la única: es el mapeo que mantiene el
 * negocio y por eso manda. Lo que esta consulta no encuentre lo resuelve `nombreSalonero`
 * contra el roster `SALONEROS_CONOCIDOS`, y recién si tampoco está ahí el login sale marcado
 * «sin asignar». Un nombre NUNCA se inventa.
 */
export async function getSaloneroNombres(local: string): Promise<Record<string, string>> {
  // Mig 252 (decisión del dueño, 11-dic): el login del PoS es único POR LOCAL. El mismo «041» puede ser una persona en
  // un local y otra en el otro, así que el mapa es SIEMPRE el del local de las facturas que se miran. Dos fuentes:
  //   · `pos_login_empleado` (vista, mig 252) filtrada por local: principal y adicionales vigentes de los empleados que
  //     la RLS deja ver (owner/manager todos; el resto, los activos), con el nombre de su empleado. Un adicional
  //     («perdió su usuario y le dieron otro») sale con el nombre de su empleado: sus ventas suman en una sola fila.
  //   · `pos_nombres_por_login(local)` (191 + 252): el par login → nombre del local, incluidos los inactivos, para
  //     owner, manager y contador (decisión del dueño 18-nov 11:50). A los demás roles les devuelve 0 filas.
  const [vista, empleados, rpc] = await Promise.all([
    sb.from('pos_login_empleado').select('login, employee_id').eq('location_id', local),
    sb.from('employees').select('id, full_name'),
    sb.rpc('pos_nombres_por_login', { p_local: local }),
  ])
  if (vista.error) throw new Error(vista.error.message)
  if (empleados.error) throw new Error(empleados.error.message)
  const out: Record<string, string> = {}
  const porId = new Map<string, string>()
  for (const e of (empleados.data ?? []) as unknown as { id: string; full_name: string | null }[]) {
    const nombre = (e.full_name ?? '').trim()
    if (e.id && nombre) porId.set(e.id, nombre)
  }
  for (const l of (vista.data ?? []) as unknown as { login: string | null; employee_id: string }[]) {
    const login = (l.login ?? '').trim()
    const nombre = porId.get(l.employee_id)
    if (login && nombre) out[login] = nombre
  }
  if (!rpc.error) {
    for (const e of (rpc.data ?? []) as unknown as { pos_login: string | null; nombre: string | null }[]) {
      const login = (e.pos_login ?? '').trim()
      const nombre = (e.nombre ?? '').trim()
      if (login && nombre) out[login] = nombre
    }
  }
  return out
}

// ── Frescura del feed: ¿el agente sigue vivo? ──────────────────────────────────────────────

/**
 * El latido del agente: cuándo leyó por última vez y si ese último lote falló.
 *
 * Son los DOS campos de `pos_ndf_cursor` que dicen si se puede creer lo que hay en
 * `pos_ndf_open`. Van juntos porque separados mienten: un `last_poll_at` de hace 30 s con un
 * `last_error` encima significa que el agente corrió y NO pudo traer nada, y mirando solo la
 * hora eso se lee como un feed sano.
 */
export interface LatidoPoS {
  /** `pos_ndf_cursor.last_poll_at`. `null` = el agente nunca corrió para este local. */
  ultimoPollAt: string | null
  /** `pos_ndf_cursor.last_error`. `null` = el último lote entró limpio (ver mig 062). */
  error: string | null
}

/**
 * El latido del agente contra el PoS (`pos_ndf_cursor`). Solo LECTURA: acá nunca se escribe.
 *
 * ⚠️ ES EL ÚNICO LATIDO QUE HAY. `pos_ndf_open.updated_at` NO sirve para esto: pese al nombre,
 * no es la frescura del snapshot sino la hora en que se ABRIÓ el pedido (el agente lo copia de
 * `FAC_Pedidos.FechaRegistra`, ver `pos-bridge/consultaAgente.ts`). El upsert lo reescribe en
 * cada poll, pero siempre con el MISMO valor, así que mirarlo no dice nada sobre si el agente
 * respira.
 *
 * Sin este dato «En vivo» puede mentir en silencio: si el agente se cae, `pos_ndf_open` conserva
 * el último snapshot para siempre y las mesas fantasma se siguen pintando como si fueran de ahora.
 *
 * Sin fila de cursor el latido viaja entero en `null` — el agente nunca corrió acá.
 */
export async function getUltimoPollPoS(local: string): Promise<LatidoPoS> {
  const { data, error } = await sb
    .from('pos_ndf_cursor')
    .select('last_poll_at, last_error')
    .eq('local', local)
    .maybeSingle()
  if (error) throw new Error(error.message)
  const fila = (data ?? null) as { last_poll_at: string | null; last_error: string | null } | null
  return {
    ultimoPollAt: fila?.last_poll_at ?? null,
    error:        (fila?.last_error ?? '').trim() === '' ? null : String(fila?.last_error),
  }
}

/**
 * ¿Este usuario puede leer las ventas del PoS? Por `pos_ventas_latido` (mig 067).
 *
 * La función devuelve UNA fila a quien tiene acceso —con la hora del último poll, que puede ser
 * `null` si el agente nunca corrió— y CERO a quien no. Es lo que separa «sin acceso» de «el PoS
 * está vacío» cuando `getTicketsRango` vuelve sin filas.
 */
export async function getLatidoVentas(local: string): Promise<{ acceso: boolean; ultimoPollAt: string | null }> {
  const { data, error } = await sb.rpc('pos_ventas_latido', { p_local: local })
  if (error) throw new Error(error.message)
  const filas = (data ?? []) as { last_poll_at: string | null }[]
  return { acceso: filas.length > 0, ultimoPollAt: filas[0]?.last_poll_at ?? null }
}

// ── La llave de exclusión Hoy ↔ En vivo ────────────────────────────────────────────────────

/**
 * Los `numero_pedido` de las facturas de la jornada que ya EXISTEN como factura: cerradas (`C`)
 * y en curso (`R`). Es la llave que saca una mesa del panel de abiertas.
 *
 * Es la llave que evita el doble conteo: `pos_ndf_open.id_pedido` y
 * `pos_ndf_tickets.numero_pedido` salen los dos del mismo `FAC_Pedidos.NumeroPedido`, así que
 * una mesa que ya se cobró se reconoce por ahí y se saca del panel de abiertas.
 *
 * Hace falta porque el snapshot de abiertas no se limpia al instante: la Edge borra las claves
 * que no vinieron en el lote, y entre poll y poll pasan ~75 s. En esa ventana la misma mesa está
 * en las dos tablas.
 *
 * Va en su PROPIA consulta angosta en vez de sumar la columna a `COLS_TICKET`: ese SELECT lo
 * comparten las pestañas que leen meses de historia, y este campo solo lo necesita «En vivo».
 * Menos payload y, sobre todo, el camino de la plata no se toca.
 */
export async function getPedidosCerradosJornada(
  local: string,
  businessDate: string,
): Promise<Set<string>> {
  const { desde, hasta } = ventanaJornada(businessDate)
  const { data, error } = await sb
    .from('pos_ndf_tickets')
    .select('numero_pedido')
    .eq('local', local)
    // EXPLÍCITO y a propósito: una factura EN CURSO (`R`) también saca la mesa del panel de
    // abiertas. Cuando existe la factura, el pedido ya pasó a `F` en el PoS y salió de
    // `pos_ndf_open`; la mesa está en la etapa de cobro, no abierta. Su plata se ve en
    // «Sin cerrar», no en «Abierto». La `X` (anulada) NO cuenta: una anulación no cierra nada.
    .in('estado', ['C', 'R'])
    .not('numero_pedido', 'is', null)
    .gte('fecha_registra', desde)
    .lt('fecha_registra', hasta)
  if (error) throw new Error(error.message)
  const out = new Set<string>()
  for (const r of (data ?? []) as unknown as { numero_pedido: string | null }[]) {
    const v = (r.numero_pedido ?? '').trim()
    if (v !== '') out.add(v)
  }
  return out
}

// ── Prom/PAX explicado (mig 080) ───────────────────────────────────────────────────────────

/** Una fila del agregado: (día CR, franja horaria CR, salonero, canal) → facturas, pax, neta. */
export interface FilaPromPaxRpc {
  dia:             string
  franja:          'mañana' | 'noche' | 'madrugada'
  salonero_login:  string | null
  canal:           string
  tickets:         number
  pax:             number
  neta:            number
  neta_sin_pax:    number
  tickets_sin_pax: number
}

/**
 * `pos_prompax_agregado`: owner/manager/contador activos (si no, 42501). Rango ≤ 731 días.
 * Devuelve jsonb (no filas) para no chocar con el tope de filas de PostgREST.
 */
export async function getPromPaxAgregado(local: string, desde: string, hasta: string): Promise<FilaPromPaxRpc[]> {
  const { data, error } = await sb.rpc('pos_prompax_agregado', { p_local: local, p_desde: desde, p_hasta: hasta })
  if (error) throw new Error(error.message)
  return ((data ?? []) as FilaPromPaxRpc[]).map(f => ({
    ...f, tickets: Number(f.tickets), pax: Number(f.pax), neta: Number(f.neta),
    neta_sin_pax: Number(f.neta_sin_pax), tickets_sin_pax: Number(f.tickets_sin_pax),
  }))
}

// ── Catálogo por código y ventas por producto (mig 198, Ventas v2 3.1a) ─────────────────────
//
// SOLO LECTURA salvo `guardarAjusteProducto`, que es la única puerta de escritura de lo que carga una persona
// («rinde» y categoría). Las tres devuelven/aceptan lo que la 198 define; la forma la cuida
// `posNdf.contrato198.test.ts`. Ninguna trae medios de pago, mesas, saloneros ni `clase_ingreso` (regla 6).
// Los arreglos crecen SOLO por el final (la 3.1c suma la subcategoría): acá se lee por posición.

/** Una fila de `productos`: (código, familia de la línea, canal). `codigo` null = línea sin código, por nombre. */
export interface VentaProductoRpc {
  codigo:        string | null
  nombre:        string | null
  familia:       number | null
  canal:         string
  unidades:      number
  montoCts:      number
  facturas:      number
  /** Categoría efectiva de esas líneas, ya resuelta por la base (`pos_categoria_efectiva`). La app no la recalcula. */
  categoria:     string
  /** Unidades de líneas en ₡0 (pasos de un menú cerrado, invitaciones). Están incluidas en `unidades`. */
  unidadesCero:  number
  /** Mig 352: solo en un código que el PoS reutilizó, la jornada desde la que es ESTE producto (una fila por vigencia). */
  vigencia?:     string
}

/** Una fila de `meses`: (mes, familia, canal, categoría). */
export interface VentaMesRpc {
  mes:       string
  familia:   number | null
  canal:     string
  unidades:  number
  montoCts:  number
  categoria: string
}

/** Producto del catálogo con su nombre y familia VIGENTES, su «rinde» y su categoría de hoy. */
export interface CatalogoVentaRpc {
  codigo:     string
  nombre:     string
  familia:    number | null
  rinde:      number
  vistoDesde: string
  vistoHasta: string
  categoria:  string
}

export interface FamiliaPosRpc {
  familia:   number
  nombre:    string
  /** Categoría POR DEFECTO de los productos de la familia. */
  categoria: string
  orden:     number
  /** Mig 255: clase de mix POR DEFECTO de sus productos (null = sin clase). Solo en `pos_catalogo_productos`. */
  claseMix?: string | null
}

export interface VentasProductosRpc {
  productos:  VentaProductoRpc[]
  meses:      VentaMesRpc[]
  catalogo:   CatalogoVentaRpc[]
  familias:   FamiliaPosRpc[]
  sinLineas:  { facturas: number; cts: number }
  /** = Σ `dias[].neta_cts` de `pos_ventas_resumen` (190) para el mismo local y rango. La decide la familia de la línea. */
  netaCts:    number
}

/** Producto de «Ajustes → Catálogo»: `categoriaPropia` = la que cargó una persona (null = la de su familia). */
export interface CatalogoAjusteRpc {
  codigo:          string
  nombre:          string
  familia:         number | null
  categoria:       string
  categoriaPropia: string | null
  rinde:           number
  vistoDesde:      string
  vistoHasta:      string
  /** Mig 255: clase de mix que vale hoy (la del código o la de su familia; `sin_clase` si ninguna). */
  claseMix?:       string
  /** Mig 255: la que cargó una persona (null = la de su familia). */
  claseMixPropia?: string | null
}

export interface CatalogoProductosRpc {
  productos:           CatalogoAjusteRpc[]
  familias:            FamiliaPosRpc[]
  /** Lo que una persona puede elegir. Viaja con la respuesta para que la pantalla no guarde otra copia. */
  categoriasEditables: string[]
  /** Las que fija la familia: esos productos se muestran con la categoría bloqueada. */
  categoriasFijas:     string[]
  /** Mig 255: las clases de mix que se pueden elegir. Vacía = la base todavía no tiene la 255 (la pantalla no las ofrece). */
  clasesMix:           string[]
}

const numero = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v ?? 0) || 0)
const numeroONull = (v: unknown): number | null => (v === null || v === undefined ? null : numero(v))
const textoONull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v))
const tuplas = (v: unknown, clave: string, fn: string): unknown[][] => {
  if (!Array.isArray(v) || v.some(x => !Array.isArray(x))) throw new Error(`${fn}: «${clave}» con forma inesperada`)
  return v as unknown[][]
}
const familiasDe = (v: unknown, fn: string): FamiliaPosRpc[] =>
  tuplas(v, 'familias', fn).map(([familia, nombre, categoria, orden, claseMix]) => ({
    familia: numero(familia), nombre: String(nombre ?? ''), categoria: String(categoria ?? 'otros'), orden: numero(orden),
    ...(claseMix === undefined ? {} : { claseMix: textoONull(claseMix) }),
  }))

/** Lo que devuelve `pos_ventas_productos`, por posición. Puro: lo usan el lector y las pruebas. */
export function parsearVentasProductos(json: unknown): VentasProductosRpc {
  const fn = 'pos_ventas_productos'
  const o = json as Record<string, unknown> | null
  if (!o || typeof o !== 'object') throw new Error(`${fn}: respuesta con forma inesperada`)
  const sl = (o.sin_lineas ?? {}) as Record<string, unknown>
  return {
    productos: tuplas(o.productos, 'productos', fn).map(([codigo, nombre, familia, canal, unidades, monto, facturas, categoria, cero, vigencia]) => ({
      codigo: textoONull(codigo), nombre: textoONull(nombre), familia: numeroONull(familia), canal: String(canal ?? ''),
      unidades: numero(unidades), montoCts: numero(monto), facturas: numero(facturas), categoria: String(categoria ?? 'otros'),
      unidadesCero: numero(cero),
      // 352: al final y solo en un código reutilizado.
      ...(vigencia === undefined || vigencia === null ? {} : { vigencia: String(vigencia) }),
    })),
    meses: tuplas(o.meses, 'meses', fn).map(([mes, familia, canal, unidades, monto, categoria]) => ({
      mes: String(mes), familia: numeroONull(familia), canal: String(canal ?? ''), unidades: numero(unidades),
      montoCts: numero(monto), categoria: String(categoria ?? 'otros'),
    })),
    catalogo: tuplas(o.catalogo, 'catalogo', fn).map(([codigo, nombre, familia, rinde, desde, hasta, categoria]) => ({
      codigo: String(codigo), nombre: String(nombre ?? codigo), familia: numeroONull(familia), rinde: numero(rinde) || 1,
      vistoDesde: String(desde), vistoHasta: String(hasta), categoria: String(categoria ?? 'otros'),
    })),
    familias: familiasDe(o.familias, fn),
    sinLineas: { facturas: numero(sl.facturas), cts: numero(sl.cts) },
    netaCts: numero(o.neta_cts),
  }
}

/** Lo que devuelve `pos_catalogo_productos`, por posición. */
export function parsearCatalogoProductos(json: unknown): CatalogoProductosRpc {
  const fn = 'pos_catalogo_productos'
  const o = json as Record<string, unknown> | null
  if (!o || typeof o !== 'object') throw new Error(`${fn}: respuesta con forma inesperada`)
  const lista = (v: unknown, clave: string): string[] => {
    if (!Array.isArray(v)) throw new Error(`${fn}: «${clave}» con forma inesperada`)
    return v.map(String)
  }
  return {
    productos: tuplas(o.productos, 'productos', fn).map(([codigo, nombre, familia, categoria, propia, rinde, desde, hasta, clase, claseProp]) => ({
      codigo: String(codigo), nombre: String(nombre ?? codigo), familia: numeroONull(familia), categoria: String(categoria ?? 'otros'),
      categoriaPropia: textoONull(propia), rinde: numero(rinde) || 1, vistoDesde: String(desde), vistoHasta: String(hasta),
      // 255: al final de la tupla; sin la 255 no vienen.
      ...(clase === undefined ? {} : { claseMix: String(clase ?? 'sin_clase'), claseMixPropia: textoONull(claseProp) }),
    })),
    familias: familiasDe(o.familias, fn),
    categoriasEditables: lista(o.categorias_editables, 'categorias_editables'),
    categoriasFijas: lista(o.categorias_fijas, 'categorias_fijas'),
    clasesMix: o.clases_mix === undefined ? [] : lista(o.clases_mix, 'clases_mix'),
  }
}

/**
 * `pos_ventas_productos` (mig 198): las ventas del período ya sumadas por producto, sin bajar líneas. Owner, contador
 * y el manager de sus locales (si no, 42501). Rango de días CR inclusivo, ≤ 731 días (si no, 22023).
 */
export async function getVentasProductos(local: string, desde: string, hasta: string): Promise<VentasProductosRpc> {
  const { data, error } = await sb.rpc('pos_ventas_productos', { p_local: local, p_desde: desde, p_hasta: hasta })
  if (error) throw new Error(error.message)
  return parsearVentasProductos(data)
}

/** `pos_catalogo_productos` (mig 198): el catálogo entero del local, para «Ajustes → Catálogo» (3.1b). */
export async function getCatalogoProductos(local: string): Promise<CatalogoProductosRpc> {
  const { data, error } = await sb.rpc('pos_catalogo_productos', { p_local: local })
  if (error) throw new Error(error.message)
  return parsearCatalogoProductos(data)
}

/**
 * `pos_producto_ajuste_guardar` (mig 198): guarda los DOS valores juntos (la ficha entera). `rinde` 1 a 20 ·
 * `categoria` null = la de su familia. Todo por defecto borra el ajuste. Owner y manager de su local; el resto 42501.
 * La categoría nunca cambia qué es venta neta.
 */
export async function guardarAjusteProducto(
  local: string, codigo: string, rinde: number, categoria: string | null, claseMix?: string | null,
): Promise<void> {
  if (!Number.isInteger(rinde) || rinde < 1 || rinde > 20) throw new Error('«Rinde» tiene que ser un entero de 1 a 20')
  // Mig 255: con `claseMix` (aunque sea null = la de su familia) va la puerta de 5 argumentos; sin él, la de 4, que
  // conserva la clase guardada.
  const args = { p_local: local, p_codigo: codigo, p_rinde: rinde, p_categoria: categoria }
  const { error } = await sb.rpc('pos_producto_ajuste_guardar', claseMix === undefined ? args : { ...args, p_clase_mix: claseMix })
  if (error) throw new Error(error.message)
}

/**
 * `pos_familia_nombre_guardar` (mig 204): cambia SOLO el nombre de una familia del PoS que ya existe en el local (un
 * rótulo: no mueve ningún número). Solo el owner; el resto 42501. Nombre de 1 a 40 caracteres, letras (con tildes y ñ),
 * números, espacio y ( ) . , - / & ' + #; si no, 22023. Devuelve el nombre como quedó guardado.
 */
export async function guardarNombreFamilia(local: string, familia: number, nombre: string): Promise<string> {
  const { data, error } = await sb.rpc('pos_familia_nombre_guardar', { p_local: local, p_familia: familia, p_nombre: nombre })
  if (error) throw new Error(error.message)
  return String(data ?? nombre)
}
