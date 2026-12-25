// (mig 317) Por qué no se cambió un pago a proveedor y qué hacer. Lo dibuja CashModule: tiene que sobrevivir al refresco.
// Si al anterior ya lo pagaron y quedó vivo el pago nuevo, ofrece rechazarlo ahí mismo: si no, se paga dos veces.
import { useState } from 'react'
import { resolverPendiente } from '../../shared/api/cash'
import { useManagerOverride } from '../../shared/ManagerOverride'
import { Aviso, Boton } from '../../shared/ui/estandar'
import { textoProblema } from './resultadoPago'

/** `sobra` = id del pago nuevo que quedó cargado aparte. */
export interface AvisoDePago { texto: string; sobra?: string }

export default function AvisoPago({ aviso, onCerrar, onRefresh }: { aviso: AvisoDePago; onCerrar: () => void; onRefresh: () => void }) {
  const requireManager = useManagerOverride()
  const [estado, setEstado] = useState<{ fase: 'ofrece' | 'trabaja' | 'listo'; dice?: string }>({ fase: 'ofrece' })
  const rechazar = async () => {
    if (!aviso.sobra || !(await requireManager()).ok) return   // la misma autorización que en Pendientes
    setEstado({ fase: 'trabaja' })
    // Solo si sigue pendiente (la regla de siempre): si ya lo pagaron, no lo toca.
    const res = await resolverPendiente(aviso.sobra, { status: 'rechazado' })
    if (res.estado === 'hecho' || (res.estado === 'ya_resuelto' && res.quedo === 'rechazado')) setEstado({ fase: 'listo' })
    else setEstado({ fase: 'ofrece', dice: res.estado === 'ya_resuelto' && res.quedo === 'aprobado'
      ? 'Ese pago nuevo ya figura pagado: no se rechazó. Revisá los dos en Caja → Movimientos y borrá con «×» el que sobra.'
      : textoProblema('rechazar', { row: null, res }, false).replace('Con «Reintentar» no', 'Si lo volvés a tocar, no') })
    onRefresh()
  }
  const corte = aviso.texto.indexOf('. ') + 1
  return (
    <div className="cd-modal-overlay">
      <div className="cd-modal est" role="dialog" aria-modal="true" aria-label="Pago a proveedor">
        <div className="cd-modal-title">Pago a proveedor</div>
        {estado.fase === 'listo'
          ? <Aviso tipo="hecho" titulo="El pago nuevo quedó rechazado.">Queda solo el que ya estaba pagado.</Aviso>
          : <Aviso tipo="atencion" titulo={aviso.texto.slice(0, corte)}>{aviso.texto.slice(corte + 1)}</Aviso>}
        {estado.dice && <p role="alert">{estado.dice}</p>}
        <div className="cd-modal-actions">
          {aviso.sobra && estado.fase !== 'listo' && (
            <Boton onClick={() => { void rechazar() }} disabled={estado.fase === 'trabaja'}>{estado.fase === 'trabaja' ? 'Rechazando…' : 'Rechazar el pago nuevo'}</Boton>
          )}
          <button className="tips-btn-ghost" onClick={onCerrar} disabled={estado.fase === 'trabaja'}>Cerrar</button>
        </div>
      </div>
    </div>
  )
}
