// El local, igual en todas las pestañas que usan la barra de período: una píldora arriba a la derecha. Es un selector del
// sistema (en el teléfono abre la lista del teléfono). Con un solo local no aparece.
import type { LocalVentas } from './resumenV2Datos'
import { localPorDefecto } from '../../shared/utils/ordenLocales'
import type { EstadoBarra } from './barraVentasV2'

export default function PildoraLocal({ estado, locales, onCambio }: {
  estado: EstadoBarra; locales: LocalVentas[]; onCambio: (e: EstadoBarra) => void
}) {
  if (locales.length <= 1) return null
  return (
    <div className="est vt-local">
      <select aria-label="Local" value={localPorDefecto(locales, estado.local) ?? ''} onChange={e => onCambio({ ...estado, local: e.target.value, mismoPeriodo: true })}>
        {locales.map(l => <option key={l.id} value={l.id}>{l.nombre}</option>)}
      </select>
    </div>
  )
}
