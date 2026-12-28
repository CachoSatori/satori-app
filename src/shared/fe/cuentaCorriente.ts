// ── Cuenta corriente por proveedor y local (PR 2, pantalla; base: mig 235, ya en prod) ──────────────────────────────
//
// Spec: docs/specs/SPEC-cuenta-corriente-proveedores.md (§2.2 estados, §2.3 motivos, §2.4 quién ve qué, «PR 2 · Pantalla»).
// La base calcula TODO (`cc_proveedores_saldos`, `cc_proveedor_cuenta`, owner y contador; el resto recibe 42501). Acá solo
// se leen los JSON y se traducen las claves a palabras con qué hacer: la pantalla nunca muestra una clave cruda
// (`pago_de_mas` → «Se pagó más de lo facturado»). Nada de esto mueve plata.

import { dateCR, fmtDate } from '../utils'
import { monto } from './cruce'

/** Quién ve «Proveedores que nos deben» (spec §2.4, invariante I-6): owner y contador. Manager, cajero y el resto no
 *  ven ni la entrada (la base además responde 42501). */
export const VEN_CUENTA_CORRIENTE = ['owner', 'contador'] as const
export const veCuentaCorriente = (rol: string | null | undefined): boolean =>
  (VEN_CUENTA_CORRIENTE as readonly string[]).includes(rol ?? '')

export type EstadoCuenta = 'confiable' | 'a_revisar' | 'al_dia' | 'le_debemos'

export interface CuentaFila {
  supplier_id: string
  proveedor: string
  location_id: string
  moneda: string
  estado: EstadoCuenta
  saldo: number
  debe: number
  pagado: number
  exceso: number
  nc_firme: number
  nc_duda: number
  neto: number
  firme: number
  n_nc_firme: number
  motivos: string[]
  /** Saldo a favor vivo que Caja cargó a mano (053). Se muestra al lado; NO entra en la cuenta. null en otra moneda. */
  caja_anotado: number | null
  /** (276) Proveedor de servicio (tuvo alguna vez la marca de la 272) y su estado de la spec de servicios §4. */
  es_servicio?: boolean
  estado_servicio?: EstadoServicio | null
}
export interface SinCuentaFila { motivo: string; cuentas: number; pagos: number; monto: number }
export interface Saldos {
  corte: string | null
  hoy: string | null
  contadores: { confiables: number; a_revisar: number; al_dia: number; le_debemos: number; sin_cuenta: number; cuentas: number }
  cuentas: CuentaFila[]
  sin_cuenta: SinCuentaFila[]
  fuera: Record<string, number>
  avisos: { credito_desde_corte_sin_cedula: number }
}

export interface MesCuenta {
  mes: string
  facturado: number
  devoluciones: number
  nc_firme: number
  nc_duda: number
  pagado: number
  saldo_mes: number
  exceso: number
  neto: number
  firme: number
}
export interface MovimientoCuenta {
  hecho: string
  id: string
  clase: string
  lado: string
  monto: number
  monto_hecho: number
  fecha: string | null
  registrado: string | null
  nc: string | null
  dentro: boolean
  motivo: string | null
  duda: string | null
  ref: string | null
  extra: Record<string, unknown>
}
export interface AvisosCuenta {
  fe_reclasificadas: number
  /** (276) Facturas y pagos de un servicio anteriores a su primera marca: no se cuentan. */
  anterior_a_la_marca: number
  pago_factura_anterior_corte: number
  fe_con_pago_anterior_corte: number
  credito_origen_no_aprobado: number
}
export interface EstadoDeCuenta {
  supplier_id: string
  proveedor: string
  location_id: string
  moneda: string
  corte: string | null
  /** (276) Servicio y día (CR) en que arranca su cuenta (primera marca de la 272). */
  es_servicio: boolean
  arranque: string | null
  cuenta: (Omit<CuentaFila, 'proveedor' | 'saldo' | 'caja_anotado'> & { dudas: string[] }) | null
  caja_anotado: number
  meses: MesCuenta[]
  movimientos: MovimientoCuenta[]
  avisos: AvisosCuenta
}

// ── Lectura defensiva del JSON (un campo que falta no rompe la pantalla ni inventa un número) ──────────────────────
const obj = (d: unknown): Record<string, unknown> => (d && typeof d === 'object' && !Array.isArray(d) ? d as Record<string, unknown> : {})
const arr = (d: unknown): unknown[] => (Array.isArray(d) ? d : [])
const num = (d: unknown): number => {
  const n = typeof d === 'number' ? d : typeof d === 'string' && d.trim() !== '' ? Number(d) : NaN
  return Number.isFinite(n) ? n : 0
}
const numONull = (d: unknown): number | null => (d === null || d === undefined ? null : num(d))
const txt = (d: unknown): string => (typeof d === 'string' ? d : d == null ? '' : String(d))
const txtONull = (d: unknown): string | null => (typeof d === 'string' ? d : null)
const textos = (d: unknown): string[] => arr(d).filter((x): x is string => typeof x === 'string')
const ESTADOS: EstadoCuenta[] = ['confiable', 'a_revisar', 'al_dia', 'le_debemos']
const estadoDe = (d: unknown): EstadoCuenta => (ESTADOS.includes(d as EstadoCuenta) ? d as EstadoCuenta : 'a_revisar')
const ESTADOS_SERVICIO: EstadoServicio[] = ['a_revisar', 'confiable', 'vencido', 'factura_sin_pago', 'por_pagar', 'al_dia']
/** Estado de servicio que la pantalla no conoce: «a revisar» (nunca se inventa «al día»). null = no es servicio. */
const estadoServicioDe = (d: unknown): EstadoServicio | null =>
  (d === null || d === undefined ? null : ESTADOS_SERVICIO.includes(d as EstadoServicio) ? d as EstadoServicio : 'a_revisar')

