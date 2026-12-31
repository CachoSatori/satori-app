// ── Personal · PR 1: la ficha interna ────────────────────────────────────────────────────────────────────────────────
// Una persona, una ficha. Dueño y contador ven todo; el encargado, su local, sin banco ni documentos. Qué viene lo decide la base (mig 327):
// acá solo se dibuja lo que mandó. Vive en /empleados; el dueño entra también desde Admin → Empleados.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { localesDeHorarios, type LocalHorario } from '../../shared/api/horarios'
import { crearFicha, leerLista, resolverBaja, type Alta } from '../../shared/api/personal'
import { localPorDefecto } from '../../shared/utils/ordenLocales'
import { Aviso, Boton, ErrorLectura, Pildora } from '../../shared/ui/estandar'
import Diez from './Diez'
import Ficha from './Ficha'
import Formulario, { type Campo } from './Formulario'
import Minimos from './Minimos'
import { errorDocumento, errorMontos, errorTelefono, faltaTxt, fechaTxt, leerMonto, NO_SE_SABE, parecida, partirLista, PUESTOS, puestoTxt, trabajoHasta } from './logica'
import type { FichaOMisma, FichaPersona, Lista, PersonaLista } from './tipos'
import '../horarios/horarios.css'
import './personal.css'

export default function PersonalModule() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [locales, setLocales] = useState<LocalHorario[] | null>(null)
  const [fallo, setFallo] = useState(false)
  const cargar = useCallback(async () => { try { setLocales(await localesDeHorarios()); setFallo(false) } catch { setFallo(true) } }, [])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- lectura al entrar
  useEffect(() => { void cargar() }, [cargar])
  const local = locales && localPorDefecto(locales, params.get('local'))
  const ficha = params.get('ficha'), minimos = params.get('vista') === 'minimos', diez = params.get('vista') === 'diez'
  const ir = (x: Record<string, string>) => setParams({ ...(local ? { local } : {}), ...x })
  return (
    <div className="est hor per">
      <header className="hor-cab">
        <button type="button" className="hor-volver" aria-label={ficha || minimos || diez ? 'Volver al equipo' : 'Volver al Inicio'} onClick={() => (ficha || minimos || diez ? ir({}) : navigate('/'))}>‹</button>
        <h1 className="est-titulo">Empleados</h1>
        {!ficha && locales && locales.length > 1
          ? <select aria-label="Local" value={local ?? ''} onChange={e => setParams({ local: e.target.value })}>{locales.map(l => <option key={l.id} value={l.id}>{l.nombre}</option>)}</select>
          : <span className="est-nota">{locales?.find(l => l.id === local)?.nombre}</span>}
      </header>
      {fallo && <ErrorLectura titulo="No se pudieron leer los locales." onReintentar={() => void cargar()}>Revisá la señal.</ErrorLectura>}
      {locales && !local && <Aviso tipo="atencion" titulo="No tenés un local asignado.">Pedile a la gerencia que te lo asigne.</Aviso>}
      {!locales && !fallo && <p className="est-nota" role="status">Abriendo…</p>}
      {local && (ficha ? <Ficha key={`${ficha}|${local}`} id={ficha} local={local} onAbrir={f => ir({ ficha: f })} onVolver={() => ir({})} />
        : minimos ? <Minimos key={local} local={local} /> : diez ? <Diez key={local} local={local} />
          : <Equipo key={local} local={local} onAbrir={f => ir({ ficha: f })} onMinimos={() => ir({ vista: 'minimos' })} onDiez={() => ir({ vista: 'diez' })} />)}
    </div>
  )
}

