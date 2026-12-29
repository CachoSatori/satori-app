/**
 * Recetario → «Costos» (PR 9 de SPEC-recetario-consumo-por-producto §2.6): cuánto cuesta hoy cada plato, de dónde sale cada
 * colón, qué subió y qué falta. Una sola lectura (`inv_receta_costos`, mig 309); la cuenta la hace la base y acá no se suma nada.
 * Lo único que se escribe: cerrar o reabrir una duda de la ficha (dueño y contador). Una duda no se adivina, se cierra.
 *
 * Quién: dueño, contador y manager de su local (la ruta ya es de gerencia y la base lo vuelve a exigir).
 * Un costo incompleto dice «al menos ₡ …» y qué falta: nunca el %, ni el margen, ni un total (RC-5).
 * Sin rojo «sobre el tope» hasta que el dueño fije los topes (D-RI-8).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { fi } from '../../../shared/utils'
import { misLocales } from '../../../shared/api/recetarioPublicar'
import { cerrarDuda, leerCostos, reabrirDuda } from '../../../shared/api/recetarioCostos'
import { cantidadTexto } from '../fichas/fichasLogica'
import {
  cerradaTexto, costoProducto, costoTexto, deDonde, diaTexto, faltaTexto, filasDe, pct, sinCompararTexto, subaColones, subioTexto, tocadasPor, RESPUESTA_TXT,
  type Costos, type Falta, type FichaCosto, type FilaCosto, type LineaCosto, type Lista, type RespuestaDuda,
} from './costosLogica'
import './costos.css'

const LOCAL_TXT: Record<string, string> = { 'santa-teresa': 'Santa Teresa', nosara: 'Nosara' }
const VACIA: Record<Lista, string> = {
  vendidos: 'Todavía no hay nada ligado: cuando lo que se vende tenga su ficha, el costo aparece acá.',
  caros: 'Todavía no hay ningún plato con el costo completo.',
  subieron: 'De lo que se puede comparar, nada subió de costo en 30 días.',
  incompletos: 'No falta nada: todo lo ligado tiene su costo completo.',
  sin_ligar: 'Todas las fichas publicadas están ligadas a algo que se vende.',
}

export default function CostosVista({ localInicial = null, onLocal }: { /** El de la dirección. */ localInicial?: string | null; onLocal?: (local: string) => void }) {
  const [locales, setLocales] = useState<string[] | 'fallo' | null>(null)
  const [local, setLocal] = useState<string | null>(null)
  const [intento, setIntento] = useState(0)
  useEffect(() => {
    let vivo = true
    void misLocales().then(ls => {
      if (!vivo) return
      setLocales(ls ?? 'fallo')
      if (ls && ls.length > 0) setLocal(a => a ?? (localInicial && ls.includes(localInicial) ? localInicial : ls.includes('santa-teresa') ? 'santa-teresa' : ls[0]))
    })
    return () => { vivo = false }
  }, [intento, localInicial])
  if (locales === 'fallo') return <Fallo texto="No se pudieron leer tus locales: puede ser la señal. Probá de nuevo." onReintentar={() => { setLocales(null); setIntento(i => i + 1) }} />
  if (locales?.length === 0) return <p className="field-error" role="alert" style={{ padding: '1rem 1.5rem' }}>Tu usuario no tiene un local asignado: pedile al dueño que te asigne uno.</p>
  return (
    <div className="cos-vista" data-testid="costos">
      {locales && locales.length > 1 && (
        <div role="group" aria-label="Local" className="cos-chips">
          {locales.map(l => <button key={l} type="button" className="cos-chip" aria-pressed={l === local} onClick={() => { setLocal(l); onLocal?.(l) }}>{LOCAL_TXT[l] ?? l}</button>)}
        </div>
      )}
      {local ? <CostosDelLocal key={local} local={local} /> : <Cargando />}
    </div>
  )
}

const Cargando = () => <div className="module-loading"><span className="loading-mark">譜</span></div>

