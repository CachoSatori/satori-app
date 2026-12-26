// Una cifra de Ventas (rediseño de usabilidad, dic-2026, PR 4): el valor y el cambio en corto («▲ +2,4 % anterior»). Al
// tocarla se ve contra qué se compara, con sus fechas y su valor, y las notas de la cifra.
import { useId, useState, type ReactNode } from 'react'
import { baseConFechas, rotuloBase } from './barraVentasV2'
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

export default function CifraTocable({ id, label, valor, principal = false, periodo, cambios = [], notasDeBase = false, children }: {
  id: string; label: string; valor: string; principal?: boolean
  periodo: PeriodoV2
  cambios?: CambioCifra[]
  /** También las notas de cada base («30 días contra 31»). */
  notasDeBase?: boolean
  /** Las notas de la cifra. */
  children?: ReactNode
}) {
  const [abierta, setAbierta] = useState(false)
  const cuerpo = useId()
  return (
    <div className={`vt-cifra${principal ? ' principal' : ''}`} data-cifra={id}>
      <button type="button" aria-expanded={abierta} aria-controls={abierta ? cuerpo : undefined} onClick={() => setAbierta(a => !a)}>
        <span className="est-etq">{label}<i className="vt-seccion-flecha" aria-hidden="true" /></span>
        <span className="vt-cifra-val">{valor}</span>
        {cambios.map(c => <span key={c.id} className={`vt2-delta ${c.clase}`}>{c.cambio} <span className="vt2-delta-base">{CORTO[c.id]}</span></span>)}
      </button>
      {abierta && (
        <div id={cuerpo} className="vt-cifra-mas">
          {cambios.map(c => {
            const b = periodo.bases[c.id]
            return (
              <p key={c.id} data-base={c.id}>
                {b ? <>vs {baseConFechas(periodo, c.id)}: <strong>{c.base}</strong></>
                  : `${rotuloBase(periodo, c.id)}: ${periodo.motivos[c.id] ?? 'sin comparación'}`}
                {notasDeBase && b && (b.notaLargo || b.nota) && <small>{[b.notaLargo, b.nota].filter(Boolean).join(' · ')}</small>}
              </p>
            )
          })}
          {children}
        </div>
      )}
    </div>
  )
}
