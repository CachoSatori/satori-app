// Una cifra de Ventas (rediseño de usabilidad, dic-2026, PR 4): el valor y el cambio en corto («▲ +2,4 % anterior»). Al
// tocarla, cada cambio dice contra qué se compara, con sus fechas y su valor, y salen las notas de la cifra.
import { useId, type ReactNode } from 'react'
import { baseConFechas } from './barraVentasV2'
import type { BaseId, PeriodoV2 } from './periodos'

const CORTO: Record<BaseId, string> = {
  anteriorEquivalente: 'anterior', anioMismoDiaSemana: 'año pasado', anioMismasFechas: 'año pasado, mismas fechas',
}

export interface CambioCifra {
  id: BaseId
  /** «▲ +2,4 %» o «sin comparación». */
  cambio: string
  clase: string
  /** El valor de la base, ya escrito. */
  base: string
}

export default function CifraTocable({ id, label, valor, principal = false, periodo, cambios = [], abierta, onTocar, children }: {
  id: string; label: string; valor: string; principal?: boolean
  periodo: PeriodoV2
  cambios?: CambioCifra[]
  abierta: boolean
  onTocar: () => void
  /** Las notas de la cifra. */
  children?: ReactNode
}) {
  const cuerpo = useId()
  return (
    <div className={`vt-cifra${principal ? ' principal' : ''}`} data-cifra={id} data-rotulo={label}>
      <button type="button" aria-expanded={abierta} aria-controls={abierta ? cuerpo : undefined} onClick={onTocar}>
        <span className="est-etq">{label}<i className="vt-seccion-flecha" aria-hidden="true" /></span>
        <span className="vt-cifra-val">{valor}</span>
        {!abierta && cambios.map(c => <span key={c.id} className={`vt2-delta ${c.clase}`}>{c.cambio} <span className="vt2-delta-base">{CORTO[c.id]}</span></span>)}
      </button>
      {abierta && (
        <div id={cuerpo} className="vt-cifra-mas">
          {cambios.map(c => (
            <div key={c.id} data-base={c.id} className={`vt2-delta ${c.clase}`}>
              {c.cambio}<span className="vt2-delta-base"> vs {baseConFechas(periodo, c.id)}: <strong>{c.base}</strong></span>
            </div>
          ))}
          {children}
        </div>
      )}
    </div>
  )
}
