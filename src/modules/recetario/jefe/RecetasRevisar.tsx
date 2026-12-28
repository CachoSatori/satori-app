/**
 * Recetario PR 4 · «Recetas por revisar» (SPEC-recetario-consumo-por-producto §2.1, §2.8, §2.9): el jefe de Cocina o de
 * Barra ve cada ficha entera, toca solo lo que está distinto y manda «Así lo hacemos». Vive en Satori Conteo (dentro de
 * «Pendientes del jefe», por aparato) y en Recetario (jefe con usuario, por sesión). Usa las funciones de la 292.
 *
 *  · Nada cambia hasta que gerencia publica: lo enviado es una propuesta (con el aparato, la hora y quién).
 *  · Sin señal: la lista guardada se lee y lo corregido queda en el aparato; «Enviar» lo dice y nunca da por enviado algo
 *    que la base no confirmó. Se guarda QUÉ confirmó (la acción), con qué contenido y sobre qué estado de la base: el
 *    reintento manda eso mismo, con el mismo id. Qué hacer con lo guardado lo decide solo `resolver` (revisionLocal.ts).
 *  · Antes de mandar se vuelve a leer: si otro ya la empezó o la envió, o publicaron una versión nueva, se muestran las dos
 *    versiones y el jefe elige. Nunca se pisa lo de otro sin mostrarlo.
 *  · La lista abre en «Hoy: 5 recetas», por plato, del que más vende al que menos (`tandaHoy.ts`); la entera está a un toque y las que no
 *    están escritas van aparte, al final.
 *  · En Cocina se elige una vez la estación (Cocina o Sushi, `estaciones.ts`): la lista, la tanda y el avance son de esa. El
 *    orden y los platos completos miran todas las fichas, porque un rollo puede llevar una salsa de Cocina.
 *  · Nunca costos, precios ni montos (la respuesta pasa por la lista blanca; el texto libre con montos no se muestra).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { todayCR } from '../../../shared/utils'
import type { Guardado, ResultadoJefe } from '../../../shared/api/recetarioJefe'
import {
  baseUnidad, buscar, dudas, estadoTexto, faltan, lineaLista, medidaDeNuevo, medidaPreparacion, muyLejos, NOMBRE_MEDIDA,
  NOMBRE_U, ordenar, revisionInicial, sinEscribir, sugerencias, textoFaltan, UNIDADES_RINDE, unidadesDe, unidadesPreparacion,
  unidadPreferida, type AccionJefe, type AreaJefe, type DatosJefe, type FichaJefe, type LineaRev, type Pendiente, type Pestana,
  type Ref, type Revision,
} from './jefeLogica'
import {
  borrarAparato, borrarRev, guardarEstacion, guardarLista, guardarRev, guardarTanda, guardarUltimoJefe, leerEstacion, leerLista, leerRev,
  leerTanda, leerUltimoJefe, revsGuardadas, soloEnMemoria, type Donde, type Modo, type RevGuardada,
} from './almacenJefe'
import {
  contenidoDe, efectiva, estadoDe, huella, idParaMandar, motivoConflicto, nombreLinea, rebasar, renglones, renglonesServidor, resolver,
  sello, textoCantidad, TEXTO_ACCION, vaEn,
} from './revisionLocal'
import { hayPrioridad, minutos, ordenPorPlato, platosCompletos, POR_TANDA, sumar, tandaDe } from './tandaHoy'
import { deEstacion, ESTACIONES, estacionDe, NOMBRE_ESTACION, otraEstacion, sinEstacion, type Estacion } from './estaciones'
import type { BaseInsumo, UnidadReceta } from '../logica/unidades'
import './recetasJefe.css'

export interface FuenteJefe {
  modo: Modo
  /** De quién es lo que se guarda en el equipo: «tablet» (aparato) o el id del usuario (sesión). */
  quien: string
  /** El local que ya se conoce (el del aparato, o el elegido en la sesión). */
  local: string
  leer: (area: AreaJefe, empleado: string | null) => Promise<ResultadoJefe<DatosJefe>>
  guardar: (area: AreaJefe, empleado: string | null, id: string, receta: string, accion: AccionJefe, contenido: unknown, sobre: string | null) => Promise<ResultadoJefe<Guardado>>
  enviar: (area: AreaJefe, empleado: string | null, id: string) => Promise<ResultadoJefe<Guardado>>
  /** El aparato quedó sin habilitación (42501): lo guardado ya se borró (`sinEnviar` = qué fichas no se habían enviado). */
  onNoHabilitado?: (sinEnviar: string[]) => void
}

