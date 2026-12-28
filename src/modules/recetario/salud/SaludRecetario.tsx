/**
 * Recetario → «Salud» (PR 7 de SPEC-recetario-consumo-por-producto §2.3) y, adentro, «Ligar lo que se vende» (§2.4).
 * Gerencia (dueño, contador, manager de su local): la base lo exige en cada función (298). Este archivo elige el local y
 * junta las dos pantallas; el local elegido se conserva al ir y volver.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { misLocales } from '../../../shared/api/invConteo'
import { guardarContenido } from '../../../shared/api/invCompras'
import { contarSinProducto, type CuentaIngredientes } from '../../../shared/api/recetarioIngredientes'
import { leerSalud } from '../../../shared/api/recetarioVinculos'
import LigarVenta from '../venta/LigarVenta'
import { leerNumero, pct } from '../venta/ventaLogica'
import { elQueMasDestraba, type ClaveGrupo, type Grupo, type Renglon, type Salud } from './saludLogica'
import './salud.css'

interface Local { id: string; nombre: string }

export default function SaludRecetario({ vista, rol, usuario, localInicial = null, vistas, onIr }: {
  vista: 'salud' | 'venta'; rol: string; usuario: string; /** El que estaba elegido al volver de los ingredientes. */ localInicial?: string | null
  /** Las vistas de Recetario que existen hoy: un grupo cuya vista no está no muestra un enlace roto. */
  vistas: readonly string[]; /** `local`: el elegido acá, para que la otra vista arranque en el mismo. */
  onIr: (vista: string, local?: string) => void
}) {
  const [locales, setLocales] = useState<Local[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [local, setLocal] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)   // con algo en curso no se cambia de local: se perdería la respuesta
  const [intento, setIntento] = useState(0)
  const [decididos, setDecididos] = useState(false)   // «cambiaron de nombre» abre directo la lista de los ya decididos

  useEffect(() => {
    let vivo = true
    void misLocales().then(r => {
      if (!vivo) return
      if (!r.ok) { setError(r.error); return }
      setError(null); setLocales(r.data)
      setLocal(a => a ?? (r.data.find(l => l.id === localInicial) ?? r.data.find(l => l.id === 'santa-teresa') ?? r.data[0])?.id ?? null)
    })
    return () => { vivo = false }
  }, [intento, localInicial])

  if (error && !locales) return <div className="sal"><Fallo texto={error} onReintentar={() => { setError(null); setIntento(i => i + 1) }} /></div>
  if (!locales) return <Cargando />
  if (!local) return <p className="field-error" role="alert" style={{ padding: '1rem 1.5rem' }}>Tu usuario no tiene un local asignado: pedile al dueño que te asigne uno.</p>
  return (
    <div className="sal">
      {locales.length > 1 && (
        <div role="group" aria-label="Local" className="sal-fila-botones" style={{ marginBottom: '0.6rem' }}>
          {locales.map(l => (
            <button key={l.id} type="button" className="sal-chip" aria-pressed={l.id === local} disabled={ocupado} onClick={() => setLocal(l.id)}>{l.nombre}</button>
          ))}
        </div>
      )}
      {vista === 'venta'
        ? <LigarVenta key={local} local={local} rol={rol} usuario={usuario} empezarEn={decididos ? 'decididos' : 'sinDecidir'} onOcupado={setOcupado} onVolver={() => { setDecididos(false); onIr('salud') }} />
        : <SaludLocal key={local} local={local} vistas={vistas} onIr={(v, g) => { setDecididos(g === 'cambio_de_nombre'); onIr(v, local) }} />}
    </div>
  )
}

const Cargando = () => <div className="module-loading"><span className="loading-mark">譜</span></div>
function Fallo({ texto, onReintentar }: { texto: string; onReintentar: () => void }) {
  return (
    <div role="alert" className="sal-aviso error"><span>{texto}</span>
      <button type="button" className="sal-btn" onClick={onReintentar}>Reintentar</button></div>
  )
}
const hora = (d: Date) => new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', hour: '2-digit', minute: '2-digit' }).format(d)

