/**
 * Pestañas del Club por rol (rediseño del 24-dic, decisión 5 del dueño). Puro: sin React ni base.
 *  · Owner y manager: Resultados · Personas · Revisar · Promociones, y Ajustes solo el owner (es la configuración de los
 *    locales, que ya era solo suya). Nunca más de 5.
 *  · Cohortes, Ranking, Embudo, Campañas y Retos van en Resultados → «Más» hasta que el local llega a 200 socios activos.
 *    Desde ahí vuelven solas a la vista: las primeras, como vistas de Resultados; Retos, a Promociones. No se borró nada.
 *  · Cajero y contador: como siempre (Escanear y Miembros en modo caja · solo el Tablero, totales sin nombres).
 *  · Los enlaces viejos (`?vista=miembros`, `excepciones`, `reportes`…) llegan a la misma pantalla, ahora dentro de su pestaña.
 */
export type Vista = 'escanear' | 'resultados' | 'tablero' | 'reportes' | 'cohortes' | 'ranking' | 'embudo' | 'campanas' | 'retos'
  | 'miembros' | 'negocios' | 'excepciones' | 'promociones' | 'descuentos' | 'locales'
export type PestanaId = 'resultados' | 'personas' | 'revisar' | 'promociones' | 'ajustes'
export interface PestanaClub { id: PestanaId; etiqueta: string; vistas: Vista[]; soloOwner?: boolean }

/** Con menos socios activos que esto (en el local), Cohortes, Ranking, Embudo, Campañas y Retos todavía no dicen nada. */
export const SOCIOS_PARA_MAS = 200
export const llegoAlUmbral = (socios: number | null): boolean => socios !== null && socios >= SOCIOS_PARA_MAS

/** La primera vista de cada pestaña es la que abre. */
const PESTANAS: PestanaClub[] = [
  { id: 'resultados', etiqueta: 'Resultados', vistas: ['resultados', 'tablero', 'reportes', 'cohortes', 'ranking', 'embudo', 'campanas', 'retos'] },
  { id: 'personas', etiqueta: 'Personas', vistas: ['miembros', 'negocios'] },
  { id: 'revisar', etiqueta: 'Revisar', vistas: ['excepciones'] },
  { id: 'promociones', etiqueta: 'Promociones', vistas: ['promociones', 'descuentos'] },
  { id: 'ajustes', etiqueta: 'Ajustes', vistas: ['locales'], soloOwner: true },
]
/** Solo owner, como antes: campañas (grupo de control) y la configuración de los locales. */
const SOLO_OWNER: ReadonlySet<Vista> = new Set(['campanas', 'locales'])
const VISTAS_CAJERO: ReadonlySet<Vista> = new Set(['escanear', 'miembros'])

const gestiona = (rol: string | undefined) => rol === 'owner' || rol === 'manager'

export const pestanasDe = (rol: string | undefined): PestanaClub[] =>
  gestiona(rol) ? PESTANAS.filter(p => !p.soloOwner || rol === 'owner') : []
export const pestanaDe = (vista: Vista): PestanaId | null => PESTANAS.find(p => p.vistas.includes(vista))?.id ?? null

/** ¿Este rol puede abrir esta vista? (Quién ve los datos lo decide la base; esto es lo que muestra la pantalla.) */
export function puedeVer(rol: string | undefined, vista: Vista): boolean {
  if (rol === 'contador') return vista === 'tablero'
  if (rol === 'cajero') return VISTAS_CAJERO.has(vista)
  if (!gestiona(rol)) return vista === 'escanear'
  return vista === 'escanear' || (pestanaDe(vista) !== null && (rol === 'owner' || !SOLO_OWNER.has(vista)))
}

/** Los nombres nuevos de las pestañas también sirven en el enlace. */
const ALIAS: Record<string, Vista> = { personas: 'miembros', revisar: 'excepciones', ajustes: 'locales' }

/** Con qué abre el Club: lo pedido en `?vista=` si el rol lo ve; si no, lo primero de su rol. */
export function vistaInicial(rol: string | undefined, pedida: string | null): Vista {
  const v = pedida === null ? null : (ALIAS[pedida] ?? pedida) as Vista
  if (v !== null && puedeVer(rol, v)) return v
  return rol === 'contador' ? 'tablero' : gestiona(rol) ? 'resultados' : 'escanear'
}

export interface SubVista { vista: Vista; etiqueta: string }
/** Las que esperan en «Más» hasta los 200 socios activos. Campañas, solo el owner. */
export const vistasDeMas = (rol: string | undefined): SubVista[] => ([
  { vista: 'cohortes', etiqueta: 'Cohortes' }, { vista: 'ranking', etiqueta: 'Ranking' }, { vista: 'embudo', etiqueta: 'Embudo' },
  { vista: 'campanas', etiqueta: 'Campañas' }, { vista: 'retos', etiqueta: 'Retos' },
] as SubVista[]).filter(s => puedeVer(rol, s.vista))

/** Las vistas de una pestaña que agrupa varias (debajo de la barra). Vacío = no hace falta elegir. */
export function subVistas(rol: string | undefined, pestana: PestanaId | null, socios: number | null): SubVista[] {
  if (pestana === 'personas') return [{ vista: 'miembros', etiqueta: 'Miembros' }, { vista: 'negocios', etiqueta: 'Negocios' }]
  if (pestana === 'promociones') return [{ vista: 'promociones', etiqueta: 'Promociones' }, { vista: 'descuentos', etiqueta: 'Descuentos' }]
  if (pestana === 'resultados' && llegoAlUmbral(socios))
    return [{ vista: 'resultados', etiqueta: 'Resumen' }, ...vistasDeMas(rol).filter(s => s.vista !== 'retos')]
  return []
}
