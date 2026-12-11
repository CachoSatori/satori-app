// ── pos-bridge · el SELECT del día ─────────────────────────────────────────────
//
// Este archivo NO conoce `mssql`: recibe un ejecutor de consultas (lo arma `db.ts`),
// igual que `tools/biotime-bridge/src/fetchPunches.ts`. Así el SQL, el armado de
// las facturas y el mapeo se prueban sin base de datos.
//
// READ-ONLY: tres `SELECT` y nada más. Sin `SELECT *`, sin blobs
// (`FacturaXML/PDF/XMLHacienda`) y sin PII de delivery
// (`Telefono/Direccion/NombreCliente/Lat/Long`).

import {
  entero,
  mapTicket,
  num,
  texto,
  type TicketCrudo,
  type TicketMapeado,
  type EstadoFactura,
} from '../src/shared/ndf/mapTicket'
import { col, colOpt, q, type Esquema } from './esquema.ts'
import type { HorasLinea } from '../src/shared/ndf/ingestNdf.ts'
import { naiveConZonaCR } from './horaCR.ts'

/**
 * Los parámetros de fecha se convierten con estilo 120 (ODBC canónico,
 * `YYYY-MM-DD HH:MM:SS`) en vez de dejar la conversión implícita: así el filtro no
 * depende del `LANGUAGE`/`DATEFORMAT` de la sesión de SQL Server. Van sobre el
 * parámetro, nunca sobre la columna, para no perder el índice.
 */
export const DESDE = 'CONVERT(datetime, @desde, 120)'
export const HASTA = 'CONVERT(datetime, @hasta, 120)'

export interface Queryable {
  query<T>(sql: string, params?: Record<string, unknown>): Promise<{ rows: T[] }>
}

// ── Rango del día ──────────────────────────────────────────────────────────────

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/

/** `2026-09-01` válida y real (no `2026-02-31`). */
export function assertFecha(fecha: string): string {
  if (!FECHA_RE.test(fecha)) {
    throw new Error(`Fecha inválida: ${JSON.stringify(fecha)}. Formato: YYYY-MM-DD.`)
  }
  const [y, m, d] = fecha.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    throw new Error(`Fecha inexistente: ${fecha}.`)
  }
  return fecha
}

/**
 * `2026-09-01` → `['2026-09-01 00:00:00', '2026-09-02 00:00:00')`.
 *
 * Rango semiabierto en vez de `CAST(FechaRegistra AS date) = @fecha`: es la MISMA
 * condición (el datetime del PoS es naive = hora de Costa Rica y no se convierte a
 * nada) pero sargable, así que usa el índice en vez de escanear la tabla entera.
 */
export function rangoDia(fecha: string): { desde: string; hasta: string } {
  assertFecha(fecha)
  const [y, m, d] = fecha.split('-').map(Number)
  const siguiente = new Date(Date.UTC(y, m - 1, d + 1))
  const iso = siguiente.toISOString().slice(0, 10)
  return { desde: `${fecha} 00:00:00`, hasta: `${iso} 00:00:00` }
}

// ── SQL ────────────────────────────────────────────────────────────────────────

/** Cuántas facturas hay por estado en el día (para reportar X y R). */
export function sqlConteoEstados(esq: Esquema): string {
  const f = esq.facturas.tabla
  return `SELECT ${q(col(esq, 'facturas', 'estado'))} AS estado, COUNT(*) AS n
FROM ${q('dbo')}.${q(f)}
WHERE ${q(col(esq, 'facturas', 'fecha'))} >= ${DESDE} AND ${q(col(esq, 'facturas', 'fecha'))} < ${HASTA}
GROUP BY ${q(col(esq, 'facturas', 'estado'))}`
}

/**
 * Filtro incremental del agente (A3): solo las facturas más nuevas que el cursor.
 *
 * La comparación es NUMÉRICA (`CAST(@ultima AS decimal(38,0))`), no de texto: como
 * string, '9' sería mayor que '10' y el agente se saltearía facturas para siempre.
 * `@ultima` viaja como string porque el decimal del PoS no entra en un número de JS.
 */
