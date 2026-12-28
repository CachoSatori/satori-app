/**
 * «Otra ▾» de «Ligar lo que se vende» (§2.4): buscar otra ficha · se vende tal cual · no gasta producto · cuántas porciones ·
 * pedir la ficha a Cocina, Sushi o Barra · decidir después. Nada de acá escribe: deja la fila marcada con esa decisión y se
 * liga con el botón de abajo. En «Ya decididos» pide desde cuándo vale el cambio.
 */
import { useEffect, useMemo, useState } from 'react'
import { comoPreparacion, parecidos, textoPreparacion, type Ficha, type Producto, type Vendido } from './sugerencias'
import {
  AREA_TXT, UNIDAD_TXT, areaDe, cantidad, decisionTexto, leerNumero, seDanDeBaja, vinculoTexto, type Decision, type UnidadLinea, type Vinculo,
} from './ventaLogica'
import { normalizar } from '../../../shared/fe/sugerencias'

type Paso = 'menu' | 'ficha' | 'producto' | 'tal_cual' | 'porciones' | 'pedir' | 'fecha'
const AREAS = ['cocina', 'sushi', 'barra'] as const
const NUMERO_MAL = 'Escribilo con números y sin punto de miles: 150, 1500 o 0,5.'

export default function HojaDecidir({ v, paso: inicial, fichas, preparaciones, productos, hoy, conFecha, futuros, actual, onDecidir, onDespues, onCerrar }: {
  v: Vendido; paso: 'menu' | 'tal_cual'; fichas: readonly Ficha[]; preparaciones: readonly Ficha[]; productos: readonly Producto[]; hoy: string; conFecha: boolean
  /** Los vínculos de este código que empiezan después de hoy. */
  futuros: readonly Vinculo[]
  actual: Decision | null; onDecidir: (d: Decision) => void; onDespues: () => void; onCerrar: () => void
}) {
  const sugerido = useMemo(() => parecidos(v.nombre, productos)[0]?.x ?? null, [v.nombre, productos])
  const prep = useMemo(() => comoPreparacion(v, preparaciones), [v, preparaciones])
  const [paso, setPaso] = useState<Paso>(inicial)
  const [producto, setProducto] = useState<Producto | null>(actual?.tipo === 'tal_cual' ? actual.producto : inicial === 'tal_cual' ? sugerido : null)
  const [elegida, setElegida] = useState<Decision | null>(null)
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onCerrar() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onCerrar])
  // Las porciones se conservan solo si se sigue hablando de la misma decisión; con otra ficha arrancan en 1.
  const listo = (d: Decision) => { if (conFecha) { setElegida(d); setPaso('fecha') } else onDecidir(d) }

  return (
    <div className="lig-hoja-fondo" onClick={e => { if (e.target === e.currentTarget) onCerrar() }}>
      <div role="dialog" aria-modal="true" aria-label={`Qué es ${v.nombre}`} className="lig-hoja">
        <div style={{ fontWeight: 600 }}>{v.nombre} <span className="sal-gris">{v.codigo}</span></div>
        {actual && <div className="sal-gris">Ahora: {decisionTexto(actual)}</div>}
        {prep && (paso === 'menu' || paso === 'ficha') && <p data-testid="es-preparacion" style={{ fontSize: '0.85rem', margin: '0.5rem 0 0' }}>{textoPreparacion(prep)}</p>}
        {paso === 'menu' && (
          <div style={{ marginTop: '0.5rem' }}>
            <button type="button" className="lig-opcion" onClick={() => setPaso('ficha')}>Buscar otra ficha…</button>
            <button type="button" className="lig-opcion" onClick={() => setPaso('producto')}>Se vende tal cual…</button>
            <button type="button" className="lig-opcion" onClick={() => listo({ tipo: 'no_gasta', porciones: 1 })}>No gasta producto</button>
            {actual && actual.tipo !== 'no_gasta' && <button type="button" className="lig-opcion" onClick={() => setPaso('porciones')}>Son 2 porciones, media porción…</button>}
            {!prep && <button type="button" className="lig-opcion" onClick={() => setPaso('pedir')}>No tiene ficha: pedirla a Cocina, Sushi o Barra…</button>}
            <button type="button" className="lig-opcion" onClick={onDespues}>{conFecha ? 'Dejarlo como está' : 'Decidir después'}</button>
          </div>
        )}
        {paso === 'ficha' && (
          <Buscador etiqueta="Buscar ficha" nombre={v.nombre} lista={fichas} detalle={f => AREA_TXT[f.area] ?? f.area}
            vacio={partes => {
              const x = preparaciones.find(p => coincide(p.nombre, partes))
              return x && x !== prep ? `No hay un plato con ese nombre. Hay una preparación «${x.nombre}»: si es esa, avisá al coordinador para que la pase a plato.` : prep ? 'No hay otra ficha con ese nombre.' : 'No hay una ficha con ese nombre. Si no existe, volvé y pedila.'
            }}
            onElegir={f => listo({ tipo: 'receta', recetaId: f.id, nombre: f.nombre, area: f.area, sugerencia: 'manual', porciones: 1 })} />
        )}
        {paso === 'producto' && (
          <Buscador etiqueta="Buscar producto comprado" nombre={v.nombre} lista={productos} detalle={trae} vacio={() => 'No hay un producto activo con ese nombre en Inventario.'}
            onElegir={p => { setProducto(p); setPaso('tal_cual') }} />
        )}
        {paso === 'tal_cual' && producto && <TalCual key={producto.id} p={producto} onOtro={() => setPaso('producto')} onListo={listo} />}
        {paso === 'porciones' && actual && <Porciones onListo={n => listo({ ...actual, porciones: n })} />}
        {paso === 'pedir' && (
          <div style={{ marginTop: '0.5rem' }}>
            <p style={{ fontSize: '0.85rem' }}>Se crea la ficha vacía «{v.nombre}» y le aparece al jefe para escribirla. ¿A quién se la pedís?</p>
            <div className="sal-fila-botones">{AREAS.map(a => <button key={a} type="button" className="sal-btn" onClick={() => listo({ tipo: 'pedir_ficha', area: a, porciones: 1 })}>{AREA_TXT[a]}</button>)}</div>
          </div>
        )}
        {paso === 'fecha' && elegida && <DesdeCuando hoy={hoy} futuros={futuros} d={elegida} onListo={onDecidir} />}
        <div className="sal-fila-botones" style={{ marginTop: '0.9rem' }}>
          {paso !== 'menu' && <button type="button" className="sal-btn" onClick={() => setPaso('menu')}>← Volver</button>}
          <button type="button" className="sal-btn" onClick={onCerrar}>Cerrar</button>
        </div>
      </div>
    </div>
  )
}

