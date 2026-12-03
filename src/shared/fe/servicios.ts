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

/** emisor = proveedor de servicios (211) · heredada = NC que toma la cuenta de su factura (212) · gasto_emisor = «todo lo
 *  de este proveedor es gasto de…» (217). Cada línea está en UN solo origen. */
export type OrigenGasto = 'producto' | 'regla' | 'emisor' | 'heredada' | 'gasto_emisor' | 'sin_cuenta'
const ORIGENES_GASTO: readonly OrigenGasto[] = ['producto', 'regla', 'emisor', 'heredada', 'gasto_emisor', 'sin_cuenta']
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
               origen: (ORIGENES_GASTO as readonly (string | null)[]).includes(o) ? o as OrigenGasto : 'sin_cuenta',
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

// ── Ronda 2: «¿Es este el pago?» (riesgo §11.1, decisión del dueño 1-dic: aviso con candidatos) ─────────────────────
// fe_servicio_pago_candidatos: por cada factura «Servicio · sin recepción» pagada por banco, los egresos de Caja
// parecidos (mismo local, sin foto, libres, monto dentro del margen del cruce, −7/+30 días de la emisión).
export interface EgresoCandidato {
  movimiento: string
  fecha: string | null
  monto: number | null
  diferencia: number | null
  /** días entre la emisión de la factura y el egreso (negativo: antes) */
  dias: number | null
  tipo: string | null
  proveedor: string | null
  /** ronda 3: el egreso trae proveedor y NO es el vinculado al emisor (se avisa, no se bloquea) */
  proveedor_distinto: boolean
  descripcion: string | null
}
export interface FacturaConCandidatos {
  id: string
  location_id: string | null
  emisor_cedula: string | null
  emisor_nombre: string | null
  consecutivo: string | null
  fecha_emision: string | null
  moneda: string
  total: number | null
  esperado: number | null
  /** proveedor de la Bandeja vinculado al emisor (207), si hay */
  proveedor_emisor: string | null
  candidatos: EgresoCandidato[]
}
/** ronda 3: lo unido por «Sí», vigente (para «Deshacer: no era este pago») */
export interface PagoUnido { id: string; movimiento: string; fecha: string | null; monto: number | null; en: string | null; rol: string | null }
export interface PagoCandidatos { rol: string | null; facturas: FacturaConCandidatos[]; unidos: PagoUnido[] }

export function parsearPagoCandidatos(raw: unknown): PagoCandidatos {
  const r = obj(raw)
  return {
    rol: txt(r.rol),
    facturas: arr(r.facturas).map((x): FacturaConCandidatos | null => {
      const f = obj(x)
      const id = txt(f.id)
      if (!id) return null
      const candidatos = arr(f.candidatos).map((y): EgresoCandidato | null => {
        const c = obj(y)
        const mov = txt(c.movimiento)
        if (!mov) return null
        return { movimiento: mov, fecha: txt(c.fecha), monto: num(c.monto), diferencia: num(c.diferencia), dias: num(c.dias),
                 tipo: txt(c.tipo), proveedor: txt(c.proveedor), proveedor_distinto: c.proveedor_distinto === true,
                 descripcion: txt(c.descripcion) }
      }).filter((c): c is EgresoCandidato => c !== null)
      return {
        id, location_id: txt(f.location_id), emisor_cedula: txt(f.emisor_cedula), emisor_nombre: txt(f.emisor_nombre),
        consecutivo: txt(f.consecutivo), fecha_emision: txt(f.fecha_emision), moneda: txt(f.moneda) ?? 'CRC',
        total: num(f.total), esperado: num(f.esperado), proveedor_emisor: txt(f.proveedor_emisor), candidatos,
      }
    }).filter((f): f is FacturaConCandidatos => f !== null && f.candidatos.length > 0),
    unidos: arr(r.unidos).map((x): PagoUnido | null => {
      const u = obj(x)
      const id = txt(u.id)
      const mov = txt(u.movimiento)
      if (!id || !mov) return null
      return { id, movimiento: mov, fecha: txt(u.fecha), monto: num(u.monto), en: txt(u.en), rol: txt(u.rol) }
    }).filter((u): u is PagoUnido => u !== null),
  }
}

