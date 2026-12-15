// Encuesta de ubicación (mig 269) · Satori Conteo. Para el jefe del área: un producto por pantalla, elige Barra o
// Cocina y marca uno o varios lugares; o «No lo usamos / no lo tenemos», o «No sé». Al final, resumen y «Enviar».
// Las respuestas NO mueven nada: quedan para que el encargado las revise y las aplique. Si se cierra a mitad de camino,
// se retoma donde quedó (borrador en el aparato y en la base).
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { NOMBRE_AREA, type Area } from './conteoLogica'
import {
  borrarEstadoLocal, guardarEstadoLocal, juntar, leerEstadoLocal, presentacion, presentacionLista, primeroSinResponder, resumir,
  textoAvance, textoRespuesta, type EncuestaUbicacion as Encuesta, type EstadoEncuesta, type Presentacion, type Respuesta,
} from './encuestaLogica'

type R<T> = { ok: true; data: T } | { ok: false; error: string; code?: string; red?: boolean }
export interface FuenteEncuesta {
  abrir: (area: Area) => Promise<R<Encuesta>>
  responder: (area: Area, producto: string, empleado: string, r: Respuesta) => Promise<R<{ ok: boolean; yaNoEsta: boolean }>>
  enviar: (area: Area, empleado: string) => Promise<R<number>>
}

type Nota = { tipo: 'info' | 'error'; texto: string } | null

