// ── Horarios del personal · PR 1 (SPEC-horarios-personal, 27-dic) ─────────────────────────────────────────────────────
// Owner y manager arman, copian y publican la semana; el contador la mira; el personal ve la publicada de su local, sin horas ni avisos.
// Quién ve qué lo decide la base (mig 324): acá solo se dibuja lo que mandó. La vara es la planilla: copiar una semana y publicarla con
// 3 cambios son 10 toques desde el Inicio (los cuenta la prueba de render y se midieron en pantalla).
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import { armarSemana, leerCurva, localesDeHorarios, publicarSemana, type LocalHorario, type Res } from '../../shared/api/horarios'
import { idbGet, idbPut, STORES } from '../../shared/offline/idb'
import { horaCR, dateCR } from '../../shared/utils'
import { localPorDefecto } from '../../shared/utils/ordenLocales'
import { Aviso, Boton, ErrorLectura, Pildora } from '../../shared/ui/estandar'
import { useAngosto } from '../inventario/useAngosto'
import { HorariosSinMandar } from './EnvioHorarios'
import GrillaSemana from './GrillaSemana'
import Hoja from './Hoja'
import HojaElegir from './HojaElegir'
import HojaMotivo from './HojaMotivo'
import HojaPublicar from './HojaPublicar'
import HojaTurno from './HojaTurno'
import { compartirSemana, datosImagen } from './imagenSemana'
import ListaDias from './ListaDias'
import PanelPersonas from './PanelPersonas'
import Plantillas from './Plantillas'
import {
  avisosDe, cambioEnPalabras, diaCorto, filasDe, FRENO, reglaEnPalabras, vaciadoEnPalabras, horario, lunesDe, NOMBRE_TEMPORADA, nombresCortos, rotuloSemana, sePisan, sinCubrir, sumarDias, temporadaDe, TEMPORADAS, type Arrastre, type Fila,
} from './logica'
import type { Area, Curva, Temporada, Turno, Vaciado, Vista } from './tipos'
import { useSemana, type Edicion } from './useSemana'
import './horarios.css'

export default function HorariosModule() {
  const { profile } = useAuth()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [locales, setLocales] = useState<LocalHorario[] | null>(null)
  const [fallo, setFallo] = useState(false)
  const usuario = profile?.id ?? ''
  const cargar = useCallback(async () => {
    const k = `hor:locales:${usuario}`
    try { const l = await localesDeHorarios(); setLocales(l); setFallo(false); void idbPut(STORES.cache, l, k).catch(() => undefined) }
    catch { const l = await idbGet<LocalHorario[]>(STORES.cache, k).catch(() => undefined); if (l) setLocales(l); else setFallo(true) }
  }, [usuario])
  useEffect(() => { if (usuario) void (async () => { await cargar() })() }, [usuario, cargar])
  const local = locales ? localPorDefecto(locales, params.get('local')) : null
  const nombre = locales?.find(l => l.id === local)?.nombre ?? ''
  const pedida = /^\d{4}-\d\d-\d\d$/.test(params.get('semana') ?? '') ? lunesDe(params.get('semana')!) : null
  const ir = (c: { local?: string; semana?: string | null; vista?: string | null }) => setParams(p => {
    const n = new URLSearchParams(p)
    for (const [k, x] of Object.entries(c)) { if (x) n.set(k, x); else n.delete(k) }
    return n
  }, { replace: true })
  return (
    <div className="est hor">
      <header className="hor-cab">
        <button type="button" className="hor-volver" aria-label="Volver al inicio" onClick={() => (params.get('vista') ? ir({ vista: null }) : navigate('/'))}>‹</button>
        <h1 className="est-titulo">{params.get('vista') === 'plantillas' ? 'Plantillas y puestos' : 'Horarios'}</h1>
        {locales && locales.length > 1
          ? <select aria-label="Local" value={local ?? ''} onChange={e => ir({ local: e.target.value, semana: null })}>{locales.map(l => <option key={l.id} value={l.id}>{l.nombre}</option>)}</select>
          : <span className="est-nota">{nombre}</span>}
      </header>
      {params.get('vista') === 'plantillas' && <HorariosSinMandar />}
      {fallo && <ErrorLectura titulo="No se pudieron leer los locales." onReintentar={() => void cargar()}>Revisá la señal.</ErrorLectura>}
      {locales && !local && <Aviso tipo="atencion" titulo="No tenés un local asignado.">Pedile a la gerencia que te lo asigne.</Aviso>}
      {local && (params.get('vista') === 'plantillas'
        ? <Plantillas key={local} local={local} />
        : <Semana key={`${local}|${pedida ?? ''}`} usuario={usuario} local={local} nombreLocal={nombre} pedida={pedida} onSemana={s => ir({ semana: s })} onPlantillas={() => ir({ vista: 'plantillas' })} />)}
    </div>
  )
}

