// Cierre del conteo por el jefe del área, en la tablet (mig 307). El jefe ve qué falta, lugar por lugar, elige su nombre y
// confirma: completo o a medias. Sin señal no se cierra (la base tiene que tener todo): lo contado sigue guardado y sale solo.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { NOMBRE_AREA, fechaLarga, listaCorta, type Area, type CatalogoConteo } from './conteoLogica'
import { loPedido, verSinLoPedido } from './loPedido'
import { claveDistinto, claveMarca, confirmadosDe, quedaCompleto, textoCierre, textoCorreo, textoDistinto, textoLugar, textoReabierto, pendientesDe, separarBorradores, textoAparte, textosNoTocaba, valeAlCerrar, type Cierre, type NoEntro, type SinMandar, type VerCierre } from './cierreLogica'
import type { PedidoCierre, ResultadoCierre } from '../../../shared/api/invCierre'
import { todayCR } from '../../../shared/utils'
import { DudasConteo, type AccionesDuda, type DondeContar } from './DudasConteo'
import { SIN_SENAL_AVISOS, textoSinContestar, type Duda, type VerDudas } from './dudasLogica'
import { sinContestar, type RespuestaDuda, type ResultadoRespuesta } from './colaDudas'
import type { Respuestas } from './useRespuestasDudas'

export interface FuenteCierre {
  /** Sin `fecha`: el conteo actual. */
  ver: (area: Area, fecha?: string) => Promise<ResultadoCierre<VerCierre>>
  cerrar: (area: Area, p: PedidoCierre) => Promise<ResultadoCierre<Cierre>>
  /** Manda o reenvía el correo. No lanza. */
  correo: (cierre: string) => Promise<boolean>
  /** 314: lo raro del conteo, solo para el jefe del área. Sin ellas (o con una base sin la 314), el cierre sigue como antes. */
  dudas?: (area: Area, empleado: string, fecha: string) => Promise<ResultadoCierre<VerDudas>>
  dudaResponder?: (r: RespuestaDuda) => Promise<ResultadoRespuesta>
  /** Cuánto se espera antes de cada nueva pregunta «¿quedó cerrado?» si la base no contestó (ms). */
  esperasMs?: readonly number[]
}
const ESPERAS_MS: readonly number[] = [1000, 3000]
/** No contestó la base: se cortó la señal, o contestó la puerta (502, 504…). El cierre pudo haber quedado hecho. */
const sinSaber = (r: ResultadoCierre<unknown>): boolean => !r.ok && (r.red === true || r.sinCodigo === true)
/** 314 · lo que la pantalla de cierre necesita del conteo para las dudas. */
export interface DudasDelCierre {
  respuestas: Respuestas
  donde: DondeContar
  contar: (lugar: string, producto: string, jefe: string, deNuevo: boolean) => void
  /** Una línea más del conteo, a nombre del jefe. `false`: el aparato no la pudo guardar. */
  anotar: (lugar: string, producto: string, que: 'cero' | 'no_esta', jefe: string) => boolean
  productos: AccionesDuda['productos']
}

const listado = (xs: readonly string[]) => xs.join(', ')

