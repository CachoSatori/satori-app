// Cierre del conteo por el jefe del área, en la tablet (mig 307). «Terminé: revisar y cerrar» muestra en UNA lista lo que falta y se
// contesta ahí, sin abrir lugar por lugar; después elige su nombre y confirma: completo o a medias. Si no falta nada, va derecho a
// confirmar. Sin señal no se cierra (la base tiene que tener todo), pero se puede contestar: queda guardado y sale solo.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { NOMBRE_AREA, VACIO, conNuevoValor, fechaLarga, type Area, type LugarConteo, type ValorLinea } from './conteoLogica'
import { TOPE_DE_UNA, claveDistinto, claveFila, claveMarca, cerrado, confirmadosDe, faltaEn, faltaSinFila, filasDe, motivoFila, textoPlazo, ultimoDia, quedaCompleto, textoCierre, textoCorreo, textoDistinto, textoLugar, textoReabierto, pendientesDe, separarBorradores, textoAparte, valeAlCerrar, type Cierre, type LugarCierre, type LugarParaCerrar, type NoEntro, type SinMandar, type VerCierre } from './cierreLogica'
import type { PedidoCierre, ResultadoCierre } from '../../../shared/api/invCierre'
import { CuantosFaltan, SinResponder } from './SinResponder'
import { NumeroEnLista } from './NumeroEnLista'
import { REVISAR_Y_CERRAR } from './PorCerrar'
import { useFrenoToques } from './frenoToques'
import { useListaQuieta } from './useListaQuieta'
import { useMismoPunto, type MismoPunto } from './useMismoPunto'

export interface FuenteCierre {
  /** Sin `fecha`: el conteo actual. */
  ver: (area: Area, fecha?: string) => Promise<ResultadoCierre<VerCierre>>
  cerrar: (area: Area, p: PedidoCierre) => Promise<ResultadoCierre<Cierre>>
  /** Manda o reenvía el correo. No lanza. */
  correo: (cierre: string) => Promise<boolean>
}

const listado = (xs: readonly string[]) => xs.join(', ')

export function CerrarConteo(p: Omit<Parameters<typeof PantallaCerrar>[0], 'punto'>) {
  const { espera, trasCero, alConfirmar } = useMismoPunto()
  const punto = useMemo(() => ({ trasCero, alConfirmar }), [trasCero, alConfirmar])
  return <><PantallaCerrar {...p} punto={punto} />{espera}</>
}

