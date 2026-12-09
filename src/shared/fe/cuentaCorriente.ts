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
    cuenta: cu ? {
      supplier_id: txt(cu.supplier_id), location_id: txt(cu.location_id), moneda: txt(cu.moneda) || 'CRC', estado: estadoDe(cu.estado),
      debe: num(cu.debe), pagado: num(cu.pagado), exceso: num(cu.exceso), nc_firme: num(cu.nc_firme), nc_duda: num(cu.nc_duda),
      neto: num(cu.neto), firme: num(cu.firme), n_nc_firme: num(cu.n_nc_firme), motivos: textos(cu.motivos), dudas: textos(cu.dudas),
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
      fe_reclasificadas: num(av.fe_reclasificadas), pago_factura_anterior_corte: num(av.pago_factura_anterior_corte),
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
    queHacer: 'Abrí el comprobante en «Facturas electrónicas» y revisá si se leyó bien.',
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
}
export const textoFuera = (clave: string): string => MOTIVOS_FUERA[clave] ?? 'No cuenta en este saldo'

// ── Palabras: «sin cuenta» por motivo ────────────────────────────────────────────────────────────────────────────
export const MOTIVOS_SIN_CUENTA: Record<string, TextoMotivo> = {
  sin_cedula: {
    texto: 'Proveedores sin cédula',
    queHacer: 'Sin cédula no se pueden unir sus facturas con sus pagos. Se resuelve en «Emisores sin proveedor» (más arriba, la ve el dueño).',
  },
  proveedor_inactivo: { texto: 'Proveedores dados de baja', queHacer: 'Si siguen vendiendo, reactivalos en Caja → Proveedores.' },
  servicio_banco: { texto: 'Servicios que se pagan por banco', queHacer: 'Se pagan fuera de Caja: la cuenta nunca cerraría. No hace falta hacer nada.' },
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
export function avisosEstadoDeCuenta(a: AvisosCuenta, corte: string | null = null): { clave: keyof AvisosCuenta; texto: string }[] {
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
