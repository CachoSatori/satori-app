/**
 * Recetario → Salud → «Confirmar con qué producto se hace cada ingrediente» (PR 8 de SPEC-recetario-consumo-por-producto §2.5).
 * Dueño, contador y manager de su local dicen con qué producto comprado se hace cada ingrediente, cuánto se aprovecha (solo
 * dueño y contador, D-RI-5) y, si la ficha y la compra usan medidas distintas, el dato para convertir. Una línea = un «Sí» =
 * un envío que se deshace solo; nada va en lote. La línea confirmada queda en su lugar, con «Deshacer».
 * Se puede tocar el «Sí» de otra sin esperar: queda en la cola con lo que se veía y sale cuando termina la anterior.
 * Por eso nada se mueve bajo el dedo: la confirmada conserva su alto, los avisos flotan abajo sin ocupar lugar y, si la lista
 * cambió al releer, se corrige el desplazamiento (`anclar`). Un toque con el dedo justo después de un cambio no cuenta (`siRecien`).
 *
 *  · Tocar «Sí» o editar fija lo que se estaba viendo: releer la lista no lo cambia por otra sugerencia (`Eleccion`).
 *  · Cada lectura pasa por `reconciliar`: lo que otra persona tocó, un producto que cambió de medida o una sugerencia que ya
 *    no es la misma se dice. Antes de mandar se releen lo confirmado y los productos
 *    de esa línea (no todo): solo va si siguen igual, también el nombre.
 *  · Un envío sin respuesta (hay tope): sus filas quedan fijas y no se manda nada más hasta saber si entró (`envio/envioEnDuda.ts`).
 *    Si se cancela y llega tarde igual, se dice qué quedó confirmado, con «Deshacer»; por eso se vigila un rato.
 *  · Salir no pierde nada: lo elegido queda en `borrador.ts`. Los envíos en duda y los cancelados, además, en el aparato: se
 *    anotan antes de mandar y sobreviven a cerrar la app.
 */
import type React from 'react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { misLocales } from '../../../shared/api/invConteo'
import {
  deshacerLigado, leerIngredientes, leerPreguntas, leerProductosDe, leerVinculos, ligarLote, preguntar, retirarPregunta, type DatosIngredientes,
} from '../../../shared/api/recetarioIngredientes'
import AvisoEnDuda from '../envio/AvisoEnDuda'
import { comprobarEnvio, mandarEnvio, type Duda } from '../envio/envioEnDuda'
import { fijasDe, guardarBorrador, idNuevo, leerBorrador, sinMandar, type Borrador, type Envio } from './borrador'
import FilaLigar from './FilaLigar'
import {
  aprovechaDistinto, buscarNombre, cambiadosDespues, cambioDe, comoSeCompra, conOrigen, cuentaDe, edicionDe, filaEnvio, fraseDeshacer, fraseLote, huellas, juegoDeHoy, listaDe, mismaEdicion, motivoTexto,
  numero, pisados, quienCambio, reconciliar, recordar, respondidas, revisar, SECCIONES, vigentesDe,
  type AreaPregunta, type Edicion, type Eleccion, type FilaIngrediente, type Lectura as LecturaBase, type Producto, type ResultadoLote, type Seccion, type TipoPregunta, type Vinculo,
} from './ingredientesLogica'
import './ingredientes.css'

/** Un envío cancelado que entra lo hace en segundos: se mira cada tanto, por un rato. */
export const VIGILAR_CADA_MS = 15_000
export const VIGILAR_HASTA_MS = 180_000
/** Lo que tarda una persona en darse cuenta de que algo se movió. */
export const RECIEN_MS = 500
const nuevoId = () => crypto.randomUUID()
const cuando = (iso: string) => {
  try { return new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) } catch { return '' }
}

