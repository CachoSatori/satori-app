// ── Módulo /proveedores (Proveedores PR 5): quién ve qué y qué datos recibe cada rol ─────────────────────────────────
//
// Fuente única de permisos de la pantalla. La base sigue mandando (RLS 091 en pagos, 207 en config, 235 owner/contador en
// la cuenta corriente, 207 owner/contador/manager en el cruce, 215/245 en la edición); esto la acompaña para que nadie
// reciba lo que no le toca, ni siquiera en memoria.
//
//   · owner y contador (D-3): todo, en todos los locales; editan también los datos de pago y desactivan.
//   · manager: sus locales (club_mis_locales); datos de pago de solo lectura; por pagar, facturas, cruce e historial de
//     pagos. Sin cuenta corriente (la 235 se lo niega) ni bitácora.
//   · cajero (D-7 a): entra por Caja → «Proveedores». Ve los datos del proveedor y el historial de pagos para agregar la
//     foto y reenviar el comprobante, igual que hoy. NO recibe saldos (por pagar, a favor, cuenta corriente), facturas ni
//     el destino del pago (cuenta y correo).
//   · el resto: nada.
//
// «Ficha ajena» (manager y cajero): un proveedor sin ningún pago ni configuración en sus locales no se lista y su ficha
// dice que es de otro local. Hasta que exista «proveedor ↔ local» en la base (pendiente de esquema), un proveedor recién
// dado de alta aparece en la lista del manager con su primer pago.

import type { CashMovement, CreditApplication, Supplier, SupplierCredit } from '../../shared/types/database'
import type { ConfigLocal } from '../../shared/api/proveedoresModulo'

export interface PermisosProveedores {
  entra: boolean
  todosLosLocales: boolean
  datosPago: boolean
  editar: boolean
  editarPago: boolean
  desactivar: boolean
  alta: boolean
  porPagar: boolean
  saldoAFavor: boolean
  cuentaCorriente: boolean
  facturas: boolean
  cruce: boolean
  historialPagos: boolean
  bitacora: boolean
}

const NADA: PermisosProveedores = {
  entra: false, todosLosLocales: false, datosPago: false, editar: false, editarPago: false, desactivar: false, alta: false,
  porPagar: false, saldoAFavor: false, cuentaCorriente: false, facturas: false, cruce: false, historialPagos: false, bitacora: false,
}

export function permisosProveedores(rol: string | null | undefined): PermisosProveedores {
  switch (rol) {
    case 'owner':
    case 'contador':
      return { entra: true, todosLosLocales: true, datosPago: true, editar: true, editarPago: true, desactivar: true, alta: true,
        porPagar: true, saldoAFavor: true, cuentaCorriente: true, facturas: true, cruce: true, historialPagos: true, bitacora: true }
    case 'manager':
      return { ...NADA, entra: true, datosPago: true, editar: true, alta: true, porPagar: true, saldoAFavor: true,
        facturas: true, cruce: true, historialPagos: true }
    case 'cajero':
      return { ...NADA, entra: true, editar: true, alta: true, historialPagos: true }
    default:
      return NADA
  }
}

/** Columnas del destino del pago que el cajero nunca recibe. */
export const DESTINO_PAGO = ['cuenta_iban', 'email'] as const

/** Lo que el módulo tiene en memoria. Lo opcional NO existe (ni vacío) para el rol que no lo ve. */
export interface DatosModulo {
  rol: string
  /** '*' = todos (owner y contador). */
  locales: string[] | '*'
  proveedores: Supplier[]
  pagos: CashMovement[]
  aplicaciones: CreditApplication[]
  creditos?: SupplierCredit[]
  config?: ConfigLocal[]
}

export interface FuenteDatos {
  proveedores: (columnas: readonly string[] | '*') => Promise<Supplier[]>
  pagos: (soloAprobados: boolean) => Promise<CashMovement[]>
  creditos: () => Promise<SupplierCredit[]>
  aplicaciones: () => Promise<CreditApplication[]>
  config: () => Promise<ConfigLocal[]>
  misLocales: () => Promise<string[] | null>
  columnasCajero: readonly string[]
}

/** Recorte final por rol: lo que no le toca no queda ni en memoria (aunque la consulta lo hubiera traído). */
export function recortarParaRol(d: DatosModulo): DatosModulo {
  const p = permisosProveedores(d.rol)
  if (!p.entra) return { rol: d.rol, locales: [], proveedores: [], pagos: [], aplicaciones: [] }
  const enMisLocales = (m: CashMovement) => d.locales === '*' || (m.location_id !== undefined && d.locales.includes(m.location_id))
  const pagos = d.pagos.filter(m => enMisLocales(m) && (p.porPagar || m.status === 'aprobado'))
  const ids = new Set(pagos.map(m => m.id))
  const out: DatosModulo = {
    rol: d.rol,
    locales: d.locales,
    proveedores: p.datosPago ? d.proveedores : d.proveedores.map(sinDestino),
    pagos,
    // Sin «por pagar» (cajero): solo las aplicaciones de sus pagos aprobados (las usa el comprobante del pago).
    aplicaciones: p.porPagar ? d.aplicaciones : d.aplicaciones.filter(a => a.applied_to_movement_id !== null && ids.has(a.applied_to_movement_id)),
  }
  if (p.saldoAFavor && d.creditos) out.creditos = d.creditos
  if (d.config) out.config = d.locales === '*' ? d.config : d.config.filter(c => (d.locales as string[]).includes(c.location_id))
  if (p.cuentaCorriente === false && p.facturas === false) delete out.config
  return out
}

