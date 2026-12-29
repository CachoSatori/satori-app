/**
 * Compras F2 (mig 207) — lógica PURA del cruce factura electrónica ↔ Bandeja ↔ pago, del lado de la app.
 *
 * El cruce lo calcula la base (`fe_conciliacion`, SECURITY DEFINER, permisos por rol y local adentro). Acá solo:
 *  · `parsearConciliacion`: lee la respuesta sin inventar nada (lo que no viene, null; lo que no es número, null);
 *  · `ESTADOS`: texto y tono de cada estado (spec §5.2), para que todas las pantallas digan lo mismo;
 *  · `senalPendiente`: la señal que ve quien paga en cada pendiente de Caja → Pendientes (spec §9);
 *  · `sugerirPagoAgrupado`: «este pago cubre N facturas» (spec §5.3). Solo sugiere: confirma quien paga y la base
 *    vuelve a validar la suma (`fe_pago_grupo_confirmar`);
 *  · `fichasProveedor`: la ficha automática (spec §5.4) que el owner corrige;
 *  · `avisosCompras`: lo que va a «Avisos» (para revisar, falta FE vencida), filtrado por el interruptor del manager
 *    (§12.1: arranca apagado). Los estados de la 211 (servicio, FE histórica, anterior al corte) NO son aviso. Las
 *    facturas sin foto tampoco: van UNA vez, en «Sin foto ni pago» (`repartirSinFoto`).
 *  · `repartirSinFoto`: de las «FE sin recepción», cuáles hay que mirar y cuáles ya tienen su pago unido (27-dic).
 *  · Mig 211 (SPEC-servicios-clasificador-211 §5): `servicio_por_confirmar` / `servicio_sin_recepcion` (factura con todas
 *    sus líneas de servicio; se paga por banco, fuera de Caja) y, en las recepciones, `fe_historica` / `anterior_al_corte`.
 *  · Mig 212 (SPEC-212-nc-por-referencia §5): notas `nota_espera_factura` / `nota_sin_factura`; en la factura `nc_efecto`
 *    y `saldo_a_favor`; en cada nota su vínculo, efecto, origen y la factura que corrige (`factura_ref`).
 *  · Mig 216 (SPEC-bandeja-compras-ia §3.1–§3.3): `exacta_por_confirmar` (factura y recepción con la misma plata —₡1— y a
 *    3 días o menos, sin otra exacta de ningún lado: se confirma con un toque, «Es esta recepción»), método `exacta`, el
 *    interruptor `cruce_exacta_auto` (apagado: «un toque», D2) y, por recepción, `clave_ignorada` / `clave_parecida`.
 *  · Mig 226 (cola #39, D-G21-1): pares de gemelas (pedido fijo: mismo emisor, total y líneas a ≤ 7 días, cada una con su
 *    recepción exacta) que se cruzan de a pares («Cruzar las dos»), y la guarda de emisor y moneda al elegir una recepción
 *    a mano (I10: la base lo rechaza; la pantalla no ofrece lo que se va a rechazar).
 * Nada de esto mueve plata ni marca pagado. Spec: docs/inventario/SPEC-compras-stock-costos.md §5.
 */
import { fd, fi } from '../utils'
import type { EfectoNota, VinculoNota } from './notas'

export type EstadoCruce =
  | 'conciliada' | 'montos_distintos' | 'espera_recepcion' | 'fe_sin_recepcion' | 'para_revisar' | 'anulada_nc'
  | 'nota_credito' | 'nota_debito' | 'descartada' | 'rechazada_hacienda' | 'excluida'
  | 'servicio_por_confirmar' | 'servicio_sin_recepcion'
  | 'nota_espera_factura' | 'nota_sin_factura'
  | 'exacta_por_confirmar'
export type EstadoRecepcion = EstadoCruce | 'falta_fe' | 'falta_fe_vencida' | 'recibo_sin_fe' | 'fe_historica' | 'anterior_al_corte'
export type ClaseComprobante = 'normal' | 'otro_local' | 'otra_empresa' | 'personal'

export interface CandidatoCruce {
  document_id: string; indice: number; total: number | null; fecha: string | null; diferencia: number | null
  /** 216: misma plata (≤ ₡1) y a 3 días o menos · la foto trae una clave que difiere en ≤ 6 posiciones de esta factura */
  exacta: boolean; clave_parecida: boolean
  /** 273: la candidata calza por el monto del pago ligado a la foto (el total leído falta o no calza) */
  por_pago?: boolean
}
/** 273: de dónde sale el monto de la recepción: el total leído en la foto o el monto del pago ligado a la foto. */
export type MontoFuente = 'foto' | 'pago'
export type MetodoCruce = 'clave' | 'cedula_total_fecha' | 'manual' | 'exacta'
export interface NotaUnida {
  id: string; tipo: string; total: number | null
  /** 212: efecto que le dio la base y si lo decidió una persona; «Ya lo descontaron» (saldo a favor) */
  efecto: EfectoNota | null; origen: 'auto' | 'manual' | null; descontado: boolean; clave_fin: string | null
}
/** 212: la factura que corrige una nota. */
export interface FacturaRef { id: string; clave_fin: string | null; consecutivo: string | null; emisor_nombre: string | null }

export interface ComprobanteCruce {
  id: string
  clave_fin: string | null
  consecutivo: string | null
  tipo: string
  location_id: string | null
  location_original: string | null
  clase: ClaseComprobante
  emisor_cedula: string | null
  emisor_nombre: string | null
  supplier_id: string | null
  fecha_emision: string | null
  moneda: string
  total: number | null
  esperado: number | null
  margen: number | null
  estado: EstadoCruce
  motivo: string | null
  metodo: MetodoCruce | null
  document_id: string | null
  indice: number | null
  total_recepcion: number | null
  diferencia: number | null
  /** 273: 'pago' = cruzada por el monto del pago (la foto no trae total o lo leyó mal); null sin recepción */
  monto_fuente?: MontoFuente | null
  /** 273 ronda 2: conciliada por el monto del pago aunque la foto trae un total legible que no calza → «revisar foto» */
  revisar_foto?: boolean
  hacienda: string | null
  notas: NotaUnida[]
  factura_id: string | null
  vence: string | null
  candidatos: CandidatoCruce[]
  pago_movimiento: string | null
  pago_estado: string | null
  /** 'banco' (211): servicio sin recepción de un proveedor de servicios confirmado — se paga fuera de Caja */
  pago_via: 'recepcion' | 'grupo' | 'banco' | null
  pagada_con_nc_posterior: boolean
  /** 211: todas sus líneas son de servicio (o gasto) según el clasificador */
  servicio: boolean
  /** 212: efecto de sus notas (factura) o de la nota misma */
  nc_efecto: EfectoNota | null
  /** 212 (solo notas): a qué factura se unió y cómo */
  nc_vinculo: VinculoNota | null
  nc_origen: 'auto' | 'manual' | null
  factura_ref: FacturaRef | null
  /** 212 (§4.3): NC llegadas después de aprobar el pago, sin «Ya lo descontaron» */
  saldo_a_favor: number
}

/** 211: la FE histórica (anterior al corte) de una foto, si es una sola y esa FE tiene una sola foto. */
export interface FeHistorica { id: string; emisor_nombre: string | null; fecha: string | null; consecutivo: string | null; clave_fin: string | null; total: number | null; moneda: string }

