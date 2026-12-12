// Mig 215 (AUD-277): los datos de pago de un proveedor solo los cambia el dueño. La base lo hace cumplir con el trigger
// `_suppliers_guarda_pago` (supabase/migrations/215_suppliers_datos_pago_owner.sql); esta lista y estas reglas son las
// mismas, y suppliers.contrato215.test.ts frena si se separan.

/** Columnas de pago de `suppliers` (más `is_active`): solo owner y contador las cambian (245, D-3). Mismo orden que `v_cols` de la 215. */
export const CAMPOS_PAGO_PROVEEDOR = [
  'cuenta_iban', 'metodo_pago', 'moneda', 'ciclo_pago', 'email', 'whatsapp', 'notificar_pago', 'is_active',
] as const

/** Mig 257 (Proveedores PR 4): lo ÚNICO que manager y cajero cambian de un proveedor que ya existe, directo en la tabla
 *  («✏ Editar» y los alias aprendidos). Es la lista blanca `v_libre` de `_suppliers_via_prevista` (sin `updated_at`, que lo
 *  pone la base); suppliers.contrato257.test.ts frena si se separan. Todo lo demás va por las funciones de la base. */
export const CAMPOS_PROVEEDOR_PERSONAL = ['name', 'category', 'contact', 'aliases'] as const

/** En el ALTA, cajero y manager pueden elegir estas (el alta de Caja las manda); el resto de pago va vacío (D1 = B). */
export const PAGO_LIBRE_EN_ALTA = ['metodo_pago', 'moneda', 'ciclo_pago'] as const

export const AVISO_SOLO_DUENO = 'Solo el dueño o el contador pueden cambiar los datos de pago'

/** D-3 (dueño, 10-dic; mig 245): el contador puede lo mismo que el dueño sobre el proveedor, datos de pago incluidos. Borrar,
 *  solo el dueño (eso no pasa por acá). */
export const puedeCambiarDatosPago = (rol: string | null | undefined): boolean => rol === 'owner' || rol === 'contador'

/** ¿El campo del formulario de proveedor se puede tocar con este rol? `alta` = proveedor nuevo. */
export function campoProveedorEditable(campo: string, rol: string | null | undefined, alta: boolean): boolean {
  if (puedeCambiarDatosPago(rol)) return true
  if (!(CAMPOS_PAGO_PROVEEDOR as readonly string[]).includes(campo)) return true
  return alta && (PAGO_LIBRE_EN_ALTA as readonly string[]).includes(campo)
}

/** Error de la base (SOLO_DUENO / 42501) → texto corto para el personal. */
export function mensajeErrorProveedor(e: { message?: string; code?: string } | null | undefined): string {
  const m = e?.message ?? 'Error'
  if (/SOLO_DUENO/.test(m)) return `${AVISO_SOLO_DUENO}.`
  return m
}

export type ParamsProveedor = {
  id?: string
  name: string
  category?: string
  contact?: string
  moneda?: string
  ciclo_pago?: string
  metodo_pago?: string
  cuenta_iban?: string
  email?: string
  whatsapp?: string
  notificar_pago?: string
}

/** Lo que se manda a `suppliers`. Alta: con los valores por defecto de siempre (CRC/Semanal/Efectivo, activo).
 *  Edición: SOLO lo que vino en `params` (nunca `is_active`, nunca un valor por defecto): así una edición de cajero o
 *  manager que no toca datos de pago no manda columnas de pago y el trigger no la frena. */
export function payloadProveedor(params: ParamsProveedor): Record<string, unknown> {
  if (!params.id) {
    return {
      name:           params.name,
      category:       params.category    ?? null,
      contact:        params.contact     ?? null,
      moneda:         params.moneda      ?? 'CRC',
      ciclo_pago:     params.ciclo_pago  ?? 'Semanal',
      metodo_pago:    params.metodo_pago ?? 'Efectivo',
      cuenta_iban:    params.cuenta_iban ?? '',
      email:          params.email?.trim()    || null,   // mig 047
      whatsapp:       params.whatsapp?.trim() || null,   // mig 047
      notificar_pago: params.notificar_pago === 'email' ? 'email' : 'no',  // mig 047 — null-safe
      is_active:      true,
    }
  }
  const p: Record<string, unknown> = { name: params.name }
  if (params.category !== undefined)       p.category = params.category || null
  if (params.contact !== undefined)        p.contact = params.contact || null
  if (params.moneda !== undefined)         p.moneda = params.moneda
  if (params.ciclo_pago !== undefined)     p.ciclo_pago = params.ciclo_pago
  if (params.metodo_pago !== undefined)    p.metodo_pago = params.metodo_pago
  if (params.cuenta_iban !== undefined)    p.cuenta_iban = params.cuenta_iban
  if (params.email !== undefined)          p.email = params.email.trim() || null
  if (params.whatsapp !== undefined)       p.whatsapp = params.whatsapp.trim() || null
  if (params.notificar_pago !== undefined) p.notificar_pago = params.notificar_pago === 'email' ? 'email' : 'no'
  return p
}

/** Del formulario completo, lo que este rol puede mandar (en la edición, sin las columnas de pago si no es el dueño). */
export function paramsSegunRol<T extends ParamsProveedor>(form: T, rol: string | null | undefined): ParamsProveedor {
  const alta = !form.id
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(form)) {
    if (k === 'id' || k === 'name' || campoProveedorEditable(k, rol, alta)) out[k] = v
  }
  return out as ParamsProveedor
}