export const FILTRO_INCREMENTAL = (columna: string): string =>
  `\n  AND (@ultima IS NULL OR ${columna} > CAST(@ultima AS decimal(38,0)))`

/** Los estados que se piden por defecto: solo las CERRADAS. Es lo que cuenta como venta. */
export const ESTADOS_CERRADAS: readonly EstadoFactura[] = ['C']
/**
 * Las que el agente relee cada ciclo sin cursor: `R` en curso (provisional) y `X` anulada.
 * La `X` viaja para que una factura que fue `R` y se anuló deje de figurar como provisional;
 * el frontend la descarta en su embudo.
 */
export const ESTADOS_PROVISIONALES: readonly EstadoFactura[] = ['R', 'X']

const ESTADO_VALIDO = new Set<string>(['C', 'X', 'R'])

/**
 * `f.[Estado] = 'C'` con un solo estado, `f.[Estado] IN ('R', 'X')` con varios. Un estado
 * solo se renderiza igual que siempre para que el SQL de cerradas quede byte-idéntico al
 * que ya está probado. Los valores son literales del código, nunca del `.env`, y aun así
 * se validan contra la unión: un estado inventado explota acá, no en el PoS.
 */
export function filtroEstado(columna: string, estados: readonly EstadoFactura[]): string {
  if (estados.length === 0) throw new Error('filtroEstado: hace falta al menos un estado')
  for (const e of estados) {
    if (!ESTADO_VALIDO.has(e)) throw new Error(`filtroEstado: estado desconocido ${JSON.stringify(e)}`)
  }
  if (estados.length === 1) return `${columna} = '${estados[0]}'`
  return `${columna} IN (${estados.map((e) => `'${e}'`).join(', ')})`
}

/**
 * Las facturas CERRADAS del día, con su pedido y su salonero.
 *
 * El pedido se agrega ANTES del join: una factura puede consolidar varios pedidos
 * (varias mesas) y un `LEFT JOIN` directo multiplicaría la fila de la factura →
 * los medios de pago se contarían dos veces y el total del día saldría inflado.
 *
 * `incremental` agrega el corte por cursor (A3). El dry-run de la Fase 1a no lo usa:
 * quiere el día entero, siempre.
 */