export interface RecepcionCruce {
  document_id: string
  indice: number
  movimiento: string | null
  location_id: string | null
  supplier_id: string | null
  /** Nombre a mostrar. Con proveedor del pago, el de ese proveedor (`proveedorDelPagoManda`); si no, lo que leyó la IA. */
  proveedor: string | null
  /** Cédula para la pantalla. Con proveedor del pago que tiene cédula, la de ese proveedor; si no, la que mandó la base. */
  cedula: string | null
  /** Lo que mandó la base tal cual (texto y cédula leídos de la foto; la cédula, o la del emisor vinculado si la foto no
   *  traía; desde la 260, la del proveedor del pago). La base cruza con ESTA cédula: la guarda I10 de la pantalla (`recepcionCompatible`) la usa para no
   *  ofrecer lo que la base va a rechazar. */
  proveedor_leido: string | null
  cedula_base: string | null
  /** Mig 260 (#537): la cédula que leyó la IA, aparte (`recepciones[].cedula_foto`; desde la 260 `cedula` ya es la del
   *  proveedor del pago). `undefined` = base sin la 260 (la leída viene en `cedula`); `null` = la foto no traía cédula. */
  cedula_foto?: string | null
  /** La cédula leída en la foto no es la del proveedor del pago: se ignora en la pantalla y se marca para revisar. */
  cedula_leida_distinta: boolean
  numero: string | null
  clave_fin: string | null
  fecha: string | null
  total: number | null
  moneda: string
  pago_estado: string | null
  comprobante_id: string | null
  estado: EstadoRecepcion
  dias: number | null
  dias_limite: number | null
  /** 211: cuántas FE históricas calzan con la foto (0 = ninguna) y cuál, si es una sola */
  historicas_posibles: number
  historica: FeHistorica | null
  /** 216 (§3.3): la foto trae una clave que no es de ninguna FE: no cuenta para el cruce (queda guardada) */
  clave_ignorada: boolean
  /** 216 (§3.3): esa clave difiere en ≤ 6 posiciones de UNA factura abierta del mismo emisor */
  clave_parecida: { id: string; clave_fin: string | null } | null
  /** 216 ronda 2: la factura de la que esta foto es la «exacta por confirmar». Hasta el toque la foto muestra en Caja lo
   *  mismo que antes de la 216 (estado y comprobante_id sin cambios); esto solo lo dice */
  exacta_de: string | null
}

export interface Conciliacion {
  hoy: string | null
  rol: string | null
  /** Locales con avisos encendidos para este usuario; `['*']` = todos (owner y contador). */
  avisos_locales: string[]
  /** 216 (D2): true = la «exacta» se concilia sola; false (por defecto, o base sin la 216) = se confirma con un toque */
  cruce_exacta_auto: boolean
  comprobantes: ComprobanteCruce[]
  recepciones: RecepcionCruce[]
}

const ESTADOS_FE: readonly string[] = ['conciliada', 'montos_distintos', 'espera_recepcion', 'fe_sin_recepcion', 'para_revisar',
  'anulada_nc', 'nota_credito', 'nota_debito', 'descartada', 'rechazada_hacienda', 'excluida',
  'servicio_por_confirmar', 'servicio_sin_recepcion', 'nota_espera_factura', 'nota_sin_factura', 'exacta_por_confirmar']
const EFECTOS: readonly string[] = ['anula', 'devolucion', 'ajuste_precio', 'por_decidir', 'sustituye', 'sin_efecto', 'debito', 'excede']
const VINCULOS: readonly string[] = ['unida', 'espera_factura', 'sin_factura', 'historica', 'otro_emisor', 'otra_moneda', 'otro_local',
  'varias_facturas', 'sin_referencia', 'no_cuenta']
const ESTADOS_REC: readonly string[] = [...ESTADOS_FE, 'falta_fe', 'falta_fe_vencida', 'recibo_sin_fe', 'fe_historica', 'anterior_al_corte']

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : null
}
const txt = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const soloDigitos = (v: string | null) => (v ?? '').replace(/\D/g, '')
/** Dos cédulas conocidas (no vacías) que no son la misma en dígitos. */
const distintas = (a: string | null, b: string | null) => {
  const x = soloDigitos(a), y = soloDigitos(b)
  return x !== '' && y !== '' && x !== y
}
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const efecto = (v: unknown): EfectoNota | null => (typeof v === 'string' && EFECTOS.includes(v) ? v as EfectoNota : null)
const origen = (v: unknown): 'auto' | 'manual' | null => (v === 'auto' || v === 'manual' ? v : null)

/** Un estado que la app no conoce se muestra como «Para revisar» (nunca como conciliada). */
function estadoFe(v: unknown): EstadoCruce {
  return (typeof v === 'string' && ESTADOS_FE.includes(v) ? v : 'para_revisar') as EstadoCruce
}
function estadoRec(v: unknown): EstadoRecepcion {
  return (typeof v === 'string' && ESTADOS_REC.includes(v) ? v : 'para_revisar') as EstadoRecepcion
}

export function parsearConciliacion(raw: unknown): Conciliacion {
  const r = obj(raw)
  const comprobantes = arr(r.comprobantes).map((x): ComprobanteCruce | null => {
    const c = obj(x)
    const id = txt(c.id)
    if (!id) return null
    const clase = txt(c.clase)
    const metodo = txt(c.metodo)
    const via = txt(c.pago_via)
    const fuente = txt(c.monto_fuente)
    return {
      id, clave_fin: txt(c.clave_fin), consecutivo: txt(c.consecutivo), tipo: txt(c.tipo) ?? 'factura',
      location_id: txt(c.location_id), location_original: txt(c.location_original),
      clase: (clase === 'otro_local' || clase === 'otra_empresa' || clase === 'personal' ? clase : 'normal'),
      emisor_cedula: txt(c.emisor_cedula), emisor_nombre: txt(c.emisor_nombre), supplier_id: txt(c.supplier_id),
      fecha_emision: txt(c.fecha_emision), moneda: txt(c.moneda) ?? 'CRC', total: num(c.total), esperado: num(c.esperado),
      margen: num(c.margen), estado: estadoFe(c.estado), motivo: txt(c.motivo),
      metodo: metodo === 'clave' || metodo === 'cedula_total_fecha' || metodo === 'manual' || metodo === 'exacta' ? metodo : null,
      document_id: txt(c.document_id), indice: num(c.indice), total_recepcion: num(c.total_recepcion), diferencia: num(c.diferencia),
      monto_fuente: fuente === 'foto' || fuente === 'pago' ? fuente : null,
      revisar_foto: c.revisar_foto === true,
      hacienda: txt(c.hacienda),
      notas: arr(c.notas).map(n => {
        const o = obj(n)
        return { id: txt(o.id) ?? '', tipo: txt(o.tipo) ?? '', total: num(o.total), efecto: efecto(o.efecto), origen: origen(o.origen),
                 descontado: o.descontado === true, clave_fin: txt(o.clave_fin) }
      }),
      factura_id: txt(c.factura_id), vence: txt(c.vence),
      candidatos: arr(c.candidatos).map(k => {
        const o = obj(k)
        return { document_id: txt(o.document_id) ?? '', indice: num(o.indice) ?? 0, total: num(o.total), fecha: txt(o.fecha), diferencia: num(o.diferencia),
                 exacta: o.exacta === true, clave_parecida: o.clave_parecida === true, por_pago: o.por_pago === true }
      }).filter(k => k.document_id !== ''),
      pago_movimiento: txt(c.pago_movimiento), pago_estado: txt(c.pago_estado),
      pago_via: via === 'recepcion' || via === 'grupo' || via === 'banco' ? via : null,
      pagada_con_nc_posterior: c.pagada_con_nc_posterior === true,
      servicio: c.servicio === true,
      nc_efecto: efecto(c.nc_efecto),
      nc_vinculo: typeof c.nc_vinculo === 'string' && VINCULOS.includes(c.nc_vinculo) ? c.nc_vinculo as VinculoNota : null,
      nc_origen: origen(c.nc_origen),
      factura_ref: (() => {
        const f = obj(c.factura_ref)
        const fid = txt(f.id)
        return fid ? { id: fid, clave_fin: txt(f.clave_fin), consecutivo: txt(f.consecutivo), emisor_nombre: txt(f.emisor_nombre) } : null
      })(),
      saldo_a_favor: num(c.saldo_a_favor) ?? 0,
    }
  }).filter((c): c is ComprobanteCruce => c !== null)
  const recepciones = arr(r.recepciones).map((x): RecepcionCruce | null => {
    const d = obj(x)
    const id = txt(d.document_id)
    if (!id) return null
    return {
      document_id: id, indice: num(d.indice) ?? 0, movimiento: txt(d.movimiento), location_id: txt(d.location_id),
      supplier_id: txt(d.supplier_id), proveedor: txt(d.proveedor), cedula: txt(d.cedula),
      proveedor_leido: txt(d.proveedor), cedula_base: txt(d.cedula), numero: txt(d.numero),
      // 260: con `cedula_foto` la base ya trae la del proveedor en `cedula`: la marca sale de comparar las dos
      ...('cedula_foto' in d
        ? { cedula_foto: txt(d.cedula_foto), cedula_leida_distinta: !!txt(d.supplier_id) && distintas(txt(d.cedula_foto), txt(d.cedula)) }
        : { cedula_leida_distinta: false }),
      clave_fin: txt(d.clave_fin), fecha: txt(d.fecha), total: num(d.total), moneda: txt(d.moneda) ?? 'CRC',
      pago_estado: txt(d.pago_estado), comprobante_id: txt(d.comprobante_id), estado: estadoRec(d.estado),
      dias: num(d.dias), dias_limite: num(d.dias_limite),
      historicas_posibles: num(d.historicas_posibles) ?? 0,
      historica: (() => {
        const h = obj(d.historica)
        const hid = txt(h.id)
        return hid ? { id: hid, emisor_nombre: txt(h.emisor_nombre), fecha: txt(h.fecha), consecutivo: txt(h.consecutivo),
                       clave_fin: txt(h.clave_fin), total: num(h.total), moneda: txt(h.moneda) ?? 'CRC' } : null
      })(),
      clave_ignorada: d.clave_ignorada === true,
      exacta_de: txt(d.exacta_de),
      clave_parecida: (() => {
        const p = obj(d.clave_parecida)
        const pid = txt(p.id)
        return pid ? { id: pid, clave_fin: txt(p.clave_fin) } : null
      })(),
    }
  }).filter((d): d is RecepcionCruce => d !== null)
  return {
    hoy: txt(r.hoy), rol: txt(r.rol), cruce_exacta_auto: r.cruce_exacta_auto === true,
    avisos_locales: arr(r.avisos_locales).filter((x): x is string => typeof x === 'string'),
    comprobantes, recepciones,
  }
}

