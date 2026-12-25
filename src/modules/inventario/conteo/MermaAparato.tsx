// 316 · «Anotar merma» en la tablet: quién, qué se tiró, cuánto y por qué. El motivo es el botón que guarda; por eso hay «Deshacer» 8 segundos.
// Con «Lo de siempre»: 4 toques más el número la primera, 2 más el número las siguientes. Nunca muestra plata, proveedor ni quién anotó.
// En la tablet, la lista y el teclado van lado a lado; en el celular son dos pasos (solo CSS: conteo.css, «316»).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { horaCR } from '../../../shared/utils'
import type { Resultado } from '../../../shared/api/invConteo'
import { guardarCatalogo, leerCatalogo } from './almacenAparato'
import { ESPERA_MS, sinResolver, type ItemMerma } from './colaMerma'
import { admiteFraccion, coincide, FRACCIONES, NOMBRE_AREA, type Area, type CatalogoConteo, type ProductoConteo } from './conteoLogica'
import { diaCorto } from './dudasLogica'
import { useFrenoToques } from './frenoToques'
import { admiteKilos, cantidadTexto, comoSeCuenta, deKilos, enSentencia, MOTIVOS_ANULAR, motivoTexto, NOTA_MAX, preguntaDe, productosDe, TEXTO_ANULAR, TEXTO_MOTIVO, textoPregunta,
  type FilaMerma, type Motivo, type MotivoAnular, type Pregunta } from './mermaLogica'
import { alAbrir, conFraccion, conTecla, numeroQueSeVe, type Tecla, type Tecleo } from './tecleo'
import type { Mermas } from './useMermas'

const uuid = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16) }))
const relojMs = () => Date.now()
/** Cada cuánto se vuelve a leer lo anotado, con la pantalla abierta. */
const CADA_MS = 60_000
const TECLAS: readonly Tecla[] = ['1', '2', '3', '4', '5', '6', '7', '8', '9', ',', '0', 'borrar']
const SIN_SENAL = 'Sin señal: quedó guardada en esta tablet y sale sola cuando vuelva.'

/** Sin tocar la pantalla este rato, el nombre se vuelve a preguntar: la tablet es de todos y cada uno anota con el suyo. */
export const OLVIDA_MS = 120_000
const SIN_HABILITAR = 'Esta tablet no está habilitada: sale sola cuando el gerente la habilite de nuevo.'
const cuantas = (n: number, una: string, varias: string) => (n === 1 ? `Una merma ${una}` : `${n} mermas ${varias}`)

/** En el inicio: un botón por área del aparato, siempre (no solo el día del conteo), y todo lo que esta tablet tiene sin resolver. */
export function BotonesMerma({ areas, mermas, onAbrir }: { areas: readonly Area[]; mermas: Mermas; onAbrir: (a: Area) => void }) {
  const s = sinResolver(mermas.cola, mermas.sinSenal)
  const conBoton = areas.filter(a => mermas.hoy.get(a)?.disponible || mermas.cola.some(x => x.area === a))
  if (conBoton.length === 0 && mermas.cola.length === 0) return null
  const pendientes = [s.porMandar > 0 && `${cuantas(s.porMandar, 'falta', 'faltan')} mandar`, s.porDeshacer > 0 && `${cuantas(s.porDeshacer, 'falta', 'faltan')} deshacer`].filter(Boolean).join(' · ')
  return (
    <div className="cnt-mensaje mer-inicio" data-testid="botones-merma">
      {conBoton.map(a => <button key={a} type="button" className="cnt-accion enc-boton" onClick={() => onAbrir(a)}>Anotar merma{areas.length > 1 ? ` de ${NOMBRE_AREA[a]}` : ''}</button>)}
      {s.noGuardadas > 0 && <Aviso tipo="error" titulo={`${cuantas(s.noGuardadas, 'no se guardó', 'no se guardaron')}.`}>Entrá a «Anotar merma» para ver por qué.</Aviso>}
      {s.noDeshechas > 0 && <Aviso tipo="error" titulo={`${cuantas(s.noDeshechas, 'quedó anotada y no se pudo deshacer', 'quedaron anotadas y no se pudieron deshacer')}.`}>Entrá a «Anotar merma» para ver qué hacer.</Aviso>}
      {s.porHabilitar > 0 && <Aviso tipo="atencion" titulo={`${cuantas(s.porHabilitar, 'espera', 'esperan')} que habiliten esta tablet.`}>Se resuelve solo con un código nuevo del gerente.</Aviso>}
      {pendientes && <Aviso tipo="atencion" titulo={`${pendientes}.`}>Se resuelve solo cuando haya señal, con esta app abierta.</Aviso>}
    </div>
  )
}

