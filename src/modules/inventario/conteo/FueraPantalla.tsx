// Recetario PR 12 (mig 326) · «Comida del personal y cortesías». La misma pantalla en la tablet (el jefe del área) y para gerencia (con su sesión, y
// además puede elegir el día). Comida del turno: «Igual que ayer» → «Listo». Cortesía que el PoS no dice qué fue: la cortesía → el plato.
// Se anota el plato y cuánto, nunca quién comió. Sin un solo colón: los costos los ve gerencia en «Consumo» (FueraGerencia).
import { useEffect, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { horaCR } from '../../../shared/utils'
import type { ItemFuera } from './colaFuera'
import { leerTecleado, NOMBRE_AREA, numeroTexto, type Area } from './conteoLogica'
import { useFrenoToques } from './frenoToques'
import { buscar, claveCosa, cuanto, diaCorto, diaYTurno, menosDias, NOMBRE_MAX, NOTA_MAX, preguntaDe, queEs, TEXTO_POR_QUE, TEXTO_TURNO, textoIgual, textoPregunta, ultimaDe,
  type Anotada, type Cosa, type Motivo, type PorQue, type Pregunta, type SinDetalle } from './fueraLogica'
import type { Fuera } from './useFuera'
import './fuera.css'

const uuid = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16) }))
const relojMs = () => Date.now()
const CADA_MS = 60_000
const SIN_SENAL = 'Sin señal: queda guardado en esta tablet y sale solo cuando vuelva.'
const SIN_SENAL_GERENCIA = 'Sin señal: sale solo cuando vuelva, si dejás abierta esta pantalla.'
export const TITULO_FUERA = 'Comida del personal y cortesías'

/** En el inicio de la tablet: un botón por área, siempre (es de todos los turnos), y lo que quedó sin resolver. */
export function BotonesFuera({ areas, fuera, onAbrir }: { areas: readonly Area[]; fuera: Fuera; onAbrir: (a: Area) => void }) {
  const conBoton = areas.filter(a => (fuera.leido.get(a)?.datos?.jefes.length ?? 0) > 0 || fuera.cola.some(x => x.area === a))
  const mal = fuera.cola.filter(x => x.rechazo && !x.porCredencial).length
  const espera = fuera.cola.filter(x => x.porCredencial || (!x.rechazo && (x.intentos > 0 || fuera.sinSenal))).length
  if (conBoton.length === 0 && fuera.cola.length === 0) return null
  return (
    <div className="cnt-mensaje fue-inicio" data-testid="botones-fuera">
      {conBoton.map(a => <button key={a} type="button" className="cnt-accion enc-boton" onClick={() => onAbrir(a)}>{TITULO_FUERA}{areas.length > 1 ? ` · ${NOMBRE_AREA[a]}` : ''}</button>)}
      {mal > 0 && <Aviso tipo="error" titulo={`${mal === 1 ? 'Una anotación no se guardó' : `${mal} anotaciones no se guardaron`}.`}>Entrá a «{TITULO_FUERA}» para ver por qué.</Aviso>}
      {espera > 0 && <Aviso tipo="atencion" titulo={`${espera === 1 ? 'Una anotación sin enviar' : `${espera} anotaciones sin enviar`}.`}>Sale sola cuando haya señal, con esta app abierta.</Aviso>}
    </div>
  )
}

type Lista = 'comidas' | 'platos' | 'productos'
interface Elegido { cosa: Cosa; texto: string; id: string }