export function sqlFacturas(
  esq: Esquema,
  incremental = false,
  estados: readonly EstadoFactura[] = ESTADOS_CERRADAS,
): string {
  const F = `${q('dbo')}.${q(esq.facturas.tabla)}`
  const P = `${q('dbo')}.${q(esq.pedidos.tabla)}`
  const cf = (campo: string) => q(col(esq, 'facturas', campo))
  const cp = (campo: string) => q(col(esq, 'pedidos', campo))
  const of_ = (campo: string) => {
    const real = colOpt(esq, 'facturas', campo)
    return real ? `f.${q(real)}` : 'NULL'
  }
  // Una fecha opcional de la factura, como TEXTO y con estilo 120, por lo mismo que
  // `FechaRegistra`: así el driver no la mueve de zona. `NULL` si la instalación no
  // tiene la columna.
  const ofFecha = (campo: string) => {
    const real = colOpt(esq, 'facturas', campo)
    return real ? `CONVERT(varchar(19), f.${q(real)}, 120)` : 'NULL'
  }
  // Un texto opcional de la factura (mesa, consecutivo, clave): como varchar, por lo mismo
  // que el número de factura (si alguna fuera decimal, un Number la truncaría).
  const ofTexto = (campo: string) => {
    const real = colOpt(esq, 'facturas', campo)
    return real ? `CAST(f.${q(real)} AS varchar(60))` : 'NULL'
  }
  const op = (campo: string) => {
    const real = colOpt(esq, 'pedidos', campo)
    return real ? `MIN(p.${q(real)})` : 'NULL'
  }
  // Ítem 11: la apertura del pedido (FAC_Pedidos.FechaRegistra), como texto estilo 120.
  const pedidoAbierto = colOpt(esq, 'pedidos', 'fecha') ? 'CONVERT(varchar(19), ped.pedido_abierto, 120)' : 'NULL'
  // El número de pedido también es decimal: sale como varchar por la misma razón que
  // `NumeroFactura` (un Number lo trunca arriba de 2^53).
  const opTexto = (campo: string) => {
    const real = colOpt(esq, 'pedidos', campo)
    return real ? `MIN(CAST(p.${q(real)} AS varchar(40)))` : 'NULL'
  }

  const corte = (columna: string) => (incremental ? FILTRO_INCREMENTAL(columna) : '')

  const emp = esq.empleados.presente
  const joinEmpleados = emp
    ? `\nLEFT JOIN ${q('dbo')}.${q(esq.empleados.tabla)} e ON e.${q(col(esq, 'empleados', 'login'))} = ped.usuario_registra`
    : ''
  const nombreEmpleado = emp ? `e.${q(col(esq, 'empleados', 'nombre'))}` : 'NULL'

  return `SELECT
  CAST(f.${cf('numero')} AS varchar(40))            AS numero_factura,
  CONVERT(varchar(19), f.${cf('fecha')}, 120)       AS fecha_hora,
  ${ofFecha('fechacierra')}                         AS fecha_cierra,
  ${ofTexto('numeromesa')}                          AS mesa_factura,
  ${ofTexto('consecutivofe')}                       AS consecutivo_fe,
  ${ofTexto('clavefe')}                             AS clave_fe,
  ${pedidoAbierto}                                  AS pedido_abierto_en,
  f.${cf('estado')}                                 AS estado,
  ${of_('login')}                                   AS login_cajero,
  ${of_('tipo')}                                    AS tipo_factura,
  ${of_('area')}                                    AS area_factura,
  ped.usuario_registra                              AS usuario_registra,
  ped.usuario_max                                   AS usuario_max,
  ped.personas                                      AS personas,
  ped.pedidos                                       AS pedidos,
  ped.tipo                                          AS tipo_pedido,
  ped.area                                          AS area_pedido,
  ped.mesa                                          AS mesa,
  ped.numero_pedido_txt                             AS numero_pedido,
  ${nombreEmpleado}                                 AS salonero_nombre,
  COALESCE(f.${cf('efectivo')}, 0)                  AS efectivo,
  COALESCE(f.${cf('tarjeta')}, 0)                   AS tarjeta,
  COALESCE(f.${cf('montoelectronico')}, 0)          AS monto_electronico,
  COALESCE(f.${cf('deposito')}, 0)                  AS deposito,
  COALESCE(f.${cf('cheque')}, 0)                    AS cheque,
  COALESCE(f.${cf('cuentacobrar')}, 0)              AS cuenta_cobrar,
  COALESCE(${of_('dolaresefectivo')}, 0)            AS dolares_efectivo,
  COALESCE(${of_('dolarestarjeta')}, 0)             AS dolares_tarjeta,
  COALESCE(f.${cf('vuelto')}, 0)                    AS vuelto
FROM ${F} f
LEFT JOIN (
  SELECT
    p.${cp('numerofactura')}                        AS numero_factura,
    COUNT(*)                                        AS pedidos,
    SUM(COALESCE(p.${cp('personas')}, 0))           AS personas,
    MIN(p.${cp('usuarioregistra')})                 AS usuario_registra,
    MAX(p.${cp('usuarioregistra')})                 AS usuario_max,
    ${op('tipo')}                                   AS tipo,
    ${op('area')}                                   AS area,
    ${op('mesa')}                                   AS mesa,
    ${opTexto('numeropedido')}                      AS numero_pedido_txt,
    ${op('fecha')}                                  AS pedido_abierto
  FROM ${P} p
  INNER JOIN ${F} fp ON fp.${cf('numero')} = p.${cp('numerofactura')}
  WHERE ${filtroEstado(`fp.${cf('estado')}`, estados)}
    AND fp.${cf('fecha')} >= ${DESDE} AND fp.${cf('fecha')} < ${HASTA}${corte(`fp.${cf('numero')}`)}
  GROUP BY p.${cp('numerofactura')}
) ped ON ped.numero_factura = f.${cf('numero')}${joinEmpleados}
WHERE ${filtroEstado(`f.${cf('estado')}`, estados)}
  AND f.${cf('fecha')} >= ${DESDE} AND f.${cf('fecha')} < ${HASTA}${corte(`f.${cf('numero')}`)}
ORDER BY f.${cf('fecha')}, f.${cf('numero')}`
}