export function CerrarConteo({ area, fecha, fuente, catalogo, empleado, nuevoId, mandar, marcas, onMarcas, dudas, onCerrado, onVolver }: {
  /** El conteo anterior que quedó sin cerrar; sin ella, el actual. */
  fecha?: string
  /** La lista de la tablet: si llega un pedido de reconteo con esta pantalla abierta, lo pedido se tapa en el acto (323). */
  catalogo?: CatalogoConteo
  area: Area; fuente: FuenteCierre; empleado: string | null; nuevoId: () => string
  /** Manda lo que este aparato tenga en la cola y dice qué quedó sin mandar. */
  mandar: () => Promise<SinMandar>
  /** Los números muy distintos que el jefe marcó «está bien» (`claveMarca`). Viven afuera: se conservan al ir a contar y volver. */
  marcas: ReadonlySet<string>; onMarcas: (m: ReadonlySet<string>) => void
  dudas?: DudasDelCierre
  onCerrado: (c: Cierre) => void; onVolver: () => void
}) {
  const [leido, setVer] = useState<VerCierre | null>(null)
  const ver = useMemo(() => (leido && catalogo ? verSinLoPedido(leido, catalogo) : leido), [leido, catalogo])
  const [falta, setFalta] = useState<SinMandar | null>(null)
  const [error, setError] = useState<{ texto: string; red: boolean } | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [quien, setQuien] = useState<string | null>(null)
  const [preguntando, setPreguntando] = useState(false)
  const [cerrando, setCerrando] = useState(false)
  // un id por intento de cierre: si se corta la respuesta y se toca de nuevo, es el MISMO cierre
  const id = useRef<string | null>(null)
  /** El cierre que se mandó y del que todavía no se sabe si quedó. Se vuelve a mandar IGUAL (mismo id): la base dice si ya estaba cerrado o por qué no. */
  const [enDuda, setEnDuda] = useState<PedidoCierre | null>(null)
  const [comprobando, setComprobando] = useState(false)
  const vivo = useRef(true)
  useEffect(() => { vivo.current = true; return () => { vivo.current = false } }, [])

  const cargar = useCallback(async () => {
    const quedo = await mandar()
    const r = await fuente.ver(area, fecha)
    if (!vivo.current) return
    setFalta(quedo)
    setPreguntando(false)
    if (!r.ok) { setError({ texto: r.error, red: r.red === true }); return }
    setError(null)
    setVer(r.data)
    setQuien(q => (q && r.data.jefes.some(j => j.id === q) ? q : r.data.jefes.find(j => j.id === empleado)?.id ?? null))
  }, [area, fecha, fuente, mandar, empleado])
  const confirmados = useMemo<ReadonlySet<string>>(() => (ver ? confirmadosDe(ver, marcas) : new Set()), [ver, marcas])
  // 314: los avisos se piden aparte, cuando ya se sabe qué jefe cierra. No frenan nada: si fallan o tardan, se cierra igual.
  const [avisos, setAvisos] = useState<{ jefe: string; huella: string; ver: VerDudas | null; error: string | null } | null>(null)
  const [anotando, setAnotando] = useState(false)
  const turno = useRef(0)
  const olvidar = dudas?.respuestas.olvidarMandadas
  const pedirAvisos = useCallback(async (jefe: string, v: VerCierre) => {
    if (!fuente.dudas) return
    const mio = ++turno.current
    const desde = Date.now()
    const r = await fuente.dudas(area, jefe, v.fecha)
    if (!vivo.current || turno.current !== mio) return
    if (r.ok) olvidar?.(desde)
    setAvisos({ jefe, huella: v.huella, ver: r.ok && r.data.disponible ? r.data : null,
      error: r.ok || r.falta ? null : r.red && !r.tarde ? SIN_SENAL_AVISOS : 'No se pudieron ver los avisos. Se puede cerrar igual.' })
  }, [fuente, area, olvidar])
  useEffect(() => { if (ver && quien) void Promise.resolve().then(() => pedirAvisos(quien, ver)) }, [ver, quien, pedirAvisos])
  // mientras se vuelven a mirar, quedan los de antes (sin tocar): nada se mueve bajo el dedo
  const pedidos = new Set(ver && catalogo?.fecha_conteo === ver.fecha ? catalogo.lugares.flatMap(l => [...loPedido(l)]) : [])   // 323: la pregunta dice el número
  const deAhora = avisos && avisos.jefe === quien ? avisos : null
  const losAvisos = deAhora?.ver && pedidos.size > 0 ? { ...deAhora, ver: { ...deAhora.ver, dudas: deAhora.ver.dudas.filter(d => !pedidos.has(d.productoId)) } } : deAhora
  const abiertas = losAvisos?.ver && dudas ? sinContestar(losAvisos.ver, dudas.respuestas.de) : 0

  // una sola vez al entrar; después, con «Mirar de nuevo»
  const cargarRef = useRef(cargar)
  useEffect(() => { void Promise.resolve().then(() => cargarRef.current()) }, [])

  async function cerrar(aMedias: boolean) {
    if (!ver || !quien || cerrando) return
    id.current ??= nuevoId()
    const confirmar = ver.resumen.lugares.flatMap(l => l.distintos.filter(d => !d.confirmado && confirmados.has(claveDistinto(l, d))).map(d => ({ lugar_id: l.id, producto_id: d.producto_id })))
    await mandarCierre({ id: id.current, fecha: ver.fecha, empleado: quien, huella: ver.huella, aMedias, confirmar })
  }
  /** Cierra y dice la verdad: cerró, no cerró (y por qué) o todavía no se sabe. */
  async function mandarCierre(p: PedidoCierre) {
    if (cerrando) return
    setCerrando(true); setAviso(null)
    let r = await fuente.cerrar(area, p)
    const dudoso = enDuda !== null || sinSaber(r)
    for (const ms of fuente.esperasMs ?? ESPERAS_MS) {
      if (!sinSaber(r) || !vivo.current) break
      setComprobando(true)
      await new Promise(listo => setTimeout(listo, ms))
      r = await fuente.cerrar(area, p)
    }
    if (!vivo.current) return
    setCerrando(false); setComprobando(false)
    if (r.ok) { onCerrado(r.data); return }
    if (sinSaber(r)) { setEnDuda(p); return }
    setEnDuda(null); setPreguntando(false)
    setAviso(dudoso ? `No quedó cerrado. ${r.error}` : r.error)
    if (r.cambio) await cargar()
  }
  // volvió la señal: se comprueba solo. Queda armado junto con el aviso (layout): la señal puede volver en ese mismo instante
  const comprobarRef = useRef(() => {})
  useLayoutEffect(() => { comprobarRef.current = () => { if (enDuda) void mandarCierre(enDuda) } })
  useEffect(() => {
    const ir = () => comprobarRef.current()
    window.addEventListener('online', ir)
    return () => window.removeEventListener('online', ir)
  }, [])

  const titulo = <h2 className="cnt-titulo">Cerrar conteo de {NOMBRE_AREA[area]}</h2>
  const volver = <button type="button" className="cnt-accion texto" onClick={onVolver}>Volver</button>
  const deNuevo = (texto: string) => <button type="button" className="cnt-accion" onClick={() => { setVer(null); setError(null); setFalta(null); void cargar() }}>{texto}</button>

  if (enDuda) return (
    <section className="cnt-paso" data-testid="cerrar-conteo">{titulo}
      <div data-testid="cierre-sin-saber"><Aviso tipo="atencion" titulo="Todavía no sabemos si el conteo quedó cerrado.">
        Se cortó la comunicación justo al cerrar. Lo contado está guardado. Cuando vuelva la señal se comprueba solo, o tocá «Comprobar»: si no había quedado, se cierra ahora; nunca se cierra dos veces.
      </Aviso></div>
      <div className="cnt-pie"><button type="button" className="cnt-accion primaria" disabled={cerrando} onClick={() => void mandarCierre(enDuda)}>{cerrando ? 'Comprobando…' : 'Comprobar'}</button>
        <button type="button" className="cnt-accion texto" disabled={cerrando} onClick={onVolver}>Volver</button></div>
    </section>
  )
  if (error) return (
    <section className="cnt-paso" data-testid="cerrar-conteo">{titulo}
      {error.red ? <Aviso tipo="atencion" titulo="Sin señal: todavía no se puede cerrar.">Lo contado está guardado en este aparato y sale solo cuando vuelva la señal. No se perdió nada y el conteo sigue abierto.</Aviso>
        : <Aviso tipo="error" titulo={error.texto} />}
      {error.red && dudas && <p className="cnt-nota">{SIN_SENAL_AVISOS}</p>}
      <div className="cnt-pie">{deNuevo('Probar de nuevo')}{volver}</div>
    </section>
  )
  if (!ver) return <section className="cnt-paso" data-testid="cerrar-conteo">{titulo}<p className="cnt-nota" role="status">Mandando lo que falta y revisando…</p></section>

  const borradores = falta ? separarBorradores(falta, ver) : { traban: [], noEntran: [], yaValian: [] }
  const trabas = falta ? [
    ...(falta.cola.length > 0 ? [{ t: `Falta mandar: ${listado(falta.cola)}.`, d: 'Sale solo cuando haya señal. Después se puede cerrar.' }] : []),
    ...(falta.rechazados.length > 0 ? [{ t: `Hay un envío que no se pudo mandar: ${listado(falta.rechazados)}.`, d: ver.sePuedeContar ? 'Volvé: arriba dice por qué. Contalo de nuevo o descartalo.' : 'Volvé: arriba dice por qué. Esa fecha ya no se cuenta: descartalo ahí y cerrá.' }] : []),
    ...(borradores.traban.length > 0 ? [{ t: `Hay números sin guardar en: ${listado(borradores.traban)}.`, d: 'Volvé y tocá «Terminar conteo», o entrá al lugar y guardá.' }] : []),
  ] : []
  const r = ver.resumen
  const completo = quedaCompleto(r, confirmados)
  const faltantes = r.lugares.reduce((x, l) => x + pendientesDe(l, confirmados).length, 0)
  const sinConfirmar = r.lugares.filter(l => l.estado === 'a_confirmar' && l.distintos.some(d => !d.confirmado && !confirmados.has(claveDistinto(l, d))))
  const nada = r.contados === 0 && r.lugares.every(l => l.estado === 'sin_contar')

  if (preguntando) return (
    <section className="cnt-paso" data-testid="cerrar-conteo">
      <h2 className="cnt-titulo">{completo ? `¿Cerrar el conteo de ${NOMBRE_AREA[area]}?` : `¿Cerrar ${NOMBRE_AREA[area]} a medias?`}</h2>
      <p className="cnt-quien">Cierra: <strong>{ver.jefes.find(j => j.id === quien)?.nombre}</strong></p>
      {completo ? <p>Está todo contado. Queda cerrado y le avisa al contador por correo.</p>
        : <p data-testid="a-medias-detalle">{faltantes > 0 && <><strong>{faltantes === 1 ? 'Queda 1 producto sin número' : `Quedan ${faltantes} productos sin número`}</strong> (no es cero). </>}Vale lo que sí se contó, y el contador recibe por correo la lista de lo que falta.</p>}
      {sinConfirmar.length > 0 && <Aviso tipo="atencion" titulo={`No va a valer: ${listado(sinConfirmar.map(l => l.nombre))}.`}>Tiene números muy distintos a la vez pasada que no marcaste.</Aviso>}
      {r.aparte.map(x => <Aviso key={x.nombre} tipo="atencion" titulo={textoAparte(x)} />)}
      {abiertas > 0 && <Aviso tipo="atencion" titulo={textoSinContestar(abiertas)} />}
      <div className="cnt-pie">
        <button type="button" className="cnt-accion primaria" disabled={cerrando} onClick={() => void cerrar(!completo)}>{comprobando ? 'Comprobando si quedó cerrado…' : cerrando ? 'Cerrando…' : completo ? 'Sí, cerrar' : 'Sí, cerrar a medias'}</button>
        <button type="button" className="cnt-accion" disabled={cerrando} onClick={() => setPreguntando(false)}>Todavía no</button>
      </div>
    </section>
  )

  return (
    <section className="cnt-paso" data-testid="cerrar-conteo">{titulo}
      <p className="cnt-nota">Conteo del {fechaLarga(ver.fecha)}</p>
      <p className="cnt-cierre-cuenta" data-testid="cierre-cuenta"><strong>{r.contados} de {r.total}</strong> productos · <strong>{r.lugaresContados} de {r.lugaresTotal}</strong> lugares</p>
      {textosNoTocaba(r).map(t => <p key={t} className="cnt-nota" data-testid="cierre-no-tocaba">{t}</p>)}
      {aviso && <Aviso tipo="error" titulo={aviso} />}
      {trabas.map(x => <Aviso key={x.t} tipo="error" titulo={x.t}>{x.d}</Aviso>)}
      {borradores.noEntran.length > 0 && <Aviso tipo="atencion" titulo={`Hay números sin mandar que no entran: ${listado(borradores.noEntran)}.`}>Esa fecha ya no se puede contar: quedan sin número.</Aviso>}
      {borradores.yaValian.length > 0 && <Aviso tipo="atencion" titulo={`Hay números sin mandar que no entran: ${listado(borradores.yaValian)}.`}>{ver.sePuedeContar ? 'Ese lugar ya vale completo. Si el número de esta tablet es el bueno, pedile al encargado el reconteo.' : 'Ese lugar ya está aprobado: queda lo que se contó ese día.'}</Aviso>}
      {r.aparte.map(x => <Aviso key={x.nombre} tipo="atencion" titulo={textoAparte(x)} />)}
      {completo && trabas.length === 0 && <Aviso tipo="hecho" titulo="Está todo contado." />}
      <ul className="cnt-cierre-lugares">
        {r.lugares.map(l => (
          <li key={l.id} className="cnt-bloque" data-testid={`cierre-${l.id}`}>
            <p><strong>{l.nombre}</strong>{textoLugar(l, ver.sePuedeContar) ? <> · {textoLugar(l, ver.sePuedeContar)}</> : l.distintos.length === 0 && pendientesDe(l).length === 0 && ' ✓'}</p>
            {pendientesDe(l, confirmados).length > 0 && <p className="cnt-cierre-faltan"><span className="cnt-nota">Falta:</span> {listado(pendientesDe(l, confirmados))}</p>}
            {l.recontar.length > 0 && <p className="cnt-cierre-faltan" data-testid={`cierre-recontar-${l.id}`}><span className="cnt-nota">Falta volver a contar:</span> {listaCorta(l.recontar)}</p>}
            {l.salen.length > 0 && valeAlCerrar(l, confirmados) && <p className="cnt-nota">Al cerrar salen de este lugar, porque dijeron que no están acá: <strong>{listado(l.salen)}</strong>.</p>}
            {l.quedan.map(q => <p key={q.nombre} className="cnt-nota"><strong>{q.nombre}</strong>: dijeron que no está acá{q.antes ? `, pero antes habían contado ${q.antes}` : ', pero después lo volvieron a poner'}. Se queda, sin número.</p>)}
            {l.distintos.map(d => (
              d.confirmado ? <p key={d.producto_id} className="cnt-nota"><strong>{d.nombre}</strong>: {textoDistinto(d)}. Muy distinto, ya confirmado.</p> : (
                <label key={d.producto_id} className="cnt-cierre-distinto">
                  <input type="checkbox" checked={confirmados.has(claveDistinto(l, d))}
                    onChange={e => { const x = new Set(marcas); if (e.target.checked) x.add(claveMarca(ver.fecha, l, d)); else x.delete(claveMarca(ver.fecha, l, d)); onMarcas(x) }} />
                  <span><strong>{d.nombre}</strong>: {textoDistinto(d)}.<br /><span className="cnt-nota">Muy distinto a la vez pasada. Marcalo si está bien; si no, volvé a contarlo.</span></span>
                </label>
              )))}
          </li>
        ))}
      </ul>
      {ver.jefes.length === 0 ? <Aviso tipo="atencion" titulo={`${NOMBRE_AREA[area]} no tiene jefe marcado.`}>El dueño lo marca en Admin → Empleados. Hasta entonces, el conteo lo aprueba gerencia.</Aviso> : (
        <fieldset className="cnt-cierre-quien">
          <legend className="cnt-etq">¿Quién cierra? Solo el jefe de {NOMBRE_AREA[area]}</legend>
          <div className="cnt-opciones nombres">
            {ver.jefes.map(j => <button key={j.id} type="button" aria-pressed={quien === j.id} className={`cnt-opcion${quien === j.id ? ' activa' : ''}`} onClick={() => setQuien(j.id)}>{j.nombre}</button>)}
          </div>
        </fieldset>
      )}
      {dudas && fuente.dudas && quien && (losAvisos === null ? <p className="cnt-nota" role="status">Buscando avisos… Se puede cerrar sin esperar.</p>
        : losAvisos.error ? <p className="cnt-nota" role="status" data-testid="dudas-error">{losAvisos.error}</p>
        : losAvisos.ver && <DudasConteo ver={losAvisos.ver} hoy={todayCR()} respuestas={dudas.respuestas.de} ocupado={anotando || losAvisos.huella !== ver.huella} acciones={{
          // la lista de la tablet puede ser de antes: si la base dice que ese lugar tiene un reconteo pedido, vale lo de la base
          donde: d => dudas.donde(d).map(l => ({ ...l, reconteo: l.reconteo || !l.conPedido && r.lugares.some(x => x.id === l.id && (x.estado === 'reconteo' || x.estado === 'vale_reconteo')) })), productos: dudas.productos, contar: (l, p, deNuevo) => dudas.contar(l, p, quien, deNuevo),
          anotar: (l, p, que) => {
            if (!dudas.anotar(l, p, que, quien)) { setAviso('No se pudo guardar en este aparato (memoria llena o bloqueada). Probá de nuevo; si sigue, avisá al encargado.'); return }
            setAnotando(true); void cargar().finally(() => { if (vivo.current) setAnotando(false) })
          },
          responder: (x, d: Duda) => { void dudas.respuestas.responder({ ...x, duda: d.id, huella: d.huella, nombre: d.nombre, area, empleado: quien, quien: ver.jefes.find(j => j.id === quien)?.nombre ?? '', en: new Date().toISOString() })
            .then(res => { if (res?.tipo === 'cambio' && vivo.current) void cargar() }) },
        }} />)}
      <div className="cnt-pie">
        <button type="button" className="cnt-accion primaria" disabled={!quien || trabas.length > 0 || nada} onClick={() => { setAviso(null); setPreguntando(true) }}>
          {completo ? 'Cerrar conteo' : 'Cerrar a medias'}</button>
        {deNuevo('Mirar de nuevo')}{volver}
      </div>
      {nada && <p className="cnt-nota">Todavía no hay nada contado para cerrar.</p>}
      {!completo && !nada && ver.sePuedeContar && faltantes > 0 && <p className="cnt-nota">Si podés, volvé y contá lo que falta: cerrado completo, el stock arranca de este conteo.</p>}
    </section>
  )
}