function Fallo({ texto, onReintentar }: { texto: string; onReintentar: () => void }) {
  return (
    <div role="alert" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.6rem', padding: '0.75rem 0' }}>
      <span className="field-error" style={{ flex: '1 1 200px' }}>{texto}</span>
      <button type="button" className="cos-btn" onClick={onReintentar}>Reintentar</button>
    </div>
  )
}

function CostosDelLocal({ local }: { local: string }) {
  const [datos, setDatos] = useState<Costos | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [intento, setIntento] = useState(0)
  const [lista, setLista] = useState<Lista>('vendidos')
  const [toca, setToca] = useState<string | null>(null)      // «Verlos»: lo que lleva un ingrediente que subió
  const [abierta, setAbierta] = useState<string | null>(null)
  useEffect(() => {
    let vivo = true
    void leerCostos(local).then(r => { if (!vivo) return; if (r.ok) { setDatos(r.dato); setError(null) } else setError(r.error) })
    return () => { vivo = false }
  }, [local, intento])
  const vivo = useRef(true)
  useEffect(() => { vivo.current = true; return () => { vivo.current = false } }, [])
  /** Después de cerrar una duda: se vuelve a leer sin perder dónde estaba. */
  const releer = useCallback(async () => {
    const r = await leerCostos(local)
    if (!vivo.current) return
    if (r.ok) { setDatos(r.dato); setError(null) } else setError(r.error)
  }, [local])
  const elegir = (l: Lista) => { setLista(l); setToca(null); setAbierta(null) }

  if (!datos) return error ? <Fallo texto={error} onReintentar={() => { setError(null); setIntento(i => i + 1) }} /> : <Cargando />
  const n = (l: Lista) => filasDe(datos, l).length
  const suba = datos.subas.find(s => s.ingredienteId === toca)
  const sinComparar = sinCompararTexto(datos), nadaQueComparar = !datos.filas.some(f => f.codigo !== null && f.costoAntes !== null)
  const enLista = suba ? tocadasPor(datos, suba.ingredienteId) : filasDe(datos, lista)
  // el plato abierto no se va de la lista al cerrarle la última duda: ahí mismo se ve cómo quedó, y se puede reabrir
  const filas = abierta && !enLista.some(f => claveDe(f) === abierta) ? datos.filas.filter(f => enLista.includes(f) || claveDe(f) === abierta) : enLista
  const chip = (l: Lista, txt: string) => <button type="button" className="cos-chip" aria-pressed={!suba && lista === l} onClick={() => elegir(l)}>{txt}</button>
  return (
    <>
      {error && <Fallo texto={error} onReintentar={() => void releer()} />}
      <p className="cos-nota" data-testid="cobertura">
        <b>{datos.cobertura.confiable === null ? 'Sin comprobar: no se pudo leer qué parte de la venta tiene el costo completo.' : `${pct(datos.cobertura.confiable)} de la venta tiene el costo completo.`}</b>
        {datos.cobertura.sinDecidir > 0 && ` ${datos.cobertura.sinDecidir === 1 ? '1 cosa que se vende' : `${datos.cobertura.sinDecidir} cosas que se venden`} (${pct(datos.cobertura.sinDecidirPct)} de la venta) todavía no ${datos.cobertura.sinDecidir === 1 ? 'está ligada' : 'están ligadas'} a su ficha y no ${datos.cobertura.sinDecidir === 1 ? 'sale' : 'salen'} en esta lista.`}
        <br />Precio: lo cobrado de verdad del {diaTexto(datos.desde)} al {diaTexto(datos.hasta)}, con los descuentos. Costo: sin IVA, promedio de 90 días de las facturas.
        <br />No está completo un plato con una duda del jefe o una línea de Drive sin cerrar, sin nada para costear o que no dice cuántas porciones salen.
      </p>
      <div role="group" aria-label="Qué ver" className="cos-chips">
        {chip('vendidos', 'Más vendidos')}{chip('caros', 'Más caros de hacer')}{chip('subieron', `Subieron ${n('subieron')}`)}{chip('incompletos', `Incompletos ${n('incompletos')}`)}
        {n('sin_ligar') > 0 && chip('sin_ligar', `Fichas sin ligar ${n('sin_ligar')}`)}
      </div>
      {suba && (
        <div className="cos-chips" style={{ alignItems: 'center' }} data-testid="toca">
          <span style={{ fontSize: '0.85rem' }}>Lo que lleva «{suba.ingrediente}»: {filas.length}</span>
          <button type="button" className="cos-btn" onClick={() => setToca(null)}>Ver todos</button>
        </div>
      )}
      {!suba && lista === 'subieron' && sinComparar && <p className="cos-nota" data-testid="sin-comparar">{sinComparar}</p>}
      {filas.length === 0 ? <p className="cos-nota">{lista === 'subieron' && nadaQueComparar ? 'Todavía no se puede saber si algo subió: no hay ningún plato para comparar.' : VACIA[lista]}</p> : (
        <>
          <div className="cos-cabeza" aria-hidden="true">
            <span>{lista === 'sin_ligar' ? 'Ficha' : 'Lo que se vende'}</span><span className="cos-n">vendidos</span><span className="cos-n">precio</span><span className="cos-n">costo</span><span className="cos-n">% costo</span><span className="cos-n">margen</span><span>aviso</span>
          </div>
          <ul className="cos-lista" data-testid="costos-lista">
            {filas.map(f => {
              const clave = claveDe(f)
              return (
                <li key={clave}>
                  <button type="button" className="cos-fila" aria-expanded={abierta === clave} data-testid={`costo-${clave}`} onClick={() => setAbierta(abierta === clave ? null : clave)}>
                    <span className="cos-nombre">{f.nombre}</span>
                    <Dato rot="vendidos" v={f.codigo === null ? '—' : String(f.vendidos)} />
                    <Dato rot="precio" v={fi(f.precio)} />
                    <Dato rot="costo" v={costoTexto(f)} />
                    <Dato rot="% costo" v={f.pctCosto === null ? '—' : pct(f.pctCosto)} />
                    <Dato rot="margen" v={fi(f.margen)} />
                    <span className="cos-aviso">
                      {!f.completo && <span className="cos-gris">incompleto (falta{f.faltan.length === 1 ? '' : 'n'} {f.faltan.length || 'datos'})</span>}
                      {f.subio && <span className="cos-subio">▲ {subioTexto(f)}</span>}
                      {f.estimados.length > 0 && <span className="cos-gris">estimado</span>}
                    </span>
                  </button>
                  {abierta === clave && <Detalle fila={f} datos={datos} onVerlos={id => { setToca(id); setAbierta(null) }} onCambio={releer} />}
                </li>
              )
            })}
          </ul>
        </>
      )}
    </>
  )
}

