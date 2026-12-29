/**
 * Una línea (§2.5): el ingrediente, con qué producto, cuánto se aprovecha y, si hace falta, el dato. Con una propuesta, el único
 * botón fuerte es «Sí»; cambiar el producto y «No se compra» van al lado, sin borde, y lo menos usado, en «Más…».
 */
import { useState } from 'react'
import {
  aprovechaActual, avisoAprovecha, avisoRaro, buscarNombre, comoSeCompra, comprasTexto, datoActual, datoQueFalta, eco, elegidoCon, llevaSi, NOMBRE_AREA, numero,
  revisar, textoPregunta, unidadDato,
  type AreaPregunta, type Edicion, type FilaIngrediente, type Producto, type ProductoElegido, type TipoPregunta,
} from './ingredientesLogica'

const RAPIDOS = ['100', '90', '80', '75', '70', '60']
const NOMBRE_TIPO: Record<TipoPregunta, string> = { con_que_producto: 'con qué lo hacen', peso_litro: 'cuánto pesa 1 litro', peso_unidad: 'cuánto pesa 1 unidad', ml_unidad: 'cuántos ml tiene 1 unidad' }
const BASE_TXT = { g: 'gramos', ml: 'mililitros', ud: 'unidades' } as const

export default function FilaLigar({ f, e, cambio, enDuda, mandando, enEspera, productos, lista, puedeAprovecha, ocupado, sinSenal, sinSi, onConfirmar, onEditar, onPreguntar, onRetirar, onCancelar }: {
  f: FilaIngrediente; e: Edicion | null; productos: ReadonlyMap<string, Producto>; lista: readonly Producto[]
  /** Nadie la tocó y la sugerencia cambió al releer. */
  cambio: boolean
  /** Se mandó y todavía no se sabe si entró: no se toca. */
  enDuda: boolean
  /** Es la que se está guardando ahora. */
  mandando: boolean
  /** Ya se tocó: sale cuando termina la que se está guardando. */
  enEspera: boolean
  puedeAprovecha: boolean; ocupado: boolean; sinSenal: boolean; /** No se puede tocar el «Sí» (sin señal, o hay un envío en duda). */ sinSi: boolean
  /** Guarda lo que se ve en la línea. */
  onConfirmar: () => void
  onEditar: (e: Edicion) => void
  onPreguntar: (area: AreaPregunta, tipo: TipoPregunta, producto: string | null) => void
  onRetirar: (id: string) => void
  /** Uno ya confirmado que se está cambiando: volver a dejarlo como estaba. */
  onCancelar?: () => void
}) {
  const { ing } = f
  // «Otro…» cambia el producto; «Sumar otro» es para cuando lo hacen con varios
  const [buscando, setBuscando] = useState<'cambiar' | 'sumar' | null>(null)
  const [busca, setBusca] = useState('')
  const [mas, setMas] = useState(false)
  const r = revisar(ing, e, productos)
  const base: Edicion = e ?? { destino: 'producto', productos: [], sugerencia: 'manual', preguntaId: null, desde: null }
  const elegidos = base.destino === 'producto' ? base.productos : []
  const noSeCompra = base.destino === 'no_se_compra'
  const poner = (p: ProductoElegido) => onEditar({ ...base, productos: base.productos.map(x => (x.id === p.id ? p : x)) })
  const nuevo = (id: string) => f.propuesta?.productos.find(x => x.id === id) ?? elegidoCon(ing, productos.get(id)!, f.revisados)
  const conProductos = (ps: ProductoElegido[]) => onEditar({ ...base, destino: 'producto', productos: ps })
  /** Las casillas suman o sacan, porque ahí se ven todos los elegidos. */
  const alternar = (id: string) => conProductos(elegidos.some(x => x.id === id) ? elegidos.filter(x => x.id !== id) : [...elegidos, nuevo(id)])
  function traer(id: string) {
    conProductos(buscando === 'sumar' ? [...elegidos, nuevo(id)] : [nuevo(id)])
    setBusca(''); setBuscando(null)
  }
  const varios = f.seccion === 'varios' || elegidos.length > 1 || f.candidatos.length > 1
  // el jefe contestó y lo que se ve es otra cosa: se dice qué dijo y se puede volver a eso
  const delJefe = f.propuesta?.sugerencia === 'jefe' && base.sugerencia !== 'jefe' ? f.propuesta : null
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
  const lleva = llevaSi(f, e)
  const boton = enDuda || buscando ? null : lleva   // buscando otro, un «Sí» guardaría el que se está por cambiar
  const nombres = elegidos.map(x => productos.get(x.id)?.nombre ?? '').join(' y ')
  // «Falta un dato para convertir» junta los del mismo nombre con los que solo se parecen: a estos hay que mirarlos
  const parecido = boton === 'si' && f.seccion === 'dato' && base.sugerencia === 'se_parece'
  const textoBoton = mandando ? 'Guardando…' : enEspera ? 'En espera…' : r.raro ? (boton === 'si' ? 'Sí, está bien así' : 'Confirmar así') : parecido ? 'Sí, es ese' : boton === 'si' ? 'Sí' : 'Confirmar'
  // con algo para guardar, lo demás no compite con el botón (y la línea no cambia de alto al pasar de «Sí» a «Confirmar»)
  const todas = lleva === null || mas
  // lo que no sirve ya lo dice cada producto al lado de su número; acá, solo lo que no dijo nadie
  const yaDicho = elegidos.some(x => {
    const p = productos.get(x.id)
    if (!p || !aprovechaActual(x).ok) return true
    const d = datoQueFalta(ing.base, p.base) ? datoActual(ing, p, x) : null
    return !!d && !d.ok && !d.vacio
  })

  return (
    <li className="ing-fila" data-testid="ing-fila" data-insumo={ing.id} data-linea={ing.id}>
      <div className="ing-cuerpo">
        <div className="ing-nombre">
          <b>{ing.nombre}</b> <span className="ing-gris">({ing.base})</span>
          <span className="ing-gris"> · {ing.fichas === 1 ? '1 ficha' : `${ing.fichas} fichas`}{ing.frena !== null && <> · frena {numero(ing.frena * 100, 1)} % de la venta</>}</span>
        </div>
        {f.dijo && (
          <div className="ing-dijo" data-testid="ing-dijo">{f.dijo}{delJefe && (
            <>: {delJefe.productos.map(x => `${productos.get(x.id)?.nombre ?? ''}${x.datoDelJefe && x.dato ? ` (${x.dato})` : ''}`).join(' + ')}. Elegiste otra cosa.{' '}
              <button type="button" className="ing-btn" disabled={ocupado} onClick={() => onEditar(delJefe)}>Usar lo que dijo</button></>
          )}</div>
        )}
        {cambio && <div className="ing-falta" data-testid="ing-cambio">La sugerencia cambió al releer la lista: mirala antes de tocar «Sí».</div>}
        {f.pendientes.map(q => (
          <div key={q.id} className="ing-espera" data-testid="ing-espera">
            <span>Se le preguntó al jefe de {NOMBRE_AREA[q.area]} {NOMBRE_TIPO[q.tipo]}{q.productoId && productos.get(q.productoId) ? ` de «${productos.get(q.productoId)!.nombre}»` : ''}. Falta que conteste.</span>
            <button type="button" className="ing-btn" disabled={ocupado || sinSenal} onClick={() => onRetirar(q.id)}>Retirar la pregunta</button>
          </div>
        ))}

        {noSeCompra && <div className="ing-elegido">No se compra (como el agua o el hielo): cuesta cero por decisión.</div>}
        {parecido && <div className="ing-falta" data-testid="ing-parecido">El nombre se parece, no es el mismo: fijate si es ese producto.</div>}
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

        {!noSeCompra && (buscando || (elegidos.length === 0 && f.candidatos.length === 0)) && (
          <div className="ing-buscador">
            <input type="search" className="ing-campo" aria-label={`Buscar producto para ${ing.nombre}`} placeholder={buscando === 'sumar' ? 'Buscar el que se suma…' : 'Buscar producto…'} value={busca} disabled={ocupado} onChange={x => setBusca(x.target.value)} />
            {busca.trim() !== '' && hallados.length === 0 && <p className="ing-nota">No hay ningún producto activo con ese nombre.</p>}
            {hallados.filter(p => !elegidos.some(x => x.id === p.id)).map(p => (
              <button key={p.id} type="button" className="ing-btn ing-hallado" disabled={ocupado} onClick={() => traer(p.id)}><DeQue p={p} /></button>
            ))}
          </div>
        )}

        {!r.ok && r.error && elegidos.length > 0 && !yaDicho && <p className="field-error" role="alert">{r.error}</p>}
        <div className="ing-botones">
          {enDuda && <span className="ing-si ing-fija" data-testid="ing-fija">Mandado: falta saber si entró</span>}
          {boton && (
            <button type="button" className={`ing-btn ${parecido ? 'si' : 'fuerte'} ing-si`} data-testid="ing-si" disabled={ocupado || sinSi || !r.ok} onClick={onConfirmar}
              aria-label={mandando || enEspera ? undefined : `${textoBoton}: ${ing.nombre} ${noSeCompra ? 'no se compra' : `se hace con ${nombres}`}`}>{textoBoton}</button>
          )}
          {!buscando && !noSeCompra && opciones.length > 0 && <button type="button" className="ing-btn quieto" disabled={ocupado} onClick={() => setBuscando('cambiar')}>Otro producto…</button>}
          {noSeCompra
            ? <button type="button" className="ing-btn quieto" disabled={ocupado} onClick={() => onEditar({ ...(f.propuesta?.destino === 'producto' ? f.propuesta : base), destino: 'producto' })}>Volver: se compra</button>
            : <button type="button" className="ing-btn quieto" disabled={ocupado} onClick={() => onEditar({ ...base, destino: 'no_se_compra', productos: [] })}>No se compra</button>}
          {!todas && !noSeCompra && <button type="button" className="ing-btn quieto" aria-expanded={false} disabled={ocupado} onClick={() => setMas(true)}>Más…</button>}
          {todas && !buscando && !noSeCompra && elegidos.length > 0 && elegidos.length < 10 && <button type="button" className="ing-btn quieto" disabled={ocupado} onClick={() => setBuscando('sumar')}>+ Sumar otro producto</button>}
          {buscando && <button type="button" className="ing-btn quieto" disabled={ocupado} onClick={() => { setBuscando(null); setBusca('') }}>No buscar</button>}
          {todas && !noSeCompra && preguntas('con_que_producto', null, 'Que lo diga')}
          {onCancelar && <button type="button" className="ing-btn quieto" disabled={ocupado} onClick={onCancelar}>Dejarlo como estaba</button>}
        </div>
      </div>
    </li>
  )
}

