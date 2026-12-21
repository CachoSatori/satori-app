// Recetario PR 5: lo que usa el renglón «📋 Recetas para publicar» del Inicio (separado del componente).
import { leerPropuestas, misLocales } from '../shared/api/recetarioPublicar'

export const RUTA_PARA_PUBLICAR = '/recetario?vista=publicar'
export const vePublicar = (rol: string) => rol === 'owner' || rol === 'contador'

export async function contarParaPublicar(): Promise<number | 'fallo'> {
  const ls = await misLocales()
  if (!ls) return 'fallo'
  const r = await Promise.all(ls.map(l => leerPropuestas(l, 'enviada')))
  if (r.some(x => !x.ok)) return 'fallo'
  return r.reduce((n, x) => n + (x.ok ? x.dato.propuestas.filter(p => p.estado === 'enviada').length : 0), 0)
}