export function FueraPantalla({ area, fuera, onSalir, inicio = 'personal' }: { area: Area; fuera: Fuera; onSalir: () => void; inicio?: Motivo }) {
  const gerencia = fuera.modo === 'gerencia'
  const sinSenal = gerencia ? SIN_SENAL_GERENCIA : SIN_SENAL
  const { refrescar } = fuera
  useEffect(() => {
    void refrescar(area)
    const mirar = () => { if (document.visibilityState !== 'hidden') void refrescar(area) }
    document.addEventListener('visibilitychange', mirar)
    const t = window.setInterval(() => void refrescar(area), CADA_MS)
    return () => { document.removeEventListener('visibilitychange', mirar); window.clearInterval(t) }
  }, [area, refrescar])

  const [motivo, setMotivo] = useState<Motivo>(inicio)
  const [lista, setLista] = useState<Lista>('comidas')
  const [buscado, setBuscado] = useState('')
  const [elegido, setElegido] = useState<Elegido | null>(null)
  const [detalle, setDetalle] = useState<SinDetalle | null>(null)
  const [anoche, setAnoche] = useState(false)
  const [porQue, setPorQue] = useState<PorQue | null>(null)
  const [nota, setNota] = useState('')
  const [pregunta, setPregunta] = useState<Pregunta | null>(null)
  const [ya, setYa] = useState<ReadonlySet<Pregunta['que']>>(new Set())
  const [nueva, setNueva] = useState<string | null>(null)
  const [dicho, setAviso] = useState<{ tipo: 'hecho' | 'atencion' | 'error'; texto: string; id?: string } | null>(null)
  const [anulando, setAnulando] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [jefe, setJefe] = useState<string | null>(null)
  const [diaElegido, setDia] = useState<string | null>(null)
  const [, tic] = useState(0)
  useEffect(() => { const t = window.setInterval(() => tic(x => x + 1), CADA_MS); return () => window.clearInterval(t) }, [])

  const aviso = dicho?.id && fuera.cola.some(x => x.id === dicho.id && x.rechazo) ? null : dicho      // «Anotado» no convive con «No se guardó»
  const leido = fuera.leido.get(area)
  const d = leido?.datos ?? null
  const ahora = diaYTurno(relojMs() + (d?.desfase ?? 0))      // la pantalla queda abierta: el turno y el día se miran al dibujar
  const quien = gerencia ? null : d && d.jefes.length === 1 ? d.jefes[0].id : jefe
  const nombre = d?.jefes.find(j => j.id === quien)?.nombre ?? null
  const l = d?.listas && (gerencia || quien) ? d.listas : null
  const propias = fuera.propias(area)
  const enCola = new Set(propias.map(x => x.id))
  const corregidas = new Set(fuera.cola.flatMap(x => (x.corrige && !x.rechazo ? [x.corrige] : [])))      // las reemplaza una que está saliendo
  const porAnular = new Set(fuera.cola.flatMap(x => (x.anular && !x.rechazo ? [x.id] : [])))                  // ya están en la base y la anulación todavía no salió
  const todas = [...propias, ...(l?.anotado ?? []).filter(x => !enCola.has(x.id)).map(x => (porAnular.has(x.id) ? { ...x, anulada: true } : x))].filter(x => !corregidas.has(x.id))
  const forma = !d ? 'cargando' : !l ? 'quien' : pregunta ? `pregunta:${pregunta.que}` : `${motivo}:${detalle?.factura ?? ''}:${elegido?.id ?? lista}:${porQue ?? ''}:${anulando ?? ''}`
  const { toques } = useFrenoToques({ revisando: false, producto: elegido ? claveCosa(elegido.cosa) : null, forma })

  const cosas = !l ? [] : detalle ? [...l.platos].sort((x, y) => Number(y.receta === detalle.antes) - Number(x.receta === detalle.antes))
    : motivo === 'cortesia' && lista === 'comidas' ? l.platos : l[lista]
  const encontradas = buscar(cosas, buscado)

  const limpiar = () => { setElegido(null); setAnoche(false); setDetalle(null); setPorQue(null); setNota(''); setPregunta(null); setYa(new Set()); setBuscado(''); setNueva(null); setAnulando(null) }
  const irA = (m: Motivo) => { limpiar(); setAviso(null); setMotivo(m); setLista(m === 'personal' ? 'comidas' : 'platos') }
  const elegir = (cosa: Cosa, cantidad = 1) => { setAviso(null); setPregunta(null); setYa(new Set()); setAnulando(null); setElegido({ cosa, texto: numeroTexto(cantidad), id: uuid() }) }
  const cantidad = elegido ? leerTecleado(elegido.texto) ?? 0 : 0
  const paso = (n: number) => { if (elegido) { setPregunta(null); setElegido({ ...elegido, texto: numeroTexto(Math.max(1, Math.floor(cantidad) + n)) }) } }

  function guardar(cosa: Cosa, cuantos: number, id: string, det: SinDetalle | null, contestadas: ReadonlySet<Pregunta['que']>) {
    if (!d || (!gerencia && !quien)) return
    const otroDia = gerencia && diaElegido && diaElegido !== ahora.dia ? diaElegido : null
    const cuando = anoche ? { dia: menosDias(ahora.dia, 1), turno: 'noche' as const } : ahora
    const p = preguntaDe({ cosa, cantidad: cuantos, motivo, detalle: !!det }, otroDia ? [] : todas, otroDia || anoche ? [] : l?.pos ?? [], cuando, contestadas)
    setYa(contestadas)
    if (p) { setPregunta(p); return }
    const x: ItemFuera = { ...cosa, id, area, empleado: quien, motivo, cantidad: cuantos, porQue: det || motivo === 'personal' ? null : porQue, nota: !det && motivo === 'cortesia' && porQue === 'otro' ? nota.trim() : null,
      factura: det?.factura ?? null, codigo: det?.codigo ?? null, dia: det ? null : otroDia, anoche: !det && anoche, anotada_en: new Date(relojMs()).toISOString(), intentos: 0 }
    if (!fuera.anotar(x)) { setPregunta(null); setAviso({ tipo: 'error', texto: 'Esta tablet no lo pudo guardar. Probá de nuevo; si sigue, avisale al encargado.' }); return }
    limpiar()
    setAviso({ tipo: 'hecho', id, texto: det ? `Anotado: la cortesía del ${diaCorto(det.dia)} fue «${cosa.nombre}».` : `Anotado: ${cuanto(cuantos, cosa.unidad)} de «${cosa.nombre}» · ${queEs(motivo, x.porQue, x.nota)}${otroDia ? ` · ${diaCorto(otroDia)}` : anoche ? ' · de anoche' : ''}.` })
  }
  const listo = (contestadas = ya) => { if (elegido && cantidad > 0) guardar(elegido.cosa, cantidad, elegido.id, null, contestadas) }
  const anular = async (id: string, listo = 'Anulado. Queda a la vista, tachado.') => {
    if (ocupado) return
    setOcupado(true)
    const r = await fuera.anular(area, id)
    setOcupado(false); setAnulando(null)
    setAviso(r.tipo === 'ok' ? { tipo: 'hecho', texto: listo } : { tipo: 'error', texto: r.tipo === 'red' ? 'No hubo respuesta. Fijate si hay señal y probá de nuevo: anular dos veces no hace nada.' : r.motivo })
  }
  const corregir = (x: Anotada, deAnoche: boolean) => {
    const quedo = fuera.corregir(area, x, deAnoche, uuid())
    setAviso(quedo ? { tipo: 'hecho', texto: `Corregido: «${x.nombre}» quedó en ${deAnoche ? 'la noche de ayer' : 'este día'}.` } : { tipo: 'error', texto: 'Esta tablet no lo pudo guardar. Probá de nuevo.' })
  }
  const crear = async () => {
    const n = (nueva ?? '').trim()
    if (n.length < 3 || ocupado) return
    setOcupado(true)
    const id = uuid(); const r = await fuera.comidaNueva(area, id, n)
    setOcupado(false)
    if (!r.ok) { setAviso({ tipo: 'error', texto: r.error }); return }
    setNueva(null); setBuscado(''); elegir({ receta: r.id, producto: null, nombre: r.nombre, unidad: 'porcion' }, 10)
  }

  const sePierde = gerencia && fuera.cola.length > 0      // la cola de gerencia no queda guardada en la computadora
  const salir = <button type="button" className="cnt-accion" onClick={() => { limpiar(); if (jefe) fuera.elegirJefe(area, null); onSalir() }}>{sePierde ? 'Salir sin enviar (se pierde)' : gerencia ? 'Volver a «Consumo»' : 'Volver al inicio'}</button>
  const titulo = <h2 className="cnt-titulo">{TITULO_FUERA} · {NOMBRE_AREA[area]} · hoy, {diaCorto(ahora.dia)}</h2>
  if (!d || (!l && (gerencia || d.jefes.length === 0))) return (
    <section className="cnt est cnt-paso fue" data-testid="fuera">
      {titulo}
      {!leido ? <p className="cnt-nota" role="status">Cargando…</p> : <Aviso tipo={leido.error ? 'error' : 'atencion'} titulo={leido.error ?? `${NOMBRE_AREA[area]} no tiene un jefe marcado: lo marca el encargado en «Lugares».`} />}
      <div className="cnt-pie">{leido?.error && <button type="button" className="cnt-accion primaria" onClick={() => void refrescar(area)}>Probar de nuevo</button>}{salir}</div>
    </section>
  )
  if (!l) return (
    <section className="cnt est cnt-paso fue" data-testid="fuera" {...toques}>
      {titulo}
      <h3 className="cnt-subtitulo">¿Quién anota?</h3>
      <div className="cnt-opciones nombres">{d.jefes.map(j => <button key={j.id} type="button" className="cnt-opcion" onClick={() => { setJefe(j.id); fuera.elegirJefe(area, j.id) }}>{j.nombre}</button>)}</div>
      {quien && <p className="cnt-nota" role="status">{leido?.guardado ? leido.error : 'Cargando…'}</p>}
      <div className="cnt-pie">{salir}</div>
    </section>
  )

  const noHubo = area === 'cocina' && motivo === 'personal' && !todas.some(x => x.motivo === 'personal' && !x.anulada && x.dia === ahora.dia) ? { marca: fuera.sinComida(area, ahora.dia) } : null
  const decirNoHubo = () => { const quedo = fuera.noHubo(area, uuid()); setAviso(quedo ? null : { tipo: 'error', texto: 'Esta tablet no lo pudo guardar. Probá de nuevo.' }) }
  const ultima = motivo === 'personal' ? ultimaDe(d, propias, ahora) : null
  const hoy = todas.filter(x => x.dia === ahora.dia); const ayer = todas.filter(x => x.dia === menosDias(ahora.dia, 1))
  const sinDetalle = l.sinDetalle.filter(x => !propias.some(p => !p.anulada && fuera.cola.some(c => c.id === p.id && c.factura === x.factura && c.codigo === x.codigo)))
  const fila = (x: Anotada) => <Fila key={x.id} x={x} sinEnviar={enCola.has(x.id) || porAnular.has(x.id)} abierta={anulando === x.id} ocupado={ocupado} onAbrir={setAnulando} onAnular={id => void anular(id)}
    turno={gerencia || x.delPos || x.anulada ? null : x.dia === ahora.dia && x.turno === 'mediodia' ? 'anoche' : x.dia === menosDias(ahora.dia, 1) && x.turno === 'noche' && diaYTurno(Date.parse(x.momento)).dia === ahora.dia ? 'hoy' : null} onTurno={corregir} />
  const pestanas: [Lista, string][] = motivo === 'personal' ? [['comidas', 'Una comida del día'], ['platos', 'Un plato de la carta'], ['productos', 'Un producto']] : [['platos', area === 'barra' ? 'Un trago' : 'Un plato'], ['productos', 'Un producto']]
  return (
    <section className="cnt est cnt-paso fue" data-testid="fuera" {...toques}>
      {titulo}
      {nombre && <p className="cnt-quien">Anota: <strong>{nombre}</strong>{d.jefes.length > 1 && <> <button type="button" className="cnt-link" onClick={() => { limpiar(); setJefe(null); fuera.elegirJefe(area, null) }}>cambiar</button></>}</p>}
      <div className="fue-tabs" role="group" aria-label="Qué se anota">
        {(['personal', 'cortesia'] as const).map(m => <button key={m} type="button" aria-pressed={motivo === m} className={`cnt-opcion${motivo === m ? ' activa' : ''}`} onClick={() => irA(m)}>{m === 'personal' ? 'Comida del personal' : `Cortesía${sinDetalle.length > 0 ? ` (${sinDetalle.length} sin decir qué fue)` : ''}`}</button>)}
      </div>
      <div className="fue-aviso" aria-live="polite">
        {aviso && <div className="fue-hecho"><Aviso tipo={aviso.tipo} titulo={aviso.texto}>{aviso.tipo === 'hecho' && aviso.id && fuera.sinSenal ? sinSenal : null}</Aviso>
          {aviso.id && <button type="button" className="cnt-accion" disabled={ocupado} onClick={() => void anular(aviso.id!)}>Deshacer</button>}</div>}
        {!aviso && fuera.sinSenal && propias.length > 0 && <Aviso tipo="atencion" titulo={sinSenal} />}
        {leido?.guardado && !aviso && <p className="cnt-nota">Sin leer la base: se ve lo último que guardó esta tablet.</p>}
      </div>
      {fuera.cola.filter(x => x.area === area && x.rechazo).map(x => <Rechazada key={x.id} x={x} onReintentar={() => fuera.reintentar(x.id)} onDescartar={() => fuera.descartar(x.id)} />)}

      <div className="fue-cuerpo">
        <div className="fue-form">
          {pregunta && elegido ? (
            <div className="cnt-pregunta" role="group" aria-label="Revisar antes de anotar" data-testid="fuera-pregunta">
              <p><strong>{textoPregunta(pregunta, elegido.cosa, cantidad, motivo)}</strong></p>
              <div className="cnt-pie">
                <button type="button" className="cnt-accion" onClick={() => listo(new Set([...ya, pregunta.que]))}>{pregunta.que === 'raro' ? 'Sí' : pregunta.que === 'pos' ? 'Sí, es aparte' : 'Sí, es otra'}</button>
                <button type="button" className="cnt-accion primaria" onClick={() => { if (pregunta.que === 'raro') { setPregunta(null); return } limpiar(); setAviso({ tipo: 'hecho', texto: 'Bien: no se anotó de nuevo.' }) }}>{pregunta.que === 'raro' ? 'Corregir' : 'No, es la misma'}</button>
              </div>
            </div>
          ) : elegido ? (
            <div className="fue-elegido" data-testid="fuera-elegido">
              <p className="fue-que"><strong>{elegido.cosa.nombre}</strong> <button type="button" className="cnt-link" onClick={() => { setElegido(null); setPorQue(null) }}>cambiar</button></p>
              <div className="fue-cuantos">
                <button type="button" className="cnt-tecla" aria-label="Uno menos" disabled={cantidad <= 1} onClick={() => paso(-1)}>−</button>
                <input className="cnt-buscar-campo" type="text" inputMode="decimal" autoComplete="off" aria-label="Cuánto" value={elegido.texto} onFocus={e => e.target.select()} onChange={e => setElegido({ ...elegido, texto: e.target.value.slice(0, 7) })} />
                <button type="button" className="cnt-tecla" aria-label="Uno más" onClick={() => paso(1)}>+</button>
                <span>{cuanto(cantidad, elegido.cosa.unidad).replace(/^\S+\s/, '')}</span>
              </div>
              {motivo === 'cortesia' && <>
                <p className="cnt-etq">¿Por qué?</p>
                <div className="fue-porque">{(Object.keys(TEXTO_POR_QUE) as PorQue[]).map(p => <button key={p} type="button" aria-pressed={porQue === p} className={`cnt-opcion${porQue === p ? ' activa' : ''}`} onClick={() => setPorQue(p)}>{TEXTO_POR_QUE[p]}</button>)}</div>
                {porQue === 'otro' && <input className="cnt-buscar-campo fue-nota" value={nota} maxLength={NOTA_MAX} autoFocus autoComplete="off" aria-label="Contá qué pasó, sin nombres" placeholder="Contá qué pasó, sin nombres" onChange={e => setNota(e.target.value)} />}
              </>}
              {!gerencia && ahora.turno === 'mediodia' && <div className="fue-tabs chicas" role="group" aria-label="De qué turno es">
                {[false, true].map(v => <button key={String(v)} type="button" aria-pressed={anoche === v} className={`cnt-opcion${anoche === v ? ' activa' : ''}`} onClick={() => { setPregunta(null); setAnoche(v) }}>{v ? 'De anoche' : 'De hoy'}</button>)}</div>}
              {gerencia && <label className="cnt-local">Día <input type="date" value={diaElegido ?? ahora.dia} max={ahora.dia} min={menosDias(ahora.dia, 60)} onChange={e => setDia(e.target.value || null)} /></label>}
              <button type="button" className="cnt-accion primaria fue-listo" disabled={cantidad <= 0 || (motivo === 'cortesia' && (!porQue || (porQue === 'otro' && !nota.trim())))} onClick={() => listo()}>Listo</button>
            </div>
          ) : (
            <>
              {detalle ? <p className="fue-que"><strong>¿Qué fue «{detalle.nombre}»{detalle.cantidad !== 1 && ` × ${numeroTexto(detalle.cantidad)}`}, del {diaCorto(detalle.dia)}?</strong> <button type="button" className="cnt-link" onClick={limpiar}>volver</button></p> : <>
                {motivo === 'personal' && <h3 className="cnt-subtitulo">¿Qué comió el personal en este turno?</h3>}
                {ultima && <button type="button" className="cnt-opcion fue-igual" data-testid="fuera-igual" onClick={() => elegir(ultima, ultima.cantidad)}><strong>{textoIgual(ultima, ahora)}</strong><span>«{ultima.nombre}» · {cuanto(ultima.cantidad, ultima.unidad)}</span></button>}
                {noHubo && (noHubo.marca
                  ? <div className="fue-hecho" data-testid="fuera-no-hubo"><Aviso tipo="hecho" titulo="Hoy no hubo comida del personal.">{noHubo.marca.sinEnviar && fuera.sinSenal ? sinSenal : 'Si al final hubo, anotala: esto se borra solo.'}</Aviso><button type="button" className="cnt-accion" disabled={ocupado} onClick={() => void anular(noHubo.marca!.id, 'Bien: hoy quedó sin decir.')}>Deshacer</button></div>
                  : <button type="button" className="cnt-opcion" onClick={decirNoHubo}>Hoy no hubo comida</button>)}
                {motivo === 'cortesia' && sinDetalle.length > 0 && <div data-testid="fuera-sin-detalle">
                  <h3 className="cnt-subtitulo">El PoS las marcó y no dicen qué se regaló</h3>
                  <ul className="fue-filas">{sinDetalle.map(x => <li key={`${x.factura}|${x.codigo}`}><button type="button" className="cnt-opcion fue-generica" onClick={() => { limpiar(); setAviso(null); setDetalle(x) }}><span>«{x.nombre}» × {numeroTexto(x.cantidad)} · {diaCorto(x.dia)}</span><strong>Decir qué fue</strong></button></li>)}</ul>
                </div>}
                {motivo === 'cortesia' && <><h3 className="cnt-subtitulo">Una cortesía que no pasó por el PoS</h3><p className="cnt-nota">Si pasó por una cuenta, no va acá: se marca en el PoS con el plato de verdad, en cero.</p></>}
                <div className="fue-tabs chicas" role="group" aria-label="De qué lista">{pestanas.map(([k, t]) => { const activa = lista === k || (k === 'platos' && lista === 'comidas' && motivo === 'cortesia')
                  return <button key={k} type="button" aria-pressed={activa} className={`cnt-opcion${activa ? ' activa' : ''}`} onClick={() => { setLista(k); setBuscado(''); setNueva(null) }}>{t}</button> })}</div>
              </>}
              {nueva !== null ? (
                <form className="fue-nueva" onSubmit={e => { e.preventDefault(); void crear() }}>
                  <label className="cnt-etq" htmlFor="fue-nueva">¿Cómo se llama la comida?</label>
                  <input id="fue-nueva" className="cnt-buscar-campo" value={nueva} maxLength={NOMBRE_MAX} autoFocus autoComplete="off" onChange={e => setNueva(e.target.value)} />
                  <p className="cnt-nota">Se escribe una sola vez. Ya la podés anotar; qué lleva se carga después en «Recetas por revisar».</p>
                  <div className="cnt-pie"><button type="button" className="cnt-accion texto" onClick={() => setNueva(null)}>Volver</button><button type="submit" className="cnt-accion primaria" disabled={nueva.trim().length < 3 || ocupado}>Crear</button></div>
                </form>
              ) : <>
                {cosas.length > 8 && <input className="cnt-buscar-campo" type="search" value={buscado} placeholder="Buscar…" aria-label="Buscar" autoComplete="off" onChange={e => setBuscado(e.target.value)} />}
                <div className="fue-lista">
                  {encontradas.map(c => <button key={claveCosa(c)} type="button" className={`cnt-opcion${detalle && c.receta === detalle.antes ? ' activa' : ''}`}
                    onClick={() => { if (detalle) guardar(c, detalle.cantidad, uuid(), detalle, new Set()); else elegir(c) }}>{c.nombre}{detalle && c.receta === detalle.antes && <small> la última vez fue esto</small>}</button>)}
                  {!detalle && motivo === 'personal' && lista === 'comidas' && <button type="button" className="cnt-opcion fue-mas" onClick={() => setNueva('')}>+ Una comida nueva</button>}
                </div>
                {encontradas.length === 0 && <p className="cnt-nota">{buscado.trim() ? 'No hay ninguno con ese nombre.' : lista === 'comidas' && motivo === 'personal' ? 'Todavía no hay ninguna: creá la primera.' : 'No hay ninguno en esta área.'}</p>}
                {!buscado.trim() && cosas.length > encontradas.length && <p className="cnt-nota">Hay {cosas.length - encontradas.length} más: buscá por el nombre.</p>}
              </>}
            </>
          )}
        </div>
        <div className="fue-hoy" data-testid="fuera-hoy">
          <h3 className="cnt-subtitulo">Anotado hoy</h3>
          {hoy.length === 0 && l.pos.length === 0 && <p className="cnt-nota">Nada todavía.</p>}
          <ul className="fue-filas">
            {hoy.map(fila)}
            {l.pos.map((p, i) => <li key={`pos${i}`} className="del-pos"><span>Cortesía · «{p.nombre}» × {numeroTexto(p.cantidad)} · la marcó el PoS, {horaCR(p.momento)}</span></li>)}
          </ul>
          {ayer.length > 0 && <><p className="cnt-etq">Ayer</p><ul className="fue-filas">{ayer.map(fila)}</ul></>}
        </div>
      </div>
      <p className="cnt-nota">Se anota el plato y cuánto, nunca quién comió. Lo que se tiró no va acá.</p>
      <div className="cnt-pie">{salir}</div>
    </section>
  )
}