export function parsearSaldos(d: unknown): Saldos {
  const o = obj(d)
  const c = obj(o.contadores)
  const fuera: Record<string, number> = {}
  for (const [k, v] of Object.entries(obj(o.fuera))) fuera[k] = num(v)
  return {
    corte: txtONull(o.corte),
    hoy: txtONull(o.hoy),
    contadores: {
      confiables: num(c.confiables), a_revisar: num(c.a_revisar), al_dia: num(c.al_dia), le_debemos: num(c.le_debemos),
      sin_cuenta: num(c.sin_cuenta), cuentas: num(c.cuentas),
    },
    cuentas: arr(o.cuentas).map(x => {
      const f = obj(x)
      return {
        supplier_id: txt(f.supplier_id), proveedor: txt(f.proveedor) || 'Proveedor sin nombre', location_id: txt(f.location_id),
        moneda: txt(f.moneda) || 'CRC', estado: estadoDe(f.estado), saldo: num(f.saldo), debe: num(f.debe), pagado: num(f.pagado),
        exceso: num(f.exceso), nc_firme: num(f.nc_firme), nc_duda: num(f.nc_duda), neto: num(f.neto), firme: num(f.firme),
        n_nc_firme: num(f.n_nc_firme), motivos: textos(f.motivos), caja_anotado: numONull(f.caja_anotado),
        es_servicio: f.es_servicio === true, estado_servicio: estadoServicioDe(f.estado_servicio),
      }
    }),
    sin_cuenta: arr(o.sin_cuenta).map(x => {
      const f = obj(x)
      return { motivo: txt(f.motivo), cuentas: num(f.cuentas), pagos: num(f.pagos), monto: num(f.monto) }
    }),
    fuera,
    avisos: { credito_desde_corte_sin_cedula: num(obj(o.avisos).credito_desde_corte_sin_cedula) },
  }
}

export function parsearEstadoDeCuenta(d: unknown): EstadoDeCuenta {
  const o = obj(d)
  const cu = o.cuenta && typeof o.cuenta === 'object' ? obj(o.cuenta) : null
  const av = obj(o.avisos)
  return {
    supplier_id: txt(o.supplier_id), proveedor: txt(o.proveedor) || 'Proveedor sin nombre', location_id: txt(o.location_id),
    moneda: txt(o.moneda) || 'CRC', corte: txtONull(o.corte),
    es_servicio: o.es_servicio === true, arranque: txtONull(o.arranque),
    cuenta: cu ? {
      supplier_id: txt(cu.supplier_id), location_id: txt(cu.location_id), moneda: txt(cu.moneda) || 'CRC', estado: estadoDe(cu.estado),
      debe: num(cu.debe), pagado: num(cu.pagado), exceso: num(cu.exceso), nc_firme: num(cu.nc_firme), nc_duda: num(cu.nc_duda),
      neto: num(cu.neto), firme: num(cu.firme), n_nc_firme: num(cu.n_nc_firme), motivos: textos(cu.motivos), dudas: textos(cu.dudas),
      es_servicio: cu.es_servicio === true, estado_servicio: estadoServicioDe(cu.estado_servicio),
    } : null,
    caja_anotado: num(o.caja_anotado),
    meses: arr(o.meses).map(x => {
      const m = obj(x)
      return {
        mes: txt(m.mes), facturado: num(m.facturado), devoluciones: num(m.devoluciones), nc_firme: num(m.nc_firme), nc_duda: num(m.nc_duda),
        pagado: num(m.pagado), saldo_mes: num(m.saldo_mes), exceso: num(m.exceso), neto: num(m.neto), firme: num(m.firme),
      }
    }),
    movimientos: arr(o.movimientos).map(x => {
      const m = obj(x)
      return {
        hecho: txt(m.hecho), id: txt(m.id), clase: txt(m.clase), lado: txt(m.lado), monto: num(m.monto), monto_hecho: num(m.monto_hecho),
        fecha: txtONull(m.fecha), registrado: txtONull(m.registrado), nc: txtONull(m.nc), dentro: m.dentro === true,
        motivo: txtONull(m.motivo), duda: txtONull(m.duda), ref: txtONull(m.ref), extra: obj(m.extra),
      }
    }),
    avisos: {
      fe_reclasificadas: num(av.fe_reclasificadas), anterior_a_la_marca: num(av.anterior_a_la_marca), pago_factura_anterior_corte: num(av.pago_factura_anterior_corte),
      fe_con_pago_anterior_corte: num(av.fe_con_pago_anterior_corte), credito_origen_no_aprobado: num(av.credito_origen_no_aprobado),
    },
  }
}

