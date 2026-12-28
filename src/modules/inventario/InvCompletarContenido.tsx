/**
 * InvCompletarContenido — Contenido por unidad, PIEZA 4 (SPEC-contenido-por-unidad §4; mig 222 en prod). Vive DENTRO de
 * «🧮 Líneas y costos» (sin pestaña nueva): la franja «Completar contenido · faltan N» la abre en el mismo lugar.
 *
 *  · Una fila por artículo ACTIVO de conteo sin contenido (`inv_contenido_pendientes`), en el orden de §4.3, con la
 *    sugerencia de la pieza 1 y de dónde sale. Un toque guarda (`inv_producto_contenido`) y la fila sale; «Deshacer»
 *    queda unos segundos y vuelve el artículo a vacío (la bitácora deja las dos filas).
 *  · «Otro…»: número + unidad (g, kg, ml, L, oz, lb, ud), convertido con la tabla única; muestra «1 botella = 1,8 L» antes
 *    de guardar. «1.250» pregunta miles o decimal (AUD-262).
 *  · Si lo elegido contradice sus facturas, avisa antes de guardar (la guarda única, al revés) y pide un segundo toque.
 *  · D6-bis: owner y contador, todo; el manager (su local) completa y deshace lo suyo, sin «No va en recetas». «Pasar a
 *    otro…» (mig 224, duplicados) solo owner y contador: abre la ficha del artículo en «Productos».
 *  · Insumos plegados (D7).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { guardarContenido } from '../../shared/api/invCompras'
import {
  armarFilas, botonesDeRol, type CambioContenido, contradiceFacturas, DESHACER_MS, desdeOtro, guardarDeBoton, puedeCorregir, UNIDADES_OTRO,
  type ArticuloPendiente, type FilaContenido, type Guardar, type Pendientes, type UnidadOtro,
} from '../../shared/fe/completarContenido'
import { textoContenido, type Boton } from '../../shared/fe/contenidoArticulo'
import { CATEGORIA_TEXTO, UNIDAD_TEXTO, type Unidad } from '../../shared/fe/costos'
import { dudaDeMiles, numeroDe, type DudaMiles } from '../../shared/cuadrosNumericos'
import PreguntaMiles from './PreguntaMiles'
import NombreProducto from './NombreProducto'

const ENVUELVE = { minWidth: 0, overflowWrap: 'anywhere' as const }
const nUnidad = (u: string) => (u in UNIDAD_TEXTO ? UNIDAD_TEXTO[u as Unidad] : u)
const nCategoria = (c: string) => CATEGORIA_TEXTO[c as keyof typeof CATEGORIA_TEXTO] ?? c
const CONFIANZA: Record<string, string> = { alta: 'confianza alta', media: 'confirmalo', baja: '' }

interface Reciente { id: string; nombre: string; texto: string; articulo: ArticuloPendiente }

export default function InvCompletarContenido({ datos, hoy, rol, local, onCambio, onPasarAOtro, onCerrar }: {
  datos: Pendientes; hoy: string; rol: string; local: (id: string) => string
  /** después de guardar o deshacer: el cambio de la lista (se aplica en el lugar) y releer los costos */
  onCambio: (c: CambioContenido) => void
  /** mig 224 (owner y contador): abrir la ficha del artículo para pasarlo a otro; null si el rol no puede */
  onPasarAOtro: ((id: string) => void) | null
  onCerrar: () => void
}) {
  const [recientes, setRecientes] = useState<Reciente[]>([])
  const [ocupado, setOcupado] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)
  const [verInsumos, setVerInsumos] = useState(false)
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  useEffect(() => () => { for (const t of timers.current.values()) clearTimeout(t) }, [])

  const filas = useMemo(() => armarFilas(datos, hoy), [datos, hoy])
  const ocultos = new Set(recientes.map(r => r.id))
  const visibles = filas.filter(f => !ocultos.has(f.articulo.id))
  const deReceta = visibles.filter(f => !f.insumo)
  const insumos = visibles.filter(f => f.insumo)

  const sacarReciente = (id: string) => {
    const t = timers.current.get(id)
    if (t) clearTimeout(t)
    timers.current.delete(id)
    setRecientes(rs => rs.filter(r => r.id !== id))
  }

  async function guardar(a: ArticuloPendiente, g: Guardar): Promise<boolean> {
    setOcupado(true); setAviso(null)
    const r = await guardarContenido(a.id, g.base, g.contenido, g.origen, g.lectura)
    setOcupado(false)
    if (!r.ok) { setAviso(r.error); return false }
    const texto = g.origen === 'no_aplica' ? 'no va en recetas' : g.base && g.contenido ? textoContenido(g.base, g.contenido) : ''
    setRecientes(rs => [...rs.filter(x => x.id !== a.id), { id: a.id, nombre: a.nombre, texto, articulo: a }])
    timers.current.set(a.id, setTimeout(() => sacarReciente(a.id), DESHACER_MS))
    onCambio({ tipo: 'guardado', id: a.id })
    return true
  }
  async function deshacer(r: Reciente) {
    setOcupado(true); setAviso(null)
    const res = await guardarContenido(r.id, null, null, null, null)
    setOcupado(false)
    if (!res.ok) { setAviso(res.error); return }
    sacarReciente(r.id)
    setAviso(`Listo: «${r.nombre}» volvió a la lista, sin contenido.`)
    onCambio({ tipo: 'deshecho', articulo: r.articulo })
  }

  const fila = (f: FilaContenido) => (
    <FilaCard key={f.articulo.id} f={f} hoy={hoy} rol={rol} local={local(f.articulo.location_id)} ocupado={ocupado}
      onGuardar={g => guardar(f.articulo, g)} onPasarAOtro={onPasarAOtro} />
  )

  return (
    <div data-bloque="completar-contenido" style={{ margin: '0.5rem 0 1rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
        <div className="vt-sl" style={{ margin: 0 }}>Completar contenido · faltan {visibles.length}</div>
        <button className="tips-btn-ghost" onClick={onCerrar}>Cerrar</button>
      </div>
      <p style={{ fontSize: '0.78rem', color: 'var(--c-gris)', margin: '0.3rem 0 0.5rem' }}>
        Cuánto trae una unidad de cada artículo (una botella = 750 ml). Sirve para costear las recetas. Un toque por artículo.
        {!puedeCorregir(rol) && ' Si algo quedó mal, lo corrige el owner o el contador.'}
      </p>
      {aviso && <div className="tips-error" role="status" style={{ margin: '0.5rem 0' }}><span>{aviso}</span></div>}
      {recientes.map(r => (
        <div key={r.id} data-reciente={r.id} role="status" style={{ fontSize: '0.85rem', margin: '0.3rem 0' }}>
          Listo: «{r.nombre}» = {r.texto}.{' '}
          <button className="tips-btn-ghost" disabled={ocupado} onClick={() => void deshacer(r)}>Deshacer</button>
        </div>
      ))}
      {visibles.length === 0 && recientes.length === 0 && <p style={{ opacity: 0.7 }}>No falta ningún contenido.</p>}
      {deReceta.map(fila)}
      {insumos.length > 0 && (
        <div data-bloque="insumos" style={{ marginTop: '0.5rem' }}>
          <button className="tips-btn-ghost" aria-expanded={verInsumos} onClick={() => setVerInsumos(v => !v)}>
            {verInsumos ? 'Ocultar insumos' : `Insumos (${insumos.length}): limpieza, descartables y demás`}
          </button>
          {verInsumos && insumos.map(fila)}
        </div>
      )}
    </div>
  )
}

// ── Una fila: nombre · unidad · de dónde sale · botones ────────────────────────────────────────────────────────────
function FilaCard({ f, hoy, rol, local, ocupado, onGuardar, onPasarAOtro }: {
  f: FilaContenido; hoy: string; rol: string; local: string; ocupado: boolean
  onGuardar: (g: Guardar) => Promise<boolean>; onPasarAOtro: ((id: string) => void) | null
}) {
  const a = f.articulo
  const p = f.propuesta
  const [otro, setOtro] = useState<UnidadOtro | null>(null)
  const [confirmar, setConfirmar] = useState<{ g: Guardar; porque: string } | null>(null)
  const botones = botonesDeRol(p.botones, rol)

  async function intentar(g: Guardar, segundo = false) {
    const porque = segundo ? null : contradiceFacturas(a, g, hoy)
    if (porque) { setConfirmar({ g, porque }); return }
    setConfirmar(null)
    if (await onGuardar(g)) setOtro(null)
  }
  function tocar(b: Boton) {
    if (b.accion === 'otro') { setOtro(o => (o ? null : 'ml')); setConfirmar(null); return }
    const g = guardarDeBoton(b, a, p)
    if (!g) { setOtro('ud'); setConfirmar(null); return }   // «Se usa por unidad» en un paquete: ¿cuántas trae?
    void intentar(g)
  }

  return (
    <div data-fila-contenido={a.id} className="cd-prov-card" style={{ padding: '0.5rem 0.75rem', marginBottom: '0.5rem', fontSize: '0.85rem' }}>
      <div style={ENVUELVE}>
        <strong><NombreProducto id={a.id} nombre={a.nombre} /></strong>{local} · {nUnidad(a.unidad)} · {nCategoria(a.categoria)}
      </div>
      <div data-desde style={{ color: 'var(--c-gris)', fontSize: '0.8rem' }}>
        {f.desde ? `Sugerencia ${f.desde}${CONFIANZA[p.confianza] ? ` · ${CONFIANZA[p.confianza]}` : ''}` : `Sin sugerencia: ${p.porque}`}
      </div>
      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginTop: '0.3rem' }}>
        {botones.map((b, i) => (
          <button key={`${b.accion}${b.contenido ?? ''}`} className={i === 0 ? 'tips-btn' : 'tips-btn-ghost'} disabled={ocupado}
            data-accion={b.accion} onClick={() => tocar(b)}>{b.texto}</button>
        ))}
        {onPasarAOtro && (
          <button className="tips-btn-ghost" disabled={ocupado} onClick={() => onPasarAOtro(a.id)} title="Si es un duplicado de otro artículo">
            Pasar a otro…
          </button>
        )}
      </div>
      {otro && (
        <EditorOtro key={otro} unidadInicial={otro} articulo={a} ocupado={ocupado} onListo={g => void intentar(g)} onCancelar={() => setOtro(null)} />
      )}
      {confirmar && (
        <div data-bloque="contradice" role="alert" style={{ marginTop: '0.4rem', color: 'var(--c-laca)' }}>
          Ojo: {confirmar.porque}. ¿Guardar igual?{' '}
          <button className="tips-btn-ghost" disabled={ocupado} onClick={() => void intentar(confirmar.g, true)}>Guardar igual</button>{' '}
          <button className="tips-btn-ghost" disabled={ocupado} onClick={() => setConfirmar(null)}>No</button>
        </div>
      )}
    </div>
  )
}

