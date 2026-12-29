/**
 * Recetario → «Para publicar» (PR 5 de SPEC-recetario-consumo-por-producto §2.2, §2.9 y §5). Lo que mandaron los jefes
 * desde la tablet (o con su usuario): se publica en lote, se devuelve con un motivo de un toque, se saca de uso o se
 * deshace un lote. Usa las funciones de la 292 (ya en prod) y `recetario_local_activar` de la 246; sin migración.
 *
 * Quién: dueño y contador publican, devuelven y sacan de uso (D-RC-2); el manager de su local solo mira (la 292 se lo
 * dice con `puede_publicar`). RC-11 lo exige la base; acá se explica en palabras.
 * Sin señal: se ve la última lista leída y no se publica nada (§2.8: no se encolan publicaciones).
 * Cada local es una lista aparte (`key={local}`): al cambiar no queda nada del anterior (ni fichas, ni marcas, ni avisos)
 * y toda acción usa el local de los datos que se ven, nunca el del botón de arriba.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { todayCR } from '../../../shared/utils'
import {
  deshacerLote, devolverPropuesta, leerPropuestas, misLocales, nuevoIdLote, publicarLote, sacarDeUso, activarEnLocal,
} from '../../../shared/api/recetarioPublicar'
import {
  ACCION_TXT, MOTIVOS_DEVOLVER, armarMarcas, comparar, conLoQueLleva, cuando, fichasDelLote, nombresTexto, esPublicable, firmaLote, vistasDe, fraseDeshacer, fraseLote, idSiguiente, llevaTexto,
  motivoSacarDeUso, pideSacarDeUso, porToque, proximaTanda, resultadoTexto, resumenCambios, sinMandarTexto, trabaDeshacer, trabaPropia, TRABA_TXT,
  type Eleccion, type Falta, type ListaPropuestas, type Propuesta, type ResultadoLote, type TipoCambio,
} from './publicarLogica'
import { leerAlergenos } from '../../../shared/api/recetarioAlergenos'
import LoQueLleva from '../alergenos/LoQueLleva'
import type { ItemAlergenos } from '../alergenos/alergenosLogica'
import './publicar.css'

type Vista = 'enviada' | 'devuelta' | 'publicada'
const AREA_TXT: Record<string, string> = { cocina: 'Cocina', sushi: 'Sushi', barra: 'Barra' }
const LOCAL_TXT: Record<string, string> = { 'santa-teresa': 'Santa Teresa', nosara: 'Nosara' }

const pct = (n: number) => `${new Intl.NumberFormat('es-CR', { maximumFractionDigits: 1 }).format(n)} %`

const chip = (activo: boolean): React.CSSProperties => ({
  padding: '0.3rem 0.8rem', minHeight: 44, borderRadius: 999, fontSize: '0.75rem', cursor: 'pointer',
  border: `1px solid ${activo ? 'var(--c-oro)' : 'var(--c-linea)'}`,
  background: activo ? 'var(--c-oro)' : 'transparent', color: activo ? 'var(--c-fondo, #fff)' : 'var(--c-gris)',
})
const btn = (fuerte = false): React.CSSProperties => ({
  padding: '0.55rem 0.9rem', borderRadius: 8, fontSize: '0.85rem', cursor: 'pointer', minHeight: 44,
  border: `1px solid ${fuerte ? 'var(--c-oro)' : 'var(--c-linea)'}`,
  background: fuerte ? 'var(--c-oro)' : 'transparent', color: fuerte ? 'var(--c-fondo, #fff)' : 'inherit',
})

interface Aviso { tipo: 'ok' | 'error'; texto: string; /** Los lotes del toque: primero los platos. */ deshacer?: string[]; volverAUsar?: { receta: string } }

const SIN_RESPUESTA = 'No llegó la respuesta: puede que se haya publicado o que no. Cuando vuelva la señal, tocá de nuevo; no se publica dos veces.'

const SIN_COMPROBAR = 'No se pudo comprobar si están completas, y sin eso no se publica. Probá de nuevo.'