// ── Palabras: motivos de «a revisar» (lista cerrada de la spec §2.3) ───────────────────────────────────────────────
export interface TextoMotivo { texto: string; queHacer: string }

export const MOTIVOS_A_REVISAR: Record<string, TextoMotivo> = {
  pago_de_mas: {
    texto: 'Se pagó más de lo facturado',
    queHacer: 'Mirá los pagos del mes: puede ser un pago doble, un monto mal escrito o una factura electrónica que todavía no llegó. Si falta una factura, esperala unos días o pedísela al proveedor.',
  },
  nc_en_duda: {
    texto: 'Hay una nota de crédito sin resolver',
    queHacer: 'Decidila en «Notas por resolver», en esta misma pestaña: de qué factura es y qué corrige.',
  },
  posible_duplicado: {
    texto: 'Puede haber otro proveedor que es el mismo',
    queHacer: 'Hay otro proveedor con un nombre parecido. Revisá si son el mismo; unirlos lo decide el dueño.',
  },
  otro_local: {
    texto: 'En otro local se le debe a este proveedor',
    queHacer: 'Revisá a qué local corresponde cada factura: puede ser una factura cargada al local equivocado.',
  },
  fe_sin_local: {
    texto: 'Tiene facturas electrónicas sin local',
    queHacer: 'Hay facturas de este proveedor que no se sabe a qué local van. Asignales el local con «Reclasificar…» → «Otro local».',
  },
  devolucion_sin_asignar: {
    texto: 'Hay una devolución de plata sin proveedor en este local',
    queHacer: 'En Caja hay un ingreso «Devolución de proveedor» sin proveedor: averiguá de quién es antes de reclamar.',
  },
  pago_mixto: {
    texto: 'Un pago fue parte en colones y parte en dólares',
    queHacer: 'Acá se suman solo los colones; los dólares se muestran aparte. Revisá ese pago en Caja.',
  },
  pago_moneda_dudosa: {
    texto: 'No se sabe en qué moneda fue un pago',
    queHacer: 'Revisá en Caja el monto y el tipo de cambio de ese pago.',
  },
  moneda_usd: {
    texto: 'Cuenta en dólares',
    queHacer: 'Por ahora las cuentas en dólares siempre se revisan a mano.',
  },
  pago_fecha_futura: {
    texto: 'Un pago tiene fecha en el futuro',
    queHacer: 'Corregí la fecha de ese pago en Caja (suele ser el reloj del teléfono). No cuenta hasta ese día.',
  },
  total_nulo: {
    texto: 'Una factura o nota vino sin total',
    queHacer: 'Buscá el comprobante en Inventario → «Facturas» → «Controles» y revisá si se leyó bien.',
  },
  pago_sin_fecha_factura: {
    texto: 'Un pago no tiene la foto de su factura con fecha',
    queHacer: 'Subí la foto de la factura a ese pago en Caja, o confirmá de qué factura es. El saldo no cambia; solo impide darlo por seguro.',
  },
}

/** Texto de un motivo de «a revisar». Uno que la pantalla no conoce NUNCA se muestra crudo: queda un texto genérico. */
export function textoMotivo(clave: string): TextoMotivo {
  return MOTIVOS_A_REVISAR[clave] ?? { texto: 'Hay algo para revisar en esta cuenta', queHacer: 'Abrí el estado de cuenta y mirá los movimientos.' }
}

// ── Palabras: por qué un movimiento no cuenta (fuera de cuenta) ─────────────────────────────────────────────────────
export const MOTIVOS_FUERA: Record<string, string> = {
  no_aprobado: 'Pago sin aprobar: no cuenta todavía',
  sin_proveedor: 'Pago sin proveedor: no cuenta',
  devolucion_sin_asignar: 'Devolución sin proveedor: no cuenta',
  proveedor_inactivo: 'Proveedor dado de baja: no cuenta',
  sin_cedula: 'Proveedor sin cédula: no cuenta',
  emisor_sin_proveedor: 'Emisor que no es ningún proveedor: no cuenta',
  servicio_banco: 'Servicio que se paga por banco: no cuenta',
  no_emite_fe: 'Proveedor que no emite factura electrónica: no cuenta',
  factura_anterior_corte: 'No cuenta: según la foto, paga una factura de antes del corte',
  pago_fecha_futura: 'Fecha en el futuro: no cuenta hasta ese día',
  pago_moneda_dudosa: 'No se sabe la moneda: no cuenta',
  reclasificada: 'Reclasificada como otra empresa o personal: no cuenta',
  rechazada_hacienda: 'Rechazada por Hacienda: no cuenta',
  fe_sin_local: 'Sin local: no cuenta',
  total_nulo: 'Vino sin total: no cuenta',
  nc_no_leida: 'Nota que no se pudo leer bien: no cuenta',
  nc_descontada: 'Nota que ya se descontó al pagar: no cuenta',
  nc_sin_efecto: 'Nota que no cambia plata: no cuenta',
  // (276, fase 2) servicio: lo de antes de su primera marca no entra (sin saldo inicial)
  anterior_a_la_marca: 'Anterior a la marca: no se cuenta',
}
export const textoFuera = (clave: string): string => MOTIVOS_FUERA[clave] ?? 'No cuenta en este saldo'