/** En «Lugares»: lo que se tecleó acá y no se mandó porque el conteo ya se cerró (casi siempre, desde otra tablet). No se borra solo. */
export function NumerosQueNoEntraron({ lugares, cerrada, abierta, deFecha, onDescartar }: { lugares: readonly NoEntro[]; cerrada: boolean; abierta: boolean; /** 339: son del conteo de esa fecha, que ya pasó. */ deFecha?: string; onDescartar?: () => void }) {
  const [seguro, setSeguro] = useState(false)
  return (
    <div className="cnt-rechazado" role="alert" data-testid={deFecha ? 'no-entraron-antes' : 'no-entraron'}>
      <Aviso tipo="atencion" titulo={deFecha ? `Quedaron números sin mandar del conteo del ${fechaLarga(deFecha).toLowerCase()}.` : cerrada ? 'El conteo ya se cerró y estos números de esta tablet no se mandaron.' : abierta ? 'Ese lugar ya está aprobado y estos números de esta tablet no se mandaron.' : 'Ya no se puede contar esta fecha y estos números de esta tablet no se mandaron.'}>
        {deFecha ? 'Ese conteo ya pasó y no entran en el de hoy. Si hacen falta, mostráselos al encargado.'
          : abierta ? 'Si son los buenos, mostráselos al encargado para que pida el reconteo del lugar o reabra el conteo. Siguen guardados acá.'
          : 'Si son los buenos, mostráselos al encargado.'}
        {lugares.some(l => l.sinComparar) && ' Puede que alguno ya esté contado igual: desde acá no se ve.'}
      </Aviso>
      <ul className="cnt-candidatos">{lugares.map(l => <li key={l.id}><strong>{l.nombre}</strong>: {l.lineas.join(' · ')}</li>)}</ul>
      {seguro && onDescartar ? (
        <span className="cnt-pie">¿Seguro? Se borran estos números de la tablet.{' '}
          <button type="button" className="cnt-link peligro" onClick={onDescartar}>Sí, borrar</button>{' '}
          <button type="button" className="cnt-link" onClick={() => setSeguro(false)}>No</button></span>
      ) : onDescartar && <button type="button" className="cnt-link" onClick={() => setSeguro(true)}>No hacen falta: borrarlos</button>}
    </div>
  )
}

