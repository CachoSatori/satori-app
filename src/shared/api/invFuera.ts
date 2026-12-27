// ── Comida del personal y cortesías (mig 326) ───────────────────────────────────────────────────────────────────────
// La base valida la tablet, el jefe, el área, el local, la ficha y el plazo, y calcula el costo (solo para gerencia).
// Contrato: invFuera.contrato326.test.ts (lee la migración).
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { clasificarError } from '../../modules/inventario/conteo/colaConteo'
import type { Area } from '../../modules/inventario/conteo/conteoLogica'
import type { ItemFuera, ResultadoFuera } from '../../modules/inventario/conteo/colaFuera'
import type { FuenteFuera } from '../../modules/inventario/conteo/useFuera'
import { parsearCosto, type CostoFuera } from '../../modules/inventario/conteo/fueraLogica'

const sb = supabase as unknown as SupabaseClient
type Mal = { ok: false; error: string; red?: boolean; falta?: boolean; credencial?: boolean }
const SIN_SENAL = 'Sin señal: probá de nuevo en un rato.'
async function rpc(fn: string, args: Record<string, unknown>, porDefecto: string): Promise<{ ok: true; data: unknown } | Mal> {
  try {
    const { data, error } = await sb.rpc(fn, args)
    if (!error) return { ok: true, data }
    if (error.code === 'PGRST202' || error.code === '42883') return { ok: false, falta: true, error: 'Esta función todavía no está en la base: avisá al dueño.' }
    if (!error.code || clasificarError(error).tipo === 'red') return { ok: false, red: true, error: SIN_SENAL }      // sin código contestó la puerta, no la base: pudo guardarla
    const m = error.message ?? ''
    const propio = ['42501', '22023', '23505', '54000', 'P0001'].includes(error.code) && m
    return { ok: false, credencial: error.code === '42501' && /aparato no está habilitado/i.test(m), error: propio ? m.charAt(0).toUpperCase() + m.slice(1) + (/[.:!?]$/.test(m) ? '' : '.') : porDefecto }
  } catch { return { ok: false, red: true, error: SIN_SENAL } }
}
/** Sin la 326 en la base todavía: espera, no se pierde. */
const resultado = (r: { ok: true } | Mal): ResultadoFuera => (r.ok ? { tipo: 'ok' } : r.red || r.falta ? { tipo: 'red' } : { tipo: 'rechazo', motivo: r.error, credencial: r.credencial })

/** `quien`: la credencial de la tablet, o el local con la sesión de gerencia. */
type Quien = { credencial: string } | { local: string }
const de = (q: Quien) => ('credencial' in q ? { p_credencial: q.credencial } : { p_credencial: null, p_local: q.local })

function fuente(q: Quien): Pick<FuenteFuera, 'leer' | 'anotar' | 'anular' | 'comidaNueva'> {
  return {
    leer: (area, empleado) => rpc('inv_fuera_venta_jefe', { ...de(q), p_area: area, p_empleado: empleado }, 'No se pudo leer lo anotado.'),
    anotar: async (x: ItemFuera, reloj: Date) => resultado(await rpc('inv_fuera_venta_anotar', { ...de(q), p_area: x.area, p_empleado: x.empleado, p_fila: {
      id: x.id, motivo: x.motivo, receta_id: x.receta, producto_id: x.producto, cantidad: x.cantidad, unidad: x.unidad, por_que: x.porQue, nota: x.nota, factura: x.factura, codigo: x.codigo, dia: x.dia, anoche: x.anoche === true, corrige: x.corrige ?? null, anotada_en: x.anotada_en, reloj: reloj.toISOString() } }, 'La base no la aceptó.')),
    anular: async (area: Area, empleado: string | null, id: string) => resultado(await rpc('inv_fuera_venta_anular', { ...de(q), p_area: area, p_empleado: empleado, p_id: id }, 'No se pudo anular.')),
    comidaNueva: async (area, empleado, id, nombre) => {
      const r = await rpc('inv_fuera_venta_comida_nueva', { ...de(q), p_area: area, p_empleado: empleado, p_id: id, p_nombre: nombre }, 'No se pudo crear la comida.')
      return r.ok ? { ok: true, id, nombre: String((r.data as { nombre?: unknown } | null)?.nombre ?? nombre) } : { ok: false, error: r.red ? 'Para crear una comida nueva hace falta señal.' : r.error }
    },
  }
}
export const fueraAparato = (credencial: string, local: string, areas: readonly Area[]): FuenteFuera => ({ modo: 'aparato', local, areas, ...fuente({ credencial }) })
export const fueraGerencia = (local: string, areas: readonly Area[]): FuenteFuera => ({ modo: 'gerencia', local, areas, ...fuente({ local }) })

/** Los tres renglones con su costo. `hasta` no entra. */
export async function fueraCosto(local: string, desde: string, hasta: string): Promise<{ ok: true; data: CostoFuera } | Mal> {
  const r = await rpc('inv_fuera_venta_costo', { p_local: local, p_desde: desde, p_hasta: hasta }, 'No se pudieron leer las cortesías y la comida del personal.')
  return r.ok ? { ok: true, data: parsearCosto(r.data) } : r
}