function Equipo({ local, onAbrir, onMinimos, onDiez }: { local: string; onAbrir: (ficha: string) => void; onMinimos: () => void; onDiez: () => void }) {
  const [d, setD] = useState<Lista | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cerrando, setCerrando] = useState(false)
  const enVuelo = useRef(false)
  const [cerrada, setCerrada] = useState<string | null>(null)   // la que se acaba de cerrar desde acá
  const [alta, setAlta] = useState<{ id: string; de: PersonaLista | null } | null>(null)
  const leer = useCallback(async () => { const r = await leerLista(local); if (r.ok) { setD(r.dato); setError(null) } else setError(r.error) }, [local])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- lectura al entrar
  useEffect(() => { void leer() }, [leer])
  if (!d) return error ? <ErrorLectura titulo="No se pudo leer el equipo." onReintentar={() => void leer()}>{error}</ErrorLectura> : <p className="est-nota" role="status">Abriendo el equipo…</p>
  const { completar, listas, bajas } = partirLista(d.personas)
  const vencidas = d.personas.filter(p => p.faltan.includes('baja_vencida'))
  const entran = d.personas.filter(p => p.acceso_app === 'si'), sinSaber = d.personas.find(p => p.ficha === cerrada && p.acceso_app === 'no_se')
  const cerrar = async (p: PersonaLista) => {
    if (enVuelo.current) return
    enVuelo.current = true; setCerrando(true)
    const r = await resolverBaja(p.ficha!, local, p.baja!.id, 'cerrar', null)
    if (r.ok) setCerrada(p.ficha)
    if (r.ok || !r.red) await leer()
    enVuelo.current = false; setCerrando(false); setError(r.ok ? null : r.error)
  }
  const abrir = (p: PersonaLista) => { if (p.ficha) onAbrir(p.ficha); else if (p.activa) setAlta({ id: crypto.randomUUID(), de: p }) }
  const tengoFicha = d.personas.some(p => p.ficha && p.es_mia), tocable = (p: PersonaLista) => !!p.ficha || (p.activa && !(p.es_mia && tengoFicha))   // otra fila propia la junta otra persona
  const fila = (p: PersonaLista) => (
    <li key={p.ficha ?? p.empleado}>
      <button type="button" className="per-fila" disabled={!tocable(p)} onClick={() => abrir(p)}>
        <span><b>{p.nombre}</b> <em>{(p.roles ?? [p.rol]).map(puestoTxt).join(' y ')}</em>{p.baja && <> <Pildora estado="pendiente">{p.baja.estado === 'pedida' ? 'Baja pedida' : `Hasta el ${fechaTxt(p.baja.salida)}`}</Pildora></>}
          <small data-falta={p.faltan.length > 0 ? '' : undefined}>{!p.activa && p.faltan.length === 0 ? (p.salida ? `Se fue el ${fechaTxt(p.salida)}` : 'Inactiva, sin ficha') : p.faltan.length ? `Falta: ${faltaTxt(p.faltan, 3)}` : `Desde el ${fechaTxt(p.ingreso)}`}</small></span>
        {tocable(p) && <span className="hor-flecha" aria-hidden>›</span>}
      </button>
    </li>
  )
  return (
    <>
      <div className="per-acciones">
        <Boton variante="primario" onClick={() => setAlta({ id: crypto.randomUUID(), de: null })}>Agregar persona</Boton>
        {d.acceso === 'todo' && <Boton variante="texto" onClick={onMinimos}>Salarios mínimos</Boton>}
        {d.acceso === 'todo' && <Boton variante="texto" onClick={onDiez}>Regla del 10 %</Boton>}
      </div>
      {error && <Aviso tipo="error" titulo={error} />}
      {vencidas.map(p => <Aviso key={p.ficha} tipo="atencion" titulo={`${p.nombre} trabajó hasta ${trabajoHasta(p.baja!.salida, d.hoy)}.`}>La baja está confirmada, pero sigue activa en Propinas, Horarios y Conteo hasta que {p.es_mia ? 'la cierre otra persona' : 'la cierres'}.
        {!p.es_mia && <span className="hor-fila-botones"><Boton disabled={cerrando} onClick={() => void cerrar(p)}>Dar de baja: {p.nombre}</Boton></span>}</Aviso>)}
      {entran.length > 0 && <Aviso tipo="atencion" titulo={`${entran.length === 1 ? 'Todavía puede' : 'Todavía pueden'} entrar a la app: ${entran.map(p => p.nombre).join(', ')}.`}>De baja, pero con la cuenta activa. Se corta en Admin → Usuarios.</Aviso>}
      {sinSaber && <Aviso titulo={`${sinSaber.nombre} quedó de baja.`}>{NO_SE_SABE}</Aviso>}
      {d.personas.length === 0 && <p>Todavía no hay nadie en este local.</p>}
      {completar.length > 0 && <section><h2 className="est-titulo-bloque">Por completar <span className="per-n">{completar.length}</span></h2><p className="est-nota">Nadie deja de trabajar por esto.</p><ul className="per-lista">{completar.map(fila)}</ul></section>}
      {listas.length > 0 && <section><h2 className="est-titulo-bloque">Al día <span className="per-n">{listas.length}</span></h2><ul className="per-lista">{listas.map(fila)}</ul></section>}
      {bajas.length > 0 && <details className="per-bajas"><summary>De baja ({bajas.length})</summary><ul className="per-lista">{bajas.map(fila)}</ul></details>}
      {alta && <HojaAlta key={alta.id} id={alta.id} de={alta.de} d={d} local={local} onAbrir={onAbrir} onCerrar={() => setAlta(null)} />}
    </>
  )
}

