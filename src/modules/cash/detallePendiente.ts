// Caja → Pendientes: qué es un pago (lógica pura del detalle, DetallePago.tsx). SOLO LECTURA: nada de acá paga, une ni escribe.
//  · esSinProveedor: un pago de proveedor al que nadie le puso el proveedor;
//  · facturaDelPago: la factura electrónica unida al pago o la que coincide, del cruce que la pantalla ya leyó;
//  · sugerirProveedor: de quién parece ser un pago sin proveedor. Ante cualquier duda, null.
import type { CashMovement, Supplier } from '../../shared/types/database'
import type { DocExtract } from '../../shared/api/documents'
import { cedulaNorm, proveedoresActivosDeCedula } from '../../shared/utils/altaProveedor'
import { fechaFacturaDeDescripcion, invertirDiaMes, VENTANA_DIAS } from '../../shared/utils/fechaFactura'
import { avisoLectura } from '../../shared/utils/lecturaFactura'
import { senalPendiente, sugerirPagoAgrupado, textoOtroPago, type ComprobanteCruce, type Conciliacion, type ParExacto } from '../../shared/fe/cruce'

export const TITULO_SIN_PROVEEDOR = 'Sin proveedor'

type PagoSinNombre = Pick<CashMovement, 'movement_type' | 'subcategory' | 'supplier_id' | 'supplier_name' | 'employee_name'>
/** Pago de proveedor (mercadería u operativo) sin ficha, sin nombre escrito y que tampoco es de un empleado. */
export function esSinProveedor(m: PagoSinNombre): boolean {
  return (m.movement_type === 'egreso_mercaderia' || m.movement_type === 'egreso_operativo') && m.subcategory !== 'Propinas por turno'
    && !m.supplier_id && !(m.supplier_name ?? '').trim() && !(m.employee_name ?? '').trim()
}

const N = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const dias = (a: string, b: string) => Math.abs(Date.parse(`${a.slice(0, 10)}T12:00:00Z`) - Date.parse(`${b.slice(0, 10)}T12:00:00Z`)) / 86_400_000

/** Con la fecha de la factura, 3 días (la regla de la 216); si solo se sabe el día del pago, 7 (la de la 264). */
export const DIAS_CON_FECHA_FACTURA = 3
export const DIAS_CON_FECHA_PAGO = 7
const FACTURAS = ['factura', 'tiquete', 'factura_compra']
const NO_CUENTAN = ['anulada_nc', 'descartada', 'rechazada_hacienda', 'excluida']

const diasHasta = (iso: string, hasta: string) => Math.round((Date.parse(`${hasta}T12:00:00Z`) - Date.parse(`${iso}T12:00:00Z`)) / 86_400_000)
/** La fecha de factura de la referencia con día y mes al revés, si también puede ser (las lecturas viejas de la foto los daban
 *  vuelta): hasta 60 días antes del pago y no después. null = no hay duda. */
export function fechaDadaVuelta(p: Pick<CashMovement, 'description'>, fechaPago: string): string | null {
  const f = fechaFacturaDeDescripcion(p.description)
  const inv = f ? invertirDiaMes(f) : null
  if (!inv) return null
  const d = diasHasta(inv, fechaPago.slice(0, 10))
  return d >= 0 && d <= VENTANA_DIAS ? inv : null
}

/** Las facturas electrónicas con la misma plata (±₡1, o ±1 centavo) y una fecha cercana. Incluye las que ya tienen otro pago:
 *  también son una duda. `fechaPago` = el día del movimiento. */
export function facturasQueCoinciden(p: CashMovement, conc: Conciliacion | null, fechaPago: string): ComprobanteCruce[] {
  if (!conc) return []
  const crc = N(p.amount_crc), usd = N(p.amount_usd)
  if (crc > 0 && usd > 0) return []   // pago en dos monedas: ninguna factura sola lo explica
  const moneda = usd > 0 ? 'USD' : 'CRC'
  const total = moneda === 'USD' ? usd : crc
  if (!(total > 0)) return []
  const fechaFactura = fechaFacturaDeDescripcion(p.description)   // la `fecha` de la recepción no sirve: es el día en que se subió la foto
  const refs = fechaFactura ? [fechaFactura, fechaDadaVuelta(p, fechaPago)].filter(x => x !== null) : [fechaPago]
  const tope = fechaFactura ? DIAS_CON_FECHA_FACTURA : DIAS_CON_FECHA_PAGO
  const margen = moneda === 'USD' ? 0.011 : 1
  return conc.comprobantes.filter(c => {
    const monto = c.esperado ?? c.total
    return FACTURAS.includes(c.tipo) && !NO_CUENTAN.includes(c.estado) && c.clase !== 'otra_empresa' && c.clase !== 'personal'
      && c.moneda === moneda && monto !== null && Math.abs(monto - total) <= margen
      && (!p.location_id || !c.location_id || c.location_id === p.location_id)
      && refs.some(ref => !!c.fecha_emision && dias(c.fecha_emision, ref) <= tope)   // sin fecha legible, dias = NaN → no entra
  })
}

