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
/** Pasado esto sin un dato nuevo, lo que se ve ya no es «ahora»: se dice de qué hora es y no se compara. */
export const DATO_VIEJO_MS = 120_000
/** Tope de un pedido: si no contestó, se avisa. Con la red colgada un pedido no falla: no vuelve nunca. */
export const TOPE_PEDIDO_MS = 30_000
/** Va un solo pedido a la vez. El que no volvió en este tiempo se da por perdido y recién ahí sale otro. */
export const PEDIDO_PERDIDO_MS = 5 * 60_000

/** Con la conexión que va y viene, los pedidos que dispara cada vuelta salen con este espacio: si no, uno pisa al otro. */
export const ESPACIO_CONEXION_MS = 10_000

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
  /** Se volvió a la pantalla (o volvió la conexión) con un dato viejo y ya se está pidiendo el nuevo. */
  const [volviendo, setVolviendo] = useState(false)
  const turno = useRef({ pedido: 0, local, datoDe: 0, fallo: false })
  const vuelo = useRef<{ n: number; local: string; desde: number; tope: ReturnType<typeof setTimeout> } | null>(null)
  /** Los pedidos que dispara la conexión: cuándo salió el último, desde cuándo se espera (0 = no se espera) y el que sigue. */
  const conexion = useRef<{ ultimo: number; primero: number; luego?: ReturnType<typeof setTimeout> }>({ ultimo: 0, primero: 0 })
  const ahora = useAhora(10_000)

  /**
   * `espera`: cuánto se aguanta al pedido que ya está en vuelo antes de reemplazarlo. El vigente es siempre el último.
   * `desde`: desde cuándo corre el tope para avisar.
   */
  const leer = useCallback((espera = PEDIDO_PERDIDO_MS, desde = Date.now()) => {
    if (esperando) return
    const t = turno.current
    t.local = local
    const v = vuelo.current
    if (v && v.local === local && Date.now() - v.desde < espera) return
    if (v) clearTimeout(v.tope)
    const este = ++t.pedido
    // Lo que llega tarde (de otro local, o de un pedido ya reemplazado) no pisa ni libera nada.
    const vale = () => t.local === local && este === t.pedido
    const termino = (fallo: boolean) => { conexion.current.primero = 0; t.fallo = fallo; setFallo(fallo ? local : null); setReleyendo(false); setVolviendo(false) }
    const tope = setTimeout(() => { if (vale()) termino(true) }, desde + TOPE_PEDIDO_MS - Date.now())
    vuelo.current = { n: este, local, desde: Date.now(), tope }
    getSnapshotEnVivo(local as LocalId)
      .then(s => { if (vale()) { t.datoDe = Date.parse(s.generadoEn); setSnap(s); termino(false) } })
      .catch(() => { if (vale()) termino(true) })
      .finally(() => {
        clearTimeout(tope)
        if (vuelo.current?.n === este) vuelo.current = null
      })
  }, [local, esperando])
  useEffect(() => {
    const t = turno.current, c = conexion.current
    t.datoDe = 0
    t.fallo = false
    leer()
    // Al volver a la pantalla o a tener conexión con un dato viejo, no se espera al próximo minuto.
    const noHaceFalta = () => document.visibilityState === 'hidden' || (!t.fallo && Date.now() - t.datoDe <= DATO_VIEJO_MS)
    // Al volver a la pantalla, al pedido en vuelo se le respeta el tope.
    const alVolver = () => {
      if (noHaceFalta()) return
      setVolviendo(true)
      leer(TOPE_PEDIDO_MS)
    }
    // Sin conexión el pedido en vuelo ya se perdió: sale otro. Si la conexión va y viene, salen espaciados y el tope corre
    // desde el primero. Con el aviso ya puesto se relee sin sacarlo, para que «Reintentar» siga a mano.
    const alConectar = () => {
      clearTimeout(c.luego)
      if (noHaceFalta()) return
      const ya = Date.now(), falta = c.ultimo + ESPACIO_CONEXION_MS - ya
      if (falta > 0) { c.luego = setTimeout(alConectar, falta); return }
      c.ultimo = ya
      if (c.primero === 0) c.primero = ya
      if (!t.fallo) setVolviendo(true)
      leer(0, c.primero)
    }
    document.addEventListener('visibilitychange', alVolver)
    window.addEventListener('online', alConectar)
    return () => {
      document.removeEventListener('visibilitychange', alVolver)
      window.removeEventListener('online', alConectar)
      clearTimeout(c.luego)
      c.ultimo = 0
      c.primero = 0
      t.local = ''
      if (vuelo.current) clearTimeout(vuelo.current.tope)
      vuelo.current = null
    }
  }, [leer])
  useCadaVisible(leer, REFRESCO_HOY_MS)
  const reintentar = () => { setReleyendo(true); leer(0) }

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
    if (fallada && !volviendo) {
      return tarjeta(<Pildora estado="rechazado">sin datos</Pildora>, (
        <>
          <ErrorLectura titulo="No se pudo leer lo de hoy." reintentando={releyendo} onReintentar={reintentar}>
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
  // Lo que se ve dejó de ser «ahora»: la última lectura falló, o pasó demasiado desde la que se está mostrando (por el
  // reloj, no por lo que diga el último pedido: uno colgado no avisa).
  const atrasada = fallada || ahora - Date.parse(s.generadoEn) > DATO_VIEJO_MS
  const horaDato = horaCRHHMM(s.generadoEn)
  // Recién se vuelve: el pedido nuevo está en camino y no hay por qué alarmar. Si llega a su tope, falla y se dice en rojo.
  const enCamino = atrasada && (volviendo || !fallada)
  const atraso = atrasada && (enCamino ? <span className="est-nota">Esto es de las {horaDato}.</span> : (
    <>
      <Aviso tipo="error" titulo={`No se actualiza desde las ${horaDato}.`}>Lo que se ve es de esa hora.</Aviso>
      <Boton onClick={reintentar} disabled={releyendo}>{releyendo ? 'Leyendo…' : 'Reintentar'}</Boton>
    </>
  ))
  const pildora = enCamino ? <Pildora estado="neutro">actualizando…</Pildora>
    : atrasada ? <Pildora estado="rechazado">sin actualizar</Pildora>
    : <Pildora estado="pagado"><i className="vt-pulso" aria-hidden="true" />en servicio · {hace(s.generadoEn, ahora)}</Pildora>
  const diaPasado = DIAS[diaSemana(sumarDias(s.fecha, -7))]

  if (poll === null && !hayVentas) {
    return tarjeta(<Pildora estado="neutro">sin PoS</Pildora>, (
      <Aviso titulo={`${nombreLocal} todavía no tiene el PoS conectado.`}>No hay ventas de hoy para mostrar.</Aviso>
    ))
  }

  if (feedViejo) {
    const hora = poll === null || s.frescura?.error ? null : horaCRHHMM(poll)
    return tarjeta(enCamino ? pildora : <Pildora estado="rechazado">PoS sin conexión</Pildora>, (
      <>
        {hayVentas && <Cifra principal etiqueta={hora ? `Cobrado hasta las ${hora}` : 'Cobrado hasta la última lectura'} valor={<span className="vt-gris">{fi(cobrado.total)}</span>} />}
        <Aviso tipo="error" titulo={s.frescura?.error ? 'La última lectura del PoS falló.' : poll === null || atrasada ? 'Sin lecturas del PoS.' : `Sin lecturas del PoS ${hace(poll, ahora)}.`}>
          {hayVentas ? 'Lo de hoy puede estar atrasado.' : 'No se sabe si hubo ventas hoy.'} La meta va hasta ayer y no cambia.
        </Aviso>
        {atraso}
        {ver}
      </>
    ))
  }

  if (!hayVentas && mesas === 0) {
    const cierre = s.historico.cierreSemanaPasada ?? 0
    return tarjeta(atrasada ? pildora : <Pildora estado="neutro">sin ventas todavía</Pildora>, (
      <>
        <p className="vt-hoy-vacio">{atrasada ? `Sin ventas hasta las ${horaDato}` : deAyer ? 'Sin ventas' : 'Sin ventas hoy'}</p>
        {atraso}
        <span className="est-nota">
          {poll && !atrasada && `Última lectura del PoS: ${hace(poll, ahora)}, está conectado. `}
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
      {!atrasada && (
        <p className="vt-hoy-cmp" data-hoy="comparacion">
          {!hayVentas ? 'Todavía no se cobró ninguna cuenta.'
            : cobrado.total <= 0 ? 'Las cuentas cerradas hasta ahora suman ₡0.'
            : cambio === null ? `El ${diaPasado} pasado no había ventas a esta hora.`
            : <><strong data-tono={Math.abs(cambio) < 0.05 ? undefined : cambio > 0 ? 'musgo' : 'laca'}>{fmtPct(cambio)}</strong> contra el {diaPasado} pasado a esta hora</>}
        </p>
      )}
      {pie}
    </>
  ))
}
