/**
 * Recetario → «Pendientes» (antes «Salud», PR 7 de SPEC-recetario-consumo-por-producto §2.3) y, adentro, «Ligar lo que se
 * vende» (§2.4). Qué hay que hacer para saber cuánto cuesta lo que se vende, primero lo que más venta destraba.
 * Gerencia (dueño, contador, manager de su local): la base lo exige en cada función (298 y 309). Este archivo elige el local
 * y junta las dos pantallas; el local elegido se conserva al ir y volver.
 *
 * La barra usa el costo completo de la 309 (el mismo número que «Costos»): la 298 mira menos motivos y daría otro.
 * Cada lectura va por su lado: la que falla dice «sin comprobar» y no tapa a las demás ni cuenta como cero.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { misLocales } from '../../../shared/api/invConteo'
import { guardarContenido } from '../../../shared/api/invCompras'
import { contarSinProducto, type CuentaIngredientes } from '../../../shared/api/recetarioIngredientes'
import { leerCostos } from '../../../shared/api/recetarioCostos'
import { leerSalud } from '../../../shared/api/recetarioVinculos'
import { conTope, TOPE_LEER_MS } from '../../../shared/api/tope'
import LigarVenta from '../venta/LigarVenta'
import { leerNumero, pct } from '../venta/ventaLogica'
import { elQueMasDestraba, puedePublicar, SIN_LEER, TITULO, type ClaveGrupo, type Grupo, type Renglon, type Salud } from './saludLogica'
import './salud.css'

interface Local { id: string; nombre: string }

export default function SaludRecetario({ vista, rol, usuario, localInicial = null, vistas, onIr, arriba, esperar = false }: {
  vista: 'salud' | 'venta'; rol: string; usuario: string; /** El que estaba elegido al volver de los ingredientes. */ localInicial?: string | null
  /** Las vistas de Recetario que existen hoy: un grupo cuya vista no está no muestra un enlace roto. */
  vistas: readonly string[]; /** `local`: el elegido acá, para que la otra vista arranque en el mismo. */
  onIr: (vista: string, local?: string) => void
  /** Lo del jefe, arriba de todo: lo arma el módulo, que sabe si quien entró es jefe. */ arriba?: ReactNode
  /** Todavía no se sabe si quien entró es jefe: se espera, para que sus renglones no empujen la lista cuando ya se está tocando. */ esperar?: boolean
}) {
  const [locales, setLocales] = useState<Local[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Manda el local de la dirección; `elegido` es el recién tocado, hasta que la dirección lo diga.
  const [elegido, setElegido] = useState<string | null>(null)
  const [delaDireccion, setDeLaDireccion] = useState(localInicial)
  if (localInicial !== delaDireccion) { setDeLaDireccion(localInicial); setElegido(null) }
  const local = (locales?.find(l => l.id === elegido) ?? locales?.find(l => l.id === localInicial) ?? locales?.find(l => l.id === 'santa-teresa') ?? locales?.[0])?.id ?? null
  const [ocupado, setOcupado] = useState(false)   // con algo en curso no se cambia de local: se perdería la respuesta
  const [intento, setIntento] = useState(0)
  const [decididos, setDecididos] = useState(false)   // «cambiaron de nombre» abre directo la lista de los ya decididos

  useEffect(() => {
    let vivo = true
    void misLocales().then(r => {
      if (!vivo) return
      if (!r.ok) { setError(r.error); return }
      setError(null); setLocales(r.data)
    })
    return () => { vivo = false }
  }, [intento])

  if (error && !locales) return <div className="sal"><Fallo texto={error} onReintentar={() => { setError(null); setIntento(i => i + 1) }} /></div>
  if (!locales) return <Cargando />
  if (!local) return <p className="field-error" role="alert" style={{ padding: '1rem 1.5rem' }}>Tu usuario no tiene un local asignado: pedile al dueño que te asigne uno.</p>
  const tapado = esperar && vista === 'salud'
  return (<>
    {tapado && <Cargando />}
    <div className="sal" hidden={tapado}>
      {vista === 'salud' && arriba}
      {locales.length > 1 && (
        <div role="group" aria-label="Local" className="sal-fila-botones" style={{ marginBottom: '0.6rem' }}>
          {locales.map(l => (
            <button key={l.id} type="button" className="sal-chip" aria-pressed={l.id === local} disabled={ocupado} onClick={() => { setElegido(l.id); onIr(vista, l.id) }}>{l.nombre}</button>
          ))}
        </div>
      )}
      {vista === 'venta'
        ? <LigarVenta key={local} local={local} rol={rol} usuario={usuario} empezarEn={decididos ? 'decididos' : 'sinDecidir'} onOcupado={setOcupado} onVolver={() => { setDecididos(false); onIr('salud', local) }} />
        : <SaludLocal key={local} local={local} rol={rol} vistas={vistas} onIr={(v, g) => { setDecididos(g === 'cambio_de_nombre'); onIr(v, local) }} />}
    </div>
  </>)
}

const Cargando = () => <div className="module-loading"><span className="loading-mark">譜</span></div>
function Fallo({ texto, onReintentar }: { texto: string; onReintentar: () => void }) {
  return (
    <div role="alert" className="sal-aviso error"><span>{texto}</span>
      <button type="button" className="sal-btn" onClick={onReintentar}>Reintentar</button></div>
  )
}
const hora = (d: Date) => new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', hour: '2-digit', minute: '2-digit' }).format(d)

function SaludLocal({ local, rol, vistas, onIr }: { local: string; rol: string; vistas: readonly string[]; onIr: (v: string, grupo: ClaveGrupo) => void }) {
  const [salud, setSalud] = useState<{ dato: Salud; leida: Date } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [abierto, setAbierto] = useState<string | null>(null)
  const vivo = useRef(true)
  const pedido = useRef(0)   // gana la última lectura pedida
  const conIngredientes = vistas.includes('ingredientes')
  const [cuenta, setCuenta] = useState<CuentaIngredientes | null | 'leyendo'>('leyendo')
  useEffect(() => {
    let sigue = true
    if (conIngredientes) void contarSinProducto(local).then(c => { if (sigue) setCuenta(c) })
    return () => { sigue = false }
  }, [local, conIngredientes])

  const [completo, setCompleto] = useState<number | null | 'leyendo'>('leyendo')   // null = no se pudo leer
  const leerCompleto = useCallback(async () => {
    const r = await conTope(leerCostos(local), TOPE_LEER_MS, null)
    if (vivo.current) setCompleto(r?.ok ? r.dato.cobertura.confiable : null)
  }, [local])

  const cargar = useCallback(async () => {
    const n = ++pedido.current
    void leerCompleto()
    const r = await leerSalud(local)
    if (!vivo.current || n !== pedido.current) return
    if (!r.ok) { setError(r.error); return }
    setError(null); setSalud({ dato: r.dato, leida: new Date() })
  }, [local, leerCompleto])
  useEffect(() => {
    vivo.current = true
    // eslint-disable-next-line react-hooks/set-state-in-effect -- lectura inicial: el estado cambia cuando llega la respuesta
    void cargar()
    return () => { vivo.current = false }
  }, [cargar])

  // La única entrada a esa pantalla: está siempre, aunque «Salud» no cargue o la base no traiga su grupo.
  const ingredientes = (frena: number | null) => conIngredientes && <EntradaIngredientes key="ingredientes" cuenta={cuenta} frena={frena} onAbrir={() => onIr('ingredientes', 'ingredientes')} />
  const puede = (g: Grupo) => g.vista !== null && vistas.includes(g.vista)
  const abrir = (g: Grupo) => { if (puede(g)) onIr(g.vista!, g.clave); else setAbierto(a => (a === g.clave ? null : g.clave)) }
  const renglon = (g: Grupo) => (conIngredientes && g.clave === 'ingredientes' ? ingredientes(g.frena) :
    <li key={g.clave} className="sal-grupo" data-testid={`grupo-${g.clave}`}>
      <div className="sal-grupo-cab">
        <div>
          <div className="sal-que">{g.titulo}</div>
          <div className="sal-gris">{cuantosTexto(g)}{ventaTexto(g)}{g.clave === 'para_publicar' && !puedePublicar(rol) && ' · las publican el dueño y el contador'}</div>
        </div>
        {(puede(g) || g.renglones.length > 0) && (
          <button type="button" className="sal-btn" aria-label={`${puede(g) ? 'Abrir' : abierto === g.clave ? 'Cerrar' : 'Ver'}: ${g.titulo}`}
            aria-expanded={puede(g) ? undefined : abierto === g.clave} onClick={() => abrir(g)}>{puede(g) ? 'Abrir' : abierto === g.clave ? 'Cerrar' : 'Ver'}</button>
        )}
      </div>
      {abierto === g.clave && !puede(g) && (
        <ul className="sal-lista">
          {g.renglones.map(x => <RenglonSalud key={x.clave} x={x} onListo={() => void cargar()} />)}
          {g.cuantos !== null && g.cuantos > g.renglones.length && <li className="sal-gris" style={{ padding: '0.4rem 0.75rem' }}>Se ven los {g.renglones.length} que más frenan, de {g.cuantos}.</li>}
        </ul>
      )}
    </li>
  )
  const hayVenta = salud?.dato.vendidos !== 0
  const barra = hayVenta && <Avance completo={completo} meta={salud?.dato.meta ?? 0.8} dias={salud?.dato.dias ?? 30} onReintentar={() => { setCompleto('leyendo'); void leerCompleto() }} />
  if (!salud) return error ? (
    <>
      {barra}
      <Fallo texto={`${error} Lo de abajo queda sin comprobar.`} onReintentar={() => { setError(null); void cargar() }} />
      <ul className="sal-lista" data-testid="grupos">{SIN_LEER.filter(puede).map(renglon)}{ingredientes(null)}</ul>
    </>
  ) : <Cargando />
  const s = salud.dato
  const siguiente = elQueMasDestraba(s, vistas, rol)
  const vacios = SIN_LEER.filter(g => puede(g) && !s.grupos.some(x => x.vista === g.vista))
  // Sin ventas, «cero sin confirmar» no quiere decir nada: ese renglón se abre igual, pero no afirma que esté todo hecho.
  const sinSaber = vacios.filter(g => g.clave === 'sin_decidir' && s.vendidos === 0)
  const hechos = vacios.filter(g => !sinSaber.includes(g))
  // Los renglones (298) miran menos motivos que la barra (309): sin renglones y con la barra a medias, falta algo y se dice dónde.
  const sinRenglones = s.vendidos > 0 && s.grupos.length === 0 && (!conIngredientes || (cuenta !== null && cuenta !== 'leyendo' && cuenta.total > 0 && cuenta.sinProducto === 0))
  return (
    <div>
      {error && <Fallo texto={`${error} Lo que ves es de las ${hora(salud.leida)}.`} onReintentar={() => void cargar()} />}
      {barra}
      {hayVenta && (
        <p data-testid="escalones" className="sal-gris" style={{ margin: '0 0 0.75rem' }}>
          De lo que se vende: {pct(s.conDecision)} ya dice qué receta es y {pct(s.conFicha)} tiene la receta publicada.
        </p>
      )}
      {siguiente && <button type="button" className="sal-btn fuerte" style={{ marginBottom: '0.75rem' }} onClick={() => { if (puede(siguiente)) onIr(siguiente.vista!, siguiente.clave); else setAbierto(siguiente.clave) }}>Seguir con lo que más destraba ›</button>}
      {s.vendidos === 0 && <p className="sal-gris">No hay ventas del PoS en este local en los últimos {s.dias} días.</p>}
      {sinRenglones && typeof completo === 'number' && (completo >= 0.9995
        ? <p>No falta nada: todo lo que se vende tiene su receta y sus datos.</p>
        : <p>No queda nada en esta lista, pero todavía hay platos sin el costo completo: están en «Costos», en «Incompletos».</p>)}
      <ul className="sal-lista" data-testid="grupos">
        {s.grupos.map(renglon)}
        {sinSaber.map(g => (
          <li key={g.clave} className="sal-grupo" data-testid={`grupo-${g.clave}`}>
            <div className="sal-grupo-cab">
              <div><div className="sal-que">{g.titulo}</div><div className="sal-gris">Sin ventas para comprobar si falta algo</div></div>
              <button type="button" className="sal-btn" aria-label={`Abrir: ${g.titulo}`} onClick={() => onIr(g.vista!, 'cambio_de_nombre')}>Abrir</button>
            </div>
          </li>
        ))}
        {!s.grupos.some(g => g.clave === 'ingredientes') && ingredientes(null)}
      </ul>
      {hechos.length > 0 && (
        <section aria-label="Sin nada pendiente" data-testid="hechos">
          <h2 className="sal-titulo" style={{ marginTop: '1.25rem' }}>Sin nada pendiente</h2>
          <ul className="sal-lista">
            {hechos.map(g => (
              <li key={g.clave} className="sal-grupo">
                <div className="sal-grupo-cab">
                  <div><div className="sal-que">{HECHO[g.clave]!.titulo}</div><div className="sal-gris">{HECHO[g.clave]!.detalle}</div></div>
                  <button type="button" className="sal-btn" aria-label={`Ver: ${HECHO[g.clave]!.titulo}`} onClick={() => onIr(g.vista!, g.clave === 'sin_decidir' ? 'cambio_de_nombre' : g.clave)}>Ver</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {s.conDecision < 1 && s.vendidos > 0 && (
        <p className="sal-gris" style={{ marginTop: '0.75rem' }}>Las recetas que faltan y cuánta venta frena cada ingrediente se conocen a medida que confirmás lo que se vende: con poca venta confirmada, salen cortos.</p>
      )}
    </div>
  )
}

/** Lo que ya está al día se puede seguir abriendo: ahí se corrige, se devuelve y se deshace. */
const HECHO: Partial<Record<ClaveGrupo, { titulo: string; detalle: string }>> = {
  sin_decidir: { titulo: 'Qué receta es cada cosa que se vende', detalle: 'Todo confirmado: ver, cambiar o deshacer' },
  para_publicar: { titulo: 'Recetas publicadas', detalle: 'Ninguna espera publicarse: ver lo publicado y lo que tiene el jefe, o deshacer' },
}

const COSA: Record<ClaveGrupo, [string, string]> = {
  sin_decidir: ['cosa que se vende', 'cosas que se venden'], ingredientes: ['ingrediente', 'ingredientes'], con_el_jefe: ['receta', 'recetas'], para_publicar: ['receta', 'recetas'],
  datos: ['dato', 'datos'], aprovechamiento: ['ingrediente', 'ingredientes'], cambio_de_nombre: ['cosa que se vende', 'cosas que se venden'],
}
const cuantosTexto = (g: Grupo) => (g.cuantos === null ? 'Sin comprobar: no se pudo leer cuántos faltan' : `${g.cuantos} ${COSA[g.clave][g.cuantos === 1 ? 0 : 1]}`)
/** Si la venta se mide y no llegó, se dice; si ese renglón no se mide, nada. */
const ventaTexto = (g: Grupo) => (g.frena !== null
  ? g.clave === 'sin_decidir' ? ` · ${pct(g.frena)} de la venta` : ` · ${g.cuantos === 1 ? 'frena' : 'frenan'} el ${pct(g.frena)} de la venta`
  : g.mide && g.cuantos !== null ? ' · cuánta venta frena, sin comprobar' : '')

/** La barra: qué parte de la venta tiene el costo completo. Sin leer, no hay barra ni número. */
function Avance({ completo, meta, dias, onReintentar }: { completo: number | null | 'leyendo'; meta: number; dias: number; onReintentar: () => void }) {
  const n = typeof completo === 'number' ? completo : null
  return (
    <section aria-label="Venta con costo completo" style={{ marginBottom: '0.5rem' }}>
      <div className="sal-gris">Venta de los últimos {dias} días con el costo completo</div>
      {n !== null && (
        <div className="sal-barra" role="img" aria-label={`${pct(n)} de la venta; la meta es ${pct(meta)}`}>
          <i style={{ width: `${Math.min(100, n * 100)}%` }} /><b style={{ left: `${meta * 100}%` }} />
        </div>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
        <strong data-testid="metrica" style={{ fontSize: n === null ? '1rem' : '1.5rem' }}>{n !== null ? pct(n) : completo === 'leyendo' ? 'Contando…' : 'Sin comprobar'}</strong>
        {completo === null ? <button type="button" className="sal-btn" aria-label="Volver a leer la venta con costo completo" onClick={onReintentar}>Reintentar</button> : <span className="sal-gris">meta {pct(meta)}</span>}
      </div>
    </section>
  )
}

/** La cuenta sale de las fichas y de lo confirmado, no de `inv_recetas_salud`: esa solo ve los ingredientes de lo que ya se ligó del PoS. */
function EntradaIngredientes({ cuenta, frena, onAbrir }: { cuenta: CuentaIngredientes | null | 'leyendo'; frena: number | null; onAbrir: () => void }) {
  const titulo = TITULO.ingredientes
  return (
    <li className="sal-grupo" data-testid="grupo-ingredientes">
      <div className="sal-grupo-cab">
        <div>
          <div className="sal-que">{titulo}</div>
          <div className="sal-gris" data-testid="cuenta-ingredientes">
            {cuenta === 'leyendo' ? 'Contando…' : cuenta === null ? 'Sin comprobar: no se pudo leer cuántos faltan'
              : cuenta.total === 0 ? 'Las fichas todavía no tienen ingredientes' : cuenta.sinProducto === 0 ? 'Todos tienen su producto' : `${cuenta.sinProducto === 1 ? 'Falta 1' : `Faltan ${cuenta.sinProducto}`} de ${cuenta.total}`}
            {frena !== null && frena > 0 && ` · ${cuenta !== null && cuenta !== 'leyendo' && cuenta.sinProducto === 1 ? 'frena' : 'frenan'} el ${pct(frena)} de la venta`}
          </div>
        </div>
        <button type="button" className="sal-btn" aria-label={`Abrir: ${titulo}`} onClick={onAbrir}>Abrir</button>
      </div>
    </li>
  )
}

function RenglonSalud({ x, onListo }: { x: Renglon; onListo: () => void }) {
  const [abierto, setAbierto] = useState(false)
  return (
    <li>
      <div className="sal-renglon">
        <span>{x.nombre}{x.detalle && <span className="sal-gris"> · {x.detalle}</span>}</span>
        <span className="sal-gris">{x.frena !== null ? pct(x.frena) : ''}</span>
      </div>
      {x.producto && (abierto
        ? <CuantoTrae producto={x.producto} nombre={x.nombre} onListo={() => { setAbierto(false); onListo() }} onCancelar={() => setAbierto(false)} />
        : <div style={{ paddingLeft: '0.75rem' }}><button type="button" className="sal-btn" onClick={() => setAbierto(true)}>¿Cuánto trae?</button></div>)}
    </li>
  )
}

/** Completa el contenido de un producto con la función de la 222 (la misma de Inventario → «Completar contenido»). */
function CuantoTrae({ producto, nombre, onListo, onCancelar }: { producto: string; nombre: string; onListo: () => void; onCancelar: () => void }) {
  const [txt, setTxt] = useState('')
  const [base, setBase] = useState<'ml' | 'g' | 'ud'>('ml')
  const [error, setError] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const enCurso = useRef(false)
  async function guardar() {
    const n = leerNumero(txt)
    if (n === null) { setError('Escribí cuánto trae con números y sin punto de miles: 750, 1500 o 0,5.'); return }
    if (enCurso.current) return
    enCurso.current = true; setOcupado(true)
    const r = await guardarContenido(producto, base, n, 'manual')
    enCurso.current = false; setOcupado(false)
    if (r.ok) onListo(); else setError(r.error)
  }
  return (
    <div role="group" aria-label={`Cuánto trae ${nombre}`} className="sal-fila-botones" style={{ padding: '0.25rem 0.75rem 0.5rem' }}>
      <label className="sal-gris">Cada unidad trae <input className="lig-campo" style={{ width: 90 }} inputMode="decimal" aria-label="Cuánto trae" value={txt} onChange={e => { setTxt(e.target.value); setError(null) }} /></label>
      <select className="lig-campo" aria-label="Medida" value={base} onChange={e => setBase(e.target.value as 'ml')}>
        <option value="ml">ml</option><option value="g">gramos</option><option value="ud">unidades</option>
      </select>
      <button type="button" className="sal-btn fuerte" disabled={ocupado} onClick={() => void guardar()}>{ocupado ? 'Guardando…' : 'Listo'}</button>
      <button type="button" className="sal-btn" disabled={ocupado} onClick={onCancelar}>Cancelar</button>
      {error && <span role="alert" className="field-error" style={{ flex: '1 1 100%' }}>{error}</span>}
    </div>
  )
}