/** Lo mínimo del proveedor del pago (`suppliers`) que hace falta para corregir la recepción. */
export interface ProveedorDelPago { id: string; name: string; cedula?: string | null }

/**
 * El proveedor del pago manda sobre lo que leyó la IA en la foto (dueño, 12-dic). Regla vigente: la cédula de la factura
 * electrónica manda sobre la de la foto; y además, si la recepción tiene proveedor vinculado (el del pago,
 * `cash_movements.supplier_id`), se muestra SU nombre y SU cédula: el texto y la cédula leídos por la IA quedan solo para
 * las fotos sin proveedor. Si la cédula leída difiere de la del proveedor, se ignora y se marca (`cedula_leida_distinta`).
 * Un proveedor que no viene en la lista (inactivo, fusionado o sin permiso de lectura) deja la recepción como vino.
 * No toca estados, montos ni vínculos: el cruce lo sigue calculando la base.
 */
export function proveedorDelPagoManda(c: Conciliacion, proveedores: readonly ProveedorDelPago[]): Conciliacion {
  if (!proveedores.length) return c
  const porId = new Map(proveedores.map(p => [p.id, p]))
  const recepciones = c.recepciones.map(r => {
    const p = r.supplier_id ? porId.get(r.supplier_id) : undefined
    if (!p) return r
    const nombre = p.name.trim() || r.proveedor
    const cedProv = soloDigitos(p.cedula ?? null)
    if (!cedProv) return { ...r, proveedor: nombre }
    // sin la 260 la leída viene en `cedula` (cedula_base); con la 260, aparte en `cedula_foto`
    const leida = r.cedula_foto !== undefined ? r.cedula_foto : r.cedula_base
    return { ...r, proveedor: nombre, cedula: cedProv, cedula_leida_distinta: distintas(leida, cedProv) }
  })
  return { ...c, recepciones }
}

export type Tono = 'ok' | 'alerta' | 'info' | 'neutro'
export const ESTADOS: Record<EstadoRecepcion, { texto: string; tono: Tono }> = {
  conciliada:         { texto: '✓ Conciliada', tono: 'ok' },
  montos_distintos:   { texto: '⚠ Montos distintos', tono: 'alerta' },
  espera_recepcion:   { texto: '… En espera de recepción', tono: 'info' },
  fe_sin_recepcion:   { texto: '⚠ FE sin recepción', tono: 'alerta' },
  para_revisar:       { texto: '? Para revisar', tono: 'alerta' },
  anulada_nc:         { texto: 'Anulada por NC', tono: 'neutro' },
  nota_credito:       { texto: 'Nota de crédito', tono: 'neutro' },
  nota_debito:        { texto: 'Nota de débito', tono: 'neutro' },
  descartada:         { texto: 'Descartada (sin recepción)', tono: 'neutro' },
  rechazada_hacienda: { texto: '⚠ Rechazada por Hacienda', tono: 'alerta' },
  excluida:           { texto: 'Fuera del P&L', tono: 'neutro' },
  falta_fe:           { texto: '… Recibida, falta FE', tono: 'info' },
  falta_fe_vencida:   { texto: '⚠ Recibida, falta FE (vencida)', tono: 'alerta' },
  recibo_sin_fe:      { texto: '· Recibo sin FE (no emite)', tono: 'neutro' },
  servicio_por_confirmar: { texto: 'Servicio · por confirmar', tono: 'info' },
  servicio_sin_recepcion: { texto: 'Servicio · sin recepción', tono: 'ok' },
  fe_historica:       { texto: 'Con FE histórica', tono: 'neutro' },
  anterior_al_corte:  { texto: 'Anterior al corte', tono: 'neutro' },
  nota_espera_factura: { texto: 'Nota: esperando su factura', tono: 'neutro' },
  nota_sin_factura:   { texto: '⚠ Nota sin su factura', tono: 'alerta' },
  exacta_por_confirmar: { texto: '≈ Calza exacta · falta confirmar', tono: 'info' },
}
/** 211: lo que se explica al abrir uno de los estados nuevos (spec §5). */
export const DETALLE_ESTADO: Partial<Record<EstadoRecepcion, string>> = {
  servicio_por_confirmar: 'Todas sus líneas son de servicio. Falta confirmar al proveedor.',
  servicio_sin_recepcion: 'No lleva foto ni recepción. Se paga por banco, fuera de Caja.',
  fe_historica: 'Su factura electrónica es anterior al corte: el costo sale de esa factura, no de la foto.',
  anterior_al_corte: 'Foto anterior al corte de facturas históricas. No se le busca factura ni entra al costo.',
  nota_espera_factura: 'La factura que corrige todavía no llegó. Se une sola cuando llegue (espera hasta 15 días).',
  nota_sin_factura: 'Pasaron 15 días y no llegó su factura (o el número no sirve). La une a mano el dueño o el contador.',
  exacta_por_confirmar: 'La factura y la recepción tienen la misma plata y están a 3 días o menos, y ninguna otra calza así. Falta confirmarla con un toque («Es esta recepción»).',
}
export const CLASES: Record<ClaseComprobante, string> = {
  normal: 'De este local', otro_local: 'Otro local', otra_empresa: 'Otra empresa', personal: 'Personal',
}

