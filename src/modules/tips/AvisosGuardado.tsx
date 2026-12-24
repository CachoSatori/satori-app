// Lo que todavía no quedó guardado del turno abierto, dicho al lado de lo que falta (E10). Solo presentación.
import type { FilaTurno, PozoTurno } from '../../shared/api/tipsFilas'
import { formatCRC, ROL_NAMES } from '../../shared/utils/tipCalculations'
import type { UserRole } from '../../shared/types/database'
import { Aviso, Boton } from '../../shared/ui/estandar'
import { CAMPOS_POZO, NOMBRE_POZO } from './guardadoTurno'

export type AvisoFila =
  | { tipo: 'fallo'; motivo: string }
  | { tipo: 'choque'; servidor: FilaTurno | null }
  | { tipo: 'cola' }
  | { tipo: 'rechazada' }
export type AvisoPozo = { tipo: 'fallo'; motivo: string } | { tipo: 'choque'; servidor: PozoTurno }

const textoFila = (f: FilaTurno | null) => !f ? 'la desmarcó'
  : `guardó ${f.hours} h${f.crc ? ` · ${formatCRC(f.crc)}` : ''}${f.usd ? ` · $${f.usd}` : ''}${f.covered ? ` · cubre ${ROL_NAMES[f.covered as UserRole] ?? f.covered}` : ''}`

interface Acciones { onReintentar: () => void; onUsarOtro: () => void; onDejarMio: () => void }

const Elegir = ({ onUsarOtro, onDejarMio }: Acciones) => (
  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
    <Boton onClick={onUsarOtro}>Usar lo del otro</Boton>
    <Boton onClick={onDejarMio}>Dejar lo mío</Boton>
  </div>
)

export function AvisoDeFila({ nombre, aviso, sinHoras, ...a }: { nombre: string; aviso?: AvisoFila; sinHoras: boolean } & Acciones) {
  if (!aviso && !sinHoras) return null
  return (
    <div className="est" style={{ background: 'transparent', padding: '4px 0 8px' }} data-testid={`aviso-fila-${nombre}`}>
      {aviso?.tipo === 'choque' ? (
        <Aviso tipo="error" titulo={`Otro aparato cambió a ${nombre}:`}>
          {textoFila(aviso.servidor)}. Lo que se ve acá no se guardó.<Elegir {...a} />
        </Aviso>
      ) : aviso?.tipo === 'fallo' ? (
        <Aviso tipo="error" titulo={`No se guardó a ${nombre}:`}>
          {aviso.motivo}<div style={{ marginTop: 8 }}><Boton onClick={a.onReintentar}>Reintentar</Boton></div>
        </Aviso>
      ) : aviso?.tipo === 'rechazada' ? (
        <Aviso tipo="atencion" titulo={`El servidor rechazó un cambio de ${nombre}.`}>Resolvelo en el aviso rojo de abajo, «Ver detalle».</Aviso>
      ) : aviso?.tipo === 'cola' ? (
        <Aviso tipo="atencion" titulo="Esperando señal.">Se guarda solo cuando vuelva la conexión.</Aviso>
      ) : (
        <Aviso tipo="atencion" titulo="Falta cargar las horas.">Hasta entonces {nombre} no queda en el turno.</Aviso>
      )}
    </div>
  )
}

export function AvisoDePozo({ aviso, local, ...a }: { aviso: AvisoPozo | null; local: PozoTurno } & Acciones) {
  if (!aviso) return null
  return (
    <div className="est" style={{ background: 'transparent', padding: '4px 0 8px' }} data-testid="aviso-pozo">
      {aviso.tipo === 'choque' ? (
        <Aviso tipo="error" titulo="Otro aparato cambió el pozo:">
          {CAMPOS_POZO.filter(k => local[k] !== aviso.servidor[k]).map(k => `«${NOMBRE_POZO[k]}» ${aviso.servidor[k].toLocaleString('es-CR')}`).join(' · ')}.
          {' '}Lo que se ve acá no se guardó.<Elegir {...a} />
        </Aviso>
      ) : (
        <Aviso tipo="error" titulo="No se guardó el pozo:">
          {aviso.motivo}<div style={{ marginTop: 8 }}><Boton onClick={a.onReintentar}>Reintentar</Boton></div>
        </Aviso>
      )}
    </div>
  )
}
