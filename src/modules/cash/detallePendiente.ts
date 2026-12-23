// Caja → Pendientes: qué es un pago (lógica pura del detalle, DetallePago.tsx). SOLO LECTURA: nada de acá paga, une ni escribe.
//  · esSinProveedor: un pago de proveedor al que nadie le puso el proveedor;
//  · facturaDelPago: la factura electrónica unida al pago o la que coincide, del cruce que la pantalla ya leyó;
//  · sugerirProveedor: de quién parece ser un pago sin proveedor. Ante cualquier duda, null.
import type { CashMovement, Supplier } from '../../shared/types/database'
import type { DocExtract } from '../../shared/api/documents'
import { proveedoresActivosDeCedula } from '../../shared/utils/altaProveedor'
import { fechaFacturaDeDescripcion } from '../../shared/utils/fechaFactura'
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

/** Las facturas electrónicas con la misma plata (±₡1, o ±1 centavo) y una fecha cercana. Incluye las que ya tienen otro pago:
 *  también son una duda. `fechaPago` = el día del movimiento. */
export function facturasQueCoinciden(p: CashMovement, conc: Conciliacion | null, fechaPago: string): ComprobanteCruce[] {
  if (!conc) return []
  const crc = N(p.amount_crc), usd = N(p.amount_usd)
  if (crc > 0 && usd > 0) return []   // pago en dos monedas: ninguna factura sola lo explica
  const moneda = usd > 0 ? 'USD' : 'CRC'
  const total = moneda === 'USD' ? usd : crc
  if (!(total > 0)) return []
  const fechaFactura = fechaFacturaDeDescripcion(p.description) ?? conc.recepciones.find(r => r.movimiento === p.id && r.fecha)?.fecha ?? null
  const ref = fechaFactura ?? fechaPago
  const tope = fechaFactura ? DIAS_CON_FECHA_FACTURA : DIAS_CON_FECHA_PAGO
  const margen = moneda === 'USD' ? 0.011 : 1
  return conc.comprobantes.filter(c => {
    const monto = c.esperado ?? c.total
    return FACTURAS.includes(c.tipo) && !NO_CUENTAN.includes(c.estado) && c.clase !== 'otra_empresa' && c.clase !== 'personal'
      && c.moneda === moneda && monto !== null && Math.abs(monto - total) <= margen
      && (!p.location_id || !c.location_id || c.location_id === p.location_id)
      && !!c.fecha_emision && dias(c.fecha_emision, ref) <= tope   // sin fecha legible, dias = NaN → no entra
  })
}

export interface SugerenciaProveedor { proveedor: Supplier; factura: ComprobanteCruce }
/** Solo si UNA factura coincide, está libre (o ya es la de este pago) y su cédula es la de UN único proveedor activo. */
export function sugerirProveedor(p: CashMovement, conc: Conciliacion | null, suppliers: readonly Supplier[], fechaPago: string): SugerenciaProveedor | null {
  if (!esSinProveedor(p)) return null
  const fes = facturasQueCoinciden(p, conc, fechaPago)
  if (fes.length !== 1) return null
  const f = fes[0]
  if ((f.pago_via !== null || f.pago_movimiento !== null) && f.pago_movimiento !== p.id) return null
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
  /** Lo que hay que saber de esa factura (montos distintos, otro pago igual…). */
  nota: string | null
}
const vista = (c: ComprobanteCruce): FacturaElectronica =>
  ({ id: c.id, emisor: c.emisor_nombre, consecutivo: c.consecutivo, fecha: c.fecha_emision, total: c.esperado ?? c.total, moneda: c.moneda })

export function facturaDelPago(p: CashMovement, conc: Conciliacion, exactas: Map<string, ParExacto> | null, fechaPago: string): FacturaDelPago {
  const porId = (ids: (string | null)[]) => conc.comprobantes.filter(c => ids.includes(c.id)).map(vista)
  const s = sugerirPagoAgrupado(p, conc, exactas)
  const otro = s.tipo === 'ya_unida' || s.tipo === 'unida_con_otro' ? textoOtroPago(s.tipo, s.n, s.otro) : null
  const senal = senalPendiente(p.id, conc)?.texto ?? null

  const grupo = conc.comprobantes.filter(c => c.pago_via === 'grupo' && c.pago_movimiento === p.id)
  if (grupo.length) return { tipo: 'unida', facturas: grupo.map(vista), nota: otro }
  const recs = conc.recepciones.filter(r => r.movimiento === p.id)
  const unidas = recs.filter(r => r.comprobante_id && r.estado !== 'para_revisar' && r.estado !== 'exacta_por_confirmar')
  if (unidas.length) return { tipo: 'unida', facturas: porId(unidas.map(r => r.comprobante_id)), nota: otro ?? senal }
  const historicas = recs.flatMap(r => (r.historica ? [r.historica] : []))
  if (historicas.length) {
    return { tipo: 'coincide', nota: senal, facturas: historicas.map(h =>
      ({ id: h.id, emisor: h.emisor_nombre, consecutivo: h.consecutivo, fecha: h.fecha, total: h.total, moneda: h.moneda })) }
  }
  const porFoto = porId(recs.flatMap(r => [r.comprobante_id, r.exacta_de]).filter(x => x !== null))
  if (porFoto.length) return { tipo: 'coincide', facturas: porFoto, nota: senal }

  if (s.tipo === 'exacta' || s.tipo === 'ya_unida' || s.tipo === 'unida_con_otro') return { tipo: 'coincide', facturas: porId([s.id]), nota: otro }
  if (s.tipo === 'empate') return { tipo: 'coincide', facturas: porId([s.id]), nota: `Hay ${s.n} pagos iguales para esta factura: revisá si uno está repetido.` }
  if (s.tipo === 'una') return { tipo: 'coincide', facturas: porId(s.ids), nota: 'Entre todas suman este pago.' }
  if (s.tipo === 'varias') return { tipo: 'ninguna', facturas: [], nota: 'Varias combinaciones de facturas electrónicas calzan con este pago: revisalo en Inventario → 🔗 Cruce de compras.' }
  // Sin proveedor la base no busca pareja: se muestran las que coinciden en monto y fecha (si son varias, todas).
  if (esSinProveedor(p)) {
    const fes = facturasQueCoinciden(p, conc, fechaPago)
    if (fes.length) {
      const conOtro = fes.length === 1 && fes[0].pago_movimiento !== null && fes[0].pago_movimiento !== p.id
      return { tipo: 'coincide', facturas: fes.map(vista),
               nota: fes.length > 1 ? 'Coincide más de una: no se puede saber cuál es.' : conOtro ? 'Esa factura ya tiene otro pago: revisá si este está repetido.' : senal }
    }
  }
  return { tipo: 'ninguna', facturas: [], nota: senal }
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
  const numero = txt(ex.numero_documento), fecha = txt(ex.fecha), total = num(ex.total), proveedor = txt(ex.proveedor)
  if (!numero && !fecha && !total && !proveedor && !items.length) return null
  const calidad = avisoLectura(ex)?.split(' — ')[0]
  return { numero, fecha, total, moneda: ex.moneda === 'USD' ? 'USD' : 'CRC', proveedor, items,
           aviso: calidad ? `${calidad}: compará los datos con la foto.` : null }
}
