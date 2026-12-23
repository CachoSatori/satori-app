/** Una fila de «Ligar ingredientes» (§2.5): el ingrediente, con qué producto, cuánto se aprovecha y, si hace falta, el dato. */
import { useState } from 'react'
import {
  aprovechaActual, avisoRaro, buscarNombre, comoSeCompra, comprasTexto, datoActual, datoQueFalta, eco, elegido, NOMBRE_AREA, numero,
  revisar, textoPregunta, unidadDato,
  type AreaPregunta, type Edicion, type FilaIngrediente, type Producto, type ProductoElegido, type TipoPregunta,
} from './ingredientesLogica'

const RAPIDOS = ['100', '90', '80', '75', '70', '60']
const NOMBRE_TIPO: Record<TipoPregunta, string> = { con_que_producto: 'con qué lo hacen', peso_litro: 'cuánto pesa 1 litro', peso_unidad: 'cuánto pesa 1 unidad', ml_unidad: 'cuántos ml tiene 1 unidad' }
const BASE_TXT = { g: 'gramos', ml: 'mililitros', ud: 'unidades' } as const

export default function FilaLigar({ f, e, productos, lista, marcada, puedeAprovecha, ocupado, sinSenal, onMarcar, onEditar, onPreguntar, onRetirar, onCancelar }: {
  f: FilaIngrediente; e: Edicion | null; productos: ReadonlyMap<string, Producto>; lista: readonly Producto[]
  marcada: boolean; puedeAprovecha: boolean; ocupado: boolean; sinSenal: boolean
  onMarcar: (si: boolean) => void
  /** `marca`: true = además marcarla; false = desmarcarla; sin él, queda como estaba (salvo que el número no sirva). */
  onEditar: (e: Edicion, marca?: boolean) => void
  onPreguntar: (area: AreaPregunta, tipo: TipoPregunta, producto: string | null) => void
  onRetirar: (id: string) => void
  /** Un ya ligado que se está cambiando: volver a dejarlo como estaba. */
  onCancelar?: () => void
}) {
  const { ing } = f
  const [otro, setOtro] = useState(false)
  const [busca, setBusca] = useState('')
  const r = revisar(ing, e, productos)
  const base: Edicion = e ?? { destino: 'producto', productos: [], sugerencia: 'manual', preguntaId: null, desde: null }
  const elegidos = base.destino === 'producto' ? base.productos : []
  const noSeCompra = base.destino === 'no_se_compra'
  const poner = (p: ProductoElegido) => onEditar({ ...base, productos: base.productos.map(x => (x.id === p.id ? p : x)) })
  /** Suma o saca un producto. Lo propuesto deja de ser «mismo nombre»: ahora lo eligió la persona. */
  function alternar(id: string) {
    const esta = elegidos.some(x => x.id === id)
    const antes = f.propuesta?.productos.find(x => x.id === id)
    const ps = esta ? elegidos.filter(x => x.id !== id) : [...elegidos, antes ?? elegido(id)]
    const sugerencia = base.sugerencia === 'varios' || base.sugerencia === 'jefe' ? base.sugerencia : 'manual'
    onEditar({ ...base, destino: 'producto', productos: ps, sugerencia }, ps.length === 0 ? false : undefined)
  }
  const varios = f.seccion === 'varios' || otro || elegidos.length > 1 || f.candidatos.length > 1 || f.candidatos.length < elegidos.length
  const opciones = varios ? [...new Set([...f.candidatos, ...elegidos.map(x => x.id)])] : elegidos.map(x => x.id)
  const preguntas = (tipo: TipoPregunta, producto: string | null, verbo: string) => {
    if (f.pendientes.some(q => q.tipo === tipo && q.productoId === producto)) return null
    return f.ing.areas.map(a => (
      <button key={a + tipo} type="button" className="ing-btn" disabled={ocupado || sinSenal} onClick={() => onPreguntar(a, tipo, producto)}>
        {verbo} el jefe{ing.areas.length > 1 ? ` de ${NOMBRE_AREA[a]}` : ''}
      </button>
    ))
  }
  const hallados = buscarNombre(lista, busca, 8)
  const listo = r.ok && !marcada

  return (
    <li className={`ing-fila${marcada ? ' marcada' : ''}`} data-testid="ing-fila" data-insumo={ing.id}>
      <label className="ing-marca">
        <input type="checkbox" aria-label={`Marcar ${ing.nombre}`} checked={marcada} disabled={ocupado || (!r.ok && !marcada)} onChange={x => onMarcar(x.target.checked)} />
      </label>
      <div className="ing-cuerpo">
        <div className="ing-nombre">
          <b>{ing.nombre}</b> <span className="ing-gris">({ing.base})</span>
          <span className="ing-gris"> · {ing.fichas === 1 ? '1 ficha' : `${ing.fichas} fichas`}{ing.frena !== null && <> · frena {numero(ing.frena * 100, 1)} % de la venta</>}</span>
        </div>
        {f.dijo && <div className="ing-dijo" data-testid="ing-dijo">{f.dijo}</div>}
        {f.pendientes.map(q => (
          <div key={q.id} className="ing-espera" data-testid="ing-espera">
            <span>Se le preguntó al jefe de {NOMBRE_AREA[q.area]} {NOMBRE_TIPO[q.tipo]}{q.productoId && productos.get(q.productoId) ? ` de «${productos.get(q.productoId)!.nombre}»` : ''}. Falta que conteste.</span>
            <button type="button" className="ing-btn" disabled={ocupado || sinSenal} onClick={() => onRetirar(q.id)}>Retirar la pregunta</button>
          </div>
        ))}

        {noSeCompra && <div className="ing-elegido">No se compra (como el agua o el hielo): cuesta cero por decisión.</div>}
        {!noSeCompra && opciones.map(id => {
          const p = productos.get(id)
          const x = elegidos.find(y => y.id === id)
          if (!p) return <p key={id} className="field-error">El producto que tenía ya no está activo: elegí otro. <button type="button" className="ing-btn" disabled={ocupado} onClick={() => alternar(id)}>Sacarlo</button></p>
          return (
            <div key={id} className="ing-producto" data-testid="ing-producto">
              {varios ? (
                <label className="ing-opcion"><input type="checkbox" aria-label={`${p.nombre} para ${ing.nombre}`} checked={!!x} disabled={ocupado} onChange={() => alternar(id)} /><DeQue p={p} /></label>
              ) : <div className="ing-opcion">→ <DeQue p={p} /></div>}
              {x && <Detalle ing={ing} p={p} x={x} puedeAprovecha={puedeAprovecha} ocupado={ocupado} onCambio={poner}
                preguntar={(t, prod) => preguntas(t, prod, t === 'ml_unidad' ? 'Que lo mida' : 'Que lo pese')} />}
            </div>
          )
        })}

        {!noSeCompra && (otro || (elegidos.length === 0 && f.candidatos.length === 0)) && (
          <div className="ing-buscador">
            <input type="search" className="ing-campo" aria-label={`Buscar producto para ${ing.nombre}`} placeholder="Buscar producto…" value={busca} disabled={ocupado} onChange={x => setBusca(x.target.value)} />
            {busca.trim() !== '' && hallados.length === 0 && <p className="ing-nota">No hay ningún producto activo con ese nombre.</p>}
            {hallados.filter(p => !opciones.includes(p.id)).map(p => (
              <button key={p.id} type="button" className="ing-btn ing-hallado" disabled={ocupado} onClick={() => { alternar(p.id); setBusca('') }}><DeQue p={p} /></button>
            ))}
          </div>
        )}

        {!r.ok && r.error && marcada && <p className="field-error" role="alert">{r.error}</p>}
        <div className="ing-botones">
          {listo && (elegidos.length > 0 || noSeCompra) && (
            <button type="button" className="ing-btn si" disabled={ocupado} onClick={() => onMarcar(true)}>{f.seccion === 'parece' ? 'Sí' : 'Listo'}</button>
          )}
          {!otro && !noSeCompra && opciones.length > 0 && <button type="button" className="ing-btn" disabled={ocupado} onClick={() => setOtro(true)}>Otro…</button>}
          {!noSeCompra && preguntas('con_que_producto', null, 'Que lo diga')}
          {!noSeCompra ? (
            <button type="button" className="ing-btn" disabled={ocupado} onClick={() => onEditar({ ...base, destino: 'no_se_compra', productos: [], sugerencia: 'manual', preguntaId: null }, true)}>No se compra: agua, hielo</button>
          ) : (
            <button type="button" className="ing-btn" disabled={ocupado} onClick={() => onEditar({ ...(f.propuesta?.destino === 'producto' ? f.propuesta : base), destino: 'producto' }, false)}>Sí se compra</button>
          )}
          {onCancelar && <button type="button" className="ing-btn" disabled={ocupado} onClick={onCancelar}>Dejarlo como estaba</button>}
        </div>
      </div>
    </li>
  )
}

