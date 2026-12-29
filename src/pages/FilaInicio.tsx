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
  /** Lo que se agrega a «nada»: «cuenta de las 9:05». */
  nota?: string
  /** Segunda línea, más chica. Definida (aunque vacía), la fila la reserva desde el arranque: no crece al llegar el dato. */
  sub?: string
  /** Esa línea avisa algo que no anda: va en rojo (y ahí se dice «sin comprobar», sin la píldora, que en el teléfono no entra). */
  subMal?: boolean
  /** Con «nada» también se puede abrir: adentro hay caminos que sirven igual. */
  abrible?: boolean
  /** Una parte se leyó y otra no: se muestra lo leído y se dice «sin comprobar». */
  incompleta?: boolean
}
/** Cómo avisa cada tarjeta. Con valores sueltos, para que sirvan de dependencia de un efecto. */
export type AvisarTarjeta = (estado: ResumenTarjeta['estado'], texto?: string) => void

export function FilaInicio({ id, titulo, resumen, onReintentar, children }: {
  id: string; titulo: string; resumen: ResumenTarjeta; onReintentar: () => void; children: ReactNode
}) {
  const panel = useId()
  const [tocada, setTocada] = useState(false)
  const { estado, texto, nota, sub, subMal, abrible, incompleta } = resumen
  const abre = estado === 'hay' || (estado === 'nada' && !!abrible)
  const abierta = tocada && abre
  const nombre = <span className="inicio-fila-titulo">{titulo}{sub !== undefined && <small className="inicio-fila-sub" data-mal={subMal || undefined}>{sub || '\u00a0'}</small>}</span>
  const linea = sub === undefined ? 'inicio-fila-linea' : 'inicio-fila-linea inicio-fila-doble'
  return (
    <div className="inicio-fila" data-fila={id} data-estado={estado}>
      {abre ? (
        <button type="button" className={linea} aria-expanded={abierta} aria-controls={panel} onClick={() => setTocada(!abierta)}>
          {nombre}
          {incompleta && sub === undefined && <span className="pildora pildora-pendiente">sin comprobar</span>}
          {estado === 'hay' ? <span className="inicio-fila-dato">{texto}</span> : <span className="inicio-fila-vacia">nada</span>}
          <span className="inicio-pendiente-ir" aria-hidden="true">›</span>
        </button>
      ) : estado === 'fallo' ? (
        <button type="button" className={linea} onClick={onReintentar}>
          {nombre}
          <span className="pildora pildora-pendiente">sin comprobar</span>
          <span className="inicio-fila-reintentar">Reintentar</span>
        </button>
      ) : (
        <div className={linea}>
          {nombre}
          <span className="inicio-fila-vacia">{estado === 'cargando' ? 'revisando…' : ['nada', nota].filter(Boolean).join(' · ')}</span>
        </div>
      )}
      <div id={panel} className="inicio-fila-panel" hidden={!abierta}>{children}</div>
    </div>
  )
}
