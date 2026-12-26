// El nombre corto de cada base de comparación, para «▲ +2,4 % anterior». El nombre entero y las fechas, al tocar.
import type { BaseId } from './periodos'

export const CORTO_BASE: Readonly<Record<BaseId, string>> = {
  anteriorEquivalente: 'anterior', anioMismoDiaSemana: 'año pasado', anioMismasFechas: 'año pasado, mismas fechas',
}