// ── Palabras: «sin cuenta» por motivo ────────────────────────────────────────────────────────────────────────────
export const MOTIVOS_SIN_CUENTA: Record<string, TextoMotivo> = {
  sin_cedula: {
    texto: 'Proveedores sin cédula',
    queHacer: 'Sin cédula no se pueden unir sus facturas con sus pagos. Se resuelve en «Emisores sin proveedor» (más arriba, la ve el dueño).',
  },
  proveedor_inactivo: { texto: 'Proveedores dados de baja', queHacer: 'Si siguen vendiendo, reactivalos en Caja → Proveedores.' },
  servicio_banco: { texto: 'Servicios que se pagan por banco', queHacer: 'Se pagan fuera de Caja: están en «Servicios», arriba. Para controlarlos, marcá el proveedor.' },
  no_emite_fe: { texto: 'Proveedores que no emiten factura electrónica', queHacer: 'Sin factura electrónica no hay con qué armar la cuenta. No hace falta hacer nada.' },
}
export const textoSinCuenta = (clave: string): TextoMotivo =>
  MOTIVOS_SIN_CUENTA[clave] ?? { texto: 'Otros sin cuenta', queHacer: 'No se puede armar su cuenta.' }

// ── Palabras: clase de movimiento ─────────────────────────────────────────────────────────────────────────────────
export function textoClase(m: Pick<MovimientoCuenta, 'clase' | 'nc'>): string {
  switch (m.clase) {
    case 'FE': return 'Factura'
    case 'ND': return 'Nota de débito'
    case 'NC': return m.nc === 'firme' ? 'Nota de crédito' : m.nc === 'en_duda' ? 'Nota de crédito (sin resolver)' : 'Nota de crédito'
    case 'pago': return 'Pago'
    case 'devolucion': return 'Devolución de plata'
    default: return 'Movimiento'
  }
}

// ── Avisos del estado de cuenta (B-1 y vecinos) ─────────────────────────────────────────────────────────────────
const plural = (n: number, uno: string, varios: string) => (n === 1 ? uno : varios)

/** Avisos del detalle de una cuenta, en palabras. B-1 (spec §1.6, D-11): un pago que sale porque la foto dice que paga
 *  una factura de antes del corte SIEMPRE se avisa: si la fecha de la foto está mal, el saldo está mal. */
export function avisosEstadoDeCuenta(a: AvisosCuenta, corte: string | null = null, arranque: string | null = null): { clave: keyof AvisosCuenta; texto: string }[] {
  const delCorte = corte && dateCR(corte) ? `del corte (${fmtDate(dateCR(corte))})` : 'del corte'
  const r: { clave: keyof AvisosCuenta; texto: string }[] = []
  if (a.pago_factura_anterior_corte > 0) {
    const n = a.pago_factura_anterior_corte
    r.push({ clave: 'pago_factura_anterior_corte',
      texto: `${n} ${plural(n, 'pago no cuenta porque su foto dice', 'pagos no cuentan porque sus fotos dicen')} que paga${n === 1 ? '' : 'n'} una factura de antes ${delCorte}. Si la fecha de la foto está mal leída, revisá la foto de ese pago en Caja: el saldo cambia.` })
  }
  if (a.fe_con_pago_anterior_corte > 0) {
    const n = a.fe_con_pago_anterior_corte
    r.push({ clave: 'fe_con_pago_anterior_corte',
      texto: `${n} ${plural(n, 'factura se pagó', 'facturas se pagaron')} antes ${delCorte}: acá ${plural(n, 'aparece', 'aparecen')} como deuda aunque ya ${plural(n, 'esté pagada', 'estén pagadas')}.` })
  }
  if (a.anterior_a_la_marca > 0) {
    const n = a.anterior_a_la_marca
    const desde = arranque ? ` (${fmtDate(arranque)})` : ''
    r.push({ clave: 'anterior_a_la_marca',
      texto: `${n} ${plural(n, 'factura o pago es anterior', 'facturas o pagos son anteriores')} a la marca «genera su pendiente»${desde}: se ${plural(n, 've', 'ven')} en gris y no se ${plural(n, 'cuenta', 'cuentan')}. La cuenta de un servicio arranca el día de su primera marca.` })
  }
  if (a.fe_reclasificadas > 0) {
    const n = a.fe_reclasificadas
    r.push({ clave: 'fe_reclasificadas',
      texto: `${n} ${plural(n, 'factura está reclasificada', 'facturas están reclasificadas')} como otra empresa o personal: no ${plural(n, 'cuenta', 'cuentan')}.` })
  }
  if (a.credito_origen_no_aprobado > 0) {
    r.push({ clave: 'credito_origen_no_aprobado',
      texto: 'Caja tiene un saldo a favor de este proveedor cuyo pago de origen no está aprobado.' })
  }
  return r
}

// ── Monto de un movimiento que no cuenta (hallazgo 435) ─────────────────────────────────────────────────────────────
// Un pago o devolución de Caja que NO cuenta trae `monto_hecho` = `amount_crc` del movimiento: siempre en colones, sea
// cual sea la moneda de la cuenta. En la cuenta en dólares eso dibujaba los colones con «$» y, en un pago en dólares
// puros (`amount_crc` = 0), «$0». Solo presentación: nada de esto entra en saldos ni se recalcula plata.

