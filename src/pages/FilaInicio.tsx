/**
 * E5: una tarjeta secundaria del Inicio como fila de un renglón, del mismo alto mientras se lee, con cero, con contenido o
 * con error: al llegar el dato no se corre nada. Con contenido, tocarla abre ahí mismo la tarjeta entera, con sus acciones.
 * Con error, tocarla reintenta. La tarjeta (`children`) está siempre montada, porque es la que lee; cerrada, no se ve.
 */
import { useId, useState, type ReactNode } from 'react'

export interface ResumenTarjeta {
  estado: 'cargando' | 'fallo' | 'nada' | 'hay'
  /** Lo que dice la fila con contenido: «12», «50+», «2 ya saludados». */
  texto?: string
  /** Lo que la tarjeta pinta en rojo también va en rojo acá. */
  rojo?: boolean
}
/** Cómo avisa cada tarjeta. Con valores sueltos, para que sirvan de dependencia de un efecto. */
export type AvisarTarjeta = (estado: ResumenTarjeta['estado'], texto?: string, rojo?: boolean) => void

export function FilaInicio({ id, titulo, resumen, onReintentar, children }: {
  id: string; titulo: string; resumen: ResumenTarjeta; onReintentar: () => void; children: ReactNode
}) {
  const panel = useId()
  const [tocada, setTocada] = useState(false)
  const { estado, texto, rojo } = resumen
  const abierta = tocada && estado === 'hay'
  const nombre = <span className="inicio-fila-titulo">{titulo}</span>
  return (
    <div className="inicio-fila" data-fila={id} data-estado={estado}>
      {estado === 'hay' ? (
        <button type="button" className="inicio-fila-linea" aria-expanded={abierta} aria-controls={panel} onClick={() => setTocada(!abierta)}>
          {nombre}
          <span className="inicio-fila-dato" data-rojo={rojo ? 'si' : 'no'}>{texto}</span>
          <span className="inicio-pendiente-ir" aria-hidden="true">›</span>
        </button>
      ) : estado === 'fallo' ? (
        <button type="button" className="inicio-fila-linea" onClick={onReintentar}>
          {nombre}
          <span className="pildora pildora-pendiente">sin comprobar</span>
          <span className="inicio-fila-reintentar">Reintentar</span>
        </button>
      ) : (
        <div className="inicio-fila-linea">
          {nombre}
          <span className="inicio-fila-vacia">{estado === 'cargando' ? 'revisando…' : 'nada'}</span>
        </div>
      )}
      <div id={panel} className="inicio-fila-panel" hidden={!abierta}>{children}</div>
    </div>
  )
}
