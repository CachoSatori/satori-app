// ── Merma (mig 316) ─────────────────────────────────────────────────────────────────────────────────────────────────
// La base valida la tablet, el área, el local, la persona, el producto y el plazo. Contrato: invMermas.contrato316.test.ts (lee la migración).
import { rpcCierre, type ResultadoCierre } from './invCierre'
import { parsearMermaHoy, parsearMermasGerencia, type MermaGerencia, type MermaHoy } from '../../modules/inventario/conteo/mermaLogica'
import type { Fallo, ItemMerma, MandarMermas, ResultadoAnular } from '../../modules/inventario/conteo/colaMerma'
import type { Area } from '../../modules/inventario/conteo/conteoLogica'

export const aparatoMermaHoy = (credencial: string, area: Area): Promise<ResultadoCierre<MermaHoy>> =>
  rpcCierre('inv_aparato_merma_hoy', { p_credencial: credencial, p_area: area }, 'No se pudo leer lo anotado hoy.', parsearMermaHoy)

/** Un error de la base → qué hace la cola. Tablet sin habilitar (o sin esta área): espera, y sale al habilitarla. Base sin la 316 todavía: espera. */
function fallo(x: Extract<ResultadoCierre<unknown>, { ok: false }>): Fallo {
  if (x.red || x.falta || x.sinCodigo) return { tipo: 'red' }      // sin código contestó la puerta, no la base: pudo guardarla. Se reintenta con el mismo id
  return { tipo: 'rechazo', motivo: x.error, credencial: /aparato no está habilitado/i.test(x.error) }
}
export const aparatoMermaAnotar = async (credencial: string, x: ItemMerma, reloj: Date): ReturnType<MandarMermas['anotar']> => {
  const r = await rpcCierre('inv_aparato_merma_anotar', { p_credencial: credencial, p_area: x.area, p_merma: { id: x.id, empleado_id: x.empleado, producto_id: x.producto, cantidad: x.tecleado, unidad: x.unidad,
    en_kilos: x.enKilos, motivo: x.motivo, nota: x.nota, anotada_en: x.anotada_en, reloj_aparato: reloj.toISOString() } }, 'La base no aceptó la merma.', d => d as { cantidad?: unknown; momento?: unknown } | null)
  return r.ok ? { tipo: 'ok', cantidad: Number(r.data?.cantidad ?? x.cantidad), momento: String(r.data?.momento ?? x.anotada_en) } : fallo(r)
}
export const aparatoMermaAnular = async (credencial: string, ...[area, empleado, id, motivo]: Parameters<MandarMermas['anular']>): Promise<ResultadoAnular> => {
  const r = await rpcCierre('inv_aparato_merma_anular', { p_credencial: credencial, p_area: area, p_empleado: empleado, p_id: id, p_motivo: motivo }, 'No se pudo anular.', () => true)
  if (!r.ok && !r.red && !r.falta && /no es de este local y área/i.test(r.error)) return { tipo: 'no_esta' }
  return r.ok ? { tipo: 'ok' } : fallo(r)
}

export const mermasLeer = (local: string, area: Area, desde: string, hasta: string): Promise<ResultadoCierre<MermaGerencia[]>> =>
  rpcCierre('inv_mermas', { p_local: local, p_area: area, p_desde: desde, p_hasta: hasta }, 'No se pudo leer la merma.', parsearMermasGerencia)
