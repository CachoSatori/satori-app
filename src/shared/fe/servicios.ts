/**
 * Mig 211 — proveedores de servicios y gastos por cuenta (SPEC-servicios-clasificador-211 §3.2, §4.2), lógica PURA.
 *
 * La base decide y valida (`fe_servicios`, `fe_emisor_servicio_confirmar`, `fe_emisor_servicio_deshacer`,
 * `fe_gastos_por_cuenta`: SECURITY DEFINER, rol y local adentro). Acá solo se lee la respuesta sin inventar nada.
 * Confirmar es de owner y contador (D2); el manager ve la lista sin botones.
 */
export type EstadoEmisorServicio = 'por_confirmar' | 'confirmado' | 'no_es_servicio'
export type PagoServicio = 'banco' | 'caja'

export interface EmisorServicioFila {
  location_id: string
  cedula: string
  emisor_nombre: string | null
  estado: EstadoEmisorServicio
  decision_id: string | null
  pago: PagoServicio | null
  cuenta: string | null
  /** facturas con TODAS sus líneas de servicio · mixtas (servicio + mercadería) · líneas de servicio */
  facturas: number
  mixtas: number
  lineas: number
  posteriores_al_corte: number
  divisiones: string[]
  cuenta_sugerida: string | null
  /** locales donde ya está confirmado (sugerencia, no hecho) */
  otro_local: string[]
}
export interface Servicios { rol: string | null; emisores: EmisorServicioFila[] }

export type OrigenGasto = 'producto' | 'regla' | 'emisor' | 'sin_cuenta'
export interface GastoCuenta { cuenta: string | null; nombre: string | null; origen: OrigenGasto; monto_crc: number; lineas: number }
export interface GastosPorCuenta { desde: string | null; hasta: string | null; total_crc: number; cuentas: GastoCuenta[] }

const num = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v)
  return null
}
const txt = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const textos = (v: unknown) => arr(v).filter((x): x is string => typeof x === 'string')

export function parsearServicios(raw: unknown): Servicios {
  const r = obj(raw)
  return {
    rol: txt(r.rol),
    emisores: arr(r.emisores).map((x): EmisorServicioFila | null => {
      const e = obj(x)
      const loc = txt(e.location_id)
      const ced = txt(e.cedula)
      if (!loc || !ced) return null
      const est = txt(e.estado)
      const pago = txt(e.pago)
      return {
        location_id: loc, cedula: ced, emisor_nombre: txt(e.emisor_nombre),
        // un estado que la app no conoce se trata como «por confirmar» (nunca como confirmado)
        estado: est === 'confirmado' || est === 'no_es_servicio' ? est : 'por_confirmar',
        decision_id: txt(e.decision_id), pago: pago === 'banco' || pago === 'caja' ? pago : null, cuenta: txt(e.cuenta),
        facturas: num(e.facturas) ?? 0, mixtas: num(e.mixtas) ?? 0, lineas: num(e.lineas) ?? 0,
        posteriores_al_corte: num(e.posteriores_al_corte) ?? 0, divisiones: textos(e.divisiones),
        cuenta_sugerida: txt(e.cuenta_sugerida), otro_local: textos(e.otro_local),
      }
    }).filter((e): e is EmisorServicioFila => e !== null),
  }
}

export function parsearGastos(raw: unknown): GastosPorCuenta {
  const r = obj(raw)
  return {
    desde: txt(r.desde), hasta: txt(r.hasta), total_crc: num(r.total_crc) ?? 0,
    cuentas: arr(r.cuentas).map(x => {
      const c = obj(x)
      const o = txt(c.origen)
      return { cuenta: txt(c.cuenta), nombre: txt(c.nombre),
               origen: (o === 'producto' || o === 'regla' || o === 'emisor' ? o : 'sin_cuenta') as OrigenGasto,
               monto_crc: num(c.monto_crc) ?? 0, lineas: num(c.lineas) ?? 0 }
    }),
  }
}

/** «7 facturas, todas de servicio» (+ «· 2 mixtas»). */
export function resumenEmisor(e: EmisorServicioFila): string {
  const base = `${e.facturas} factura${e.facturas === 1 ? '' : 's'}${e.facturas === 1 ? ', toda' : ', todas'} de servicio`
  return e.mixtas > 0 ? `${base} · ${e.mixtas} mixta${e.mixtas === 1 ? '' : 's'}` : base
}

/** Texto del resultado de confirmar (spec §5): «Listo: 7 facturas quedaron como servicio sin recepción». */
export function textoConfirmado(es: boolean, pago: PagoServicio, facturas: number): string {
  if (!es) return 'Listo. Sus facturas siguen esperando recepción, como cualquier compra.'
  if (pago === 'caja') return `Listo: se paga por Caja, así que sus ${facturas} factura(s) siguen esperando foto y pago, como cualquier compra.`
  return `Listo: ${facturas} factura(s) quedaron como servicio sin recepción.`
}