export default function ParaPublicarVista({ onCantidad, onVerFicha, localInicial = null, onLocal }: {
  onCantidad?: (n: number) => void; /** Abre una receta en «Recetas». */ onVerFicha?: (receta: string) => void
  /** El de la dirección: manda si es uno de los suyos. */ localInicial?: string | null; /** Con más de un local, el que se está viendo. */ onLocal?: (local: string) => void
}) {
  const [locales, setLocales] = useState<string[] | 'fallo' | null>(null)
  const [local, setLocal] = useState<string | null>(null)
  const [intento, setIntento] = useState(0)
  // Con una acción en curso no se cambia de local: la respuesta (y su «Deshacer») se perdería de vista.
  const [enCurso, setEnCurso] = useState(false)

  // Locales de quien mira. Con más de uno, arranca en el de la dirección; si no dice ninguno, en el que tiene más para publicar.
  useEffect(() => {
    let vivo = true
    void misLocales().then(async ls => {
      if (!vivo) return
      if (!ls) { setLocales('fallo'); return }
      setLocales(ls)
      if (ls.length === 0) return
      if (ls.length === 1) { setLocal(ls[0]); return }
      if (localInicial && ls.includes(localInicial)) { setLocal(actual => actual ?? localInicial); return }
      const n = await Promise.all(ls.map(async l => {
        const r = await leerPropuestas(l)
        return r.ok ? r.dato.propuestas.filter(p => p.estado === 'enviada').length : -1
      }))
      if (!vivo) return
      const max = Math.max(...n)
      const inicial = ls[max > 0 ? n.indexOf(max) : Math.max(0, ls.indexOf('santa-teresa'))]
      setLocal(actual => actual ?? inicial)   // si ya tocó un local mientras se contaba, vale el suyo
    })
    return () => { vivo = false }
  }, [intento, localInicial])
  const avisarLocal = useRef(onLocal)
  useEffect(() => { avisarLocal.current = onLocal })
  const varios = Array.isArray(locales) && locales.length > 1
  useEffect(() => { if (varios && local) avisarLocal.current?.(local) }, [varios, local])

  if (locales === 'fallo') {
    return <Fallo texto="No se pudieron leer tus locales: puede ser la señal. Probá de nuevo." onReintentar={() => { setLocales(null); setIntento(i => i + 1) }} />
  }
  if (locales && locales.length === 0) {
    return <p className="field-error" role="alert" style={{ padding: '1rem 1.5rem' }}>Tu usuario no tiene un local asignado: pedile al dueño que te asigne uno.</p>
  }
  return (
    <div className="vt-content pub-vista" style={{ padding: '1rem 1.5rem', maxWidth: 900 }}>
      {locales && locales.length > 1 && (
        <div role="group" aria-label="Local" style={{ display: 'flex', gap: '0.4rem', marginBottom: '0.6rem' }}>
          {locales.map(l => (
            <button key={l} type="button" style={chip(l === local)} aria-pressed={l === local} disabled={enCurso}
              onClick={() => { if (l !== local) { onCantidad?.(0); setLocal(l) } }}>{LOCAL_TXT[l] ?? l}</button>
          ))}
        </div>
      )}
      {local ? <ListaDelLocal key={local} local={local} onCantidad={onCantidad} onVerFicha={onVerFicha} onOcupado={setEnCurso} /> : <Cargando />}
    </div>
  )
}

const Cargando = () => <div className="module-loading"><span className="loading-mark">譜</span></div>

function Fallo({ texto, onReintentar }: { texto: string; onReintentar: () => void }) {
  return (
    <div role="alert" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.6rem', padding: '1rem 1.5rem' }}>
      <span className="field-error" style={{ flex: '1 1 200px' }}>{texto}</span>
      <button type="button" style={btn()} onClick={onReintentar}>Reintentar</button>
    </div>
  )
}