// ── «Otro…»: número + unidad, con la vista previa ──────────────────────────────────────────────────────────────
export function EditorOtro({ articulo, unidadInicial = 'ml', ocupado, onListo, onCancelar, textoGuardar = 'Guardar' }: {
  articulo: Pick<ArticuloPendiente, 'nombre' | 'unidad' | 'categoria'>; unidadInicial?: UnidadOtro; ocupado: boolean
  onListo: (g: Guardar) => void; onCancelar: () => void; textoGuardar?: string
}) {
  const [valor, setValor] = useState('')
  const [unidad, setUnidad] = useState<UnidadOtro>(unidadInicial)
  const [duda, setDuda] = useState<DudaMiles | null>(null)
  const r = valor.trim() ? desdeOtro(numeroDe(valor), unidad, articulo) : null
  const listo = (texto: string) => {
    const d = dudaDeMiles(texto)
    if (d) { setDuda(d); return }
    setDuda(null)
    const x = desdeOtro(numeroDe(texto), unidad, articulo)
    if (x.ok) onListo(x.guardar)
  }
  return (
    <div data-bloque="otro-contenido" style={{ marginTop: '0.4rem', display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
      <label>1 {nUnidad(articulo.unidad)} trae{' '}
        <input aria-label={`Contenido de ${articulo.nombre}`} type="text" inputMode="decimal" size={6} value={valor}
          onChange={e => { setValor(e.target.value); setDuda(null) }} />
      </label>
      <select aria-label={`Unidad del contenido de ${articulo.nombre}`} value={unidad} onChange={e => setUnidad(e.target.value as UnidadOtro)}>
        {UNIDADES_OTRO.map(u => <option key={u} value={u}>{u}</option>)}
      </select>
      {r && (r.ok
        ? <span data-vista-previa style={{ color: 'var(--c-gris)' }}>{r.texto}</span>
        : <span style={{ color: 'var(--c-laca)' }}>{r.error}</span>)}
      <button className="tips-btn" disabled={ocupado || !r?.ok || !!duda} onClick={() => listo(valor)}>{textoGuardar}</button>
      <button className="tips-btn-ghost" disabled={ocupado} onClick={onCancelar}>Cancelar</button>
      {duda && <PreguntaMiles nombre={`Contenido de ${articulo.nombre}`} d={duda} ocupado={ocupado} onElegir={t => { setValor(t); listo(t) }} />}
    </div>
  )
}