/** Montos guardados en el movimiento de Caja (`cash_movements`), tal cual. */
export interface MontoCaja { usd: number; crc: number }

/** Filas de Caja (pago o devolución); las FE traen su total en la moneda de la cuenta. */
export const esFilaDeCaja = (m: Pick<MovimientoCuenta, 'hecho'>): boolean => m.hecho === 'pago' || m.hecho === 'ingreso'

/** Fila de Caja que no cuenta, en una cuenta que no es en colones: su `monto_hecho` está en colones y no alcanza. */
export const necesitaMontoCaja = (m: Pick<MovimientoCuenta, 'hecho' | 'dentro'>, moneda: string): boolean =>
  !m.dentro && moneda !== 'CRC' && esFilaDeCaja(m)

/** Texto del monto de una fila del estado de cuenta. Lo que cuenta, en la moneda de la cuenta (igual que antes). Lo que
 *  no cuenta en dólares: los dólares del movimiento y, si el movimiento guardó colones, esos colones al lado. Sin los
 *  montos de Caja, los colones con «₡» (nunca con «$») o «—» si no hay: nunca «$0». */
export function textoMontoMovimiento(m: Pick<MovimientoCuenta, 'hecho' | 'dentro' | 'monto' | 'monto_hecho'>, moneda: string,
  caja?: MontoCaja | null): string {
  if (m.dentro) return monto(m.monto, moneda)
  if (!necesitaMontoCaja(m, moneda)) return monto(m.monto_hecho, moneda)
  if (moneda === 'USD' && caja && caja.usd > 0) {
    return caja.crc > 0 ? `${monto(caja.usd, 'USD')} (${monto(caja.crc, 'CRC')})` : monto(caja.usd, 'USD')
  }
  return m.monto_hecho > 0 ? monto(m.monto_hecho, 'CRC') : '—'
}

/** Línea de «Caja ya tiene anotado» (hallazgo 376): deja claro que es lo que Caja cargó y que NO se suma ni se resta. */
export function textoCajaAnotado(v: number | null, moneda = 'CRC'): string | null {
  if (v === null || !(v > 0)) return null
  return `Caja ya tiene anotado ${monto(v, moneda)} como saldo a favor de este proveedor (lo cargaron a mano en Caja). Es otra anotación: no se suma ni se resta a este saldo.`
}