function HojaAlta({ id, de, d, local, onAbrir, onCerrar }: { id: string; de: PersonaLista | null; d: Lista; local: string; onAbrir: (ficha: string) => void; onCerrar: () => void }) {
  const todo = d.acceso === 'todo'
  const campos: Campo[] = [
    ...(de ? [] : [{ k: 'nombre', txt: 'Cómo le dicen', largo: 60 }, { k: 'rol', txt: 'Puesto principal', opciones: [{ v: '', txt: 'Elegí el puesto' }, ...PUESTOS.map(p => ({ v: p, txt: puestoTxt(p) }))] }] satisfies Campo[]),
    { k: 'ingreso', txt: 'Trabaja desde', tipo: 'date' },
    { k: 'telefono', txt: 'Teléfono (si lo tenés)', tipo: 'tel', largo: 25 },
    ...(todo ? [{ k: 'documento', txt: 'Documento (si lo tenés)', largo: 40 }, { k: 'hora', txt: 'Paga por hora, en colones', tipo: 'plata' }, { k: 'fijo', txt: 'Fijo por quincena, en colones', tipo: 'plata', nota: 'Una de las dos, las dos, o ninguna por ahora.' }] satisfies Campo[] : []),
  ]
  return (
    <Formulario<FichaOMisma> titulo={de ? `Abrir la ficha de ${de.nombre}` : 'Agregar persona'} boton={de ? 'Abrir la ficha' : 'Agregar'} campos={campos} onCerrar={onCerrar} onAbrir={onAbrir}
      nota={todo ? 'La tarifa rige desde el día en que entró.' : 'La tarifa y los documentos los define el dueño.'}
      inicial={{ nombre: '', rol: '', ingreso: de ? '' : d.hoy, telefono: '', documento: '', hora: '', fijo: '' }}
      revisar={v => {
        if (!de && v.nombre.trim().length < 2) return 'Escribí cómo le dicen.'
        if (!de && !v.rol) return 'Elegí el puesto.'
        if (!v.ingreso) return 'Elegí desde cuándo trabaja.'
        return errorTelefono(v.telefono) ?? errorDocumento(v.documento) ?? errorMontos(leerMonto(v.hora), leerMonto(v.fijo))
      }}
      extra={v => {
        const p = de ? undefined : parecida(v.nombre, d.personas)
        return p && <Aviso tipo="atencion" titulo={`Ya hay alguien que se llama ${p.nombre}.`}>Si es la misma persona, no la cargues de nuevo.{p.ficha && <> <Boton variante="texto" onClick={() => onAbrir(p.ficha!)}>Abrir su ficha</Boton></>}{!p.ficha && p.activa && ' Cerrá esto y tocá su nombre en la lista.'}</Aviso>
      }}
      onGuardar={(v, otra) => {
        const a: Alta = { ficha: id, nombre: de ? null : v.nombre.trim(), rol: de ? null : v.rol, ingreso: v.ingreso, empleado: de?.empleado ?? null, telefono: v.telefono.trim() || null, documento: v.documento.trim() || null, porHora: leerMonto(v.hora), fijo: leerMonto(v.fijo) }
        return crearFicha(local, a, otra)
      }}
      onListo={f => onAbrir((f as FichaPersona).id)} />
  )
}
