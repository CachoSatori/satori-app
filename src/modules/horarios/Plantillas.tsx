// Plantillas por temporada (qué turnos, a qué hora y cuántos por día), puestos del local y quién cubre cada uno. Se toca poco: la
// semana sale de acá o de copiar la anterior. Las cantidades van con − y +: no hay cuadros numéricos que leer mal.
import { useCallback, useEffect, useState } from 'react'
import { Aviso, Boton, ErrorLectura } from '../../shared/ui/estandar'
import { guardarPlantilla, guardarPuesto, guardarPuestosDe, leerAjustes, prepararLocal, type Res } from '../../shared/api/horarios'
import { useAuth } from '../../shared/hooks/useAuth'
import { duracionMin, NOMBRE_TEMPORADA, NOMBRE_TIPO, nombresCortos, temporadaDe, TEMPORADAS, lunesDe } from './logica'
import { todayCR } from '../../shared/utils'
import type { Ajustes, Area, FilaPlantilla, Plantilla, Temporada, TipoTurno } from './tipos'

const LETRAS = ['L', 'M', 'X', 'J', 'V', 'S', 'D']
const AREAS: { id: Area; txt: string }[] = [{ id: 'salon', txt: 'Salón' }, { id: 'barra', txt: 'Barra' }, { id: 'caja', txt: 'Caja' }, { id: 'manager', txt: 'Manager' }]

function Mas({ valor, min = 0, max, rotulo, onCambio, fijo }: { valor: number; min?: number; max: number; rotulo: string; onCambio: (n: number) => void; fijo?: boolean }) {
  if (fijo) return <b className="hor-num">{valor}</b>
  return (
    <span className="hor-mas-menos" role="group" aria-label={rotulo}>
      <button type="button" aria-label={`${rotulo}: uno más`} disabled={valor >= max} onClick={() => onCambio(valor + 1)}>+</button>
      <b className="hor-num" aria-live="polite">{valor}</b>
      <button type="button" aria-label={`${rotulo}: uno menos`} disabled={valor <= min} onClick={() => onCambio(valor - 1)}>−</button>
    </span>
  )
}