/** Monto para mostrar, con el estándar de la app: «₡10.000» (fi) o «$ 12,50» (fd). null → «—». */
export function monto(v: number | null, moneda = 'CRC'): string {
  if (v === null || !Number.isFinite(v)) return '—'
  return moneda === 'USD' ? fd(v) : moneda === 'CRC' ? fi(v) : `${moneda} ${v.toFixed(2).replace('.', ',')}`
}

// Qué estado manda cuando un pago tiene varias fotos: el que más pide atención.
const GRAVEDAD: EstadoRecepcion[] = ['montos_distintos', 'rechazada_hacienda', 'para_revisar', 'falta_fe_vencida', 'fe_sin_recepcion',
  'falta_fe', 'exacta_por_confirmar', 'espera_recepcion', 'servicio_por_confirmar', 'anulada_nc', 'descartada', 'excluida', 'recibo_sin_fe', 'anterior_al_corte',
  'fe_historica', 'servicio_sin_recepcion', 'conciliada', 'nota_sin_factura', 'nota_espera_factura', 'nota_credito', 'nota_debito']

export interface SenalPendiente {
  estado: EstadoRecepcion
  tono: Tono
  texto: string
  /** true = «revisar antes de pagar» (montos distintos, para revisar, rechazada). */
  revisarAntes: boolean
  comprobanteId: string | null
}

/**
 * La señal de UN pendiente de Caja (por id del movimiento): el estado de su(s) foto(s) en la Bandeja o del grupo de
 * facturas confirmado. Sin foto ni grupo → null (no se dibuja nada: hoy tampoco hay nada).
 */
export function senalPendiente(movimientoId: string, c: Conciliacion | null): SenalPendiente | null {
  if (!c) return null
  const grupo = c.comprobantes.filter(x => x.pago_via === 'grupo' && x.pago_movimiento === movimientoId)
  if (grupo.length > 0) {
    const suma = grupo.reduce((s, x) => s + (x.esperado ?? 0), 0)
    return { estado: 'conciliada', tono: 'ok', revisarAntes: false, comprobanteId: null,
             texto: `✓ Cubre ${grupo.length} ${grupo.length === 1 ? 'factura electrónica' : 'facturas electrónicas'} (${monto(suma, grupo[0].moneda)})` }
  }
  const recs = c.recepciones.filter(r => r.movimiento === movimientoId)
  if (!recs.length) return null
  const r = [...recs].sort((a, b) => GRAVEDAD.indexOf(a.estado) - GRAVEDAD.indexOf(b.estado)
    || (a.document_id < b.document_id ? -1 : a.document_id > b.document_id ? 1 : a.indice - b.indice))[0]
  const fe = r.comprobante_id ? c.comprobantes.find(x => x.id === r.comprobante_id) ?? null : null
  const base = ESTADOS[r.estado]
  let texto = base.texto
  if (r.estado === 'montos_distintos' && fe) {
    texto = `⚠ Montos distintos: FE ${monto(fe.esperado, fe.moneda)} · foto ${monto(fe.total_recepcion ?? r.total, fe.moneda)} — revisar antes de pagar`
  } else if (r.estado === 'para_revisar' || r.estado === 'rechazada_hacienda') {
    texto = `${base.texto} — revisar antes de pagar`
  } else if ((r.estado === 'falta_fe' || r.estado === 'falta_fe_vencida') && r.dias !== null && r.dias_limite !== null) {
    texto = `${base.texto} (día ${r.dias} de ${r.dias_limite})`
  }
  // 212 (D10): la factura tiene notas → el total a pagar. Solo se dice: no cambia el monto ni frena el pago
  if (fe && fe.notas.some(n => n.tipo === 'nota_credito')) texto = `${texto} · tiene nota de crédito: total a pagar ${monto(fe.esperado, fe.moneda)}`
  return { estado: r.estado, tono: base.tono, texto, comprobanteId: r.comprobante_id,
           revisarAntes: r.estado === 'montos_distintos' || r.estado === 'para_revisar' || r.estado === 'rechazada_hacienda' }
}

export interface PagoParaAgrupar {
  id: string
  supplier_id: string | null
  location_id?: string | null
  amount_crc?: number | string | null
  amount_usd?: number | string | null
}
export type SugerenciaGrupo =
  | { tipo: 'ninguna' }
  | { tipo: 'exacta'; id: string; esperado: number; moneda: string; fecha_fe: string | null; diferencia: number }
  | { tipo: 'empate'; id: string; n: number }
  | { tipo: 'ya_unida'; id: string; n: number; otro: OtroPago }
  | { tipo: 'unida_con_otro'; id: string; n: number; otro: OtroPago }
  | { tipo: 'una'; ids: string[]; suma: number; moneda: string; diferencia: number }
  | { tipo: 'varias'; combinaciones: number }

/** Mig 300: el otro pago por lo mismo (el ya unido a la factura, o el que quedó sin factura). */
export interface OtroPago { fecha: string | null; monto: number | null; moneda: string; pagado: boolean }

/** Mig 264: la pareja exacta 1 a 1 de un pago (fe_pago_exactas: mismo proveedor, local y moneda, total ±₡1, ≤ 7 días;
 *  asignada en la base sin reutilizar pago ni FE). «empate»: la FE tiene `n_pagos` pagos iguales a la misma distancia en
 *  días; no se ofrece pareja (revisar si uno está repetido).
 *  Mig 300: «ya_unida» = este pago calza con una factura que YA tiene otro pago unido; «unida_con_otro» = este es el unido y
 *  hay otro igual sin factura. Las dos traen `otro`: el aviso de pago repetido no se pierde porque el primero se una solo. */
export interface ParExacto {
  movimiento: string; comprobante: string; moneda: string; monto: number; esperado: number; dias: number
  fecha_pago: string | null; fecha_fe: string | null; tipo: 'exacta' | 'empate' | 'ya_unida' | 'unida_con_otro'; n_pagos: number
  otro?: OtroPago
}
/** { pares: [...] } de fe_pago_exactas → por id del pago. Fila sin pago, FE o montos: se descarta (nunca se inventa). */
export function parsearPagoExactas(raw: unknown): Map<string, ParExacto> {
  const m = new Map<string, ParExacto>()
  for (const x of arr(obj(raw).pares)) {
    const o = obj(x)
    const movimiento = txt(o.movimiento), comprobante = txt(o.comprobante), monto = num(o.monto), esperado = num(o.esperado)
    if (!movimiento || !comprobante || monto === null || esperado === null || m.has(movimiento)) continue
    // tipo desconocido o ausente: se trata como empate (no se ofrece pareja: nunca se inventa una «exacta»)
    const tipo = o.tipo === 'exacta' || o.tipo === 'ya_unida' || o.tipo === 'unida_con_otro' ? o.tipo : 'empate'
    const moneda = txt(o.moneda) ?? 'CRC'
    m.set(movimiento, { movimiento, comprobante, moneda, monto, esperado, dias: num(o.dias) ?? 0,
                        fecha_pago: txt(o.fecha_pago), fecha_fe: txt(o.fecha_fe), tipo, n_pagos: num(o.n_pagos) ?? 1,
                        ...(tipo === 'ya_unida' || tipo === 'unida_con_otro'
                          ? { otro: { fecha: txt(o.otro_fecha), monto: num(o.otro_monto), moneda, pagado: o.otro_estado === 'aprobado' } } : {}) })
  }
  return m
}

