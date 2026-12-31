// Personal · el 10 % de servicio (mig 351). La cuenta la hace la base; acá solo se pide. Contrato: personalServicio.contrato351.test.ts.
import { rpc } from './personal'
import type { Participacion, Prueba, ReglaServicio, VistaServicio } from '../../modules/personal/diez'

const NO = 'No se pudo guardar. No cambió nada: probá de nuevo.'

export const leerRegla = (local: string) => rpc<ReglaServicio>('per_servicio_regla', { p_local: local }, 'No se pudo leer la regla del 10 %.')
/** `version` es la que se leyó: si otra persona cambió algo en el medio, la base frena. */
export const guardarRegla = (local: string, version: number, desde: string) =>
  rpc<ReglaServicio>('per_servicio_regla_guardar', { p_local: local, p_version: version, p_desde: desde }, NO)
export const guardarParticipan = (local: string, version: number, desde: string, participan: Participacion[]) =>
  rpc<ReglaServicio>('per_servicio_participa_guardar', { p_local: local, p_version: version, p_desde: desde, p_participan: participan }, NO)
/** La vista previa: no guarda nada. */
export const verReparto = (local: string, desde: string, hasta: string, prueba: Prueba | null) =>
  rpc<VistaServicio>('per_servicio_vista', { p_local: local, p_desde: desde, p_hasta: hasta, p_prueba: prueba }, 'No se pudo calcular.')