type Abierta = { que: 'celda'; turno: string } | { que: 'agregar'; dia: string } | { que: 'publicar' | 'personas' | 'cambios' | 'rehacer' } | { que: 'motivo'; eds: Edicion[] }
const GRUPOS: { id: string; txt: string; areas: Area[] }[] = [
  { id: 'todo', txt: 'Todo', areas: ['salon', 'barra', 'caja', 'manager'] }, { id: 'salon', txt: 'Salón', areas: ['salon'] },
  { id: 'barra', txt: 'Barra', areas: ['barra'] }, { id: 'caja', txt: 'Caja y mgr', areas: ['caja', 'manager'] },
]
const curvas = new Map<string, Curva>()

function Semana({ usuario, local, nombreLocal, pedida, onSemana, onPlantillas }: {
  usuario: string; local: string; nombreLocal: string; pedida: string | null; onSemana: (lunes: string) => void; onPlantillas: () => void
}) {
  const s = useSemana(usuario, local, pedida)
  const { vista: v } = s
  const angosto = useAngosto()
  const [abierta, setAbierta] = useState<Abierta | null>(null)
  const [grupo, setGrupo] = useState('todo')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [vaciados, setVaciados] = useState<Vaciado[]>([])
  const [dicho, setDicho] = useState<string | null>(null)
  const [curva, setCurva] = useState<Curva | null>(curvas.get(local) ?? null)
  const gerencia = !!v && v.acceso !== 'personal'
  useEffect(() => {
    if (!gerencia || curvas.has(local)) return
    let vivo = true
    void leerCurva(local).then(r => { if (r.ok) { curvas.set(local, r.dato); if (vivo) setCurva(r.dato) } })   // es un apoyo: si falla, no se muestra
    return () => { vivo = false }
  }, [gerencia, local])

  const filas = useMemo(() => {
    if (!v) return []
    const areas = GRUPOS.find(g => g.id === grupo)!.areas
    return filasDe(v.turnos, v.puestos, v.lunes).filter(f => areas.includes(f.puesto.area))
  }, [v, grupo])
  const nombres = useMemo(() => nombresCortos(v?.personas ?? []), [v?.personas])
  const conAviso = useMemo(() => new Set(v && v.acceso !== 'personal' ? avisosDe(v).filter(a => a.pideMotivo).map(a => a.empleado_id) : []), [v])

  if (!v) return s.error
    ? <ErrorLectura titulo="No se pudo abrir el horario." onReintentar={() => void s.releer()}>{s.error}</ErrorLectura>
    : <p className="est-nota" role="status">Abriendo la semana…</p>

  const edita = v.acceso === 'edita', publicada = v.semana?.estado === 'publicada'
  const cerrar = () => { setAbierta(null); setError(null) }
  /** Un cambio: en borrador se ve ya y viaja solo; en una publicada, primero el motivo. */
  const cambiar = (eds: Edicion[]) => {
    setDicho(null)
    if (eds.length === 0) return cerrar()
    // publicada por otro con cambios míos esperando: van todos juntos, con un solo motivo
    if (publicada && s.pendientes > 0) { s.cambiar(eds); setError(null); setAbierta({ que: 'motivo', eds: [] }) }
    else if (publicada) { setError(null); setAbierta({ que: 'motivo', eds }) } else { s.cambiar(eds); if (abierta?.que !== 'publicar') cerrar() }
  }
  const armar = async (modo: 'plantilla' | 'copiar', t: Temporada, reemplazar: number | null) => {
    setOcupado(true); setError(null)
    const r = await armarSemana(local, v.lunes, modo, t, reemplazar)
    setOcupado(false)
    if (r.ok) { const { vaciados: x, ...n } = r.dato; s.descartarPendientes(); s.poner(n); setVaciados(x); setAbierta(null) }
    else if (r.detalle === 'ya_hay' || r.detalle === 'cambio' || r.detalle === 'publicada') { await s.releer(); setAbierta(null); setDicho('Otra persona armó esta semana mientras tanto: esto es lo que hay.') }
    else setError(r.error)
  }
  const publicar = async (motivo: string | null) => {
    setOcupado(true); setError(null)
    // El botón no deja llegar acá con algo propio en camino o sin resolver, ni con algo ajeno sin ver (HojaPublicar)
    const r: Res<Vista & { vaciados?: Vaciado[] }> = await publicarSemana(local, v.lunes, s.revision(), motivo)
    setOcupado(false)
    if (r.ok) { const { vaciados: x, ...n } = r.dato; s.poner(n); setVaciados(x ?? []) }
    else { setError(r.error); if (r.detalle === 'cambio' || r.red) await s.releer() }
  }
  const conMotivo = async (eds: Edicion[], motivo: string) => {
    setOcupado(true); setError(null)
    const r = await s.cambiarPublicada(eds, motivo)
    setOcupado(false)
    if (!r.ok) { setError(r.error); if (!r.red) void s.releer(); return }
    setAbierta(null)
    setDicho(r.dato.length ? `No entró: ${r.dato[0].estado === 'choque' ? 'otra persona cambió ese turno; esto es lo que hay ahora' : FRENO[r.dato[0].por ?? 'datos']}.` : 'Guardado. El equipo ya lo ve: volvé a mandar la imagen al grupo.')
  }
  const compartir = async () => {
    const en = v.semana?.cambiada_en ?? v.semana?.publicada_en
    const r = await compartirSemana(datosImagen(v, nombreLocal, en ? `al ${diaCorto(dateCR(en))}, ${horaCR(en)}` : ''), `horario_${v.lunes}.png`)
    setDicho(r === 'bajada' ? 'La imagen quedó en tus descargas: mandala al grupo.' : r === 'nada' ? 'No se pudo armar la imagen en este aparato.' : null)
    if (r !== 'cancelada' && r !== 'nada') cerrar()
  }
  const soltar = (a: Arrastre, t: Turno) => {
    if (t.empleado_id === a.persona || a.desde === t.id) return
    const origen = a.desde ? v.turnos.find(x => x.id === a.desde) : undefined
    const choca = [...v.turnos.filter(x => x.id !== t.id && x.id !== a.desde), ...(v.fuera ?? [])].find(x => x.empleado_id === a.persona && sePisan(x, t))
    if (choca) { setDicho(`${nombres.get(a.persona)} ya está ${horario(choca)} el ${diaCorto(choca.dia)}: se pisa.`); return }
    cambiar([...(origen ? [{ turno: { ...origen, empleado_id: null }, accion: 'guardar' } satisfies Edicion] : []), { turno: { ...t, empleado_id: a.persona, era: null }, accion: 'guardar' }])
  }
  const celda = abierta?.que === 'celda' ? v.turnos.find(t => t.id === abierta.turno) : undefined
  const filaDe = (t: Turno): Fila | undefined => filasDe(v.turnos, v.puestos, v.lunes).find(f => f.celdas.some(c => c?.id === t.id))
  const puesto = (id?: string) => v.puestos.find(p => p.id === id)?.nombre ?? 'un turno'
  const quien = (id?: string | null) => (id ? nombres.get(id) ?? 'otra persona' : 'nadie')
  const faltan = sinCubrir(v.turnos).length
  const props = { v, filas, nombres, curva, conAviso, onCelda: edita ? (_: Fila, t: Turno) => { setError(null); setAbierta({ que: 'celda', turno: t.id }) } : undefined, onAgregar: edita ? (dia: string) => setAbierta({ que: 'agregar', dia }) : undefined }

  return (
    <>
      <div className="hor-sem">
        <button type="button" className="hor-x" aria-label="Semana anterior" onClick={() => onSemana(sumarDias(v.lunes, -7))}>‹</button>
        <div><strong>{rotuloSemana(v.lunes)}</strong><span className="est-nota">{[v.lunes === lunesDe(v.hoy) ? 'Esta semana' : v.lunes === sumarDias(lunesDe(v.hoy), 7) ? 'La semana que viene' : '', gerencia ? NOMBRE_TEMPORADA[v.semana?.temporada ?? temporadaDe(v.lunes)] : ''].filter(Boolean).join(' · ')}</span></div>
        <button type="button" className="hor-x" aria-label="Semana siguiente" onClick={() => onSemana(sumarDias(v.lunes, 7))}>›</button>
        {v.semana && <Pildora estado={publicada ? 'pagado' : 'pendiente'}>{publicada ? 'Publicada' : 'Borrador'}</Pildora>}
      </div>

      <HorariosSinMandar menos={`${local}|${v.lunes}`} />
      {s.sinRed && <Aviso tipo="atencion" titulo="Sin señal.">{edita && v.semana && !publicada ? 'Podés seguir armando: queda en este aparato y se manda solo cuando vuelva, con la app abierta en cualquier pantalla.' : 'Se ve lo último que se leyó.'}{s.viejaDe && ` Leído el ${diaCorto(dateCR(s.viejaDe))} a las ${horaCR(s.viejaDe)}.`}</Aviso>}
      {!s.guardada && s.pendientes > 0 && <Aviso tipo="error" titulo="Este aparato no pudo guardar los cambios.">No cierres la pantalla hasta que diga «Guardado».</Aviso>}
      {s.error && <Aviso tipo="error" titulo={s.error}>{s.pendientes > 0 && <Boton variante="texto" onClick={s.descartarPendientes}>Descartar mis {s.pendientes} cambios sin guardar</Boton>}</Aviso>}
      {s.faltaMotivo && <Aviso tipo="atencion" titulo="Otra persona publicó esta semana.">Tenés {s.pendientes} cambios sin mandar.
        <span className="hor-fila-botones"><Boton onClick={() => setAbierta({ que: 'motivo', eds: [] })}>Mandarlos con motivo</Boton><Boton variante="texto" onClick={() => { s.descartarPendientes(); void s.releer() }}>Descartarlos</Boton></span></Aviso>}
      {s.topes.map(t => {
        const hay = v.turnos.find(x => x.id === t.turno), mio = t.op, donde = `${puesto(mio.puesto_id ?? hay?.puesto_id)} ${mio.entrada ? horario({ entrada: mio.entrada, salida: mio.salida! }) : hay ? horario(hay) : ''}${mio.dia ?? hay?.dia ? ` del ${diaCorto((mio.dia ?? hay?.dia)!)}` : ''}`
        if (t.estado === 'frena') return <Aviso key={t.turno} tipo="error" titulo={`No entró: ${quien(mio.empleado_id)} en ${donde}.`}>{FRENO[t.por ?? 'datos'].replace(/^./, c => c.toUpperCase())}. <Boton variante="texto" onClick={() => s.quitarTope(t.turno)}>Entendido</Boton></Aviso>
        return (
          <Aviso key={t.turno} tipo="atencion" titulo={hay ? `${hay.por ?? 'Otra persona'} cambió ${donde}: ahora está ${quien(hay.empleado_id)}.` : `Otra persona quitó ${donde}.`}>
            {mio.accion === 'quitar' ? 'Vos lo habías quitado.' : `Vos habías puesto a ${quien(mio.empleado_id)}.`}
            <span className="hor-fila-botones">
              <Boton onClick={() => s.quitarTope(t.turno)}>Dejar como está</Boton>
              <Boton variante="texto" onClick={() => { s.quitarTope(t.turno); cambiar(mio.accion === 'quitar' ? (hay ? [{ turno: hay, accion: 'quitar' }] : []) : [{ turno: { ...(hay ?? { id: crypto.randomUUID(), version: null }), dia: mio.dia!, puesto_id: mio.puesto_id!, entrada: mio.entrada!, salida: mio.salida!, tipo: mio.tipo!, plaza: mio.plaza!, empleado_id: mio.empleado_id ?? null }, accion: 'guardar' }]) }}>Poner lo mío</Boton>
            </span>
          </Aviso>
        )
      })}
      {vaciados.length > 0 && (
        <Aviso tipo="atencion" titulo={`${publicada ? 'Al publicar' : 'Al copiar'}, ${vaciados.length === 1 ? 'un turno no quedó como estaba:' : `${vaciados.length} turnos no quedaron como estaban:`}`}>
          <ul>{vaciados.map((x, i) => <li key={i}>{vaciadoEnPalabras(x)}</li>)}</ul>
          <Boton variante="texto" onClick={() => setVaciados([])}>Entendido</Boton>
        </Aviso>
      )}
      {dicho && <Aviso titulo={dicho} />}

      {!v.semana ? (
        <div className="hor-vacia">
          {!edita && <p>{v.acceso === 'lee' ? 'Esta semana todavía no se armó.' : 'El horario de esta semana todavía no está publicado.'}</p>}
          {edita && <Armar v={v} ocupado={ocupado} sinRed={s.sinRed} error={error} onArmar={(m, t) => void armar(m, t, null)} />}
          {gerencia && <Boton variante="texto" onClick={onPlantillas}>Plantillas y puestos</Boton>}
        </div>
      ) : (
        <>
          <div className="hor-filtros">
            <div role="group" aria-label="Área">{GRUPOS.map(g => <button type="button" key={g.id} className="hor-chip" aria-pressed={grupo === g.id} onClick={() => setGrupo(g.id)}>{g.txt}</button>)}</div>
          </div>
          {angosto ? <ListaDias {...props} /> : (
            <div className="hor-compu">
              <GrillaSemana {...props} onSoltar={edita ? soltar : undefined} />
              {gerencia && <aside><h2 className="est-titulo-bloque">Personas</h2><PanelPersonas v={v} arrastrar={edita} />{edita && <p className="est-nota">Arrastrá un nombre a una celda, o tocá la celda.</p>}</aside>}
            </div>
          )}
          {gerencia && (
            <div className="hor-mas">
              {!publicada && edita && <Boton variante="texto" onClick={() => { setError(null); setAbierta({ que: 'rehacer' }) }}>Volver a armar desde cero</Boton>}
              {(v.cambios?.length ?? 0) > 0 && <Boton variante="texto" onClick={() => setAbierta({ que: 'cambios' })}>Historial ({v.cambios!.length})</Boton>}
              <Boton variante="texto" onClick={onPlantillas}>Plantillas y puestos</Boton>
            </div>
          )}
          {gerencia && (
            <div className="hor-barra">
              <span className="hor-barra-txt">{faltan > 0 ? <><strong>{faltan}</strong> sin cubrir</> : 'Todo cubierto'}
                {edita && <small role="status">{s.pendientes > 0 ? (s.sinRed ? `${s.pendientes} sin mandar` : 'Guardando…') : 'Guardado'}</small>}</span>
              {angosto && <Boton onClick={() => setAbierta({ que: 'personas' })}>Personas{conAviso.size > 0 && ' ⚠'}</Boton>}
              {publicada ? <Boton variante="primario" onClick={() => void compartir()}>Compartir imagen</Boton>
                : edita && <Boton variante="primario" onClick={() => { setError(null); s.yaLoVi(); setAbierta({ que: 'publicar' }) }}>Publicar</Boton>}
            </div>
          )}
        </>
      )}

      {celda && filaDe(celda) && <HojaElegir key={celda.id} v={v} fila={filaDe(celda)!} turno={celda} onCambiar={cambiar} onCerrar={cerrar} />}
      {abierta?.que === 'agregar' && <HojaTurno v={v} diaNuevo={abierta.dia} onCambiar={cambiar} onCerrar={cerrar} />}
      {abierta?.que === 'personas' && <Hoja titulo="Personas" onCerrar={cerrar}><PanelPersonas v={v} /></Hoja>}
      {abierta?.que === 'publicar' && <HojaPublicar v={v} ocupado={ocupado} error={error} sinRed={s.sinRed} enCamino={s.pendientes} sinResolver={s.topes.length} ajeno={s.ajeno} vaciados={vaciados} onQuitar={cambiar} onPublicar={m => void publicar(m)} onCompartir={() => void compartir()} onCerrar={cerrar} />}
      {abierta?.que === 'motivo' && <HojaMotivo titulo="¿Por qué cambia?" nota="La semana está publicada. Queda escrito quién lo cambió, cuándo y por qué." ocupado={ocupado} error={error} onCerrar={cerrar}
        reglas={reglasDe(v, abierta.eds)} onListo={m => { if (abierta.eds.length) void conMotivo(abierta.eds, m); else { setAbierta(null); void s.mandar(m) } }} />}
      {abierta?.que === 'rehacer' && <Hoja titulo="Volver a armar desde cero" onCerrar={cerrar}>
        <Aviso tipo="atencion" titulo="Se borra lo que armaste en esta semana.">No se puede deshacer.</Aviso>
        <Armar v={v} ocupado={ocupado || s.pendientes > 0} sinRed={s.sinRed} error={error} onArmar={(m, t) => void armar(m, t, s.revision())} />
      </Hoja>}
      {abierta?.que === 'cambios' && <Hoja titulo="Historial de la semana" onCerrar={cerrar}>
        <ul className="hor-historial">{v.cambios!.map((c, i) => <li key={i}><strong>{cambioEnPalabras(c)}</strong>{(c.avisos ?? []).map((a, k) => <span key={k} className="hor-ojo">Pasa la regla: {reglaEnPalabras(a)}</span>)}{c.motivo && <span>«{c.motivo}»</span>}<small>{c.por} · {diaCorto(dateCR(c.en))}, {horaCR(c.en)}</small></li>)}</ul>
      </Hoja>}
    </>
  )
}

