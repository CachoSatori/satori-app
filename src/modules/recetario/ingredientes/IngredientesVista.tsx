/**
 * Recetario → «Ligar ingredientes» (PR 8 de SPEC-recetario-consumo-por-producto §2.5). Dueño, contador y manager de su local
 * dicen con qué producto comprado se hace cada ingrediente, cuánto se aprovecha (solo dueño y contador, D-RI-5) y, si la
 * ficha y la compra usan medidas distintas, el dato para convertir. Un toque = un lote que se deshace.
 *
 * Dos personas a la vez: antes de mandar se vuelve a leer lo ligado; la fila que otro cambió mientras se miraba NO se manda y
 * se dice. Si justo en el medio entró otro lote, la base contesta que había algo y también se dice.
 * Se corta la señal: el lote va con el mismo id (la base no lo repite) y, al volver, se mira si había entrado.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { misLocales } from '../../../shared/api/invConteo'
import {
  deshacerLigado, leerIngredientes, leerVinculos, ligarLote, preguntar, retirarPregunta, type DatosIngredientes,
} from '../../../shared/api/recetarioIngredientes'
import FilaLigar from './FilaLigar'
import {
  armarFilas, buscarNombre, comoSeCompra, edicionDeJuego, filaEnvio, fraseDeshacer, fraseLote, huellaVinculos, juegoDeHoy, motivoTexto,
  numero, revisar, SECCIONES,
  type AreaPregunta, type Edicion, type FilaEnvio, type FilaIngrediente, type Ingrediente, type Producto, type TipoPregunta, type Vinculo,
} from './ingredientesLogica'
import './ingredientes.css'

const nuevoId = () => crypto.randomUUID()
const cuando = (iso: string) => {
  try { return new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) } catch { return '' }
}

export default function IngredientesVista({ rol }: { rol: string }) {
  const [locales, setLocales] = useState<{ id: string; nombre: string }[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [local, setLocal] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [intento, setIntento] = useState(0)
  useEffect(() => {
    let vivo = true
    void misLocales().then(r => {
      if (!vivo) return
      if (!r.ok) { setError(r.error); return }
      setError(null); setLocales(r.data); setLocal(l => l ?? (r.data.length === 1 ? r.data[0].id : null))
    })
    return () => { vivo = false }
  }, [intento])
  if (error) return <Fallo texto={error} onReintentar={() => setIntento(i => i + 1)} />
  if (!locales) return <Cargando />
  if (locales.length === 0) return <p className="field-error" role="alert" style={{ padding: '1rem 1.5rem' }}>Tu usuario no tiene un local asignado: pedile al dueño que te asigne uno.</p>
  return (
    <div className="vt-content ing" data-testid="ligar-ingredientes">
      {locales.length > 1 && (
        <div role="group" aria-label="Local" className="ing-botones">
          {locales.map(l => <button key={l.id} type="button" className={`ing-chip${l.id === local ? ' activo' : ''}`} aria-pressed={l.id === local} disabled={ocupado} onClick={() => setLocal(l.id)}>{l.nombre}</button>)}
        </div>
      )}
      {local ? <DelLocal key={local} local={local} rol={rol} onOcupado={setOcupado} /> : <p>Elegí el local: los productos que se compran son de cada uno.</p>}
    </div>
  )
}

const Cargando = () => <div className="module-loading"><span className="loading-mark">譜</span></div>
function Fallo({ texto, onReintentar }: { texto: string; onReintentar: () => void }) {
  return (
    <div role="alert" className="ing-aviso error">
      <span>{texto}</span><button type="button" className="ing-btn" onClick={onReintentar}>Reintentar</button>
    </div>
  )
}

interface Aviso { tipo: 'ok' | 'error'; texto: string; detalle?: string[]; deshacer?: string; quieto?: boolean }
/** El lote que se mandó y no tuvo respuesta: el reintento de LO MISMO va con el mismo id. */
interface Pendiente { lote: string; firma: string; ids: string[]; nombres: string[] }

