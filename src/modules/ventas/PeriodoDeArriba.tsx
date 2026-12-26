// Lo que comparten las secciones que usan el período de arriba (rediseño de usabilidad, dic-2026, PR 8): qué período y qué local
// se están mirando, los avisos de lo que no se puede calcular, y el cambio contra cada base.
import type { ReactNode } from 'react'
import { Aviso, ErrorLectura } from '../../shared/ui/estandar'
import { baseConFechas, fechasDelPeriodo } from './barraVentasV2'
import type { BaseId, PeriodoV2 } from './periodos'
import type { Leido, PeriodoDeArriba } from './usePeriodoDeArriba'
import { CORTE_POS } from './ventasFuente'

/** El filtro está arriba de la pestaña, fuera de la vista: se abre su mismo cajón desde acá. */
const abrirCajon = () => document.querySelector<HTMLElement>('.vt-periodo .vt-rango-txt')?.click()

export function Encabezado({ de, children }: { de: PeriodoDeArriba; children?: ReactNode }) {
  return (
    <div className="est vt-de-arriba" data-bloque="periodo-de-arriba">
      <span><strong>{fechasDelPeriodo(de.periodo)}</strong>{de.nombreLocal && ` · ${de.nombreLocal}`}</span>
      {children}
      <button type="button" className="vt-abrir-texto" aria-haspopup="dialog" onClick={abrirCajon}>Cambiar período</button>
    </div>
  )
}

/**
 * Qué se ve en vez de la pantalla cuando todavía no hay qué mostrar: «Hoy» (en curso), leyendo o error. `null` = ya se puede.
 * Nunca un cero que no sea cierto.
 */
export function enVezDe(de: PeriodoDeArriba, leido: Leido<unknown>): ReactNode {
  if (de.periodo.tipo === 'hoy') {
    return <Aviso titulo="Hoy está en curso.">Las ventas de hoy, mientras se vende, se miran en «En vivo». Elegí «Ayer» u otro período.</Aviso>
  }
  if (de.periodo.hasta < CORTE_POS) {
    return <Aviso tipo="atencion" titulo="No hay facturas de esas fechas.">El PoS tiene ventas desde el 5 ene 2024. Elegí un período más nuevo.</Aviso>
  }
  if (leido.error !== null) {
    return <ErrorLectura titulo="No se pudo leer." reintentando={leido.releyendo} onReintentar={leido.reintentar}>{leido.error}</ErrorLectura>
  }
  if (leido.d === null) {
    return <div className="vt2-cargando" role="status">Leyendo el PoS{de.periodo.dias > 62 ? ' (período largo: puede tardar unos segundos)' : ''}…</div>
  }
  return null
}

/** El período empieza antes de que haya facturas: se calcula con lo que hay, y se dice. */
export function AvisoRecortado({ periodo }: { periodo: PeriodoV2 }) {
  if (periodo.desde >= CORTE_POS) return null
  return <Aviso tipo="atencion" titulo="El período está incompleto.">El PoS tiene ventas desde el 5 ene 2024: lo de antes no está sumado.</Aviso>
}

/** Contra cada base elegida arriba: el cambio y cuánto era. `valor` = `undefined` mientras se lee. */
export function Contra({ periodo, bases, valor }: {
  periodo: PeriodoV2
  bases: readonly BaseId[]
  valor: (id: BaseId) => { cambio: string; clase: string; base: string } | null | undefined
}) {
  return (
    <div className="vt-contra-bases" data-comparacion>
      {bases.map(id => {
        const v = periodo.bases[id] ? valor(id) : null
        return (
          <div key={id} data-base={id}>
            {v === undefined ? <span className="vt2-delta-base">Leyendo la comparación…</span>
              : v === null ? <span className="vt2-delta gris">sin comparación<span className="vt2-delta-base"> con {baseConFechas(periodo, id)}</span></span>
              : <span className={`vt2-delta ${v.clase}`}>{v.cambio}<span className="vt2-delta-base"> vs {baseConFechas(periodo, id)}: <strong>{v.base}</strong></span></span>}
          </div>
        )
      })}
    </div>
  )
}