/** Mig 300: una unión que había hecho la app y la app soltó porque dejó de ser cierta. */
export type MotivoSuelta = 'monto_distinto' | 'pago_cambio' | 'factura_no_cuenta' | 'factura_con_foto'
export interface PagoSuelto { movimiento: string; comprobante: string; motivo: MotivoSuelta; moneda: string; monto: number | null; esperado: number | null; pagado: boolean }
/** El cruce con todo lo de los pagos exactos: `app` = pagos cuya factura unió la app (sin una persona). */
export interface CruceAlDia { conc: Conciliacion; exactas: Map<string, ParExacto> | null; app: Set<string>; soltadas: Map<string, PagoSuelto>
  /** Por qué la app no pudo unir esta vez (código de la base, o «sin respuesta»); null = todo bien. */
  errorUnir: string | null }

export function parsearUnionesApp(raw: unknown): Pick<CruceAlDia, 'app' | 'soltadas'> {
  const r = obj(raw)
  const app = new Set(arr(r.grupos_app).map(x => txt(obj(x).movimiento)).filter((x): x is string => x !== null))
  const soltadas = new Map<string, PagoSuelto>()
  for (const x of arr(r.soltadas)) {
    const o = obj(x)
    const movimiento = txt(o.movimiento), comprobante = txt(o.comprobante)
    if (!movimiento || !comprobante) continue
    const motivo = o.motivo === 'pago_cambio' || o.motivo === 'factura_no_cuenta' || o.motivo === 'factura_con_foto' ? o.motivo : 'monto_distinto'
    soltadas.set(movimiento, { movimiento, comprobante, motivo, moneda: txt(o.moneda) ?? 'CRC', monto: num(o.monto), esperado: num(o.esperado),
                               pagado: o.pago_estado === 'aprobado' })
  }
  return { app, soltadas }
}

/** «2026-12-08» → «8/12». */
export const diaMes = (f: string | null): string | null => {
  const m = f ? /^\d{4}-(\d{2})-(\d{2})/.exec(f) : null
  return m ? `${Number(m[2])}/${Number(m[1])}` : null
}
/** Mig 300: el aviso de posible pago repetido, para Caja → Pendientes y para el Cruce. */
export function textoOtroPago(tipo: 'ya_unida' | 'unida_con_otro', n: number, otro: OtroPago): string {
  const dia = diaMes(otro.fecha)
  const cual = `(${monto(otro.monto, otro.moneda)}${dia ? `, del ${dia}` : ''}${otro.pagado ? ', ya pagado' : ''})`
  return tipo === 'ya_unida'
    ? `Ya hay otro pago ${cual} unido a la factura electrónica que calza con este: revisá si está repetido.`
    : `Hay ${n > 2 ? `${n - 1} pagos más` : 'otro pago'} por lo mismo, sin factura ${cual}: revisá si está repetido.`
}
export const textoErrorUnir = (codigo: string) =>
  `La app no pudo unir sola los pagos con su factura (${codigo}). Lo intenta de nuevo al abrir; mientras tanto se confirman a mano. Si sigue mañana, avisá al dueño.`
export function textoPagoSuelto(s: PagoSuelto): string {
  const por = s.motivo === 'pago_cambio' ? 'le cambiaron el proveedor o el local'
    : s.motivo === 'factura_no_cuenta' ? 'esa factura ya no cuenta (se descartó, se pasó a otro lado o Hacienda la rechazó)'
    : s.motivo === 'factura_con_foto' ? 'hay una foto de esa factura en la Bandeja que no es de este pago'
    : s.esperado === null || s.monto === null ? 'los montos ya no son iguales'
    : `el pago es de ${monto(s.monto, s.moneda)} y la factura ahora es de ${monto(s.esperado, s.moneda)}`
  return `⚠ La app soltó este pago de su factura electrónica: ${por}. ${s.pagado ? 'Ya está pagado: revisalo.' : 'Revisalo antes de pagar.'}`
}

/** Tope de facturas candidatas que se prueban (2^14 combinaciones): más que eso, se pide revisión a mano. */
export const MAX_CANDIDATAS_GRUPO = 14

/**
 * Mig 264: si el pago tiene su pareja EXACTA 1 a 1 (`exactas`, de fe_pago_exactas), esa gana: «Calza con su factura
 * electrónica · Confirmar», sin probar combinaciones. Si la base marcó «empate» (dos o más pagos iguales para esa FE a la
 * misma distancia), no se ofrece nada: «Hay N pagos iguales para esta factura». Las FE que son pareja (o empate) de OTRO
 * pago no entran a las combinaciones de este.
 * «Este pago cubre N facturas» (spec §5.3): si el pago no tiene una foto cruzada con una FE, busca las FE del mismo
 * proveedor y local, sin pago, cuya SUMA (factura − NC + ND) da el monto dentro del margen (el mayor entre 1 % y ₡100,
 * o US$1). Una sola combinación → se sugiere; varias → revisión; ninguna → nada. Orden fijo (R06): por fecha y id.
 */
export function sugerirPagoAgrupado(p: PagoParaAgrupar, c: Conciliacion | null,
                                    exactas: Map<string, ParExacto> | null = null): SugerenciaGrupo {
  if (!c || !p.supplier_id) return { tipo: 'ninguna' }
  const ex = exactas?.get(p.id)
  // 300: va antes que todo: vale también para un pago ya unido o con su foto cruzada
  if (ex?.otro && (ex.tipo === 'ya_unida' || ex.tipo === 'unida_con_otro')) return { tipo: ex.tipo, id: ex.comprobante, n: Math.max(2, ex.n_pagos), otro: ex.otro }
  if (c.recepciones.some(r => r.movimiento === p.id && r.comprobante_id)) return { tipo: 'ninguna' }
  if (c.comprobantes.some(x => x.pago_via === 'grupo' && x.pago_movimiento === p.id)) return { tipo: 'ninguna' }
  // la FE tiene que seguir libre en el cruce que se ve (si otro la tomó entre las dos lecturas, no se ofrece)
  if (ex && ex.tipo === 'empate') return { tipo: 'empate', id: ex.comprobante, n: Math.max(2, ex.n_pagos) }
  if (ex && c.comprobantes.some(x => x.id === ex.comprobante && x.pago_via === null)) {
    return { tipo: 'exacta', id: ex.comprobante, esperado: ex.esperado, moneda: ex.moneda, fecha_fe: ex.fecha_fe,
             diferencia: ex.monto - ex.esperado }
  }
  const deOtros = new Set([...(exactas?.values() ?? [])].filter(e => e.movimiento !== p.id).map(e => e.comprobante))
  const crc = num(p.amount_crc), usd = num(p.amount_usd)
  const moneda = usd && usd > 0 && !(crc && crc > 0) ? 'USD' : 'CRC'
  const objetivo = Math.abs((moneda === 'USD' ? usd : crc) ?? 0)
  if (!objetivo) return { tipo: 'ninguna' }
  const libres = c.comprobantes
    .filter(x => ['factura', 'tiquete', 'factura_compra'].includes(x.tipo) && x.supplier_id === p.supplier_id
      && (p.location_id == null || x.location_id === p.location_id) && x.moneda === moneda && x.pago_via === null
      && ['conciliada', 'espera_recepcion', 'fe_sin_recepcion', 'montos_distintos'].includes(x.estado)
      && x.esperado !== null && x.esperado > 0 && !deOtros.has(x.id))
    .sort((a, b) => (a.fecha_emision ?? '').localeCompare(b.fecha_emision ?? '') || a.id.localeCompare(b.id))
  if (libres.length < 2) return { tipo: 'ninguna' }
  if (libres.length > MAX_CANDIDATAS_GRUPO) return { tipo: 'varias', combinaciones: Infinity }
  const minimo = moneda === 'CRC' ? 100 : 1
  const encontradas: number[] = []
  for (let mask = 1; mask < (1 << libres.length); mask++) {
    let n = 0, suma = 0
    for (let i = 0; i < libres.length; i++) if (mask & (1 << i)) { n++; suma += libres[i].esperado as number }
    if (n < 2) continue
    if (Math.abs(objetivo - suma) <= Math.max(suma * 0.01, minimo)) {
      encontradas.push(mask)
      if (encontradas.length > 1) return { tipo: 'varias', combinaciones: encontradas.length }
    }
  }
  if (!encontradas.length) return { tipo: 'ninguna' }
  const elegidas = libres.filter((_, i) => encontradas[0] & (1 << i))
  const suma = elegidas.reduce((s, x) => s + (x.esperado as number), 0)
  return { tipo: 'una', ids: elegidas.map(x => x.id), suma, moneda, diferencia: objetivo - suma }
}