/** Una que la base no aceptó. Descartar borra lo único que hay de ella: se confirma, como en el conteo. */
function Rechazada({ x, onReintentar, onDescartar }: { x: ItemMerma; onReintentar: () => void; onDescartar: () => void }) {
  const [seguro, setSeguro] = useState(false)
  const que = `${cantidadTexto(x.cantidad, x.unidad, x.enKilos ? x.tecleado : null)} de ${x.nombre}`
  return (
    <div className="cnt-rechazado" role="alert" data-testid={`merma-rechazada-${x.id}`}>
      {x.porCredencial ? <Aviso tipo="atencion" titulo={`${x.deshecha ? 'Falta deshacer' : 'Falta mandar'}: ${que}.`}>{SIN_HABILITAR}</Aviso>
        : x.deshecha ? <Aviso tipo="error" titulo={`Quedó anotada y no se pudo deshacer: ${que}.`}>{x.rechazo}</Aviso>
          : <Aviso tipo="error" titulo={`No se guardó: ${que}.`}>{x.rechazo}</Aviso>}
      {!x.porCredencial && (x.deshecha ? <div className="cnt-pie"><button type="button" className="cnt-accion" onClick={onDescartar}>Entendido</button></div>
        : seguro ? <div className="cnt-pie"><span className="cnt-nota">¿Seguro? Se borra de esta tablet y no queda anotada en ningún lado.</span><button type="button" className="cnt-accion peligro" onClick={onDescartar}>Sí, descartar</button><button type="button" className="cnt-accion" onClick={() => setSeguro(false)}>No</button></div>
          : <div className="cnt-pie"><button type="button" className="cnt-accion" onClick={onReintentar}>Mandar de nuevo</button><button type="button" className="cnt-accion texto" onClick={() => setSeguro(true)}>Descartar</button></div>)}
    </div>
  )
}