export default function EncuestaUbicacion({ fuente, area, onSalir }: { fuente: FuenteEncuesta; area: Area; onSalir: () => void }) {
  const [enc, setEnc] = useState<Encuesta | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [estado, setEstado] = useState<EstadoEncuesta | null>(null)
  const [pos, setPos] = useState(0)
  const [enviadas, setEnviadas] = useState<number | null>(null)
  const [nota, setNota] = useState<Nota>(null)
  const [ocupado, setOcupado] = useState(false)

  const aplicar = useCallback((r: R<Encuesta>) => {
    if (!r.ok) { setError(r.error); return }
    const e = juntar(r.data, leerEstadoLocal(r.data.local, area))
    setEnc(r.data); setEstado(e); setPos(primeroSinResponder(r.data.productos, e.respuestas))
  }, [area])
  useEffect(() => {
    let vivo = true
    void fuente.abrir(area).then(r => { if (vivo) aplicar(r) })
    return () => { vivo = false }
  }, [fuente, area, aplicar])
  const cargar = () => { setError(null); void fuente.abrir(area).then(aplicar) }

  const fijar = useCallback((e: EstadoEncuesta) => { setEstado(e); if (enc) guardarEstadoLocal(enc.local, area, e) }, [enc, area])

  async function responder(r: Respuesta) {
    if (!enc || !estado?.empleadoId) return
    const p = enc.productos[pos]
    const conEsta = { ...estado, respuestas: { ...estado.respuestas, [p.id]: r }, sinSubir: [...new Set([...estado.sinSubir, p.id])] }
    setOcupado(true); setNota(null)
    const x = await fuente.responder(area, p.id, estado.empleadoId, r)
    setOcupado(false)
    if (!x.ok && !x.red) { setNota({ tipo: 'error', texto: x.error }); return }
    if (x.ok && x.data.yaNoEsta) {
      // lo ubicaron mientras tanto: sale de la lista
      const productos = enc.productos.filter(q => q.id !== p.id)
      const resto = { ...estado.respuestas }; delete resto[p.id]
      setEnc({ ...enc, productos })
      fijar({ ...estado, respuestas: resto, sinSubir: estado.sinSubir.filter(id => id !== p.id) })
      setNota({ tipo: 'info', texto: `«${p.nombre}» ya tiene lugar: lo sacamos de la lista.` })
      setPos(Math.min(pos, productos.length))   // el que seguía quedó en esta misma posición
      return
    }
    fijar(x.ok ? { ...conEsta, sinSubir: conEsta.sinSubir.filter(id => id !== p.id) } : conEsta)
    if (!x.ok) setNota({ tipo: 'info', texto: 'Sin señal: la respuesta quedó guardada en este aparato y sube después.' })
    setPos(siguiente(enc.productos.map(q => q.id), conEsta.respuestas, pos))
  }

  async function enviar() {
    if (!enc || !estado?.empleadoId) return
    setOcupado(true); setNota(null)
    let e = estado
    for (const id of estado.sinSubir) {
      const r = e.respuestas[id]
      if (!r) continue
      const x = await fuente.responder(area, id, estado.empleadoId, r)
      if (!x.ok) { setOcupado(false); fijar(e); setNota({ tipo: 'error', texto: x.red ? 'Sin señal: probá enviar de nuevo en un rato. Nada se perdió.' : x.error }); return }
      e = { ...e, sinSubir: e.sinSubir.filter(y => y !== id) }
    }
    fijar(e)
    const r = await fuente.enviar(area, estado.empleadoId)
    setOcupado(false)
    if (!r.ok) { setNota({ tipo: 'error', texto: r.red ? 'Sin señal: probá enviar de nuevo en un rato. Nada se perdió.' : r.error }); return }
    borrarEstadoLocal(enc.local, area)
    setEnviadas(r.data)
  }

  const titulo = `Ubicar productos · ${NOMBRE_AREA[area]}`
  if (error) return (
    <section className="cnt est cnt-paso enc" data-testid="encuesta">
      <h2 className="cnt-titulo">{titulo}</h2>
      <Aviso tipo="error" titulo={error} />
      <div className="cnt-pie">
        <button type="button" className="cnt-accion" onClick={cargar}>Probar de nuevo</button>
        <button type="button" className="cnt-accion texto" onClick={onSalir}>Salir</button>
      </div>
    </section>
  )
  if (!enc || !estado) return <p className="cnt-nota" role="status">Cargando la lista…</p>

  if (enviadas !== null) return (
    <section className="cnt est cnt-paso enc" data-testid="encuesta-enviada">
      <h2 className="cnt-titulo">¡Listo, gracias!</h2>
      <p>Se enviaron {enviadas} {enviadas === 1 ? 'respuesta' : 'respuestas'}. El encargado las revisa y las pasa a los lugares.</p>
      <div className="cnt-pie"><button type="button" className="cnt-accion primaria" onClick={onSalir}>Volver al inicio</button></div>
    </section>
  )

  if (enc.productos.length === 0) return (
    <section className="cnt est cnt-paso enc" data-testid="encuesta">
      <h2 className="cnt-titulo">{titulo}</h2>
      <p>No quedan productos sin lugar en {NOMBRE_AREA[area]}. ¡Todo ubicado!</p>
      <div className="cnt-pie"><button type="button" className="cnt-accion" onClick={onSalir}>Volver al inicio</button></div>
    </section>
  )

  if (!estado.empleadoId) return (
    <section className="cnt est cnt-paso enc" data-testid="encuesta">
      <h2 className="cnt-titulo">{titulo}</h2>
      <p className="cnt-nota">Son {enc.productos.length} productos que no tienen lugar y no aparecen al contar. Para cada uno, decinos dónde se guarda.</p>
      <h3 className="cnt-subtitulo">¿Quién responde?</h3>
      {enc.empleados.length === 0 ? <Aviso tipo="error" titulo="No hay personal activo en este local." /> : (
        <div className="cnt-opciones nombres">
          {enc.empleados.map(e => (
            <button key={e.id} type="button" className="cnt-opcion" onClick={() => fijar({ ...estado, empleadoId: e.id })}>{e.nombre}</button>
          ))}
        </div>
      )}
      <div className="cnt-pie"><button type="button" className="cnt-accion texto" onClick={onSalir}>Salir</button></div>
    </section>
  )

  const quien = enc.empleados.find(e => e.id === estado.empleadoId)?.nombre ?? ''
  const avisoNota = nota && <Aviso tipo={nota.tipo === 'error' ? 'error' : 'info'} titulo={nota.texto} />

  if (pos >= enc.productos.length) return (
    <Resumen enc={enc} estado={estado} quien={quien} titulo={titulo} ocupado={ocupado} nota={avisoNota}
      onCambiar={i => { setNota(null); setPos(i) }} onEnviar={() => void enviar()} onSalir={onSalir} />
  )

  const p = enc.productos[pos]
  return (
    <PantallaProducto key={p.id} enc={enc} pos={pos} respuesta={estado.respuestas[p.id]} quien={quien} titulo={titulo}
      ocupado={ocupado} nota={avisoNota} sinSubir={estado.sinSubir.length}
      onResponder={r => void responder(r)}
      onVolver={() => { setNota(null); setPos(Math.max(0, pos - 1)) }}
      onResumen={() => { setNota(null); setPos(enc.productos.length) }}
      onCambiarQuien={() => fijar({ ...estado, empleadoId: null })} onSalir={onSalir} />
  )
}

/** Después de responder: el próximo sin responder a partir de acá; si no hay, el resumen. */
function siguiente(ids: string[], respuestas: Record<string, Respuesta>, desde: number): number {
  for (let i = desde + 1; i < ids.length; i++) if (!respuestas[ids[i]]) return i
  return ids.length
}