export default function Plantillas({ local }: { local: string }) {
  const { profile } = useAuth()
  const edita = profile?.role === 'owner' || profile?.role === 'manager'
  const [a, setA] = useState<Ajustes | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [dicho, setDicho] = useState<string | null>(null)
  const [temporada, setTemporada] = useState<Temporada>(() => temporadaDe(lunesDe(todayCR())))
  const [borrador, setBorrador] = useState<Partial<Record<Temporada, Plantilla>>>({})

  const leer = useCallback(async () => {
    const r = edita ? await prepararLocal(local) : await leerAjustes(local)
    if (r.ok) { setA(r.dato); setError(null) } else setError(r.error)
  }, [local, edita])
  useEffect(() => { void (async () => { await leer() })() }, [leer])
  const guardar = async (p: Promise<Res<Ajustes>>, bien: string, despues?: () => void) => {
    setOcupado(true); setDicho(null)
    const r = await p
    setOcupado(false)
    if (r.ok) { setA(r.dato); setError(null); setDicho(bien); despues?.() } else setError(r.error)
  }

  if (!a) return error ? <ErrorLectura titulo="No se pudieron abrir las plantillas." onReintentar={() => void leer()}>{error}</ErrorLectura> : <p className="est-nota" role="status">Abriendo las plantillas…</p>
  const guardada = a.plantillas[temporada], p = borrador[temporada] ?? guardada
  const cambio = (n: Partial<Plantilla>) => { setDicho(null); setBorrador(b => ({ ...b, [temporada]: { ...p!, ...n } })) }
  const fila = (i: number, n: Partial<FilaPlantilla>) => cambio({ turnos: p!.turnos.map((x, k) => (k === i ? { ...x, ...n } : x)) })
  const sucia = !!borrador[temporada], activos = a.puestos.filter(x => x.activo !== false)
  const mala = p?.turnos.some(t => !t.entrada || !t.salida || t.entrada === t.salida || duracionMin(t) > 16 * 60)
  return (
    <div className="hor-plantillas">
      {error && <Aviso tipo="error" titulo={error}><Boton variante="texto" onClick={() => { setBorrador({}); void leer() }}>Volver a leer</Boton></Aviso>}
      {dicho && <Aviso tipo="hecho" titulo={dicho} />}
      <h2 className="est-titulo-bloque">Plantilla por temporada</h2>
      <p className="est-nota">Alta: 15 dic a 30 abr · Media: jun a ago · Baja: el resto. Cambiarla no toca las semanas ya armadas.</p>
      <div className="hor-chips" role="group" aria-label="Temporada">{TEMPORADAS.map(t => <button type="button" key={t} className="hor-chip" aria-pressed={temporada === t} onClick={() => { setTemporada(t); setDicho(null) }}>{NOMBRE_TEMPORADA[t]}{borrador[t] ? ' •' : ''}</button>)}</div>
      {!p ? <p className="est-nota">Este local todavía no tiene plantillas: se crean cuando el owner o el manager entra acá.</p> : <>
        <div className="hor-topes">
          <span>Máximo de turnos por semana <Mas valor={p.max_turnos} min={1} max={14} rotulo="Máximo de turnos" fijo={!edita} onCambio={n => cambio({ max_turnos: n })} /></span>
          <span>Máximo de dobles <Mas valor={p.max_dobles} max={7} rotulo="Máximo de dobles" fijo={!edita} onCambio={n => cambio({ max_dobles: n })} /></span>
        </div>
        <p className="est-nota">Pasarse avisa y pide motivo; no frena.</p>
        {p.turnos.map((t, i) => {
          const rot = `${a.puestos.find(x => x.id === t.puesto_id)?.nombre ?? ''} ${t.entrada}`
          return (
            <fieldset key={i} className="hor-pt" disabled={!edita || ocupado}>
              <legend className="hor-oculto">{rot}</legend>
              <div className="hor-pt-cab">
                <select aria-label="Puesto" value={t.puesto_id} onChange={e => fila(i, { puesto_id: e.target.value })}>{a.puestos.filter(x => x.activo !== false || x.id === t.puesto_id).map(x => <option key={x.id} value={x.id}>{x.nombre}{x.activo === false ? ' (sin uso)' : ''}</option>)}</select>
                <input type="time" aria-label="Entra" value={t.entrada} onChange={e => fila(i, { entrada: e.target.value })} />
                <input type="time" aria-label="Sale" value={t.salida} onChange={e => fila(i, { salida: e.target.value })} />
                <select aria-label="Tipo" value={t.tipo} onChange={e => fila(i, { tipo: e.target.value as TipoTurno })}>{(Object.keys(NOMBRE_TIPO) as TipoTurno[]).map(x => <option key={x} value={x}>{NOMBRE_TIPO[x]}</option>)}</select>
              </div>
              <div className="hor-pt-dias">
                {t.cantidades.map((c, d) => <span key={d}><em>{LETRAS[d]}</em><Mas valor={c} max={9} rotulo={`${rot} ${LETRAS[d]}`} fijo={!edita} onCambio={n => fila(i, { cantidades: t.cantidades.map((x, k) => (k === d ? n : x)) })} /></span>)}
                {edita && <button type="button" className="hor-x" aria-label={`Quitar ${rot}`} onClick={() => cambio({ turnos: p.turnos.filter((_, k) => k !== i) })}>✕</button>}
              </div>
            </fieldset>
          )
        })}
        {edita && activos.length > 0 && <button type="button" className="hor-agregar" onClick={() => cambio({ turnos: [...p.turnos, { puesto_id: activos[0].id, entrada: '18:00', salida: '23:00', tipo: 'normal', cantidades: [1, 1, 1, 1, 1, 1, 1] }] })}>+ Agregar turno a la plantilla</button>}
        {mala && <p className="hor-no" role="alert">Hay un turno sin horario, con entrada igual a la salida o de más de 16 horas.</p>}
        {sucia && <div className="hor-barra">
          <Boton variante="texto" onClick={() => setBorrador(b => ({ ...b, [temporada]: undefined }))}>Descartar</Boton>
          <Boton variante="primario" disabled={ocupado || mala} onClick={() => void guardar(guardarPlantilla(local, temporada, p.version, p.turnos, p.max_turnos, p.max_dobles), `Plantilla ${NOMBRE_TEMPORADA[temporada]} guardada.`, () => setBorrador(b => ({ ...b, [temporada]: undefined })))}>{ocupado ? 'Guardando…' : `Guardar ${NOMBRE_TEMPORADA[temporada]}`}</Boton>
        </div>}
      </>}

      <h2 className="est-titulo-bloque">Quién cubre qué</h2>
      <p className="est-nota">Sin marcar nada vale lo de su rol. Poner a alguien en un puesto que no suele cubrir avisa, no frena.</p>
      <QuienCubre a={a} edita={edita} ocupado={ocupado} onGuardar={(id, ps) => void guardar(guardarPuestosDe(local, id, ps), 'Guardado.')} />

      <h2 className="est-titulo-bloque">Puestos</h2>
      <Puestos key={a.puestos.map(x => x.id + x.nombre + x.activo).join()} a={a} edita={edita} ocupado={ocupado} onGuardar={(id, n, ar, act) => void guardar(guardarPuesto(local, id, n, ar, act), 'Puestos guardados.')} />
    </div>
  )
}