function ListaDelLocal({ local: localElegido, onCantidad, onVerFicha, onOcupado }: {
  local: string; onCantidad?: (n: number) => void; onVerFicha?: (receta: string) => void; onOcupado: (o: boolean) => void
}) {
  const [datos, setDatos] = useState<ListaPropuestas | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [vista, setVista] = useState<Vista>('enviada')
  // Lo que la persona marcó o desmarcó a mano. Lo que no tocó sale de `marcadaPorDefecto`; así, releer la lista no
  // vuelve a marcar lo que desmarcó.
  const [elecciones, setElecciones] = useState<ReadonlyMap<string, Eleccion>>(new Map())
  const [abierta, setAbierta] = useState<string | null>(null)
  const [ocupado, setOcupadoAca] = useState(false)
  const [aviso, setAviso] = useState<Aviso | null>(null)
  const [filasLote, setFilasLote] = useState<ResultadoLote['filas'] | null>(null)
  /** Las que no se mandaron porque una preparación suya no entró. */
  const [sinMandar, setSinMandar] = useState<{ id: string; texto: string }[]>([])
  /** Lo que se desmarcó solo al desmarcar una preparación. */
  const [cayeron, setCayeron] = useState<string | null>(null)
  const [pregunta, setPregunta] = useState<{ ids: string[] } | null>(null)
  // RC-11: las que la base no publicó porque las revisó quien mira. No vuelven a venir marcadas y la fila lo dice.
  const [mias, setMias] = useState<Set<string>>(new Set())
  const [enLinea, setEnLinea] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false))
  // El lote que se mandó y todavía no tuvo respuesta: el reintento de LO MISMO va con el mismo id (la 292 no repite).
  const pendiente = useRef<{ lote: string; firma: string } | null>(null)
  const vivo = useRef(true)
  // 311: van con cada lectura de la lista, y se piden después: nunca más viejos que ella. Mientras llegan o si fallan, ninguno.
  const [alergenos, setAlergenos] = useState<ItemAlergenos[]>([])
  const lectura = useRef(0)
  const setOcupado = (o: boolean) => { setOcupadoAca(o); onOcupado(o) }

  const cargar = useCallback(async (): Promise<ListaPropuestas | null> => {
    const r = await leerPropuestas(localElegido)
    if (!vivo.current) return null
    if (!r.ok) { setError(r.error); return null }
    setError(null)
    setDatos(r.dato)
    setAlergenos([])
    const esta = ++lectura.current
    void leerAlergenos().then(a => { if (vivo.current && esta === lectura.current && a.ok) setAlergenos(a.dato.items) })
    onCantidad?.(r.dato.propuestas.filter(p => p.estado === 'enviada').length)
    return r.dato
  }, [localElegido, onCantidad])

  /** Relee la lista y se fija si el lote sin respuesta sí se publicó. Si se publicó, lo dice con su «Deshacer». */
  const revisarPendiente = useCallback(async (): Promise<'publicado' | 'no_esta' | 'sin_leer'> => {
    const d = await cargar()
    if (!d) return 'sin_leer'
    const l = d.lotes.find(x => x.id === pendiente.current?.lote)
    if (!l) return 'no_esta'
    pendiente.current = null
    setPregunta(null)
    setAviso({ tipo: 'ok', texto: `Lo que mandaste sí llegó: ${fraseLote({ publicadas: l.publicadas, filas: [] })}`, deshacer: porToque(d.lotes.filter(x => x.publicadas > 0)).find(g => g.some(x => x.id === l.id))?.map(x => x.id) })
    return 'publicado'
  }, [cargar])

  useEffect(() => {
    vivo.current = true
    // eslint-disable-next-line react-hooks/set-state-in-effect -- lectura inicial: el estado cambia cuando llega la respuesta
    void cargar()
    return () => { vivo.current = false }
  }, [cargar])

  useEffect(() => {
    const on = () => { setEnLinea(true); if (pendiente.current) void revisarPendiente() }
    const off = () => setEnLinea(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [revisarPendiente])

  const grupos = useMemo(() => {
    const ps = datos?.propuestas ?? []
    return {
      enviada: ps.filter(p => p.estado === 'enviada'),
      devuelta: ps.filter(p => p.estado === 'devuelta' || p.estado === 'abierta'),
      publicada: ps.filter(p => p.estado === 'publicada').slice(0, 50),
    }
  }, [datos])

  const marcas = useMemo(() => armarMarcas(grupos.enviada, elecciones), [grupos, elecciones])

  if (error && !datos) return <Fallo texto={error} onReintentar={() => { setError(null); void cargar() }} />
  if (!datos) return <Cargando />

  const local = datos.local
  const puede = datos.puedePublicar
  const lista = grupos[vista]
  const toques = porToque(datos.lotes.filter(l => l.publicadas > 0))   // uno donde no se publicó ninguna no tiene nada que deshacer
  const marcadasEnviadas = grupos.enviada.filter(p => marcas.ids.has(p.id))
  /** Los avisos para mirar. Que una preparación no esté publicada ya no es uno: el renglón dice qué pasa con ella. */
  const paraMirar = (p: Propuesta) => (p.estado === 'enviada' ? p.avisos.filter(a => a.tipo !== 'sub_sin_publicar') : p.avisos).length
  const llevaDe = (p: Propuesta) => marcas.lleva.get(p.id) ?? { van: [], faltan: [] }
  const conAviso = grupos.enviada.filter(p => paraMirar(p) > 0).length
  const esperan = grupos.enviada.filter(p => !marcas.ids.has(p.id) && paraMirar(p) === 0 && (marcas.lleva.get(p.id)?.faltan.length ?? 0) > 0).length

  function marcar(p: Propuesta, marca: boolean) {
    const m = new Map(elecciones).set(p.id, { marca, version: p.actualizadoEn })
    const quedan = armarMarcas(grupos.enviada, m).ids
    const caen = grupos.enviada.filter(q => q.id !== p.id && marcas.ids.has(q.id) && !quedan.has(q.id)).length
    setCayeron(caen === 0 ? null : `También ${caen === 1 ? 'se desmarcó 1 que lleva' : `se desmarcaron ${caen} que llevan`} «${p.nombre}».`)
    setElecciones(m)
  }

  /**
   * Un toque publica en pedidos seguidos: primero las preparaciones, de adentro hacia afuera, y cada plato recién cuando la base
   * confirmó todo lo que lleva. Si una no entra, lo que la lleva no se manda y se dice por qué. Antes de cada pedido se relee la
   * lista: lo que se veía puede ser viejo. Si no se pudo leer, no se publica.
   */
  async function publicar(ids: string[], tipo: TipoCambio | null, desde: string | null) {
    setOcupado(true); setAviso(null); setFilasLote(null); setSinMandar([]); setCayeron(null)
    let quedan = datos!.propuestas.filter(p => ids.includes(p.id)).map(p => p.id)
    const pedidas = new Set(datos!.propuestas.filter(p => ids.includes(p.id)).map(p => p.recetaId))
    let leida: Propuesta[] = []
    const filas: ResultadoLote['filas'] = []
    const hechos: string[] = []            // lotes con algo publicado; el último, primero
    let total = 0, siguiente: string | null = null
    const cortar = (texto: string) => {
      setPregunta(null); setOcupado(false)
      setAviso({ tipo: 'error', texto: hechos.length > 0 ? `${fraseLote({ publicadas: total, filas: [] })} Lo que las lleva no salió: ${texto}` : texto, deshacer: hechos.length > 0 ? [...hechos] : undefined })
    }
    while (quedan.length > 0) {
      const ahora = await leerPropuestas(local)
      if (!ahora.ok) { cortar(pendiente.current ? SIN_RESPUESTA : SIN_COMPROBAR); return }
      leida = ahora.dato.propuestas
      const deTanda = proximaTanda(quedan, leida)
      if (deTanda.length === 0) break
      const vistas = vistasDe(datos!.propuestas, deTanda)
      const firma = firmaLote(vistas, tipo, desde)
      // Quedó un lote sin respuesta y ahora pide otra cosa: primero se mira si aquél se publicó.
      if (pendiente.current && pendiente.current.firma !== firma) {
        const que = await revisarPendiente()
        if (que !== 'no_esta') {
          setOcupado(false); setPregunta(null)
          if (que === 'sin_leer') setAviso({ tipo: 'error', texto: SIN_RESPUESTA })
          return
        }
        pendiente.current = null
      }
      const lote: string = pendiente.current?.lote ?? siguiente ?? nuevoIdLote()
      pendiente.current = { lote, firma }
      const r = await publicarLote(lote, local, deTanda, tipo, desde, vistas)
      if (!r.ok) {
        const que = r.red ? await revisarPendiente() : 'no_esta'
        if (que !== 'publicado') { cortar(r.red ? SIN_RESPUESTA : r.error); return }
        setOcupado(false)
        if (quedan.length > deTanda.length) setAviso(a => a && { ...a, texto: `${a.texto} Falta publicar lo que las lleva: tocá de nuevo.` })
        return
      }
      pendiente.current = null
      siguiente = idSiguiente(lote)
      // La respuesta repetida cuenta lo que pasó ENTONCES: si alguien ya deshizo ese lote, no están publicadas.
      if (r.dato.repetido && r.dato.publicadas > 0) {
        const d = await cargar()
        if (d && !d.lotes.some(l => l.id === r.dato.lote)) {
          cortar('Ese lote se publicó y después alguien lo deshizo: no quedó publicado. Si querés publicarlas, tocá de nuevo.')
          return
        }
      }
      filas.push(...r.dato.filas)
      total += r.dato.publicadas
      if (r.dato.publicadas > 0) hechos.unshift(r.dato.lote)
      quedan = quedan.filter(id => !deTanda.includes(id))
    }
    setPregunta(null)
    const malas = filas.filter(f => !resultadoTexto(f.resultado).ok)
    const nuevasMias = filas.filter(f => f.resultado === 'la_reviso_quien_publica').map(f => f.propuesta)
    setMias(m => new Set([...m, ...nuevasMias]))
    // 299: la que el jefe reenvió mientras se miraba tampoco vuelve marcada: primero se mira la última.
    const cambiadas = filas.filter(f => f.resultado === 'cambio_despues').map(f => f.propuesta)
    setElecciones(m => new Map([...m, ...[...nuevasMias, ...cambiadas].map(id => [id, { marca: false, version: null }] as const)]))
    setFilasLote(malas.length > 0 ? filas : null)
    setSinMandar(quedan.map(id => ({ id, texto: sinMandarTexto(leida.find(p => p.id === id), pedidas) })))
    // las que no se mandaron se cuentan con las que no entraron
    const cuenta = [...filas, ...quedan.map(id => ({ propuesta: id, resultado: 'sin_mandar' }))]
    setAviso({ tipo: malas.length + quedan.length > 0 && malas.length === filas.length ? 'error' : 'ok', texto: fraseLote({ publicadas: total, filas: cuenta }), deshacer: hechos.length > 0 ? hechos : undefined })
    setAbierta(null)
    await cargar()
    setOcupado(false)
  }
  function pedirPublicar(ids: string[]) {
    if (ids.length === 0) return
    const ps = datos!.propuestas.filter(p => ids.includes(p.id))
    if (ps.some(p => p.requiereTipoCambio)) setPregunta({ ids })
    else void publicar(ids, null, null)
  }
  /** Deshace un toque entero: primero los platos y después sus preparaciones. Si un plato no se pudo deshacer, para ahí: sin sus
   *  preparaciones quedaría incompleto. */
  async function deshacer(lotes: string[]) {
    setOcupado(true)
    const ahora = await leerPropuestas(local)
    const traba = ahora.ok ? trabaDeshacer(ahora.dato, lotes) : { texto: 'No se pudo comprobar si quedaría algo incompleto: no se deshizo nada. Probá de nuevo.' }
    if (traba) {
      setOcupado(false)
      setAviso({ tipo: 'error', texto: traba.texto, deshacer: ahora.ok ? undefined : lotes })
      await cargar()
      return
    }
    const suma = { deshechos: 0, cambiadosDespues: 0, yaDeshecho: true }
    let texto: string | null = null, quedo: string[] = []
    for (const [i, lote] of lotes.entries()) {
      const r = await deshacerLote(lote)
      if (!r.ok) { texto = r.error; quedo = lotes.slice(i); break }
      suma.deshechos += r.dato.deshechos; suma.cambiadosDespues += r.dato.cambiadosDespues; suma.yaDeshecho &&= r.dato.yaDeshecho
      if (r.dato.cambiadosDespues > 0 && i < lotes.length - 1) { texto = 'Sus preparaciones quedan publicadas, para no dejarlas incompletas.'; break }
    }
    setOcupado(false); setFilasLote(null); setSinMandar([])
    const hubo = suma.deshechos > 0 || suma.cambiadosDespues > 0
    setAviso(texto === null ? { tipo: 'ok', texto: fraseDeshacer(suma) } : { tipo: 'error', texto: hubo ? `${fraseDeshacer(suma)} ${texto}` : texto, deshacer: quedo.length > 0 && hubo ? quedo : undefined })
    await cargar()
  }
  async function devolver(p: Propuesta, motivo: string) {
    setOcupado(true)
    const r = await devolverPropuesta(p.id, motivo)
    setOcupado(false)
    setAviso(r.ok ? { tipo: 'ok', texto: `«${p.nombre}» volvió a ${p.quien ?? 'el jefe'}: le aparece primera en su lista.` } : { tipo: 'error', texto: r.error })
    if (r.ok) setAbierta(null)
    await cargar()
  }
  async function sacar(p: Propuesta) {
    setOcupado(true)
    const r = await sacarDeUso(p.recetaId, local, p.id, motivoSacarDeUso(p))
    setOcupado(false)
    setAviso(r.ok
      ? { tipo: 'ok', texto: `«${p.nombre}» quedó fuera de uso en ${LOCAL_TXT[local] ?? local}. No se borró nada.`, volverAUsar: { receta: p.recetaId } }
      : { tipo: 'error', texto: r.error })
    if (r.ok) setAbierta(null)
    await cargar()
  }
  async function volverAUsar(receta: string) {
    setOcupado(true)
    const r = await activarEnLocal(receta, local, true)
    setOcupado(false)
    setAviso(r.ok ? { tipo: 'ok', texto: 'La receta vuelve a usarse en este local.' } : { tipo: 'error', texto: r.error })
  }

  /** Un toque para ir a completar lo que falta: su revisión en esta pantalla; si no hay, la ficha en «Fichas». */
  function irA(receta: string) {
    const v = (['enviada', 'devuelta', 'publicada'] as const).find(x => grupos[x].some(p => p.recetaId === receta))
    if (!v) { onVerFicha?.(receta); return }
    const id = grupos[v].find(p => p.recetaId === receta)!.id
    setVista(v); setAbierta(id)
    setTimeout(() => document.getElementById(`revision-${id}`)?.scrollIntoView?.({ block: 'start' }), 0)
  }
  const botonDeshacer = (lotes: string[]) => {
    const traba = trabaDeshacer(datos, lotes)
    return (
      <>
        <button type="button" style={btn()} disabled={ocupado || sinSenal || traba !== null} onClick={() => void deshacer(lotes)}>Deshacer</button>
        {traba && (
          <span data-testid="traba-deshacer" style={{ flex: '1 1 100%', color: 'var(--c-oro-texto)' }}>
            {traba.texto}{' '}
            <button type="button" style={btn()} disabled={ocupado} onClick={() => (traba.receta ? irA(traba.receta) : void cargar())}>{traba.receta ? 'Ir a verla' : 'Volver a leer'}</button>
          </span>
        )}
      </>
    )
  }

  const nombreDe = (id: string) => datos.propuestas.find(p => p.id === id)?.nombre ?? 'Ficha'
  const sinSenal = !enLinea

  return (
    <div>
      <div role="group" aria-label="Estado" style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginBottom: '0.75rem' }}>
        <button type="button" style={chip(vista === 'enviada')} aria-pressed={vista === 'enviada'} onClick={() => setVista('enviada')}>Para publicar {grupos.enviada.length}</button>
        <button type="button" style={chip(vista === 'devuelta')} aria-pressed={vista === 'devuelta'} onClick={() => setVista('devuelta')}>Con el jefe {grupos.devuelta.length}</button>
        <button type="button" style={chip(vista === 'publicada')} aria-pressed={vista === 'publicada'} onClick={() => setVista('publicada')}>Publicadas {grupos.publicada.length}</button>
      </div>

      {!puede && (
        <p data-testid="solo-mirar" style={{ fontSize: '0.8rem', color: 'var(--c-gris)', margin: '0 0 0.75rem' }}>
          Publican el dueño y el contador. Vos ves lo que mandaron los jefes de tu local.
        </p>
      )}
      {sinSenal && <p role="status" className="field-error" style={{ margin: '0 0 0.75rem' }}>Sin señal: ves la última lista. Publicar, devolver y deshacer esperan la señal.</p>}
      {error && !sinSenal && <Fallo texto={`${error} Lo que ves es la última lista.`} onReintentar={() => void cargar()} />}

      {aviso && (
        <div role="status" data-testid="aviso" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.6rem', padding: '0.6rem 0.8rem',
          marginBottom: '0.75rem', borderRadius: 8, border: `1px solid ${aviso.tipo === 'ok' ? 'var(--c-oro)' : 'var(--c-laca, #b33)'}`, fontSize: '0.85rem' }}>
          <span style={{ flex: '1 1 200px' }}>{aviso.texto}</span>
          {aviso.deshacer && puede && botonDeshacer(aviso.deshacer)}
          {aviso.volverAUsar && (
            <button type="button" style={btn()} disabled={ocupado || sinSenal} onClick={() => void volverAUsar(aviso.volverAUsar!.receta)}>Volver a usar</button>
          )}
        </div>
      )}
      {(filasLote || sinMandar.length > 0) && (
        <ul data-testid="filas-lote" style={{ listStyle: 'none', padding: 0, margin: '0 0 0.75rem', fontSize: '0.8rem' }}>
          {(filasLote ?? []).filter(f => !resultadoTexto(f.resultado).ok).map(f => (
            <li key={f.propuesta} style={{ padding: '0.25rem 0' }}><b>{nombreDe(f.propuesta)}</b>: {resultadoTexto(f.resultado).texto}</li>
          ))}
          {sinMandar.map(x => <li key={x.id} style={{ padding: '0.25rem 0' }}><b>{nombreDe(x.id)}</b>: {x.texto}</li>)}
        </ul>
      )}

      {lista.length === 0 && (
        <p style={{ fontSize: '0.85rem', color: 'var(--c-gris)' }}>
          {vista === 'enviada' ? 'No hay recetas para publicar. Cuando un jefe mande una desde la tablet, aparece acá.'
            : vista === 'devuelta' ? 'Ninguna revisión está de vuelta con el jefe.' : 'Todavía no se publicó ninguna desde acá.'}
        </p>
      )}

      <ul style={{ listStyle: 'none', padding: 0, margin: 0 }} data-testid="propuestas-lista">
        {lista.map(p => (
          <li key={p.id} id={`revision-${p.id}`} style={{ borderBottom: '1px solid var(--c-linea)' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.25rem', padding: '0.35rem 0' }}>
              {vista === 'enviada' && puede && (
                <label className="pub-marca">
                  <input type="checkbox" aria-label={`Marcar ${p.nombre}`} checked={marcas.ids.has(p.id)} disabled={!esPublicable(p) || trabaPropia(p) !== null || (!marcas.ids.has(p.id) && (marcas.lleva.get(p.id)?.faltan.length ?? 0) > 0)}
                    data-testid={`marca-${p.id}`}
                    onChange={e => marcar(p, e.target.checked)} />
                </label>
              )}
              <button type="button" onClick={() => setAbierta(abierta === p.id ? null : p.id)} aria-expanded={abierta === p.id}
                data-testid={`propuesta-${p.id}`}
                style={{ flex: 1, textAlign: 'left', background: 'none', border: 0, padding: '0.3rem 0', minHeight: 44, cursor: 'pointer', color: 'inherit' }}>
                <span style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
                  <span style={{ fontWeight: 600 }}>{p.nombre}</span>
                  <span style={{ fontSize: '0.75rem', color: 'var(--c-gris)', whiteSpace: 'nowrap' }}>{p.ventaPct > 0 ? `${pct(p.ventaPct)} de la venta` : ''}</span>
                </span>
                <span style={{ display: 'block', fontSize: '0.75rem', color: 'var(--c-gris)', marginTop: 2 }}>
                  {p.quien ?? 'Jefe'} · {cuando(p.enviadoEn ?? p.actualizadoEn)} · {resumenCambios(p)}
                  {p.aparato && <span data-testid="desde-tablet"> · desde la tablet</span>}
                  {paraMirar(p) > 0 && <span style={{ color: 'var(--c-oro-texto)' }}> · ⚠ {paraMirar(p) === 1 ? '1 aviso' : `${paraMirar(p)} avisos`}</span>}
                  {p.estado === 'devuelta' && p.motivoDevolucion && <> · devuelta: «{p.motivoDevolucion}»</>}
                  {p.estado === 'abierta' && <> · el jefe la está corrigiendo</>}
                  {mias.has(p.id) && <span data-testid="la-revisaste"> · la revisaste vos: la publica el dueño</span>}
                  {' ›'}
                </span>
                {p.estado === 'enviada' && trabaPropia(p) && (
                  <span data-testid={`traba-${p.id}`} style={{ display: 'block', fontSize: '0.75rem', marginTop: 2, color: 'var(--c-oro-texto)' }}>{TRABA_TXT[trabaPropia(p)!]}.</span>
                )}
                {p.estado === 'enviada' && llevaTexto(marcas.lleva.get(p.id)) !== '' && (
                  <span data-testid={`lleva-${p.id}`} style={{ display: 'block', fontSize: '0.75rem', marginTop: 2, color: marcas.lleva.get(p.id)!.faltan.length > 0 ? 'var(--c-oro-texto)' : 'var(--c-gris)' }}>
                    {llevaTexto(marcas.lleva.get(p.id))}.
                  </span>
                )}
              </button>
            </div>
            {abierta === p.id && (
              <Detalle p={p} lleva={llevaDe(p)} puede={puede} ocupado={ocupado || sinSenal} alergenos={alergenos.find(a => a.id === p.recetaId) ?? null}
                onIr={irA} onReleer={() => void cargar()}
                onPublicar={() => pedirPublicar(conLoQueLleva(grupos.enviada, p).map(q => q.id))} onDevolver={m => void devolver(p, m)} onSacar={() => void sacar(p)} />
            )}
          </li>
        ))}
      </ul>

      {vista === 'enviada' && puede && grupos.enviada.length > 0 && (
        <div className="pub-pie">
          {cayeron && <p role="status" data-testid="cayeron" style={{ fontSize: '0.8rem', margin: '0 0 0.35rem' }}>{cayeron}</p>}
          <button type="button" style={{ ...btn(true), width: '100%' }} data-testid="publicar-marcadas"
            disabled={ocupado || sinSenal || marcadasEnviadas.length === 0} onClick={() => pedirPublicar(marcadasEnviadas.map(p => p.id))}>
            {ocupado ? 'Publicando…' : marcadasEnviadas.length === 0 ? 'Ninguna marcada' : marcadasEnviadas.length === 1 ? 'Publicar la marcada' : `Publicar las ${marcadasEnviadas.length} marcadas`}
          </button>
          {conAviso + esperan > 0 && (
            <p style={{ fontSize: '0.75rem', color: 'var(--c-gris)', margin: '0.35rem 0 0' }}>
              {[conAviso === 0 ? '' : conAviso === 1 ? 'La que tiene aviso se abre aparte.' : `Las ${conAviso} que tienen aviso se abren aparte.`,
                esperan === 0 ? '' : `${esperan === 1 ? '1 espera' : `${esperan} esperan`} una preparación que no va en este lote.`].filter(Boolean).join(' ')}
            </p>
          )}
        </div>
      )}

      {pregunta && <PreguntaCambio n={datos.propuestas.filter(p => pregunta.ids.includes(p.id) && p.requiereTipoCambio).length} ocupado={ocupado} sinSenal={sinSenal}
        onCancelar={() => setPregunta(null)} onElegir={(t, d) => void publicar(pregunta.ids, t, d)} />}

      {toques.length > 0 && puede && (
        <section aria-label="Últimos lotes" data-testid="ultimos-lotes" style={{ marginTop: '1.25rem', fontSize: '0.8rem' }}>
          <div style={{ fontWeight: 600, marginBottom: '0.3rem' }}>Últimos lotes (30 días)</div>
          <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {toques.map(g => { const n = g.reduce((t, l) => t + l.publicadas, 0); return (
              <li key={g[0].id} style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem', padding: '0.3rem 0', borderBottom: '1px solid var(--c-linea)' }}>
                <span>{cuando(g[0].hechoEn)} · {n === 1 ? '1 ficha' : `${n} fichas`}{g[0].yo ? ' · lo hiciste vos' : ''}
                  <span style={{ display: 'block', color: 'var(--c-gris)' }}>{nombresTexto(g.flatMap(l => fichasDelLote(datos.propuestas, l)).map(p => p.nombre))}</span>
                </span>
                {botonDeshacer(g.map(l => l.id))}
              </li>
            )})}
          </ul>
        </section>
      )}
    </div>
  )
}