export function MermaAparato({ local, area, mermas, pedirLista, onSalir }: {
  local: string; area: Area; mermas: Mermas; pedirLista: (a: Area) => Promise<Resultado<CatalogoConteo>>; onSalir: () => void
}) {
  // la lista es la que el conteo ya guarda en la tablet: se abre con esa y se actualiza sola
  const [catalogo, setCatalogo] = useState<CatalogoConteo | null>(() => leerCatalogo('aparato', local, area))
  const [error, setError] = useState<string | null>(null)
  const [vuelta, setVuelta] = useState(0)
  useEffect(() => {
    let vivo = true
    void pedirLista(area).then(r => {
      if (!vivo) return
      if (r.ok) { guardarCatalogo('aparato', r.data); setCatalogo(r.data); setError(null) } else setError(r.red ? 'Sin señal y sin la lista guardada en esta tablet: conectate una vez.' : r.error)
    })
    return () => { vivo = false }
  }, [area, pedirLista, vuelta])

  // lo anotado y el día se leen al abrir, al volver a mirar la tablet y cada minuto: queda abierta días, y otras tablets anotan en la misma área
  const { refrescar } = mermas
  useEffect(() => {
    void refrescar(area)
    const mirar = () => { if (document.visibilityState !== 'hidden') { void refrescar(area); setVuelta(x => x + 1) } }
    document.addEventListener('visibilitychange', mirar)
    const t = window.setInterval(() => void refrescar(area), CADA_MS)
    return () => { document.removeEventListener('visibilitychange', mirar); window.clearInterval(t) }
  }, [area, refrescar])

  const [empleado, setEmpleado] = useState<string | null>(null)
  const [elegido, setElegido] = useState<{ p: ProductoConteo; t: Tecleo; kilos: boolean; id: string } | null>(null)
  const [lugar, setLugar] = useState<string | null>(null)
  const [buscado, setBuscado] = useState('')
  const [nota, setNota] = useState<string | null>(null)                 // «Otro…» abierto
  const [pregunta, setPregunta] = useState<{ p: Pregunta; motivo: Motivo; nota: string | null } | null>(null)
  const [contestadas, setContestadas] = useState<ReadonlySet<Pregunta['que']>>(new Set())
  const [hecho, setHecho] = useState<{ id: string; texto: string } | null>(null)
  const [aviso, setAviso] = useState<{ tipo: 'hecho' | 'atencion' | 'error'; texto: string; /** la que se está deshaciendo: el texto cambia cuando se resuelve */ deshaciendo?: string } | null>(null)
  const [anulando, setAnulando] = useState<string | null>(null)
  const [mandando, setMandando] = useState(false)
  const [verHoy, setVerHoy] = useState(false)
  useEffect(() => { if (!hecho) return; const t = window.setTimeout(() => setHecho(null), ESPERA_MS); return () => window.clearTimeout(t) }, [hecho])

  // el nombre no queda puesto para la próxima persona. La hora del último toque se mira con un reloj, al volver a ver la pantalla y en cada toque:
  // con la tablet dormida el reloj no corre, y el primer toque puede ser justo el motivo
  const ultimo = useRef(0)
  const reloj = useRef<number | undefined>(undefined)
  const vencido = () => Math.abs(relojMs() - ultimo.current) >= OLVIDA_MS
  const olvidar = () => { ultimo.current = -OLVIDA_MS; window.clearTimeout(reloj.current); setEmpleado(null); setHecho(null); setAviso(null); setAnulando(null) }
  const tocada = () => { ultimo.current = relojMs(); window.clearTimeout(reloj.current); reloj.current = window.setTimeout(olvidar, OLVIDA_MS) }
  const elegirNombre = (id: string) => { tocada(); setEmpleado(id) }
  useEffect(() => {
    if (!empleado) return
    const toque = () => { if (vencido()) olvidar(); else tocada() }
    const volver = () => { if (document.visibilityState !== 'hidden' && vencido()) olvidar() }
    const TOQUES = ['pointerdown', 'keydown', 'input'] as const
    for (const e of TOQUES) document.addEventListener(e, toque, true)
    document.addEventListener('visibilitychange', volver); window.addEventListener('focus', volver); window.addEventListener('pageshow', volver)
    return () => {
      window.clearTimeout(reloj.current)
      for (const e of TOQUES) document.removeEventListener(e, toque, true)
      document.removeEventListener('visibilitychange', volver); window.removeEventListener('focus', volver); window.removeEventListener('pageshow', volver)
    }
  }, [empleado]) // eslint-disable-line react-hooks/exhaustive-deps

  const nombre = catalogo?.empleados.find(e => e.id === empleado)?.nombre ?? null
  const { toques } = useFrenoToques({ revisando: false, producto: elegido?.p.id ?? null,
    forma: !catalogo ? 'cargando' : !nombre ? 'quien' : pregunta ? `pregunta:${pregunta.p.que}` : nota !== null ? 'otro' : elegido ? `teclado:${elegido.p.id}` : `lista:${lugar ?? ''}:${anulando ?? ''}` })

  const hoy = mermas.hoy.get(area)
  const productos = useMemo(() => (catalogo ? productosDe(catalogo) : []), [catalogo])
  const siempre = (hoy?.siempre ?? []).flatMap(id => productos.find(p => p.id === id) ?? [])
  const cola = mermas.cola.filter(x => x.area === area)
  const vivas = cola.filter(x => !x.rechazo && !x.deshecha)
  const deHoy = (hoy?.filas ?? []).filter(f => !mermas.cola.some(x => x.id === f.id))
  const anotadas = vivas.length + deHoy.filter(f => f.dia === hoy?.hoy && !f.anulada).length

  // en el celular, con la lista larga o «Anotado hoy» abierto, el teclado puede quedar fuera de la vista al elegir; en la tablet va pegado arriba (CSS)
  const panel = useRef<HTMLDivElement>(null)
  const elegidoId = elegido?.id ?? null
  useLayoutEffect(() => {
    const p = panel.current
    if (!p || !elegidoId) return
    const { top } = p.getBoundingClientRect()
    if (top < 0 || top > window.innerHeight / 3) p.scrollIntoView({ block: 'start' })
  }, [elegidoId, nombre])

  const limpiar = () => { setElegido(null); setNota(null); setPregunta(null); setContestadas(new Set()) }
  const elegir = (p: ProductoConteo) => { limpiar(); setAviso(null); setAnulando(null); setElegido({ p, t: alAbrir(p, undefined), kilos: false, id: uuid() }) }
  const valor = elegido ? numeroQueSeVe(elegido.t, elegido.p).cantidad ?? 0 : 0

  /** Pregunta lo que haya que preguntar y, si no queda nada, la guarda. El id nació al elegir el producto: guardar dos veces es la misma. */
  function guardar(motivo: Motivo, conNota: string | null, ya: ReadonlySet<Pregunta['que']>, e = elegido, v = valor) {
    if (!e || !empleado || v <= 0) return
    if (vencido()) { olvidar(); return }
    const ahora = relojMs()
    const recientes = [...mermas.cola.filter(x => x.producto === e.p.id && !x.deshecha).map(x => ({ cantidad: x.cantidad, min: (ahora - Date.parse(x.anotada_en)) / 60_000 })),
      ...deHoy.filter(f => f.producto_id === e.p.id && !f.anulada).map(f => ({ cantidad: f.cantidad, min: Math.max(0, (ahora + (hoy?.desfase ?? 0) - Date.parse(f.momento)) / 60_000) }))]
    const p = preguntaDe({ producto: e.p, valor: v, enKilos: e.kilos }, recientes, ya)
    setContestadas(ya)
    if (p) { setPregunta({ p, motivo, nota: conNota }); return }
    const x: ItemMerma = { id: e.id, area, empleado, producto: e.p.id, nombre: e.p.nombre, tecleado: v, enKilos: e.kilos, cantidad: e.kilos ? deKilos(v, e.p) : v, unidad: e.p.unidad, motivo, nota: conNota,
      anotada_en: new Date(ahora).toISOString(), intentos: 0 }
    if (!mermas.anotar(x)) { setPregunta(null); setAviso({ tipo: 'error', texto: 'Esta tablet no la pudo guardar. Probá de nuevo; si sigue, avisale al encargado.' }); return }
    setHecho({ id: x.id, texto: enSentencia(x.nombre, { ...x, kilos: x.enKilos ? x.tecleado : null }) })
    setAviso(null); setBuscado(''); limpiar()
  }
  const contestar = (si: 'si' | 'kilos') => {
    if (!pregunta || !elegido) return
    const ya = new Set([...contestadas, pregunta.p.que])
    if (si === 'kilos') { const e = { ...elegido, kilos: true }; setElegido(e); guardar(pregunta.motivo, pregunta.nota, ya, e) } else guardar(pregunta.motivo, pregunta.nota, ya)
    }
  const deshacer = (id: string) => {
    const r = mermas.deshacer(id)
    setHecho(null)
    setAviso(r === 'tarde' ? { tipo: 'atencion', texto: 'Ya salió: anulala abajo, en «Anotado hoy».' } : r === 'sacada' ? { tipo: 'hecho', texto: 'Listo: no queda anotada.' }
      : { tipo: 'atencion', texto: 'Se había intentado mandar y no se sabe si llegó. Queda «falta deshacer»: se resuelve sola con señal.', deshaciendo: id })
    if (r === 'tarde') setVerHoy(true)
  }
  const anular = async (id: string, motivo: MotivoAnular) => {
    if (!empleado || mandando) return
    if (vencido()) { olvidar(); return }
    setMandando(true)
    const r = await mermas.anular(area, empleado, id, motivo)
    setMandando(false); setAnulando(null)
    setAviso(r.tipo === 'ok' ? { tipo: 'hecho', texto: 'Anulada. Queda a la vista, tachada.' } : { tipo: 'error', texto: r.tipo === 'red' ? 'No hubo respuesta. Fijate si hay señal y probá de nuevo: anularla dos veces no hace nada.' : r.tipo === 'no_esta' ? 'Esa merma ya no está en la lista de esta área.' : r.motivo })
  }

  // «falta deshacer» deja de decirse apenas se resuelve; si quedó anotada, lo dice su propio aviso
  const enCola = aviso?.deshaciendo ? cola.find(x => x.id === aviso.deshaciendo) : undefined
  const avisoVisto = !aviso?.deshaciendo ? aviso : enCola ? (enCola.rechazo ? null : aviso)
    : { tipo: 'hecho' as const, texto: deHoy.some(f => f.id === aviso.deshaciendo && f.anulada) ? 'Listo: había llegado y quedó anulada.' : 'Listo: ya no queda anotada.' }
  const cambiar = <button type="button" className="cnt-link" onClick={olvidar}>cambiar</button>

  const salir = <button type="button" className="cnt-accion" onClick={onSalir}>Volver al inicio</button>
  if (!catalogo) return (
    <section className="cnt est cnt-paso mer" data-testid="merma">
      <h2 className="cnt-titulo">Merma · {NOMBRE_AREA[area]}</h2>
      {error ? <Aviso tipo="error" titulo={error} /> : <p className="cnt-nota" role="status">Cargando la lista…</p>}
      <div className="cnt-pie">{error && <button type="button" className="cnt-accion primaria" onClick={() => { setError(null); setVuelta(x => x + 1) }}>Probar de nuevo</button>}{salir}</div>
    </section>
  )
  const titulo = <h2 className="cnt-titulo">Merma · {NOMBRE_AREA[area]}{hoy?.hoy ? ` · hoy, ${diaCorto(hoy.hoy)}` : ''}</h2>
  if (!nombre) return (
    <section className="cnt est cnt-paso mer" data-testid="merma" {...toques}>
      {titulo}
      <h3 className="cnt-subtitulo">¿Quién anota?</h3>
      {elegido && <p className="cnt-nota" data-testid="merma-a-medias">Sin anotar todavía: {valor > 0 && `${cantidadTexto(valor, elegido.p.unidad, elegido.kilos ? valor : null)} de `}{elegido.p.nombre}. Tocá tu nombre y seguís donde estaba.</p>}
      <div className="cnt-opciones nombres">
        {catalogo.empleados.map(e => <button key={e.id} type="button" className="cnt-opcion" onClick={() => elegirNombre(e.id)}>{e.nombre}</button>)}
      </div>
      <div className="cnt-pie">{salir}</div>
    </section>
  )
  const deLugar = catalogo.lugares.find(l => l.id === lugar)
  const encontrados = buscado.trim() ? productos.filter(p => coincide(p.nombre, buscado)).slice(0, 30) : null
  const chip = (p: ProductoConteo) => <button key={p.id} type="button" className={`cnt-opcion mer-chip${elegido?.p.id === p.id ? ' activa' : ''}`} onClick={() => elegir(p)}>{p.nombre}</button>
  return (
    <section className={`cnt est cnt-paso mer${elegido ? ' con-producto' : ''}${hecho || avisoVisto ? ' con-aviso' : ''}`} data-testid="merma" {...toques}>
      <header className="mer-cab">
        {titulo}
        <p className="cnt-quien">Anota: <strong>{nombre}</strong>{' '}{cambiar}</p>
      </header>
      <div className="mer-aviso" aria-live="polite">
        {hecho && <div className="ubi-deshacer" data-testid="merma-hecho"><span>{hecho.texto}{mermas.sinSenal ? ` ${SIN_SENAL}` : ''}</span><button type="button" className="cnt-accion" onClick={() => deshacer(hecho.id)}>Deshacer</button></div>}
        {avisoVisto && <Aviso tipo={avisoVisto.tipo} titulo={avisoVisto.texto} />}
        {!hecho && mermas.sinSenal && vivas.length > 0 && <Aviso tipo="atencion" titulo={SIN_SENAL} />}
      </div>
      {cola.filter(x => x.rechazo).map(x => <Rechazada key={x.id} x={x} onReintentar={() => mermas.reintentar(x.id)} onDescartar={() => mermas.descartar(x.id)} />)}
      <div className="mer-cuerpo">
        <div className="mer-lista">
          <h3 className="cnt-subtitulo">¿Qué se tiró?</h3>
          <input className="cnt-buscar-campo" type="search" value={buscado} placeholder="Buscar…" aria-label="Buscar" autoComplete="off" onChange={e => { setBuscado(e.target.value); setLugar(null) }} />
          {encontrados ? (encontrados.length > 0 ? <div className="mer-chips">{encontrados.map(chip)}</div>
            : <p className="cnt-nota" data-testid="merma-no-esta">¿No está? Solo se anota lo que se cuenta. Para que aparezca, sumalo al contar, con «+ Agregar» en el lugar donde se guarda.</p>)
            : deLugar ? <>
              <div className="mer-fila"><button type="button" className="cnt-accion mer-volver" onClick={() => setLugar(null)}>‹ Lugares</button><strong>{deLugar.nombre}</strong></div>
              <div className="mer-chips">{deLugar.productos.map(chip)}</div>
            </> : <>
              {siempre.length > 0 && <><p className="cnt-etq">Lo de siempre</p><div className="mer-chips" data-testid="merma-siempre">{siempre.map(chip)}</div></>}
              <p className="cnt-etq">Por lugar</p>
              <div className="mer-chips">{catalogo.lugares.filter(l => l.productos.length > 0).map(l => <button key={l.id} type="button" className="cnt-opcion mer-chip mer-lugar" onClick={() => setLugar(l.id)}>{l.nombre}</button>)}</div>
            </>}
        </div>
        <div className="mer-panel" data-testid="merma-panel" ref={panel}>
          {!elegido ? <p className="cnt-nota">Tocá qué se tiró y poné cuánto.</p> : <>
            <div className="mer-fila"><button type="button" className="cnt-accion mer-volver mer-solo-celular" aria-label="Volver a la lista" onClick={limpiar}>‹</button><p className="mer-producto"><strong>{elegido.p.nombre}</strong> · {comoSeCuenta(elegido.p)}<small data-testid="merma-nombre">Anota: <strong>{nombre}</strong></small></p>{cambiar}</div>
            {pregunta ? (
              <div className="cnt-pregunta" role="group" aria-label="Revisar antes de anotar" data-testid="merma-pregunta">
                <p><strong>{textoPregunta(pregunta.p, { producto: elegido.p, valor, enKilos: elegido.kilos })}</strong></p>
                <div className="cnt-pie">
                  {pregunta.p.que === 'gramos' ? <>
                    <button type="button" className="cnt-accion" onClick={() => contestar('si')}>{cantidadTexto(valor, 'g')}</button>
                    <button type="button" className="cnt-accion" onClick={() => contestar('kilos')}>{cantidadTexto(0, 'g', valor)}</button></>
                    : pregunta.p.que === 'raro' ? <>
                      <button type="button" className="cnt-accion" onClick={() => contestar('si')}>Sí</button>
                      <button type="button" className="cnt-accion primaria" onClick={() => { setPregunta(null); setContestadas(new Set()) }}>Corregir</button></>
                      : <>
                        <button type="button" className="cnt-accion" onClick={() => contestar('si')}>Sí, es otra</button>
                        <button type="button" className="cnt-accion primaria" onClick={() => { limpiar(); setAviso({ tipo: 'hecho', texto: 'Bien: no se anotó de nuevo.' }) }}>No, era esa</button></>}
                </div>
              </div>
            ) : nota !== null ? (
              <form className="mer-otro" onSubmit={e => { e.preventDefault(); if (nota.trim()) guardar('otro', nota.trim(), contestadas) }}>
                <label className="cnt-etq" htmlFor="mer-nota">Contá en pocas palabras qué pasó.</label>
                <input id="mer-nota" className="cnt-buscar-campo" value={nota} maxLength={NOTA_MAX} autoComplete="off" autoFocus onChange={e => setNota(e.target.value)} />
                <div className="cnt-pie"><button type="button" className="cnt-accion texto" onClick={() => setNota(null)}>Volver</button><button type="submit" className="cnt-accion primaria" disabled={!nota.trim()}>Anotar</button></div>
              </form>
            ) : <>
              <div className="mer-fila">
                <div className="cnt-pantallita" aria-live="polite" data-testid="merma-numero">{valor > 0 ? cantidadTexto(valor, elegido.p.unidad, elegido.kilos ? valor : null) : '—'}</div>
                {admiteKilos(elegido.p) && <div className="mer-unidades" role="group" aria-label="Unidad">
                  {[false, true].map(k => <button key={String(k)} type="button" aria-pressed={elegido.kilos === k} className={`cnt-tecla chica${elegido.kilos === k ? ' activa' : ''}`}
                    onClick={() => setElegido({ ...elegido, kilos: k, t: k && elegido.t.fraccion !== null ? alAbrir(elegido.p, undefined) : elegido.t })}>{k ? 'kg' : elegido.p.unidad}</button>)}
                </div>}
              </div>
              <div className="cnt-teclas">
                {TECLAS.map(k => <button key={k} type="button" className="cnt-tecla" aria-label={k === 'borrar' ? 'borrar' : k === ',' ? 'coma' : k} disabled={k === ',' && elegido.t.fraccion !== null}
                  onClick={() => setElegido({ ...elegido, t: conTecla(elegido.t, k) })}>{k === 'borrar' ? '⌫' : k}</button>)}
              </div>
              {admiteFraccion(elegido.p) && !elegido.kilos && <div className="cnt-fila-fracciones" role="group" aria-label="Fracción">
                {FRACCIONES.map(f => <button key={f.valor} type="button" aria-pressed={elegido.t.fraccion === f.valor} className={`cnt-tecla chica${elegido.t.fraccion === f.valor ? ' activa' : ''}`}
                  onClick={() => setElegido({ ...elegido, t: conFraccion(elegido.t, f.valor) })}>{f.texto}</button>)}
              </div>}
              <p className="mer-porque"><strong>¿Por qué?</strong> {valor > 0 ? 'Tocá uno y queda anotada.' : 'Primero poné cuánto.'}</p>
              <div className="mer-motivos">
                {(['se_vencio', 'se_cayo'] as const).map(m => <button key={m} type="button" className="cnt-accion primaria" disabled={valor <= 0} onClick={() => guardar(m, null, contestadas)}>{TEXTO_MOTIVO[m]}</button>)}
                <button type="button" className="cnt-accion" disabled={valor <= 0} onClick={() => setNota('')}>Otro…</button>
              </div>
            </>}
          </>}
        </div>
      </div>
      <div className={`mer-hoy${verHoy ? ' abierto' : ''}`} data-testid="merma-hoy">
        <div className="mer-fila"><h3 className="cnt-subtitulo">Anotado hoy · {anotadas}</h3><button type="button" className="cnt-link mer-solo-celular" aria-expanded={verHoy} onClick={() => setVerHoy(x => !x)}>{verHoy ? 'Cerrar' : 'Ver'}</button></div>
        <div className="mer-hoy-lista">
          {hoy?.deEstaTablet !== false && <p className="cnt-nota">Sin leer la base: acá ves solo lo que anotó esta tablet.</p>}
          <ul className="mer-filas">
            {cola.filter(x => x.deshecha && !x.rechazo).map(x => <li key={x.id} data-testid={`merma-${x.id}`}><span>{x.nombre} · {cantidadTexto(x.cantidad, x.unidad, x.enKilos ? x.tecleado : null)} · falta deshacer: no se sabe si llegó</span></li>)}
            {vivas.slice().reverse().map(x => (
              <li key={x.id} data-testid={`merma-${x.id}`}>
                <span>{x.nombre} · {cantidadTexto(x.cantidad, x.unidad, x.enKilos ? x.tecleado : null)} · {motivoTexto(x.motivo, x.nota)} · {horaCR(x.anotada_en)}{x.intentos === 0 && !mermas.sinSenal ? '' : ' · falta mandar'}</span>
                {hecho?.id !== x.id && <button type="button" className="cnt-accion texto" onClick={() => deshacer(x.id)}>Deshacer</button>}
              </li>
            ))}
            {deHoy.filter(f => f.dia === hoy?.hoy).map(f => <Fila key={f.id} f={f} abierta={anulando === f.id} mandando={mandando} onAbrir={setAnulando} onAnular={anular} />)}
          </ul>
          {deHoy.some(f => f.dia !== hoy?.hoy) && <><p className="cnt-etq">Ayer</p>
            <ul className="mer-filas">{deHoy.filter(f => f.dia !== hoy?.hoy).map(f => <Fila key={f.id} f={f} abierta={anulando === f.id} mandando={mandando} onAbrir={setAnulando} onAnular={anular} />)}</ul></>}
        </div>
      </div>
      <p className="cnt-nota">El recorte de limpieza no se anota: ya está en la receta. La comida del personal y las cortesías tampoco van acá.</p>
      <div className="cnt-pie">{salir}</div>
    </section>
  )
}