const claveDe = (f: FilaCosto): string => f.codigo ?? f.recetaId
const Dato = ({ rot, v }: { rot: string; v: string }) => <span className="cos-n"><span className="cos-rot">{rot}</span>{v}</span>

function Detalle({ fila, datos, onVerlos, onCambio }: { fila: FilaCosto; datos: Costos; onVerlos: (ingredienteId: string) => void; onCambio: () => Promise<void> }) {
  const [fichas, setFichas] = useState<FichaCosto[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [intento, setIntento] = useState(0)
  const { local } = datos, { recetaId } = fila
  useEffect(() => {
    let vivo = true
    void leerCostos(local, recetaId).then(r => { if (!vivo) return; if (r.ok) { setFichas(r.dato.fichas); setError(null) } else setError(r.error) })
    return () => { vivo = false }
  }, [local, recetaId, intento])
  const [guardando, setGuardando] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)
  const enCurso = useRef(false), vivo = useRef(true)      // el ref frena el segundo toque antes de que la pantalla se vuelva a dibujar
  useEffect(() => { vivo.current = true; return () => { vivo.current = false } }, [])
  /** Guarda y vuelve a leer SIEMPRE, también si falló: así lo que se ve es lo que quedó. */
  const guardar = async (accion: () => Promise<string | null>) => {
    if (enCurso.current) return
    enCurso.current = true; setGuardando(true); setAviso(null)
    try {
      const dice = await accion()
      if (!vivo.current) return
      setAviso(dice)
      const [r] = await Promise.all([leerCostos(local, recetaId), onCambio()])
      if (vivo.current && r.ok) setFichas(r.dato.fichas)
    } finally {
      enCurso.current = false
      if (vivo.current) setGuardando(false)
    }
  }
  const cerrar = (x: Falta, respuesta: RespuestaDuda) => void guardar(async () => {
    const r = await cerrarDuda(local, x.id ?? '', x.clave ?? '', respuesta)
    if (!r.ok) return r.error
    return r.dato.resultado === 'ya_contestada' ? `Otra persona ya la había cerrado: ${cerradaTexto(r.dato)}. No se cambió: si está mal, reabrila.` : null
  })
  const reabrir = (cierre: string) => void guardar(async () => { const r = await reabrirDuda(local, cierre); return r.ok ? null : r.error })
  const cerradas = (fichas ?? []).flatMap(f => f.cerradas.map(d => ({ ...d, ficha: f.nombre })))
  const hayDudas = fila.faltan.some(x => x.clave)
  const ficha = fichas?.find(f => f.id === recetaId)
  const porcion = [fila.porciones !== 1 && `${cantidadTexto(fila.porciones, null)} ${fila.porciones < 1 ? 'porción' : 'porciones'}`,
    ficha && ficha.rinde === null && ficha.tipo === 'plato' && `sin rinde escrito: se toma como una porción${ficha.porcionTexto ? ` (la ficha dice «${ficha.porcionTexto}»)` : ''}`,
    ficha && (ficha.rinde ?? 1) !== 1 && `la ficha rinde ${cantidadTexto(ficha.rinde, ficha.rindeUnidad)}: abajo está la tanda entera`].filter(Boolean)
  return (
    <div className="cos-detalle" data-testid="costo-detalle">
      <p className="cos-nota">
        Ficha «{fila.ficha}»{ficha?.version && ` · versión ${ficha.version}, vigente desde el ${diaTexto(ficha.vigenteDesde)}`}{ficha?.deEsteLocal && ' · propia de este local'}
        {porcion.length > 0 && ` · ${porcion.join(' · ')}`}
        {fila.cortesias > 0 && ` · ${fila.cortesias} de cortesía, que no bajan el precio`}
      </p>
      {fila.faltan.length > 0 && (
        <div data-testid="que-falta"><b>Qué falta para saber cuánto cuesta:</b><ul>{fila.faltan.map((x, i) => (
          <li key={x.clave ?? i}>
            {faltaTexto(x)}
            {x.clave && datos.cierraDudas && (
              <span className="cos-duda">
                {(['ya_se_agrego', 'no_lleva'] as const).map(r => (
                  <button key={r} type="button" className="cos-btn" disabled={guardando} aria-label={`${RESPUESTA_TXT[r]}: ${x.detalle ?? ''}`} onClick={() => cerrar(x, r)}>{RESPUESTA_TXT[r]}</button>
                ))}
              </span>
            )}
          </li>
        ))}</ul>
          {hayDudas && <p className="cos-nota">{datos.cierraDudas ? 'Una duda sigue en las versiones nuevas hasta que la cierres: «Ya se agregó» si la ficha ya lo tiene, «No lleva» si no va. Queda quién y cuándo.' : 'Las dudas las cierran el dueño o el contador.'}</p>}
        </div>
      )}
      {aviso && <p className="field-error" role="alert">{aviso}</p>}
      {cerradas.length > 0 && (
        <div data-testid="dudas-cerradas"><b>Dudas cerradas:</b><ul>{cerradas.map(d => (
          <li key={d.cierre}>
            {d.ficha}: {d.detalle} → {cerradaTexto(d)}
            {datos.cierraDudas && <span className="cos-duda"><button type="button" className="cos-btn" disabled={guardando} aria-label={`Reabrir: ${d.detalle}`} onClick={() => reabrir(d.cierre)}>Reabrir</button></span>}
          </li>
        ))}</ul></div>
      )}
      {fila.subio && (
        <div data-testid="que-subio">
          <b className="cos-subio">▲ {subioTexto(fila).replace('s', 'S')} en 30 días (+{fi(subaColones(fila))} por plato)</b>
          <ul>
            {fila.subas.map(s => {
              const x = datos.subas.find(y => y.ingredienteId === s.ingredienteId)
              if (!x) return null
              const k = tocadasPor(datos, s.ingredienteId).length
              return (
                <li key={s.ingredienteId}>
                  {x.productos.length > 0 ? x.productos.map(p => `«${p.nombre}» pasó de ${costoProducto(p.antes, p.unidad)} a ${costoProducto(p.ahora, p.unidad)}`).join('; ') : `«${x.ingrediente}»: se está comprando más del producto más caro`}
                  {' '}(+{fi(s.colones)} por plato).{k > 1 && <> Esa suba toca {k} platos. <button type="button" className="cos-abre" onClick={() => onVerlos(s.ingredienteId)}>Verlos</button></>}
                </li>
              )
            })}
            {fila.otrasSubas >= 0.5 && <li>Otros ingredientes también subieron (+{fi(fila.otrasSubas)} por plato).</li>}
            {fila.bajo >= 0.5 && <li>Y {fila.bajaron.length === 1 ? 'bajó' : 'bajaron'} {fila.bajaron.map(b => `«${b}»`).join(', ')} (−{fi(fila.bajo)} por plato).</li>}
          </ul>
        </div>
      )}
      {fila.sinAntes.length > 0 && <p className="cos-nota" data-testid="sin-antes">No se puede decir si subió: no se sabe cuánto {fila.sinAntes.length === 1 ? 'costaba' : 'costaban'} hace 30 días {fila.sinAntes.map(b => `«${b}»`).join(', ')}.</p>}
      {fila.fichaCambio && <p className="cos-nota">La ficha cambió en estos 30 días: la suba compara la ficha de hoy con los costos de antes.</p>}
      {fila.estimados.length > 0 && <p className="cos-nota">Estimado: {fila.estimados.map(e => `«${e}»`).join(', ')} no {fila.estimados.length === 1 ? 'tiene' : 'tienen'} compras en 90 días.</p>}
      {error ? <Fallo texto={error} onReintentar={() => { setError(null); setIntento(i => i + 1) }} /> : !fichas ? <p className="cos-nota">Buscando de dónde sale…</p>
        : ficha && ficha.lineas.length > 0 && <Lleva ficha={ficha} fichas={fichas} ruta={[recetaId]} />}
    </div>
  )
}

