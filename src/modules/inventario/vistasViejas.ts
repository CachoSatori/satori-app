// Links guardados a las pantallas de Inventario que salieron el 28-dic (el sistema anterior al conteo). Cada uno lleva a la
// pantalla que hoy hace ese trabajo. Los tres roles que entran a Inventario (owner, manager y contador) ven esos destinos.

export type PestanaInventario = 'fe' | 'cruce' | 'costos' | 'dashboard'

const COSTOS = '/inventario?vista=costos'
const CONTEOS = '/inventario?vista=dashboard'
export const VISTAS_VIEJAS: Readonly<Record<string, string>> = Object.freeze({
  revision: COSTOS,        // factura → producto
  ingredientes: COSTOS,    // «Productos», con su costo
  recetas: '/recetario',
  consumo: CONTEOS,        // «Consumo»
  foodcost: CONTEOS,       // el consumo real sale de los conteos
  movimientos: CONTEOS,    // «Stock»
})

export const rutaDeVistaVieja = (vista: string | null): string | null =>
  vista && Object.hasOwn(VISTAS_VIEJAS, vista) ? VISTAS_VIEJAS[vista] : null
