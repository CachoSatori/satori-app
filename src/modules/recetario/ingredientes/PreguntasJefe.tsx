/**
 * «Preguntas de gerencia» (PR 8 de SPEC-recetario-consumo-por-producto §2.5): el jefe del área dice con qué producto hace un
 * ingrediente o cuánto pesa. En la tablet, dentro de «Pendientes del jefe»; con usuario, en Recetario → «Por revisar».
 *  · Una pregunta abierta por vez; al contestar se abre la que sigue. Lo que contesta es una sugerencia: no liga nada.
 *  · Primero queda guardado en el aparato y después se manda. Nunca dice «enviada» sin la confirmación de la base.
 *  · Sin costos, precios ni proveedores: solo nombres (lista blanca de `parsearPreguntasJefe`).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { Teclado } from '../../inventario/conteo/Teclado'
import { useFrenoToques } from '../../inventario/conteo/frenoToques'
import { borrarAparato, borrarRespuesta, guardarPreguntas, guardarRespuesta, respuestasGuardadas } from '../jefe/almacenJefe'
import { avisoRaro, buscarNombre, leerDato, NOMBRE_AREA, numero, unidadDato, type AreaPregunta } from './ingredientesLogica'
import {
  conTeclaDato, dondeDe, guardadas, mandarGuardadas, opcionesDe, textoDe,
  type DatosPreguntas, type FuentePreguntas, type OpcionProducto, type PreguntaJefe, type RespuestaJefe,
} from './preguntasLogica'
import '../jefe/recetasJefe.css'
import './ingredientes.css'

type Nota = { tipo: 'hecho' | 'info' | 'error'; texto: string } | null

export default function PreguntasJefe({ fuente, area, onSalir, volver = '‹ Pendientes del jefe' }: {
  fuente: FuentePreguntas; area: AreaPregunta; onSalir: () => void; volver?: string
}) {
  const [datos, setDatos] = useState<DatosPreguntas | null>(null)
  const [jefes, setJefes] = useState<DatosPreguntas['jefes']>([])
  const [jefe, setJefe] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sinSenal, setSinSenal] = useState(false)
  const [nota, setNota] = useState<Nota>(null)
  const [abierta, setAbierta] = useState<string | null>(null)
  const [mandando, setMandando] = useState(false)
  // las que la base confirmó en esta visita: la lista que se está leyendo puede ser de antes
  const [listas, setListas] = useState<ReadonlySet<string>>(new Set())
  const [vuelta, setVuelta] = useState(0)
  const vivo = useRef(true)
  const ocupado = useRef(false)
  // la base manda los jefes solo cuando todavía no se eligió uno: se guardan con la lista, para elegir también sin señal
  const quienes = useRef<DatosPreguntas['jefes']>([])
  useEffect(() => { vivo.current = true; return () => { vivo.current = false } }, [])
  const sesion = fuente.modo === 'sesion'

  const revocado = useCallback((texto: string) => {
    if (!sesion) fuente.onNoHabilitado?.(borrarAparato())
    setDatos(null); setError(texto)
  }, [fuente, sesion])

  useEffect(() => {
    let sigue = true
    void (async () => {
      const donde = dondeDe(fuente, area)
      const e = await mandarGuardadas(fuente, area)
      if (!sigue) return
      if (e.noHabilitado) { revocado(e.noHabilitado); return }
      const r = await fuente.leer(area, jefe)
      if (!sigue) return
      if (r.ok) {
        setSinSenal(false); setError(null)
        if (r.data.preguntas === null) {
          setJefes(r.data.jefes); quienes.current = r.data.jefes
          if (r.data.jefes.length === 1) setJefe(r.data.jefes[0].id); else setDatos(r.data)
          return
        }
        guardarPreguntas(donde, { ...r.data, jefes: quienes.current.length ? quienes.current : guardadas(donde)?.jefes ?? [] })
        setDatos(r.data)
        return
      }
      if (r.noHabilitado) { revocado(r.error); return }
      const g = r.red ? guardadas(donde) : null
      if (g) {
        setSinSenal(true); setDatos(g); setJefes(g.jefes); quienes.current = g.jefes
        if (!sesion && !jefe && g.jefes.length === 1) setJefe(g.jefes[0].id)
        return
      }
      setError(r.red ? 'Sin señal: las preguntas se leen cuando vuelva.' : r.error)
    })()
    return () => { sigue = false }
  }, [fuente, area, jefe, vuelta, revocado, sesion])

  useEffect(() => {
    const on = () => setVuelta(v => v + 1)
    window.addEventListener('online', on)
    return () => window.removeEventListener('online', on)
  }, [])

  const donde = dondeDe(fuente, area)
  const g = respuestasGuardadas(donde)
  const porContestar = (datos?.preguntas ?? []).filter(q => !listas.has(q.id) && !g.some(x => x.id === q.id && !x.error))
  const actual = porContestar.find(q => q.id === abierta) ?? porContestar[0] ?? null
  // el segundo toque de un doble toque no contesta la pregunta que apareció abajo del dedo
  const { toques } = useFrenoToques({ revisando: false, forma: actual?.id ?? (datos ? 'nada' : 'cargando'), producto: actual?.id ?? null })

  async function contestar(q: PreguntaJefe, r: RespuestaJefe, dice: string) {
    if (ocupado.current) return
    ocupado.current = true
    setMandando(true); setNota(null)
    const quedo = guardarRespuesta(donde, { v: 1, id: q.id, empleado: sesion ? null : jefe, ...r, pregunta: textoDe(q), dice, porSenal: false, error: null, cerrada: false })
    const e = await mandarGuardadas(fuente, area, q.id)
    ocupado.current = false
    if (!vivo.current) return
    setMandando(false)
    if (e.noHabilitado) { revocado(e.noHabilitado); return }
    const sigue = respuestasGuardadas(donde).find(x => x.id === q.id)
    if (!sigue) { setListas(s => new Set([...s, q.id])); setSinSenal(false); setNota({ tipo: 'hecho', texto: 'Enviada a gerencia. ¡Gracias!' }) }
    else if (sigue.error) setNota({ tipo: 'error', texto: sigue.error })
    else setNota(quedo ? { tipo: 'info', texto: 'Sin señal: quedó guardada, sin enviar. Sale sola cuando vuelva.' }
      : { tipo: 'error', texto: 'Sin señal, y este equipo no tiene lugar para guardar: no cierres la app hasta que se envíe.' })
    setAbierta(null)
  }

  const titulo = `Preguntas de gerencia · ${NOMBRE_AREA[area]}`
  const pie = <div className="cnt-pie"><button type="button" className="cnt-accion texto" onClick={onSalir}>Volver</button></div>
  if (error) return (
    <section className="cnt est cnt-paso rj pg" data-testid="pg-error">
      <h2 className="cnt-titulo">{titulo}</h2>
      <Aviso tipo="error" titulo={error} />
      <div className="cnt-pie">
        <button type="button" className="cnt-accion" onClick={() => { setError(null); setVuelta(v => v + 1) }}>Probar de nuevo</button>
        <button type="button" className="cnt-accion texto" onClick={onSalir}>Volver</button>
      </div>
    </section>
  )
  if (!datos) return <p className="cnt-nota" role="status">Cargando las preguntas…</p>
  if (!sesion && !jefe) return (
    <section className="cnt est cnt-paso rj pg" data-testid="pg-quien">
      <h2 className="cnt-titulo">{titulo}</h2>
      {jefes.length === 0 ? <Aviso tipo="error" titulo={`Contesta el jefe de ${NOMBRE_AREA[area]}, y no hay uno marcado en este local.`} /> : (
        <>
          <h3 className="cnt-subtitulo">¿Quién contesta?</h3>
          <div className="cnt-opciones nombres">
            {jefes.map(j => <button key={j.id} type="button" className="cnt-opcion" onClick={() => { setDatos(null); setJefe(j.id) }}>{j.nombre}</button>)}
          </div>
        </>
      )}
      {pie}
    </section>
  )

  const sinEnviar = g.filter(x => !x.cerrada && !x.error)
  // lo que ya no se puede contestar (la contestó otro, la retiraron o no es más de esta área) se dice, no desaparece
  const cerradas = g.filter(x => x.cerrada || (x.error && !porContestar.some(q => q.id === x.id)))
  const quien = jefes.find(j => j.id === jefe)?.nombre
  return (
    <section className="cnt est cnt-paso rj pg" data-testid="pg-lista" {...toques}>
      <header className="cnt-encabezado">
        <button type="button" className="cnt-link" onClick={onSalir}>{volver}</button>
        <h2 className="cnt-titulo">{titulo}</h2>
        {quien && <span className="cnt-quien">Contesta: <strong>{quien}</strong>{jefes.length > 1 && <> <button type="button" className="cnt-link" onClick={() => setJefe(null)}>Cambiar</button></>}</span>}
      </header>
      {sinSenal && <Aviso tipo="info" titulo="Sin señal: son las últimas preguntas leídas. Podés contestar; se envía cuando vuelva." />}
      {nota && <Aviso tipo={nota.tipo} titulo={nota.texto} />}
      {sinEnviar.length > 0 && (
        <div className="rj-bloque" data-testid="pg-sin-enviar">
          <span className="rj-etq">Sin enviar ({sinEnviar.length})</span>
          {sinEnviar.map(x => <p key={x.id} className="pg-guardada">{x.pregunta} <b>{x.dice}</b></p>)}
          <button type="button" className="cnt-accion" disabled={mandando} onClick={() => { setNota(null); setVuelta(v => v + 1) }}>Enviar ahora</button>
        </div>
      )}
      {cerradas.map(x => (
        <div key={x.id} className="rj-bloque" data-testid="pg-cerrada">
          <p className="pg-guardada">{x.pregunta} <b>{x.dice}</b></p>
          <Aviso tipo="info" titulo={x.error ?? ''} />
          <button type="button" className="cnt-accion texto" onClick={() => { borrarRespuesta(donde, x.id); setVuelta(v => v + 1) }}>Entendido</button>
        </div>
      ))}
      {porContestar.length === 0 && <p className="cnt-nota">No quedan preguntas por contestar en {NOMBRE_AREA[area]}.</p>}
      {porContestar.map(q => (q.id === actual?.id
        ? <Contestar key={q.id} q={q} productos={datos.productos} ocupado={mandando} onListo={(r, dice) => void contestar(q, r, dice)} />
        : <button key={q.id} type="button" className="cnt-accion pg-otra" onClick={() => { setNota(null); setAbierta(q.id) }}>{textoDe(q)} ›</button>))}
      {pie}
    </section>
  )
}

function Contestar({ q, productos, ocupado, onListo }: {
  q: PreguntaJefe; productos: readonly OpcionProducto[]; ocupado: boolean; onListo: (r: RespuestaJefe, dice: string) => void
}) {
  const noSe = () => onListo({ noSe: true }, 'No sé')
  return (
    <div className="rj-bloque pg-abierta" data-testid="pg-pregunta" aria-busy={ocupado}>
      <h3 className="rj-hoja-titulo">{textoDe(q)}</h3>
      {q.tipo === 'con_que_producto'
        ? <ConQue q={q} productos={productos} ocupado={ocupado} onListo={onListo} onNoSe={noSe} />
        : <Cuanto tipo={q.tipo} ocupado={ocupado} onListo={onListo} onNoSe={noSe} />}
    </div>
  )
}

function ConQue({ q, productos, ocupado, onListo, onNoSe }: {
  q: PreguntaJefe; productos: readonly OpcionProducto[]; ocupado: boolean; onListo: (r: RespuestaJefe, dice: string) => void; onNoSe: () => void
}) {
  const [elegidos, setElegidos] = useState<string[]>([])
  const [mas, setMas] = useState<string[]>([])
  const [busca, setBusca] = useState<string | null>(null)
  const sugeridos = opcionesDe(q, productos).map(p => p.id)
  const visibles = [...new Set([...sugeridos, ...mas])].flatMap(id => productos.find(p => p.id === id) ?? [])
  const tocar = (id: string) => setElegidos(e => (e.includes(id) ? e.filter(x => x !== id) : e.length < 10 ? [...e, id] : e))
  const buscador = busca !== null || visibles.length === 0
  const hallados = buscarNombre(productos, busca ?? '', 8)
  return (
    <>
      <p className="cnt-nota">Tocá uno o más.</p>
      <div className="cnt-opciones">
        {visibles.map(p => (
          <button key={p.id} type="button" className={`cnt-opcion${elegidos.includes(p.id) ? ' activa' : ''}`} aria-pressed={elegidos.includes(p.id)} disabled={ocupado} onClick={() => tocar(p.id)}>
            {elegidos.includes(p.id) ? '☑ ' : '☐ '}{p.nombre}
          </button>
        ))}
      </div>
      {buscador ? (
        <>
          <input type="search" className="cnt-buscar-campo" aria-label="Buscar producto" placeholder="🔍 Buscar entre lo que contás" value={busca ?? ''} onChange={e => setBusca(e.target.value)} />
          {(busca ?? '').trim() !== '' && hallados.length === 0 && <p className="cnt-nota">No hay ninguno con ese nombre entre lo que cuenta tu área. Si no está, tocá «No sé».</p>}
          <div className="cnt-opciones">
            {hallados.filter(p => !visibles.some(v => v.id === p.id)).map(p => (
              <button key={p.id} type="button" className="cnt-opcion" disabled={ocupado} onClick={() => { setMas(m => [...m, p.id]); tocar(p.id); setBusca(null) }}>{p.nombre}</button>
            ))}
          </div>
        </>
      ) : <button type="button" className="cnt-accion texto" disabled={ocupado} onClick={() => setBusca('')}>Otro…</button>}
      <div className="cnt-pie">
        <button type="button" className="cnt-accion" disabled={ocupado} onClick={onNoSe}>No sé</button>
        <button type="button" className="cnt-accion primaria" disabled={ocupado || elegidos.length === 0}
          onClick={() => onListo({ productos: elegidos }, elegidos.map(id => productos.find(p => p.id === id)?.nombre ?? '').join(' + '))}>{ocupado ? 'Enviando…' : 'Listo'}</button>
      </div>
    </>
  )
}

function Cuanto({ tipo, ocupado, onListo, onNoSe }: {
  tipo: 'peso_litro' | 'peso_unidad' | 'ml_unidad'; ocupado: boolean; onListo: (r: RespuestaJefe, dice: string) => void; onNoSe: () => void
}) {
  const [texto, setTexto] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [duda, setDuda] = useState<{ aviso: string; valor: number } | null>(null)
  const unidad = unidadDato(tipo)
  const mandar = (v: number) => onListo({ numero: v }, `${numero(v)} ${unidad}`)
  function listo() {
    const r = leerDato(texto)
    if (!r.ok) { setError(r.vacio ? 'Escribí el número, o tocá «No sé».' : r.error); return }
    const aviso = avisoRaro(tipo, r.valor)
    if (aviso) setDuda({ aviso, valor: r.valor }); else mandar(r.valor)
  }
  if (duda) return (
    <div data-testid="pg-duda">
      <Aviso tipo="atencion" titulo={duda.aviso} />
      <div className="cnt-pie">
        <button type="button" className="cnt-accion" disabled={ocupado} onClick={() => setDuda(null)}>Corregir</button>
        <button type="button" className="cnt-accion primaria" disabled={ocupado} onClick={() => mandar(duda.valor)}>{ocupado ? 'Enviando…' : `Sí, son ${numero(duda.valor)} ${unidad}`}</button>
      </div>
    </div>
  )
  return (
    <>
      {error && <Aviso tipo="error" titulo={error} />}
      <fieldset disabled={ocupado} className="pg-teclado">
        <Teclado texto={texto} fraccion={null} conFraccion={false} unidad={unidad} onTecla={k => { setError(null); setTexto(t => conTeclaDato(t, k)) }}
          onFraccion={() => {}} onListo={listo} onVaciar={() => setTexto('')} />
      </fieldset>
      <div className="cnt-pie"><button type="button" className="cnt-accion" disabled={ocupado} onClick={onNoSe}>No sé</button></div>
    </>
  )
}
