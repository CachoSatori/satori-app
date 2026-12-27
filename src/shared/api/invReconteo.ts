// ── Reconteo a ciegas (mig 323) ─────────────────────────────────────────────────────────────────────────────────────
// Gerencia ve qué se pidió recontar, el número de antes y el de después. Pedirlo: conteoPedirReconteo (invConteo). El aparato recibe el
// pedido en la lista para contar, sin números. Contrato: invReconteo.contrato323.test.ts (lee la migración).
import { rpcCierre, type ResultadoCierre } from './invCierre'
import { parsearReconteos, type Reconteo } from '../../modules/inventario/conteo/reconteoLogica'
import type { Area } from '../../modules/inventario/conteo/conteoLogica'

export const reconteosLeer = (local: string, area: Area, fecha: string): Promise<ResultadoCierre<Reconteo[]>> =>
  rpcCierre('inv_conteo_reconteos', { p_local: local, p_area: area, p_fecha: fecha }, 'No se pudieron leer los reconteos.', parsearReconteos)
