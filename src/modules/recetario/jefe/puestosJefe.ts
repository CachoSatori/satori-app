// Recetario PR 4 · ¿de qué (local, área) es jefe vigente quien entró con usuario? Lo decide la base (292, 42501 si no).
import { misLocales } from '../../../shared/api/invConteo'
import { jefeFichas } from '../../../shared/api/recetarioJefe'
import { guardarPuestos, leerPuestos } from './almacenJefe'
import type { AreaJefe } from './jefeLogica'

export interface PuestoJefe { local: string; nombreLocal: string; area: AreaJefe }

/** Los de la última vez en este aparato; null = nunca se supo. Para dibujar ya lo del jefe, antes de que conteste la base. */
export const puestosGuardados = (usuario: string): PuestoJefe[] | null => { const p = leerPuestos(usuario); return Array.isArray(p) ? p as PuestoJefe[] : null }
const guardados = (usuario: string): PuestoJefe[] => puestosGuardados(usuario) ?? []

/** ¿De qué (local, área) es jefe vigente quien entró? Vacío si de ninguno. Sin señal: los de la última vez (llega a lo guardado). */
export async function buscarPuestosJefe(usuario: string): Promise<PuestoJefe[]> {
  const l = await misLocales()
  if (!l.ok) return l.code === '42501' ? [] : guardados(usuario)
  const out: PuestoJefe[] = []
  for (const loc of l.data) for (const area of ['cocina', 'barra'] as const) {
    const r = await jefeFichas({ credencial: null, local: loc.id }, area, null)
    if (!r.ok && r.red) return guardados(usuario)
    if (r.ok && r.data.fichas !== null) out.push({ local: loc.id, nombreLocal: loc.nombre, area })
  }
  guardarPuestos(usuario, out)
  return out
}
