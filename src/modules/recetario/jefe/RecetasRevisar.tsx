/**
 * Recetario PR 4 · «Recetas por revisar» (SPEC-recetario-consumo-por-producto §2.1, §2.8, §2.9): el jefe de Cocina o de
 * Barra ve cada ficha entera, toca solo lo que está distinto y manda «Así lo hacemos». Vive en Satori Conteo (dentro de
 * «Pendientes del jefe», por aparato) y en Recetario (jefe con usuario, por sesión). Usa las funciones de la 292.
 *
 *  · Nada cambia hasta que gerencia publica: lo enviado es una propuesta (con el aparato, la hora y quién).
 *  · Sin señal: la lista guardada se lee y lo corregido queda en el aparato; «Enviar» lo dice y nunca da por enviado algo
 *    que la base no confirmó. El id de la propuesta se guarda: el reintento no duplica.
 *  · Nunca costos, precios ni montos (la respuesta pasa por la lista blanca; el texto libre con montos no se muestra).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import type { Guardado, ResultadoJefe } from '../../../shared/api/recetarioJefe'
import {
  baseUnidad, buscar, contenido, dePestana, dudas, estadoTexto, faltan, lineaLista, medidaDe, muyLejos, NOMBRE_U, ordenar,
  revisionInicial, sugerencias, textoFaltan, UNIDADES_RINDE, unidadesDe, unidadPreferida,
  type AccionJefe, type AreaJefe, type DatosJefe, type FichaJefe, type LineaRev, type Pestana, type Ref, type Revision,
} from './jefeLogica'
import { borrarRev, borrarTodo, guardarLista, guardarRev, guardarUltimoJefe, leerLista, leerRev, leerUltimoJefe, recetasSinEnviar, type Modo } from './almacenJefe'
import type { UnidadReceta } from '../logica/unidades'
import './recetasJefe.css'

export interface FuenteJefe {
  modo: Modo
  /** El local que ya se conoce (el del aparato, o el elegido en la sesión). */
  local: string
  leer: (area: AreaJefe, empleado: string | null) => Promise<ResultadoJefe<DatosJefe>>
  guardar: (area: AreaJefe, empleado: string | null, id: string, receta: string, accion: AccionJefe, contenido: unknown, sobre: string | null) => Promise<ResultadoJefe<Guardado>>
  enviar: (area: AreaJefe, empleado: string | null, id: string) => Promise<ResultadoJefe<Guardado>>
  /** El aparato quedó sin habilitación (42501): la pantalla de afuera ofrece el código nuevo. */
  onNoHabilitado?: () => void
}

