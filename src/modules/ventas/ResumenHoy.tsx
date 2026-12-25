// ── Ventas · la tarjeta «Hoy, en vivo» (entrada de «Resumen») ────────────────────────────────────────────────────────
// Rediseño de usabilidad, dic-2026. NO calcula nada propio: pide la MISMA lectura que «En vivo» (`getSnapshotEnVivo`) y
// pasa por las mismas funciones (`getDayStats`, `cobradoAlMomento`, `estadoComparacion`, `variacionPct`), así que dice lo
// mismo que esa pestaña. Va aparte de la meta, que llega hasta ayer. Refresca cada 60 s y solo con la pantalla a la vista.
// Si no pudo leer lo dice: nunca un ₡0 que no sea cierto.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Aviso, Boton, Cifra, ErrorLectura, Pildora } from '../../shared/ui/estandar'
import { fi, getDayStats } from './ventasUtils'
import { diaSemana, sumarDias } from './periodos'
import {
  cobradoAlMomento, estadoComparacion, getSnapshotEnVivo, horaCRHHMM, jornadaActualCR,
} from './ventasEnVivoDatos'
import { variacionPct, type LocalId, type SnapshotEnVivo } from './ventasEnVivoTypes'
import { useAhora, useCadaVisible } from './useRelojVisible'

/** Cada cuánto se vuelve a leer (la pestaña «En vivo», cada 30 s). */
export const REFRESCO_HOY_MS = 60_000

const DIAS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'] as const

