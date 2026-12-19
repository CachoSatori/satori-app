// «Recetas · lo que falta» (mig 280) · Satori Conteo. Para el jefe del área: una pregunta por pantalla sobre lo que le
// falta a una ficha (cuánto lleva, qué insumo es, cuánto rinde, cómo es una preparación sin ficha…), ordenadas por la venta
// que destraban. Responde con un número y una unidad, eligiendo un insumo del glosario, una opción, «No lleva» o «No sé ·
// preguntar al dueño». «Saltar» la manda al final; «Volver» corrige. Las respuestas NO cambian la ficha: las ve el dueño.
// Nunca muestra costos, precios ni montos: solo el porcentaje de la venta que destraba.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { NOMBRE_AREA, type Area } from './conteoLogica'
import {
  buscarInsumos, cantidadValida, leerNumero, NOMBRE_TIPO_RECETA, NOMBRE_UNIDAD, prefijoContexto, siguienteSinRespuesta, textoPct, textoRespuesta, unidadesPara,
  type EncuestaRecetas as Encuesta, type PreguntaReceta, type RespuestaReceta,
} from '../../recetario/encuesta/encuestaRecetasLogica'
import type { UnidadReceta } from '../../recetario/logica/unidades'

type R<T> = { ok: true; data: T } | { ok: false; error: string; code?: string; red?: boolean }
export interface FuenteRecetas {
  abrir: (area: Area) => Promise<R<Encuesta>>
  responder: (area: Area, pregunta: string, empleado: string, idCliente: string, r: RespuestaReceta) => Promise<R<{ ok: boolean; yaNoEsta: boolean; repetida: boolean }>>
  saltar: (area: Area, pregunta: string, empleado: string) => Promise<R<boolean>>
}
type Nota = { tipo: 'info' | 'error'; texto: string } | null
const nuevoId = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(16)}-0000-4000-8000-${Math.random().toString(16).slice(2, 14).padEnd(12, '0')}`)

export default function EncuestaRecetas({ fuente, area, onSalir }: { fuente: FuenteRecetas; area: Area; onSalir: () => void }) {
  const [enc, setEnc] = useState<Encuesta | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [jefe, setJefe] = useState<string | null>(null)
  const [pos, setPos] = useState(0)
  const [hechas, setHechas] = useState<Record<string, RespuestaReceta | 'salteada'>>({})
  const [cabecera, setCabecera] = useState<{ faltan: number; destrabaPct: number } | null>(null)
  const [nota, setNota] = useState<Nota>(null)
  const [ocupado, setOcupado] = useState(false)
  // id del envío pendiente por pregunta: si no hubo señal, el reintento manda el MISMO id (la base no duplica)
  const pendiente = useRef<Record<string, { id: string; clave: string }>>({})

  const aplicar = useCallback((r: R<Encuesta>) => {
    if (!r.ok) { setError(r.error); return }
    setEnc(r.data); setCabecera({ faltan: r.data.faltan, destrabaPct: r.data.destrabaPct })
    if (r.data.jefes.length === 1) setJefe(j => j ?? r.data.jefes[0].id)
  }, [])
  useEffect(() => {
    let vivo = true
    void fuente.abrir(area).then(r => { if (vivo) aplicar(r) })
    return () => { vivo = false }
  }, [fuente, area, aplicar])
  const refrescarCabecera = () => {
    void fuente.abrir(area).then(r => { if (r.ok) setCabecera({ faltan: r.data.faltan, destrabaPct: r.data.destrabaPct }) })
  }

  async function responder(p: PreguntaReceta, r: RespuestaReceta) {
    if (!enc || !jefe) return
    const clave = JSON.stringify(r)
    const prev = pendiente.current[p.id]
    const idCliente = prev && prev.clave === clave ? prev.id : nuevoId()
    pendiente.current[p.id] = { id: idCliente, clave }
    setOcupado(true); setNota(null)
    const x = await fuente.responder(area, p.id, jefe, idCliente, r)
    setOcupado(false)
    if (!x.ok) { setNota({ tipo: 'error', texto: x.red ? 'Sin señal: no se guardó. Probá de nuevo en un rato (no se duplica).' : x.error }); return }
    delete pendiente.current[p.id]
    if (x.data.yaNoEsta) {
      setNota({ tipo: 'info', texto: 'Esta pregunta ya no hace falta (la ficha se corrigió). Pasamos a la siguiente.' })
      setHechas(h => ({ ...h, [p.id]: { tipo: 'no_se' } }))
    } else {
      setHechas(h => ({ ...h, [p.id]: r }))
    }
    refrescarCabecera()
    setPos(siguienteSinRespuesta(enc.preguntas.map(q => q.id), { ...hechas, [p.id]: r }, pos))
  }

  async function saltar(p: PreguntaReceta) {
    if (!enc || !jefe) return
    setOcupado(true); setNota(null)
    const x = await fuente.saltar(area, p.id, jefe)
    setOcupado(false)
    if (!x.ok) { setNota({ tipo: 'error', texto: x.red ? 'Sin señal: probá de nuevo en un rato.' : x.error }); return }
    const h = hechas[p.id] ? hechas : { ...hechas, [p.id]: 'salteada' as const }
    setHechas(h)
    setPos(siguienteSinRespuesta(enc.preguntas.map(q => q.id), h, pos))
  }

  const titulo = `Recetas · lo que falta · ${NOMBRE_AREA[area]}`
  if (error) return (
    <section className="cnt est cnt-paso enc" data-testid="recetas">
      <h2 className="cnt-titulo">{titulo}</h2>
      <Aviso tipo="error" titulo={error} />
      <div className="cnt-pie">
        <button type="button" className="cnt-accion" onClick={() => { setError(null); void fuente.abrir(area).then(aplicar) }}>Probar de nuevo</button>
        <button type="button" className="cnt-accion texto" onClick={onSalir}>Salir</button>
      </div>
    </section>
  )
  if (!enc) return <p className="cnt-nota" role="status">Cargando la lista…</p>

  const salirBoton = <div className="cnt-pie"><button type="button" className="cnt-accion" onClick={onSalir}>Volver al inicio</button></div>
  if (!enc.activa || enc.preguntas.length === 0) return (
    <section className="cnt est cnt-paso enc" data-testid="recetas">
      <h2 className="cnt-titulo">{titulo}</h2>
      <p>{enc.activa ? `No quedan preguntas de recetas en ${NOMBRE_AREA[area]}. ¡Gracias!` : 'Esta lista no está prendida en este local.'}</p>
      {salirBoton}
    </section>
  )
  if (enc.jefes.length === 0) return (
    <section className="cnt est cnt-paso enc" data-testid="recetas">
      <h2 className="cnt-titulo">{titulo}</h2>
      <Aviso tipo="error" titulo={`Todavía no hay jefe de ${NOMBRE_AREA[area]} marcado en este local.`}>
        Pedile al encargado que marque la casilla «Jefe de {NOMBRE_AREA[area]}» en la ficha del empleado.
      </Aviso>
      {salirBoton}
    </section>
  )
  if (!jefe) return (
    <section className="cnt est cnt-paso enc" data-testid="recetas">
      <h2 className="cnt-titulo">{titulo}</h2>
      <p className="cnt-nota">Son preguntas cortas sobre lo que le falta a cada receta, empezando por lo que más se vende. Responde el jefe de {NOMBRE_AREA[area]}.</p>
      <h3 className="cnt-subtitulo">¿Quién responde?</h3>
      <div className="cnt-opciones nombres">
        {enc.jefes.map(j => <button key={j.id} type="button" className="cnt-opcion" onClick={() => setJefe(j.id)}>{j.nombre}</button>)}
      </div>
      <div className="cnt-pie"><button type="button" className="cnt-accion texto" onClick={onSalir}>Salir</button></div>
    </section>
  )

  const quien = enc.jefes.find(j => j.id === jefe)?.nombre ?? ''
  const avisoNota = nota && <Aviso tipo={nota.tipo === 'error' ? 'error' : 'info'} titulo={nota.texto} />
  const cab = cabecera ?? { faltan: enc.faltan, destrabaPct: enc.destrabaPct }
  const contador = (
    <p className="enc-avance-texto rec-contador" data-testid="contador">
      Faltan {cab.faltan} · destraba {textoPct(cab.destrabaPct)} de la venta
    </p>
  )

  if (pos >= enc.preguntas.length) {
    const respondidas = Object.values(hechas).filter(h => h !== 'salteada').length
    const salteadas = Object.values(hechas).filter(h => h === 'salteada').length
    return (
      <section className="cnt est cnt-paso enc" data-testid="recetas-fin">
        <h2 className="cnt-titulo">¡Listo, gracias!</h2>
        {contador}
        <p>Respondiste {respondidas} {respondidas === 1 ? 'pregunta' : 'preguntas'}{salteadas > 0 ? ` y saltaste ${salteadas}` : ''}. El dueño las revisa y las pasa a las fichas.</p>
        {salteadas > 0 && <p className="cnt-nota">Las que saltaste vuelven al final de la lista la próxima vez.</p>}
        <div className="cnt-pie">
          <button type="button" className="cnt-accion texto" onClick={() => setPos(0)}>Revisar desde el principio</button>
          <button type="button" className="cnt-accion primaria" onClick={onSalir}>Volver al inicio</button>
        </div>
      </section>
    )
  }

  const p = enc.preguntas[pos]
  const hecha = hechas[p.id]
  return (
    <PantallaPregunta key={p.id} p={p} enc={enc} pos={pos} titulo={titulo} quien={quien} contador={contador} ocupado={ocupado}
      nota={avisoNota} respuesta={hecha && hecha !== 'salteada' ? hecha : undefined}
      onResponder={r => void responder(p, r)} onSaltar={() => void saltar(p)}
      onVolver={() => { setNota(null); setPos(Math.max(0, pos - 1)) }}
      onCambiarQuien={() => setJefe(null)} onSalir={onSalir} />
  )
}

function PantallaPregunta({ p, enc, pos, titulo, quien, contador, ocupado, nota, respuesta, onResponder, onSaltar, onVolver, onCambiarQuien, onSalir }: {
  p: PreguntaReceta; enc: Encuesta; pos: number; titulo: string; quien: string; contador: React.ReactNode; ocupado: boolean
  nota: React.ReactNode; respuesta: RespuestaReceta | undefined
  onResponder: (r: RespuestaReceta) => void; onSaltar: () => void; onVolver: () => void; onCambiarQuien: () => void; onSalir: () => void
}) {
  const unidades = useMemo(() => unidadesPara(p), [p])
  const [cant, setCant] = useState(respuesta?.tipo === 'cantidad' && respuesta.cantidad !== null ? String(respuesta.cantidad).replace('.', ',') : '')
  const [unidad, setUnidad] = useState<UnidadReceta | null>(respuesta?.tipo === 'cantidad' ? respuesta.unidad : null)
  const [busca, setBusca] = useState('')
  const [insumo, setInsumo] = useState<string | null>(respuesta?.tipo === 'insumo' ? respuesta.insumo : null)
  const encontrados = useMemo(() => buscarInsumos(enc.insumos, busca), [enc.insumos, busca])
  const numero = unidad === 'a_gusto' ? null : leerNumero(cant)
  const total = enc.preguntas.length
  const pct = Math.round((pos / Math.max(1, total)) * 100)

  return (
    <section className="cnt est cnt-paso enc" data-testid="recetas-pregunta">
      <header className="cnt-encabezado">
        <div className="cnt-area">{titulo}</div>
        <button type="button" className="cnt-link" onClick={onSalir}>Salir</button>
      </header>
      {contador}
      <div className="enc-avance">
        <span className="enc-avance-texto" data-testid="avance">{pos + 1} de {total}</span>
        <div className="enc-barra" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={pos} aria-label="Avance">
          <div className="enc-barra-llena" style={{ width: `${pct}%` }} />
        </div>
      </div>
      <p className="cnt-quien">Responde: <strong>{quien}</strong>{' '}
        <button type="button" className="cnt-link" onClick={onCambiarQuien}>Cambiar</button></p>
      <div className="enc-producto">
        <div className="enc-producto-nombre" data-testid="receta-nombre">{p.receta}</div>
        <div className="enc-producto-presentacion">
          {NOMBRE_TIPO_RECETA[p.recetaTipo] ?? 'Receta'}
          {p.ventaPct > 0 ? ` · ${textoPct(p.ventaPct)} de la venta` : ''}
          {p.estado === 'salteada' ? ' · la saltaste antes' : ''}
        </div>
      </div>
      <h3 className="cnt-subtitulo" data-testid="pregunta-texto">{p.texto}</h3>
      {p.contexto && <p className="cnt-nota" data-testid="pregunta-contexto">{prefijoContexto(p.tipo)}{p.contexto}</p>}

      {p.admite.includes('cantidad') && (
        <div className="rec-cantidad" data-testid="cantidad">
          {unidad !== 'a_gusto' && (
            <input type="text" inputMode="decimal" className="cnt-buscar-campo rec-numero" aria-label="Cantidad" placeholder="Cantidad"
              value={cant} onChange={e => setCant(e.target.value)} />
          )}
          <div className="cnt-opciones rec-unidades" role="group" aria-label="Unidad">
            {unidades.map(u => (
              <button key={u} type="button" className={`cnt-opcion${unidad === u ? ' activa' : ''}`} aria-pressed={unidad === u}
                onClick={() => setUnidad(u)}>{NOMBRE_UNIDAD[u]}</button>
            ))}
          </div>
          <div className="cnt-pie">
            <button type="button" className="cnt-accion primaria" disabled={ocupado || !cantidadValida(numero, unidad)}
              onClick={() => unidad && onResponder({ tipo: 'cantidad', cantidad: numero, unidad })}>{ocupado ? 'Guardando…' : 'Aceptar'}</button>
          </div>
        </div>
      )}

      {p.admite.includes('insumo') && (
        <div className="rec-insumo" data-testid="insumo">
          <input type="search" className="cnt-buscar-campo rec-buscar" aria-label="Buscar insumo" placeholder="Buscá el insumo (ej.: limón)"
            value={busca} onChange={e => setBusca(e.target.value)} />
          {busca.trim() !== '' && encontrados.length === 0 && <p className="cnt-nota">No está en la lista. Si no sabés cuál es, tocá «No sé».</p>}
          <div className="cnt-opciones rec-insumos">
            {encontrados.map(i => (
              <button key={i.id} type="button" className={`cnt-opcion${insumo === i.id ? ' activa' : ''}`} aria-pressed={insumo === i.id}
                onClick={() => setInsumo(i.id)}>{i.nombre}</button>
            ))}
          </div>
          {insumo && !encontrados.some(i => i.id === insumo) && (
            <p className="cnt-nota">Elegido: {textoRespuesta({ tipo: 'insumo', insumo }, p, enc.insumos)}</p>
          )}
          <div className="cnt-pie">
            <button type="button" className="cnt-accion primaria" disabled={ocupado || !insumo}
              onClick={() => insumo && onResponder({ tipo: 'insumo', insumo })}>{ocupado ? 'Guardando…' : 'Aceptar'}</button>
          </div>
        </div>
      )}

      {p.admite.includes('opcion') && (
        <div className="cnt-opciones rec-opciones" role="group" aria-label="Opciones">
          {p.opciones.map(op => (
            <button key={op.v} type="button" disabled={ocupado}
              className={`cnt-opcion grande${respuesta?.tipo === 'opcion' && respuesta.opcion === op.v ? ' activa' : ''}`}
              onClick={() => onResponder({ tipo: 'opcion', opcion: op.v })}>{op.t}</button>
          ))}
        </div>
      )}

      {nota}
      <div className="cnt-pie enc-extras">
        {p.admite.includes('no_lleva') && (
          <button type="button" className={`cnt-accion${respuesta?.tipo === 'no_lleva' ? ' activa' : ''}`} disabled={ocupado}
            onClick={() => onResponder({ tipo: 'no_lleva' })}>No lleva / ya no se usa</button>
        )}
        {p.admite.includes('no_se') && (
          <button type="button" className={`cnt-accion${respuesta?.tipo === 'no_se' ? ' activa' : ''}`} disabled={ocupado}
            onClick={() => onResponder({ tipo: 'no_se' })}>No sé · preguntar al dueño</button>
        )}
      </div>
      <div className="cnt-pie">
        <button type="button" className="cnt-accion texto" disabled={ocupado || pos === 0} onClick={onVolver}>‹ Volver</button>
        <button type="button" className="cnt-accion texto" disabled={ocupado} onClick={onSaltar}>Saltar ›</button>
      </div>
      {respuesta && <p className="cnt-nota" data-testid="ya-respondida">Ya respondiste: {textoRespuesta(respuesta, p, enc.insumos)}. Si cambiás algo, queda la nueva.</p>}
    </section>
  )
}