const NOMBRE_AREA: Record<AreaJefe, string> = { cocina: 'Cocina', barra: 'Barra' }
const TIPO: Record<string, string> = { plato: 'plato', preparacion: 'preparación', reventa: 'se vende tal cual' }
const nuevoId = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(16).padStart(8, '0').slice(-8)}-0000-4000-8000-${Math.random().toString(16).slice(2, 14).padEnd(12, '0')}`)
const pct = (x: number) => `${String(Math.round(x * 10) / 10).replace('.', ',')} %`
const num = (x: number) => String(x).replace('.', ',')
const horaCR = (iso: string) => { try { return new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) } catch { return '' } }
const MSG_SIN_SENAL = 'Sin señal: quedó guardado en esta tablet. Tocá «Enviar» cuando vuelva.'

type Nota = { tipo: 'info' | 'error' | 'exito'; texto: string } | null

export default function RecetasRevisar({ fuente, area, onSalir, volver = '‹ Pendientes del jefe' }: { fuente: FuenteJefe; area: AreaJefe; onSalir: () => void; volver?: string }) {
  const [datos, setDatos] = useState<DatosJefe | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [guardadoEn, setGuardadoEn] = useState<string | null>(null)
  // aparato: el jefe se elige (o entra directo si hay uno); sesión: la base lo saca del usuario
  const [jefe, setJefeEstado] = useState<string | null>(null)
  // elegir quién revisa vuelve a leer; tomar el último jefe guardado (sin señal) no
  const sinRecargar = useRef(false)
  const setJefe = (j: string | null) => { sinRecargar.current = false; setJefeEstado(j) }
  const setJefeSinRecargar = (j: string) => { sinRecargar.current = true; setJefeEstado(j) }
  const [eligiendo, setEligiendo] = useState(false)
  const [abierta, setAbierta] = useState<string | null>(null)
  const [pestana, setPestana] = useState<Pestana>('por_revisar')
  const [busca, setBusca] = useState('')
  const [nota, setNota] = useState<Nota>(null)
  const [vuelta, setVuelta] = useState(0)

  const cargar = useCallback(async (emp: string | null) => {
    const r = await fuente.leer(area, emp)
    if (r.ok) {
      setError(null); setGuardadoEn(null)
      if (r.data.fichas === null) {
        if (fuente.modo === 'aparato' && r.data.jefes.length === 1 && !emp) { setJefe(r.data.jefes[0].id); return }
        setDatos(r.data); setEligiendo(true); return
      }
      setDatos(r.data); setEligiendo(false)
      const clave = fuente.modo === 'sesion' ? 'yo' : emp ?? ''
      guardarLista(fuente.modo, clave, r.crudo)
      guardarUltimoJefe(fuente.modo, fuente.local, area, clave)
      return
    }
    if (r.noHabilitado) { borrarTodo(); fuente.onNoHabilitado?.() }
    if (r.red) {
      // sin señal: la última lista guardada (en la tablet, la del último jefe que revisó en este aparato)
      const clave = fuente.modo === 'sesion' ? 'yo' : emp ?? leerUltimoJefe(fuente.modo, fuente.local, area) ?? ''
      const g = leerLista(fuente.modo, fuente.local, area, clave)
      if (g) { if (fuente.modo === 'aparato' && !emp && clave) setJefeSinRecargar(clave); setDatos(g.datos); setGuardadoEn(g.guardadoEn); setEligiendo(false); setError(null); return }
      setError('Sin señal y esta tablet todavía no tiene las recetas guardadas. Probá de nuevo cuando vuelva.')
      return
    }
    setError(r.error)
  }, [fuente, area])

  useEffect(() => {
    if (sinRecargar.current) { sinRecargar.current = false; return }
    void cargar(fuente.modo === 'sesion' ? null : jefe)
  }, [cargar, jefe, fuente.modo, vuelta])

  const fichas = useMemo(() => (datos?.fichas ? ordenar(datos.fichas) : []), [datos])
  // se lee del aparato en cada vuelta (lo que quedó sin enviar cambia al enviar o al perder la señal)
  const sinEnviar = recetasSinEnviar(fuente.modo, fuente.local, area)

  const titulo = `Recetas de ${NOMBRE_AREA[area]}`
  if (error) return (
    <section className="cnt est cnt-paso rj" data-testid="rj-error">
      <h2 className="cnt-titulo">{titulo}</h2>
      <Aviso tipo="error" titulo={error} />
      <div className="cnt-pie">
        <button type="button" className="cnt-accion" onClick={() => { setError(null); setVuelta(v => v + 1) }}>Probar de nuevo</button>
        <button type="button" className="cnt-accion texto" onClick={onSalir}>Volver</button>
      </div>
    </section>
  )
  if (!datos || (datos.fichas === null && !eligiendo)) return <p className="cnt-nota" role="status">Cargando las recetas…</p>

  if (eligiendo || (fuente.modo === 'aparato' && !jefe)) {
    if (datos.jefes.length === 0) return (
      <section className="cnt est cnt-paso rj" data-testid="rj-sin-jefe">
        <h2 className="cnt-titulo">{titulo}</h2>
        <Aviso tipo="error" titulo={`Solo el jefe de ${NOMBRE_AREA[area]} revisa las recetas, y todavía no hay uno marcado en este local.`}>
          Pedile al encargado que marque la casilla «Jefe de {NOMBRE_AREA[area]}» en la ficha del empleado.
        </Aviso>
        <div className="cnt-pie"><button type="button" className="cnt-accion" onClick={onSalir}>Volver</button></div>
      </section>
    )
    return (
      <section className="cnt est cnt-paso rj" data-testid="rj-quien">
        <h2 className="cnt-titulo">{titulo}</h2>
        <p className="cnt-nota">Revisás cada receta una vez: tocás solo lo que está distinto y mandás «Así lo hacemos». El dueño la publica. Solo el jefe de {NOMBRE_AREA[area]} revisa las recetas.</p>
        <h3 className="cnt-subtitulo">¿Quién revisa?</h3>
        <div className="cnt-opciones nombres">
          {datos.jefes.map(j => <button key={j.id} type="button" className="cnt-opcion" onClick={() => { setJefe(j.id); setEligiendo(false); setDatos(null) }}>{j.nombre}</button>)}
        </div>
        <div className="cnt-pie"><button type="button" className="cnt-accion texto" onClick={onSalir}>Volver</button></div>
      </section>
    )
  }

  const ficha = abierta ? fichas.find(f => f.id === abierta) ?? null : null
  if (ficha) return (
    <FichaRevisar key={ficha.id} f={ficha} datos={datos} fuente={fuente} area={area} empleado={fuente.modo === 'sesion' ? null : jefe}
      notaInicial={nota}
      onVolver={() => { setNota(null); setAbierta(null); setVuelta(v => v + 1) }}
      onEnviada={(texto) => {
        // «Enviada al dueño. Sigue: Plato B.» y abre sola la siguiente de la lista
        const sig = fichas.find(x => x.id !== ficha.id && dePestana(x, 'por_revisar')) ?? null
        setDatos(d => d && d.fichas ? { ...d, fichas: d.fichas.map(x => x.id === ficha.id ? { ...x, estado: 'enviada' } : x) } : d)
        setNota({ tipo: 'exito', texto: sig ? `${texto} Sigue: ${sig.nombre}.` : `${texto} No quedan más por revisar.` })
        setAbierta(sig ? sig.id : null)
      }}
      onRecargar={() => { setAbierta(null); setVuelta(v => v + 1) }} />
  )

  const quien = datos.jefes.find(j => j.id === jefe)?.nombre
  const res = datos.resumen
  const revisadas = fichas.filter(f => f.estado === 'enviada' || f.estado === 'publicada').length
  const lista = fichas.filter(f => dePestana(f, pestana)).filter(f => !busca.trim() || f.nombre.toLowerCase().includes(busca.trim().toLowerCase()))
  const cuenta = (p: Pestana) => fichas.filter(f => dePestana(f, p)).length

  return (
    <section className="cnt est cnt-paso rj" data-testid="rj-lista">
      <header className="cnt-encabezado">
        <button type="button" className="cnt-link" onClick={onSalir}>{volver}</button>
        <h2 className="cnt-titulo">{titulo}</h2>
        {quien && <span className="cnt-quien">Revisa: <strong>{quien}</strong>{datos.jefes.length > 1 && <> <button type="button" className="cnt-link" onClick={() => { setJefe(null); setDatos(null); setVuelta(v => v + 1) }}>Cambiar</button></>}</span>}
      </header>
      <p className="rj-resumen" data-testid="rj-avance">
        Revisaste {revisadas} de {fichas.length}{res ? ` · lo que falta es el ${pct(res.faltaPct)} de lo que se vende` : ''}
      </p>
      <div className="enc-barra" role="progressbar" aria-valuemin={0} aria-valuemax={fichas.length} aria-valuenow={revisadas} aria-label="Avance">
        <div className="enc-barra-llena" style={{ width: `${Math.round((revisadas / Math.max(1, fichas.length)) * 100)}%` }} />
      </div>
      {guardadoEn && <Aviso tipo="info" titulo={`Sin señal: es la lista guardada a las ${horaCR(guardadoEn)}. Podés corregir; enviar espera la señal.`} />}
      {nota && <Aviso tipo={nota.tipo === 'error' ? 'error' : nota.tipo === 'exito' ? 'hecho' : 'info'} titulo={nota.texto} />}
      <div className="rj-pestanas" role="group" aria-label="Qué ver">
        {(['por_revisar', 'enviadas', 'publicadas'] as const).map(p => (
          <button key={p} type="button" className={`rj-pestana${pestana === p ? ' activa' : ''}`} aria-pressed={pestana === p} onClick={() => setPestana(p)}>
            {p === 'por_revisar' ? 'Por revisar' : p === 'enviadas' ? 'Enviadas' : 'Publicadas'} {cuenta(p)}
          </button>
        ))}
        <input type="search" className="cnt-buscar-campo" aria-label="Buscar receta" placeholder="🔍 Buscar" value={busca} onChange={e => setBusca(e.target.value)} />
      </div>
      {lista.length === 0 ? (
        <p className="cnt-nota">{pestana === 'por_revisar' ? `No quedan recetas por revisar en ${NOMBRE_AREA[area]}. ¡Gracias!` : 'Nada por acá todavía.'}</p>
      ) : (
        <div className="rj-lista">
          {lista.map(f => {
            const g = leerRev(fuente.modo, fuente.local, area, f.id)
            const rev = g?.rev ?? revisionInicial(f, datos)
            const n = f.estado === 'sin_escribir' && !g ? null : faltan(rev, f.tipo === 'preparacion')
            const est = estadoTexto(f, n, sinEnviar.has(f.id))
            const sub = f.tipo === 'preparacion' && f.ventaPct > 0 ? `preparación · ${pct(f.ventaPct)}` : f.ventaPct > 0 ? pct(f.ventaPct) : TIPO[f.tipo]
            return (
              <button key={f.id} type="button" className="rj-fila" data-testid="rj-fila" onClick={() => { setNota(null); setAbierta(f.id) }}>
                <span aria-hidden="true">{f.estado === 'devuelta' ? '↩' : ''}</span>
                <span><span className="rj-fila-nombre">{f.nombre}</span><span className="rj-fila-sub">{sub}</span></span>
                <span className={`rj-fila-estado${f.estado === 'devuelta' ? ' devuelta' : ''}`}>{est} ›</span>
              </button>
            )
          })}
        </div>
      )}
      <div className="cnt-pie"><button type="button" className="cnt-accion texto" onClick={onSalir}>Volver</button></div>
    </section>
  )
}

// ── Una ficha ─────────────────────────────────────────────────────────────────────────────────────────────────────────
type Hoja =
  | { tipo: 'cual'; k: string | null }   // k null = «+ Agregar algo que falta»
  | { tipo: 'cuanto'; k: string }
  | { tipo: 'rinde' }
  | null

function FichaRevisar({ f, datos, fuente, area, empleado, notaInicial, onVolver, onEnviada, onRecargar }: {
  f: FichaJefe; datos: DatosJefe; fuente: FuenteJefe; area: AreaJefe; empleado: string | null; notaInicial: Nota
  onVolver: () => void; onEnviada: (texto: string) => void; onRecargar: () => void
}) {
  const esPrep = f.tipo === 'preparacion'
  const guardada = useMemo(() => leerRev(fuente.modo, fuente.local, area, f.id), [fuente.modo, fuente.local, area, f.id])
  const [rev, setRev] = useState<Revision>(() => guardada?.rev ?? revisionInicial(f, datos))
  const idRef = useRef<string>(guardada?.id ?? f.revision?.id ?? nuevoId())
  const [editando, setEditando] = useState(f.estado !== 'publicada' && !(f.estado === 'sin_escribir' && !guardada && !f.revision))
  const [preguntaSinEscribir, setPreguntaSinEscribir] = useState(f.estado === 'sin_escribir' && !guardada && !f.revision)
  const [compraMedida, setCompraMedida] = useState(false)
  const [hoja, setHoja] = useState<Hoja>(null)
  const [nota, setNota] = useState<Nota>(notaInicial ?? (guardada?.sinEnviar ? { tipo: 'info', texto: MSG_SIN_SENAL } : null))
  const [ocupado, setOcupado] = useState(false)
  const [confirmarNoSeHace, setConfirmarNoSeHace] = useState(false)
  const anchoInicial = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 700px)').matches : true

  const persistir = (r: Revision, extra?: Partial<{ sinEnviar: boolean; accion: AccionJefe }>) => {
    guardarRev(fuente.modo, fuente.local, area, f.id, {
      id: idRef.current, accion: extra?.accion ?? 'asi_lo_hacemos', rev: r, sobreVersion: f.fuenteVersion,
      sinEnviar: extra?.sinEnviar ?? false, actualizado: new Date().toISOString(),
    })
  }
  const cambiar = (r: Revision) => { setRev(r); persistir(r) }
  const ponerLinea = (k: string, cambio: Partial<LineaRev>) => cambiar({ ...rev, lineas: rev.lineas.map(l => l.k === k ? { ...l, ...cambio } : l) })

  async function mandar(accion: AccionJefe, cont: unknown, revParaGuardar: Revision) {
    setOcupado(true); setNota(null)
    persistir(revParaGuardar, { accion })
    const sinSenal = () => { persistir(revParaGuardar, { sinEnviar: true, accion }); setNota({ tipo: 'info', texto: MSG_SIN_SENAL }) }
    let g = await fuente.guardar(area, empleado, idRef.current, f.id, accion, cont, f.fuenteVersion)
    // otra revisión abierta de esta ficha (otro jefe la empezó): se sigue esa (una sola abierta por ficha)
    if (g.ok && !g.data.ok && (g.data.motivo === 'otra_abierta' || g.data.motivo === 'descartada')) {
      idRef.current = g.data.motivo === 'otra_abierta' && g.data.id ? g.data.id : nuevoId()
      persistir(revParaGuardar, { accion })
      g = await fuente.guardar(area, empleado, idRef.current, f.id, accion, cont, f.fuenteVersion)
    }
    if (!g.ok) { setOcupado(false); if (g.red) sinSenal(); else { if (g.noHabilitado) { borrarTodo(); fuente.onNoHabilitado?.() } setNota({ tipo: 'error', texto: g.error }) } return }
    if (!g.data.ok) {
      setOcupado(false)
      if (g.data.motivo === 'ya_publicada') { borrarRev(fuente.modo, fuente.local, area, f.id); setNota({ tipo: 'info', texto: 'Esa ficha ya la publicaron: mirá la nueva.' }); onRecargar(); return }
      setNota({ tipo: 'error', texto: 'No se pudo guardar la revisión. Probá de nuevo.' }); return
    }
    const e = await fuente.enviar(area, empleado, idRef.current)
    setOcupado(false)
    if (!e.ok) { if (e.red) sinSenal(); else setNota({ tipo: 'error', texto: e.error }); return }
    if (!e.data.ok) {
      if (e.data.motivo === 'ya_publicada') { borrarRev(fuente.modo, fuente.local, area, f.id); setNota({ tipo: 'info', texto: 'Esa ficha ya la publicaron: mirá la nueva.' }); onRecargar(); return }
      setNota({ tipo: 'error', texto: 'El dueño descartó esta revisión: volvé a abrir la ficha.' }); return
    }
    // recién acá, con la respuesta de la base, se da por enviada
    borrarRev(fuente.modo, fuente.local, area, f.id)
    onEnviada(accion === 'asi_lo_hacemos' ? 'Enviada al dueño.' : 'Se la pasamos al dueño.')
  }

  const nFaltan = faltan(rev, esPrep)
  const nDudas = dudas(rev)
  const textoEnviar = nDudas > 0 ? `Enviar con ${nDudas} ${nDudas === 1 ? 'duda' : 'dudas'} para el dueño` : 'Así lo hacemos · Enviar ✓'
  const enviarAsi = () => void mandar('asi_lo_hacemos', contenido(rev), rev)

  const encabezado = (
    <>
      <header className="cnt-encabezado">
        <button type="button" className="cnt-link" onClick={onVolver}>‹ Recetas</button>
        <h2 className="cnt-titulo" data-testid="rj-ficha-nombre">{f.nombre} · {TIPO[f.tipo]} de {NOMBRE_AREA[area]}</h2>
        <span className="rj-fila-estado" data-testid="rj-ficha-estado">{f.estado === 'publicada' && !editando ? 'Publicada' : f.estado === 'enviada' ? 'Enviada' : textoFaltan(nFaltan)}</span>
      </header>
      {f.revision?.empezo && f.revision.estado !== 'devuelta' && <p className="cnt-nota" data-testid="rj-empezo">La empezó {f.revision.empezo}{f.revision.estado === 'enviada' ? ' y ya la envió: si cambiás algo, hay que volver a enviarla.' : '. Seguís la misma revisión.'}</p>}
      {f.estado === 'devuelta' && <Aviso tipo="info" titulo={`Te la devolvieron${f.revision?.motivo ? `: «${f.revision.motivo}»` : ''}.`} />}
      {nota && <Aviso tipo={nota.tipo === 'error' ? 'error' : nota.tipo === 'exito' ? 'hecho' : 'info'} titulo={nota.texto} />}
    </>
  )

  // Preparación sin escribir: primero, cómo es
  if (preguntaSinEscribir) return (
    <section className="cnt est cnt-paso rj" data-testid="rj-sin-escribir">
      {encabezado}
      <h3 className="cnt-subtitulo">Esta preparación no está escrita. ¿Cómo es?</h3>
      {!compraMedida ? (
        <div className="cnt-opciones">
          <button type="button" className="cnt-opcion" onClick={() => { setPreguntaSinEscribir(false); setEditando(true) }}>La hacemos acá: la escribo ahora</button>
          {esPrep && <button type="button" className="cnt-opcion" onClick={() => setCompraMedida(true)}>Se compra hecha</button>}
          <button type="button" className="cnt-opcion" disabled={ocupado} onClick={() => void mandar('pasar_al_dueno', {}, rev)}>Está escrita en otro lado: se la paso al dueño</button>
          <button type="button" className="cnt-opcion" disabled={ocupado} onClick={() => void mandar('no_se_hace_mas', {}, rev)}>Ya no se usa</button>
        </div>
      ) : (
        <>
          <p className="cnt-nota">¿Cómo se compra?</p>
          <div className="cnt-opciones">
            {([['g', 'Por peso'], ['ml', 'Por volumen'], ['ud', 'Por unidad']] as const).map(([m, t]) => (
              <button key={m} type="button" className="cnt-opcion" disabled={ocupado} onClick={() => {
                // §4 caso 3: una preparación de una sola línea, el producto comprado, que rinde lo mismo que lleva
                const cant = m === 'ud' ? 1 : 1000
                const r: Revision = { lineas: [{ k: 'compra', ref: { tipo: 'nuevo', nombre: `${f.nombre} (comprada)`.slice(0, 120), medida: m }, cantidad: cant, unidad: m, noLleva: false, noSe: false, hueco: null, dicho: null, deEncuesta: false, antes: null, nota: null }], rinde: { cantidad: cant, unidad: m }, rindeHueco: false, rindeDicho: null, rindeDeEncuesta: false }
                void mandar('se_compra_hecha', contenido(r), r)
              }}>{t}</button>
            ))}
          </div>
          <button type="button" className="cnt-accion texto" onClick={() => setCompraMedida(false)}>‹ Volver</button>
        </>
      )}
    </section>
  )

  const fila = (l: LineaRev) => {
    const lista = lineaLista(l)
    const nombre = l.ref?.nombre ?? (l.dicho ? `«${l.dicho}»` : 'Línea sin completar')
    const cant = l.noLleva ? 'no lleva' : l.noSe ? 'no sé' : l.unidad === 'a_gusto' ? 'a gusto'
      : l.cantidad !== null && l.unidad ? `${num(l.cantidad)} ${NOMBRE_U[l.unidad]}` : ''
    const pide = !lista ? (!l.ref ? '¿cuál es? ›' : '¿cuánto? ›') : '›'
    return (
      <button key={l.k} type="button" data-testid="rj-linea" disabled={!editando}
        className={`rj-linea${!lista ? ' hueco' : ''}${l.noLleva ? ' fuera' : ''}`}
        onClick={() => setHoja(!l.ref && !l.noLleva && !l.noSe ? { tipo: 'cual', k: l.k } : { tipo: 'cuanto', k: l.k })}>
        <span aria-hidden="true">{!lista ? '⚠' : l.ref?.tipo === 'sub' ? '↳' : ''}</span>
        <span>
          {nombre}
          {l.ref?.tipo === 'sub' && !l.ref.publicada && <span className="rj-tag">sin escribir</span>}
          {l.ref?.tipo === 'nuevo' && <span className="rj-tag">nuevo</span>}
          {l.deEncuesta && <span className="rj-tag" data-testid="rj-de-encuesta">respondido en la encuesta</span>}
          {l.hueco && l.dicho && l.ref && <span className="rj-linea-dice">en la ficha dice: «{l.dicho}»</span>}
        </span>
        <span className="rj-linea-cant">{cant} {editando ? pide : ''}</span>
      </button>
    )
  }

  const lineaHoja = hoja && hoja.tipo !== 'rinde' && hoja.k ? rev.lineas.find(l => l.k === hoja.k) ?? null : null

  return (
    <section className="cnt est cnt-paso rj" data-testid="rj-ficha">
      {encabezado}
      {editando && <p className="cnt-nota">¿Así lo hacen hoy? Tocá lo que esté distinto.</p>}

      {hoja?.tipo === 'cual' && (
        <HojaCual linea={lineaHoja} datos={datos}
          onElegir={ref => {
            if (!lineaHoja) {
              // «+ Agregar algo que falta»: la línea nueva, y enseguida «¿cuánto?»
              const k = `n${Date.now().toString(36)}`
              const medida = ref.tipo === 'sub' ? null : ref.medida
              const u: UnidadReceta = ref.tipo === 'insumo' ? unidadPreferida(ref.id, ref.medida, datos.fichas ?? []) : medida ?? 'g'
              cambiar({ ...rev, lineas: [...rev.lineas, { k, ref, cantidad: null, unidad: u, noLleva: false, noSe: false, hueco: 'cuanto', dicho: null, deEncuesta: false, antes: null, nota: null }] })
              setHoja({ tipo: 'cuanto', k }); return
            }
            const medida = ref.tipo === 'sub' ? null : ref.medida
            const compatible = lineaHoja.unidad === 'a_gusto' || (lineaHoja.unidad !== null && (medida === null || baseUnidad(lineaHoja.unidad) === medida))
            if (compatible && (lineaHoja.unidad === 'a_gusto' || (lineaHoja.cantidad ?? 0) > 0)) {
              ponerLinea(lineaHoja.k, { ref, noLleva: false, noSe: false, dudaTexto: null }); setHoja(null); return
            }
            const u: UnidadReceta = ref.tipo === 'insumo' ? unidadPreferida(ref.id, ref.medida, datos.fichas ?? []) : (compatible && lineaHoja.unidad) || (medida ?? 'g')
            ponerLinea(lineaHoja.k, { ref, unidad: u, cantidad: null, noLleva: false, noSe: false, dudaTexto: null })
            setHoja({ tipo: 'cuanto', k: lineaHoja.k })
          }}
          onNuevo={nombreNuevo => {
            const medida = medidaDe(lineaHoja?.unidad ?? null)
            const ref: Ref = { tipo: 'nuevo', nombre: nombreNuevo.slice(0, 120), medida }
            if (!lineaHoja) {
              const k = `n${Date.now().toString(36)}`
              cambiar({ ...rev, lineas: [...rev.lineas, { k, ref, cantidad: null, unidad: medida, noLleva: false, noSe: false, hueco: 'cuanto', dicho: null, deEncuesta: false, antes: null, nota: null }] })
              setHoja({ tipo: 'cuanto', k }); return
            }
            const ok = lineaHoja.unidad !== null && baseUnidad(lineaHoja.unidad) === medida && (lineaHoja.cantidad ?? 0) > 0
            ponerLinea(lineaHoja.k, { ref, noLleva: false, noSe: false, dudaTexto: null, ...(ok ? {} : { unidad: medida, cantidad: null }) })
            setHoja(ok ? null : { tipo: 'cuanto', k: lineaHoja.k })
          }}
          onPrepSinEscribir={() => { if (lineaHoja) ponerLinea(lineaHoja.k, { noSe: true, noLleva: false, dudaTexto: `Es una preparación nuestra sin escribir: «${(lineaHoja.dicho ?? '').slice(0, 120)}»` }); setHoja(null) }}
          onNoLleva={() => { if (lineaHoja) ponerLinea(lineaHoja.k, { noLleva: true, noSe: false }); setHoja(null) }}
          onNoSe={() => { if (lineaHoja) ponerLinea(lineaHoja.k, { noSe: true, noLleva: false, dudaTexto: null }); setHoja(null) }}
          onCerrar={() => setHoja(null)} />
      )}
      {hoja?.tipo === 'cuanto' && lineaHoja && (
        <HojaCuanto key={lineaHoja.k} linea={lineaHoja}
          onListo={(cantidad, unidad) => { ponerLinea(lineaHoja.k, { cantidad, unidad, noLleva: false, noSe: false, dudaTexto: null }); setHoja(null) }}
          onNoLleva={() => { ponerLinea(lineaHoja.k, { noLleva: true, noSe: false }); setHoja(null) }}
          onNoSe={() => { ponerLinea(lineaHoja.k, { noSe: true, noLleva: false, dudaTexto: null }); setHoja(null) }}
          onCambiar={() => setHoja({ tipo: 'cual', k: lineaHoja.k })}
          onCerrar={() => setHoja(null)} />
      )}
      {hoja?.tipo === 'rinde' && (
        <HojaRinde rinde={rev.rinde} dicho={rev.rindeDicho}
          onListo={r => { cambiar({ ...rev, rinde: r, rindeHueco: false }); setHoja(null) }} onCerrar={() => setHoja(null)} />
      )}

      {!hoja && (
        <div className="rj-cuerpo">
          <div className="rj-bloque" data-testid="rj-lleva">
            <span className="rj-etq">Lleva</span>
            {rev.lineas.length === 0 && <p className="cnt-nota">Todavía no tiene ingredientes.</p>}
            {rev.lineas.map(fila)}
            {editando && <button type="button" className="cnt-accion" data-testid="rj-agregar" onClick={() => setHoja({ tipo: 'cual', k: null })}>+ Agregar algo que falta</button>}
            <span className="rj-etq">Rinde</span>
            <button type="button" data-testid="rj-rinde" disabled={!editando}
              className={`rj-linea${esPrep && (!rev.rinde || rev.rindeHueco) ? ' hueco' : ''}`} onClick={() => setHoja({ tipo: 'rinde' })}>
              <span aria-hidden="true">{esPrep && (!rev.rinde || rev.rindeHueco) ? '⚠' : ''}</span>
              <span>{rev.rinde ? `${num(rev.rinde.cantidad)} ${NOMBRE_U[rev.rinde.unidad]}` : esPrep ? '¿Cuánto sale de esta receta?' : '—'}
                {rev.rindeDeEncuesta && <span className="rj-tag">respondido en la encuesta</span>}</span>
              <span className="rj-linea-cant">{editando ? '›' : ''}</span>
            </button>
          </div>
          <details className="rj-bloque" open={anchoInicial} data-testid="rj-como">
            <summary className="rj-etq">Cómo se hace (solo para leer)</summary>
            {f.pasos.length > 0 ? <ol className="rj-pasos">{f.pasos.map((p, i) => <li key={i}>{p}</li>)}</ol> : <p className="cnt-nota">Sin pasos escritos.</p>}
            {f.cuidado.length > 0 && <><span className="rj-etq">Cuidado</span><ul className="rj-pasos">{f.cuidado.map((p, i) => <li key={i}>{p}</li>)}</ul></>}
            {f.pasosOcultos > 0 && <p className="cnt-nota" data-testid="rj-ocultos">{f.pasosOcultos === 1 ? 'Un texto' : `${f.pasosOcultos} textos`} de la ficha no se muestra{f.pasosOcultos === 1 ? '' : 'n'} acá porque habla{f.pasosOcultos === 1 ? '' : 'n'} de montos: lo ve el dueño.</p>}
            <p className="cnt-nota">Alérgenos: {f.alergenosPorConfirmar ? 'por confirmar' : 'cargados'}</p>
          </details>
        </div>
      )}

      {!hoja && (
        <div className="rj-pie">
          {!editando ? (
            <>
              <button type="button" className="cnt-accion texto" onClick={onVolver}>‹ Recetas</button>
              <button type="button" className="cnt-accion primaria" data-testid="rj-cambio-algo" onClick={() => setEditando(true)}>Cambió algo</button>
            </>
          ) : confirmarNoSeHace ? (
            <>
              <span className="cnt-nota">¿Ya no la hacen? Lo decide el dueño; no se borra nada.</span>
              <button type="button" className="cnt-accion texto" onClick={() => setConfirmarNoSeHace(false)}>No, volver</button>
              <button type="button" className="cnt-accion peligro" disabled={ocupado} onClick={() => void mandar('no_se_hace_mas', {}, rev)}>Sí, no lo hacemos más</button>
            </>
          ) : (
            <>
              <button type="button" className="cnt-accion" onClick={() => setConfirmarNoSeHace(true)}>No lo hacemos más</button>
              <button type="button" className="cnt-accion primaria" data-testid="rj-enviar" disabled={ocupado || nFaltan > 0} onClick={enviarAsi}>
                {ocupado ? 'Enviando…' : nFaltan > 0 ? `${textoFaltan(nFaltan)} (o tocá «No sé»)` : textoEnviar}
              </button>
            </>
          )}
        </div>
      )}
    </section>
  )
}

// ── Hoja «¿Cuál es?» ─────────────────────────────────────────────────────────────────────────────────────────────────
function HojaCual({ linea, datos, onElegir, onNuevo, onPrepSinEscribir, onNoLleva, onNoSe, onCerrar }: {
  linea: LineaRev | null; datos: DatosJefe
  onElegir: (r: Ref) => void; onNuevo: (nombre: string) => void; onPrepSinEscribir: () => void
  onNoLleva: () => void; onNoSe: () => void; onCerrar: () => void
}) {
  const [busca, setBusca] = useState('')
  const sug = useMemo(() => sugerencias(linea?.nombreFicha ?? linea?.dicho ?? null, datos), [linea, datos])
  const encontrados = useMemo(() => buscar(busca, datos), [busca, datos])
  const nombreNuevo = (busca.trim() || linea?.nombreFicha || linea?.dicho || '').trim()
  return (
    <div className="rj-hoja" role="dialog" aria-label="¿Cuál es?" data-testid="rj-hoja-cual">
      <p className="rj-hoja-titulo">{linea?.dicho ? <>En la ficha dice: «{linea.dicho}»</> : 'Agregar algo que falta'}</p>
      <p className="cnt-nota">{linea ? '¿Cuál es?' : '¿Qué lleva?'}{sug.length > 0 ? ' (las más parecidas)' : ''}</p>
      {sug.length > 0 && (
        <div className="rj-sugeridas" data-testid="rj-sugeridas">
          {sug.map(r => <button key={`${r.tipo}:${'id' in r ? r.id : r.nombre}`} type="button" className="cnt-opcion" onClick={() => onElegir(r)}>{r.nombre}{r.tipo === 'sub' ? ' (preparación)' : ''}</button>)}
        </div>
      )}
      <input type="search" className="cnt-buscar-campo" aria-label="Buscar otro" placeholder="🔍 Buscar otro…" value={busca} onChange={e => setBusca(e.target.value)} />
      {encontrados.length > 0 && (
        <div className="rj-sugeridas">
          {encontrados.map(r => <button key={`${r.tipo}:${'id' in r ? r.id : r.nombre}`} type="button" className="cnt-opcion" onClick={() => onElegir(r)}>{r.nombre}{r.tipo === 'sub' ? ' (preparación)' : ''}</button>)}
        </div>
      )}
      <div className="rj-sugeridas">
        {linea && <button type="button" className="cnt-accion" onClick={onPrepSinEscribir}>Es una preparación nuestra sin escribir</button>}
        <button type="button" className="cnt-accion" disabled={!nombreNuevo} onClick={() => onNuevo(nombreNuevo)}>
          Es un ingrediente nuevo{nombreNuevo ? `: «${nombreNuevo.slice(0, 40)}»` : ''}
        </button>
        {linea && <button type="button" className="cnt-accion" onClick={onNoLleva}>No lleva</button>}
        {linea && <button type="button" className="cnt-accion" onClick={onNoSe}>No sé</button>}
        <button type="button" className="cnt-accion texto" onClick={onCerrar}>Cerrar</button>
      </div>
    </div>
  )
}

// ── Hoja «¿Cuánto lleva?» ────────────────────────────────────────────────────────────────────────────────────────────
const TECLAS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', ',', '0'] as const
function Teclas({ texto, onTexto }: { texto: string; onTexto: (t: string) => void }) {
  const tecla = (d: string) => {
    if (d === ',') { if (!texto.includes(',')) onTexto((texto || '0') + ','); return }
    const [ent, dec] = texto.split(',')
    if (dec !== undefined ? dec.length >= 3 : (ent ?? '').length >= 6) return
    onTexto(texto === '0' ? d : texto + d)
  }
  return (
    <div className="cnt-teclas" data-testid="rj-teclado">
      {TECLAS.map(d => <button key={d} type="button" className="cnt-tecla" aria-label={d === ',' ? 'coma' : d} onClick={() => tecla(d)}>{d}</button>)}
      <button type="button" className="cnt-tecla" aria-label="borrar" onClick={() => onTexto(texto.slice(0, -1))}>⌫</button>
    </div>
  )
}
const leer = (t: string): number | null => { const x = t.replace(',', '.'); return /^\d+(\.\d+)?$/.test(x) && Number(x) > 0 ? Number(x) : null }

function HojaCuanto({ linea, onListo, onNoLleva, onNoSe, onCambiar, onCerrar }: {
  linea: LineaRev; onListo: (c: number | null, u: UnidadReceta) => void; onNoLleva: () => void; onNoSe: () => void; onCambiar: () => void; onCerrar: () => void
}) {
  const medida = linea.ref?.tipo === 'sub' || !linea.ref ? null : linea.ref.medida
  const ofrecidas = unidadesDe(medida)
  const inicial = linea.unidad && linea.unidad !== 'a_gusto' && ofrecidas.includes(linea.unidad) ? linea.unidad : ofrecidas[0]
  const [unidad, setUnidad] = useState<UnidadReceta>(inicial)
  // el primer número que se toca reemplaza lo que había (como seleccionar todo)
  const [texto, setTexto] = useState(linea.cantidad !== null && !linea.noLleva && !linea.noSe ? num(linea.cantidad) : '')
  const [fresco, setFresco] = useState(true)
  const [seguro, setSeguro] = useState<number | null>(null)
  const valor = leer(texto)
  const listo = () => {
    if (valor === null) return
    if (muyLejos(linea.antes, valor, unidad)) { setSeguro(valor); return }
    onListo(valor, unidad)
  }
  if (seguro !== null && linea.antes) return (
    <div className="rj-hoja" role="dialog" aria-label="¿Seguro?" data-testid="rj-seguro">
      <p className="rj-hoja-titulo">En la ficha decía {num(linea.antes.cantidad)} {NOMBRE_U[linea.antes.unidad]} y pusiste {num(seguro)} {NOMBRE_U[unidad]}. ¿Seguro?</p>
      <div className="rj-sugeridas">
        <button type="button" className="cnt-accion primaria" onClick={() => onListo(seguro, unidad)}>Sí, son {num(seguro)} {NOMBRE_U[unidad]}</button>
        <button type="button" className="cnt-accion" onClick={() => setSeguro(null)}>Corregir</button>
      </div>
    </div>
  )
  return (
    <div className="rj-hoja" role="dialog" aria-label="¿Cuánto lleva?" data-testid="rj-hoja-cuanto">
      <p className="rj-hoja-titulo">{linea.ref?.nombre ?? 'Ingrediente'} · ¿cuánto lleva?</p>
      {linea.dicho && <p className="cnt-nota">En la ficha dice: «{linea.dicho}»</p>}
      <div className="rj-hoja-cuerpo">
        <div>
          <div className="cnt-pantallita" aria-live="polite"><span data-testid="rj-tecleado">{texto || '—'}</span> <small>{NOMBRE_U[unidad]}</small></div>
          <Teclas texto={fresco ? '' : texto} onTexto={t => { setFresco(false); setTexto(t) }} />
        </div>
        <div className="cnt-paso">
          <div className="cnt-opciones" role="group" aria-label="Unidad" data-testid="rj-unidades">
            {ofrecidas.map(u => (
              <button key={u} type="button" className={`cnt-opcion${unidad === u ? ' activa' : ''}`} aria-pressed={unidad === u} onClick={() => setUnidad(u)}>{NOMBRE_U[u]}</button>
            ))}
          </div>
          <p className="cnt-nota">{medida ? `Solo su medida (${medida === 'g' ? 'peso' : medida === 'ml' ? 'volumen' : 'unidades'}).` : 'Peso, volumen o unidades.'}</p>
          <div className="rj-sugeridas">
            <button type="button" className="cnt-accion" onClick={() => onListo(null, 'a_gusto')}>A gusto</button>
            <button type="button" className="cnt-accion" onClick={onNoLleva}>No lleva</button>
            <button type="button" className="cnt-accion" onClick={onNoSe}>No sé</button>
            {!linea.hueco && <button type="button" className="cnt-accion" onClick={onCambiar}>Cambiar el ingrediente</button>}
          </div>
          <div className="rj-pie">
            <button type="button" className="cnt-accion texto" onClick={onCerrar}>Cerrar</button>
            <button type="button" className="cnt-accion primaria" data-testid="rj-listo" disabled={valor === null} onClick={listo}>Listo</button>
          </div>
        </div>
      </div>
    </div>
  )
}

// ── Hoja «Rinde» ─────────────────────────────────────────────────────────────────────────────────────────────────────
function HojaRinde({ rinde, dicho, onListo, onCerrar }: {
  rinde: { cantidad: number; unidad: UnidadReceta } | null; dicho: string | null
  onListo: (r: { cantidad: number; unidad: UnidadReceta }) => void; onCerrar: () => void
}) {
  const [unidad, setUnidad] = useState<UnidadReceta>(rinde && UNIDADES_RINDE.includes(rinde.unidad) ? rinde.unidad : 'g')
  const [texto, setTexto] = useState(rinde ? num(rinde.cantidad) : '')
  const [fresco, setFresco] = useState(true)
  const valor = leer(texto)
  return (
    <div className="rj-hoja" role="dialog" aria-label="Rinde" data-testid="rj-hoja-rinde">
      <p className="rj-hoja-titulo">¿Cuánto sale de esta receta?</p>
      {dicho && <p className="cnt-nota">En la ficha dice: «{dicho}»</p>}
      <div className="rj-hoja-cuerpo">
        <div>
          <div className="cnt-pantallita" aria-live="polite"><span>{texto || '—'}</span> <small>{NOMBRE_U[unidad]}</small></div>
          <Teclas texto={fresco ? '' : texto} onTexto={t => { setFresco(false); setTexto(t) }} />
        </div>
        <div className="cnt-paso">
          <div className="cnt-opciones" role="group" aria-label="Unidad del rinde">
            {UNIDADES_RINDE.map(u => <button key={u} type="button" className={`cnt-opcion${unidad === u ? ' activa' : ''}`} aria-pressed={unidad === u} onClick={() => setUnidad(u)}>{NOMBRE_U[u]}</button>)}
          </div>
          <div className="rj-pie">
            <button type="button" className="cnt-accion texto" onClick={onCerrar}>Cerrar</button>
            <button type="button" className="cnt-accion primaria" disabled={valor === null} onClick={() => valor !== null && onListo({ cantidad: valor, unidad })}>Listo</button>
          </div>
        </div>
      </div>
    </div>
  )
}