function DelLocal({ local, rol, onOcupado }: { local: string; rol: string; onOcupado: (o: boolean) => void }) {
  const [datos, setDatos] = useState<DatosIngredientes | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [enLinea, setEnLinea] = useState(() => navigator.onLine !== false)
  // Lo que la persona cambió o marcó. Lo que no tocó sale de la propuesta: releer la lista no le pisa lo suyo.
  const [ediciones, setEdiciones] = useState<ReadonlyMap<string, Edicion>>(new Map())
  const [marcas, setMarcas] = useState<ReadonlyMap<string, boolean>>(new Map())
  const [cambiando, setCambiando] = useState<ReadonlySet<string>>(new Set())   // ya ligados que tocó «Cambiar»
  const [busca, setBusca] = useState('')
  const [aviso, setAviso] = useState<Aviso | null>(null)
  const [ocupado, setOcupadoAca] = useState(false)
  const pendiente = useRef<Pendiente | null>(null)
  const nombresLote = useRef(new Map<string, string[]>())
  const idsPregunta = useRef(new Map<string, string>())
  const enCurso = useRef(false)
  const cartel = useRef<HTMLDivElement>(null)
  // el botón de ligar y «Últimos lotes» están abajo y el aviso arriba: se lo trae a la vista, para que nadie se pierda un error
  useEffect(() => { if (aviso && !aviso.quieto) cartel.current?.scrollIntoView?.({ block: 'center' }) }, [aviso])
  const vivo = useRef(true)
  useEffect(() => { vivo.current = true; return () => { vivo.current = false } }, [])

  const cargar = useCallback(async () => {
    const r = await leerIngredientes(local)
    if (!vivo.current) return null
    if (!r.ok) { setError(r.error); return null }
    setError(null); setDatos(r.dato)
    return r.dato
  }, [local])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- lectura inicial: el estado cambia cuando llega la respuesta
  useEffect(() => { void cargar() }, [cargar])

  /** Olvida lo editado y marcado de esos ingredientes: vuelven a salir de lo que diga la base. */
  const soltar = useCallback((quienes: readonly string[]) => {
    const ids = new Set(quienes)
    const sin = <T,>(m: ReadonlyMap<string, T>) => new Map([...m].filter(([k]) => !ids.has(k)))
    setEdiciones(sin); setMarcas(sin); setCambiando(s => new Set([...s].filter(k => !ids.has(k))))
  }, [])
  /** ¿El lote sin respuesta había entrado? Si entró, lo dice con su «Deshacer». */
  const revisarPendiente = useCallback(async (): Promise<'entro' | 'no_esta' | 'sin_leer'> => {
    const p = pendiente.current
    const d = await cargar()
    if (!d) return 'sin_leer'
    const l = p && d.vinculos.lotes.find(x => x.id === p.lote)
    if (!p || !l) return 'no_esta'
    pendiente.current = null
    nombresLote.current.set(p.lote, p.nombres)
    soltar(p.ids)
    setAviso({ tipo: 'ok', texto: `Lo que mandaste sí llegó: ${fraseLote({ ligados: l.ligados, yaEstaban: 0, rechazados: 0, faltaUnDato: 0 })}`, deshacer: l.ligados > 0 ? l.id : undefined })
    return 'entro'
  }, [cargar, soltar])
  useEffect(() => {
    const on = () => { setEnLinea(true); if (pendiente.current && !enCurso.current) void revisarPendiente() }
    const off = () => setEnLinea(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [revisarPendiente])

  const productos = useMemo(() => new Map((datos?.productos ?? []).map(p => [p.id, p])), [datos])
  const filas = useMemo(() => {
    if (!datos) return []
    const base = armarFilas(datos.ingredientes, productos, datos.vinculos, datos.preguntas)
    const ya = new Set(base.map(f => f.ing.id))
    // los que tocó «Cambiar» se editan igual que los demás, arriba de todo
    const extra = [...cambiando].filter(id => !ya.has(id)).flatMap((id): FilaIngrediente[] => {
      const vs = datos.vinculos.ingredientes.filter(v => v.insumoId === id)
      if (vs.length === 0) return []
      const ing: Ingrediente = datos.ingredientes.find(i => i.id === id)
        ?? { id, nombre: vs[0].insumo, base: vs[0].insumoBase, fichas: 0, areas: [], ejemplo: null, frena: null }
      const propuesta = edicionDeJuego(juegoDeHoy(vs, datos.vinculos.hoy))
      return [{ ing, seccion: 'cambiar', propuesta, candidatos: propuesta.productos.map(p => p.id), marcadaDeEntrada: false, dijo: null,
        pendientes: datos.preguntas.filter(q => q.insumoId === id && q.estado === 'pendiente') }]
    })
    return [...extra, ...base]
  }, [datos, productos, cambiando])

  useEffect(() => { if (cambiando.size > 0) document.querySelector('[data-testid="seccion-cambiar"]')?.scrollIntoView?.({ block: 'start' }) }, [cambiando])

  if (error && !datos) return <Fallo texto={error} onReintentar={() => { setError(null); void cargar() }} />
  if (!datos) return <Cargando />

  const ligados = new Set(datos.vinculos.ingredientes.map(v => v.insumoId))
  const sinProducto = datos.ingredientes.filter(i => !ligados.has(i.id)).length
  const edicionDe = (f: FilaIngrediente) => ediciones.get(f.ing.id) ?? f.propuesta
  const marcada = (f: FilaIngrediente) => marcas.get(f.ing.id) ?? f.marcadaDeEntrada
  const marcadas = filas.filter(marcada)
  const malas = marcadas.filter(f => !revisar(f.ing, edicionDe(f), productos).ok)
  const puedeAprovecha = rol === 'owner' || rol === 'contador'
  const marcar = (ids: string[], si: boolean) => setMarcas(m => new Map([...m, ...ids.map(id => [id, si] as const)]))
  const ocupar = (o: boolean) => { enCurso.current = o; if (vivo.current) { setOcupadoAca(o); onOcupado(o) } }

  function editar(f: FilaIngrediente, e: Edicion, marca?: boolean) {
    setEdiciones(m => new Map(m).set(f.ing.id, e))
    const r = revisar(f.ing, e, productos)
    // un número raro o que no sirve desmarca la fila: hay que mirarla y volver a marcarla
    if (marca !== undefined) marcar([f.ing.id], marca && r.ok)
    else if (marcada(f) && (!r.ok || r.raro)) marcar([f.ing.id], false)
  }

  async function ligar() {
    if (enCurso.current) return
    ocupar(true); setAviso(null)
    try { await ligarMarcadas() } finally { ocupar(false) }
  }
  async function ligarMarcadas() {
    const armar = (fs: FilaIngrediente[]): FilaEnvio[] => fs.map(f => filaEnvio(f.ing, edicionDe(f)!, productos, puedeAprovecha))
    let van = marcadas
    let envio = armar(van)
    // Quedó un lote sin respuesta: primero se mira si había entrado.
    if (pendiente.current && pendiente.current.firma !== JSON.stringify(envio)) {
      const que = await revisarPendiente()
      if (que === 'sin_leer') setAviso({ tipo: 'error', texto: SIN_RESPUESTA })
      if (que !== 'no_esta') return
      pendiente.current = null
    }
    const cambiaron: string[] = []
    if (!pendiente.current) {
      // ¿alguien ligó alguno de estos mientras se miraba la lista?
      const ahora = await leerVinculos(local)
      if (!vivo.current) return
      if (!ahora.ok) { setAviso({ tipo: 'error', texto: `${ahora.error} No se ligó nada.` }); return }
      van = marcadas.filter(f => {
        const igual = huellaVinculos(ahora.dato.ingredientes, f.ing.id) === huellaVinculos(datos!.vinculos.ingredientes, f.ing.id)
        if (!igual) cambiaron.push(f.ing.nombre)
        return igual
      })
      envio = armar(van)
    }
    const otros = cambiaron.length === 0 ? [] : [`${cambiaron.map(n => `«${n}»`).join(', ')}: otra persona lo cambió mientras mirabas; no se tocó. Mirá cómo quedó.`]
    if (van.length === 0) {
      soltar(marcadas.map(f => f.ing.id)); await cargar()
      if (vivo.current) setAviso({ tipo: 'error', texto: 'No se ligó ninguno.', detalle: otros })
      return
    }
    const nombres = van.map(f => f.ing.nombre)
    const p: Pendiente = pendiente.current ?? { lote: nuevoId(), firma: JSON.stringify(envio), ids: van.map(f => f.ing.id), nombres }
    pendiente.current = p
    const r = await ligarLote(p.lote, local, envio)
    if (!vivo.current) return
    if (!r.ok) {
      if (!r.red) { pendiente.current = null; setAviso({ tipo: 'error', texto: r.error }); return }
      if (await revisarPendiente() !== 'entro' && vivo.current) setAviso({ tipo: 'error', texto: SIN_RESPUESTA, detalle: otros })
      return
    }
    pendiente.current = null
    nombresLote.current.set(p.lote, nombres)
    const de = (i: number) => van[i - 1]
    const habia = r.dato.filas.filter(f => f.resultado === 'ligado' && f.habia && de(f.i) && !ligados.has(de(f.i).ing.id)).map(f => de(f.i).ing.nombre)
    const detalle = [
      ...r.dato.filas.filter(f => f.resultado === 'rechazado').map(f => `«${de(f.i)?.ing.nombre ?? 'Ingrediente'}»: ${motivoTexto(f.motivo)}.`),
      ...otros,
      ...(habia.length ? [`${habia.map(n => `«${n}»`).join(', ')}: otra persona lo ligó en ese mismo momento y quedó lo tuyo. «Deshacer» vuelve a lo anterior.`] : []),
    ]
    // las rechazadas conservan lo que se escribió, sin marcar
    const rechazadas = new Set(r.dato.filas.filter(f => f.resultado === 'rechazado').flatMap(f => de(f.i)?.ing.id ?? []))
    soltar(marcadas.map(f => f.ing.id).filter(id => !rechazadas.has(id)))
    marcar([...rechazadas], false)
    const d = await cargar()
    if (!vivo.current) return
    if (r.dato.repetido && r.dato.ligados > 0 && d && !d.vinculos.lotes.some(l => l.id === p.lote)) {
      setAviso({ tipo: 'error', texto: 'Ese lote se ligó y después alguien lo deshizo: no quedó ligado. Si va igual, marcalos y tocá de nuevo.' })
      return
    }
    setAviso({ tipo: r.dato.ligados + r.dato.yaEstaban === 0 ? 'error' : 'ok', texto: fraseLote(r.dato), detalle, deshacer: r.dato.ligados > 0 ? p.lote : undefined })
  }
  async function deshacer(lote: string) {
    if (enCurso.current) return
    ocupar(true)
    try {
      const r = await deshacerLigado(lote)
      if (!vivo.current) return
      setAviso(r.ok ? { tipo: 'ok', texto: fraseDeshacer(r.dato, nombresLote.current.get(lote)) }
        : { tipo: 'error', texto: r.red ? 'No llegó la respuesta: puede que se haya deshecho o que no. Cuando vuelva la señal, mirá «Últimos lotes».' : r.error })
      await cargar()
    } finally { ocupar(false) }
  }
  async function pedirAlJefe(f: FilaIngrediente, area: AreaPregunta, tipo: TipoPregunta, producto: string | null) {
    if (enCurso.current) return
    ocupar(true)
    try {
      const k = [f.ing.id, area, tipo, producto].join('|')
      const id = idsPregunta.current.get(k) ?? nuevoId()
      idsPregunta.current.set(k, id)   // sin respuesta, el reintento va con el mismo id
      const r = await preguntar(id, local, area, f.ing.id, tipo, producto)
      if (!vivo.current) return
      if (r.ok || !r.red) idsPregunta.current.delete(k)
      if (!r.ok) { setAviso({ tipo: 'error', texto: r.error }); return }
      marcar([f.ing.id], false)
      setAviso({ tipo: 'ok', quieto: true, texto: r.dato.yaEstaba ? 'Esa pregunta ya estaba hecha: falta que la contesten.' : `Pregunta guardada para el jefe de ${area === 'barra' ? 'Barra' : 'Cocina'}. Lo que conteste vuelve acá como sugerencia.` })
      await cargar()
    } finally { ocupar(false) }
  }
  async function retirar(id: string) {
    if (enCurso.current) return
    ocupar(true)
    try {
      const r = await retirarPregunta(id)
      if (!vivo.current) return
      setAviso(!r.ok ? { tipo: 'error', texto: r.error } : { tipo: 'ok', texto: r.dato.yaRespondida ? 'El jefe ya la había contestado: mirá la sugerencia.' : 'Pregunta retirada.' })
      await cargar()
    } finally { ocupar(false) }
  }

  const visibles = busca.trim() ? new Set(buscarNombre(filas.map(f => ({ id: f.ing.id, nombre: f.ing.nombre })), busca).map(x => x.id)) : null
  const seVe = (f: FilaIngrediente) => !visibles || visibles.has(f.ing.id)
  const lotes = datos.vinculos.lotes.filter(l => l.tipo === 'ingredientes' && l.ligados > 0)
  const bloqueado = ocupado || !enLinea

  return (
    <div>
      <p className="ing-resumen" data-testid="ing-resumen">
        <b>{sinProducto}</b> de {datos.ingredientes.length} ingredientes sin producto.
        {!datos.conVenta && sinProducto > 0 && ' Van por cuántas fichas los llevan: cuando se ligue lo que se vende, se ordenan por la venta que frenan.'}
      </p>
      {!puedeAprovecha && <p className="ing-nota">«Se aprovecha» lo cargan el dueño y el contador.</p>}
      {!enLinea && <p role="status" className="ing-aviso error">Sin señal: ves la última lista. Ligar, deshacer y preguntar esperan la señal.</p>}
      {error && enLinea && <Fallo texto={`${error} Lo que ves es la última lista.`} onReintentar={() => void cargar()} />}
      {aviso && (
        <div ref={cartel} role="status" data-testid="ing-aviso" className={`ing-aviso ${aviso.tipo}`}>
          <div>
            {aviso.texto}
            {!!aviso.detalle?.length && <ul>{aviso.detalle.map((d, i) => <li key={i}>{d}</li>)}</ul>}
          </div>
          {aviso.deshacer && <button type="button" className="ing-btn" disabled={bloqueado} onClick={() => void deshacer(aviso.deshacer!)}>Deshacer</button>}
        </div>
      )}
      <input type="search" className="ing-campo ing-buscar" aria-label="Buscar ingrediente" placeholder="🔍 Buscar ingrediente" value={busca} onChange={e => setBusca(e.target.value)} />

      {SECCIONES.map(s => {
        const fs = filas.filter(f => f.seccion === s.id && seVe(f))
        if (fs.length === 0) return null
        const enLote = s.id === 'mismo' || s.id === 'jefe'
        // «Marcar todos» no pasa por alto lo que hay que mirar: un número raro o una pregunta sin contestar
        const marcables = fs.filter(f => { const r = revisar(f.ing, edicionDe(f), productos); return r.ok && !r.raro && f.pendientes.length === 0 })
        const todos = marcables.length > 0 && marcables.every(marcada)
        return (
          <section key={s.id} data-testid={`seccion-${s.id}`} aria-label={s.titulo} className="ing-seccion">
            <div className="ing-seccion-cab">
              <h3>{s.titulo} · {fs.length}</h3>
              {enLote && marcables.length > 0 && <button type="button" className="ing-btn" disabled={ocupado} onClick={() => marcar(marcables.map(f => f.ing.id), !todos)}>{todos ? 'Desmarcar todos' : 'Marcar todos'}</button>}
            </div>
            <p className="ing-nota">{s.nota}</p>
            <ul className="ing-lista">
              {fs.map(f => (
                <FilaLigar key={f.ing.id} f={f} e={edicionDe(f)} productos={productos} lista={datos.productos} marcada={marcada(f)}
                  puedeAprovecha={puedeAprovecha} ocupado={ocupado} sinSenal={!enLinea}
                  onMarcar={si => marcar([f.ing.id], si)} onEditar={(e, m) => editar(f, e, m)}
                  onPreguntar={(a, t, p) => void pedirAlJefe(f, a, t, p)} onRetirar={id => void retirar(id)}
                  onCancelar={cambiando.has(f.ing.id) ? () => soltar([f.ing.id]) : undefined} />
              ))}
            </ul>
          </section>
        )
      })}
      {filas.length === 0 && <p>Todos los ingredientes de las fichas tienen su producto y no falta ningún dato.</p>}
      {filas.length > 0 && visibles?.size === 0 && <p>Ninguno de los que faltan se llama así. Puede estar en «Ya ligados».</p>}

      <YaLigados vinculos={datos.vinculos.ingredientes} hoy={datos.vinculos.hoy} productos={productos} busca={busca}
        ocultar={new Set(filas.map(f => f.ing.id))} ocupado={ocupado} onCambiar={id => { setCambiando(s => new Set([...s, id])) }} />

      {lotes.length > 0 && (
        <section aria-label="Últimos lotes" data-testid="ing-lotes" className="ing-seccion">
          <h3>Últimos lotes (30 días)</h3>
          <ul className="ing-lista">
            {lotes.map(l => (
              <li key={l.id} className="ing-lote">
                <span>{cuando(l.hechoEn)} · {l.ligados === 1 ? '1 ingrediente' : `${l.ligados} ingredientes`}{l.yo ? ' · lo hiciste vos' : ''}</span>
                {(l.yo || puedeAprovecha) && <button type="button" className="ing-btn" disabled={bloqueado} onClick={() => void deshacer(l.id)}>Deshacer</button>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {filas.length > 0 && (
        <div className="ing-pie">
          <button type="button" className="ing-btn fuerte ancho" data-testid="ligar-marcados" disabled={bloqueado || marcadas.length === 0 || malas.length > 0} onClick={() => void ligar()}>
            {ocupado ? 'Un momento…' : marcadas.length === 0 ? 'Ninguno marcado' : marcadas.length === 1 ? 'Ligar el marcado' : `Ligar los ${marcadas.length} marcados`}
          </button>
          {malas.length > 0 && <p className="field-error" role="alert">Revisá {malas.map(f => `«${f.ing.nombre}»`).slice(0, 3).join(', ')}{malas.length > 3 ? '…' : ''}: hay un dato que no sirve.</p>}
        </div>
      )}
    </div>
  )
}
const SIN_RESPUESTA = 'No llegó la respuesta: puede que se haya ligado o que no. Cuando vuelva la señal, tocá de nuevo; no se liga dos veces.'

function YaLigados({ vinculos, hoy, productos, ocultar, busca, ocupado, onCambiar }: {
  vinculos: readonly Vinculo[]; hoy: string; productos: ReadonlyMap<string, Producto>; ocultar: ReadonlySet<string>; busca: string; ocupado: boolean
  onCambiar: (insumo: string) => void
}) {
  const juegos = useMemo(() => {
    const m = new Map<string, Vinculo[]>()
    for (const v of vinculos) m.set(v.insumoId, [...(m.get(v.insumoId) ?? []), v])
    return [...m].map(([id, vs]) => ({ id, nombre: vs[0].insumo, juego: juegoDeHoy(vs, hoy) }))
  }, [vinculos, hoy])
  const todos = juegos.filter(j => !ocultar.has(j.id))
  const lista = busca.trim() ? buscarNombre(todos, busca) : todos
  if (lista.length === 0) return null
  return (
    <details className="ing-seccion" data-testid="ya-ligados" open={busca.trim() !== '' || undefined}>
      <summary><h3>Ya ligados · {lista.length}</h3></summary>
      <ul className="ing-lista">
        {lista.map(j => (
          <li key={j.id} className="ing-lote" data-testid="ya-ligado">
            <span>
              <b>{j.nombre}</b>{' → '}
              {j.juego.map(v => (v.destino === 'no_se_compra' ? 'no se compra'
                : `${v.producto ?? ''}${productos.get(v.productoId ?? '') ? ` (${comoSeCompra(productos.get(v.productoId!)!)})` : ''} · se aprovecha ${numero(v.rendimiento * 100)} %${v.revisado ? '' : ', sin revisar'}`)).join(' + ')}
            </span>
            <button type="button" className="ing-btn" disabled={ocupado} onClick={() => onCambiar(j.id)}>Cambiar</button>
          </li>
        ))}
      </ul>
    </details>
  )
}
