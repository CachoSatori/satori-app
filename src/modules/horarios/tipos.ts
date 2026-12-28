// Horarios (mig 324): lo que devuelven las funciones de la base. Horas «HH:MM» y días «YYYY-MM-DD», siempre de Costa Rica.
export type Temporada = 'alta' | 'media' | 'baja'
export type Area = 'salon' | 'barra' | 'caja' | 'manager'
export type TipoTurno = 'normal' | 'refuerzo' | 'on_call' | 'prueba'

export interface Puesto { id: string; area: Area; nombre: string; orden: number; activo?: boolean }

export interface Turno {
  id: string
  /** El día en que ABRE el turno, aunque termine después de medianoche (salida <= entrada). */
  dia: string
  puesto_id: string
  entrada: string
  salida: string
  tipo: TipoTurno
  plaza: number
  /** null = sin cubrir. */
  empleado_id: string | null
  version?: number | null
  /** Quién lo tocó por última vez (gerencia). */
  por?: string | null
  /** Estaba asignado a alguien que ya no está activo. */
  era?: string | null
}

export interface Persona {
  id: string; nombre: string; rol?: string; activo?: boolean; de_otro_local?: boolean
  /** ¿Se marcaron a mano sus puestos? Si no, valen los de su rol. */
  marcados?: boolean
  puestos?: string[]
}

/** Un turno de alguien de esta semana en otra semana u otro local. */
export interface TurnoFuera { empleado_id: string; dia: string; entrada: string; salida: string; tipo: TipoTurno; area: Area; otro_local: boolean }

export interface FotoTurno { dia: string; puesto: string; entrada: string; salida: string; tipo: TipoTurno; empleado: string | null }
export interface Cambio {
  accion: 'publicar' | 'cambiar' | 'agregar' | 'quitar'
  antes: FotoTurno | null; despues: FotoTurno | null; avisos: { nombre: string; regla: 'turnos' | 'dobles'; valor: number; max: number }[] | null
  motivo: string | null; por: string | null; en: string
}

export interface CabezaSemana {
  estado: 'borrador' | 'publicada'; temporada?: Temporada; revision?: number
  publicada_en: string | null; cambiada_en: string | null; publicada_por?: string | null
}

export interface Vista {
  local: string; lunes: string; hoy: string
  acceso: 'edita' | 'lee' | 'personal'
  semana: CabezaSemana | null
  turnos: Turno[]; puestos: Puesto[]; personas: Persona[]
  limites?: Limites; dotacion?: { puesto_id: string; manana: boolean; dias: number[] }[]; fuera?: TurnoFuera[]; anterior?: { lunes: string } | null; cambios?: Cambio[]
}
export interface Limites { max_turnos: number; max_dobles: number }

export interface Vaciado { nombre: string | null; por: 'baja' | 'otro_local' | 'se_pisa' | 'puesto'; dia: string; puesto: string; entrada: string; salida: string }

/** Un cambio sobre una celda, como viaja a `hor_editar`. */
export interface Op {
  op: string
  /** El pedido propio anterior sobre la misma celda (por si se perdió su respuesta). */
  tras: string | null
  turno: string
  /** La versión que se vio; null = turno nuevo. */
  base: number | null
  accion: 'guardar' | 'quitar'
  dia?: string; puesto_id?: string; entrada?: string; salida?: string; tipo?: TipoTurno; plaza?: number; empleado_id?: string | null
}
export interface ResultadoOp { op: string; turno: string; estado: 'ok' | 'ya' | 'choque' | 'frena'; por: 'se_pisa' | 'no_vale' | 'puesto' | 'datos' | null }

export interface FilaPlantilla { puesto_id: string; entrada: string; salida: string; tipo: TipoTurno; cantidades: number[] }
export interface Plantilla extends Limites { version: number; turnos: FilaPlantilla[] }
export interface Ajustes {
  local: string; acceso: 'edita' | 'lee'
  puestos: Puesto[]; plantillas: Partial<Record<Temporada, Plantilla>>; personas: Persona[]; de_otros: { id: string; nombre: string }[]
}

/** Porcentaje de la venta del día por hora. Clave: día ISO (1 lunes … 7 domingo) → hora → %. Nunca colones. */
export interface Curva { semanas: number; dias: Record<string, Record<string, number>> }
