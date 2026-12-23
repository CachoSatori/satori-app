/**
 * Recetario → «Ligar ingredientes» (PR 8 de SPEC-recetario-consumo-por-producto §2.5). Dueño, contador y manager de su local
 * dicen con qué producto comprado se hace cada ingrediente, cuánto se aprovecha (solo dueño y contador, D-RI-5) y, si la
 * ficha y la compra usan medidas distintas, el dato para convertir. Un toque = un lote que se deshace.
 *
 *  · Marcar o editar fija lo que se estaba viendo: releer la lista no lo cambia por otra sugerencia (`Eleccion`).
 *  · Cada lectura pasa por `reconciliar`: lo que otra persona tocó, un producto que cambió de medida o una sugerencia que ya
 *    no es la misma quedan sin marcar, y se dice. Antes de ligar se relee: solo va lo que sigue igual.
 *  · Se corta la señal o la respuesta no llega (hay tope): se busca el lote; si entró, se repite su id y la base contesta qué
 *    pasó con cada fila, sin ligar de nuevo.
 *  · Salir no pierde nada: lo elegido y el lote sin respuesta quedan en `borrador.ts`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { misLocales } from '../../../shared/api/invConteo'
import {
  deshacerLigado, leerIngredientes, ligarLote, preguntar, retirarPregunta, type DatosIngredientes,
} from '../../../shared/api/recetarioIngredientes'
import { guardarBorrador, leerBorrador, sinMandar, type Borrador, type Pendiente } from './borrador'
import FilaLigar from './FilaLigar'
import {
  aprovechaDistinto, buscarNombre, comoSeCompra, conOrigen, edicionDe, estaMarcada, filaEnvio, fraseDeshacer, fraseLote, huellas, juegoDeHoy, listaDe, motivoTexto,
  numero, pisados, quienCambio, reconciliar, recordar, revisar, SECCIONES, vigentesDe,
  type AreaPregunta, type Edicion, type Eleccion, type FilaIngrediente, type Lectura as LecturaBase, type Producto, type ResultadoLote, type TipoPregunta, type Vinculo,
} from './ingredientesLogica'
import './ingredientes.css'

const nuevoId = () => crypto.randomUUID()
const cuando = (iso: string) => {
  try { return new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) } catch { return '' }
}

export default function IngredientesVista({ rol, usuario, localInicial = null }: { rol: string; usuario: string; /** El que estaba elegido en «Salud». */ localInicial?: string | null }) {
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
      setError(null); setLocales(r.data); setLocal(l => l ?? (r.data.length === 1 ? r.data[0] : r.data.find(x => x.id === localInicial))?.id ?? null)
    })
    return () => { vivo = false }
  }, [intento, localInicial])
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
      {local ? <DelLocal key={local} local={local} rol={rol} usuario={usuario} onOcupado={setOcupado} /> : <p>Elegí el local: los productos que se compran son de cada uno.</p>}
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
type Lectura = DatosIngredientes & Pick<LecturaBase, 'revisados'>
type Ocupado = 'ligando' | 'comprobando' | 'otro'

