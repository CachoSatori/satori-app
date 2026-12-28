// Lo que contestan las funciones per_* (mig 327). Lo que el encargado no puede ver NO viene: por eso es opcional.
export type Acceso = 'todo' | 'encargado'
export type Relacion = 'planilla' | 'servicios' | 'socio'

/** De quien se fue: su cuenta sigue activa, está deshabilitada, o no hay ninguna vinculada. null = todavía trabaja, o quien mira es el encargado. */
export type AccesoApp = 'si' | 'no' | 'no_se' | null

export interface PersonaLista {
  ficha: string | null; /** Es la de quien mira. */ es_mia: boolean; empleado: string; nombre: string; rol: string; roles: string[]
  activa: boolean; ingreso: string | null; salida: string | null; faltan: string[]; acceso_app: AccesoApp; /** Pedida o ya confirmada (`programada`): hasta el último día inclusive, y hasta que alguien la cierre, sigue activa. */ baja: { id: string; estado: 'pedida' | 'programada'; salida: string } | null
}
export interface Lista { local: string; acceso: Acceso; hoy: string; personas: PersonaLista[] }

export interface Contrato {
  ingreso: string; salida: string | null
  salida_motivo?: string | null; relacion?: Relacion | null; aviso_seguro_en?: string | null; aviso_caja_en?: string | null
}
export interface Tarifa { n: number; por_hora: number | null; fijo: number | null; desde: string; puesto: string | null; rige: boolean; por: string | null; en: string }
export interface Minimo { por_mes: number; decreto: string; desde: string }
export interface Cuenta { id: string; banco: string; cuenta: string; titular: string; estado: 'por_confirmar' | 'confirmada'; /** La cargó esta sesión: la confirma otra persona. */ la_cargue: boolean; por: string | null; en: string }
export interface FilaEmpleado { id: string; nombre: string; rol: string; activo: boolean; principal?: boolean; otro_local?: string | null }
export interface Cambio { accion: string; detalle: Record<string, unknown>; motivo: string | null; por: string | null; en: string }

/** Al encargado, de una baja que no pidió, le llega solo la fecha; el motivo, solo si lo escribió él; y de la suya, nada (`baja` = null). */
export interface BajaPedida { id: string; estado: 'pedida' | 'programada' | 'rechazada'; salida: string; mia: boolean; motivo?: string | null; por?: string | null; en?: string; confirmada_por?: string | null; respuesta?: string | null; resuelta_por?: string | null; resuelta_en?: string | null }

export interface FichaPersona {
  id: string; local: string; acceso: Acceso; version: number; hoy: string; nombre: string; rol: string; es_mia: boolean; faltan: string[]
  empleados: FilaEmpleado[]; puestos: { id: string; nombre: string }[]
  telefono: string | null; emergencia_nombre: string | null; emergencia_telefono: string | null
  contratos: Contrato[]; tarifas: Tarifa[]; minimo: Minimo | null; baja: BajaPedida | null
  // solo dueño y contador
  acceso_app?: AccesoApp; nombre_completo?: string | null; documento?: string | null; documento_vence?: string | null; nacimiento?: string | null; documento_visto_en?: string | null
  banco?: Cuenta[]; sumables?: FilaEmpleado[]; cambios?: Cambio[]
}
/** El documento o el teléfono ya están en otra ficha. Sin nombre: es de un local que esta sesión no ve. */
export interface Misma { por: 'documento' | 'telefono'; ficha: string | null; nombre: string | null; activa: boolean | null }
export type FichaOMisma = FichaPersona | { misma: Misma }

export interface MinimoCargado { rol: string; decreto: string; por_mes: number; desde: string; por: string | null }
export interface Minimos { local: string; hoy: string; minimos: MinimoCargado[] }