type Exactas = Map<string, ParExacto> | null
const sinCeros = (c: string | null | undefined) => cedulaNorm(c).replace(/^0+/, '')
/** La foto del pago dice que el emisor es otro. `cedulas` = las leídas de sus fotos; se suman las que trae el cruce. */
function fotoDeOtro(p: CashMovement, conc: Conciliacion, cedulas: readonly string[], f: ComprobanteCruce): boolean {
  const delCruce = conc.recepciones.filter(r => r.movimiento === p.id).map(r => (r.cedula_foto !== undefined ? r.cedula_foto : r.cedula_base))
  return [...cedulas, ...delCruce].map(sinCeros).some(c => c !== '' && c !== sinCeros(f.emisor_cedula))
}
/** Otro pago ya tiene esa factura, o es su pareja exacta. */
const esDeOtroPago = (p: CashMovement, f: ComprobanteCruce, exactas: Exactas) =>
  ((f.pago_via !== null || f.pago_movimiento !== null) && f.pago_movimiento !== p.id)
  || [...(exactas?.values() ?? [])].some(e => e.comprobante === f.id && e.movimiento !== p.id)
/** Las facturas a las que el cruce ya relacionó este pago o su foto: unida, exacta, histórica, con clave parecida o candidata. */
function relacionadas(p: CashMovement, conc: Conciliacion): string[] {
  const recs = conc.recepciones.filter(r => r.movimiento === p.id)
  const fotos = recs.map(r => r.document_id)
  return [...recs.flatMap(r => [r.comprobante_id, r.exacta_de, r.historica?.id, r.clave_parecida?.id]),
    ...conc.comprobantes.filter(c => (c.pago_via === 'grupo' && c.pago_movimiento === p.id) || c.candidatos.some(k => fotos.includes(k.document_id))).map(c => c.id),
  ].filter((x): x is string => !!x)
}

export interface SugerenciaProveedor { proveedor: Supplier; factura: ComprobanteCruce }
/** Solo si UNA factura coincide, nada del pago apunta a otra (su foto, el cruce, la fecha, otro pago) y su cédula es la de UN
 *  único proveedor activo. `cedulasFoto` = las leídas de las fotos del pago. */
export function sugerirProveedor(p: CashMovement, conc: Conciliacion | null, suppliers: readonly Supplier[], fechaPago: string,
                                 exactas: Exactas, cedulasFoto: readonly string[]): SugerenciaProveedor | null {
  if (!conc || !esSinProveedor(p) || fechaDadaVuelta(p, fechaPago)) return null
  const fes = facturasQueCoinciden(p, conc, fechaPago)
  if (fes.length !== 1) return null
  const f = fes[0]
  if (esDeOtroPago(p, f, exactas) || fotoDeOtro(p, conc, cedulasFoto, f) || relacionadas(p, conc).some(id => id !== f.id)) return null
  const deEsaCedula = proveedoresActivosDeCedula(suppliers, f.emisor_cedula)
  if (deEsaCedula.length !== 1) return null
  const proveedor = deEsaCedula[0]
  if (f.supplier_id && f.supplier_id !== proveedor.id) return null   // la base vinculó ese emisor a otra ficha: duda
  return { proveedor, factura: f }
}

export interface FacturaElectronica { id: string; emisor: string | null; consecutivo: string | null; fecha: string | null; total: number | null; moneda: string }
export interface FacturaDelPago {
  tipo: 'unida' | 'coincide' | 'ninguna'
  facturas: FacturaElectronica[]
  /** Lo que hay que saber. La primera es siempre la línea del cruce que muestra la fila: detalle y fila dicen lo mismo. */
  notas: string[]
}
const vista = (c: ComprobanteCruce): FacturaElectronica =>
  ({ id: c.id, emisor: c.emisor_nombre, consecutivo: c.consecutivo, fecha: c.fecha_emision, total: c.esperado ?? c.total, moneda: c.moneda })