function Avance({ pos, total }: { pos: number; total: number }) {
  const pct = total === 0 ? 100 : Math.round((Math.min(pos, total) / total) * 100)
  return (
    <div className="enc-avance">
      <span className="enc-avance-texto" data-testid="avance">{pos >= total ? `${total} de ${total}` : textoAvance(pos, total)}</span>
      <div className="enc-barra" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={Math.min(pos, total)} aria-label="Avance">
        <div className="enc-barra-llena" style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

function PantallaProducto({ enc, pos, respuesta, quien, titulo, ocupado, nota, sinSubir, onResponder, onVolver, onResumen, onCambiarQuien, onSalir }: {
  enc: Encuesta; pos: number; respuesta: Respuesta | undefined; quien: string; titulo: string; ocupado: boolean; nota: React.ReactNode
  sinSubir: number; onResponder: (r: Respuesta) => void; onVolver: () => void; onResumen: () => void; onCambiarQuien: () => void; onSalir: () => void
}) {
  const p = enc.productos[pos]
  const [area, setArea] = useState<Area | null>(respuesta?.tipo === 'lugar' ? respuesta.area : null)
  const [marcados, setMarcados] = useState<string[]>(respuesta?.tipo === 'lugar' ? respuesta.lugares : [])
  // 269: «¿En qué presentación lo guardan?» (solo productos configurados)
  const [pres, setPres] = useState<Presentacion | null>(respuesta?.tipo === 'lugar' ? respuesta.presentacion ?? null : null)
  const [otraTexto, setOtraTexto] = useState(pres?.otra ? pres.texto : '')
  const listo = !!area && marcados.length > 0 && presentacionLista(p, pres)
  const lugares = useMemo(() => enc.lugares.filter(l => l.area === area), [enc.lugares, area])
  const elegirArea = (a: Area) => { setArea(a); if (a !== area) setMarcados([]) }
  const alternar = (id: string) => setMarcados(m => (m.includes(id) ? m.filter(x => x !== id) : [...m, id]))

  return (
    <section className="cnt est cnt-paso enc" data-testid="encuesta-producto">
      <header className="cnt-encabezado">
        <div className="cnt-area">{titulo}</div>
        <button type="button" className="cnt-link" onClick={onSalir}>Salir</button>
      </header>
      <Avance pos={pos} total={enc.productos.length} />
      <p className="cnt-quien">Responde: <strong>{quien}</strong>{' '}
        <button type="button" className="cnt-link" onClick={onCambiarQuien}>Cambiar</button></p>
      <div className="enc-producto">
        <div className="enc-producto-nombre" data-testid="producto-nombre">{p.nombre}</div>
        <div className="enc-producto-presentacion">{presentacion(p)}</div>
      </div>
      <h3 className="cnt-subtitulo">¿Dónde se guarda?</h3>
      <div className="cnt-opciones" role="group" aria-label="Área">
        {(['barra', 'cocina'] as const).map(a => (
          <button key={a} type="button" className={`cnt-opcion grande${area === a ? ' activa' : ''}`} aria-pressed={area === a}
            onClick={() => elegirArea(a)}>{NOMBRE_AREA[a]}</button>
        ))}
      </div>
      {area && (lugares.length === 0 ? (
        <p className="cnt-nota">{NOMBRE_AREA[area]} todavía no tiene lugares cargados. Si no sabés dónde va, tocá «No sé».</p>
      ) : (
        <fieldset className="enc-lugares">
          <legend className="cnt-etq">Marcá uno o varios lugares de {NOMBRE_AREA[area]}</legend>
          {lugares.map(l => (
            <label key={l.id} className={`enc-lugar${marcados.includes(l.id) ? ' marcado' : ''}`}>
              <input type="checkbox" checked={marcados.includes(l.id)} onChange={() => alternar(l.id)} />
              <span>{l.nombre}</span>
            </label>
          ))}
        </fieldset>
      ))}
      {area && marcados.length > 0 && p.presentaciones && (
        <fieldset className="enc-lugares enc-presentaciones" data-testid="presentaciones">
          <legend className="cnt-subtitulo">¿En qué presentación lo guardan?</legend>
          {p.presentaciones.map(op => (
            <label key={op} className={`enc-lugar${pres && !pres.otra && pres.texto === op ? ' marcado' : ''}`}>
              <input type="radio" name={`pres-${p.id}`} checked={!!pres && !pres.otra && pres.texto === op}
                onChange={() => setPres({ texto: op, otra: false })} />
              <span>{op}</span>
            </label>
          ))}
          <label className={`enc-lugar enc-otra${pres?.otra ? ' marcado' : ''}`}>
            <input type="radio" name={`pres-${p.id}`} checked={!!pres?.otra} onChange={() => setPres({ texto: otraTexto, otra: true })} />
            <span>Otra:</span>
            <input type="text" className="enc-otra-texto" aria-label="Otra presentación" maxLength={60} value={otraTexto}
              placeholder="Escribí cuál" onFocus={() => setPres({ texto: otraTexto, otra: true })}
              onChange={e => { setOtraTexto(e.target.value); setPres({ texto: e.target.value, otra: true }) }} />
          </label>
        </fieldset>
      )}
      {nota}
      <div className="cnt-pie">
        <button type="button" className="cnt-accion primaria" disabled={ocupado || !listo}
          onClick={() => area && onResponder({ tipo: 'lugar', area, lugares: marcados,
            ...(p.presentaciones && pres ? { presentacion: { texto: pres.texto.trim(), otra: pres.otra } } : {}) })}>{ocupado ? 'Guardando…' : 'Aceptar'}</button>
      </div>
      <div className="cnt-pie enc-extras">
        <button type="button" className={`cnt-accion${respuesta?.tipo === 'no_se_usa' ? ' activa' : ''}`} disabled={ocupado}
          onClick={() => onResponder({ tipo: 'no_se_usa' })}>No lo usamos / no lo tenemos</button>
        <button type="button" className={`cnt-accion${respuesta?.tipo === 'no_se' ? ' activa' : ''}`} disabled={ocupado}
          onClick={() => onResponder({ tipo: 'no_se' })}>No sé</button>
      </div>
      <div className="cnt-pie">
        <button type="button" className="cnt-accion texto" disabled={ocupado || pos === 0} onClick={onVolver}>‹ Volver</button>
        <button type="button" className="cnt-accion texto" disabled={ocupado} onClick={onResumen}>Ver resumen</button>
      </div>
      {sinSubir > 0 && <p className="cnt-nota" data-testid="sin-subir">{sinSubir} {sinSubir === 1 ? 'respuesta guardada' : 'respuestas guardadas'} solo en este aparato (sin señal).</p>}
    </section>
  )
}

function Resumen({ enc, estado, quien, titulo, ocupado, nota, onCambiar, onEnviar, onSalir }: {
  enc: Encuesta; estado: EstadoEncuesta; quien: string; titulo: string; ocupado: boolean; nota: React.ReactNode
  onCambiar: (i: number) => void; onEnviar: () => void; onSalir: () => void
}) {
  const r = resumir(enc.productos, estado.respuestas)
  const respondidas = r.ubicados + r.noSeUsa + r.noSe
  return (
    <section className="cnt est cnt-paso enc" data-testid="encuesta-resumen">
      <header className="cnt-encabezado">
        <div className="cnt-area">{titulo} · Resumen</div>
        <button type="button" className="cnt-link" onClick={onSalir}>Salir</button>
      </header>
      <Avance pos={enc.productos.length} total={enc.productos.length} />
      <p className="cnt-quien">Responde: <strong>{quien}</strong></p>
      <ul className="enc-cuentas" data-testid="resumen-cuentas">
        <li><strong>{r.ubicados}</strong> con lugar</li>
        <li><strong>{r.noSeUsa}</strong> no se usan</li>
        <li><strong>{r.noSe}</strong> «no sé»</li>
        {r.sinResponder > 0 && <li className="enc-faltan"><strong>{r.sinResponder}</strong> sin responder</li>}
      </ul>
      <ul className="cnt-candidatos enc-lista">
        {enc.productos.map((p, i) => (
          <li key={p.id} className="enc-fila">
            <span className="enc-fila-nombre">{p.nombre}</span>
            <span className={`enc-fila-resp${estado.respuestas[p.id] ? '' : ' falta'}`}>{textoRespuesta(estado.respuestas[p.id], enc.lugares)}</span>
            <button type="button" className="cnt-link" onClick={() => onCambiar(i)}>{estado.respuestas[p.id] ? 'Cambiar' : 'Responder'}</button>
          </li>
        ))}
      </ul>
      {r.sinResponder > 0 && <p className="cnt-nota">Los que quedan sin responder siguen en la lista para la próxima vez.</p>}
      <p className="cnt-nota">Enviar no cambia nada todavía: el encargado revisa las respuestas y las pasa a los lugares.</p>
      {nota}
      <div className="cnt-pie">
        <button type="button" className="cnt-accion primaria" disabled={ocupado || respondidas === 0} onClick={onEnviar}>
          {ocupado ? 'Enviando…' : `Enviar ${respondidas} ${respondidas === 1 ? 'respuesta' : 'respuestas'}`}</button>
      </div>
    </section>
  )
}
