// Ventas v2 · el filtro de período, el mismo en las cinco pestañas que usan la barra global (rediseño de usabilidad,
// dic-2026, PR 2). Dos renglones: los botones «Ayer · Semana · Mes · Año · Más» y, debajo, las fechas con flechas y contra
// qué se compara. «Más» y el renglón de fechas abren el mismo cajón, con todas las opciones de antes. «Hoy» abre «En vivo».
// El estado vive en la URL (`barraVentasV2.ts`); este componente solo lo pinta y lo cambia. El local va aparte
// (`PildoraLocal.tsx`).
import { useLayoutEffect, useRef } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { Aviso } from '../../shared/ui/estandar'
import type { PeriodoV2, TipoPeriodoV2 } from './periodos'
import {
  ROTULO_PERIODO, basesDe, comparacionCorta, fechasDelPeriodo, escribirBarra, moverPeriodo, periodoEnPalabras, periodoSinBases,
  rotuloComparar, tocarPeriodo, type Comparar, type EstadoBarra,
} from './barraVentasV2'
import HojaVentas from './HojaVentas'
import { useFichaEnHistorial } from './useFichaEnHistorial'

interface Props {
  estado:   EstadoBarra
  periodo:  PeriodoV2
  /** El local que se está mirando: «Hoy → En vivo» abre en ese. */
  local:    string
  aviso?:   string | null
  onCambio: (e: EstadoBarra) => void
  /** La pantalla no compara («Regalías» hasta la 3.4): sin «Comparar con» y sin bases. */
  sinComparar?: boolean
}

/** Los que van a la vista; el resto, en «Más». */
const A_LA_VISTA: readonly TipoPeriodoV2[] = ['ayer', 'semana', 'mes', 'anioALaFecha']
const EN_EL_CAJON: readonly TipoPeriodoV2[] = ['ayer', 'semana', 'quincena', 'mes', 'anioALaFecha', 'temporada', 'rango']
const COMPARACIONES: readonly Comparar[] = ['ambos', 'anterior', 'anio', 'anioFechas']
const rotulo = (t: TipoPeriodoV2) => (t === 'anioALaFecha' ? 'Año' : ROTULO_PERIODO[t])

