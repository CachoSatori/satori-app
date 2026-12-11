// Proveedores PR 3: el alta de proveedor va SIEMPRE por `proveedor_alta` (mig 245), que exige identidad (cédula o
// «no emite FE» con motivo), devuelve el existente por cédula y valida el rol en la base. Ningún archivo de la app
// hace `insert`/`upsert` directo a `suppliers` (lo frena altaProveedor.sinInsert.test.ts).

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import type { Supplier } from '../types/database'
import type { ConsultaCedula, ResultadoAlta, ResultadoBusqueda } from '../utils/altaProveedor'

const sb = supabase as unknown as SupabaseClient

interface ErrorPg { code?: string; message?: string }

/** Error de la base → texto para el personal (los de la 245 ya vienen en español, con la etiqueta en mayúsculas). */
export function textoErrorAlta(e: ErrorPg | null | undefined, porDefecto: string): string {
  const m = e?.message ?? ''
  if (/SOLO_DUENO/.test(m)) return 'La cuenta, el correo, el WhatsApp y el aviso de pago los carga el dueño.'
  if (e?.code === '42501') return 'No tenés permiso para dar de alta proveedores.'
  if (e?.code === '22023' && m) return m.replace(/^[A-Z_]+: /, '')
  return porDefecto
}

export async function buscarProveedor(texto: string): Promise<ResultadoBusqueda[]> {
  const { data, error } = await sb.rpc('proveedor_buscar', { p_texto: texto, p_limite: 20 })
  if (error) throw new Error(textoErrorAlta(error, 'No se pudo buscar. Revisá la conexión y probá de nuevo.'))
  return Array.isArray(data) ? (data as ResultadoBusqueda[]) : []
}

export interface ParamsAlta {
  cedula: string | null
  emiteFe: 'si' | 'no'
  nombre: string
  categoria?: string | null
  moneda?: string
  cicloPago?: string
  metodoPago?: string
  sinFeMotivo?: string | null
  razonSocial?: string | null
  contacto?: string | null
  cuentaIban?: string | null
  email?: string | null
  whatsapp?: string | null
  notificarPago?: string
  documentoId?: string | null
}

/** Argumentos de `proveedor_alta` (mig 245). Exportada para el contrato de Caja. */
export function argsAlta(p: ParamsAlta): Record<string, unknown> {
  return {
    p_cedula: p.cedula || null,
    p_emite_fe: p.emiteFe,
    p_nombre: p.nombre,
    p_categoria: p.categoria ?? null,
    p_moneda: p.moneda ?? 'CRC',
    p_ciclo_pago: p.cicloPago ?? 'Semanal',
    p_metodo_pago: p.metodoPago ?? 'Efectivo',
    p_sin_fe_motivo: p.emiteFe === 'no' ? (p.sinFeMotivo ?? null) : null,
    p_razon_social: p.razonSocial || null,
    p_contacto: p.contacto || null,
    p_cuenta_iban: p.cuentaIban || null,
    p_email: p.email || null,
    p_whatsapp: p.whatsapp || null,
    p_notificar_pago: p.notificarPago === 'email' ? 'email' : 'no',
    p_documento_id: p.documentoId || null,
  }
}

export async function altaProveedor(p: ParamsAlta): Promise<ResultadoAlta> {
  const { data, error } = await sb.rpc('proveedor_alta', argsAlta(p))
  if (error) throw new Error(textoErrorAlta(error, 'No se pudo crear el proveedor. Revisá la conexión y probá de nuevo.'))
  return data as ResultadoAlta
}

/** La fila del proveedor (después del alta), para que la pantalla que lo pidió lo tenga en su lista. */
export async function getProveedor(id: string): Promise<Supplier | null> {
  const { data, error } = await supabase.from('suppliers').select('*').eq('id', id).maybeSingle()
  if (error) return null
  return (data as Supplier | null) ?? null
}

/**
 * Proveedores PR 2: razón social y tipo de una cédula (proveedor → FE recibidas → caché → Hacienda), por la Edge
 * `proveedor-consulta-cedula` (functions.invoke reenvía el JWT; la Edge valida el rol). Nunca frena el alta: cualquier
 * falla (red, tope, Edge caída) vuelve como «sin dato» y la persona sigue escribiendo la razón social a mano.
 */
export async function consultarCedula(cedula: string): Promise<ConsultaCedula> {
  try {
    const { data, error } = await supabase.functions.invoke('proveedor-consulta-cedula', { body: { cedula } })
    if (error || !data || typeof data !== 'object' || typeof (data as ConsultaCedula).estado !== 'string') return { estado: 'sin_dato' }
    return data as ConsultaCedula
  } catch {
    return { estado: 'sin_dato' }
  }
}