function SaludLocal({ local, vistas, onIr }: { local: string; vistas: readonly string[]; onIr: (v: string, grupo: ClaveGrupo) => void }) {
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

  const cargar = useCallback(async () => {
    const n = ++pedido.current
    const r = await leerSalud(local)
    if (!vivo.current || n !== pedido.current) return
    if (!r.ok) { setError(r.error); return }
    setError(null); setSalud({ dato: r.dato, leida: new Date() })
  }, [local])
  useEffect(() => {
    vivo.current = true
    // eslint-disable-next-line react-hooks/set-state-in-effect -- lectura inicial: el estado cambia cuando llega la respuesta
    void cargar()
    return () => { vivo.current = false }
  }, [cargar])

  // La única entrada a esa pantalla: está siempre, aunque «Salud» no cargue o la base no traiga su grupo.
  const ingredientes = (frena: number | null) => conIngredientes && <EntradaIngredientes key="ingredientes" cuenta={cuenta} frena={frena} onAbrir={() => onIr('ingredientes', 'ingredientes')} />
  if (!salud) return error ? <><Fallo texto={error} onReintentar={() => { setError(null); void cargar() }} /><ul className="sal-lista">{ingredientes(null)}</ul></> : <Cargando />
  const s = salud.dato
  const puede = (g: Grupo) => g.vista !== null && vistas.includes(g.vista)
  const abrir = (g: Grupo) => { if (puede(g)) onIr(g.vista!, g.clave); else setAbierto(a => (a === g.clave ? null : g.clave)) }
  const siguiente = elQueMasDestraba(s, vistas)
  return (
    <div>
      {error && <Fallo texto={`${error} Lo que ves es de las ${hora(salud.leida)}.`} onReintentar={() => void cargar()} />}
      <section aria-label="Venta con costo confiable" style={{ marginBottom: '1rem' }}>
        <div className="sal-gris">Venta de los últimos {s.dias} días con costo confiable</div>
        <div className="sal-barra" role="img" aria-label={`${pct(s.conCosto)} de la venta; la meta es ${pct(s.meta)}`}>
          <i style={{ width: `${Math.min(100, s.conCosto * 100)}%` }} /><b style={{ left: `${s.meta * 100}%` }} />
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
          <strong data-testid="metrica" style={{ fontSize: '1.5rem' }}>{pct(s.conCosto)}</strong><span className="sal-gris">meta {pct(s.meta)}</span>
        </div>
        <p data-testid="escalones" style={{ fontSize: '0.85rem', margin: '0.35rem 0 0.75rem' }}>
          con decisión <b>{pct(s.conDecision)}</b> › con ficha publicada <b>{pct(s.conFicha)}</b> › con costo confiable <b>{pct(s.conCosto)}</b>
        </p>
        {siguiente && <button type="button" className="sal-btn fuerte" onClick={() => { if (puede(siguiente)) onIr(siguiente.vista!, siguiente.clave); else setAbierto(siguiente.clave) }}>Seguir con lo que más destraba ›</button>}
      </section>
      {s.vendidos === 0 && <p className="sal-gris">No hay ventas del PoS en este local en los últimos {s.dias} días.</p>}
      {s.vendidos > 0 && s.grupos.length === 0 && <p>No falta nada: todo lo que se vende tiene su decisión y sus datos.</p>}
      <ul className="sal-lista" data-testid="grupos">
        {!s.grupos.some(g => g.clave === 'ingredientes') && ingredientes(null)}
        {s.grupos.map(g => (conIngredientes && g.clave === 'ingredientes' ? ingredientes(g.frena) :
          <li key={g.clave} className="sal-grupo" data-testid={`grupo-${g.clave}`}>
            <div className="sal-grupo-cab">
              <div>
                <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>{g.titulo}</div>
                <div className="sal-gris">{g.cuantos}{g.clave === 'sin_decidir' ? (g.cuantos === 1 ? ' código' : ' códigos') : ''}
                  {g.frena !== null && (g.clave === 'sin_decidir' ? ` · ${pct(g.frena)} de la venta` : ` · ${g.cuantos === 1 ? 'frena' : 'frenan'} el ${pct(g.frena)} de la venta`)}</div>
              </div>
              {(puede(g) || g.renglones.length > 0) && (
                <button type="button" className="sal-btn" aria-label={`${puede(g) ? 'Abrir' : abierto === g.clave ? 'Cerrar' : 'Ver'}: ${g.titulo}`}
                  aria-expanded={puede(g) ? undefined : abierto === g.clave} onClick={() => abrir(g)}>{puede(g) ? 'Abrir' : abierto === g.clave ? 'Cerrar' : 'Ver'}</button>
              )}
            </div>
            {abierto === g.clave && !puede(g) && (
              <ul className="sal-lista">
                {g.renglones.map(x => <RenglonSalud key={x.clave} x={x} onListo={() => void cargar()} />)}
                {g.cuantos > g.renglones.length && <li className="sal-gris" style={{ padding: '0.4rem 0.75rem' }}>Se ven los {g.renglones.length} que más frenan, de {g.cuantos}.</li>}
              </ul>
            )}
          </li>
        ))}
      </ul>
      {s.conDecision < 1 && s.vendidos > 0 && (
        <p className="sal-gris" style={{ marginTop: '0.75rem' }}>Las fichas que faltan y cuánta venta frena cada ingrediente se conocen a medida que ligás lo que se vende: con poca venta decidida, salen cortos.</p>
      )}
    </div>
  )
}

/** La cuenta sale de las fichas y de lo confirmado, no de `inv_recetas_salud`: esa solo ve los ingredientes de lo que ya se ligó del PoS. */
function EntradaIngredientes({ cuenta, frena, onAbrir }: { cuenta: CuentaIngredientes | null | 'leyendo'; frena: number | null; onAbrir: () => void }) {
  const titulo = 'Confirmar con qué producto se hace cada ingrediente'
  return (
    <li className="sal-grupo" data-testid="grupo-ingredientes">
      <div className="sal-grupo-cab">
        <div>
          <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>{titulo}</div>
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