function Detalle({ p, lleva, puede, ocupado, alergenos, onIr, onReleer, onPublicar, onDevolver, onSacar }: {
  p: Propuesta; /** Sus preparaciones sin publicar: las que salen con ella y las que faltan. */ lleva: { van: string[]; faltan: Falta[] }; puede: boolean; ocupado: boolean; alergenos: ItemAlergenos | null
  /** Ir a completar una preparación que falta. */ onIr: (receta: string) => void; onReleer: () => void
  onPublicar: () => void; onDevolver: (motivo: string) => void; onSacar: () => void
}) {
  const [devolviendo, setDevolviendo] = useState(false)
  const [otra, setOtra] = useState<string | null>(null)
  const [confirmarSacar, setConfirmarSacar] = useState(false)
  const filas = comparar(p)
  const marca: Record<string, string> = { nueva: '← la agregó', sacada: '← la sacó', cambio: '← la cambió', igual: '' }
  const enviada = p.estado === 'enviada'
  const traba = trabaPropia(p)
  return (
    <div data-testid="propuesta-detalle" style={{ padding: '0 0 0.9rem 0.25rem', fontSize: '0.82rem', lineHeight: 1.45 }}>
      <div style={{ color: 'var(--c-gris)', fontSize: '0.75rem', marginBottom: '0.4rem' }}>
        {AREA_TXT[p.area] ?? p.area} · Revisó {p.quien ?? 'el jefe'} · {cuando(p.enviadoEn ?? p.actualizadoEn)}
        {p.aparato ? <> · <b data-testid="detalle-tablet">desde la tablet</b> ({p.aparato}): la tablet no pide PIN, así que el nombre lo eligió quien la usaba</> : ' · con su usuario'}
        {' · '}{ACCION_TXT[p.accion]}
      </div>

      {(p.ahora.length > 0 || p.antes.length > 0) && (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ borderCollapse: 'collapse', width: '100%', maxWidth: 720 }}>
            <thead>
              <tr style={{ fontSize: '0.72rem', color: 'var(--c-gris)', textAlign: 'left' }}>
                <th style={{ padding: '0.15rem 0.5rem 0.15rem 0', fontWeight: 500 }}>Lleva</th>
                <th style={{ padding: '0.15rem 0.5rem', fontWeight: 500 }}>En la ficha importada</th>
                <th style={{ padding: '0.15rem 0.5rem', fontWeight: 500 }}>Como lo hacen</th>
              </tr>
            </thead>
            <tbody>
              {filas.map(f => (
                <tr key={f.clave} data-cambio={f.cambio}>
                  <td style={{ padding: '0.15rem 0.5rem 0.15rem 0' }}>{f.esPreparacion ? '↳ ' : ''}{f.nombre}</td>
                  <td style={{ padding: '0.15rem 0.5rem', whiteSpace: 'nowrap', color: 'var(--c-gris)' }}>{f.antes ?? '—'}</td>
                  <td style={{ padding: '0.15rem 0.5rem', whiteSpace: 'nowrap' }}>
                    {f.ahora ?? 'no lleva'} {marca[f.cambio] && <span style={{ color: 'var(--c-oro-texto)', fontSize: '0.72rem' }}>{marca[f.cambio]}</span>}
                  </td>
                </tr>
              ))}
              {(p.rindeAntes || p.rindeAhora) && (
                <tr>
                  <td style={{ padding: '0.15rem 0.5rem 0.15rem 0' }}>Rinde</td>
                  <td style={{ padding: '0.15rem 0.5rem', color: 'var(--c-gris)' }}>{p.rindeAntes ?? '—'}</td>
                  <td style={{ padding: '0.15rem 0.5rem' }}>{p.rindeAhora ?? p.rindeAntes ?? '—'}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {p.dudas.length > 0 && <p style={{ margin: '0.4rem 0 0' }}>Dudas del jefe: {p.dudas.map(d => `«${d}»`).join(' · ')}</p>}
      {p.nota && <p style={{ margin: '0.4rem 0 0' }}>Nota del jefe: «{p.nota}»</p>}

      {p.avisos.length > 0 && (
        <div data-testid="avisos" style={{ marginTop: '0.5rem' }}>
          <div style={{ fontWeight: 600 }}>Avisos</div>
          <ul style={{ margin: '0.15rem 0 0 1.1rem', padding: 0 }}>{p.avisos.map((a, i) => <li key={i}>{a.texto}</li>)}</ul>
        </div>
      )}

      <div style={{ marginTop: '0.5rem', fontWeight: 600 }}>Alérgenos</div>
      <LoQueLleva x={alergenos} />

      {puede && enviada && !devolviendo && !confirmarSacar && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.75rem' }}>
          <button type="button" style={btn()} disabled={ocupado} onClick={() => setDevolviendo(true)}>Devolver a {p.quien ?? 'el jefe'}</button>
          {pideSacarDeUso(p) && <button type="button" style={btn()} disabled={ocupado} onClick={() => setConfirmarSacar(true)}>Sacar de uso</button>}
          {esPublicable(p) && <button type="button" style={btn(true)} disabled={ocupado || traba !== null || lleva.faltan.length > 0} onClick={onPublicar}>{lleva.van.length === 0 || lleva.faltan.length > 0 ? 'Publicar' : lleva.van.length === 1 ? 'Publicar con su preparación' : 'Publicar con sus preparaciones'}</button>}
        </div>
      )}
      {puede && enviada && traba && !devolviendo && (
        <p data-testid="detalle-traba" style={{ fontSize: '0.75rem', color: 'var(--c-oro-texto)', margin: '0.4rem 0 0' }}>
          Todavía no se puede publicar. {TRABA_TXT[traba]}.
          {traba === 'ilegible' && <> <button type="button" style={btn()} disabled={ocupado} onClick={onReleer}>Volver a leer</button></>}
        </p>
      )}
      {puede && enviada && esPublicable(p) && !devolviendo && !confirmarSacar && llevaTexto(lleva) !== '' && (
        <p data-testid="detalle-lleva" style={{ fontSize: '0.75rem', color: lleva.faltan.length > 0 ? 'var(--c-oro-texto)' : 'var(--c-gris)', margin: '0.4rem 0 0' }}>
          {lleva.faltan.length > 0 ? `Todavía no se puede publicar. ${llevaTexto(lleva)}.` : `${llevaTexto(lleva)}.`}
        </p>
      )}
      {puede && enviada && esPublicable(p) && !devolviendo && !confirmarSacar && lleva.faltan.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginTop: '0.4rem' }}>
          {lleva.faltan.map(f => <button key={f.receta} type="button" style={btn()} onClick={() => onIr(f.receta)}>Ir a «{f.nombre}»</button>)}
        </div>
      )}
      {puede && enviada && !esPublicable(p) && !devolviendo && !confirmarSacar && (
        <p style={{ fontSize: '0.75rem', color: 'var(--c-gris)', margin: '0.4rem 0 0' }}>
          No hay receta para publicar: «Sacar de uso» la apaga en este local y cierra la revisión; «Devolver» se la manda de vuelta al jefe.
        </p>
      )}
      {puede && enviada && (
        <p style={{ fontSize: '0.72rem', color: 'var(--c-gris)', margin: '0.4rem 0 0' }}>
          ¿Hay que corregir algo? Devolvésela al jefe con el motivo: corregirla desde acá llega en otro paso.
        </p>
      )}

      {devolviendo && (
        <div role="group" aria-label="Motivo para devolver" style={{ marginTop: '0.75rem' }}>
          <div style={{ marginBottom: '0.35rem' }}>¿Por qué la devolvés?</div>
          {otra === null ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
              {MOTIVOS_DEVOLVER.map(m => <button key={m} type="button" style={btn()} disabled={ocupado} onClick={() => onDevolver(m)}>{m}</button>)}
              <button type="button" style={btn()} disabled={ocupado} onClick={() => setOtra('')}>Otra cosa…</button>
              <button type="button" style={btn()} onClick={() => setDevolviendo(false)}>Cancelar</button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
              <input aria-label="Motivo" value={otra} maxLength={200} onChange={e => setOtra(e.target.value)} placeholder="Qué tiene que mirar el jefe"
                style={{ flex: '1 1 220px', padding: '0.45rem 0.6rem', minHeight: 44, fontSize: '1rem' }} />
              <button type="button" style={btn(true)} disabled={ocupado || otra.trim() === ''} onClick={() => onDevolver(otra.trim())}>Devolver</button>
              <button type="button" style={btn()} onClick={() => setOtra(null)}>Volver</button>
            </div>
          )}
        </div>
      )}
      {confirmarSacar && (
        <div role="group" aria-label="Sacar de uso" style={{ marginTop: '0.75rem' }}>
          <p style={{ margin: '0 0 0.4rem' }}>
            «{p.nombre}» deja de usarse en este local y la revisión se cierra. No se publica nada y no se borra nada. Si fue un error,
            tocá «Volver a usar» en el aviso que sale después: más tarde no hay otro botón. Al jefe le puede volver a aparecer como
            pendiente en su lista: por ahora no se puede evitar.
          </p>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button type="button" style={btn(true)} disabled={ocupado} onClick={onSacar}>Sí, sacar de uso</button>
            <button type="button" style={btn()} onClick={() => setConfirmarSacar(false)}>Cancelar</button>
          </div>
        </div>
      )}
    </div>
  )
}