function PantallaCerrar({ punto, area, fecha, del, cadaMs = 30_000, hoy, fuente, empleado, nuevoId, mandar, marcas, onMarcas, lugares, onResponder, onContar, onCerrado, onVolver }: {
  punto: MismoPunto
  /** El conteo anterior que quedó sin cerrar; sin ella, el actual. */
  fecha?: string
  /** La fecha que se está cerrando, siempre: a medianoche la base puede pasar a otro conteo con esta pantalla abierta. */
  del: string
  /** Cada cuánto se fija si volvió la señal (ms). 0: solo cuando el aparato lo dice. */
  cadaMs?: number
  hoy: string
  area: Area; fuente: FuenteCierre; empleado: string | null; nuevoId: () => string
  /** Manda lo que este aparato tenga (lo tecleado y la cola) y dice qué quedó sin mandar. `completar`: lugares a medias a los que ya no les falta nada. */
  mandar: (completar?: readonly string[]) => Promise<SinMandar>
  /** Los números muy distintos que el jefe marcó «está bien» (`claveMarca`). Viven afuera: se conservan al ir a contar y volver. */
  marcas: ReadonlySet<string>; onMarcas: (m: ReadonlySet<string>) => void
  /** Los lugares que se pueden contar ahora, con lo que esta tablet sabe de cada uno. Del conteo anterior, ninguno. */
  lugares: readonly LugarParaCerrar[]
  /** Guarda la respuesta en el aparato. `false`: no la pudo guardar. */
  onResponder: (l: LugarConteo, producto: string, v: ValorLinea) => boolean
  /** Abre un lugar entero (nadie lo contó, o pidieron contarlo de nuevo); al guardar vuelve acá. */
  onContar: (lugar: string) => void
  onCerrado: (c: Cierre) => void
  /** `contesto`: hay respuestas de esta lista sin mandar. */
  onVolver: (contesto: boolean) => void
}) {
  const [ver, setVer] = useState<VerCierre | null>(null)
  const [falta, setFalta] = useState<SinMandar | null>(null)
  const [error, setError] = useState<{ texto: string; red: boolean } | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [quien, setQuien] = useState<string | null>(null)
  const [preguntando, setPreguntando] = useState(false)
  const [cerrando, setCerrando] = useState(false)
  const [cargando, setCargando] = useState(true)
  /** Lo que se contestó en esta lista y todavía no se mandó. */
  const [contestados, setContestados] = useState<ReadonlySet<string>>(new Set())
  const [abiertos, setAbiertos] = useState<ReadonlySet<string>>(new Set())
  const [tecleando, setTecleando] = useState<{ lugar: string; producto: string } | null>(null)
  /** Las filas con las que se abrió la lista. Mientras se contesta no entran ni salen (otra tablet manda, vuelve la señal): lo nuevo, al revisar de nuevo. */
  const [fijas, setFijas] = useState<ReadonlySet<string> | null>(null)
  const [volvio, setVolvio] = useState(false)
  const [corridas, setCorridas] = useState(0)
  // un id por intento de cierre: si se corta la respuesta y se toca de nuevo, es el MISMO cierre
  const id = useRef<string | null>(null)
  const vivo = useRef(true)
  useEffect(() => { vivo.current = true; return () => { vivo.current = false } }, [])
  const confirmados = useMemo<ReadonlySet<string>>(() => (ver ? confirmadosDe(ver, marcas) : new Set()), [ver, marcas])

  /**
   * Manda lo de esta tablet y vuelve a mirar la base: lo que se confirma es siempre lo que la base tiene, con su huella.
   * `entrar`: si no falta nada, va derecho a la confirmación · `seguir`: ya se tocó «Cerrar» · `mirar`: queda en la lista.
   */
  async function cargar(modo: 'entrar' | 'seguir' | 'mirar', completar?: readonly string[]) {
    setCargando(true); setTecleando(null); setFijas(null); setVolvio(false)
    const contesto = contestados.size > 0
    const quedo = await mandar(completar)
    let r = await fuente.ver(area, fecha)
    if (r.ok && r.data.fecha !== del) r = await fuente.ver(area, del)
    if (!vivo.current) return
    setCargando(false); setFalta(quedo); setPreguntando(false); setContestados(new Set())
    if (!r.ok) { setVer(null); setError({ texto: r.error, red: r.red === true }); return }
    if (cerrado(r.data.cierre)) { onVolver(false); return }      // lo cerró otra tablet mientras tanto: en «Lugares» dice quién y cuándo
    setError(null); setVer(r.data)
    setQuien(q => (q && r.data.jefes.some(j => j.id === q) ? q : r.data.jefes.find(j => j.id === empleado)?.id ?? null))
    const b = separarBorradores(quedo, r.data)
    if (modo === 'mirar' || r.data.jefes.length === 0 || quedo.cola.length + quedo.rechazados.length + b.traban.length > 0) return
    // números de esta tablet que no van a entrar (venció el plazo mientras se contestaba, o ya vale): se dice antes de preguntar si cierra
    if (b.noEntran.length + b.yaValian.length > 0 && (modo === 'entrar' || contesto)) return
    const ya = confirmadosDe(r.data, marcas)
    // un número recién puesto que la base dice que es muy distinto: se mira antes de cerrar, no se pasa de largo
    const raros = (v: VerCierre | null) => new Set(v?.resumen.lugares.flatMap(l => l.distintos.filter(d => !d.confirmado).map(d => claveMarca(v.fecha, l, d))))
    const antes = raros(ver)
    if (modo === 'seguir' && [...raros(r.data)].some(k => !antes.has(k) && !marcas.has(k))) { setAviso('Hay números muy distintos a la vez pasada: miralos antes de cerrar.'); return }
    if (modo === 'seguir' || quedaCompleto(r.data.resumen, ya)) setPreguntando(true)
  }
  // una sola vez al entrar; después, con «Mirar de nuevo»
  const cargarRef = useRef(cargar)
  useEffect(() => { void Promise.resolve().then(() => cargarRef.current('entrar')) }, [])

  async function cerrar(aMedias: boolean) {
    if (!ver || !quien || cerrando) return
    setCerrando(true); setAviso(null)
    id.current ??= nuevoId()
    const confirmar = ver.resumen.lugares.flatMap(l => l.distintos.filter(d => !d.confirmado && confirmados.has(claveDistinto(l, d))).map(d => ({ lugar_id: l.id, producto_id: d.producto_id })))
    const r = await fuente.cerrar(area, { id: id.current, fecha: ver.fecha, empleado: quien, huella: ver.huella, aMedias, confirmar })
    if (!vivo.current) return
    setCerrando(false)
    if (r.ok) { onCerrado(r.data); return }
    setPreguntando(false)
    // sin respuesta: puede haber quedado cerrado. Se conserva el id y se dice; tocar de nuevo no hace dos cierres
    setAviso(r.red ? 'Se cortó la señal y no sabemos si quedó cerrado. Cuando vuelva, tocá «Cerrar» de nuevo: no se cierra dos veces.' : r.error)
    if (r.cambio) await cargar('mirar')
  }

  function responder(x: LugarParaCerrar, producto: string, v: ValorLinea) {
    if (!onResponder(x.lugar, producto, v)) { setAviso('No se pudo guardar en este aparato (memoria llena o bloqueada). Probá de nuevo; si sigue, avisá al encargado.'); return }
    setAviso(null)
    setContestados(c => new Set(c).add(claveFila(x.lugar.id, producto)))
  }

  const { toques } = useFrenoToques({ revisando: false, producto: null,
    forma: cargando ? 'revisando' : preguntando ? 'confirmar' : tecleando ? 'numero' : `lista:${corridas}` })
  const { lista, hueco } = useListaQuieta(() => setCorridas(n => n + 1))

  // «Sí, cerrar» aparece donde estaba «Cerrar»: el mismo dedo no confirma lo que no leyó
  useLayoutEffect(() => { if (preguntando) punto.alConfirmar() }, [preguntando, punto])

  // sin señal: se fija solo si volvió. La lista queda como está; cambia lo que dice y el botón
  const sinSenal = error?.red === true && !cargando
  useEffect(() => {
    if (!sinSenal || volvio) return
    let sigue = true
    const ir = () => { void fuente.ver(area, del).then(r => { if (sigue && (r.ok || !r.red)) setVolvio(true) }) }
    window.addEventListener('online', ir)
    const t = cadaMs > 0 ? window.setInterval(ir, Math.min(cadaMs, 10_000)) : undefined
    return () => { sigue = false; window.removeEventListener('online', ir); if (t) window.clearInterval(t) }
  }, [sinSenal, volvio, fuente, area, del, cadaMs])

  // con el teclado abierto, la fila que se contesta queda a la vista
  const seccion = useRef<HTMLElement>(null)
  useEffect(() => { if (tecleando) seccion.current?.querySelector(`[data-lugar="${tecleando.lugar}"] [data-fila="${tecleando.producto}"]`)?.scrollIntoView?.({ block: 'start' }) }, [tecleando])

  const titulo = <h2 className="cnt-titulo">Cerrar conteo de {NOMBRE_AREA[area]}</h2>
  const volver = <button type="button" className="cnt-accion texto" onClick={() => onVolver(contestados.size > 0)}>Volver</button>
  const deNuevo = (texto: string, clase = '') => <button type="button" className={`cnt-accion${clase}`} onClick={() => { setAviso(null); void cargar(contestados.size > 0 ? 'seguir' : 'entrar') }}>{texto}</button>

  if (cargando) return <section className="cnt-paso" data-testid="cerrar-conteo">{titulo}<p className="cnt-nota" role="status">Mandando lo que falta y revisando…</p></section>
  if (!ver && !error?.red) return (
    <section className="cnt-paso" data-testid="cerrar-conteo">{titulo}
      <Aviso tipo="error" titulo={error?.texto ?? ''} />
      <div className="cnt-pie">{deNuevo('Probar de nuevo')}{volver}</div>
    </section>
  )

  // ── La lista: los lugares de la base; sin señal, los que sabe la tablet ──
  const local = (idLugar: string) => lugares.find(x => x.lugar.id === idLugar) ?? null
  const r = ver?.resumen ?? null
  const items = (r ? r.lugares.map(l => ({ id: l.id, nombre: l.nombre, l, x: local(l.id) })) : lugares.map(x => ({ id: x.lugar.id, nombre: x.lugar.nombre, l: null, x })))
    .map(i => {
      const filas = !i.x ? [] : fijas ? i.x.lugar.productos.filter(p => fijas.has(claveFila(i.id, p.id))) : filasDe(i.x, i.l, contestados)
      return { ...i, filas, vivos: i.x ? filas.filter(p => faltaEn(i.x!, i.l, p, contestados)).length : 0, resto: i.l ? faltaSinFila(i.l, filas, confirmados) : [],
        raros: i.l ? i.l.distintos.filter(d => !d.confirmado && !confirmados.has(claveDistinto(i.l!, d))).length : 0,
        recontar: i.l?.estado === 'reconteo' || i.l?.estado === 'vale_reconteo' }
    })
  if (!fijas) setFijas(new Set(items.flatMap(i => i.filas.map(p => claveFila(i.id, p.id)))))
  const muchos = items.reduce((n, i) => n + i.filas.length, 0) > TOPE_DE_UNA
  const faltan = items.reduce((n, i) => n + i.vivos + i.resto.length, 0)
  const completar = (l: LugarCierre | null) => !!l && l.estado === 'vale_a_medias' && l.faltan.length === 0
  const falto = !r || r.lugares.length === 0 || r.aparte.length > 0 || items.some(i => i.vivos + i.resto.length + i.raros > 0 || i.recontar || completar(i.l))
  const enTeclado = items.find(i => i.id === tecleando?.lugar)
  const elProducto = enTeclado?.filas.find(p => p.id === tecleando?.producto)
  /** El que sigue sin número en el mismo lugar: no se pasa solo a otro lugar, que puede estar lejos. */
  const alSiguiente = () => {
    const filas = enTeclado!.filas
    const sigue = filas.slice(filas.indexOf(elProducto!) + 1).find(p => faltaEn(enTeclado!.x!, enTeclado!.l, p, contestados))
    setTecleando(sigue ? { lugar: enTeclado!.id, producto: sigue.id } : null)
  }
  const hoja = enTeclado?.x && elProducto && <NumeroEnLista clave={claveFila(enTeclado.id, elProducto.id)} p={elProducto} lugar={enTeclado.nombre} valor={enTeclado.x.valores[elProducto.id] ?? VACIO}
    onListo={v => {
      if (v) responder(enTeclado.x!, elProducto.id, v)
      // un 0 no pasa solo al siguiente: tocando siempre en el mismo punto, dejaba en 0 productos que nadie miró
      if (v?.cantidad === 0) { punto.trasCero(); setTecleando(null) } else alSiguiente()
    }} onCerrar={() => setTecleando(null)} />
  const pendientes = (i: (typeof items)[number]) => {
    const { x } = i
    if (!x || i.filas.length === 0) return null
    const filas = <SinResponder lugar={i.nombre} productos={i.filas} valores={x.valores} enLista={{ sinCero: muchos, motivo: p => motivoFila(x, i.l, p, contestados) }}
      onResponder={(p, v) => responder(x, p, conNuevoValor(x.valores[p] ?? VACIO, v))} onNumero={p => setTecleando({ lugar: i.id, producto: p })} />
    if (!muchos) return filas
    const abierto = abiertos.has(i.id)
    return (
      <>
        <p className="cnt-faltan" role="status">{i.vivos === 0 ? 'Todos respondidos.' : i.vivos === 1 ? 'Falta 1 producto' : `Faltan ${i.vivos} productos`}</p>
        {!abierto && <p className="cnt-cierre-faltan">{listado(i.filas.filter(p => faltaEn(x, i.l, p, contestados)).map(p => p.nombre))}</p>}
        <button type="button" className="cnt-accion" aria-expanded={abierto} data-testid={`resolver-${i.id}`}
          onClick={() => setAbiertos(a => { const n = new Set(a); if (abierto) n.delete(i.id); else n.add(i.id); return n })}>{abierto ? 'Ocultar los productos' : `Contestar ${i.nombre} acá`}</button>
        {abierto && filas}
      </>
    )
  }

  if (!ver || !r) return (
    <><section ref={seccion} className={`cnt-paso cnt-cerrar${tecleando ? ' con-hoja' : ''}`} data-testid="cerrar-conteo" {...toques}>{titulo}
      {volvio ? <Aviso tipo="hecho" titulo="Volvió la señal.">Terminá de contestar y tocá «Seguir»: se manda lo de esta tablet y se revisa para cerrar.</Aviso>
        : <Aviso tipo="atencion" titulo="Sin señal: todavía no se puede cerrar.">Lo contado está guardado en este aparato y sale solo cuando vuelva la señal. No se perdió nada y el conteo sigue abierto.</Aviso>}
      {aviso && <Aviso tipo="error" titulo={aviso} />}
      {faltan > 0 && !volvio && <p>Mientras tanto podés contestar lo que falta: queda guardado acá.</p>}
      <div ref={hueco} aria-hidden="true" />
      <ul ref={lista} className="cnt-cierre-lugares">
        {items.filter(i => i.filas.length > 0).map(i => <li key={i.id} data-lugar={i.id} className="cnt-bloque" data-testid={`cierre-${i.id}`}><p><strong>{i.nombre}</strong></p>{pendientes(i)}</li>)}
      </ul>
      <div className="cnt-pie cnt-pie-fijo">{faltan > 0 && <CuantosFaltan n={faltan} />}{deNuevo(volvio ? 'Seguir' : 'Probar de nuevo', ' primaria')}{volver}</div>
    </section>{hoja}</>
  )

  const borradores = falta ? separarBorradores(falta, ver) : { traban: [], noEntran: [], yaValian: [] }
  const trabas = falta ? [
    ...(falta.cola.length > 0 ? [{ t: `Falta mandar: ${listado(falta.cola)}.`, d: 'Sale solo cuando haya señal. Después se puede cerrar.' }] : []),
    ...(falta.rechazados.length > 0 ? [{ t: `Hay un envío que no se pudo mandar: ${listado(falta.rechazados)}.`, d: ver.sePuedeContar ? 'Volvé: arriba dice por qué. Contalo de nuevo o descartalo.' : 'Volvé: arriba dice por qué. Esa fecha ya no se cuenta: descartalo ahí y cerrá.' }] : []),
    ...(borradores.traban.length > 0 ? [{ t: `Hay números sin guardar en: ${listado(borradores.traban)}.`, d: 'No salieron de esta tablet. Si abajo falta algo de ese lugar, contestalo; si no, tocá «Mirar de nuevo».' }] : []),
  ] : []
  const textoNoEntran = `El plazo para contar venció (${fechaLarga(ultimoDia(ver.fecha)).toLowerCase()}, a la medianoche) y no llegaron a mandarse. Esa fecha ya no se puede contar: quedan sin número.`
  const completo = quedaCompleto(r, confirmados)
  const sinConfirmar = r.lugares.filter(l => l.estado === 'a_confirmar' && l.distintos.some(d => !d.confirmado && !confirmados.has(claveDistinto(l, d))))
  const nada = r.contados === 0 && r.lugares.every(l => l.estado === 'sin_contar')
  const cuenta = <p className="cnt-cierre-cuenta" data-testid="cierre-cuenta"><strong>{r.contados} de {r.total}</strong> productos · <strong>{r.lugaresContados} de {r.lugaresTotal}</strong> lugares</p>

  if (preguntando) {
    const quedan = r.lugares.map(l => ({ l, xs: pendientesDe(l, confirmados) })).filter(x => x.xs.length > 0)
    const n = quedan.reduce((x, q) => x + q.xs.length, 0)
    return (
      <section className="cnt-paso cnt-cerrar" data-testid="cerrar-conteo" {...toques}>
        <h2 className="cnt-titulo">{completo ? `¿Cerrar el conteo de ${NOMBRE_AREA[area]}?` : `¿Cerrar ${NOMBRE_AREA[area]} a medias?`}</h2>
        <p className="cnt-nota">Conteo del {fechaLarga(ver.fecha)}</p>
        {cuenta}
        <fieldset className="cnt-cierre-quien">
          <legend className="cnt-etq">¿Quién cierra? Solo el jefe de {NOMBRE_AREA[area]}</legend>
          <div className="cnt-opciones nombres">
            {ver.jefes.map(j => <button key={j.id} type="button" aria-pressed={quien === j.id} className={`cnt-opcion${quien === j.id ? ' activa' : ''}`} onClick={() => setQuien(j.id)}>{j.nombre}</button>)}
          </div>
        </fieldset>
        {completo ? <Aviso tipo="hecho" titulo="Está todo contado.">Queda cerrado y le avisa al contador por correo.</Aviso>
          : <div data-testid="a-medias-detalle">
            {n > 0 && <Aviso tipo="atencion" titulo={n === 1 ? 'Queda 1 producto sin contar:' : `Quedan ${n} productos sin contar:`}>No es cero: quedan sin número.</Aviso>}
            <ul className="cnt-cierre-quedan">{quedan.map(({ l, xs }) => <li key={l.id}><strong>{l.nombre}</strong>{l.estado === 'sin_contar' && ' (nadie lo contó)'}: {listado(xs)}.</li>)}</ul>
            <p>Vale lo que sí se contó, y el contador recibe por correo la lista de lo que falta.</p>
          </div>}
        {borradores.noEntran.length > 0 && <Aviso tipo="atencion" titulo={`En esta tablet hay números que no entran: ${listado(borradores.noEntran)}.`}>{textoNoEntran}</Aviso>}
        {sinConfirmar.length > 0 && <Aviso tipo="atencion" titulo={`No va a valer: ${listado(sinConfirmar.map(l => l.nombre))}.`}>Tiene números muy distintos a la vez pasada que no marcaste.</Aviso>}
        {r.aparte.map(x => <Aviso key={x.nombre} tipo="atencion" titulo={textoAparte(x)} />)}
        <div className="cnt-pie cnt-pie-fijo">
          <button type="button" className="cnt-accion primaria" disabled={cerrando || !quien} onClick={() => void cerrar(!completo)}>{cerrando ? 'Cerrando…' : completo ? 'Sí, cerrar' : 'Sí, cerrar a medias'}</button>
          <button type="button" className="cnt-accion" disabled={cerrando} onClick={() => setPreguntando(false)}>Todavía no</button>
        </div>
      </section>
    )
  }

  const listo = (i: (typeof items)[number]) => i.filas.length + i.resto.length === 0 && !textoLugar(i.l!, ver.sePuedeContar) && i.l!.salen.length + i.l!.quedan.length + i.l!.distintos.length === 0
  const listos = items.filter(listo)
  return (
    <><section ref={seccion} className={`cnt-paso cnt-cerrar${tecleando ? ' con-hoja' : ''}`} data-testid="cerrar-conteo" {...toques}>{titulo}
      <p className="cnt-nota">Conteo del {fechaLarga(ver.fecha)}{!fecha && <>. {textoPlazo(ver.fecha, hoy)}</>}</p>
      {cuenta}
      {aviso && <Aviso tipo="error" titulo={aviso} />}
      {trabas.map(x => <Aviso key={x.t} tipo="error" titulo={x.t}>{x.d}</Aviso>)}
      {borradores.noEntran.length > 0 && <Aviso tipo="atencion" titulo={`Hay números sin mandar que no entran: ${listado(borradores.noEntran)}.`}>{textoNoEntran}</Aviso>}
      {borradores.yaValian.length > 0 && <Aviso tipo="atencion" titulo={`Hay números sin mandar que no entran: ${listado(borradores.yaValian)}.`}>{ver.sePuedeContar ? 'Ese lugar ya vale completo. Si el número de esta tablet es el bueno, pedile al encargado el reconteo.' : 'Ese lugar ya está aprobado: queda lo que se contó ese día.'}</Aviso>}
      {r.aparte.map(x => <Aviso key={x.nombre} tipo="atencion" titulo={textoAparte(x)} />)}
      {completo && trabas.length === 0 && <Aviso tipo="hecho" titulo="Está todo contado." />}
      {items.some(i => i.filas.length > 0) && <p>{muchos ? 'Falta esto, lugar por lugar. Tocá un lugar para contestarlo acá mismo.' : 'Falta esto. Contestalo acá, uno por uno: «No hay (0)» si se terminó; «No está en este lugar» si se guarda en otro lado.'}</p>}
      <div ref={hueco} aria-hidden="true" />
      <ul ref={lista} className="cnt-cierre-lugares">
        {items.filter(i => !listo(i)).map(i => { const l = i.l!; return (
          <li key={l.id} data-lugar={l.id} className="cnt-bloque" data-testid={`cierre-${l.id}`}>
            <p><strong>{l.nombre}</strong>{textoLugar(l, ver.sePuedeContar) && <> · {textoLugar(l, ver.sePuedeContar)}</>}</p>
            {i.x && (l.estado === 'sin_contar' || i.recontar) && <button type="button" className="cnt-accion" onClick={() => onContar(l.id)}>{i.recontar ? `Contar ${l.nombre} de nuevo` : `Ir a contar ${l.nombre}`}</button>}
            {i.x && completar(l) && <button type="button" className="cnt-accion" onClick={() => void cargar('entrar', [l.id])}>Darlo por completo</button>}
            {pendientes(i)}
            {i.resto.length > 0 && <p className="cnt-cierre-faltan"><span className="cnt-nota">Falta:</span> {listado(i.resto)}</p>}
            {l.salen.length > 0 && valeAlCerrar(l, confirmados) && <p className="cnt-nota">Al cerrar salen de este lugar, porque dijeron que no están acá: <strong>{listado(l.salen)}</strong>.</p>}
            {l.quedan.filter(q => !i.filas.some(p => p.id === q.id)).map(q => <p key={q.nombre} className="cnt-nota"><strong>{q.nombre}</strong>: dijeron que no está acá{q.antes ? `, pero antes habían contado ${q.antes}` : ', pero después lo volvieron a poner'}. Se queda, sin número.</p>)}
            {l.distintos.map(d => (
              d.confirmado ? <p key={d.producto_id} className="cnt-nota"><strong>{d.nombre}</strong>: {textoDistinto(d)}. Muy distinto, ya confirmado.</p> : (
                <label key={d.producto_id} className="cnt-cierre-distinto">
                  <input type="checkbox" checked={confirmados.has(claveDistinto(l, d))}
                    onChange={e => { const x = new Set(marcas); if (e.target.checked) x.add(claveMarca(ver.fecha, l, d)); else x.delete(claveMarca(ver.fecha, l, d)); onMarcas(x) }} />
                  <span><strong>{d.nombre}</strong>: {textoDistinto(d)}.<br /><span className="cnt-nota">Muy distinto a la vez pasada. Marcalo si está bien; si no, volvé a contarlo.</span></span>
                </label>
              )))}
          </li>
        ) })}
      </ul>
      {listos.length > 0 && <p className="cnt-nota" data-testid="cierre-listos">✓ {listos.length === 1 ? 'Listo' : `${listos.length} lugares listos`}: {listado(listos.map(i => i.nombre))}.</p>}
      {ver.jefes.length === 0 && <Aviso tipo="atencion" titulo={`${NOMBRE_AREA[area]} no tiene jefe marcado.`}>El dueño lo marca en Admin → Empleados. Hasta entonces, el conteo lo aprueba gerencia.</Aviso>}
      {nada && <p className="cnt-nota">Todavía no hay nada contado para cerrar.</p>}
      <div className="cnt-pie cnt-pie-fijo" data-testid="pie-cerrar">
        {faltan > 0 && <CuantosFaltan n={faltan} />}
        <button type="button" className={`cnt-accion${!falto || muchos || faltan === 0 ? ' primaria' : ''}`} disabled={ver.jefes.length === 0 || (contestados.size === 0 && (trabas.length > 0 || nada))}
          onClick={() => { setAviso(null); if (contestados.size > 0) void cargar('seguir'); else setPreguntando(true) }}>
          {falto ? 'Cerrar a medias' : 'Cerrar conteo'}</button>
        {deNuevo('Mirar de nuevo')}{volver}
      </div>
    </section>{hoja}</>
  )
}