/** En «Lugares»: cómo está el cierre del área y el correo. */
export function EstadoCierreArea({ cierre, area, onReenviar, onActualizar }: { cierre: Cierre; area: Area; onReenviar: () => Promise<unknown>; onActualizar: () => void }) {
  const [mandando, setMandando] = useState(false)
  if (cierre.reabierto) return <div data-testid="cierre-reabierto"><Aviso tipo="atencion" titulo={`El conteo de ${NOMBRE_AREA[area]} está abierto de nuevo.`}>{textoReabierto(cierre)} Cuando esté todo, el jefe toca «Cerrar conteo».</Aviso></div>
  const correo = textoCorreo(cierre)
  return (
    <div data-testid="cierre-hecho">
      <Aviso tipo="hecho" titulo={`Conteo de ${NOMBRE_AREA[area]} cerrado.`}>
        {textoCierre(cierre)}. Para corregir algo, lo reabre el contador o el encargado.
      </Aviso>
      <p className={correo.mal ? 'cnt-cierre-mal' : 'cnt-nota'} role="status" data-testid="cierre-correo">{correo.texto}{' '}
        {correo.mal && <button type="button" className="cnt-link" disabled={mandando} onClick={() => { setMandando(true); void onReenviar().finally(() => setMandando(false)) }}>{mandando ? 'Mandando…' : 'Reenviar'}</button>}
        {' '}<button type="button" className="cnt-link" onClick={onActualizar}>Actualizar</button></p>
    </div>
  )
}