const DeQue = ({ p }: { p: Producto }) => (
  <span><b>{p.nombre}</b><span className="ing-gris"> · {comoSeCompra(p)}{p.compras !== null && ` · ${comprasTexto(p.compras)}`}</span></span>
)

function Detalle({ ing, p, x, puedeAprovecha, ocupado, onCambio, preguntar }: {
  ing: FilaIngrediente['ing']; p: Producto; x: ProductoElegido; puedeAprovecha: boolean; ocupado: boolean
  onCambio: (x: ProductoElegido) => void; preguntar: (t: TipoPregunta, producto: string) => React.ReactNode
}) {
  const [abierto, setAbierto] = useState(false)
  const tipo = datoQueFalta(ing.base, p.base)
  const a = aprovechaActual(x)
  const d = tipo ? datoActual(ing, p, x) : null
  const raro = tipo && d?.ok ? avisoRaro(tipo, d.valor) : null
  const queda = a.ok ? eco(ing, p, d?.ok ? d.valor : null, a.valor) : null
  const visto = x.dato ?? (d?.ok ? numero(d.valor, 6) : '')
  return (
    <div className="ing-detalle">
      {(!p.base || p.contenido === null) && (
        <p className="ing-falta">A este producto le falta el contenido en el catálogo (Inventario → «🧮 Líneas y costos» → «Productos»). Se puede ligar igual; no va a tener costo hasta cargarlo.</p>
      )}
      {tipo && (
        <div className="ing-dato">
          <span className="ing-gris">La ficha lo mide en {BASE_TXT[ing.base]} y el producto se cuenta en {BASE_TXT[p.base!]}.</span>
          <label className="ing-pregunta">{textoPregunta(tipo, p.nombre)}
            <span className="ing-numero">
              <input className="ing-campo" inputMode="decimal" autoComplete="off" maxLength={12} value={visto} disabled={ocupado}
                onChange={ev => onCambio({ ...x, dato: ev.target.value, datoDelJefe: false })} /> {unidadDato(tipo)}
            </span>
          </label>
          {d && !d.ok && !d.vacio && <p className="field-error" role="alert">{d.error}</p>}
          {d && !d.ok && d.vacio && <p className="ing-falta" data-testid="ing-falta-dato">Sin este dato se liga igual y queda «falta un dato»: todavía no va a tener costo.</p>}
          {raro && <p className="ing-falta" role="alert" data-testid="ing-raro">{raro} Si está bien, marcalo.</p>}
          {!(d?.ok) && <div className="ing-botones">{preguntar(tipo, p.id)}</div>}
        </div>
      )}
      {!puedeAprovecha ? <p className="ing-gris" data-testid="aprovecha-gris">Se aprovecha {numero(x.aprovechaAntes)} % · lo carga el contador</p>
        : !abierto ? <button type="button" className="ing-btn" disabled={ocupado} onClick={() => setAbierto(true)}>Se aprovecha {a.ok ? `${numero(a.valor)} %` : '—'} ✎</button>
          : (
            <div className="ing-aprovecha" role="group" aria-label={`Se aprovecha de ${p.nombre}`}>
              <span>De 1 {p.base === 'ml' ? 'litro' : p.base === 'ud' ? 'unidad' : 'kilo'} comprad{p.base === 'ud' ? 'a' : 'o'}, ¿cuánto llega al plato ya limpio?</span>
              <div className="ing-botones">
                {RAPIDOS.map(v => <button key={v} type="button" className={`ing-chip${a.ok && a.valor === Number(v) ? ' activo' : ''}`} aria-pressed={a.ok && a.valor === Number(v)} disabled={ocupado} onClick={() => onCambio({ ...x, aprovecha: v })}>{v} %</button>)}
                <label className="ing-numero">otro <input className="ing-campo" inputMode="decimal" autoComplete="off" maxLength={6} aria-label={`Otro porcentaje de ${p.nombre}`} disabled={ocupado}
                  value={x.aprovecha !== null && !(RAPIDOS.includes(x.aprovecha)) ? x.aprovecha : ''} onChange={ev => onCambio({ ...x, aprovecha: ev.target.value })} /> %</label>
              </div>
              {!a.ok && <p className="field-error" role="alert">{a.error}</p>}
            </div>
          )}
      {queda && (tipo || (a.ok && a.valor !== 100)) && <p className="ing-eco" data-testid="ing-eco">{queda}</p>}
    </div>
  )
}