/** En «Lugares»: lo que se tecleó acá y no se mandó porque el conteo ya se cerró (casi siempre, desde otra tablet). No se borra solo. */
export function NumerosQueNoEntraron({ lugares, cerrada, abierta, onDescartar }: { lugares: readonly NoEntro[]; cerrada: boolean; abierta: boolean; onDescartar?: () => void }) {
  const [seguro, setSeguro] = useState(false)
  return (
    <div className="cnt-rechazado" role="alert" data-testid="no-entraron">
      <Aviso tipo="atencion" titulo={cerrada ? 'El conteo ya se cerró y estos números de esta tablet no se mandaron.' : abierta ? 'Ese lugar ya está aprobado y estos números de esta tablet no se mandaron.' : 'Ya no se puede contar esta fecha y estos números de esta tablet no se mandaron.'}>
        {abierta ? 'Si son los buenos, mostráselos al encargado para que pida el reconteo del lugar o reabra el conteo. Siguen guardados acá.'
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
  if (cierre.reabierto) return <div data-testid="cierre-reabierto"><Aviso tipo="atencion" titulo={`El conteo de ${NOMBRE_AREA[area]} está abierto de nuevo.`}>{textoReabierto(cierre)} Cuando esté todo, el jefe toca «{REVISAR_Y_CERRAR}».</Aviso></div>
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