function QuienCubre({ a, edita, ocupado, onGuardar }: { a: Ajustes; edita: boolean; ocupado: boolean; onGuardar: (empleado: string, puestos: string[]) => void }) {
  const puestos = a.puestos.filter(p => p.activo !== false), nombres = nombresCortos(a.personas)
  return (
    <ul className="hor-cubre">
      {a.personas.map(p => {
        const suyos = new Set(p.puestos)
        return (
          <li key={p.id}><span><strong>{nombres.get(p.id)}</strong>{p.de_otro_local && <small> de otro local</small>}{!p.marcados && <small> según su rol</small>}</span>
            <span className="hor-chips">{puestos.map(x => (
              <button type="button" key={x.id} className="hor-chip" aria-pressed={suyos.has(x.id)} disabled={!edita || ocupado}
                onClick={() => onGuardar(p.id, puestos.filter(y => (y.id === x.id ? !suyos.has(y.id) : suyos.has(y.id))).map(y => y.id))}>{x.nombre}</button>
            ))}</span></li>
        )
      })}
      {edita && a.de_otros.length > 0 && puestos.length > 0 && (
        <li><label className="hor-campo"><span className="est-etq">Sumar a alguien de otro local</span>
          <select value="" disabled={ocupado} onChange={e => { if (e.target.value) onGuardar(e.target.value, [puestos[0].id]) }}><option value="">Elegir…</option>{a.de_otros.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select></label></li>
      )}
    </ul>
  )
}

function Puestos({ a, edita, ocupado, onGuardar }: { a: Ajustes; edita: boolean; ocupado: boolean; onGuardar: (id: string | null, nombre: string, area: Area, activo: boolean) => void }) {
  const [nuevo, setNuevo] = useState('')
  const [area, setArea] = useState<Area>('salon')
  const [nombres, setNombres] = useState<Record<string, string>>({})
  return (
    <ul className="hor-puestos">
      {a.puestos.map(p => {
        const n = nombres[p.id] ?? p.nombre
        return (
          <li key={p.id} data-baja={p.activo === false || undefined}>
            <input type="text" aria-label={`Nombre del puesto ${p.nombre}`} maxLength={30} value={n} disabled={!edita || ocupado || p.activo === false} onChange={e => setNombres(x => ({ ...x, [p.id]: e.target.value }))} />
            <small>{AREAS.find(x => x.id === p.area)?.txt}</small>
            {edita && (n.trim() !== p.nombre && n.trim()
              ? <Boton disabled={ocupado} onClick={() => onGuardar(p.id, n.trim(), p.area, true)}>Guardar</Boton>
              : <Boton variante="texto" disabled={ocupado} onClick={() => onGuardar(p.id, p.nombre, p.area, p.activo === false)}>{p.activo === false ? 'Volver a usar' : 'Dejar de usar'}</Boton>)}
          </li>
        )
      })}
      {edita && <li>
        <input type="text" aria-label="Puesto nuevo" placeholder="Puesto nuevo" maxLength={30} value={nuevo} onChange={e => setNuevo(e.target.value)} />
        <select aria-label="Área del puesto nuevo" value={area} onChange={e => setArea(e.target.value as Area)}>{AREAS.map(x => <option key={x.id} value={x.id}>{x.txt}</option>)}</select>
        <Boton disabled={ocupado || !nuevo.trim()} onClick={() => onGuardar(null, nuevo.trim(), area, true)}>Agregar</Boton>
      </li>}
    </ul>
  )
}
