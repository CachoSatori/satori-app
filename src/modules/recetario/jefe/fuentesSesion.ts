/**
 * Recetario · el jefe que entra con su usuario: de dónde leen «Recetas por revisar» y «Preguntas de gerencia», y cuántas le
 * quedan. Son los mismos renglones que en su tablet y la misma cuenta (lo guardado sin señal ya no cuenta como pendiente).
 */
import { jefeEnviar, jefeFichas, jefeGuardar } from '../../../shared/api/recetarioJefe'
import { jefePreguntas, jefeResponder } from '../../../shared/api/recetarioPreguntas'
import { contarPreguntas, type FuentePreguntas } from '../ingredientes/preguntasLogica'
import { leerLista, revsGuardadas, type Donde } from './almacenJefe'
import type { PuestoJefe } from './puestosJefe'
import type { FuenteJefe } from './RecetasRevisar'
import { cuantasQuedan } from './revisionLocal'

export const fuenteRecetas = (p: PuestoJefe, usuario: string): FuenteJefe => ({
  modo: 'sesion', quien: usuario, local: p.local,
  leer: area => jefeFichas({ credencial: null, local: p.local }, area, null),
  guardar: (area, _emp, id, receta, accion, cont, sobre) => jefeGuardar({ credencial: null, local: p.local }, area, null, id, receta, accion, cont, sobre),
  enviar: (area, _emp, id) => jefeEnviar({ credencial: null, local: p.local }, area, null, id),
})
export const fuentePreguntas = (p: PuestoJefe, usuario: string): FuentePreguntas => ({
  modo: 'sesion', quien: usuario, local: p.local,
  leer: area => jefePreguntas({ credencial: null, local: p.local }, area, null),
  responder: (area, _emp, id, r) => jefeResponder({ credencial: null, local: p.local }, area, null, id, r),
})

/** null = no se pudo leer (nunca cero). Sin señal se cuenta lo que quedó guardado en el aparato, si hay. */
export interface CuentaPuesto { revisar: number | null; preguntas: number | null }
export async function contarPuesto(p: PuestoJefe, usuario: string): Promise<CuentaPuesto> {
  const donde: Donde = { modo: 'sesion', quien: usuario, local: p.local, area: p.area }
  const recetas = async () => {
    const r = await jefeFichas({ credencial: null, local: p.local }, p.area, null)
    const fichas = r.ok ? r.data.fichas : r.red ? leerLista(donde)?.datos.fichas : null
    return fichas ? cuantasQuedan(fichas, revsGuardadas(donde)) : null
  }
  const [revisar, preguntas] = await Promise.all([
    recetas().catch(() => null),
    contarPreguntas(fuentePreguntas(p, usuario), p.area).then(r => (r.ok ? r.data : null)).catch(() => null),
  ])
  return { revisar, preguntas }
}