// ── Mig 250 · hora por plato ──────────────────────────────────────────────────
//
// Las líneas que se guardan son las de la FACTURA (`FAC_FacturasDet`); las horas viven en las del PEDIDO
// (`FAC_PedidosDet`). No hay un id que ate una con otra, así que se atan por (factura, producto):
//   · el pedido se ata a la factura por `FAC_Pedidos.NumeroFactura` (como en `sqlFacturas`), y sus líneas por la clave
//     real del pedido `(Periodo, Mes, Dia, NumeroPedido)` (como en `sqlLineasAbiertas`);
//   · por cada hora, si TODAS las líneas vivas del pedido con ese producto tienen la MISMA hora (y ninguna vacía), esa
//     es la hora de la línea de la factura; si no (el mismo plato en dos rondas, o alguna sin hora), NULL.
// Nunca se adivina: una cuenta dividida sin pedido, un pedido sin back-link o un plato repetido en rondas distintas
// viajan sin hora. Cuántas líneas traen cada hora se mide con el dato real después de instalar.

/** Campo lógico de `pedidosdet` → alias de la columna en el SELECT del detalle. */
export const HORAS_PEDIDOSDET = {
  fecharegistra:   'hora_registra',
  fechaenvia:      'hora_envia',
  fechapreparando: 'hora_preparando',
  fechaprepara:    'hora_prepara',
  fechasirve:      'hora_sirve',
} as const

/**
 * Se leen horas solo si hay con qué atar la línea del pedido a la factura y al menos una de las cinco columnas existe.
 * Si falta algo, el detalle sale igual que antes (sin JOIN y sin horas): fail-closed, la venta nunca depende de esto.
 */
export function puedeLeerHorasLinea(esq: Esquema): boolean {
  if (!esq.pedidosdet?.presente) return false
  if (['numeropedido', 'periodo', 'mes', 'dia', 'producto'].some((c) => colOpt(esq, 'pedidosdet', c) === null)) return false
  if (['periodo', 'mes', 'dia', 'numeropedido', 'numerofactura'].some((c) => colOpt(esq, 'pedidos', c) === null)) return false
  return Object.keys(HORAS_PEDIDOSDET).some((c) => colOpt(esq, 'pedidosdet', c) !== null)
}