/** Titular de una fila (spec §2.2): confiable → «te debe ₡firme»; a revisar → «puede que te deba hasta ₡neto». */
export function titularCuenta(c: Pick<CuentaFila, 'estado' | 'proveedor' | 'saldo' | 'firme' | 'neto' | 'moneda'>): string {
  if (c.estado === 'confiable') return `${c.proveedor} te debe ${monto(c.firme, c.moneda)}`
  if (c.estado === 'a_revisar') return `Puede que ${c.proveedor} te deba hasta ${monto(c.neto, c.moneda)}`
  if (c.estado === 'le_debemos') return `${c.proveedor}: le debemos`
  return `${c.proveedor}: al día`
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
/** «2026-11-01» → «noviembre 2026». */
export function nombreMes(mes: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(mes)
  if (!m) return mes
  return `${MESES[Number(m[2]) - 1] ?? m[2]} ${m[1]}`
}
/** Día CR de un instante («2026-11-03»), para cada movimiento. */
export const diaCR = (t: string | null): string => (t ? dateCR(t) || '—' : '—')

// ── (276, fase 2) Servicios en la cuenta corriente ─────────────────────────────────────────────────────────────────
// Spec: docs/specs/SPEC-servicios-cuenta-corriente.md §2.5 (par de Caja por factura) y §4 (estados de un servicio). La base
// (mig 276) calcula todo y devuelve códigos; acá se traducen a palabras. Un servicio = proveedor que tuvo alguna vez la
// marca «Factura solo electrónica: genera su pendiente» (272); su cuenta arranca el día de la primera marca.

/** Estados de una cuenta de servicio (spec §4). Prioridad de la base: a revisar → vencido → factura sin pago → por
 *  pagar → al día; «confiable» y «a revisar» son los de la 235. */
export type EstadoServicio = 'a_revisar' | 'confiable' | 'vencido' | 'factura_sin_pago' | 'por_pagar' | 'al_dia'

export const ESTADO_SERVICIO: Record<EstadoServicio, { etiqueta: string; explicacion: string; alerta: boolean }> = {
  vencido: {
    etiqueta: '⏰ Vencido', alerta: true,
    explicacion: 'Tiene una factura con su pago vencido en Caja → Pendientes. Pagala o revisá la fecha de pago.',
  },
  factura_sin_pago: {
    etiqueta: '⚠ Factura sin pago', alerta: true,
    explicacion: 'Hay una factura sin pago en la app: no tiene pendiente en Caja ni un pago cargado. Revisá si se pagó por banco o si el pendiente se borró.',
  },
  por_pagar: {
    etiqueta: '🕓 Por pagar', alerta: false,
    explicacion: 'Su pago está en Caja → Pendientes y todavía no vence.',
  },
  al_dia: {
    etiqueta: '✓ Al día', alerta: false,
    explicacion: 'Todo lo facturado desde la marca está pagado.',
  },
  a_revisar: {
    etiqueta: '⚠ A revisar', alerta: true,
    explicacion: 'Puede que nos deba: mirá los motivos antes de reclamar.',
  },
  confiable: {
    etiqueta: '✓ Confiable', alerta: false,
    explicacion: 'Todo está pagado y además hay notas de crédito: nos debe.',
  },
}

export interface ServicioFila {
  supplier_id: string
  proveedor: string
  location_id: string
  moneda: string
  estado_servicio: EstadoServicio
  estado: EstadoCuenta
  debe: number
  pagado: number
  exceso: number
  neto: number
  firme: number
  motivos: string[]
  /** La marca sigue puesta hoy (si no, sus facturas nuevas ya no generan pendiente). */
  marcado_hoy: boolean
  /** Día (CR, AAAA-MM-DD) en que arranca su cuenta: la primera marca. */
  arranque: string | null
  /** (286) Montos y fechas de la fila (§3.1 y §3.2), armados con las facturas que trae `cc_servicios` (una sola consulta
   *  para toda la sección). null si la base no las trae (antes de la 286): la fila dice solo el estado. */
  resumen: ResumenServicio | null
}
/** Servicio de la 211 que se paga por banco y NO tiene la marca: sigue sin cuenta (se paga fuera de Caja). */
export interface PorBancoSinMarca {
  location_id: string
  emisor: string | null
  supplier_id: string | null
  proveedor: string | null
  fe_desde_corte: number
  ultima_fe: string | null
}
/** Servicio marcado que no tiene cuenta en este local (hallazgo 2 del verificador de la 276): todas sus facturas son
 *  anteriores a la marca, todavía no le llegó ninguna, o no tiene cédula. */
export interface ServicioSinCuenta {
  supplier_id: string
  proveedor: string
  arranque: string | null
  marcado_hoy: boolean
  sin_cedula: boolean
}
export interface Servicios {
  corte: string | null
  hoy: string | null
  marcados: ServicioFila[]
  sin_cuenta: ServicioSinCuenta[]
  por_banco_sin_marca: PorBancoSinMarca[]
}

export function parsearServicios(d: unknown): Omit<Servicios, 'sin_cuenta'> {
  const o = obj(d)
  return {
    corte: txtONull(o.corte),
    hoy: txtONull(o.hoy),
    marcados: arr(o.marcados).map(x => {
      const f = obj(x)
      return {
        supplier_id: txt(f.supplier_id), proveedor: txt(f.proveedor) || 'Proveedor sin nombre', location_id: txt(f.location_id),
        moneda: txt(f.moneda) || 'CRC', estado_servicio: estadoServicioDe(f.estado_servicio) ?? 'a_revisar', estado: estadoDe(f.estado),
        debe: num(f.debe), pagado: num(f.pagado), exceso: num(f.exceso), neto: num(f.neto), firme: num(f.firme),
        motivos: textos(f.motivos), marcado_hoy: f.marcado_hoy === true, arranque: txtONull(f.arranque),
        resumen: Array.isArray(f.facturas) ? resumenServicio({ movimientos: f.facturas.map(facturaDeServicio) }) : null,
      }
    }),
    por_banco_sin_marca: arr(o.por_banco_sin_marca).map(x => {
      const f = obj(x)
      return {
        location_id: txt(f.location_id), emisor: txtONull(f.emisor), supplier_id: txtONull(f.supplier_id), proveedor: txtONull(f.proveedor),
        fe_desde_corte: num(f.fe_desde_corte), ultima_fe: txtONull(f.ultima_fe),
      }
    }),
  }
}

/** (286) Una factura de `cc_servicios.marcados[].facturas` (FE o ND que cuenta, con su par de Caja) como movimiento. */
function facturaDeServicio(x: unknown): Pick<MovimientoCuenta, 'dentro' | 'clase' | 'monto' | 'extra'> {
  const f = obj(x)
  return { dentro: true, clase: txt(f.clase), monto: num(f.monto), extra: { par: f.par } }
}

/** Una fila de la bitácora de marcas de la 272 (`proveedor_fe_pendiente_marca`), con su proveedor. */
export interface FilaMarca {
  supplier_id: string
  activo: boolean
  vigente: boolean
  desde: string | null
  proveedor: string
  cedula: string | null
}
export function parsearMarcas(d: unknown): FilaMarca[] {
  return arr(d).map(x => {
    const f = obj(x)
    const s = obj(f.suppliers)
    return {
      supplier_id: txt(f.supplier_id), activo: f.activo === true, vigente: f.vigente === true, desde: txtONull(f.desde),
      proveedor: txt(s.name) || 'Proveedor sin nombre', cedula: txtONull(s.cedula) && txt(s.cedula).trim() ? txt(s.cedula) : null,
    }
  }).filter(m => m.supplier_id)
}

/** Hallazgo 2: los servicios marcados (alguna vez con la marca activa) que NO tienen cuenta en `marcados`. Arranque = día
 *  CR de la primera marca activa (como la base: re-marcar no lo mueve). */
export function serviciosSinCuenta(marcados: ServicioFila[], marcas: FilaMarca[]): ServicioSinCuenta[] {
  const conCuenta = new Set(marcados.map(m => m.supplier_id))
  const por = new Map<string, ServicioSinCuenta>()
  for (const m of marcas) {
    if (!m.activo || conCuenta.has(m.supplier_id)) continue
    const dia = m.desde ? dateCR(m.desde) || null : null
    const ya = por.get(m.supplier_id)
    if (!ya) {
      por.set(m.supplier_id, { supplier_id: m.supplier_id, proveedor: m.proveedor, arranque: dia, marcado_hoy: m.vigente, sin_cedula: !m.cedula })
    } else {
      if (dia && (!ya.arranque || dia < ya.arranque)) ya.arranque = dia
      if (m.vigente) ya.marcado_hoy = true
    }
  }
  return [...por.values()].sort((a, b) => a.proveedor.localeCompare(b.proveedor, 'es'))
}

/** Los cuatro contadores de la sección (spec §4) y los que van «a revisar» o «confiable» (están también arriba). */
export function contadoresServicios(ms: ServicioFila[]) {
  const n = (e: EstadoServicio) => ms.filter(m => m.estado_servicio === e).length
  return { vencido: n('vencido'), factura_sin_pago: n('factura_sin_pago'), por_pagar: n('por_pagar'), al_dia: n('al_dia'),
           a_revisar: n('a_revisar'), confiable: n('confiable') }
}

/** Para abrir el estado de cuenta de un servicio con la misma vista de siempre. */
export function servicioComoCuenta(s: ServicioFila): CuentaFila {
  return {
    supplier_id: s.supplier_id, proveedor: s.proveedor, location_id: s.location_id, moneda: s.moneda, estado: s.estado,
    saldo: 0, debe: s.debe, pagado: s.pagado, exceso: s.exceso, nc_firme: 0, nc_duda: 0, neto: s.neto, firme: s.firme,
    n_nc_firme: 0, motivos: s.motivos, caja_anotado: null, es_servicio: true, estado_servicio: s.estado_servicio,
  }
}

// ── Par de Caja de cada factura (spec §2.5): columna «En Caja» del estado de cuenta ─────────────────────────────────
export interface ParCaja {
  estado: string
  vence: string | null
  dias_vencida: number | null
  pagado_en: string | null
  revisar: boolean
  aviso: string | null
}
/** El par de Caja de un movimiento (extra.par de la 276), o null si la factura no tiene (no es de un servicio). */
export function parDe(m: Pick<MovimientoCuenta, 'extra'>): ParCaja | null {
  const p = m.extra?.par
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null
  const o = p as Record<string, unknown>
  return {
    estado: txt(o.estado), vence: txtONull(o.vence), dias_vencida: o.dias_vencida == null ? null : num(o.dias_vencida),
    pagado_en: txtONull(o.pagado_en), revisar: o.revisar === true, aviso: txtONull(o.aviso),
  }
}
/** «2026-12-05» (o un instante) → «05-12». */
export function diaMes(d: string | null): string {
  const f = d ? (/^\d{4}-\d{2}-\d{2}$/.test(d) ? d : dateCR(d)) : ''
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(f)
  return m ? `${m[3]}-${m[2]}` : '—'
}
/** Textos de la columna «En Caja» (spec §2.5). `alerta` = se pinta en rojo. Nunca devuelve un código crudo. */
export function textosPar(p: ParCaja): { lineas: string[]; alerta: boolean } {
  const l: string[] = []
  let alerta = false
  switch (p.estado) {
    case 'por_pagar': l.push(p.vence ? `Por pagar · vence ${diaMes(p.vence)}` : 'Por pagar'); break
    case 'vencida': {
      const n = Math.max(0, Math.round(p.dias_vencida ?? 0))
      l.push(n > 0 ? `Vencida hace ${n} ${n === 1 ? 'día' : 'días'}` : 'Vencida'); alerta = true; break
    }
    case 'pagada': l.push(`Pagada el ${diaMes(p.pagado_en)}`); break
    case 'pagada_mano': l.push(`Pagada a mano el ${diaMes(p.pagado_en)}`); break
    case 'sin_pago': l.push('Sin pago en la app'); alerta = true; break
    default: l.push('Sin dato de Caja')
  }
  // (286) pagada con un pago a mano del mismo monto que no está unido a esta factura: se dice, sin alarma
  if (p.aviso === 'pago_sin_vinculo') l.push('Pago del mismo monto, sin unir a esta factura')
  if (p.aviso === 'pago_sin_proveedor') { l.push('El pago no tiene proveedor'); alerta = true }
  if (p.revisar) { l.push('⚠ REVISAR · Revisar antes de pagar: llegó una nota de crédito'); alerta = true }
  return { lineas: l, alerta }
}

// ── (276, fase 2 ronda 2) Textos de §3.1 y §3.2 de la spec ────────────────────────────────────────────────────────
/** Lo que dicen las filas de §3.1, sacado del estado de cuenta del servicio (el par de Caja de cada factura que cuenta). */
export interface ResumenServicio {
  porPagar: { monto: number; vence: string | null } | null
  vencida: { monto: number; dias: number } | null
  sinPago: { n: number; monto: number } | null
  ultimaPagada: string | null
}
export function resumenServicio(ec: { movimientos: Pick<MovimientoCuenta, 'dentro' | 'clase' | 'monto' | 'extra'>[] }): ResumenServicio {
  let pp = 0, ppVence: string | null = null, ve = 0, veDias = 0, sp = 0, spN = 0, ult: string | null = null
  let hayPp = false, hayVe = false
  for (const m of ec.movimientos) {
    if (!m.dentro || (m.clase !== 'FE' && m.clase !== 'ND')) continue
    const p = parDe(m)
    if (!p) continue
    const montoPar = num((m.extra?.par as Record<string, unknown> | undefined)?.monto) || m.monto
    if (p.estado === 'por_pagar') { hayPp = true; pp += montoPar; if (p.vence && (!ppVence || p.vence < ppVence)) ppVence = p.vence }
    else if (p.estado === 'vencida') { hayVe = true; ve += montoPar; veDias = Math.max(veDias, Math.round(p.dias_vencida ?? 0)) }
    else if (p.estado === 'sin_pago') { spN += 1; sp += m.monto }
    else if ((p.estado === 'pagada' || p.estado === 'pagada_mano') && p.pagado_en) {
      const d = dateCR(p.pagado_en)
      if (d && (!ult || d > ult)) ult = d
    }
  }
  return {
    porPagar: hayPp ? { monto: pp, vence: ppVence } : null,
    vencida: hayVe ? { monto: ve, dias: veDias } : null,
    sinPago: spN > 0 ? { n: spN, monto: sp } : null,
    ultimaPagada: ult,
  }
}

const plu = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`

/** Fila de la sección «Servicios» (spec §3.1). Sin el resumen (todavía cargando o sin datos) dice solo el estado. */
export function filaServicio(s: Pick<ServicioFila, 'proveedor' | 'moneda' | 'estado_servicio' | 'estado' | 'neto' | 'firme'>,
                             r: ResumenServicio | null): string {
  const p = s.proveedor
  switch (s.estado_servicio) {
    case 'al_dia':
      return r?.ultimaPagada ? `${p} · al día · última factura pagada el ${diaMes(r.ultimaPagada)}` : `${p} · al día`
    case 'por_pagar':
      return r?.porPagar
        ? `${p} · por pagar ${monto(r.porPagar.monto, s.moneda)}${r.porPagar.vence ? ` · vence el ${diaMes(r.porPagar.vence)}` : ''}`
        : `${p} · por pagar`
    case 'vencido':
      return r?.vencida
        ? `${p} · vencida hace ${plu(r.vencida.dias, 'día', 'días')} · ${monto(r.vencida.monto, s.moneda)}`
        : `${p} · vencida`
    case 'factura_sin_pago':
      return r?.sinPago
        ? `${p} · ${plu(r.sinPago.n, 'factura', 'facturas')} sin pago en la app (${monto(r.sinPago.monto, s.moneda)}). Si ya se pagó por banco, cargá el pago en Caja.`
        : `${p} · factura sin pago en la app. Si ya se pagó por banco, cargá el pago en Caja.`
    default:
      // con saldo a favor: la misma de la 235
      return titularCuenta({ estado: s.estado, proveedor: p, saldo: 0, firme: s.firme, neto: s.neto, moneda: s.moneda })
  }
}

/** Servicio por banco sin marca (spec §3.1). `corte` da el mes («desde noviembre»). */
export function filaPorBanco(b: PorBancoSinMarca, corte: string | null): string {
  const nombre = b.proveedor ?? b.emisor ?? 'Emisor sin nombre'
  const mes = corte && dateCR(corte) ? MESES[Number(dateCR(corte).slice(5, 7)) - 1] : null
  const facturas = `${plu(b.fe_desde_corte, 'factura', 'facturas')}${mes ? ` desde ${mes}` : ' desde el corte'}`
  return `${nombre} · se paga por banco, fuera de la app · ${facturas}. ` +
    (b.supplier_id ? 'Para controlarlo, marcá el proveedor.' : 'Primero hay que darlo de alta como proveedor.')
}

/** Línea de la ficha de /proveedores (spec §3.2), debajo de la marca. Con cuentas en dos monedas, cada línea dice cuál. */
export function lineaFichaServicio(s: Pick<ServicioFila, 'moneda' | 'estado_servicio'> | null, r: ResumenServicio | null,
                                   conMoneda = false): string {
  if (!s) return 'Cuenta del servicio: todavía sin facturas desde la marca'
  const t = `Cuenta del servicio${conMoneda ? (s.moneda === 'USD' ? ' en dólares' : s.moneda === 'CRC' ? ' en colones' : ` en ${s.moneda}`) : ''}:`
  switch (s.estado_servicio) {
    case 'al_dia': return `${t} al día`
    case 'por_pagar': return r?.porPagar ? `${t} por pagar ${monto(r.porPagar.monto, s.moneda)}` : `${t} por pagar`
    case 'vencido': return r?.vencida
      ? `${t} vencida hace ${plu(r.vencida.dias, 'día', 'días')} · ${monto(r.vencida.monto, s.moneda)}`
      : `${t} vencida`
    case 'factura_sin_pago': return r?.sinPago ? `${t} ${plu(r.sinPago.n, 'factura', 'facturas')} sin pago` : `${t} factura sin pago`
    case 'confiable': return `${t} nos debe (confiable)`
    default: return `${t} a revisar`
  }
}