function DelLocal({ local, rol, usuario, onOcupado }: { local: string; rol: string; usuario: string; onOcupado: (o: boolean) => void }) {
  const [datos, setDatos] = useState<Lectura | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [enLinea, setEnLinea] = useState(() => navigator.onLine !== false)
  // Lo elegido vive en el borrador (sobrevive a salir de la pantalla); el estado es su copia para dibujar.
  const borrador = useCallback(() => leerBorrador(usuario, local), [usuario, local])
  const [copia, setCopia] = useState<Borrador>(borrador)
  const guardar = useCallback((x: Partial<Borrador>) => { guardarBorrador(usuario, local, x); setCopia(leerBorrador(usuario, local)) }, [usuario, local])
  const [retomadas, setRetomadas] = useState<readonly string[]>(() => sinMandar(borrador()))
  const [nota, setNota] = useState<string[]>([])
  const [busca, setBusca] = useState('')
  const [aviso, setAviso] = useState<Aviso | null>(null)
  const [ocupado, setOcupadoAca] = useState<Ocupado | null>(null)
  const nombresLote = useRef(new Map<string, string[]>())
  const idsPregunta = useRef(new Map<string, string>())
  const enCurso = useRef(false)
  const vivo = useRef(true)
  const pedido = useRef(0)
  const datosRef = useRef<Lectura | null>(null)
  const cartel = useRef<HTMLDivElement>(null)
  // el botón de ligar y «Últimos lotes» están abajo y el aviso arriba: se lo trae a la vista, para que nadie se pierda un error
  useEffect(() => { if (aviso && !aviso.quieto) cartel.current?.scrollIntoView?.({ block: 'center' }) }, [aviso])

  const puedeAprovecha = rol === 'owner' || rol === 'contador'
  const empezar = (que: Ocupado) => {
    if (enCurso.current) return false
    enCurso.current = true; setOcupadoAca(que); onOcupado(true)
    return true
  }
  const terminar = () => { enCurso.current = false; if (vivo.current) { setOcupadoAca(null); onOcupado(false) } }
  const elegir = useCallback((cambios: readonly (readonly [string, Eleccion | null])[]) => {
    const m = new Map(borrador().elecciones)
    for (const [id, x] of cambios) if (x) m.set(id, x); else m.delete(id)
    guardar({ elecciones: m })
  }, [borrador, guardar])
  /** Olvida lo decidido de esos ingredientes: vuelven a salir de lo que diga la base. */
  const soltar = useCallback((ids: readonly string[]) => {
    elegir(ids.map(id => [id, null]))
    guardar({ cambiando: new Set([...borrador().cambiando].filter(k => !ids.includes(k))) })
  }, [elegir, guardar, borrador])

  /** Lee todo y revisa qué decisiones siguen valiendo. Si se pidió otra lectura después, esta no toca la pantalla. */
  const cargar = useCallback(async (): Promise<Lectura | null> => {
    const n = ++pedido.current
    const r = await leerIngredientes(local)
    if (!vivo.current || n !== pedido.current) return null
    if (!r.ok) { setError(r.error); return null }
    const b = borrador(); const revisados = recordar(b.revisados, r.dato.vinculos)
    const d: Lectura = { ...r.dato, revisados: vigentesDe(revisados, r.dato.vinculos) }
    // lo que puso nuestro propio lote sin respuesta no es «de otro»: lo cuenta `contar`
    const propios = new Set(d.vinculos.ingredientes.filter(v => v.lote !== null && v.lote === b.pendiente?.lote).map(v => v.insumoId))
    const x = reconciliar({ filas: datosRef.current ? listaDe(datosRef.current, b.cambiando) : [], visto: b.visto }, d, b.elecciones, b.cambiando, propios)
    guardar({ elecciones: x.elecciones, cambiando: x.cambiando, visto: huellas(d.vinculos.ingredientes), revisados })
    const quien = (que: string) => x.deOtro.filter(id => quienCambio(id, b.visto?.get(id) ?? '', d.vinculos) === que)
    const [vos, otra, alguien] = [quien('vos'), quien('otra'), quien('alguien')]
    const nombres = (ids: string[]) => ids.map(id => `«${[d, datosRef.current].flatMap(y => y?.ingredientes ?? []).find(i => i.id === id)?.nombre
      ?? d.vinculos.ingredientes.find(v => v.insumoId === id)?.insumo ?? 'un ingrediente'}»`).join(', ')
    const dice = [
      ...(otra.length > 0 ? [`Otra persona cambió lo ligado mientras mirabas: ${nombres(otra)}. Lo tuyo se descartó y no se tocó lo suyo: mirá cómo quedó.`] : []),
      ...(vos.length > 0 ? [`Ya lo habías ligado vos, en otro envío o en otra ventana: ${nombres(vos)}. Lo que tenías sin mandar se descartó: mirá cómo quedó.`] : []),
      ...(alguien.length > 0 ? [`Cambió lo que estaba ligado: ${nombres(alguien)}. Lo que tenías sin mandar se descartó: mirá cómo quedó.`] : []),
      ...(x.medida.length > 0 ? [`Cambió la medida del producto: ${nombres(x.medida)}. Quedó sin marcar y sin el número: hay que contestarlo de nuevo.`] : []),
      ...(x.cambiaron.length > 0 ? [`La sugerencia cambió al releer la lista: ${nombres(x.cambiaron)}. Quedó sin marcar, para que la mires.`] : []),
    ]
    datosRef.current = d
    setError(null); setDatos(d)
    if (dice.length > 0) setNota(y => [...y, ...dice])
    return d
  }, [local, borrador, guardar])

  /** ¿El lote sin respuesta había entrado? Si entró, repite el MISMO id: la base no liga de nuevo y contesta lo que pasó. */
  async function revisarPendiente(p: Pendiente): Promise<'entro' | 'no_esta' | 'sin_saber'> {
    if (vivo.current) setOcupadoAca('comprobando')
    const d = await cargar()
    if (!d || !vivo.current) return 'sin_saber'
    if (!d.vinculos.lotes.some(l => l.id === p.lote)) return 'no_esta'
    const r = await ligarLote(p.lote, local, p.filas)
    if (!vivo.current || (!r.ok && r.red)) return 'sin_saber'
    if (r.ok) { await contar(r.dato, p, 'Lo que mandaste sí llegó: ', []); return 'entro' }
    guardar({ pendiente: null })
    setAviso({ tipo: 'error', texto: `Lo que mandaste llegó, pero no se pudo leer qué pasó con cada uno: mirá «Últimos lotes». ${r.error}` })
    return 'entro'
  }
  /** Al volver la señal o a la pantalla. */
  async function comprobar() {
    const p = borrador().pendiente
    if (!p || !empezar('comprobando')) return
    try { if (await revisarPendiente(p) !== 'entro' && vivo.current) setAviso({ tipo: 'error', texto: SIN_RESPUESTA }) } finally { terminar() }
  }
  const comprobarRef = useRef(comprobar)
  useEffect(() => { comprobarRef.current = comprobar })
  useEffect(() => {
    vivo.current = true
    // eslint-disable-next-line react-hooks/set-state-in-effect -- lectura inicial: el estado cambia cuando llega la respuesta
    void (borrador().pendiente ? comprobarRef.current() : cargar())
    return () => { vivo.current = false; enCurso.current = false; onOcupado(false) }
  }, [cargar, borrador, onOcupado])
  useEffect(() => {
    const on = () => { setEnLinea(true); void comprobarRef.current() }
    const off = () => setEnLinea(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])
  // Cerrar o recargar sí pierde lo elegido: pregunta el navegador.
  const porPerder = sinMandar(copia).length > 0 || ocupado === 'ligando'
  useEffect(() => {
    if (!porPerder) return
    const f = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', f)
    return () => window.removeEventListener('beforeunload', f)
  }, [porPerder])

  const { elecciones, cambiando } = copia
  const productos = useMemo(() => new Map((datos?.productos ?? []).map(p => [p.id, p])), [datos])
  const filas = useMemo(() => (datos ? listaDe(datos, cambiando) : []), [datos, cambiando])
  const [irACambiar, setIrACambiar] = useState(0)
  useEffect(() => { if (irACambiar > 0) document.querySelector('[data-testid="seccion-cambiar"]')?.scrollIntoView?.({ block: 'start' }) }, [irACambiar])

  if (error && !datos) return <Fallo texto={error} onReintentar={() => { setError(null); void (borrador().pendiente ? comprobar() : cargar()) }} />
  if (!datos) return <Cargando />

  const ligados = new Set(datos.vinculos.ingredientes.map(v => v.insumoId))
  const sinProducto = datos.ingredientes.filter(i => !ligados.has(i.id)).length
  const edicion = (f: FilaIngrediente) => edicionDe(f, elecciones.get(f.ing.id))
  const marcada = (f: FilaIngrediente) => estaMarcada(f, elecciones.get(f.ing.id))
  const marcadas = filas.filter(marcada)
  const malas = marcadas.filter(f => !revisar(f.ing, edicion(f), productos).ok)
  /** Marcar fija lo que se está viendo; desmarcar no pierde lo que ya se había editado. */
  const conMarca = (f: FilaIngrediente, marca: boolean) => {
    const e = elecciones.get(f.ing.id)?.edicion ?? null
    const editada = e !== null && JSON.stringify(e) !== JSON.stringify(f.propuesta)
    return [f.ing.id, { marca, edicion: marca ? edicion(f) : editada ? e : null }] as const
  }

  function editar(f: FilaIngrediente, nueva: Edicion, marca?: boolean) {
    const e = conOrigen(nueva, f)
    const antes = revisar(f.ing, edicion(f), productos)
    const r = revisar(f.ing, e, productos)
    // un número raro, uno que no sirve o un dato que ahora falta desmarcan la fila: hay que mirarla y volver a marcarla
    const sigue = marcada(f) && r.ok && !r.raro && !(r.faltaDato && !antes.faltaDato)
    elegir([[f.ing.id, { marca: marca === undefined ? sigue : marca && r.ok, edicion: e }]])
  }

  async function ligar() {
    if (marcadas.length === 0 || !empezar('ligando')) return
    setAviso(null); setNota([]); setRetomadas([])
    try { await mandar() } finally { terminar() }
  }
  async function mandar() {
    const envioDe = (f: FilaIngrediente, b: Borrador, ps: ReadonlyMap<string, Producto>) => filaEnvio(f.ing, edicionDe(f, b.elecciones.get(f.ing.id))!, ps, puedeAprovecha)
    // lo que se aceptó, tal como se veía al tocar
    const aceptado = new Map(marcadas.map(f => [f.ing.id, JSON.stringify(envioDe(f, copia, productos))]))
    const p0 = borrador().pendiente
    if (p0) {
      const que = await revisarPendiente(p0)
      if (que === 'entro' || !vivo.current) return
      if (que === 'sin_saber') { setAviso({ tipo: 'error', texto: SIN_RESPUESTA }); return }
      setOcupadoAca('ligando')
    }
    // Se relee (si no se acaba de leer): `reconciliar` desmarca lo que cambió. Va solo lo que sigue marcado y es lo mismo que se aceptó.
    const d = p0 ? datosRef.current : await cargar()
    if (!vivo.current) return   // salió antes de mandar: lo elegido sigue en el borrador
    if (!d) { setAviso({ tipo: 'error', texto: 'No se pudo releer la lista. No se ligó nada: probá de nuevo.' }); return }
    const b = borrador(); const ps = new Map(d.productos.map(x => [x.id, x]))
    const van = listaDe(d, b.cambiando).filter(f => estaMarcada(f, b.elecciones.get(f.ing.id)) && revisar(f.ing, edicionDe(f, b.elecciones.get(f.ing.id)), ps).ok
      && aceptado.get(f.ing.id) === JSON.stringify(envioDe(f, b, ps)))
    const fuera = marcadas.filter(f => !van.some(x => x.ing.id === f.ing.id)).map(f => `«${f.ing.nombre}»`)
    const noFueron = fuera.length > 0 ? [`No se ${fuera.length === 1 ? 'mandó' : 'mandaron'}, porque algo cambió mientras mirabas: ${fuera.join(', ')}.`] : []
    if (van.length === 0) { setAviso({ tipo: 'error', texto: 'No se ligó ninguno.', detalle: noFueron }); return }
    const envio = van.map(f => envioDe(f, b, ps))
    // Mientras haya un lote sin respuesta se usa SIEMPRE su id, también si ahora se manda otra cosa: la base acepta un id una
    // sola vez, así que el envío viejo que llega tarde ya no liga (o, si llegó primero, contesta «repetido» con lo suyo).
    const p: Pendiente = {
      lote: p0?.lote ?? nuevoId(), filas: envio, mezcla: !!p0 && (p0.mezcla || JSON.stringify(p0.filas) !== JSON.stringify(envio)),
      nombres: new Map([...(p0?.nombres ?? []), ...van.map(f => [f.ing.id, f.ing.nombre] as const)]), visto: huellas(d.vinculos.ingredientes),
      aprovecha: new Map([...(p0?.aprovecha ?? []), ...van.flatMap(f => edicionDe(f, b.elecciones.get(f.ing.id))!.productos.flatMap(x =>
        (envio.find(y => y.insumo_id === f.ing.id)?.productos?.find(y => y.producto_id === x.id)?.rendimiento === undefined ? [[`${f.ing.id}|${x.id}`, x.aprovechaAntes] as const] : [])))]),
    }
    guardar({ pendiente: p })
    const r = await ligarLote(p.lote, local, envio)
    if (!vivo.current) return   // salió mientras ligaba: queda pendiente y se comprueba al volver
    if (!r.ok) {
      if (!r.red) { guardar({ pendiente: null }); setAviso({ tipo: 'error', texto: r.error, detalle: noFueron }); return }
      if (await revisarPendiente(p) !== 'entro' && vivo.current) setAviso({ tipo: 'error', texto: SIN_RESPUESTA, detalle: noFueron })
      return
    }
    await contar(r.dato, p, '', noFueron)
  }
  /** Lo que pasó con cada fila. Lo ligado sale de la lista; lo rechazado queda con lo que se escribió, sin marcar. */
  async function contar(r: ResultadoLote, p: Pendiente, antes: string, noFueron: string[]) {
    // por ingrediente y no por posición: si entró un envío anterior con este id, las filas son las de aquél
    const nombre = (id: string) => `«${p.nombres.get(id) ?? 'Ingrediente'}»`
    nombresLote.current.set(p.lote, r.filas.map(f => p.nombres.get(f.insumoId) ?? ''))
    const malas = r.filas.filter(f => f.resultado === 'rechazado')
    soltar(r.filas.filter(f => f.resultado !== 'rechazado').map(f => f.insumoId))
    elegir(malas.map(f => [f.insumoId, { marca: false, edicion: borrador().elecciones.get(f.insumoId)?.edicion ?? null }]))
    // con el lote todavía «pendiente», la lectura sabe que esos vínculos son nuestros
    guardar({ pendiente: p })
    const d = await cargar()
    if (!vivo.current) return   // salió antes de verlo: sigue pendiente y se cuenta al volver
    // sin releer no se sabe qué vínculos son los nuestros: sigue pendiente, y «Reintentar» lo vuelve a contar
    if (d) guardar({ pendiente: null })
    if (r.repetido && r.ligados > 0 && d && !d.vinculos.lotes.some(l => l.id === r.lote)) {
      setAviso({ tipo: 'error', texto: 'Ese lote se ligó y después alguien lo deshizo: no quedó ligado. Si va igual, marcalos y tocá de nuevo.' })
      return
    }
    const encima = pisados(r.filas, p.visto)
    const ligadas = r.filas.filter(f => f.resultado === 'ligado').map(f => f.insumoId)
    const anterior = p.mezcla && r.repetido
    const distinto = d ? aprovechaDistinto(p.aprovecha, new Set(ligadas), d.vinculos) : []
    const detalle = [
      ...(anterior && ligadas.length > 0 ? [`Quedó ligado: ${ligadas.map(nombre).join(', ')}. Miralo en «Ya ligados»: puede no ser lo último que elegiste.`] : []),
      ...distinto.map(x => `${nombre(x.insumoId)}, con «${x.producto}»: se aprovecha ${numero(x.pct)} %, lo último que se había revisado.`),
      ...malas.map(f => `${nombre(f.insumoId)}: ${motivoTexto(f.motivo)}.`), ...noFueron,
      ...(encima.length ? [`${encima.map(nombre).join(', ')}: alguien ligó otra cosa justo antes y quedó lo tuyo. «Deshacer» vuelve a lo anterior.`] : []),
    ]
    setAviso({ tipo: r.ligados + r.yaEstaban === 0 ? 'error' : 'ok', detalle, deshacer: r.ligados > 0 ? r.lote : undefined,
      texto: (anterior ? 'Entró un envío tuyo de antes: ' : antes) + fraseLote(r) + (d ? '' : ' No se pudo releer la lista: tocá «Reintentar».') })
  }
  async function deshacer(lote: string) {
    if (!empezar('otro')) return
    setNota([])
    try {
      const r = await deshacerLigado(lote)
      if (!vivo.current) return
      // lo decidido sobre lo que se acaba de deshacer ya no corresponde (y no fue «otra persona»)
      if (r.ok && borrador().pendiente?.lote === lote) guardar({ pendiente: null })
      if (r.ok) soltar(datos!.vinculos.ingredientes.filter(v => v.lote === lote).map(v => v.insumoId))
      setAviso(r.ok ? { tipo: 'ok', texto: fraseDeshacer(r.dato, nombresLote.current.get(lote)) }
        : { tipo: 'error', texto: r.red ? 'No llegó la respuesta: puede que se haya deshecho o que no. Tocá «Deshacer» de nuevo: no se deshace dos veces.' : r.error, deshacer: r.red ? lote : undefined })
      await cargar()
    } finally { terminar() }
  }
  async function pedirAlJefe(f: FilaIngrediente, area: AreaPregunta, tipo: TipoPregunta, producto: string | null) {
    if (!empezar('otro')) return
    setNota([])
    try {
      const k = [f.ing.id, area, tipo, producto].join('|')
      const id = idsPregunta.current.get(k) ?? nuevoId()
      idsPregunta.current.set(k, id)   // sin respuesta, el reintento va con el mismo id
      const r = await preguntar(id, local, area, f.ing.id, tipo, producto)
      if (!vivo.current) return
      if (r.ok || !r.red) idsPregunta.current.delete(k)
      if (!r.ok) { setAviso({ tipo: 'error', texto: r.error }); return }
      elegir([conMarca(f, false)])
      setAviso({ tipo: 'ok', quieto: true, texto: r.dato.yaEstaba ? 'Esa pregunta ya estaba hecha: falta que la contesten.' : `Pregunta guardada para el jefe de ${area === 'barra' ? 'Barra' : 'Cocina'}. Lo que conteste vuelve acá como sugerencia.` })
      await cargar()
    } finally { terminar() }
  }
  async function retirar(id: string) {
    if (!empezar('otro')) return
    setNota([])
    try {
      const r = await retirarPregunta(id)
      if (!vivo.current) return
      setAviso(!r.ok ? { tipo: 'error', texto: r.error } : { tipo: 'ok', texto: r.dato.yaRespondida ? 'El jefe ya la había contestado: mirá la sugerencia.' : 'Pregunta retirada.' })
      await cargar()
    } finally { terminar() }
  }

  const visibles = busca.trim() ? new Set(buscarNombre(filas.map(f => ({ id: f.ing.id, nombre: f.ing.nombre })), busca).map(x => x.id)) : null
  const seVe = (f: FilaIngrediente) => !visibles || visibles.has(f.ing.id)
  const lotes = datos.vinculos.lotes.filter(l => l.tipo === 'ingredientes' && l.ligados > 0)
  const quieto = ocupado !== null
  const siguenSin = retomadas.filter(id => sinMandar(copia).includes(id)).length
  const bloqueado = quieto || !enLinea

  return (
    <div>
      <p className="ing-resumen" data-testid="ing-resumen">
        <b>{sinProducto}</b> de {datos.ingredientes.length} ingredientes sin producto.
        {!datos.conVenta && sinProducto > 0 && ' Van por cuántas fichas los llevan: cuando se ligue lo que se vende, se ordenan por la venta que frenan.'}
      </p>
      {!puedeAprovecha && <p className="ing-nota">«Se aprovecha» lo cargan el dueño y el contador.</p>}
      {!enLinea && <p role="status" className="ing-aviso error">Sin señal: ves la última lista. Ligar, deshacer y preguntar esperan la señal.</p>}
      {error && enLinea && <Fallo texto={`${error} Lo que ves es la última lista.`} onReintentar={() => void (borrador().pendiente ? comprobar() : cargar())} />}
      {siguenSin > 0 && <p role="status" data-testid="ing-retomadas" className="ing-nota">Seguís donde habías quedado: tenés {siguenSin === 1 ? '1 decisión' : `${siguenSin} decisiones`} sin mandar.</p>}
      {nota.length > 0 && <div role="status" data-testid="ing-nota" className="ing-aviso error"><div>{nota.map((t, i) => <p key={i} style={{ margin: 0 }}>{t}</p>)}</div></div>}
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
        const marcables = fs.filter(f => { const r = revisar(f.ing, edicion(f), productos); return r.ok && !r.raro && f.pendientes.length === 0 })
        const todos = marcables.length > 0 && marcables.every(marcada)
        return (
          <section key={s.id} data-testid={`seccion-${s.id}`} aria-label={s.titulo} className="ing-seccion">
            <div className="ing-seccion-cab">
              <h3>{s.titulo} · {fs.length}</h3>
              {enLote && marcables.length > 0 && <button type="button" className="ing-btn" disabled={quieto} onClick={() => elegir(marcables.map(f => conMarca(f, !todos)))}>{todos ? 'Desmarcar todos' : 'Marcar todos'}</button>}
            </div>
            <p className="ing-nota">{s.nota}</p>
            <ul className="ing-lista">
              {fs.map(f => (
                <FilaLigar key={f.ing.id} f={f} e={edicion(f)} cambio={elecciones.get(f.ing.id)?.cambio === true} productos={productos} lista={datos.productos} marcada={marcada(f)}
                  puedeAprovecha={puedeAprovecha} ocupado={quieto} sinSenal={!enLinea}
                  onMarcar={si => elegir([conMarca(f, si)])} onEditar={(e, m) => editar(f, e, m)}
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
        ocultar={new Set(filas.map(f => f.ing.id))} ocupado={quieto} onCambiar={id => { guardar({ cambiando: new Set([...cambiando, id]) }); setIrACambiar(n => n + 1) }} />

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
            {ocupado === 'ligando' ? 'Ligando…' : ocupado === 'comprobando' ? 'Comprobando si entró…' : ocupado ? 'Un momento…' : marcadas.length === 0 ? 'Ninguno marcado' : marcadas.length === 1 ? 'Ligar el marcado' : `Ligar los ${marcadas.length} marcados`}
          </button>
          {malas.length > 0 && <p className="field-error" role="alert">Revisá {malas.map(f => `«${f.ing.nombre}»`).slice(0, 3).join(', ')}{malas.length > 3 ? '…' : ''}: hay un dato que no sirve.</p>}
        </div>
      )}
    </div>
  )
}
const SIN_RESPUESTA = 'No llegó la respuesta: puede que se haya ligado o que no. Cuando vuelva la señal, tocá de nuevo: primero se fija si entró.'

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