/** El detalle de esas mismas facturas, ya resuelto contra el catálogo de productos. */
export function sqlDetalle(
  esq: Esquema,
  incremental = false,
  estados: readonly EstadoFactura[] = ESTADOS_CERRADAS,
): string {
  const F = `${q('dbo')}.${q(esq.facturas.tabla)}`
  const D = `${q('dbo')}.${q(esq.facturasdet.tabla)}`
  const PR = `${q('dbo')}.${q(esq.productos.tabla)}`
  const cf = (campo: string) => q(col(esq, 'facturas', campo))
  const cd = (campo: string) => q(col(esq, 'facturasdet', campo))
  const od = (campo: string) => {
    const real = colOpt(esq, 'facturasdet', campo)
    return real ? `d.${q(real)}` : 'NULL'
  }

  const corte = incremental ? FILTRO_INCREMENTAL(`f.${cf('numero')}`) : ''

  const clas = esq.clasificaciones.presente
  const joinClas = clas
    ? `\nLEFT JOIN ${q('dbo')}.${q(esq.clasificaciones.tabla)} c ON c.${q(col(esq, 'clasificaciones', 'codigo'))} = pr.${q(col(esq, 'productos', 'clasificacion'))}`
    : ''
  const nombreFamilia = clas ? `c.${q(col(esq, 'clasificaciones', 'nombre'))}` : 'NULL'

  // Mig 250: las horas del pedido por (factura, producto). Mismo filtro de facturas que el SELECT de afuera (estado,
  // rango y corte), así el GROUP BY no recorre pedidos de otros días.
  const horas = puedeLeerHorasLinea(esq)
  let joinHoras = ''
  if (horas) {
    const PD = `${q('dbo')}.${q(esq.pedidosdet.tabla)}`
    const P = `${q('dbo')}.${q(esq.pedidos.tabla)}`
    const cpd = (campo: string) => q(col(esq, 'pedidosdet', campo))
    const cp = (campo: string) => q(col(esq, 'pedidos', campo))
    const estadoDet = colOpt(esq, 'pedidosdet', 'estado')
    const unica = (campo: string, alias: string) => {
      const real = colOpt(esq, 'pedidosdet', campo)
      if (!real) return `    NULL AS ${alias}`
      const c = `pd.${q(real)}`
      return `    CASE WHEN COUNT(*) = COUNT(${c}) AND MIN(${c}) = MAX(${c}) THEN CONVERT(varchar(19), MIN(${c}), 120) END AS ${alias}`
    }
    const corteH = incremental ? FILTRO_INCREMENTAL(`fh.${cf('numero')}`) : ''
    joinHoras = `
LEFT JOIN (
  SELECT
    p.${cp('numerofactura')} AS numero_factura,
    pd.${cpd('producto')} AS producto,
${Object.entries(HORAS_PEDIDOSDET).map(([campo, alias]) => unica(campo, alias)).join(',\n')}
  FROM ${PD} pd
  INNER JOIN ${P} p ON p.${cp('periodo')} = pd.${cpd('periodo')} AND p.${cp('mes')} = pd.${cpd('mes')}
    AND p.${cp('dia')} = pd.${cpd('dia')} AND p.${cp('numeropedido')} = pd.${cpd('numeropedido')}
  INNER JOIN ${F} fh ON fh.${cf('numero')} = p.${cp('numerofactura')}
  WHERE ${filtroEstado(`fh.${cf('estado')}`, estados)}
    AND fh.${cf('fecha')} >= ${DESDE} AND fh.${cf('fecha')} < ${HASTA}${corteH}${estadoDet ? `
    AND (pd.${q(estadoDet)} IS NULL OR pd.${q(estadoDet)} <> 'X')` : ''}
  GROUP BY p.${cp('numerofactura')}, pd.${cpd('producto')}
) hp ON hp.numero_factura = d.${cd('numerofactura')} AND hp.producto = d.${cd('producto')}`
  }
  const selectHoras = Object.values(HORAS_PEDIDOSDET)
    .map((alias) => `  ${horas ? `hp.${alias}` : 'NULL'}${' '.repeat(Math.max(1, 48 - (horas ? 3 + alias.length : 4)))}AS ${alias},\n`)
    .join('')

  return `SELECT
  CAST(d.${cd('numerofactura')} AS varchar(40))     AS numero_factura,
  d.${cd('producto')}                               AS codigo,
  pr.${q(col(esq, 'productos', 'nombre'))}          AS nombre,
  COALESCE(d.${cd('cantidad')}, 0)                  AS cantidad,
  COALESCE(d.${cd('monto')}, 0)                     AS monto,
  COALESCE(d.${cd('imps')}, 0)                      AS imp_servicio,
  COALESCE(${od('impv')}, 0)                        AS imp_venta,
  pr.${q(col(esq, 'productos', 'clasificacion'))}   AS familia,
  ${nombreFamilia}                                  AS familia_nombre,
  ${od('usuarioregistra')}                          AS usuario_registra,
  ${od('esextra')}                                  AS es_extra,
  ${od('compuesto')}                                AS compuesto,
${selectHoras}  COALESCE(${od('descuento')}, 0)                   AS descuento
FROM ${D} d
INNER JOIN ${F} f ON f.${cf('numero')} = d.${cd('numerofactura')}
LEFT JOIN ${PR} pr ON pr.${q(col(esq, 'productos', 'codigo'))} = d.${cd('producto')}${joinClas}${joinHoras}
WHERE ${filtroEstado(`f.${cf('estado')}`, estados)}
  AND f.${cf('fecha')} >= ${DESDE} AND f.${cf('fecha')} < ${HASTA}${corte}
ORDER BY d.${cd('numerofactura')}`
}

