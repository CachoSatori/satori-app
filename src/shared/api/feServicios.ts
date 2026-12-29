// ── Mig 211: proveedores de servicios y gastos por cuenta ─────────────────────────────────────────────────────────
//
// La base valida rol y local en cada función (42501 si no corresponde; confirmar y deshacer, solo owner y contador).
// Nada de acá mueve plata, crea productos ni movimientos de stock. Contrato: feServicios.contrato211.test.ts.

import type { SupabaseClient } from '@supabase/supabase-js'
import { conForma } from '../fe/formaLectura'
import { supabase } from './supabase'
import {
  parsearGastos, parsearPagoCandidatos, parsearServicios, type GastosPorCuenta, type PagoCandidatos, type PagoServicio, type Servicios,
} from '../fe/servicios'

const sb = supabase as unknown as SupabaseClient

export type Resultado<T> = { ok: true; data: T } | { ok: false; error: string }

interface ErrorPg { code?: string; message?: string }
function textoError(e: ErrorPg | null, porDefecto: string): string {
  if (!e) return porDefecto
  if (e.code === '42501') return 'Lo confirma el dueño o el contador (o ese local no es tuyo).'
  // 22023: los motivos los escribe la 211 en español, para la pantalla
  if (e.code === '22023' && e.message) return e.message
  return porDefecto
}

async function rpc<T>(fn: string, args: Record<string, unknown>, porDefecto: string, leer: (d: unknown) => T): Promise<Resultado<T>> {
  try {
    const { data, error } = await sb.rpc(fn, args)
    if (error) return { ok: false, error: textoError(error, porDefecto) }
    return { ok: true, data: leer(data) }
  } catch {
    return { ok: false, error: porDefecto }
  }
}
const resultadoDe = (d: unknown) => (d && typeof d === 'object' ? (d as Record<string, unknown>) : {})

/** Proveedores de servicios por emisor y local (owner y contador: todos; manager: su local). */
export const getServicios = (local: string | null = null, exige = false): Promise<Resultado<Servicios>> =>
  rpc('fe_servicios', { p_local: local }, 'No se pudo leer la lista de proveedores de servicios.', conForma(exige, { emisores: 'lista' }, parsearServicios))

/** «Es de servicios» (con cómo se paga y la cuenta) o «No es de servicios». Owner y contador. */
export function confirmarServicio(local: string, cedula: string, esServicio: boolean, pago: PagoServicio = 'banco',
                                  cuenta: string | null = null, nota: string | null = null) {
  return rpc('fe_emisor_servicio_confirmar', { p_local: local, p_cedula: cedula, p_es_servicio: esServicio, p_pago: pago,
                                               p_cuenta: esServicio ? cuenta : null, p_nota: nota },
             'No se pudo guardar la decisión.', resultadoDe)
}

/** Deshacer (con nota obligatoria): sus facturas vuelven a «Servicio · por confirmar». Owner y contador. */
export const deshacerServicio = (id: string, nota: string) =>
  rpc('fe_emisor_servicio_deshacer', { p_id: id, p_nota: nota }, 'No se pudo deshacer.', resultadoDe)

/** Ronda 2 · «¿Es este el pago?»: facturas de servicio por banco con egresos de Caja parecidos (sin foto, libres). */
export const getPagoCandidatos = (local: string | null = null, cedula: string | null = null, exige = false): Promise<Resultado<PagoCandidatos>> =>
  rpc('fe_servicio_pago_candidatos', { p_local: local, p_cedula: cedula }, 'No se pudieron leer los egresos de Caja parecidos.', conForma(exige, { facturas: 'lista' }, parsearPagoCandidatos))

/** Sí → el egreso se une como pago por Caja de esa factura (fe_pago_grupos). No → la factura sigue por banco y el
 *  egreso no se vuelve a ofrecer para ella. Owner y contador; la base revalida que siga siendo candidato. */
export const decidirPagoCandidato = (comprobante: string, movimiento: string, esElPago: boolean, nota: string | null = null) =>
  rpc('fe_servicio_pago_decidir', { p_comprobante: comprobante, p_movimiento: movimiento, p_es_el_pago: esElPago, p_nota: nota },
      'No se pudo guardar la respuesta.', resultadoDe)

/** Ronda 3 · «Deshacer: no era este pago» (owner y contador; nota obligatoria): la factura vuelve a «por banco» y el
 *  egreso vuelve a ofrecerse. La base lo exige también para la función de la 207 (trigger). */
export const deshacerPagoCandidato = (comprobante: string, nota: string) =>
  rpc('fe_servicio_pago_deshacer', { p_comprobante: comprobante, p_nota: nota }, 'No se pudo deshacer.', resultadoDe)

/** Monto sin IVA en colones por cuenta del P&L y origen, devengado por fecha de emisión (fechas «AAAA-MM-DD», hora CR). */
export const getGastosPorCuenta = (local: string | null, desde: string, hasta: string): Promise<Resultado<GastosPorCuenta>> =>
  rpc('fe_gastos_por_cuenta', { p_local: local, p_desde: desde, p_hasta: hasta }, 'No se pudieron leer los gastos por cuenta.', parsearGastos)

/** Cuentas activas del P&L (tabla con RLS: owner, contador y manager leen), para la hoja de «Es de servicios». */
export async function getCuentasActivas(): Promise<Resultado<{ id: string; nombre: string }[]>> {
  try {
    const { data, error } = await sb.from('pl_cuentas').select('id, nombre').eq('activo', true).order('orden').order('id')
    if (error) return { ok: false, error: 'No se pudieron leer las cuentas.' }
    return { ok: true, data: ((data ?? []) as { id: string; nombre: string }[]).map(c => ({ id: String(c.id), nombre: String(c.nombre) })) }
  } catch {
    return { ok: false, error: 'No se pudieron leer las cuentas.' }
  }
}