/** Las reglas del dueño que pasan las personas de este cambio, con el cambio adentro (sin cambio propio: lo que ya está en pantalla). */
function reglasDe(v: Vista, eds: readonly Edicion[]): string[] {
  const turnos = eds.reduce<Turno[]>((ts, e) => [...ts.filter(t => t.id !== e.turno.id), ...(e.accion === 'guardar' ? [e.turno] : [])], v.turnos)
  const puestas = new Set(eds.filter(e => e.accion === 'guardar').map(e => e.turno.empleado_id))
  return avisosDe({ ...v, turnos }).filter(a => a.pideMotivo && (eds.length === 0 || puestas.has(a.empleado_id))).map(a => a.texto)
}

/** Copiar la última semana (lo de siempre) o arrancar de la plantilla de la temporada. */
function Armar({ v, ocupado, sinRed, error, onArmar }: { v: Vista; ocupado: boolean; sinRed: boolean; error: string | null; onArmar: (modo: 'plantilla' | 'copiar', t: Temporada) => void }) {
  const [t, setT] = useState<Temporada>(temporadaDe(v.lunes))
  const no = ocupado || sinRed
  return (
    <div className="hor-armar">
      {v.anterior && <Boton variante="primario" ancho disabled={no} onClick={() => onArmar('copiar', temporadaDe(v.lunes))}>{ocupado ? 'Armando…' : `Copiar la semana ${rotuloSemana(v.anterior.lunes)}`}</Boton>}
      {v.anterior && <p className="est-nota">Queda sin cubrir lo de quien está de baja o se pisa.</p>}
      <Boton variante={v.anterior ? 'secundario' : 'primario'} ancho disabled={no} onClick={() => onArmar('plantilla', t)}>{ocupado && !v.anterior ? 'Armando…' : `Armar con la plantilla ${NOMBRE_TEMPORADA[t]}`}</Boton>
      <div className="hor-chips" role="group" aria-label="Temporada">{TEMPORADAS.map(x => <button type="button" key={x} className="hor-chip" aria-pressed={t === x} onClick={() => setT(x)}>{NOMBRE_TEMPORADA[x]}</button>)}</div>
      {sinRed && <p className="est-nota">Para armar una semana nueva hace falta señal.</p>}
      {error && <Aviso tipo="error" titulo={error} />}
    </div>
  )
}