export default function IngredientesVista({ rol, usuario, localInicial = null, onVolver }: {
  rol: string; usuario: string; /** El que estaba elegido en «Pendientes». */ localInicial?: string | null; /** A «Pendientes», con el local elegido acá. */ onVolver: (local?: string) => void
}) {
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
  const volver = <button type="button" className="ing-btn" disabled={ocupado} onClick={() => onVolver(local ?? undefined)}>← Pendientes</button>
  if (error) return <div className="ing">{volver}<Fallo texto={error} onReintentar={() => setIntento(i => i + 1)} /></div>
  if (!locales) return <Cargando />
  if (locales.length === 0) return <p className="field-error" role="alert" style={{ padding: '1rem 1.5rem' }}>Tu usuario no tiene un local asignado: pedile al dueño que te asigne uno.</p>
  return (
    <div className="vt-content ing" data-testid="confirmar-ingredientes">
      {volver}
      <h2>Confirmar con qué producto se hace cada ingrediente</h2>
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

interface Aviso { tipo: 'ok' | 'error'; texto: string; detalle?: string[]; deshacer?: string; /** Ya se sabe que entró este lote y solo falta releer la lista. */ faltaReleer?: string }
type Lectura = DatosIngredientes & Pick<LecturaBase, 'revisados'>
type Ocupado = 'mandando' | 'comprobando' | 'otro'

function DelLocal({ local, rol, usuario, onOcupado }: { local: string; rol: string; usuario: string; onOcupado: (o: boolean) => void }) {
  const [datos, setDatos] = useState<Lectura | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [enLinea, setEnLinea] = useState(() => navigator.onLine !== false)
  // Lo elegido vive en el borrador (sobrevive a salir de la pantalla); el estado es su copia para dibujar.
  const borrador = useCallback(() => leerBorrador(usuario, local), [usuario, local])
  const [copia, setCopia] = useState<Borrador>(borrador)
  const guardar = useCallback((x: Partial<Borrador>) => { guardarBorrador(usuario, local, x); setCopia(leerBorrador(usuario, local)) }, [usuario, local])
  const [retomadas] = useState<readonly string[]>(() => sinMandar(borrador()))
  const [nota, setNota] = useState<string[]>([])
  const [busca, setBusca] = useState('')
  const [aviso, setAviso] = useState<Aviso | null>(null)
  const [ocupado, setOcupadoAca] = useState<Ocupado | null>(null)
  const [duda, setDuda] = useState<{ lote: string; que: Duda } | null>(null)
  const [mandando, setMandando] = useState<string | null>(null)   // la línea que dice «Guardando…»
  /** Las que se confirmaron acá: siguen en su sección, con «Deshacer», mientras valga ese envío. */
  const [hechas, setHechas] = useState<ReadonlyMap<string, Hecha>>(new Map())
  const [voz, setVoz] = useState('')   // para el lector de pantalla: lo que a la vista dice la línea
  const nombresLote = useRef(new Map<string, string[]>())
  const nombres = useRef(new Map<string, string>())   // de todo ingrediente visto: lo anotado en el aparato va sin nombres
  const nombre = useCallback((id: string) => `«${nombres.current.get(id) ?? 'un ingrediente'}»`, [])
  const idsPregunta = useRef(new Map<string, string>())
  const enCurso = useRef(false)
  const cola = useRef<EnCola[]>([])
  const [enEspera, setEnEspera] = useState<ReadonlySet<string>>(new Set())
  const vivo = useRef(true)
  const pedido = useRef(0)
  const datosRef = useRef<Lectura | null>(null)
  const lista = useRef<HTMLDivElement>(null)
  const cartelDesde = useRef(0)
  /** La última línea que se tocó: las que hay que cuidar que no se muevan son las que le siguen. */
  const tocada = useRef<string | null>(null)
  const movida = useRef(0)
  const antes = useRef<{ id: string; y: number }[] | null>(null)
  const lineas = () => [...(lista.current?.querySelectorAll<HTMLElement>('[data-linea]') ?? [])].map(el => ({ id: el.dataset.linea!, r: el.getBoundingClientRect() }))
  const altoDe = (id: string) => lineas().find(x => x.id === id)?.r.height ?? 0
  /** Justo antes de cambiar la lista: dónde están las líneas a la vista (las que siguen a la tocada; si no hay, todas). */
  const anclar = useCallback(() => {
    const todas = lineas()
    const seVen = (xs: typeof todas) => xs.filter(x => x.r.bottom > 0 && x.r.top < window.innerHeight)
    const k = todas.findIndex(x => x.id === tocada.current)
    const siguen = k < 0 ? [] : seVen(todas.slice(k + 1))
    antes.current = (siguen.length > 0 && seVen([todas[k]]).length > 0 ? siguen : seVen(todas)).map(x => ({ id: x.id, y: x.r.top + window.scrollY }))   // en la página: si alguien desplaza en el medio, no se le deshace
  }, [])
  useLayoutEffect(() => {
    const viejas = antes.current; antes.current = null
    if (!viejas || viejas.length === 0) return
    const ahora = new Map(lineas().map(x => [x.id, x.r.top + window.scrollY]))
    // la del medio: una línea que se mudó de grupo no arrastra a las demás
    const difs = viejas.flatMap(v => (ahora.has(v.id) ? [ahora.get(v.id)! - v.y] : [])).sort((a, b) => a - b)
    const dif = difs[Math.floor(difs.length / 2)] ?? 0
    if (difs.length < viejas.length || difs.some(x => Math.abs(x) > 1)) movida.current = performance.now()
    if (Math.abs(dif) > 0.5) window.scrollBy(0, dif)
  }, [datos])
  // un cartel nuevo aparece donde quizás ya iba un dedo
  useLayoutEffect(() => { cartelDesde.current = performance.now() }, [aviso, nota, duda, error, enLinea])
  /** Un toque con el dedo o el mouse (`detail`; el teclado no apunta a un lugar) apenas cambió lo que hay ahí: no cuenta. */
  const siRecien = (e: React.MouseEvent, donde: 'lista' | 'cartel') => {
    if (e.detail > 0 && performance.now() - (donde === 'lista' ? movida : cartelDesde).current < RECIEN_MS) { e.preventDefault(); e.stopPropagation() }
  }

  const puedeAprovecha = rol === 'owner' || rol === 'contador'
  const empezar = (que: Ocupado) => {
    if (enCurso.current) return false
    enCurso.current = true; setOcupadoAca(que); onOcupado(true)
    return true
  }
  const terminar = () => { enCurso.current = false; if (vivo.current) { setOcupadoAca(null); setMandando(null); onOcupado(false) } }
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

  /** Lee todo (o, con `soloVinculos`, nada más que lo confirmado) y revisa qué decisiones siguen valiendo. Si se pidió otra lectura después, esta no toca la pantalla.
   *  `contado`: el envío que ya se sabe que entró; recién si se pudo releer deja de estar en duda. `nuestros`: lo que deshizo uno mismo. */
  const cargar = useCallback(async ({ contado, nuestros = [], soloVinculos = false }: { contado?: ResultadoLote; nuestros?: readonly string[]; soloVinculos?: boolean } = {}): Promise<Lectura | null> => {
    const n = ++pedido.current
    const base = soloVinculos ? datosRef.current : null
    const r = await (base ? leerVinculos(local).then(v => (v.ok ? { ok: true as const, dato: { ...base, vinculos: v.dato } } : v)) : leerIngredientes(local))
    if (!vivo.current || n !== pedido.current) return null
    if (!r.ok) { setError(r.error); return null }
    for (const v of r.dato.vinculos.ingredientes) nombres.current.set(v.insumoId, v.insumo)
    for (const i of r.dato.ingredientes) nombres.current.set(i.id, i.nombre)
    const b = borrador(); const revisados = recordar(b.revisados, r.dato.vinculos)
    const d: Lectura = { ...r.dato, revisados: vigentesDe(revisados, r.dato.vinculos) }
    const elecciones = new Map(b.elecciones); const cambiando = new Set(b.cambiando)
    // lo confirmado sale de la lista; lo rechazado queda con lo que se escribió
    for (const f of contado?.filas ?? []) {
      if (f.resultado === 'rechazado') elecciones.set(f.insumoId, { edicion: elecciones.get(f.insumoId)?.edicion ?? null })
      else { elecciones.delete(f.insumoId); cambiando.delete(f.insumoId) }
    }
    const huella = huellas(d.vinculos.ingredientes)
    const propios = new Set([...nuestros, ...(contado?.filas ?? []).map(f => f.insumoId)])
    // un envío cancelado que llegó tarde: lo que se eligió después sigue en pie, a la vista entre los que se están cambiando
    for (const c of b.cancelados) for (const v of d.vinculos.ingredientes) {
      const id = v.insumoId; const x = elecciones.get(id)
      if (v.lote !== c.lote || huella.get(id) === b.visto?.get(id)) continue
      propios.add(id)
      if (x && JSON.stringify(x.edicion) === JSON.stringify(c.ediciones.get(id))) elecciones.delete(id)
      else if (x) cambiando.add(id)
    }
    const fijas = fijasDe(contado ? { ...b, envio: null } : b)
    const x = reconciliar({ filas: datosRef.current ? listaDe(datosRef.current, b.cambiando) : [], visto: b.visto }, d, elecciones, cambiando, { fijas, nuestros: propios })
    // lo del envío en duda se sigue comparando con lo que había al mandarlo
    for (const id of fijas) { const v = b.visto?.get(id); if (v === undefined) huella.delete(id); else huella.set(id, v) }
    guardar({ elecciones: x.elecciones, cambiando: x.cambiando, visto: huella, revisados, ...(contado ? { envio: null } : {}) })
    const quien = (que: string) => x.deOtro.filter(id => quienCambio(id, b.visto?.get(id) ?? '', d.vinculos) === que)
    const [vos, otra, alguien] = [quien('vos'), quien('otra'), quien('alguien')]
    const lista = (ids: string[]) => ids.map(nombre).join(', ')
    const dice = [
      ...(otra.length > 0 ? [`Otra persona cambió lo confirmado mientras mirabas: ${lista(otra)}. Lo tuyo se descartó y no se tocó lo suyo: mirá cómo quedó.`] : []),
      ...(vos.length > 0 ? [`Ya lo habías confirmado vos, en otro envío o en otra ventana: ${lista(vos)}. Lo que tenías sin confirmar se descartó: mirá cómo quedó.`] : []),
      ...(alguien.length > 0 ? [`Cambió lo que estaba confirmado: ${lista(alguien)}. Lo que tenías sin confirmar se descartó: mirá cómo quedó.`] : []),
      ...(x.medida.length > 0 ? [`Cambió la medida del producto: ${lista(x.medida)}. Se borró el número: hay que contestarlo de nuevo.`] : []),
      ...(x.cambiaron.length > 0 ? [`La sugerencia cambió al releer la lista: ${lista(x.cambiaron)}. Mirala antes de tocar «Sí».`] : []),
    ]
    datosRef.current = d
    anclar(); setError(null); setDatos(d)
    if (dice.length > 0) setNota(y => [...y, ...dice])
    return d
  }, [local, borrador, guardar, nombre, anclar])

  /** Resuelve el envío en duda: lo manda (la primera vez o de nuevo, siempre igual) o solo comprueba si entró. true = entró y no hay nada que mirar. */
  async function resolver(p: Envio, como: typeof mandarEnvio | typeof comprobarEnvio, seccion: Seccion | null = null): Promise<boolean> {
    const s = await como<ResultadoLote>({
      lote: p.lote, mandar: () => ligarLote(p.lote, local, p.filas),
      lotes: async () => { if (vivo.current) setOcupadoAca('comprobando'); return (await cargar({ soloVinculos: true }))?.vinculos.lotes.map(l => l.id) ?? null },
    })
    if (!vivo.current) return false   // salió: el envío sigue en duda y se comprueba al volver
    if (s.que === 'entro') return contar(s.r, p, seccion)
    if (s.que === 'rechazado') { guardar({ envio: null }); setAviso({ tipo: 'error', texto: s.error }) }
    else if (s.que === 'sin_saber' && aviso?.faltaReleer === p.lote) return false   // ya se sabía que entró: eso no vuelve a estar en duda
    else { setDuda({ lote: p.lote, que: s.que }); setAviso(null) }
    return false
  }
  /** Al volver la señal, al volver a la pantalla o con «Comprobar ahora». */
  async function comprobar() {
    const p = borrador().envio
    if (!p || !empezar('comprobando')) return
    try { await resolver(p, comprobarEnvio) } finally { terminar() }
  }
  async function reintentar() {
    const p = borrador().envio
    if (!p || !empezar('comprobando')) return
    try {
      const antes = datosRef.current; const d = await cargar(); const b = borrador()
      if (!vivo.current) return
      if (!d) { setDuda({ lote: p.lote, que: 'sin_saber' }); return }
      // si mientras tanto alguien confirmó otra cosa, o cambió la medida, mandar lo mismo la pisaría
      const x = reconciliar({ filas: [], visto: b.visto }, d, new Map(p.filas.map(f => [f.insumo_id, { edicion: p.ediciones.get(f.insumo_id) ?? null }])), new Set())
      const cambio = [...x.deOtro, ...x.medida]
      if (cambio.length > 0 && !d.vinculos.lotes.some(l => l.id === p.lote)) {
        setAviso({ tipo: 'error', texto: `No se mandó de nuevo: mientras tanto cambió ${cambio.map(nombre).join(', ')}. Cancelá el envío y elegí de nuevo.` })
        return
      }
      const suyos = [...p.ediciones.values()].flatMap(e => e.productos.map(y => y.id))
      const otro = suyos.flatMap(k => { const y = antes?.productos.find(q => q.id === k); return (y && cambioDe(y, d.productos.find(q => q.id === k))) ?? [] })[0]
      const contesto = p.filas.map(f => f.insumo_id).find(k => antes && respondidas(antes.preguntas, k) !== respondidas(d.preguntas, k))
      if (contesto) { setAviso({ tipo: 'error', texto: `No se mandó de nuevo: el jefe contestó por ${nombre(contesto)} mientras tanto. Si va igual, tocá «Mandar de nuevo»; si no, cancelá el envío.` }); return }
      if (otro) { setAviso({ tipo: 'error', texto: `No se mandó de nuevo: ${otro}. Si va igual, tocá «Mandar de nuevo»; si no, cancelá el envío.` }); return }
      setOcupadoAca('mandando')
      await resolver(p, mandarEnvio)
    } finally { terminar() }
  }
  async function cancelar() {
    const p = borrador().envio
    if (!p || !empezar('otro')) return
    guardar({ envio: null, cancelados: [...borrador().cancelados, { ...p, en: Date.now() }] })
    setAviso({ tipo: 'ok', texto: 'Envío cancelado: ya podés cambiarlo. Si igual llega tarde, te lo digo acá.' })
    try { await cargar() } finally { terminar() }
  }
  const olvidarCancelado = (lote: string) => guardar({ cancelados: borrador().cancelados.filter(c => c.lote !== lote) })
  const comprobarRef = useRef(comprobar)
  useEffect(() => { comprobarRef.current = comprobar })
  useEffect(() => {
    vivo.current = true
    void (borrador().envio ? comprobarRef.current() : cargar())
    return () => { vivo.current = false; enCurso.current = false; onOcupado(false) }
  }, [cargar, borrador, onOcupado])
  useEffect(() => {
    const on = () => { setEnLinea(true); void comprobarRef.current() }
    const off = () => setEnLinea(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])
  // Un cancelado que entra después de lo nuevo lo pisa sin que esta pantalla se entere: se mira cada tanto, por un rato.
  const { cancelados } = copia
  useEffect(() => {
    if (cancelados.length === 0) return
    const t = setInterval(() => {
      const recientes = cancelados.filter(c => Date.now() - c.en < VIGILAR_HASTA_MS)
      if (recientes.length === 0) { clearInterval(t); return }
      if (enCurso.current || borrador().envio) return   // con un envío en duda lo mira la comprobación
      void leerVinculos(local).then(r => {
        const visto = borrador().visto
        if (r.ok && vivo.current && !enCurso.current && r.dato.ingredientes.some(v => recientes.some(c => c.lote === v.lote) && !(visto?.get(v.insumoId) ?? '').split('|').includes(v.id))) {
          setAviso(null)   // «N confirmados» ya no es cierto: ahora manda el cartel del que llegó tarde
          void cargar()
        }
      })
    }, VIGILAR_CADA_MS)
    return () => clearInterval(t)
  }, [cancelados, local, borrador, cargar])
  // Cerrar o recargar sí pierde lo elegido: pregunta el navegador.
  const porPerder = sinMandar(copia).length > 0 || copia.envio !== null
  useEffect(() => {
    if (!porPerder) return
    const f = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', f)
    return () => window.removeEventListener('beforeunload', f)
  }, [porPerder])

  const { elecciones, cambiando } = copia
  const productos = useMemo(() => new Map((datos?.productos ?? []).map(p => [p.id, p])), [datos])
  const filas = useMemo(() => (datos ? listaDe(datos, new Set([...cambiando, ...fijasDe({ envio: copia.envio, enCola: copia.enCola })])) : []), [datos, cambiando, copia.envio, copia.enCola])
  const [irACambiar, setIrACambiar] = useState(0)
  useEffect(() => { if (irACambiar > 0) document.querySelector('[data-testid="seccion-cambiar"]')?.scrollIntoView?.({ block: 'start' }) }, [irACambiar])

  if (error && !datos) return <Fallo texto={error} onReintentar={() => { setError(null); void (borrador().envio ? comprobar() : cargar()) }} />
  if (!datos) return <Cargando />

  const { sinProducto, total } = cuentaDe(datos.ingredientes, datos.vinculos)
  const edicion = (f: FilaIngrediente) => edicionDe(f, elecciones.get(f.ing.id))
  const fijas = fijasDe(copia)
  const editar = (f: FilaIngrediente, nueva: Edicion) => elegir([[f.ing.id, { edicion: conOrigen(nueva, f) }]])

  /** El «Sí» de una línea: va esa sola, con el producto que se veía al tocar. Con otra guardándose, espera su turno. */
  async function confirmar(f: FilaIngrediente) {
    const id = f.ing.id; const visto = edicion(f); const corre = cola.current.length > 0
    if (!visto || !revisar(f.ing, visto, productos).ok || cola.current.some(x => x.id === id) || (!corre && (borrador().envio || !empezar('mandando')))) return
    elegir([[id, { edicion: visto }]])   // queda fijo desde el toque: lo que proponga una lista nueva no lo cambia
    cola.current.push({ id, seccion: f.seccion, visto, productos: visto.productos.map(x => productos.get(x.id)!), respuestas: respondidas(datos!.preguntas, id), propuesta: mismaEdicion(visto, f.propuesta) })
    setEnEspera(new Set(cola.current.map(x => x.id)))
    if (corre) return
    setAviso(null); setNota([]); setVoz('')
    try {
      // de a una y en orden; ante cualquier cosa que haya que mirar se frena, y lo que faltaba no sale sin otro toque
      while (cola.current.length > 0) {
        const x = cola.current[0]
        setMandando(x.id)
        const bien = await mandar(x)
        cola.current.shift()
        if (!vivo.current) return
        if (!bien && cola.current.length > 0) {
          const faltan = cola.current.map(y => nombre(y.id)).join(', ')
          setNota(n => [...n, `No se mandó lo que estaba en espera: ${faltan}. Tocá de nuevo cuando esto esté resuelto.`])
          return
        }
        setEnEspera(new Set(cola.current.map(y => y.id)))
      }
    } finally { cola.current = []; if (vivo.current) setEnEspera(new Set()); terminar() }
  }
  /** true = quedó confirmada y no hay nada que mirar. */
  async function mandar({ id, seccion, visto, productos: vistos, respuestas, propuesta }: EnCola): Promise<boolean> {
    const [d, ahora, qs] = await Promise.all([cargar({ soloVinculos: true }), leerProductosDe(local, vistos.map(p => p.id)), leerPreguntas(local)])
    if (!vivo.current) return false   // salió antes de mandar: lo elegido sigue en el borrador
    if (!d || !ahora || !qs.ok) { setAviso({ tipo: 'error', texto: `No se pudo releer la lista. No se confirmó ${nombre(id)}: probá de nuevo.` }); return false }
    const cambio = vistos.flatMap(p => cambioDe(p, ahora.find(x => x.id === p.id)) ?? [])
    if (respondidas(qs.dato, id) !== respuestas) {
      cambio.unshift('el jefe contestó mientras tanto')
      if (propuesta) elegir([[id, null]])   // que la línea muestre lo que dijo, no lo de antes
    }
    if (cambio.length > 0) await cargar()   // que la línea muestre cómo está ahora
    if (!vivo.current) return false
    if (cambio.length > 0 || !mismaEdicion(borrador().elecciones.get(id)?.edicion ?? null, visto)) {
      setAviso({ tipo: 'error', texto: `No se confirmó ${nombre(id)}: ${cambio[0] ?? 'algo cambió mientras mirabas'}. Mirá cómo quedó y tocá de nuevo.` })
      return false
    }
    const ing = d.ingredientes.find(i => i.id === id) ?? listaDe(d, borrador().cambiando).find(f => f.ing.id === id)!.ing
    const p: Envio = { ...idNuevo(), filas: [filaEnvio(ing, visto, new Map(vistos.map(x => [x.id, x])), puedeAprovecha)], ediciones: new Map([[id, visto]]) }
    guardar({ envio: p })   // también en el aparato, antes de mandar: si se cierra la app, la duda sigue
    return resolver(p, mandarEnvio, seccion)
  }
  /** Lo que pasó con cada fila. */
  async function contar(r: ResultadoLote, p: Envio, seccion: Seccion | null): Promise<boolean> {
    const visto = borrador().visto ?? new Map<string, string>()
    const id = p.filas[0].insumo_id
    const enLugar = seccion !== null && !r.repetido && r.ligados === 1
    // antes de releer: así la línea pasa de una forma a la otra de una sola vez, con el mismo alto
    if (enLugar) { const alto = altoDe(id); setHechas(m => new Map(m).set(id, { lote: r.lote, seccion, detalle: [], alto })) }
    const d = await cargar({ contado: r, soloVinculos: !r.filas.some(f => f.resultado === 'rechazado') })   // si la base no lo quiso, se relee todo: que se vea por qué
    if (!vivo.current) return false
    nombresLote.current.set(p.lote, p.filas.map(f => nombres.current.get(f.insumo_id) ?? ''))
    if (r.repetido && r.ligados > 0 && d && !d.vinculos.lotes.some(l => l.id === r.lote)) {
      setAviso({ tipo: 'error', texto: 'Se confirmó y después alguien lo deshizo: no quedó. Si va igual, tocá de nuevo.' })
      return false
    }
    const cual = p.filas.length === 1 ? nombre(id) : undefined
    const malas = r.filas.filter(f => f.resultado === 'rechazado')
    const encima = pisados(r.filas, visto)
    const distinto = d ? aprovechaDistinto(p.ediciones, p.lote, d.vinculos) : []
    const despues = d ? cambiadosDespues(r, visto, d.vinculos) : []
    const quedan = r.ligados - despues.length
    const QUIEN = { vos: 'lo cambiaste vos en otro envío', otra: 'otra persona lo cambió', alguien: 'alguien lo cambió' }
    const detalle = [
      ...despues.map(x => `${nombre(x.insumoId)}: se confirmó, pero después ${QUIEN[x.quien]}. Ahora vale: ${x.ahora.map(v => (v.destino === 'no_se_compra' ? 'no se compra' : `«${v.producto ?? ''}»`)).join(' + ') || 'nada, quedó sin producto'}.`),
      ...distinto.map(x => `${nombre(x.insumoId)}, con «${x.producto}»: se aprovecha ${numero(x.pct)} %, lo último que se había revisado.`),
      ...malas.map(f => `${nombre(f.insumoId)}: ${motivoTexto(f.motivo)}.`),
      ...(encima.length ? [`${encima.map(nombre).join(', ')}: alguien puso otra cosa justo antes y quedó lo tuyo. «Deshacer» vuelve a lo anterior.`] : []),
    ]
    if (!d) {
      // Entró, pero no se pudo releer: un solo cartel. Las filas siguen fijas hasta ver cómo quedó.
      setAviso({ tipo: r.ligados + r.yaEstaban === 0 ? 'error' : 'ok', detalle, faltaReleer: r.lote, texto: `${fraseLote(r, cual)} Falta releer la lista: hasta entonces ${cual ? 'queda fijo' : 'quedan fijos'}.` })
      return false
    }
    if (enLugar && quedan === 1) {
      // todo bien: lo dice la línea, en su lugar, sin mover la pantalla
      setHechas(m => { const h = m.get(id); return h ? new Map(m).set(id, { ...h, detalle }) : m }); setAviso(null); setVoz(`${nombre(id)}: confirmado.`)
      return true
    }
    setAviso({ tipo: quedan + r.yaEstaban === 0 ? 'error' : 'ok', detalle, deshacer: quedan > 0 ? r.lote : undefined,
      texto: (r.repetido ? 'Lo que mandaste sí llegó: ' : '') + fraseLote(r, cual)
        + (despues.length > 0 ? ` Ojo: ${quedan === 0 ? 'ya no vale lo tuyo' : despues.length === 1 ? '1 ya cambió después' : `${despues.length} ya cambiaron después`} (abajo).` : '') })
    return false
  }
  async function deshacer(lote: string) {
    if (!empezar('otro')) return
    setNota([])
    try {
      const r = await deshacerLigado(lote)
      if (r.ok && borrador().cancelados.some(c => c.lote === lote)) olvidarCancelado(lote)
      if (!vivo.current) return
      const limpio = r.ok && !r.dato.yaDeshecho && r.dato.quedaron.length === 0 && [...hechas.values()].some(h => h.lote === lote)
      if (limpio) { setVoz('Deshecho.'); setAviso(null) }   // la línea vuelve a preguntar en el mismo lugar
      else setAviso(r.ok ? { tipo: 'ok', texto: fraseDeshacer(r.dato, nombresLote.current.get(lote)) }
        : { tipo: 'error', texto: r.red ? 'No llegó la respuesta: puede que se haya deshecho o que no. Tocá «Deshacer» de nuevo: no se deshace dos veces.' : r.error, deshacer: r.red ? lote : undefined })
      // lo cambió uno mismo, no «otra persona»: lo que se había elegido para esos sigue en pie
      await cargar({ soloVinculos: true, nuestros: datos!.vinculos.ingredientes.filter(v => v.lote === lote).map(v => v.insumoId) })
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
      setAviso({ tipo: 'ok', texto: r.dato.yaEstaba ? 'Esa pregunta ya estaba hecha: falta que la contesten.' : `Pregunta guardada para el jefe de ${area === 'barra' ? 'Barra' : 'Cocina'}. Lo que conteste vuelve acá como sugerencia.` })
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

  const enLista = new Map(datos.ingredientes.map((i, n) => [i.id, n]))
  // las confirmadas acá que siguen valiendo: si alguien la cambió o se deshizo, ya no es la de ese envío
  const valen = new Map([...hechas].filter(([id, h]) => enLista.has(id) && !cambiando.has(id) && datos.vinculos.ingredientes.some(v => v.insumoId === id && v.lote === h.lote)))
  const hechasDe = (s: Seccion) => [...valen].filter(([, h]) => h.seccion === s).map(([id, h]) => ({ id, h, ing: datos.ingredientes[enLista.get(id)!] }))
  const visibles = busca.trim() ? new Set(buscarNombre(datos.ingredientes.concat(filas.map(f => f.ing)), busca).map(x => x.id)) : null
  const seVe = (id: string) => !visibles || visibles.has(id)
  const lotes = datos.vinculos.lotes.filter(l => l.tipo === 'ingredientes' && l.ligados > 0)
  const quieto = ocupado !== null
  const siguenSin = retomadas.filter(id => sinMandar(copia).includes(id)).length
  const nombreDe = (id: string) => { const n = enLista.has(id) ? datos.ingredientes[enLista.get(id)!].nombre : datos.vinculos.ingredientes.find(v => v.insumoId === id)?.insumo; return n ? `«${n}»` : undefined }
  const bloqueado = quieto || !enLinea || copia.envio !== null

  return (
    <div>
      <p className="ing-resumen" data-testid="ing-resumen">
        {total === 0 ? 'Todavía no hay ingredientes para confirmar.' : <><b>{sinProducto}</b> de {total} ingredientes sin producto.</>}
        {sinProducto > 0 && datos.conVenta === false && ' Van por cuántas fichas los llevan: cuando se decida lo que se vende, se ordenan por la venta que frenan.'}
        {sinProducto > 0 && datos.conVenta === null && ' Cuánta venta frena cada uno: sin comprobar. Van por cuántas fichas los llevan.'}
      </p>
      {!puedeAprovecha && <p className="ing-nota">«Se aprovecha» lo cargan el dueño y el contador.</p>}
      {retomadas.length > 0 && <p role="status" data-testid="ing-retomadas" className="ing-nota">{siguenSin === 0 ? 'Ya no queda nada de lo que habías elegido antes.'
        : `Seguís donde habías quedado: tenés ${siguenSin === 1 ? '1 ingrediente elegido' : `${siguenSin} ingredientes elegidos`} sin confirmar.`}</p>}
      <input type="search" className="ing-campo ing-buscar" aria-label="Buscar ingrediente" placeholder="🔍 Buscar ingrediente" value={busca} onChange={e => setBusca(e.target.value)} />

      <p role="status" className="ing-voz">{voz}</p>
      <div ref={lista} onClickCapture={e => siRecien(e, 'lista')} onPointerDownCapture={e => { tocada.current = (e.target as Element).closest<HTMLElement>('[data-linea]')?.dataset.linea ?? null }}>
      {SECCIONES.map(s => {
        // la que quedó sin un dato no aparece además en «Ya confirmados, falta un dato»: correría las de abajo
        const fs = filas.filter(f => f.seccion === s.id && !valen.has(f.ing.id) && seVe(f.ing.id))
        const hs = hechasDe(s.id).filter(h => seVe(h.id))
        if (fs.length + hs.length === 0) return null
        const orden = (id: string) => enLista.get(id) ?? -1
        const lineas = [...fs.map(f => ({ id: f.ing.id, f, hecha: null })), ...hs.map(h => ({ id: h.id, f: null, hecha: h }))].sort((a, b) => orden(a.id) - orden(b.id))
        return (
          <section key={s.id} data-testid={`seccion-${s.id}`} aria-label={s.titulo} className="ing-seccion">
            <h3>{s.titulo} · {fs.length}</h3>
            <p className="ing-nota">{s.nota}</p>
            <ul className="ing-lista">
              {lineas.map(({ id, f, hecha }) => (hecha ? (
                <FilaHecha key={`hecha-${id}`} id={id} alto={hecha.h.alto} nombre={hecha.ing.nombre} detalle={hecha.h.detalle} productos={productos} sinSenal={bloqueado}
                  juego={juegoDeHoy(datos.vinculos.ingredientes.filter(v => v.insumoId === id), datos.vinculos.hoy)} onDeshacer={() => void deshacer(hecha.h.lote)} />
              ) : f && (
                <FilaLigar key={id} f={f} e={edicion(f)} cambio={elecciones.get(id)?.cambio === true} productos={productos} lista={datos.productos} mandando={mandando === id} enEspera={enEspera.has(id)}
                  puedeAprovecha={puedeAprovecha} ocupado={(quieto && ocupado !== 'mandando') || mandando === id || enEspera.has(id) || fijas.has(id)} enDuda={fijas.has(id) && mandando !== id} sinSenal={bloqueado} sinSi={ocupado === 'mandando' ? !enLinea : bloqueado}
                  onConfirmar={() => void confirmar(f)} onEditar={e => editar(f, e)}
                  onPreguntar={(a, t, p) => void pedirAlJefe(f, a, t, p)} onRetirar={x => void retirar(x)}
                  onCancelar={cambiando.has(id) ? () => soltar([id]) : undefined} />
              )))}
            </ul>
          </section>
        )
      })}
      </div>
      {total === 0 && <p>Las fichas todavía no tienen ingredientes: cuando los tengan, aparecen acá.</p>}
      {total > 0 && filas.length === 0 && <p>Todos los ingredientes de las fichas tienen su producto y no falta ningún dato.</p>}
      {filas.length > 0 && visibles && !filas.some(f => visibles.has(f.ing.id)) && <p>Ninguno de los que faltan se llama así. Puede estar en «Ya confirmados».</p>}

      <YaLigados vinculos={datos.vinculos.ingredientes} hoy={datos.vinculos.hoy} productos={productos} busca={busca}
        ocultar={new Set(filas.map(f => f.ing.id).filter(id => !valen.has(id)))} ocupado={quieto} onCambiar={id => { guardar({ cambiando: new Set([...cambiando, id]) }); setIrACambiar(n => n + 1) }} />

      {lotes.length > 0 && (
        <details data-testid="ing-lotes" className="ing-seccion">
          <summary><h3>Lo último que se confirmó (30 días) · {lotes.length}</h3></summary>
          <ul className="ing-lista">
            {lotes.map(l => {
              const quienes = [...new Set(datos.vinculos.ingredientes.filter(v => v.lote === l.id).map(v => v.insumo))]
              return (
                <li key={l.id} className="ing-lote">
                  <span>{cuando(l.hechoEn)} · {quienes.length > 0 ? quienes.join(', ') : l.ligados === 1 ? '1 ingrediente' : `${l.ligados} ingredientes`}{l.yo ? ' · lo hiciste vos' : ''}</span>
                  {(l.yo || puedeAprovecha) && <button type="button" className="ing-btn" disabled={bloqueado} onClick={() => void deshacer(l.id)}>Deshacer</button>}
                </li>
              )
            })}
          </ul>
        </details>
      )}
      <div className="ing-carteles" data-testid="ing-carteles" onClickCapture={e => siRecien(e, 'cartel')}><div>
      {!enLinea && <p role="status" className="ing-aviso error">Sin señal: ves la última lista. Confirmar, deshacer y preguntar esperan la señal.</p>}
      {error && enLinea && !aviso?.faltaReleer && <Fallo texto={`${error} Lo que ves es la última lista.`} onReintentar={() => void (borrador().envio ? comprobar() : cargar())} />}
      {nota.length > 0 && <div role="status" data-testid="ing-nota" className="ing-aviso error"><div>{nota.map((t, i) => <p key={i} style={{ margin: 0 }}>{t}</p>)}</div></div>}
      {copia.envio && ocupado !== 'mandando' && aviso?.faltaReleer !== copia.envio.lote && (
        <AvisoEnDuda cuantos={copia.envio.filas.length} duda={duda?.lote === copia.envio.lote ? duda.que : 'sin_saber'} comprobando={ocupado === 'comprobando'} cual={copia.envio.filas.length === 1 ? nombreDe(copia.envio.filas[0].insumo_id) : undefined} bloqueado={quieto || !enLinea} clase="ing-aviso error" claseBoton="ing-btn"
          onComprobar={() => void comprobar()} onReintentar={() => void reintentar()} onCancelar={() => void cancelar()} />
      )}
      {tardios(datos, copia).map(t => (
        <div key={t.lote} role="status" data-testid="ing-tardio" className="ing-aviso error">
          <span>Llegó tarde el envío que habías cancelado. Quedó confirmado: {t.nombres.map(n => `«${n}»`).join(', ')}.</span>
          <button type="button" className="ing-btn" disabled={bloqueado} onClick={() => void deshacer(t.lote)}>Deshacer</button>
          <button type="button" className="ing-btn" disabled={quieto} onClick={() => olvidarCancelado(t.lote)}>Entendido</button>
        </div>
      ))}
      {aviso && (
        <div role="status" data-testid="ing-aviso" className={`ing-aviso ${aviso.tipo}`}>
          <div>
            {aviso.texto}
            {!!aviso.detalle?.length && <ul>{aviso.detalle.map((d, i) => <li key={i}>{d}</li>)}</ul>}
          </div>
          {aviso.faltaReleer && <button type="button" className="ing-btn" disabled={quieto || !enLinea} onClick={() => void comprobar()}>{ocupado === 'comprobando' ? 'Releyendo…' : 'Releer la lista'}</button>}
          {aviso.deshacer && <button type="button" className="ing-btn" disabled={bloqueado} onClick={() => void deshacer(aviso.deshacer!)}>Deshacer</button>}
        </div>
      )}
      {(nota.length > 0 || (aviso && !aviso.faltaReleer)) && <button type="button" className="ing-btn" onClick={() => { setNota([]); setAviso(a => (a?.faltaReleer ? a : null)) }}>Cerrar el aviso</button>}
      </div></div>
    </div>
  )
}
/** Los envíos cancelados que igual entraron y siguen valiendo. */
const tardios = (d: Lectura, b: Pick<Borrador, 'cancelados'>) => b.cancelados.flatMap(c => {
  const suyos = new Map(d.vinculos.ingredientes.filter(v => v.lote === c.lote).map(v => [v.insumoId, v.insumo]))
  return suyos.size > 0 ? [{ lote: c.lote, nombres: [...suyos.values()] }] : []
})

/** Un «Sí» tocado: lo que se veía en ese momento, con sus productos como estaban. */
interface EnCola { id: string; seccion: Seccion; visto: Edicion; productos: readonly Producto[]; respuestas: string; /** Era la propuesta, sin tocar. */ propuesta: boolean }
/** `alto`: el que tenía la línea, para que las de abajo no suban. */
interface Hecha { lote: string; seccion: Seccion; detalle: string[]; alto: number }
const loQueVale = (juego: readonly Vinculo[], productos: ReadonlyMap<string, Producto>) => juego.map(v => {
  const p = productos.get(v.productoId ?? '')
  return v.destino === 'no_se_compra' ? 'no se compra' : `${v.producto ?? ''}${p ? ` (${comoSeCompra(p)})` : ''} · se aprovecha ${numero(v.rendimiento * 100)} %${v.revisado ? '' : ', sin revisar'}`
}).join(' + ')

/** La línea recién confirmada: qué quedó en la base, y «Deshacer». */
function FilaHecha({ id, alto, nombre, detalle, juego, productos, sinSenal, onDeshacer }: {
  id: string; alto: number; nombre: string; detalle: readonly string[]; juego: readonly Vinculo[]; productos: ReadonlyMap<string, Producto>; sinSenal: boolean; onDeshacer: () => void
}) {
  return (
    <li className="ing-lote ing-hecha" data-testid="ing-hecha" data-linea={id} style={{ minHeight: alto }}>
      <span>
        ✓ <b>{nombre}</b>{' → '}{loQueVale(juego, productos)}
        {juego.some(v => v.faltaDato) && <span className="ing-falta"> Le falta un dato para tener costo: se carga con «Cambiar», abajo, en «Ya confirmados».</span>}
        {detalle.map((t, i) => <span key={i} className="ing-falta"> {t}</span>)}
      </span>
      <button type="button" className="ing-btn" aria-label={`Deshacer: ${nombre}`} disabled={sinSenal} onClick={onDeshacer}>Deshacer</button>
    </li>
  )
}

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
      <summary><h3>Ya confirmados · {lista.length}</h3></summary>
      <ul className="ing-lista">
        {lista.map(j => (
          <li key={j.id} className="ing-lote" data-testid="ya-ligado">
            <span>
              <b>{j.nombre}</b>{' → '}
              {loQueVale(j.juego, productos)}
            </span>
            <button type="button" className="ing-btn" disabled={ocupado} onClick={() => onCambiar(j.id)}>Cambiar</button>
          </li>
        ))}
      </ul>
    </details>
  )
}