const trae = (p: Producto) => (p.contenido !== null && p.base ? `${p.unidad} de ${cantidad(p.contenido)} ${p.base}` : `${p.unidad} · falta cuánto trae`)

const coincide = (nombre: string, partes: readonly string[]) => { const n = normalizar(nombre) ?? ''; return partes.every(w => n.includes(w)) }

function Buscador<T extends { id: string; nombre: string }>({ etiqueta, nombre, lista, detalle, vacio, onElegir }: {
  etiqueta: string; nombre: string; lista: readonly T[]; detalle: (x: T) => string; vacio: (partes: readonly string[]) => string; onElegir: (x: T) => void
}) {
  const [txt, setTxt] = useState('')
  const orden = useMemo(() => {
    const p = parecidos(nombre, lista).map(y => y.x)
    const ya = new Set(p.map(x => x.id))
    return [...p, ...lista.filter(x => !ya.has(x.id)).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es') || a.id.localeCompare(b.id))]
  }, [nombre, lista])
  const partes = (normalizar(txt) ?? '').split(' ').filter(Boolean)
  const ven = orden.filter(x => coincide(x.nombre, partes))
  return (
    <div style={{ marginTop: '0.5rem' }}>
      <input className="lig-campo" style={{ width: '100%' }} aria-label={etiqueta} placeholder={`🔍 ${etiqueta}`} value={txt} onChange={e => setTxt(e.target.value)} />
      {ven.length === 0 && <p className="sal-gris">{vacio(partes)}</p>}
      {ven.slice(0, 40).map(x => (
        <button key={x.id} type="button" className="lig-opcion" onClick={() => onElegir(x)}>{x.nombre} <span className="sal-gris">· {detalle(x)}</span></button>
      ))}
      {ven.length > 40 && <p className="sal-gris">Hay {ven.length}: escribí parte del nombre.</p>}
    </div>
  )
}

/** «1 botella de 330 ml» o «150 ml de la botella» (una copa). Sin saber cuánto trae no se ofrece la unidad entera. */
function TalCual({ p, onOtro, onListo }: { p: Producto; onOtro: () => void; onListo: (d: Decision) => void }) {
  const entera = p.contenido !== null && p.base !== null && !['g', 'litro', 'galon'].includes(p.unidad)
  const unidades: UnidadLinea[] = p.base === 'ml' ? ['ml', 'oz', 'l'] : p.base === 'g' ? ['g', 'kg'] : p.base === 'ud' ? ['ud'] : ['ml', 'oz', 'g', 'ud']
  const [txt, setTxt] = useState('')
  const [unidad, setUnidad] = useState<UnidadLinea>(unidades[0])
  const [area, setArea] = useState<string | null>(areaDe(p))
  const [error, setError] = useState<string | null>(null)
  const usar = (c: number, u: UnidadLinea) => {
    if (!area) { setError('Falta decir de qué área es.'); return }
    onListo({ tipo: 'tal_cual', producto: p, cantidad: c, unidad: u, area: areaDe(p) ? null : area, porciones: 1 })
  }
  return (
    <div style={{ marginTop: '0.5rem', fontSize: '0.85rem' }}>
      <p>Sale de «{p.nombre}» <span className="sal-gris">({trae(p)})</span> <button type="button" className="sal-btn" onClick={onOtro}>Otro producto</button></p>
      {!areaDe(p) && (
        <div role="group" aria-label="Área" className="sal-fila-botones" style={{ marginBottom: '0.6rem' }}>¿De qué área es?
          {AREAS.map(a => <button key={a} type="button" className="sal-chip" aria-pressed={area === a} onClick={() => { setArea(a); setError(null) }}>{AREA_TXT[a]}</button>)}
        </div>
      )}
      {entera && <button type="button" className="sal-btn fuerte" onClick={() => usar(p.contenido!, p.base as 'ml')}>1 {p.unidad === 'ud' ? 'unidad entera' : `${p.unidad} entera`} ({cantidad(p.contenido!)} {p.base})</button>}
      <p style={{ marginBottom: '0.35rem' }}>{entera ? 'O una parte: cada una que se vende lleva' : 'Cada una que se vende lleva'}</p>
      <div className="sal-fila-botones">
        <input className="lig-campo" style={{ width: 100 }} inputMode="decimal" aria-label="Cuánto lleva" value={txt} onChange={e => { setTxt(e.target.value); setError(null) }} />
        <select className="lig-campo" aria-label="Medida" value={unidad} onChange={e => setUnidad(e.target.value as UnidadLinea)}>{unidades.map(u => <option key={u} value={u}>{UNIDAD_TXT[u]}</option>)}</select>
        <button type="button" className="sal-btn" onClick={() => { const n = leerNumero(txt); if (n === null) setError(NUMERO_MAL); else usar(n, unidad) }}>Listo</button>
      </div>
      {error && <p role="alert" className="field-error">{error}</p>}
      {p.contenido === null && <p className="sal-gris">A este producto le falta cuánto trae: se liga igual, pero no va a costear hasta que se complete.</p>}
    </div>
  )
}

function Porciones({ onListo }: { onListo: (n: number) => void }) {
  const [txt, setTxt] = useState('')
  const [error, setError] = useState<string | null>(null)
  return (
    <div style={{ marginTop: '0.5rem', fontSize: '0.85rem' }}>
      <p>Cada uno que se vende, ¿cuántas porciones de la ficha gasta?</p>
      <div className="sal-fila-botones">
        {[[0.5, 'Media'], [1, '1'], [2, '2'], [3, '3']].map(([n, t]) => <button key={n} type="button" className="sal-btn" onClick={() => onListo(n as number)}>{t}</button>)}
        <input className="lig-campo" style={{ width: 90 }} inputMode="decimal" aria-label="Porciones" value={txt} onChange={e => { setTxt(e.target.value); setError(null) }} />
        <button type="button" className="sal-btn" onClick={() => { const n = leerNumero(txt); if (n === null || n > 100) setError('Poné un número de hasta 100: 1,5 o 4.'); else onListo(n) }}>Listo</button>
      </div>
      {error && <p role="alert" className="field-error">{error}</p>}
    </div>
  )
}

function DesdeCuando({ hoy, futuros, d, onListo }: { hoy: string; futuros: readonly Vinculo[]; d: Decision; onListo: (d: Decision) => void }) {
  const [desde, setDesde] = useState(hoy)
  const baja = seDanDeBaja(futuros, desde)
  return (
    <div style={{ marginTop: '0.5rem', fontSize: '0.85rem' }}>
      <p>Pasa a ser: <b>{decisionTexto(d)}</b>. ¿Desde cuándo?</p>
      {futuros.length > 0 && (
        <p role="alert" data-testid="futuros" className="field-error">
          Este código ya tiene un cambio programado: {futuros.map(vinculoTexto).join('; ')}. {baja.length > 0
            ? `Si elegís «Desde siempre» o este día, se da de baja: ${baja.map(vinculoTexto).join('; ')}.`
            : 'Con este día sigue en pie; con «Desde siempre» se da de baja.'}
        </p>
      )}
      <button type="button" className="lig-opcion" onClick={() => onListo({ ...d, desde: null })}>Desde siempre: lo de antes estaba mal</button>
      <div className="sal-fila-botones" style={{ paddingTop: '0.6rem' }}>
        <label>Desde el día <input type="date" className="lig-campo" value={desde} onChange={e => setDesde(e.target.value)} /></label>
        <button type="button" className="sal-btn" disabled={!/^\d{4}-\d{2}-\d{2}$/.test(desde)} onClick={() => onListo({ ...d, desde })}>Desde ese día</button>
      </div>
    </div>
  )
}