export interface FichaProveedor {
  /** Cédula del emisor (null = proveedor de la Bandeja del que nunca llegó una FE). */
  cedula: string | null
  nombre: string | null
  supplier_id: string | null
  /** Proveedor que sale de los cruces por clave (la foto de esa FE estaba en un pago de ese proveedor). */
  sugerido_supplier_id: string | null
  n_fe: number
  fe_por_mes: number
  n_cruzadas: number
  pct_montos_distintos: number | null
  /** Cuándo factura respecto de la entrega (mediana de recepción − emisión). */
  cuando: 'antes' | 'despues' | 'mismo_dia' | null
  dias_mediana: number | null
  /** Calculado: false = hay recepciones y nunca una FE (con 3 o más fotos); null = no se sabe. */
  emite_fe_calc: boolean | null
  n_recepciones: number
}

const diasEntre = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86_400_000)
function mediana(xs: number[]): number | null {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** Ficha automática por emisor (y por proveedor de la Bandeja sin FE). Orden fijo: nombre, cédula. */
export function fichasProveedor(c: Conciliacion | null): FichaProveedor[] {
  if (!c) return []
  const facturas = c.comprobantes.filter(x => ['factura', 'tiquete', 'factura_compra'].includes(x.tipo) && x.clase !== 'otra_empresa' && x.clase !== 'personal')
  const recDe = new Map<string, RecepcionCruce>()
  for (const r of c.recepciones) recDe.set(`${r.document_id}|${r.indice}`, r)
  const grupos = new Map<string, ComprobanteCruce[]>()
  for (const f of facturas) {
    if (!f.emisor_cedula) continue
    grupos.set(f.emisor_cedula, [...(grupos.get(f.emisor_cedula) ?? []), f])
  }
  const fichas: FichaProveedor[] = []
  const conFe = new Set<string>()
  for (const [cedula, fs] of grupos) {
    const cruzadas = fs.filter(f => f.document_id && (f.estado === 'conciliada' || f.estado === 'montos_distintos'))
    const difs: number[] = []
    const votos = new Map<string, number>()
    for (const f of cruzadas) {
      const r = recDe.get(`${f.document_id}|${f.indice ?? 0}`)
      if (r?.fecha && f.fecha_emision) difs.push(diasEntre(f.fecha_emision, r.fecha))
      if (f.metodo === 'clave' && r?.supplier_id) votos.set(r.supplier_id, (votos.get(r.supplier_id) ?? 0) + 1)
    }
    const sugerido = [...votos.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null
    const fechas = fs.map(f => f.fecha_emision).filter((x): x is string => !!x).sort()
    const span = fechas.length ? diasEntre(fechas[0], fechas[fechas.length - 1]) + 1 : 0
    const med = mediana(difs)
    const sup = fs.find(f => f.supplier_id)?.supplier_id ?? null
    if (sup) conFe.add(sup)
    if (sugerido) conFe.add(sugerido)
    fichas.push({
      cedula, nombre: fs.find(f => f.emisor_nombre)?.emisor_nombre ?? null, supplier_id: sup, sugerido_supplier_id: sup ? null : sugerido,
      n_fe: fs.length, fe_por_mes: Math.round((fs.length / Math.max(1, span / 30)) * 10) / 10,
      n_cruzadas: cruzadas.length,
      pct_montos_distintos: cruzadas.length ? Math.round(100 * cruzadas.filter(f => f.estado === 'montos_distintos').length / cruzadas.length) : null,
      cuando: med === null ? null : med > 0 ? 'antes' : med < 0 ? 'despues' : 'mismo_dia',
      dias_mediana: med === null ? null : Math.abs(med),
      emite_fe_calc: true, n_recepciones: cruzadas.length,
    })
  }
  // proveedores de la Bandeja con fotos y sin ninguna FE (cruzada ni vinculada)
  const sinFe = new Map<string, RecepcionCruce[]>()
  for (const r of c.recepciones) {
    if (!r.supplier_id || conFe.has(r.supplier_id) || r.comprobante_id) continue
    sinFe.set(r.supplier_id, [...(sinFe.get(r.supplier_id) ?? []), r])
  }
  for (const [sup, rs] of sinFe) {
    fichas.push({
      cedula: null, nombre: rs.find(r => r.proveedor)?.proveedor ?? null, supplier_id: sup, sugerido_supplier_id: null,
      n_fe: 0, fe_por_mes: 0, n_cruzadas: 0, pct_montos_distintos: null, cuando: null, dias_mediana: null,
      emite_fe_calc: rs.length >= 3 ? false : null, n_recepciones: rs.length,
    })
  }
  return fichas.sort((a, b) => (a.nombre ?? '').localeCompare(b.nombre ?? '') || (a.cedula ?? '').localeCompare(b.cedula ?? '')
    || (a.supplier_id ?? '').localeCompare(b.supplier_id ?? ''))
}

export interface AvisosCompras {
  /** false = el manager tiene los avisos apagados en todos sus locales (lo enciende el owner). */
  activos: boolean
  paraRevisar: ComprobanteCruce[]
  faltaFeVencida: RecepcionCruce[]
  // «Pagada con NC posterior» se retiró (hallazgo 372, dueño 6-dic): `pagada_con_nc_posterior` de la 216 cuenta mal
  // (approved_at nulo → -infinity). Se lee para el contrato, pero no va a «Avisos» hasta la cuenta corriente.
}

/** Lo que va a «Avisos», solo de los locales con avisos encendidos para este usuario (owner y contador: todos). */
export function avisosCompras(c: Conciliacion | null): AvisosCompras {
  const vacio: AvisosCompras = { activos: false, paraRevisar: [], faltaFeVencida: [] }
  if (!c) return vacio
  const todos = c.avisos_locales.includes('*')
  const ve = (loc: string | null) => todos || (loc !== null && c.avisos_locales.includes(loc))
  if (!todos && c.avisos_locales.length === 0) return vacio
  return {
    activos: true,
    paraRevisar: c.comprobantes.filter(x => x.estado === 'para_revisar' && ve(x.location_id)),
    faltaFeVencida: c.recepciones.filter(r => r.estado === 'falta_fe_vencida' && ve(r.location_id)),
  }
}

// ── 27-dic: facturas sin foto, ¿ya tienen su pago? ────────────────────────────────────────────────────────────────
/** Un pago de Caja unido a la factura (por la app o por una persona) que sigue en pie. La base solo manda los vínculos
 *  vigentes, pero no mira si el pago quedó rechazado: un pago rechazado, o con un estado que no conocemos, NO cuenta. */
export function tienePagoUnido(c: Pick<ComprobanteCruce, 'pago_via' | 'pago_movimiento' | 'pago_estado'>): boolean {
  return c.pago_via === 'grupo' && c.pago_movimiento !== null && (c.pago_estado === 'aprobado' || c.pago_estado === 'pendiente')
}

/** Los comprobantes que son una compra (no notas ni recibos): los que cuentan el Cruce, «Pendientes» y el Inicio. */
export const FACTURAS = ['factura', 'tiquete', 'factura_compra']
export const esFacturaDeCompra = (tipo: string): boolean => FACTURAS.includes(tipo)

export interface SinFoto { faltan: ComprobanteCruce[]; conPago: ComprobanteCruce[]; enEspera: ComprobanteCruce[] }
/** Facturas sin foto: `faltan` (sin foto NI pago y con el plazo vencido: `fe_sin_recepcion`, 30 días o el de la ficha del
 *  proveedor), `conPago` (vencidas pero con su pago unido: quedan para consultar) y `enEspera` (sin foto ni pago, todavía
 *  dentro del plazo: no son una alarma, pero se cuentan y se pueden ver; la más vieja primero). La base no le busca foto a
 *  una factura con pago unido (mig 273), así que preguntar por ella no lleva a nada.
 *  Con `pagosLeidos` en false no se aparta ninguna por su pago: ante la duda, se muestran todas. */
export function repartirSinFoto(facturas: readonly ComprobanteCruce[], pagosLeidos: boolean): SinFoto {
  const pagada = (c: ComprobanteCruce) => pagosLeidos && tienePagoUnido(c)
  const vencidas = facturas.filter(c => c.estado === 'fe_sin_recepcion')
  return {
    faltan: vencidas.filter(c => !pagada(c)), conPago: vencidas.filter(pagada),
    enEspera: facturas.filter(c => c.estado === 'espera_recepcion' && !pagada(c))
      .sort((a, b) => (a.fecha_emision ?? '9999').localeCompare(b.fecha_emision ?? '9999') || a.id.localeCompare(b.id)),
  }
}

/** Desde cuántos días de emitida una factura en espera ya merece una mirada (solo se cuenta; no cambia su estado). */
export const DIAS_ESPERA_LARGA = 14
/** Días desde la emisión hasta hoy (las dos, fechas de Costa Rica que manda la base). null si falta alguna. */
export function diasDesde(fecha: string | null, hoy: string | null): number | null {
  const d = fecha && hoy ? Math.round((Date.parse(`${hoy}T00:00:00Z`) - Date.parse(`${fecha}T00:00:00Z`)) / 86400000) : NaN
  return Number.isFinite(d) ? d : null
}

/** «Se paga sin factura física» (mig 308): proveedor → días que se le espera el pago. */
export type MarcasSinPapel = ReadonlyMap<string, number>
export interface SinFotoConMarca extends SinFoto {
  /** De proveedores marcados: `sinPago` (se cumplieron los días de la marca y no hay pago: hay que mirarlas) y `enPlazo`. */
  sinPago: ComprobanteCruce[]
  enPlazo: ComprobanteCruce[]
}
/** La marca explica que falta la FOTO, no que falta el PAGO: las facturas de un proveedor marcado salen de `faltan` y de
 *  `enEspera` (nadie va a traer ese papel), pero al cumplirse los días de la marca (desde la emisión, el mismo corte que
 *  «Facturas sueltas») quedan en `sinPago`, vencidas o no para el cruce. Sin fecha, también: no se puede decir que está en plazo.
 *  No aparta ninguna si la marca (`marcas` null) o los pagos no se pudieron leer. */
export function apartarSinPapel(r: SinFoto, marcas: MarcasSinPapel | null, pagosLeidos: boolean, hoy: string | null): SinFotoConMarca {
  const dias = (c: ComprobanteCruce) => (pagosLeidos && c.supplier_id ? marcas?.get(c.supplier_id) : undefined)
  const marcadas = [...r.faltan, ...r.enEspera].filter(c => dias(c) !== undefined)
    .sort((a, b) => (a.fecha_emision ?? '').localeCompare(b.fecha_emision ?? '') || a.id.localeCompare(b.id))
  const vencida = (c: ComprobanteCruce) => (diasDesde(c.fecha_emision, hoy) ?? Infinity) >= (dias(c) ?? 0)
  return {
    faltan: r.faltan.filter(c => dias(c) === undefined), conPago: r.conPago, enEspera: r.enEspera.filter(c => dias(c) === undefined),
    sinPago: marcadas.filter(vencida), enPlazo: marcadas.filter(c => !vencida(c)),
  }
}

/** Un pago de Caja a un proveedor que no está unido a ninguna factura. `fecha`: el día (Costa Rica) en que se registró. */
export interface PagoSinUnir { supplier_id: string; location_id: string | null; fecha: string; estado: 'aprobado' | 'pendiente'; moneda: string; monto: number }
export interface TotalMoneda { moneda: string; total: number }
/** Un renglón por proveedor marcado, con todo lo suyo sin pago unido. */
export interface ProveedorSinPapel {
  supplier_id: string; nombre: string
  /** La más vieja primero. */
  facturas: ComprobanteCruce[]
  totales: TotalMoneda[]
  sinMonto: number
  /** Cuántas pasaron el plazo de la marca, y cuánto suman. */
  vencidas: number
  vencido: TotalMoneda[]
  /** Lo que suman esos pagos sin unir (los hechos). */
  pagado: TotalMoneda[]
  /** Pagos hechos (aprobados) y por pagar (pendientes), sin unir, desde la vencida más vieja. null = no se pudieron leer. */
  pagosSinUnir: number | null
  porPagarSinUnir: number | null
  /** rojo: los pagos no alcanzan para alguna vencida (o no se sabe) · ambar: alcanzarían para todas · gris: en plazo. */
  tono: 'rojo' | 'ambar' | 'gris'
}
const sumar = (xs: readonly { moneda: string; monto: number | null }[]): TotalMoneda[] => {
  const m = new Map<string, number>()
  for (const x of xs) if (x.monto !== null) m.set(x.moneda, (m.get(x.moneda) ?? 0) + x.monto)
  return [...m].sort(([a], [b]) => a.localeCompare(b)).map(([moneda, total]) => ({ moneda, total }))
}
const montoFe = (c: ComprobanteCruce) => c.esperado ?? c.total
/** ¿Alcanzan los pagos para TODO lo vencido? De la factura más vieja a la más nueva, cada una toma de los pagos hechos desde su fecha, en su
 *  moneda y su local, primero del más viejo (el nuevo queda para las nuevas). Cada colón se usa una sola vez. Sin monto o sin
 *  fecha, no se puede cubrir. Solo sí o no: decir a cuántas alcanza sería inventar cuáles se pagaron. */
function alcanzan(vencidas: readonly ComprobanteCruce[], pagos: readonly PagoSinUnir[]): boolean {
  const queda = pagos.map(p => ({ p, resto: p.monto })).sort((a, b) => a.p.fecha.localeCompare(b.p.fecha))
  for (const c of vencidas) {
    const debe = montoFe(c)
    if (debe === null || c.fecha_emision === null) return false
    let falta = debe
    for (const q of queda) {
      if (q.p.moneda !== c.moneda || q.p.location_id === null || q.p.location_id !== c.location_id || q.p.fecha < c.fecha_emision) continue
      const toma = Math.min(q.resto, Math.max(falta, 0))
      q.resto -= toma; falta -= toma
    }
    if (falta > (c.moneda === 'CRC' ? 1 : 0.01)) return false
  }
  return true
}
/** Un pago sin unir NO dice qué cubre: si alcanza para todo lo vencido deja de ser rojo, pero nunca es «pagada». Uno pendiente no es un
 *  pago hecho: no baja el rojo. Un pago de otro local, o sin local, tampoco. Con `pagos` null queda en rojo. */
export function agruparSinPapel(r: Pick<SinFotoConMarca, 'sinPago' | 'enPlazo'>, pagos: readonly PagoSinUnir[] | null, nombres: ReadonlyMap<string, string>): ProveedorSinPapel[] {
  const m = new Map<string, ComprobanteCruce[]>()
  for (const c of [...r.sinPago, ...r.enPlazo]) if (c.supplier_id) m.set(c.supplier_id, [...(m.get(c.supplier_id) ?? []), c])
  const vencidas = new Set(r.sinPago.map(c => c.id))
  const peso = { rojo: 0, ambar: 1, gris: 2 }
  return [...m].map(([supplier_id, fs]): ProveedorSinPapel => {
    const facturas = [...fs].sort((a, b) => (a.fecha_emision ?? '').localeCompare(b.fecha_emision ?? '') || a.id.localeCompare(b.id))
    const v = facturas.filter(c => vencidas.has(c.id))
    const cubre = (p: PagoSinUnir, c: ComprobanteCruce) => p.supplier_id === supplier_id && p.location_id !== null && p.location_id === c.location_id
      && c.fecha_emision !== null && p.fecha >= c.fecha_emision
    const suyos = (estado: PagoSinUnir['estado']) => pagos?.filter(p => p.estado === estado && v.some(c => cubre(p, c))) ?? null
    const hechos = suyos('aprobado')
    const deFe = (cs: readonly ComprobanteCruce[]) => sumar(cs.map(c => ({ moneda: c.moneda, monto: montoFe(c) })))
    return {
      supplier_id, nombre: nombres.get(supplier_id) ?? facturas[0].emisor_nombre ?? 'Proveedor sin nombre', facturas,
      totales: deFe(facturas), sinMonto: facturas.filter(c => montoFe(c) === null).length,
      vencidas: v.length, vencido: deFe(v), pagado: sumar(hechos ?? []),
      pagosSinUnir: hechos && hechos.length, porPagarSinUnir: suyos('pendiente')?.length ?? null,
      tono: v.length === 0 ? 'gris' : hechos === null || !alcanzan(v, hechos) ? 'rojo' : 'ambar',
    }
  }).sort((a, b) => peso[a.tono] - peso[b.tono] || a.nombre.localeCompare(b.nombre) || a.supplier_id.localeCompare(b.supplier_id))
}

/** Un pago con las facturas que cubre (vínculos vigentes), leído de Caja. */
export interface PagoConFacturas { crc: number | null; usd: number | null; comprobantes: string[] }
/** Si el pago unido no da el monto de lo que cubre, el texto que lo dice; '' si coincide (₡1, o 0,01 en otra moneda).
 *  Un pago puede cubrir varias facturas: se compara con la suma. Si falta un dato (el pago no se pudo leer, o cubre una
 *  factura que esta pantalla no trae), dice que no se pudo comparar: nunca supone que coincide. */
export function textoPagoDistinto(c: ComprobanteCruce, pagos: ReadonlyMap<string, PagoConFacturas> | null, porId: ReadonlyMap<string, ComprobanteCruce>): string {
  const p = c.pago_movimiento ? pagos?.get(c.pago_movimiento) : undefined
  const cubre = p?.comprobantes.map(id => porId.get(id)) ?? []
  const pago = c.moneda === 'USD' ? p?.usd : c.moneda === 'CRC' ? p?.crc : null
  if (!p || pago === null || pago === undefined || !p.comprobantes.includes(c.id)
    || cubre.some(x => !x || x.moneda !== c.moneda || (x.esperado ?? x.total) === null)) return 'no se pudo comparar con el monto del pago'
  const suma = cubre.reduce((s, x) => s + (x?.esperado ?? x?.total ?? 0), 0)
  const dif = Math.abs(pago) - suma
  if (Math.abs(dif) <= (c.moneda === 'CRC' ? 1 : 0.01) + 1e-9) return ''
  const n = p.comprobantes.length
  return `⚠ el pago es de ${monto(Math.abs(pago), c.moneda)} y ${n > 1 ? `sus ${n} facturas suman` : 'la factura es de'} ${monto(suma, c.moneda)}`
}

export interface GrupoEmisor { clave: string; nombre: string; facturas: ComprobanteCruce[] }
/** Por emisor, primero los que tienen menos facturas: así una lista larga de un proveedor no tapa a los demás. */
export function agruparPorEmisor(facturas: readonly ComprobanteCruce[]): GrupoEmisor[] {
  const m = new Map<string, GrupoEmisor>()
  for (const c of facturas) {
    const clave = c.emisor_cedula ?? `sin-cedula:${c.emisor_nombre ?? ''}`
    const g = m.get(clave)
    if (g) g.facturas.push(c)
    else m.set(clave, { clave, nombre: c.emisor_nombre ?? 'Emisor sin nombre', facturas: [c] })
  }
  return [...m.values()].sort((a, b) => a.facturas.length - b.facturas.length || a.nombre.localeCompare(b.nombre) || a.clave.localeCompare(b.clave))
}

// ── Mig 226: gemelas (D-G21-1) e I10 ──────────────────────────────────────────────────────────────────────────────
/** Un par de gemelas con la recepción exacta de cada una (fe_cruce_gemelas). Se cruzan juntas, nunca solas. */
export interface ParGemelas { a: string; documento_a: string; indice_a: number; b: string; documento_b: string; indice_b: number }

/** Lee `fe_cruce_gemelas` sin inventar: un par incompleto (o la misma factura dos veces) se descarta. */
export function parsearGemelas(raw: unknown): ParGemelas[] {
  return arr(obj(raw).pares).map((x): ParGemelas | null => {
    const o = obj(x)
    const a = txt(o.a), b = txt(o.b), da = txt(o.documento_a), db = txt(o.documento_b)
    if (!a || !b || !da || !db || a === b) return null
    return { a, documento_a: da, indice_a: num(o.indice_a) ?? 0, b, documento_b: db, indice_b: num(o.indice_b) ?? 0 }
  }).filter((p): p is ParGemelas => p !== null)
}

export interface GemelaDe {
  par: ParGemelas
  /** la recepción exacta de ESTA factura (no se elige sola) */
  propia: { document_id: string; indice: number }
  /** la otra factura del par y su recepción */
  otra: { id: string; document_id: string; indice: number }
}
/** Si la factura es parte de un par de gemelas, su recepción y la de la otra; si no, null. */
export function gemelaDe(pares: ParGemelas[], id: string): GemelaDe | null {
  for (const p of pares) {
    if (p.a === id) return { par: p, propia: { document_id: p.documento_a, indice: p.indice_a }, otra: { id: p.b, document_id: p.documento_b, indice: p.indice_b } }
    if (p.b === id) return { par: p, propia: { document_id: p.documento_b, indice: p.indice_b }, otra: { id: p.a, document_id: p.documento_a, indice: p.indice_a } }
  }
  return null
}

/** I10 en la pantalla: una recepción se puede ofrecer para una factura si está en la misma moneda y su cédula (si la
 *  sabe) es la del emisor. La que no sabe la cédula se ofrece igual (la base tampoco la frena). */
export function recepcionCompatible(c: Pick<ComprobanteCruce, 'moneda' | 'emisor_cedula'>,
                                    r: Pick<RecepcionCruce, 'moneda' | 'cedula'> & Partial<Pick<RecepcionCruce, 'cedula_base'>>): boolean {
  if ((r.moneda || 'CRC').toUpperCase() !== (c.moneda || 'CRC').toUpperCase()) return false
  // La guarda de la base (_fe_cruce_aplicar) compara con la cédula que la base manda en `cedula` (cedula_base): sin la 260,
  // la LEÍDA en la foto; con la 260 (#537), la del proveedor del pago. La pantalla usa la misma para no ofrecer lo que se
  // va a rechazar (I10), en los dos estados de la base.
  const rc = soloDigitos(r.cedula_base !== undefined ? r.cedula_base : r.cedula), cc = soloDigitos(c.emisor_cedula)
  return rc === '' || cc === '' || rc === cc
}
