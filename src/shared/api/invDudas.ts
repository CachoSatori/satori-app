// ── Dudas del conteo (mig 314) ──────────────────────────────────────────────────────────────────────────────────────
// La base decide qué es una duda, cuáles ve el jefe y en qué orden. Contrato: invDudas.contrato314.test.ts (lee la migración).
import { rpcCierre, type ResultadoCierre } from './invCierre'
import { parsearDudas, parsearDudasGerencia, type VerDudas, type VerDudasGerencia } from '../../modules/inventario/conteo/dudasLogica'
import type { RespuestaDuda, ResultadoRespuesta } from '../../modules/inventario/conteo/colaDudas'
import type { Area } from '../../modules/inventario/conteo/conteoLogica'

export const aparatoDudas = (credencial: string, area: Area, empleado: string, fecha: string): Promise<ResultadoCierre<VerDudas>> =>
  rpcCierre('inv_aparato_dudas', { p_credencial: credencial, p_area: area, p_empleado: empleado, p_fecha: fecha }, 'No se pudieron ver los avisos.', parsearDudas)

export async function aparatoDudaResponder(credencial: string, r: RespuestaDuda): Promise<ResultadoRespuesta> {
  const x = await rpcCierre('inv_aparato_duda_responder', { p_credencial: credencial, p_area: r.area, p_empleado: r.empleado, p_id: r.duda, p_huella: r.huella, p_causa: r.causa,
    p_cantidad: r.cantidad, p_otro_producto: r.otro?.id ?? null }, 'No se pudo guardar la respuesta.', d => (d as { ok?: unknown } | null)?.ok === true)
  if (x.ok) return x.data ? { tipo: 'ok' } : { tipo: 'cambio' }
  // aparato sin habilitar: espera, como la cola del conteo; al habilitarlo de nuevo sale sola
  if (x.red || /aparato no está habilitado:/i.test(x.error)) return { tipo: 'red' }
  return { tipo: 'rechazo', motivo: x.error }
}

export const dudasLeer = (local: string, area: Area, fecha: string): Promise<ResultadoCierre<VerDudasGerencia>> =>
  rpcCierre('inv_conteo_dudas', { p_local: local, p_area: area, p_fecha: fecha }, 'No se pudieron leer las dudas del conteo.', parsearDudasGerencia)
