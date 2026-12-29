// Solo para las pruebas del Inicio: un paso de la fila de compras ya leído. `cosas`: cuántas por renglón (sin decirlo, cero).
import { renglonesDe, renglonInicio, type Hecho, type IdInicio, type Paso } from '../shared/fe/comprasInicio'

export function hechoDePrueba(paso: Paso, rol: string, cosas: Partial<Record<IdInicio, number>> = {}): Hecho {
  return {
    en: Date.now(), renglones: renglonesDe(rol, paso).map(id => renglonInicio(id, { listo: true, falla: null, partes: [{ n: cosas[id] ?? 0, uno: 'cosa', varios: 'cosas' }] })),
    ...(paso === 'ingesta' ? { ingesta: { texto: 'hace 5 min', alerta: false, ultima: 'hace 2 h' } } : {}),
  }
}