export function facturaDelPago(p: CashMovement, conc: Conciliacion, exactas: Exactas, fechaPago: string, cedulasFoto: readonly string[]): FacturaDelPago {
  const porId = (ids: (string | null)[]) => conc.comprobantes.filter(c => ids.includes(c.id)).map(vista)
  const s = sugerirPagoAgrupado(p, conc, exactas)
  const senal = senalPendiente(p.id, conc)?.texto ?? null
  const otro = s.tipo === 'ya_unida' || s.tipo === 'unida_con_otro' ? textoOtroPago(s.tipo, s.n, s.otro) : null
  const con = (tipo: FacturaDelPago['tipo'], facturas: FacturaElectronica[], ...mas: (string | null)[]): FacturaDelPago =>
    ({ tipo, facturas, notas: [senal, otro, ...mas].filter((x): x is string => !!x) })

  const grupo = conc.comprobantes.filter(c => c.pago_via === 'grupo' && c.pago_movimiento === p.id)
  if (grupo.length) return con('unida', grupo.map(vista))
  const recs = conc.recepciones.filter(r => r.movimiento === p.id)
  const unidas = recs.filter(r => r.comprobante_id && r.estado !== 'para_revisar' && r.estado !== 'exacta_por_confirmar')
  if (unidas.length) return con('unida', porId(unidas.map(r => r.comprobante_id)))
  const historicas = recs.flatMap(r => (r.historica ? [r.historica] : []))
  if (historicas.length) {
    return con('coincide', historicas.map(h =>
      ({ id: h.id, emisor: h.emisor_nombre, consecutivo: h.consecutivo, fecha: h.fecha, total: h.total, moneda: h.moneda })))
  }
  const porFoto = porId(recs.flatMap(r => [r.comprobante_id, r.exacta_de]).filter(x => x !== null))
  if (porFoto.length) return con('coincide', porFoto)

  if (s.tipo === 'exacta' || s.tipo === 'ya_unida' || s.tipo === 'unida_con_otro') return con('coincide', porId([s.id]))
  if (s.tipo === 'empate') return con('coincide', porId([s.id]), `Hay ${s.n} pagos iguales para esta factura: revisá si uno está repetido.`)
  if (s.tipo === 'una') return con('coincide', porId(s.ids), 'Entre todas suman este pago.')
  if (s.tipo === 'varias') return con('ninguna', [], 'Varias combinaciones de facturas electrónicas calzan con este pago: revisalo en Inventario → 🔗 Cruce de compras.')
  // Sin proveedor la base no busca pareja: se muestran las que coinciden en monto y fecha (si son varias, todas).
  if (esSinProveedor(p)) {
    const todas = facturasQueCoinciden(p, conc, fechaPago)
    const fes = todas.filter(f => !fotoDeOtro(p, conc, cedulasFoto, f))
    if (fes.length) {
      return con('coincide', fes.map(vista),
        fes.length > 1 ? 'Coincide más de una: no se puede saber cuál es.' : null,
        fes.length === 1 && esDeOtroPago(p, fes[0], exactas) ? 'Esa factura calza con otro pago: revisá si este está repetido.' : null,
        fechaDadaVuelta(p, fechaPago) ? 'La fecha de la referencia puede tener el día y el mes al revés: compará con la foto.' : null)
    }
    if (todas.length) return con('ninguna', [], 'Hay una factura electrónica por el mismo monto, pero la cédula que se leyó en la foto es de otro emisor.')
  }
  return con('ninguna', [])
}

/** Lo que se leyó de la foto, listo para mostrar. null = la lectura no trajo nada. */
export interface LecturaVista {
  numero: string | null; fecha: string | null; total: number | null; moneda: string; proveedor: string | null
  items: { descripcion: string; cantidad: string | null; total: number | null }[]
  aviso: string | null
}
export function lecturaParaVer(ex: DocExtract | null | undefined): LecturaVista | null {
  if (!ex || typeof ex !== 'object') return null
  const txt = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null)
  const num = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
  const items = (Array.isArray(ex.items) ? ex.items : []).filter(i => i && typeof i === 'object').map(i => ({
    descripcion: txt(i.descripcion) ?? 'Artículo sin nombre', total: num(i.total),
    cantidad: num(i.cantidad) === null ? null : `${String(num(i.cantidad)).replace('.', ',')}${txt(i.unidad) ? ` ${txt(i.unidad)}` : ''}`,
  }))
  const leida = txt(ex.fecha), op = Array.isArray(ex.fecha_opciones) ? ex.fecha_opciones.map(txt) : []
  // las lecturas viejas no dicen de dónde salió la fecha: si día y mes se pueden dar vuelta, también es dudosa
  const vuelta = leida && !ex.fecha_origen ? invertirDiaMes(leida) : null
  const fecha = leida ? (vuelta ? `${leida} o ${vuelta}: no se sabe cuál es el día y cuál el mes` : leida)
    : op[0] && op[1] ? `${op[0]} o ${op[1]}: no se sabe cuál es el día y cuál el mes` : txt(ex.fecha_leida)
  const numero = txt(ex.numero_documento), total = num(ex.total), proveedor = txt(ex.proveedor)
  if (!numero && !fecha && !total && !proveedor && !items.length) return null
  const calidad = avisoLectura(ex)?.split(' — ')[0]
  return { numero, fecha, total, moneda: ex.moneda === 'USD' ? 'USD' : 'CRC', proveedor, items,
           aviso: calidad ? `${calidad}: compará los datos con la foto.` : null }
}
