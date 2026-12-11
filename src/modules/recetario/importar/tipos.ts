/**
 * R3 recetas — tipos del importador de fichas técnicas (Drive → lote JSON → RPC `recetario_importar_lote`, mig. 248).
 * Spec: SPEC-recetario-interactivo §8 y SPEC-recetas-inventario-2026-12-10 (carril R, fila R3).
 *
 * El lote es el CONTRATO entre el lector (TS, puro) y la base (SQL). La base vuelve a validar todo lo que decide si
 * algo se publica: el lote no se cree a sí mismo.
 */
import type { UnidadReceta } from '../logica/unidades'

/** Una pestaña como filas × columnas con el valor crudo de cada celda (número, texto, fecha, booleano o vacío). */
export type Grilla = ReadonlyArray<ReadonlyArray<unknown>>

/** Área según la carpeta de Drive. */
export type AreaDrive = 'cocina' | 'barra'
/** Área de la 246. */
export type AreaReceta = 'cocina' | 'sushi' | 'barra'
export type TipoReceta = 'plato' | 'preparacion'
export type Carpeta = 'completas' | 'incompletas'

export type TipoDuda =
  | 'unidad_desconocida'        // unidad vacía o fuera de la tabla de R1: nunca se toma como «1» ni como «ud»
  | 'cantidad_invalida'         // vacía, cero, texto o fecha (una celda «1/2» que la planilla volvió fecha)
  | 'insumo_fuera_glosario'     // la línea no trae insumo del catálogo o el catálogo no lo tiene
  | 'unidad_incompatible'       // la línea está en otra familia que la base del insumo (hoja vs g)
  | 'subreceta_sin_ficha'       // la sub-receta referida no tiene ficha (entra «por completar»)
  | 'subreceta_no_preparacion'  // la línea apunta a un plato (combo): la 246 solo acepta preparaciones
  | 'ciclo'                     // A usa B y B usa A
  | 'profundidad'               // más de 4 niveles de sub-receta
  | 'rinde_dudoso'              // rinde sin número o en una unidad que no costea
  | 'alergeno_desconocido'      // casilla marcada que no es de la lista cerrada
  | 'glosario_base_distinta'    // el mismo insumo con dos unidades base distintas
  | 'sin_ingredientes'
  | 'tipo_desconocido'

export interface Duda {
  tipo: TipoDuda
  /** Orden de la línea (0, 1, …) si la duda es de una línea. */
  linea?: number
  detalle: string
}

export interface LineaLote {
  orden: number
  /** Texto de la ficha («Ingrediente / Especificación»). */
  texto: string
  /** Nombre del insumo en el glosario, o null si es sub-receta o no se resolvió. */
  insumo: string | null
  /** `id_origen` de la sub-receta, o null. */
  sub: string | null
  cantidad: number | null
  unidad: UnidadReceta | null
  /** false = tiene una duda: no entra en el borrador (queda en la fuente de la importación). */
  valida: boolean
  /** De dónde salió la cantidad: la ficha o el recetario de cócteles (que manda cuando difieren). */
  fuente: 'ficha' | 'recetario_cocteles'
}

export interface PasoLote { texto: string; minutos?: number }

export interface CabeceraLote {
  rinde_cantidad: number | null
  rinde_unidad: UnidadReceta | null
  porcion_texto: string | null
  presentacion: string | null
  decoracion: string | null
  notas: string | null
  pasos: PasoLote[]
  pcc: { texto: string }[]
  /** null = «por confirmar» (D7). Solo se declara si la ficha dice «Alérgenos revisados = Sí». */
  alergenos: string[] | null
}

export interface FichaLote {
  /** Id del archivo de Drive (o `ref:<area>:<clave>` para una sub-receta referida sin ficha). */
  id_origen: string
  area: AreaReceta
  tipo: TipoReceta
  nombre: string
  categoria: string | null
  /** true = sub-receta que otra ficha nombra y no tiene archivo propio (D10): entra vacía, «por completar». */
  referida: boolean
  /** `id_origen` de sub-recetas referidas (de corridas anteriores) que esta ficha viene a reemplazar: la base las adopta. */
  reemplaza: string[]
  carpeta: Carpeta | null
  /** Lo que dice la ficha en su control (celda «Estado»). */
  estado_fuente: string | null
  alergenos_revisados: boolean
  cabecera: CabeceraLote
  lineas: LineaLote[]
  dudas: Duda[]
  /** completa = carpeta Completas + «Completa» + alérgenos revisados + sin dudas. Lo demás, «por completar». */
  estado: 'completa' | 'por_completar'
}

export interface InsumoLote { nombre: string; unidad_base: 'g' | 'ml' | 'ud' }

export interface Lote {
  formato: 'satori-fichas-2027/v1'
  glosario: InsumoLote[]
  fichas: FichaLote[]
  dudas_glosario: Duda[]
  /** Conteos de la fuente para controlar que no se pierda ninguna ficha. */
  conteo: { archivos: number; tablero: number | null; fichas: number; referidas: number }
}