// ── Filas crudas ───────────────────────────────────────────────────────────────

export interface FilaFactura {
  numero_factura:    string
  fecha_hora:        string
  /** `FechaCierra` CRUDA (naive = hora CR). Opcional: la columna puede no existir. */
  fecha_cierra?:     unknown
  /** Ítem 11 (mig 081). Opcionales: null si la instalación no tiene la columna. */
  mesa_factura?:      unknown
  consecutivo_fe?:    unknown
  clave_fe?:          unknown
  /** `FAC_Pedidos.FechaRegistra` del pedido de la factura (naive = hora CR). */
  pedido_abierto_en?: unknown
  estado:            string | null
  login_cajero:      unknown
  tipo_factura:      unknown
  area_factura:      unknown
  usuario_registra:  unknown
  usuario_max:       unknown
  personas:          unknown
  pedidos:           unknown
  tipo_pedido:       unknown
  area_pedido:       unknown
  /** Opcionales: solo salen si la instalación tiene esas columnas en FAC_Pedidos. */
  mesa?:             unknown
  numero_pedido?:    unknown
  salonero_nombre:   unknown
  efectivo:          unknown
  tarjeta:           unknown
  monto_electronico: unknown
  deposito:          unknown
  cheque:            unknown
  cuenta_cobrar:     unknown
  dolares_efectivo:  unknown
  dolares_tarjeta:   unknown
  vuelto:            unknown
}

export interface FilaDetalle {
  numero_factura: string
  /** `FAC_FacturasDet.UsuarioRegistra`: el mesero que comandó ESTA línea. */
  usuario_registra: unknown
  codigo:         unknown
  nombre:         unknown
  cantidad:       unknown
  monto:          unknown
  imp_servicio:   unknown
  imp_venta:      unknown
  familia:        unknown
  familia_nombre: unknown
  es_extra:       unknown
  compuesto:      unknown
  /**
   * `FAC_FacturasDet.Descuento`: el descuento de la línea en ₡ (D9, 17-nov). `monto` ya viene NETO.
   * Opcional en el tipo: las filas de las pruebas viejas no lo traen y valen 0, como el SELECT sin la columna.
   */
  descuento?:     unknown
  /**
   * Mig 250: horas de la línea del PEDIDO atadas por (factura, producto), texto estilo 120 (hora CR sin zona) o null.
   * Opcionales: las filas de las pruebas viejas no las traen.
   */
  hora_registra?:   unknown
  hora_envia?:      unknown
  hora_preparando?: unknown
  hora_prepara?:    unknown
  hora_sirve?:      unknown
}

/** Las horas crudas de una fila del detalle → las cinco del lote, con zona CR explícita o null (nunca inventadas). */
export function horasDeLinea(l: FilaDetalle): Required<HorasLinea> {
  return {
    pedido_registra_en:   naiveConZonaCR(l.hora_registra),
    pedido_envia_en:      naiveConZonaCR(l.hora_envia),
    pedido_preparando_en: naiveConZonaCR(l.hora_preparando),
    pedido_prepara_en:    naiveConZonaCR(l.hora_prepara),
    pedido_sirve_en:      naiveConZonaCR(l.hora_sirve),
  }
}

export interface FilaEstado { estado: string | null; n: unknown }

