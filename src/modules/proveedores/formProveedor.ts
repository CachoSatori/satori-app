// Formulario de edición de proveedor (Proveedores PR 5): estado y valores por defecto, compartidos por Caja y /proveedores.
import type { Supplier } from '../../shared/types/database'

export interface FormProveedor {
  id?: string
  name: string; category: string; moneda: string
  ciclo_pago: string; metodo_pago: string; cuenta_iban: string; contact: string
  email: string; whatsapp: string; notificar_pago: string   // mig 047 — notificación de pago
}

export const FORM_VACIO: FormProveedor = {
  name: '', category: 'Pescados y Mariscos', moneda: 'CRC',
  ciclo_pago: 'Semanal', metodo_pago: 'Efectivo', cuenta_iban: '', contact: '',
  email: '', whatsapp: '', notificar_pago: 'no',
}

export function formDe(s: Supplier): FormProveedor {
  return {
    id: s.id, name: s.name, category: s.category ?? 'Otros',
    moneda: s.moneda ?? 'CRC', ciclo_pago: s.ciclo_pago ?? 'Semanal',
    metodo_pago: s.metodo_pago ?? 'Efectivo', cuenta_iban: s.cuenta_iban ?? '',
    contact: s.contact ?? '',
    email: s.email ?? '', whatsapp: s.whatsapp ?? '',
    notificar_pago: s.notificar_pago === 'email' ? 'email' : 'no',
  }
}