/** Lo que lleva una ficha. Una preparación se abre y muestra lo suyo (`ruta` corta un círculo). */
function Lleva({ ficha, fichas, ruta }: { ficha: FichaCosto; fichas: FichaCosto[]; ruta: string[] }) {
  return <ul className="cos-lleva" data-testid={`lleva-${ficha.id}`}>{ficha.lineas.map(l => <Linea key={l.orden} l={l} fichas={fichas} ruta={ruta} />)}</ul>
}
function Linea({ l, fichas, ruta }: { l: LineaCosto; fichas: FichaCosto[]; ruta: string[] }) {
  const [abierta, setAbierta] = useState(false)
  const sub = l.preparacionId && !ruta.includes(l.preparacionId) ? fichas.find(f => f.id === l.preparacionId) : undefined
  const seAbre = !!sub && sub.lineas.length > 0
  return (
    <li>
      <div className="cos-linea">
        {seAbre ? <button type="button" className="cos-abre" aria-expanded={abierta} onClick={() => setAbierta(a => !a)}>↳ {l.nombre}</button> : <span className="cos-ing">{l.preparacionId && '↳ '}{l.nombre}</span>}
        <span className="cos-n">{cantidadTexto(l.cantidad, l.unidad)}</span>
        <span className="cos-n">{l.costo !== null ? fi(l.costo) : l.alMenos !== null ? `al menos ${fi(l.alMenos)}` : '—'}</span>
        <span className="cos-donde">{deDonde(l, sub).map((t, i) => <span key={i}>{t}</span>)}</span>
      </div>
      {abierta && sub && <div className="cos-sub"><Lleva ficha={sub} fichas={fichas} ruta={[...ruta, sub.id]} /></div>}
    </li>
  )
}