/** «40 s» · «38 min» · «2 h 5 min» */
function lapso(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s} s`
  const min = Math.floor(s / 60)
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  return min % 60 === 0 ? `${h} h` : `${h} h ${min % 60} min`
}
const hace = (iso: string, ahora: number) => (ahora - Date.parse(iso) < 5_000 ? 'recién' : `hace ${lapso(ahora - Date.parse(iso))}`)
const fmtPct = (x: number) => (Math.abs(x) < 0.05 ? '0,0 %' : `${x > 0 ? '▲ +' : '▼ −'}${Math.abs(x).toFixed(1).replace('.', ',')} %`)

interface Props {
  local: string
  nombreLocal: string
  /** Ayer: hasta dónde llega la meta de al lado. */
  N: string
  /** Todavía no se sabe qué local mirar: no se lee nada. */
  esperando?: boolean
  onVerEnVivo: () => void
}

export default function ResumenHoy({ local, nombreLocal, N, esperando = false, onVerEnVivo }: Props) {
  const [snap, setSnap] = useState<SnapshotEnVivo | null>(null)
  /** El local cuya última lectura falló (`null` = la última anduvo). */
  const [fallo, setFallo] = useState<string | null>(null)
  const [releyendo, setReleyendo] = useState(false)
  const turno = useRef({ pedido: 0, aplicado: 0, local })
  const ahora = useAhora(10_000)

  const leer = useCallback(() => {
    if (esperando) return
    const t = turno.current
    t.local = local
    const este = ++t.pedido
    // Lo que llega tarde (de otro local, o de un pedido más viejo que lo ya pintado) no pisa nada.
    const vale = () => t.local === local && este > t.aplicado
    getSnapshotEnVivo(local as LocalId)
      .then(s => { if (vale()) { t.aplicado = este; setSnap(s); setFallo(null) } })
      .catch(() => { if (vale()) { t.aplicado = este; setFallo(local) } })
      .finally(() => { if (t.local === local) setReleyendo(false) })
  }, [local, esperando])
  useEffect(() => {
    leer()
    const t = turno.current
    return () => { t.local = '' }
  }, [leer])
  useCadaVisible(leer, REFRESCO_HOY_MS)

  // Lo leído vale solo para este local y la jornada en curso (a las 7:00 empieza otra).
  const s = snap && snap.local === local && snap.fecha === jornadaActualCR(new Date(ahora)) ? snap : null
  const fallada = fallo === local
  // De medianoche a las 7:00 la jornada en curso es la de AYER, que es un día que la meta ya mira.
  const deAyer = (s?.fecha ?? jornadaActualCR(new Date(ahora))) <= N

  const tarjeta = (pildora: ReactNode, cuerpo: ReactNode, cargando = false) => (
    <section className="vt-tarjeta hoy" data-bloque="hoy" aria-label="Hoy, en vivo" aria-busy={cargando || undefined}>
      <div className="vt-tarjeta-cab"><h2 className="est-titulo-bloque">{deAyer ? 'Jornada de ayer' : 'Hoy, en vivo'}</h2>{pildora}</div>
      {cuerpo}
    </section>
  )
  const ver = <Boton variante="texto" onClick={onVerEnVivo}>Ver En vivo</Boton>
  const pie = (
    <div className="vt-hoy-pie">
      <span className="est-nota">{deAyer
        ? 'La jornada va de 7 a 7. La meta la cuenta cuando se cierra la caja.'
        : 'No entra en la meta hasta que cierre el día.'}</span>
      {ver}
    </div>
  )

  if (!s) {
    if (fallada) {
      return tarjeta(<Pildora estado="rechazado">sin datos</Pildora>, (
        <>
          <ErrorLectura titulo="No se pudo leer lo de hoy." reintentando={releyendo} onReintentar={() => { setReleyendo(true); leer() }}>
            La meta no depende de esto.
          </ErrorLectura>
          {ver}
        </>
      ))
    }
    return tarjeta(<Pildora estado="neutro">leyendo…</Pildora>, (
      <>
        <div className="vt-esq" style={{ height: 52, width: '50%' }} />
        <div className="vt-esq" style={{ height: 62, marginTop: 12 }} />
      </>
    ), true)
  }

  const cobrado = cobradoAlMomento(getDayStats(s.dia).ventaNeta, s.cajaAbierta, s.servicioEnCurso)
  const hayVentas = cobrado.total > 0 || s.porHora.length > 0
  const poll = s.frescura?.ultimoPollAt ?? null
  const feedViejo = s.frescura === undefined || s.frescura.desactualizado
  const mesas = s.mesasAbiertas ?? 0
  const diaPasado = DIAS[diaSemana(sumarDias(s.fecha, -7))]

  if (poll === null && !hayVentas) {
    return tarjeta(<Pildora estado="neutro">sin PoS</Pildora>, (
      <Aviso titulo={`${nombreLocal} todavía no tiene el PoS conectado.`}>No hay ventas de hoy para mostrar.</Aviso>
    ))
  }

  if (feedViejo) {
    const hora = poll === null || s.frescura?.error ? null : horaCRHHMM(poll)
    return tarjeta(<Pildora estado="rechazado">PoS sin conexión</Pildora>, (
      <>
        {hayVentas && <Cifra principal etiqueta={hora ? `Cobrado hasta las ${hora}` : 'Cobrado hasta la última lectura'} valor={<span className="vt-gris">{fi(cobrado.total)}</span>} />}
        <Aviso tipo="error" titulo={s.frescura?.error ? 'La última lectura del PoS falló.' : poll === null ? 'Sin lecturas del PoS.' : `Sin lecturas del PoS ${hace(poll, ahora)}.`}>
          {hayVentas ? 'Lo de hoy puede estar atrasado.' : 'No se sabe si hubo ventas hoy.'} La meta va hasta ayer y no cambia.
        </Aviso>
        {ver}
      </>
    ))
  }

  // La lectura anduvo antes y ahora no: se deja lo último, diciendo de qué hora es.
  const pildora = fallada
    ? <Pildora estado="rechazado">sin actualizar</Pildora>
    : <Pildora estado="pagado"><i className="vt-pulso" aria-hidden="true" />en servicio · {hace(s.generadoEn, ahora)}</Pildora>
  const atraso = fallada && (
    <Aviso tipo="error" titulo="No se pudo actualizar.">Esto es de las {horaCRHHMM(s.generadoEn)}.</Aviso>
  )

  if (!hayVentas && mesas === 0) {
    const cierre = s.historico.cierreSemanaPasada ?? 0
    return tarjeta(fallada ? pildora : <Pildora estado="neutro">sin ventas todavía</Pildora>, (
      <>
        <p className="vt-hoy-vacio">{deAyer ? 'Sin ventas' : 'Sin ventas hoy'}</p>
        {atraso}
        <span className="est-nota">
          {poll && `Última lectura del PoS: ${hace(poll, ahora)}, está conectado. `}
          {cierre > 0 && `El ${diaPasado} pasado cerró en ${fi(cierre)}.`}
        </span>
        {pie}
      </>
    ))
  }

  const comparable = estadoComparacion({ servicioEnCurso: s.servicioEnCurso, cobrado: cobrado.total, feedViejo }) === 'comparable'
  const cambio = comparable ? variacionPct(cobrado.total, s.historico.mismoDiaSemanaPasada) : null
  const abierto = s.abiertoEstimado
  return tarjeta(pildora, (
    <>
      <div className="vt-hoy-cifras">
        <div data-hoy="cobrado">
          <Cifra principal etiqueta="Cobrado" valor={fi(cobrado.total)} />
        </div>
        <div data-hoy="abierto">
          <Cifra etiqueta="Abierto ahora" valor={abierto && abierto.mesasConTotal > 0 ? `≈ ${fi(abierto.monto)}` : '—'}
            nota={`${mesas} ${mesas === 1 ? 'mesa' : 'mesas'}${s.paxAbierto ? ` · ${s.paxAbierto} ${s.paxAbierto === 1 ? 'persona' : 'personas'}` : ''}`} />
        </div>
      </div>
      {cobrado.cuentasCajaAbierta > 0 && (
        <span className="est-nota">{cobrado.cuentasCajaAbierta} con la caja abierta: alguna puede anularse</span>
      )}
      {atraso}
      <p className="vt-hoy-cmp" data-hoy="comparacion">
        {!hayVentas ? 'Todavía no se cobró ninguna cuenta.'
          : cambio === null ? `El ${diaPasado} pasado no había ventas a esta hora.`
          : <><strong data-tono={Math.abs(cambio) < 0.05 ? undefined : cambio > 0 ? 'musgo' : 'laca'}>{fmtPct(cambio)}</strong> contra el {diaPasado} pasado a esta hora</>}
      </p>
      {pie}
    </>
  ))
}