/** `1`, `true`, `'S'`, `'SI'` → true. Los flags del PoS varían de instalación. */
export function banderaVerdadera(v: unknown): boolean {
  if (v === null || v === undefined) return false
  if (typeof v === 'boolean') return v
  if (typeof v === 'number') return v !== 0
  const s = String(v).trim().toUpperCase()
  return s === '1' || s === 'S' || s === 'SI' || s === 'SÍ' || s === 'TRUE' || s === 'Y'
}

// ── Armado ─────────────────────────────────────────────────────────────────────

export interface LecturaDia {
  fecha:           string
  tickets:         TicketMapeado[]
  /**
   * Las filas CRUDAS de la factura, tal como salieron del SELECT.
   *
   * Se devuelven a propósito: `TicketMapeado` no lleva `mesa`, `numero_pedido` ni
   * `fecha_cierra` (no son dominio del mapper), y sin estas filas el backfill no tendría
   * de dónde sacarlas — mandaría los tres campos en null y el upsert le borraría al agente
   * lo que ya había escrito. Ver `extrasPorFactura` en `consultaAgente.ts`.
   */
  facturas:        FilaFactura[]
  /** Estado → cantidad de facturas del día (incluye X y R). */
  conteoEstados:   Record<string, number>
  avisos:          string[]
}

/**
 * Filas crudas → facturas mapeadas. PURA: se prueba con arrays a mano.
 *
 * El detalle se agrupa por `numero_factura` como STRING: `NumeroFactura` es decimal
 * y pasarlo por `Number` pierde precisión arriba de 2^53.
 */