/** «4 días después de la factura» · «el mismo día» · «2 días antes». */
export function textoDias(dias: number | null): string {
  if (dias === null) return ''
  if (dias === 0) return 'el mismo día de la factura'
  const n = Math.abs(dias)
  return `${n} día${n === 1 ? '' : 's'} ${dias > 0 ? 'después' : 'antes'} de la factura`
}

// ── Mig 217: gasto por proveedor (SPEC-bandeja-compras-ia §3.4 y D5) ─────────────────────────────────────────────
/** Lo que la decisión manda a la cuenta (respuesta de fe_emisor_gasto_confirmar → alcance). */
export interface AlcanceGasto {
  lineas: number
  lineas_desde_corte: number
  grupos_desde_corte: number
  facturas: number
  /** reglas a artículo vigentes del emisor: lo que «pasar también lo anterior» (D5) tocaría */
  reglas_producto: number
  /** líneas de la división 63 (comidas y alojamiento): siguen una por una */
  lineas_div63: number
}
export interface ConfirmarGasto { resultado: 'confirmado' | 'ya_estaba' | null; id: string | null; alcance: AlcanceGasto }
/** Vista o resultado de D5 (fe_emisor_gasto_pasar_anterior). */
export interface PaseGasto {
  resultado: 'vista' | 'pasado' | 'nada' | null
  id: string | null
  pase: string | null
  reglas: number
  movimientos: number
  costo_crc: number
  productos: number
  productos_nombres: string[]
  /** reglas de la división 63: quedan como están (no se pasan a gasto) */
  reglas_div63_quedan: number
  /** cuentas del P&L que cambian (de la del artículo a la de la decisión), con cuántas líneas; solo conteos */
  cuentas: { de: string | null; a: string | null; lineas: number }[]
  lineas_misma_cuenta: number
  meses: number
  meses_lista: string[]
}

export function parsearConfirmarGasto(raw: unknown): ConfirmarGasto {
  const r = obj(raw)
  const a = obj(r.alcance)
  const res = txt(r.resultado)
  return {
    resultado: res === 'confirmado' || res === 'ya_estaba' ? res : null,
    id: txt(r.id),
    alcance: {
      lineas: num(a.lineas) ?? 0, lineas_desde_corte: num(a.lineas_desde_corte) ?? 0, grupos_desde_corte: num(a.grupos_desde_corte) ?? 0,
      facturas: num(a.facturas) ?? 0, reglas_producto: num(a.reglas_producto) ?? 0, lineas_div63: num(a.lineas_div63) ?? 0,
    },
  }
}

export function parsearPaseGasto(raw: unknown): PaseGasto {
  const r = obj(raw)
  const res = txt(r.resultado)
  return {
    resultado: res === 'vista' || res === 'pasado' || res === 'nada' ? res : null,
    id: txt(r.id), pase: txt(r.pase),
    reglas: num(r.reglas) ?? 0, movimientos: num(r.movimientos) ?? 0, costo_crc: num(r.costo_crc) ?? 0,
    productos: num(r.productos) ?? 0, productos_nombres: textos(r.productos_nombres),
    reglas_div63_quedan: num(r.reglas_div63_quedan) ?? 0,
    cuentas: arr(r.cuentas).map(x => { const c = obj(x); return { de: txt(c.de), a: txt(c.a), lineas: num(c.lineas) ?? 0 } }),
    lineas_misma_cuenta: num(r.lineas_misma_cuenta) ?? 0, meses: num(r.meses) ?? 0, meses_lista: textos(r.meses_lista),
  }
}
