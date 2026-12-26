// Lo que comparten las secciones que usan el período de arriba (rediseño de usabilidad, dic-2026, PR 8): qué período y qué local
// se están mirando, los avisos de lo que no se puede calcular, y el cambio contra cada base.
import type { ComponentProps, ReactNode } from 'react'
import { Aviso, ErrorLectura } from '../../shared/ui/estandar'
import { baseConFechas, fechasDelPeriodo } from './barraVentasV2'
import type { BaseId, PeriodoV2 } from './periodos'
import { quedarseEn } from './quedarse'
import type { Leido, PeriodoDeArriba } from './usePeriodoDeArriba'
import { CORTE_POS } from './ventasFuente'

/** El filtro está arriba de la pestaña, fuera de la vista: se abre su mismo cajón desde acá. */
function abrirCajon(desde: Element) {
  quedarseEn(desde)
  document.querySelector<HTMLElement>('.vt-periodo .vt-rango-txt')?.click()
}

/** Un aviso del estándar, en una pantalla que todavía no lo usa. */
export function AvisoSuelto(p: ComponentProps<typeof Aviso>) {
  return <div className="est vt-envivo-aviso"><Aviso {...p} /></div>
}

export function Encabezado({ de, children }: { de: PeriodoDeArriba; children?: ReactNode }) {
  return (
    <div className="est vt-de-arriba" data-bloque="periodo-de-arriba">
      <span><strong>{fechasDelPeriodo(de.periodo)}</strong>{de.nombreLocal && ` · ${de.nombreLocal}`}</span>
      {children}
      <button type="button" className="vt-abrir-texto" aria-haspopup="dialog" onClick={e => abrirCajon(e.currentTarget)}>Cambiar período</button>
    </div>
  )
}

/**
 * La pantalla cuando ya se leyó; si no, qué pasa: «Hoy» (en curso), fechas sin facturas, leyendo o error. Nunca un cero que no
 * sea cierto.
 */
export function Lectura<T>({ de, leido, children }: { de: PeriodoDeArriba; leido: Leido<T>; children: (d: T) => ReactNode }) {
  if (de.periodo.tipo === 'hoy') {
    return <AvisoSuelto titulo="Hoy está en curso.">Las ventas de hoy, mientras se vende, se miran en «En vivo». Elegí «Ayer» u otro período.</AvisoSuelto>
  }
  if (de.periodo.hasta < CORTE_POS) {
    return <AvisoSuelto tipo="atencion" titulo="No hay facturas de esas fechas.">El PoS tiene ventas desde el 5 ene 2024. Elegí un período más nuevo.</AvisoSuelto>
  }
  if (leido.error !== null) {
    return <ErrorLectura titulo="No se pudo leer." reintentando={leido.releyendo} onReintentar={leido.reintentar}>{leido.error}</ErrorLectura>
  }
  if (leido.d === null) {
    return <div className="vt2-cargando" role="status">Leyendo el PoS{de.periodo.dias > 62 ? ' (período largo: puede tardar unos segundos)' : ''}…</div>
  }
  return children(leido.d)
}

/** El período empieza antes de que haya facturas: se calcula con lo que hay, y se dice. */
export function AvisoRecortado({ periodo }: { periodo: PeriodoV2 }) {
  if (periodo.desde >= CORTE_POS) return null
  return <AvisoSuelto tipo="atencion" titulo="El período está incompleto.">El PoS tiene ventas desde el 5 ene 2024: lo de antes no está sumado.</AvisoSuelto>
}

/** La comparación no se pudo leer (el período sí): se dice una vez por sección, con «Reintentar» que relee solo eso. */
export function FalloComparacion({ leido }: { leido: Leido<unknown> }) {
  if (leido.error === null) return null
  return <ErrorLectura titulo="No se pudo leer la comparación." reintentando={leido.releyendo} onReintentar={leido.reintentar}>{leido.error}</ErrorLectura>
}

/** Contra cada base elegida arriba: el cambio y cuánto era. `valor` = `undefined` mientras se lee; `fallo`: la lectura se cayó. */
export function Contra({ periodo, bases, valor, fallo = false }: {
  periodo: PeriodoV2
  bases: readonly BaseId[]
  valor: (id: BaseId) => { cambio: string; clase: string; base: string } | null | undefined
  fallo?: boolean
}) {
  return (
    <div className="vt-contra-bases" data-comparacion>
      {bases.map(id => {
        const v = periodo.bases[id] ? valor(id) : null
        return (
          <div key={id} data-base={id}>
            {fallo && periodo.bases[id] ? <span className="vt2-delta gris">no se pudo leer<span className="vt2-delta-base"> {baseConFechas(periodo, id)}</span></span>
              : v === undefined ? <span className="vt2-delta-base">Leyendo la comparación…</span>
              : v === null ? <span className="vt2-delta gris">sin comparación<span className="vt2-delta-base"> con {baseConFechas(periodo, id)}</span></span>
              : <span className={`vt2-delta ${v.clase}`}>{v.cambio}<span className="vt2-delta-base"> vs {baseConFechas(periodo, id)}: <strong>{v.base}</strong></span></span>}
          </div>
        )
      })}
    </div>
  )
}