function Fila({ f, abierta, mandando, onAbrir, onAnular }: { f: FilaMerma; abierta: boolean; mandando: boolean; onAbrir: (id: string | null) => void; onAnular: (id: string, m: MotivoAnular) => void }) {
  return (
    <li data-testid={`merma-${f.id}`} className={f.anulada ? 'anulada' : undefined}>
      <span>{f.anulada ? <><s>{f.nombre} · {cantidadTexto(f.cantidad, f.unidad, f.kilos)} · {motivoTexto(f.motivo, f.nota)}</s> · anulada</> : <>{f.nombre} · {cantidadTexto(f.cantidad, f.unidad, f.kilos)} · {motivoTexto(f.motivo, f.nota)} · {horaCR(f.momento)}</>}</span>
      {!f.anulada && !abierta && <button type="button" className="cnt-accion texto" onClick={() => onAbrir(f.id)}>Anular</button>}
      {abierta && (
        <div className="cnt-pregunta" role="group" aria-label="Anular">
          <p><strong>¿Anular esta merma?</strong></p>
          <div className="cnt-pie">{MOTIVOS_ANULAR.map(m => <button key={m} type="button" className="cnt-accion" disabled={mandando} onClick={() => onAnular(f.id, m)}>{TEXTO_ANULAR[m]}</button>)}
            <button type="button" className="cnt-accion texto" onClick={() => onAbrir(null)}>Volver</button></div>
        </div>
      )}
    </li>
  )
}