function PreguntaCambio({ n, ocupado, sinSenal, onElegir, onCancelar }: {
  n: number; ocupado: boolean; sinSenal: boolean; onElegir: (t: TipoCambio, desde: string | null) => void; onCancelar: () => void
}) {
  const hoy = todayCR()
  const [desde, setDesde] = useState(hoy)
  return (
    <div role="dialog" aria-modal="true" aria-label="¿Qué es este cambio?" data-testid="pregunta-cambio" className="pub-hoja-fondo">
      <div className="pub-hoja">
        <div style={{ fontWeight: 600, marginBottom: '0.35rem' }}>¿Qué es este cambio?</div>
        <p style={{ fontSize: '0.8rem', color: 'var(--c-gris)', margin: '0 0 0.6rem' }}>
          {n === 1 ? 'Una de las fichas ya estaba publicada.' : `${n} de las fichas ya estaban publicadas.`} La respuesta vale para {n === 1 ? 'esa' : 'todas esas'}.
        </p>
        {sinSenal && <p role="status" className="field-error" style={{ margin: '0 0 0.6rem' }}>Sin señal: para publicar hay que esperar la señal.</p>}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          <button type="button" style={btn()} disabled={ocupado || sinSenal} onClick={() => onElegir('corrige_error', null)}>Corrige un error (vale también para lo ya vendido)</button>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="button" style={{ ...btn(), flex: '1 1 200px' }} disabled={ocupado || sinSenal || desde < hoy} onClick={() => onElegir('cambia_desde', desde)}>La receta cambia desde</button>
            <input type="date" aria-label="Desde qué día" value={desde} min={hoy} onChange={e => setDesde(e.target.value)} style={{ padding: '0.45rem', minHeight: 44 }} />
          </div>
          <button type="button" style={btn()} disabled={ocupado} onClick={onCancelar}>Cancelar</button>
        </div>
      </div>
    </div>
  )
}