function Fila({ x, sinEnviar, abierta, ocupado, turno, onAbrir, onAnular, onTurno }: { /** A qué turno se puede pasar. */ turno: 'anoche' | 'hoy' | null; onTurno: (x: Anotada, anoche: boolean) => void; x: Anotada; sinEnviar: boolean; abierta: boolean; ocupado: boolean; onAbrir: (id: string | null) => void; onAnular: (id: string) => void }) {
  const t = `«${x.nombre}» · ${cuanto(x.cantidad, x.unidad)} · ${queEs(x.motivo, x.porQue, x.nota, x.delPos)}${x.delPos ? '' : ` · ${TEXTO_TURNO[x.turno]}`}`
  return (
    <li data-testid={`fuera-${x.id}`} className={x.anulada ? 'anulada' : undefined}>
      <span>{x.anulada ? <><s>{t}</s> · anulado</> : t}{sinEnviar && <strong> · sin enviar</strong>}
        {x.repetida && <small className="fue-repetida">Posible repetido: otra tablet, o gerencia, anotó lo mismo en este turno. Si es la misma comida, anulá una.</small>}</span>
      {!x.anulada && !abierta && <div className="fue-acciones">
        {turno && <button type="button" className="cnt-accion texto" onClick={() => onTurno(x, turno === 'anoche')}>{turno === 'anoche' ? 'Es de anoche' : 'Es de hoy'}</button>}
        <button type="button" className="cnt-accion texto" onClick={() => onAbrir(x.id)}>Anular</button></div>}
      {abierta && <div className="cnt-pie"><button type="button" className="cnt-accion peligro" disabled={ocupado} onClick={() => onAnular(x.id)}>Sí, anular</button><button type="button" className="cnt-accion" onClick={() => onAbrir(null)}>No</button></div>}
    </li>
  )
}
/** Una que la base no aceptó. Descartar borra lo único que hay de ella: se confirma. */
function Rechazada({ x, onReintentar, onDescartar }: { x: ItemFuera; onReintentar: () => void; onDescartar: () => void }) {
  const [seguro, setSeguro] = useState(false)
  const que = x.motivo === 'sin_comida' ? '«Hoy no hubo comida»' : `${cuanto(x.cantidad, x.unidad)} de «${x.nombre}»`
  if (x.porCredencial) return <Aviso tipo="atencion" titulo={`Sin enviar: ${que}.`}>Esta tablet no está habilitada: sale solo cuando el gerente la habilite de nuevo.</Aviso>
  return (
    <div className="cnt-rechazado" data-testid={`fuera-rechazada-${x.id}`}>
      <Aviso tipo="error" titulo={x.anular ? `Quedó anotado y no se pudo anular: ${que}.` : `No se guardó: ${que}.`}>{x.rechazo}</Aviso>
      <div className="cnt-pie">{x.anular ? <button type="button" className="cnt-accion" onClick={onDescartar}>Entendido</button>
        : seguro ? <><span className="cnt-nota">¿Seguro? No queda anotado en ningún lado.</span><button type="button" className="cnt-accion peligro" onClick={onDescartar}>Sí, descartar</button><button type="button" className="cnt-accion" onClick={() => setSeguro(false)}>No</button></>
          : <><button type="button" className="cnt-accion" onClick={onReintentar}>Mandar de nuevo</button><button type="button" className="cnt-accion texto" onClick={() => setSeguro(true)}>Descartar</button></>}</div>
    </div>
  )
}