export default function BarraVentasV2({ estado, periodo, local, aviso, onCambio, sinComparar = false }: Props) {
  const [sp, setSp] = useSearchParams()
  const { state, search } = useLocation()
  // El cajón es un paso del historial: el «Atrás» del teléfono lo cierra, sin salir de la pestaña.
  const { abierta: enHistorial, abrir, cerrar } = useFichaEnHistorial('cajonPeriodo')
  const abierta = enHistorial !== null
  // Adentro se elige sobre ese mismo paso (se reemplaza). Al cerrarlo, de la manera que sea, se vuelve al paso de abajo: lo
  // elegido se le pasa ahí. Así ni se pierde lo elegido ni quedan pasos de más.
  const enElCajon = (e: EstadoBarra) => setSp(escribirBarra(sp, e), { replace: true, state })
  const elegido = useRef<string | null>(null)
  /** Adónde se va después de cerrar el cajón («Hoy → En vivo»). */
  const despues = useRef<URLSearchParams | null>(null)
  useLayoutEffect(() => {
    if (abierta) { elegido.current = search; return }
    const quedo = elegido.current
    elegido.current = null
    if (quedo !== null && quedo !== search) setSp(new URLSearchParams(quedo), { replace: true })
    const sigue = despues.current
    despues.current = null
    if (sigue !== null) setSp(sigue)
  }, [abierta, search, setSp])
  const anterior = moverPeriodo(estado, periodo, -1)
  const sig = moverPeriodo(estado, periodo, 1)
  // Después de «Ayer» viene hoy, que no es un período: tiene su botón, y abre «En vivo».
  const siguiente = sig?.tipo === 'hoy' ? null : sig
  const tipo = periodo.tipo === 'mesALaFecha' ? 'mes' : periodo.tipo
  // «Ayer» está puesto solo si se mira ayer: con las flechas se llega a otro día, y ese no es ayer.
  const puesto = (t: TipoPeriodoV2) => t === tipo && (t !== 'ayer' || periodo.desde === periodo.N)
  const esHoy = periodo.tipo === 'hoy'
  const otro = !esHoy && !A_LA_VISTA.includes(tipo)

  const boton = (t: TipoPeriodoV2, clase: string, cambiar: (e: EstadoBarra) => void) => (
    <button key={t} type="button" className={clase} aria-pressed={puesto(t)} onClick={() => cambiar(tocarPeriodo(estado, periodo, t))}>
      {rotulo(t)}
    </button>
  )
  // Se va a «En vivo» con el período de siempre en la dirección: al volver, sigue puesto. Primero se cierra el cajón, así lo
  // elegido queda en el paso de abajo, que es adonde vuelve el «Atrás».
  const verHoy = () => {
    const n = new URLSearchParams(sp)
    n.set('tab', 'envivo'); n.delete('v'); n.set('local', local)
    if (n.get('p') === 'hoy') n.delete('p')
    despues.current = n
    cerrar()
  }

  return (
    <div className="est vt-periodo" role="group" aria-label="Período y comparación">
      <div className="vt-periodo-botones">
        {A_LA_VISTA.map(t => boton(t, 'vt-preset', onCambio))}
        <button type="button" className="vt-preset" aria-pressed={otro} aria-haspopup="dialog" onClick={() => abrir('sí')}>
          {otro ? rotulo(tipo) : 'Más'} <span aria-hidden="true">▾</span>
        </button>
      </div>
      <div className="vt-rango">
        <button type="button" className="vt-flecha" aria-label="Período anterior" disabled={!anterior} onClick={() => anterior && onCambio(anterior)}>‹</button>
        <button type="button" className="vt-rango-txt" aria-haspopup="dialog" onClick={() => abrir('sí')}>
          <strong>{fechasDelPeriodo(periodo)}</strong>{' '}
          {!esHoy && <small>{sinComparar ? 'Esta pantalla no compara' : comparacionCorta(periodo, basesDe(estado.comparar))} <u>cambiar</u></small>}
        </button>
        <button type="button" className="vt-flecha" aria-label="Período siguiente" disabled={!siguiente} onClick={() => siguiente && onCambio(siguiente)}>›</button>
      </div>
      {aviso && <Aviso tipo="atencion" titulo={`${aviso}.`}>Se muestra «Ayer».</Aviso>}

      {abierta && (
        <HojaVentas titulo="Período" onCerrar={cerrar}>
          <div className="vt-opciones" role="group" aria-label="Tipo de período">
            {EN_EL_CAJON.map(t => boton(t, 'vt-opcion', enElCajon))}
            <button type="button" className="vt-opcion" onClick={verHoy}>Hoy → En vivo</button>
          </div>
          {estado.tipo === 'rango' && (
            <div className="vt-desde-hasta">
              <label><span className="est-etq">Desde</span>
                <input type="date" aria-label="Desde" value={estado.desde ?? ''} max={periodo.N}
                  onChange={e => enElCajon({ ...estado, desde: e.target.value || undefined })} />
              </label>
              <label><span className="est-etq">Hasta</span>
                <input type="date" aria-label="Hasta" value={estado.hasta ?? ''} max={periodo.N}
                  onChange={e => enElCajon({ ...estado, hasta: e.target.value || undefined })} />
              </label>
            </div>
          )}
          <span className="est-nota" data-nota="en-palabras">{sinComparar ? periodoSinBases(periodo) : periodoEnPalabras(periodo, basesDe(estado.comparar))}</span>
          <span className="est-nota">Mes, semana y año van hasta ayer. Hoy está en curso y se mira aparte, en «En vivo».</span>
          {!esHoy && !sinComparar && (
            <div role="group" aria-label="Comparar con" className="vt-comparar">
              <span className="est-etq">Comparar con</span>
              {COMPARACIONES.map(c => (
                <button key={c} type="button" className="vt-radio" aria-pressed={estado.comparar === c} onClick={() => enElCajon({ ...estado, comparar: c, mismoPeriodo: true })}>
                  <i aria-hidden="true" /><span>{rotuloComparar(periodo, c)} <small>{comparacionCorta(periodo, basesDe(c))}</small></span>
                </button>
              ))}
            </div>
          )}
        </HojaVentas>
      )}
    </div>
  )
}