const NOMBRE_AREA: Record<AreaJefe, string> = { cocina: 'Cocina', barra: 'Barra' }
const TIPO: Record<string, string> = { plato: 'plato', preparacion: 'preparación', reventa: 'se vende tal cual' }
const nuevoId = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(16).padStart(8, '0').slice(-8)}-0000-4000-8000-${Math.random().toString(16).slice(2, 14).padEnd(12, '0')}`)
const pct = (x: number) => `${String(Math.round(x * 10) / 10).replace('.', ',')} %`
const num = (x: number) => String(x).replace('.', ',')
const tiempo = (min: number, mas: boolean) => `${min === 1 ? 'Un minuto' : `Unos ${min} minutos`}${mas ? ' más' : ''}.`
const horaCR = (iso: string) => { try { return new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) } catch { return '' } }
const MSG_SIN_SENAL = 'Sin señal: quedó guardado en esta tablet. Tocá «Enviar» cuando vuelva.'
const MSG_NO_GUARDO = 'Esta tablet no tiene lugar para guardar: lo de esta ficha NO quedó guardado. No cierres la app hasta enviarlo.'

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
  const setJefeSinRecargar = (j: string | null) => { sinRecargar.current = true; setJefeEstado(j) }
  const [eligiendo, setEligiendo] = useState(false)
  const [abierta, setAbierta] = useState<string | null>(null)
  const [pestana, setPestana] = useState<Pestana>('por_revisar')
  const [busca, setBusca] = useState('')
  const [nota, setNota] = useState<Nota>(null)
  const [vuelta, setVuelta] = useState(0)
  const [toda, setToda] = useState(false)               // la lista entera en vez de «Hoy»
  const [verAparte, setVerAparte] = useState(false)     // las que no están escritas
  const [, setMas] = useState(0)                        // «Seguir con 5 más»: la tanda se relee del aparato

  const donde = useMemo<Donde>(() => ({ modo: fuente.modo, quien: fuente.quien, local: fuente.local, area }), [fuente.modo, fuente.quien, fuente.local, area])

  // si el aparato no guarda, vale mientras la pantalla esté abierta y la próxima vez se vuelve a preguntar
  const [estacion, setEstacion] = useState<Estacion | null>(() => (area === 'cocina' ? leerEstacion(donde) : null))
  const elegirEstacion = (e: Estacion) => {
    // con más de un jefe, quien cambia de estación suele ser otra persona: se pregunta quién revisa (con los jefes que la
    // tablet ya tiene, así también sin señal), para que lo suyo no salga a nombre del anterior
    if (estacion && fuente.modo === 'aparato' && (datos?.jefes.length ?? 0) > 1) { setJefeSinRecargar(null); setEligiendo(true) }
    guardarEstacion(donde, e); setEstacion(e)
    setNota(null); setToda(false); setVerAparte(false); setBusca(''); setPestana('por_revisar')
  }

  /** Una lectura fresca de la base: se guarda (ya filtrada) y se limpia lo local que la base ya refleja. */
  const leer = useCallback(async (emp: string | null) => {
    // lo ya enviado ANTES de empezar a leer viene en esta lectura; lo que se envíe mientras tanto, no
    const antes = [...revsGuardadas(donde)].filter(([, g]) => g.estado === 'enviada')
    const r = await fuente.leer(area, emp)
    if (r.ok && r.data.fichas !== null) {
      for (const [id, g] of antes) if (leerRev(donde, id)?.actualizado === g.actualizado) borrarRev(donde, id)
      const guardadas = revsGuardadas(donde)
      for (const f of r.data.fichas) if (guardadas.has(f.id) && resolver(f, guardadas.get(f.id)!).tipo === 'servidor') borrarRev(donde, f.id)
      guardarLista(donde, r.data)
      if (emp) guardarUltimoJefe(donde, emp)
      setDatos(r.data); setGuardadoEn(null)
    }
    return r
  }, [fuente, area, donde])

  const revocado = useCallback((texto: string) => {
    fuente.onNoHabilitado?.(borrarAparato())
    setAbierta(null); setDatos(null); setError(texto)
  }, [fuente])

  const cargar = useCallback(async (emp: string | null) => {
    const r = await leer(emp)
    if (r.ok) {
      setError(null); setGuardadoEn(null)
      if (r.data.fichas === null) {
        if (fuente.modo === 'aparato' && r.data.jefes.length === 1 && !emp) { setJefe(r.data.jefes[0].id); return }
        setDatos(r.data); setEligiendo(true); return
      }
      setEligiendo(false)
      return
    }
    if (r.noHabilitado) { revocado(r.error); return }
    if (r.red) {
      // Cocina la revisan dos personas: con más de un jefe en la lista guardada se pregunta quién es, no se supone el último
      const l = !emp && fuente.modo === 'aparato' && area === 'cocina' ? leerLista(donde) : null
      if (l && l.datos.jefes.length > 1) { setDatos(l.datos); setGuardadoEn(l.guardadoEn); setEligiendo(true); setError(null); return }
      // sin señal: la última lista guardada (en la tablet, con el último jefe que revisó en este aparato)
      const quien = fuente.modo === 'sesion' ? null : emp ?? leerUltimoJefe(donde)
      const g = fuente.modo === 'sesion' || quien ? leerLista(donde) : null
      if (g) { if (quien && !emp) setJefeSinRecargar(quien); setDatos(g.datos); setGuardadoEn(g.guardadoEn); setEligiendo(false); setError(null); return }
      setError('Sin señal y esta tablet todavía no tiene las recetas guardadas. Probá de nuevo cuando vuelva.')
      return
    }
    setError(r.error)
  }, [fuente, area, donde, leer, revocado])

  useEffect(() => {
    if (sinRecargar.current) { sinRecargar.current = false; return }
    void cargar(fuente.modo === 'sesion' ? null : jefe)
  }, [cargar, jefe, fuente.modo, vuelta])

  const todas = useMemo(() => (datos?.fichas ? ordenar(datos.fichas) : []), [datos])
  const fichas = useMemo(() => deEstacion(todas, area, estacion), [todas, area, estacion])
  // se lee del aparato en cada vuelta (cambia al corregir, al enviar o al perder la señal)
  const guardadas = revsGuardadas(donde)
  const res = (f: FichaJefe) => resolver(f, guardadas.get(f.id) ?? null)
  // por revisar, en el orden en que se trabajan: lo que no está escrito, al final
  const estados = new Map(todas.map(f => [f.id, estadoDe(f, res(f))]))
  const falta = deEstacion(ordenPorPlato(todas, id => estados.get(id)), area, estacion).filter(f => estados.get(f.id)!.falta)
    .map(f => ({ f, id: f.id, empezada: f.estado === 'devuelta' || res(f).tipo !== 'servidor', aparte: estados.get(f.id)!.sinEscribir }))
  const porHacer = [...falta.filter(x => !x.aparte), ...falta.filter(x => x.aparte)]
  const deQuien = `${fuente.modo === 'sesion' ? 'sesion' : jefe ?? ''}${estacion ? `:${estacion}` : ''}`
  const tanda = tandaDe(leerTanda(donde, deQuien), todayCR(), porHacer, new Set(fichas.map(f => f.id)), hayPrioridad(todas))
  const tandaTxt = JSON.stringify(tanda)
  useEffect(() => { if (tanda.ids.length > 0) guardarTanda(donde, deQuien, JSON.parse(tandaTxt)) }, [donde, deQuien, tandaTxt, tanda.ids.length])

  const lugar = estacion ? NOMBRE_ESTACION[estacion] : NOMBRE_AREA[area]
  const titulo = `Recetas de ${lugar}`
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

  if (area === 'cocina' && !estacion) return (
    <section className="cnt est cnt-paso rj" data-testid="rj-estacion">
      <h2 className="cnt-titulo">{titulo}</h2>
      <h3 className="cnt-subtitulo">¿Qué estación revisás?</h3>
      <div className="cnt-opciones nombres">
        {ESTACIONES.map(e => <button key={e} type="button" className="cnt-opcion" onClick={() => elegirEstacion(e)}>{NOMBRE_ESTACION[e]}</button>)}
      </div>
      <p className="cnt-nota">Cada estación tiene sus 5 recetas de hoy. Queda elegida en este equipo y se cambia arriba de la lista.</p>
      <div className="cnt-pie"><button type="button" className="cnt-accion texto" onClick={onSalir}>Volver</button></div>
    </section>
  )

  const ficha = abierta ? todas.find(f => f.id === abierta) ?? null : null
  if (ficha) return (
    <FichaRevisar key={ficha.id} f={ficha} datos={datos} fuente={fuente} donde={donde} area={area} empleado={fuente.modo === 'sesion' ? null : jefe}
      notaInicial={nota} releer={leer} onRevocado={revocado}
      onVolver={() => { setNota(null); setAbierta(null); setVuelta(v => v + 1) }}
      onEnviada={(texto) => {
        // «Enviada al dueño. Sigue: Plato B.» y abre sola la siguiente: de las de hoy o, desde la lista entera, de todas
        const quedan = porHacer.filter(x => x.id !== ficha.id)
        const sig = quedan.find(x => toda || tanda.ids.includes(x.id))?.f ?? null
        setNota({ tipo: 'exito', texto: sig ? `${texto} Sigue: ${sig.nombre}.` : quedan.length > 0 ? texto : `${texto} No quedan más por revisar${estacion ? ` en ${NOMBRE_ESTACION[estacion]}` : ''}.` })
        setAbierta(sig ? sig.id : null)
      }} />
  )

  const quien = datos.jefes.find(j => j.id === jefe)?.nombre
  const revisadas = fichas.length - falta.length
  const platos = platosCompletos(fichas, id => estados.get(id))
  const buscada = busca.trim().toLowerCase()
  const lista = (pestana === 'por_revisar' ? porHacer.map(x => x.f) : fichas.filter(f => vaEn(f, res(f), pestana)))
    .filter(f => !buscada || f.nombre.toLowerCase().includes(buscada))
  const enHoy = pestana === 'por_revisar' && !buscada && !toda && porHacer.length > 0
  const aparte = porHacer.filter(x => x.aparte && !tanda.ids.includes(x.id))
  const deHoy = porHacer.filter(x => tanda.ids.includes(x.id))
  // se dice por qué son estas solo si es cierto de todas: armada con la prioridad, y ninguna de las que no se venden
  const porVenta = tanda.porVenta && deHoy.every(x => !x.empezada && x.f.ventaPct > 0)
  const despues = porHacer.length - deHoy.length - aparte.length
  const hechas = tanda.ids.length - deHoy.length
  const cuenta = (p: Pestana) => fichas.filter(f => vaEn(f, res(f), p)).length
  // algo corregido de una ficha que ya no está en la lista: se dice, no desaparece en silencio
  const sueltas = guardadoEn ? [] : [...guardadas].filter(([id, g]) => g.estado !== 'enviada' && !todas.some(f => f.id === id))

  // la otra estación: cuántas le quedan, y si tiene algo hecho acá sin enviar (se avisa en su botón: en esta lista no se ve)
  const otra = estacion ? otraEstacion(estacion) : null
  const deOtra = otra ? deEstacion(todas, area, otra) : []
  const quedanOtra = deOtra.filter(f => estados.get(f.id)!.falta).length
  const sinEnviar = (e: Estacion) => (e === otra ? deOtra.filter(f => ['local', 'conflicto'].includes(res(f).tipo)).length : 0)
  const sinUbicar = estacion === 'cocina' ? porHacer.filter(x => sinEstacion(x.f)).length : 0
  const enOtra = buscada ? deOtra.filter(f => vaEn(f, res(f), pestana) && f.nombre.toLowerCase().includes(buscada)).length : 0

  const datosQueFaltan = (f0: FichaJefe) => {
    const r = res(f0); const f = efectiva(f0, r)
    return faltan(r.g?.rev ?? revisionInicial(f, datos), f.tipo === 'preparacion')
  }
  const filaDe = (f0: FichaJefe) => {
    const r = res(f0); const g = r.g; const f = efectiva(f0, r)
    const rev = g?.rev ?? revisionInicial(f, datos)
    const n = !g && sinEscribir(f) ? null : faltan(rev, f.tipo === 'preparacion')
    const pendiente: Pendiente = r.tipo === 'conflicto' ? 'conflicto' : r.tipo !== 'local' ? null
      : g?.estado === 'sin_enviar' ? (g.porSenal ? 'sin_senal' : 'sin_enviar') : 'corregida'
    // en Cocina, lo mismo que cuenta el botón de la otra estación («N sin enviar»)
    const est = estacion && pendiente === 'corregida' ? `Corregida, sin enviar${n ? ` · ${textoFaltan(n)}` : ''}` : estadoTexto(f, n, pendiente)
    const tipo = estacion && sinEstacion(f) ? `${TIPO[f.tipo]} · sin estación` : TIPO[f.tipo]
    const sub = f.ventaPct > 0 ? `${tipo} · destraba el ${pct(f.ventaPct)} de la venta` : tipo
    return (
      <button key={f.id} type="button" className="rj-fila" data-testid="rj-fila" onClick={() => { setNota(null); setAbierta(f.id) }}>
        <span aria-hidden="true">{f.estado === 'devuelta' ? '↩' : ''}</span>
        <span><span className="rj-fila-nombre">{f.nombre}</span><span className="rj-fila-sub">{sub}</span></span>
        <span className={`rj-fila-estado${f.estado === 'devuelta' ? ' devuelta' : ''}`}>{est} ›</span>
      </button>
    )
  }

  return (
    <section className="cnt est cnt-paso rj" data-testid="rj-lista">
      <header className="cnt-encabezado">
        <button type="button" className="cnt-link" onClick={onSalir}>{volver}</button>
        <h2 className="cnt-titulo">{titulo}</h2>
        {quien && <span className="cnt-quien">Revisa: <strong>{quien}</strong>{datos.jefes.length > 1 && <> <button type="button" className="cnt-link" onClick={() => { setJefe(null); setDatos(null); setVuelta(v => v + 1) }}>Cambiar</button></>}</span>}
      </header>
      {estacion && (
        <div className="rj-pestanas" role="group" aria-label="Estación" data-testid="rj-estaciones">
          <span className="rj-etq rj-estacion">Estación</span>
          {ESTACIONES.map(e => (
            <button key={e} type="button" className={`rj-pestana${estacion === e ? ' activa' : ''}`} aria-pressed={estacion === e}
              onClick={() => { if (e !== estacion) elegirEstacion(e) }}>
              {NOMBRE_ESTACION[e]}{sinEnviar(e) > 0 ? ` · ${sinEnviar(e)} sin enviar` : ''}
            </button>
          ))}
        </div>
      )}
      <p className="rj-resumen" data-testid="rj-avance">
        Revisaste {revisadas} de {fichas.length}{platos.total > 0 ? ` · ${platos.hechos} de ${platos.total} platos completos, con todo lo que llevan` : ''}
      </p>
      <div className="enc-barra" role="progressbar" aria-valuemin={0} aria-valuemax={fichas.length} aria-valuenow={revisadas} aria-label="Avance">
        <div className="enc-barra-llena" style={{ width: `${Math.round((revisadas / Math.max(1, fichas.length)) * 100)}%` }} />
      </div>
      {guardadoEn && <Aviso tipo="info" titulo={`Sin señal: es la lista guardada a las ${horaCR(guardadoEn)}. Podés corregir; enviar espera la señal.`} />}
      {nota && <Aviso tipo={nota.tipo === 'error' ? 'error' : nota.tipo === 'exito' ? 'hecho' : 'info'} titulo={nota.texto} />}
      {sueltas.length > 0 && (
        <div data-testid="rj-sueltas">
          <Aviso tipo="info" titulo={`Quedó sin enviar, y ya no está en tu lista: ${sueltas.map(([, g]) => g.nombre).join(', ')}.`}>Si hacía falta, avisale al dueño.</Aviso>
          <button type="button" className="cnt-accion texto" onClick={() => { sueltas.forEach(([id]) => borrarRev(donde, id)); setVuelta(v => v + 1) }}>Entendido, borrarlo</button>
        </div>
      )}
      <div className="rj-pestanas" role="group" aria-label="Qué ver">
        {(['por_revisar', 'enviadas', 'publicadas'] as const).map(p => (
          <button key={p} type="button" className={`rj-pestana${pestana === p ? ' activa' : ''}`} aria-pressed={pestana === p} onClick={() => setPestana(p)}>
            {p === 'por_revisar' ? 'Por revisar' : p === 'enviadas' ? 'Enviadas' : 'Publicadas'} {cuenta(p)}
          </button>
        ))}
        <input type="search" className="cnt-buscar-campo" aria-label="Buscar receta" placeholder="🔍 Buscar" value={busca} onChange={e => setBusca(e.target.value)} />
      </div>
      {sinUbicar > 0 && pestana === 'por_revisar' && (
        <p className="cnt-nota" data-testid="rj-sin-estacion">
          {sinUbicar === 1 ? 'Una receta no dice de qué estación es: sale acá, en Cocina.' : `${sinUbicar} recetas no dicen de qué estación son: salen acá, en Cocina.`}
        </p>
      )}
      {enHoy ? (
        <div className="rj-hoy" data-testid="rj-hoy">
          {deHoy.length > 0 ? (
            <>
              <p className="rj-hoy-titulo"><strong>Hoy: {tanda.ids.length} {tanda.ids.length === 1 ? 'receta' : 'recetas'}.</strong>
                {hechas > 0 ? ` Ya mandaste ${hechas}.` : ''} {tiempo(minutos(deHoy.map(x => datosQueFaltan(x.f))), hechas > 0)}</p>
              <p className="cnt-nota">{porVenta ? 'Van por plato y por lo que se vende: primero lo que lleva cada uno, después el plato. ' : ''}Tocás solo lo que está distinto y mandás «Así lo hacemos».</p>
              <div className="rj-lista">{deHoy.map(x => filaDe(x.f))}</div>
            </>
          ) : tanda.ids.length > 0 ? (
            <Aviso tipo="hecho" titulo="Listo por hoy. ¡Gracias!">{hechas === 1 ? 'La receta de hoy ya la tiene' : `Las ${hechas} recetas de hoy ya las tiene`} el dueño.</Aviso>
          ) : <p className="cnt-nota">Todas las que estaban escritas ya las mandaste. Quedan las que no están escritas.</p>}
          {despues > 0 && (
            <div className="rj-pie">
              {deHoy.length === 0 && (
                <button type="button" className="cnt-accion primaria" data-testid="rj-mas" onClick={() => { guardarTanda(donde, deQuien, sumar(tanda, porHacer)); setNota(null); setMas(n => n + 1) }}>
                  Seguir con {Math.min(POR_TANDA, despues)} más
                </button>
              )}
              <button type="button" className="cnt-accion" data-testid="rj-toda" onClick={() => setToda(true)}>
                {despues === 1 ? 'Ver la que sigue' : `Ver las ${despues} que siguen`}
              </button>
            </div>
          )}
          {aparte.length > 0 && (
            <div className="rj-hoy" data-testid="rj-aparte">
              <p className="cnt-nota">{aparte.length === 1 ? 'Una receta todavía no está escrita: lleva más tiempo y va al final.' : `${aparte.length} recetas todavía no están escritas: llevan más tiempo y van al final.`}</p>
              {verAparte ? <div className="rj-lista">{aparte.map(x => filaDe(x.f))}</div>
                : <button type="button" className="cnt-accion" data-testid="rj-ver-aparte" onClick={() => setVerAparte(true)}>{aparte.length === 1 ? 'Verla' : 'Verlas'}</button>}
            </div>
          )}
        </div>
      ) : lista.length === 0 && otra && enOtra > 0 ? (
        <p className="cnt-nota">Acá no hay ninguna con ese nombre. En {NOMBRE_ESTACION[otra]} sí.</p>
      ) : lista.length === 0 && otra && pestana === 'por_revisar' && porHacer.length === 0 ? (
        <div className="rj-hoy" data-testid="rj-estacion-lista">
          <p className="cnt-nota">No quedan recetas por revisar en {lugar}. ¡Gracias!{quedanOtra === 0 ? ` En ${NOMBRE_ESTACION[otra]} tampoco.` : ''}</p>
          {quedanOtra > 0 && (
            <div className="rj-pie">
              <button type="button" className="cnt-accion primaria" data-testid="rj-pasar" onClick={() => elegirEstacion(otra)}>
                Pasar a {NOMBRE_ESTACION[otra]} ({quedanOtra} por revisar)
              </button>
            </div>
          )}
        </div>
      ) : lista.length === 0 ? (
        <p className="cnt-nota">{pestana === 'por_revisar' ? `No quedan recetas por revisar en ${lugar}. ¡Gracias!` : 'Nada por acá todavía.'}</p>
      ) : (
        <>
          {pestana === 'por_revisar' && !buscada && <button type="button" className="cnt-accion" data-testid="rj-solo-hoy" onClick={() => setToda(false)}>‹ Volver a las de hoy</button>}
          <div className="rj-lista">{lista.map(filaDe)}</div>
        </>
      )}
      <div className="cnt-pie"><button type="button" className="cnt-accion texto" onClick={onSalir}>Volver</button></div>
    </section>
  )
}

// ── Una ficha ─────────────────────────────────────────────────────────────────────────────────────────────────────────
type Hoja =
  | { tipo: 'cual'; k: string | null }   // k null = «+ Agregar algo que falta»
  | { tipo: 'cuanto'; k: string }
  | { tipo: 'medida'; k: string | null; nombre: string }   // ingrediente nuevo: ¿cómo se mide?
  | { tipo: 'rinde' }
  | null

function FichaRevisar({ f, datos, fuente, donde, area, empleado, notaInicial, releer, onRevocado, onVolver, onEnviada }: {
  f: FichaJefe; datos: DatosJefe; fuente: FuenteJefe; donde: Donde; area: AreaJefe; empleado: string | null; notaInicial: Nota
  releer: (empleado: string | null) => Promise<ResultadoJefe<DatosJefe>>; onRevocado: (texto: string) => void
  onVolver: () => void; onEnviada: (texto: string) => void
}) {
  const esPrep = f.tipo === 'preparacion'
  // Lo que hay en la tablet de esta ficha. Todo lo demás sale de acá y de lo que dice la base (`resolver`).
  const [guardada, setGuardada] = useState<RevGuardada | null>(() => leerRev(donde, f.id))
  const r = resolver(f, guardada)
  const g = r.g
  const inicial = useMemo(() => revisionInicial(f, datos), [f, datos])
  const rev = g?.rev ?? inicial
  const [cambioAlgo, setCambioAlgo] = useState(false)
  const [escribirAhora, setEscribirAhora] = useState(false)
  const [compraMedida, setCompraMedida] = useState(false)
  const [hoja, setHoja] = useState<Hoja>(null)
  const [nota, setNota] = useState<Nota>(() => notaInicial ?? (soloEnMemoria(donde, f.id) ? { tipo: 'error', texto: MSG_NO_GUARDO }
    : r.tipo === 'local' && r.g.estado === 'sin_enviar' ? { tipo: 'info', texto: r.g.porSenal ? MSG_SIN_SENAL : 'Quedó sin enviar. Tocá «Enviar».' } : null))
  const [ocupado, setOcupado] = useState(false)
  const [confirmarNoSeHace, setConfirmarNoSeHace] = useState(false)
  const vivo = useRef(true)
  // al terminar de mandar se usa la lista de ESE momento (la que se acaba de releer), no la de cuando tocó Enviar
  const alEnviar = useRef(onEnviada)
  useEffect(() => { alEnviar.current = onEnviada })
  useEffect(() => { vivo.current = true; return () => { vivo.current = false } }, [])
  const anchoInicial = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 700px)').matches : true
  const editando = !!g || f.estado !== 'publicada' || cambioAlgo
  const preguntaSinEscribir = !g && !escribirAhora && sinEscribir(f)

  /** Guarda en la tablet y en la pantalla. `false` = no entró en la tablet. */
  const poner = (x: RevGuardada): boolean => { const ok = guardarRev(donde, f.id, x); setGuardada(x); return ok }
  const quitar = () => { borrarRev(donde, f.id); setGuardada(null) }
  /** Lo guardado con este contenido (si no había nada, empieza sobre lo que se está viendo). */
  const conRev = (nueva: Revision): RevGuardada => ({
    ...(g ?? { v: 2, id: f.revision?.id ?? nuevoId(), nombre: f.nombre, estado: 'borrador', porSenal: false, accion: 'asi_lo_hacemos', base: sello(f), intentos: [] }),
    rev: nueva, actualizado: new Date().toISOString(),
  })
  const cambiar = (nueva: Revision) => {
    const x = { ...conRev(nueva), por: empleado ?? undefined }   // la corrige quien está ahora
    const ok = poner(x.estado === 'enviada' ? { ...x, estado: 'borrador' } : x)
    if (!ok) setNota({ tipo: 'error', texto: MSG_NO_GUARDO })
  }
  const ponerLinea = (k: string, cambio: Partial<LineaRev>) => cambiar({ ...rev, lineas: rev.lineas.map(l => l.k === k ? { ...l, ...cambio } : l) })

  /**
   * Manda lo que el jefe confirmó. Primero queda guardado como «sin enviar» con SU acción; después se vuelve a leer la base:
   * si cambió, se para y la pantalla muestra las dos versiones (`resolver` → conflicto). Recién con la respuesta de
   * «enviar» se da por enviada, y se guarda así para que una lista vieja no la muestre como antes.
   */
  async function mandar(accion: AccionJefe, revNueva: Revision) {
    setOcupado(true); setNota(null); setConfirmarNoSeHace(false)
    // lo que otra persona ya había confirmado y no salió se manda a su nombre, si sigue siendo jefe; lo demás, al de quien está
    let jefes = datos.jefes
    const deOtro = g?.estado === 'sin_enviar' && g.accion === accion ? g.por : undefined
    const aNombreDe = () => (deOtro && jefes.some(j => j.id === deOtro) ? deOtro : empleado)
    let x: RevGuardada = { ...conRev(revNueva), accion, estado: 'sin_enviar', porSenal: false, por: aNombreDe() ?? undefined }
    let quedo = poner(x)
    const fin = (n: Nota) => { setOcupado(false); setNota(n) }
    const fallo = (e: { error: string; red?: boolean; noHabilitado?: boolean }) => {
      if (e.noHabilitado) { setOcupado(false); onRevocado(e.error); return }
      if (e.red) { x = { ...x, porSenal: true }; quedo = poner(x) }
      fin(e.red && quedo ? { tipo: 'info', texto: MSG_SIN_SENAL } : { tipo: 'error', texto: `${e.red ? 'Sin señal.' : e.error}${quedo ? '' : ` ${MSG_NO_GUARDO}`}` })
    }
    /** Lee la base de nuevo. null = no se pudo (ya se avisó). */
    const fresca = async (): Promise<FichaJefe | null> => {
      const l = await releer(empleado)
      if (!l.ok) { fallo(l); return null }
      jefes = l.data.jefes
      const nueva = l.data.fichas?.find(y => y.id === f.id) ?? null
      if (!nueva) fin({ tipo: 'error', texto: l.data.fichas ? 'Esta ficha ya no está en tu lista: avisale al dueño.' : 'Ya no figurás como jefe de esta área: avisale al encargado.' })
      return nueva
    }
    /** ¿Se puede mandar sobre lo que hay ahora? Si no, ya quedó dicho en la pantalla. */
    const sigue = (ahora: FichaJefe): boolean => {
      const que = resolver(ahora, x).tipo
      if (que === 'conflicto') { fin(null); return false }
      if (que !== 'servidor') return true
      quitar(); setOcupado(false)
      if (ahora.estado === 'enviada') { if (vivo.current) alEnviar.current('Ya estaba enviada, igual.') } else setNota({ tipo: 'info', texto: ahora.estado === 'publicada' ? 'Esa ficha ya la publicaron: mirá la nueva.' : 'Es lo mismo que el dueño te devolvió: corregila y volvé a enviarla.' })
      return false
    }
    /** La base no la aceptó porque algo cambió justo en el medio: se vuelve a leer y se muestra. Nunca se pisa. */
    const cambioEnElMedio = async (motivo: string | null, empezo: string | null) => {
      if (motivo === 'descartada' || motivo === 'ya_publicada') { x = { ...x, id: nuevoId(), intentos: [] }; poner(x) }
      const ahora = await fresca()
      if (!ahora || !sigue(ahora)) return
      fin({ tipo: 'info', texto: motivo === 'ya_publicada' ? 'Esa ficha ya la publicaron: mirá la nueva. Si igual cambió, tocá «Enviar» de nuevo.'
        : motivo === 'descartada' ? 'El dueño descartó esa revisión. Si igual es así, tocá «Enviar» de nuevo.'
          : motivo === 'otra_abierta' ? `La empezó ${empezo ?? 'otra persona'} recién. Probá de nuevo.` : 'No se pudo guardar la revisión. Probá de nuevo.' })
    }

    const ahora = await fresca()
    if (!ahora || !sigue(ahora)) return
    const quien = aNombreDe()
    x = { ...x, por: quien ?? undefined, id: idParaMandar(ahora, x), base: sello(ahora), intentos: [...x.intentos, huella(accion, revNueva)].slice(-10) }
    quedo = poner(x)
    const a = await fuente.guardar(area, quien, x.id, f.id, accion, contenidoDe(accion, revNueva), ahora.fuenteVersion)
    if (!a.ok) { fallo(a); return }
    if (!a.data.ok) { await cambioEnElMedio(a.data.motivo, a.data.empezo); return }
    const e = await fuente.enviar(area, quien, x.id)
    if (!e.ok) { fallo(e); return }
    if (!e.data.ok) { await cambioEnElMedio(e.data.motivo, e.data.empezo); return }
    // recién acá, con la respuesta de la base, se da por enviada (si mientras tanto la corrigió de nuevo, eso queda)
    if (leerRev(donde, f.id)?.actualizado === x.actualizado) poner({ ...x, estado: 'enviada', porSenal: false })
    setOcupado(false)
    if (vivo.current) alEnviar.current(accion === 'asi_lo_hacemos' ? 'Enviada al dueño.' : 'Se la pasamos al dueño.')
  }
  /** «Cambié de idea»: la acción guardada deja de valer; lo corregido en la ficha queda. */
  const cambieDeIdea = () => {
    setNota(null)
    if (!g || g.accion !== 'no_se_hace_mas' || huella('asi_lo_hacemos', g.rev) === huella('asi_lo_hacemos', inicial)) { quitar(); return }
    poner({ ...g, accion: 'asi_lo_hacemos', estado: 'borrador', porSenal: false, actualizado: new Date().toISOString() })
  }

  const nFaltan = faltan(rev, esPrep)
  const nDudas = dudas(rev)
  const textoEnviar = nDudas > 0 ? `Enviar con ${nDudas} ${nDudas === 1 ? 'duda' : 'dudas'} para el dueño` : 'Así lo hacemos · Enviar ✓'
  const enviarAsi = () => void mandar('asi_lo_hacemos', rev)

  // lo dejó otra persona sin enviar: se dice, porque «Enviar» sin cambiar nada sale a su nombre
  const loDejo = r.tipo === 'local' && r.g.estado === 'sin_enviar' && !ocupado && r.g.por !== empleado ? datos.jefes.find(j => j.id === r.g.por)?.nombre : undefined

  const encabezado = (
    <>
      <header className="cnt-encabezado">
        <button type="button" className="cnt-link" onClick={onVolver}>‹ Recetas</button>
        <h2 className="cnt-titulo" data-testid="rj-ficha-nombre">{f.nombre} · {TIPO[f.tipo]} de {area === 'cocina' ? NOMBRE_ESTACION[estacionDe(f)] : NOMBRE_AREA[area]}</h2>
        <span className="rj-fila-estado" data-testid="rj-ficha-estado">{r.tipo === 'conflicto' ? 'Cambió' : r.tipo === 'enviada' || (!g && f.estado === 'enviada') ? 'Enviada' : f.estado === 'publicada' && !editando ? 'Publicada' : g?.estado === 'sin_enviar' && !ocupado ? 'Sin enviar' : textoFaltan(nFaltan)}</span>
      </header>
      {r.tipo === 'enviada' && <p className="cnt-nota" data-testid="rj-ya-enviada">Ya la enviaste{g?.accion !== 'asi_lo_hacemos' ? `: «${TEXTO_ACCION[g!.accion]}»` : ''}. Si cambiás algo, hay que volver a enviarla.</p>}
      {r.tipo !== 'enviada' && r.tipo !== 'conflicto' && f.revision && f.revision.estado !== 'devuelta' && (
        <p className="cnt-nota" data-testid="rj-empezo">
          La empezó {f.revision.empezo ?? 'otra persona'}{f.revision.accion !== 'asi_lo_hacemos' ? `: «${TEXTO_ACCION[f.revision.accion]}»` : ''}
          {f.revision.estado === 'enviada' ? ' y ya está enviada: si cambiás algo, hay que volver a enviarla.' : '. Seguís la misma revisión.'}
        </p>
      )}
      {f.estado === 'devuelta' && r.tipo !== 'enviada' && r.tipo !== 'conflicto' && <Aviso tipo="info" titulo={`Te la devolvieron${f.revision?.motivo ? `: «${f.revision.motivo}»` : ''}.`} />}
      {nota && <Aviso tipo={nota.tipo === 'error' ? 'error' : nota.tipo === 'exito' ? 'hecho' : 'info'} titulo={nota.texto} />}
      {loDejo && <p className="cnt-nota" data-testid="rj-lo-dejo">Lo dejó {loDejo} sin enviar. Si no cambiás nada, sale a su nombre.</p>}
    </>
  )

  // La base cambió desde que la corrigió: las dos versiones, y elige
  if (r.tipo === 'conflicto' && !ocupado) return (
    <Conflicto encabezado={encabezado} motivo={motivoConflicto(f, r.g)} ahora={renglonesServidor(f, datos)} mia={renglones(r.g.accion, r.g.rev)}
      onDejar={() => { quitar(); setNota(null); setCambioAlgo(false); setHoja(null) }}
      onMia={() => {
        const ok = poner({ ...rebasar(f, r.g, nuevoId()), por: empleado ?? undefined, actualizado: new Date().toISOString() })
        setNota(ok ? { tipo: 'info', texto: 'Seguís con lo tuyo. Todavía no se mandó: tocá «Enviar».' } : { tipo: 'error', texto: MSG_NO_GUARDO })
      }} />
  )

  // Confirmó otra cosa que «Así lo hacemos» y no salió: se reintenta ESO
  if (g && g.estado !== 'enviada' && g.accion !== 'asi_lo_hacemos') return (
    <section className="cnt est cnt-paso rj" data-testid="rj-pendiente">
      {encabezado}
      <h3 className="cnt-subtitulo">{ocupado ? 'Enviando' : 'Sin enviar'}: «{TEXTO_ACCION[g.accion]}»</h3>
      <div className="rj-pie">
        <button type="button" className="cnt-accion" disabled={ocupado} onClick={cambieDeIdea}>Cambié de idea</button>
        <button type="button" className="cnt-accion primaria" data-testid="rj-enviar" disabled={ocupado} onClick={() => void mandar(g.accion, g.rev)}>
          {ocupado ? 'Enviando…' : `Enviar: «${TEXTO_ACCION[g.accion]}»`}
        </button>
      </div>
    </section>
  )

  // Preparación sin escribir: primero, cómo es
  if (preguntaSinEscribir) return (
    <section className="cnt est cnt-paso rj" data-testid="rj-sin-escribir">
      {encabezado}
      <h3 className="cnt-subtitulo">Esta preparación no está escrita. ¿Cómo es?</h3>
      {!compraMedida ? (
        <div className="cnt-opciones">
          <button type="button" className="cnt-opcion" onClick={() => setEscribirAhora(true)}>La hacemos acá: la escribo ahora</button>
          {esPrep && <button type="button" className="cnt-opcion" onClick={() => setCompraMedida(true)}>Se compra hecha</button>}
          <button type="button" className="cnt-opcion" disabled={ocupado} onClick={() => void mandar('pasar_al_dueno', rev)}>Está escrita en otro lado: se la paso al dueño</button>
          <button type="button" className="cnt-opcion" disabled={ocupado} onClick={() => void mandar('no_se_hace_mas', rev)}>Ya no se usa</button>
        </div>
      ) : (
        <>
          <p className="cnt-nota">¿Cómo se compra?</p>
          <div className="cnt-opciones">
            {([['g', 'Por peso'], ['ml', 'Por volumen'], ['ud', 'Por unidad']] as const).map(([m, t]) => (
              <button key={m} type="button" className="cnt-opcion" disabled={ocupado} onClick={() => {
                // §4 caso 3: una preparación de una sola línea, el producto comprado, que rinde lo mismo que lleva
                const cant = m === 'ud' ? 1 : 1000
                const hecha: Revision = { lineas: [{ k: 'compra', ref: { tipo: 'nuevo', nombre: `${f.nombre} (comprada)`.slice(0, 120), medida: m }, cantidad: cant, unidad: m, noLleva: false, noSe: false, hueco: null, dicho: null, deEncuesta: false, antes: null, nota: null }], rinde: { cantidad: cant, unidad: m }, rindeHueco: false, rindeDicho: null, rindeDeEncuesta: false }
                void mandar('se_compra_hecha', hecha)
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
    const nombre = nombreLinea(l)
    const cant = textoCantidad(l)
    const pide = !lista ? (!l.ref ? '¿cuál es? ›' : '¿cuánto? ›') : '›'
    return (
      <button key={l.k} type="button" data-testid="rj-linea" disabled={!editando || ocupado}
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

  /** La medida que viene elegida: la suya, o la del rinde si es una preparación. */
  const medidaDeRef = (ref: Ref): BaseInsumo | null => (ref.tipo === 'sub' ? medidaPreparacion(ref.id, datos.fichas ?? []) : ref.medida)
  /** Pone un ingrediente nuevo, con su medida: en el renglón sin resolver o como renglón agregado. */
  const ponerNuevo = (linea: LineaRev | null, nombre: string, medida: BaseInsumo) => {
    const ref: Ref = { tipo: 'nuevo', nombre: nombre.slice(0, 120), medida }
    if (!linea) {
      const k = `n${Date.now().toString(36)}`
      cambiar({ ...rev, lineas: [...rev.lineas, { k, ref, cantidad: null, unidad: medida, noLleva: false, noSe: false, hueco: 'cuanto', dicho: null, deEncuesta: false, antes: null, nota: null }] })
      setHoja({ tipo: 'cuanto', k }); return
    }
    const sirve = baseUnidad(linea.unidad) === medida && (linea.cantidad ?? 0) > 0
    ponerLinea(linea.k, { ref, noLleva: false, noSe: false, dudaTexto: null, ...(sirve ? {} : { unidad: medida, cantidad: null }) })
    setHoja(sirve ? null : { tipo: 'cuanto', k: linea.k })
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
              const u: UnidadReceta = ref.tipo === 'insumo' ? unidadPreferida(ref.id, ref.medida, datos.fichas ?? []) : medidaDeRef(ref) ?? 'g'
              cambiar({ ...rev, lineas: [...rev.lineas, { k, ref, cantidad: null, unidad: u, noLleva: false, noSe: false, hueco: 'cuanto', dicho: null, deEncuesta: false, antes: null, nota: null }] })
              setHoja({ tipo: 'cuanto', k }); return
            }
            const medida = ref.tipo === 'sub' ? null : ref.medida
            const compatible = lineaHoja.unidad === 'a_gusto' || (lineaHoja.unidad !== null && (medida === null || baseUnidad(lineaHoja.unidad) === medida))
            if (compatible && (lineaHoja.unidad === 'a_gusto' || (lineaHoja.cantidad ?? 0) > 0)) {
              ponerLinea(lineaHoja.k, { ref, noLleva: false, noSe: false, dudaTexto: null }); setHoja(null); return
            }
            const u: UnidadReceta = ref.tipo === 'insumo' ? unidadPreferida(ref.id, ref.medida, datos.fichas ?? []) : (compatible && lineaHoja.unidad) || (medidaDeRef(ref) ?? 'g')
            ponerLinea(lineaHoja.k, { ref, unidad: u, cantidad: null, noLleva: false, noSe: false, dudaTexto: null })
            setHoja({ tipo: 'cuanto', k: lineaHoja.k })
          }}
          onNuevo={nombre => {
            const medida = medidaDeNuevo(lineaHoja)
            if (medida) ponerNuevo(lineaHoja, nombre, medida)
            else setHoja({ tipo: 'medida', k: lineaHoja?.k ?? null, nombre })
          }}
          onPrepSinEscribir={() => { if (lineaHoja) ponerLinea(lineaHoja.k, { noSe: true, noLleva: false, dudaTexto: `Es una preparación nuestra sin escribir: «${(lineaHoja.dicho ?? '').slice(0, 120)}»` }); setHoja(null) }}
          onNoLleva={() => { if (lineaHoja) ponerLinea(lineaHoja.k, { noLleva: true, noSe: false }); setHoja(null) }}
          onNoSe={() => { if (lineaHoja) ponerLinea(lineaHoja.k, { noSe: true, noLleva: false, dudaTexto: null }); setHoja(null) }}
          onCerrar={() => setHoja(null)} />
      )}
      {hoja?.tipo === 'medida' && (
        <div className="rj-hoja" role="dialog" aria-label="¿Cómo se mide?" data-testid="rj-hoja-medida">
          <p className="rj-hoja-titulo">«{hoja.nombre}» es nuevo. ¿Cómo se mide?</p>
          <div className="rj-sugeridas">
            {([['g', 'Por peso (g, kg)'], ['ml', 'Por volumen (ml, litro)'], ['ud', 'Por unidad']] as const).map(([m, t]) => (
              <button key={m} type="button" className="cnt-opcion" onClick={() => ponerNuevo(lineaHoja, hoja.nombre, m)}>{t}</button>
            ))}
          </div>
          <button type="button" className="cnt-accion texto" onClick={() => setHoja({ tipo: 'cual', k: hoja.k })}>‹ Volver</button>
        </div>
      )}
      {hoja?.tipo === 'cuanto' && lineaHoja && (
        <HojaCuanto key={lineaHoja.k} linea={lineaHoja} medidaPrep={lineaHoja.ref?.tipo === 'sub' ? medidaDeRef(lineaHoja.ref) : null}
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
            {editando && <button type="button" className="cnt-accion" data-testid="rj-agregar" disabled={ocupado} onClick={() => setHoja({ tipo: 'cual', k: null })}>+ Agregar algo que falta</button>}
            <span className="rj-etq">Rinde</span>
            <button type="button" data-testid="rj-rinde" disabled={!editando || ocupado}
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
              <button type="button" className="cnt-accion primaria" data-testid="rj-cambio-algo" onClick={() => setCambioAlgo(true)}>Cambió algo</button>
            </>
          ) : confirmarNoSeHace ? (
            <>
              <span className="cnt-nota">¿Ya no la hacen? Lo decide el dueño; no se borra nada.</span>
              <button type="button" className="cnt-accion texto" onClick={() => setConfirmarNoSeHace(false)}>No, volver</button>
              <button type="button" className="cnt-accion peligro" disabled={ocupado} onClick={() => void mandar('no_se_hace_mas', rev)}>Sí, no lo hacemos más</button>
            </>
          ) : (
            <>
              <button type="button" className="cnt-accion" disabled={ocupado} onClick={() => setConfirmarNoSeHace(true)}>No lo hacemos más</button>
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

// ── Dos versiones: la de la base y la propia ─────────────────────────────────────────────────────────────────────────
function Conflicto({ encabezado, motivo, ahora, mia, onDejar, onMia }: {
  encabezado: React.ReactNode; motivo: string; ahora: string[]; mia: string[]; onDejar: () => void; onMia: () => void
}) {
  const columna = (titulo: string, propias: string[], otras: string[], id: string) => (
    <div className="rj-bloque" data-testid={id}>
      <span className="rj-etq">{titulo}</span>
      {propias.length === 0 ? <p className="cnt-nota">Sin ingredientes.</p>
        : <ul className="rj-version">{propias.map((t, i) => <li key={i} className={otras.includes(t) ? undefined : 'distinto'}>{t}</li>)}</ul>}
    </div>
  )
  return (
    <section className="cnt est cnt-paso rj" data-testid="rj-conflicto">
      {encabezado}
      <Aviso tipo="info" titulo={motivo}>Lo tuyo no se mandó. Mirá las dos y elegí; lo distinto está marcado.</Aviso>
      <div className="rj-versiones">
        {columna('Lo que hay ahora', ahora, mia, 'rj-version-ahora')}
        {columna('Lo tuyo (sin enviar)', mia, ahora, 'rj-version-mia')}
      </div>
      <div className="rj-pie">
        <button type="button" className="cnt-accion" onClick={onDejar}>Dejar lo que hay y borrar lo mío</button>
        <button type="button" className="cnt-accion primaria" onClick={onMia}>Seguir con lo mío</button>
      </div>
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

function HojaCuanto({ linea, medidaPrep, onListo, onNoLleva, onNoSe, onCambiar, onCerrar }: {
  linea: LineaRev; medidaPrep: BaseInsumo | null; onListo: (c: number | null, u: UnidadReceta) => void; onNoLleva: () => void; onNoSe: () => void; onCambiar: () => void; onCerrar: () => void
}) {
  const medida = linea.ref?.tipo === 'sub' || !linea.ref ? null : linea.ref.medida
  const ofrecidas = medida ? unidadesDe(medida) : unidadesPreparacion(medidaPrep)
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
          <p className="cnt-nota" data-testid="rj-nota-medida">
            {medida ? `Solo su medida (${NOMBRE_MEDIDA[medida]}).` : !medidaPrep ? 'Peso, volumen o unidades.'
              : baseUnidad(unidad) === medidaPrep ? `Esta preparación rinde en ${NOMBRE_MEDIDA[medidaPrep]}.`
                : `Esta preparación rinde en ${NOMBRE_MEDIDA[medidaPrep]}. Si la usan en ${NOMBRE_MEDIDA[baseUnidad(unidad) ?? 'g']}, ponelo así: después va a hacer falta la equivalencia.`}
          </p>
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