function sinDestino(s: Supplier): Supplier {
  const c = { ...s } as Record<string, unknown>
  for (const k of DESTINO_PAGO) delete c[k]
  return c as unknown as Supplier
}

/** Carga lo del módulo según el rol: al cajero no se le pide ni crédito ni configuración, y los proveedores sin destino. */
export async function cargarDatosModulo(rol: string, f: FuenteDatos): Promise<DatosModulo> {
  const p = permisosProveedores(rol)
  if (!p.entra) return { rol, locales: [], proveedores: [], pagos: [], aplicaciones: [] }
  const [locales, proveedores, pagos, aplicaciones, creditos, config] = await Promise.all([
    p.todosLosLocales ? Promise.resolve('*' as const) : f.misLocales().then(l => l ?? []),
    f.proveedores(p.datosPago ? '*' : f.columnasCajero),
    f.pagos(!p.porPagar),
    f.aplicaciones(),
    p.saldoAFavor ? f.creditos() : Promise.resolve(undefined),
    p.facturas ? f.config() : Promise.resolve(undefined),
  ])
  return recortarParaRol({ rol, locales, proveedores, pagos, aplicaciones, creditos, config })
}

/** ¿El proveedor es de mis locales? owner y contador: siempre. Manager y cajero: con algún pago o configuración en uno
 *  de sus locales (los datos ya vienen recortados a sus locales). */
export function esDeMisLocales(d: DatosModulo, supplierId: string): boolean {
  if (d.locales === '*') return true
  return d.pagos.some(m => m.supplier_id === supplierId) || (d.config ?? []).some(c => c.supplier_id === supplierId)
}

export interface FiltrosLista { texto: string; soloActivos: boolean; noEmiteFe: boolean; sinCedula: boolean }

const norm = (s: string | null | undefined) => (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const digitos = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '')

/** La lista: solo proveedores de mis locales; búsqueda por nombre, razón social, alias o cédula (con o sin guiones). */
export function proveedoresVisibles(d: DatosModulo, f: FiltrosLista): Supplier[] {
  const q = norm(f.texto.trim())
  const qd = digitos(f.texto)
  return d.proveedores
    .filter(s => esDeMisLocales(d, s.id))
    .filter(s => !f.soloActivos || s.is_active)
    .filter(s => !f.noEmiteFe || s.emite_fe === 'no')
    .filter(s => !f.sinCedula || !s.cedula)
    .filter(s => !q || norm(s.name).includes(q) || norm(s.razon_social).includes(q)
      || (s.aliases ?? []).some(a => norm(a).includes(q)) || (qd.length >= 3 && digitos(s.cedula).includes(qd)))
    .sort((a, b) => Number(b.is_active) - Number(a.is_active) || a.name.localeCompare(b.name))
}

/** Lo pendiente de pagar de un proveedor (lo que Caja → Pendientes muestra para él). */
export function porPagarDe(d: DatosModulo, supplierId: string): CashMovement[] {
  if (!permisosProveedores(d.rol).porPagar) return []
  return d.pagos.filter(m => m.supplier_id === supplierId && m.status === 'pendiente')
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
}

/** Pagos aprobados de un proveedor, del más nuevo al más viejo. */
export function pagosDe(d: DatosModulo, supplierId: string): CashMovement[] {
  return d.pagos.filter(m => m.supplier_id === supplierId && m.status === 'aprobado')
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
}

/** Local con que se lee la ficha: el pedido si es mío; si no, el primero de los míos (owner/contador: el pedido). */
export function localDeLectura(d: DatosModulo, pedido: string | null): string | null {
  if (d.locales === '*') return pedido
  if (pedido && d.locales.includes(pedido)) return pedido
  return d.locales[0] ?? null
}

export const textoEmiteFe = (s: Pick<Supplier, 'emite_fe' | 'sin_fe_confirmado_en'>): string =>
  s.emite_fe === 'si' ? 'Emite factura electrónica'
    : s.emite_fe === 'no' ? (s.sin_fe_confirmado_en ? 'No emite factura electrónica' : 'No emite factura electrónica (por confirmar)')
    : 'Sin definir'

export const MSG_FICHA_AJENA = 'Este proveedor es de otro local: lo atiende el manager de ese local, el dueño o el contador.'