export function armarTickets(
  facturas: FilaFactura[],
  detalle: FilaDetalle[],
): { tickets: TicketMapeado[]; avisos: string[] } {
  const avisos: string[] = []

  const porFactura = new Map<string, FilaDetalle[]>()
  for (const d of detalle) {
    const clave = String(d.numero_factura)
    const lista = porFactura.get(clave)
    if (lista) lista.push(d)
    else porFactura.set(clave, [d])
  }

  let sinDetalle = 0, sinPedido = 0, sinFamilia = 0, variosSaloneros = 0, porLineas = 0, sinHoras = 0
  const tickets = facturas.map(f => {
    const clave = String(f.numero_factura)
    const lineas = porFactura.get(clave) ?? []
    if (lineas.length === 0) sinDetalle++
    if (texto(f.usuario_registra) === null) sinPedido++

    const registra = texto(f.usuario_registra)
    const saloneros_varios = registra !== null && texto(f.usuario_max) !== null && registra !== texto(f.usuario_max)
    if (saloneros_varios) variosSaloneros++

    const items = lineas.map(l => {
      if (l.familia === null || l.familia === undefined) sinFamilia++
      return {
        codigo:         l.codigo,
        nombre:         l.nombre,
        usuario_registra: l.usuario_registra,
        cantidad:       l.cantidad,
        monto:          l.monto,
        impS:           l.imp_servicio,
        impV:           l.imp_venta,
        familia:        l.familia,
        familia_nombre: l.familia_nombre,
        no_cuenta_unidad: banderaVerdadera(l.es_extra) || banderaVerdadera(l.compuesto),
      }
    })

    const crudo: TicketCrudo = {
      numero_factura:   clave,
      fecha_hora:       String(f.fecha_hora ?? ''),
      estado:           texto(f.estado),
      // El canal lo manda el pedido; la factura es el respaldo cuando no hay pedido.
      tipo:             texto(f.tipo_pedido) ?? texto(f.tipo_factura),
      area:             texto(f.area_pedido) ?? texto(f.area_factura),
      login_cajero:     f.login_cajero,
      usuario_registra: f.usuario_registra,
      salonero_nombre:  f.salonero_nombre,
      personas:         f.personas,
      imp_servicio:     lineas.reduce((s, l) => s + num(l.imp_servicio), 0),
      // IVA: lo que dijo el PoS. Si la columna ImpV no existe, el SELECT ya lo trajo
      // en 0 y acá queda 0 — nunca se deriva de neto × 0,13.
      imp_venta:        lineas.reduce((s, l) => s + num(l.imp_venta), 0),
      // Descuento de la factura = Σ `FAC_FacturasDet.Descuento` de sus líneas (₡). Es lo que el mapper
      // ya esperaba en `descuento` y nadie le pasaba (P1-8): con esto `descuento_crc` y la clase
      // `descuento` / `mixta` dejan de salir siempre en 0 / `cobrada`. No toca `total` ni `valor_servido`.
      descuento:        lineas.reduce((s, l) => s + num(l.descuento), 0),
      pedidos:          entero(f.pedidos),
      saloneros_varios,
      medios: {
        efectivo:         f.efectivo,
        tarjeta:          f.tarjeta,
        montoElectronico: f.monto_electronico,
        deposito:         f.deposito,
        cheque:           f.cheque,
        cuentaCobrar:     f.cuenta_cobrar,
        dolaresEfectivo:  f.dolares_efectivo,
        dolaresTarjeta:   f.dolares_tarjeta,
        vuelto:           f.vuelto,
      },
      items,
    }
    const t = mapTicket(crudo)
    if (t.salonero_origen === 'lineas') porLineas++
    // Mig 250: las horas no son dominio del mapper (no mueven un colón); se pegan a cada ítem después. `mapTicket` arma
    // los ítems 1 a 1 y en el mismo orden que `lineas` (lo exige la prueba «hora por plato» de consulta.test.ts).
    // Si alguna vez no coincidiera, la factura viaja SIN horas (y se avisa): la venta nunca depende de esto.
    if (t.items.length !== lineas.length) {
      sinHoras++
      return t
    }
    return { ...t, items: t.items.map((it, i) => ({ ...it, ...horasDeLinea(lineas[i]) })) }
  })

  if (sinDetalle)       avisos.push(`${sinDetalle} factura(s) sin líneas de detalle: su mix y su 10% quedan en 0.`)
  if (sinPedido)        avisos.push(`${sinPedido} factura(s) sin pedido (cuenta dividida o histórico): pax 0; el salonero sale de las líneas si son de uno solo.`)
  if (porLineas)        avisos.push(`${porLineas} factura(s) con el salonero tomado de las líneas (pedido sin salonero o de cajero/sistema).`)
  if (variosSaloneros)  avisos.push(`${variosSaloneros} factura(s) consolidan pedidos de más de un usuario: se acredita el menor.`)
  if (sinFamilia)       avisos.push(`${sinFamilia} línea(s) sin familia: caen en la categoría "otro" del mix.`)
  if (sinHoras)         avisos.push(`${sinHoras} factura(s) sin horas por plato: el mapper no devolvió un ítem por línea.`)

  return { tickets, avisos }
}

/** El día completo: tres consultas y el armado. Solo `SELECT`. */
export async function leerDia(qy: Queryable, esq: Esquema, fecha: string): Promise<LecturaDia> {
  const { desde, hasta } = rangoDia(fecha)
  const params = { desde, hasta }

  const estados = await qy.query<FilaEstado>(sqlConteoEstados(esq), params)
  const conteoEstados: Record<string, number> = {}
  for (const e of estados.rows) conteoEstados[texto(e.estado) ?? '(vacío)'] = num(e.n)

  const facturas = await qy.query<FilaFactura>(sqlFacturas(esq), params)
  const detalle  = await qy.query<FilaDetalle>(sqlDetalle(esq), params)

  const { tickets, avisos } = armarTickets(facturas.rows, detalle.rows)

  const desconocidos = Object.keys(conteoEstados).filter(e => !['C', 'X', 'R'].includes(e))
  if (desconocidos.length) {
    avisos.push(`Estados no previstos en el día: ${desconocidos.join(', ')} (solo se cuentan las C).`)
  }

  return { fecha, tickets, facturas: facturas.rows, conteoEstados, avisos }
}
