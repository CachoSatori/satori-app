// Recetario PR 4 · ¿de qué (local, área) es jefe vigente quien entró con usuario? Lo decide la base (292, 42501 si no).
import { misLocales } from '../../../shared/api/invConteo'
import { jefeFichas } from '../../../shared/api/recetarioJefe'
import type { AreaJefe } from './jefeLogica'

export interface PuestoJefe { local: string; nombreLocal: string; area: AreaJefe }

/** ¿De qué (local, área) es jefe vigente quien entró? Vacío si de ninguno. */
export async function buscarPuestosJefe(): Promise<PuestoJefe[]> {
  const l = await misLocales()
  if (!l.ok) return []
  const out: PuestoJefe[] = []
  for (const loc of l.data) for (const area of ['cocina', 'barra'] as const) {
    const r = await jefeFichas({ credencial: null, local: loc.id }, area, null)
    if (r.ok && r.data.fichas !== null) out.push({ local: loc.id, nombreLocal: loc.nombre, area })
  }
  return out
}