const DeQue = ({ p }: { p: Producto }) => (
  <span><b>{p.nombre}</b><span className="ing-gris"> · {comoSeCompra(p)} · {comprasTexto(p.compras)}</span></span>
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
  const poco = x.aprovecha !== null && a.ok ? avisoAprovecha(a.valor) : null
  const supuesto = x.aprovecha === null && x.aprovechaSupuesto
  const cuanto = supuesto ? '100 %, o el último que se revisó' : a.ok ? `${numero(a.valor)} %` : '—'
  const queda = a.ok ? eco(ing, p, d?.ok ? d.valor : null, a.valor, supuesto) : null
  const visto = x.dato ?? (d?.ok ? numero(d.valor, 6) : '')
  return (
    <div className="ing-detalle">
      {(!p.base || p.contenido === null) && (
        <p className="ing-falta">A este producto le falta el contenido en el catálogo (Inventario → «🧮 Líneas y costos» → «Productos»). Se puede confirmar igual; no va a tener costo hasta cargarlo.</p>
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
          {d && !d.ok && d.vacio && <p className="ing-falta" data-testid="ing-falta-dato">Sin este dato se confirma igual y queda «falta un dato»: todavía no va a tener costo.</p>}
          {raro && <p className="ing-falta" role="alert" data-testid="ing-raro">{raro} </p>}
          {!(d?.ok) && <div className="ing-botones">{preguntar(tipo, p.id)}</div>}
        </div>
      )}
      {!puedeAprovecha ? <p className="ing-gris" data-testid="aprovecha-gris">Se aprovecha {cuanto} · lo carga el contador</p>
        : !abierto ? <button type="button" className="ing-btn quieto" disabled={ocupado} onClick={() => setAbierto(true)}>Se aprovecha {cuanto} ✎</button>
          : (
            <div className="ing-aprovecha" role="group" aria-label={`Se aprovecha de ${p.nombre}`}>
              <span>De 1 {p.base === 'ml' ? 'litro' : p.base === 'ud' ? 'unidad' : 'kilo'} comprad{p.base === 'ud' ? 'a' : 'o'}, ¿cuánto llega al plato ya limpio?</span>
              <div className="ing-botones">
                {RAPIDOS.map(v => <button key={v} type="button" className={`ing-chip${!supuesto && a.ok && a.valor === Number(v) ? ' activo' : ''}`} aria-pressed={!supuesto && a.ok && a.valor === Number(v)} disabled={ocupado} onClick={() => onCambio({ ...x, aprovecha: v })}>{v} %</button>)}
                <label className="ing-numero">otro <input className="ing-campo" inputMode="decimal" autoComplete="off" maxLength={6} aria-label={`Otro porcentaje de ${p.nombre}`} disabled={ocupado}
                  value={x.aprovecha !== null && !(RAPIDOS.includes(x.aprovecha)) ? x.aprovecha : ''} onChange={ev => onCambio({ ...x, aprovecha: ev.target.value })} /> %</label>
              </div>
              {!a.ok && <p className="field-error" role="alert">{a.error}</p>}
              {poco && (
                <div className="ing-botones" data-testid="ing-poco">
                  <span className="ing-falta" role="alert">{poco.texto}</span>
                  {poco.quiso && <button type="button" className="ing-btn si" disabled={ocupado} onClick={() => onCambio({ ...x, aprovecha: poco.quiso })}>Poner {poco.quiso} %</button>}
                </div>
              )}
            </div>
          )}
      {queda && (tipo || (a.ok && a.valor !== 100)) && <p className="ing-eco" data-testid="ing-eco">{queda}</p>}
    </div>
  )
}
