/**
 * InvProductos — «🧮 Líneas y costos» → «Productos»: el catálogo del local, con buscador. El detalle es la ficha (FichaProducto).
 *
 *  · Sale de `inv_costos` (ya filtrado por rol y local en la base): nombre, unidad, categoría, costo vigente (referencia) y último.
 *  · 27-dic: es el ÚNICO catálogo de «Líneas y costos». Los inactivos van al final, detrás de «Ver inactivos (N)»; el buscador los
 *    encuentra igual. Filtros «Solo sin precio» y «Solo sin contenido» (222). Se dibujan 60 y el resto con «Ver todos». Celular:
 *    tarjetas con «Abrir».
 *  · La ficha se abre tocando el nombre o «Abrir»; al volver, el foco cae en ese producto. Al guardar se relee todo (`onHecho`).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { CATEGORIA_TEXTO, costoTexto, UNIDAD_TEXTO, type CostoProducto, type CuentaPl, type ProductoCat, type Unidad } from '../../shared/fe/costos'
import { filtrarProductos } from '../../shared/fe/productosAsociaciones'
import { useAngosto } from './useAngosto'
import FichaProducto from './FichaProducto'

const COSTO_A_MANO = ['owner', 'contador']
/** Cuántos productos se dibujan de entrada (el buscador mira todos). */
const TOPE_LISTA = 60
const ENVUELVE = { minWidth: 0, overflowWrap: 'anywhere' as const }
const nUnidad = (u: string | null | undefined) => (u && u in UNIDAD_TEXTO ? UNIDAD_TEXTO[u as Unidad] : (u ?? ''))

interface Props {
  costos: CostoProducto[]
  /** catálogo activo (de la cola): lo que ofrece el editor */
  productos: ProductoCat[]
  cuentas: CuentaPl[]
  rol: string
  local: (id: string) => string
  /** después de guardar: releer cola, costos y avisos */
  onHecho: () => void
  /** pieza 4: abrir de entrada la ficha de este artículo («Pasar a otro…» desde «Completar contenido») */
  abrir?: string | null
  /** 27-dic: entrar con «Solo sin precio» marcado (desde «Por factura») */
  soloSinPrecio?: boolean
  /** pieza 4: ids de los artículos activos sin contenido (de `inv_contenido_pendientes`); null si el rol no la lee */
  sinContenido?: ReadonlySet<string> | null
  /** ronda 2: la lista de pendientes no se pudo leer: un artículo sin contenido queda «sin comprobar» (sin acciones) */
  contenidoSinComprobar?: boolean
}

export default function InvProductos({ costos, productos, cuentas, rol, local, onHecho, abrir = null, soloSinPrecio = false, sinContenido = null, contenidoSinComprobar = false }: Props) {
  const [q, setQ] = useState('')
  const [abierto, setAbierto] = useState<string | null>(abrir)
  const [soloSin, setSoloSin] = useState(false)
  const [sinPrecio, setSinPrecio] = useState(soloSinPrecio)
  const [verInactivos, setVerInactivos] = useState(false)
  const [verTodos, setVerTodos] = useState(false)
  const angosto = useAngosto()
  const nSinPrecio = costos.filter(p => p.activo && p.sin_precio).length
  const nInactivos = costos.filter(p => !p.activo).length
  // activos primero; un inactivo sale si se pidió verlos o si se busca por su nombre
  const lista = useMemo(() => filtrarProductos([...costos].sort((a, b) => Number(b.activo) - Number(a.activo) || a.nombre.localeCompare(b.nombre) || a.id.localeCompare(b.id))
    .filter(p => (!soloSin || !!sinContenido?.has(p.id)) && (!sinPrecio || (p.activo && p.sin_precio)) && (p.activo || verInactivos || q.trim() !== '')), q),
  [costos, q, soloSin, sinContenido, sinPrecio, verInactivos])
  const visibles = verTodos ? lista : lista.slice(0, TOPE_LISTA)
  const actual = abierto ? costos.find(p => p.id === abierto) ?? null : null

  // al volver de la ficha, el foco y la vista quedan en ese producto (la lista es larga)
  const ultimo = useRef<string | null>(null)
  useEffect(() => {
    if (abierto !== null || !ultimo.current) return
    const b = document.querySelector<HTMLElement>(`[data-fila-producto="${CSS.escape(ultimo.current)}"] .ficha-enlace`)
    ultimo.current = null
    b?.focus({ preventScroll: true })
    b?.scrollIntoView?.({ block: 'center' })
  }, [abierto])
  const enlace = (p: CostoProducto) => <button type="button" className="ficha-enlace" title="Ver la ficha del producto" onClick={() => setAbierto(p.id)}>{p.nombre}{local(p.location_id)}{p.activo ? '' : ' (inactivo)'}</button>

  if (actual) {
    return <FichaProducto key={actual.id} p={actual} catalogo={costos} productos={productos} cuentas={cuentas} rol={rol} local={local}
      pendiente={contenidoSinComprobar ? null : !!sinContenido?.has(actual.id)} volver="Productos" abierta={actual.id === abrir ? 'cambiar' : null}
      onVolver={() => { ultimo.current = actual.id; setAbierto(null) }} onHecho={onHecho} />
  }
  return (
    <div data-bloque="productos">
      <label style={{ fontSize: '0.85rem' }}>Buscar{' '}
        <input aria-label="Buscar producto" type="search" value={q} placeholder="Nombre del producto" onChange={e => setQ(e.target.value)} />
      </label>
      <span style={{ fontSize: '0.8rem', color: 'var(--c-gris)', margin: '0 0.75rem 0 0.5rem' }}>{lista.length} de {costos.length}</span>
      {sinContenido && (
        <label style={{ fontSize: '0.85rem', marginRight: '0.75rem', whiteSpace: 'nowrap', display: 'inline-block' }}>
          <input type="checkbox" checked={soloSin} onChange={e => setSoloSin(e.target.checked)} /> Solo sin contenido ({sinContenido.size})
        </label>
      )}
      {(nSinPrecio > 0 || sinPrecio) && (
        <label style={{ fontSize: '0.85rem', marginRight: '0.75rem', whiteSpace: 'nowrap', display: 'inline-block' }}>
          <input type="checkbox" checked={sinPrecio} onChange={e => setSinPrecio(e.target.checked)} /> Solo sin precio ({nSinPrecio})
        </label>
      )}
      {sinPrecio && (
        <p style={{ fontSize: '0.8rem', color: 'var(--c-gris)', margin: '0.3rem 0' }}>
          No se valorizan en cero: el precio se carga al llegar la primera compra{COSTO_A_MANO.includes(rol) ? ' o a mano, con «Abrir»' : ''}.
        </p>
      )}
      {costos.length === 0 ? <p style={{ opacity: 0.7 }}>Todavía no hay productos en el catálogo: se crean al aceptar las líneas de una factura.</p>
        : lista.length === 0 ? <p style={{ opacity: 0.7 }}>{q.trim() ? `Ningún producto con «${q}».` : 'Ningún producto para mostrar.'}</p> : angosto ? (
          <div data-bloque="productos-tarjetas" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '0.5rem' }}>
            {visibles.map(p => (
              <div key={p.id} data-fila-producto={p.id} className="cd-prov-card"
                style={{ padding: '0.5rem 0.75rem', fontSize: '0.85rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', ...(p.activo ? {} : { opacity: 0.6 }) }}>
                <div style={ENVUELVE}>
                  <strong>{enlace(p)}</strong>
                  <div style={{ fontSize: '0.75rem', color: 'var(--c-gris)' }}>{nUnidad(p.unidad)} · {CATEGORIA_TEXTO[p.categoria as keyof typeof CATEGORIA_TEXTO] ?? p.categoria}</div>
                  <div>{p.sin_precio ? <span style={{ color: 'var(--c-laca)' }}>sin precio</span> : costoTexto(p.referencia)} · último {p.ultimo === null ? '—' : costoTexto(p.ultimo)}</div>
                </div>
                <button className="tips-btn-ghost" style={{ flexShrink: 0 }} aria-label={`Abrir ${p.nombre}`} onClick={() => setAbierto(p.id)}>Abrir</button>
              </div>
            ))}
          </div>
        ) : (
          <div className="vt-tbl-wrap"><table className="vt-tbl" aria-label="Productos del catálogo">
            <thead><tr><th>Producto</th><th>Unidad</th><th>Categoría</th><th className="r">Costo vigente</th><th className="r">Último</th><th></th></tr></thead>
            <tbody>{visibles.map(p => (
              <tr key={p.id} data-fila-producto={p.id} style={p.activo ? undefined : { opacity: 0.5 }}>
                <td style={ENVUELVE}>{enlace(p)}</td>
                <td>{nUnidad(p.unidad)}</td>
                <td>{CATEGORIA_TEXTO[p.categoria as keyof typeof CATEGORIA_TEXTO] ?? p.categoria}</td>
                <td className="r">{p.sin_precio ? <span style={{ color: 'var(--c-laca)' }}>sin precio</span> : costoTexto(p.referencia)}</td>
                <td className="r">{p.ultimo === null ? '—' : costoTexto(p.ultimo)}</td>
                <td><button className="tips-btn-ghost" onClick={() => setAbierto(p.id)}>Abrir</button></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.6rem' }}>
        {lista.length > visibles.length && (
          <button className="tips-btn-ghost" onClick={() => setVerTodos(true)}>Ver todos ({lista.length})</button>
        )}
        {nInactivos > 0 && (
          <button type="button" role="switch" aria-checked={verInactivos} data-interruptor="ver-inactivos" className="tips-btn-ghost" onClick={() => setVerInactivos(v => !v)}>
            {verInactivos ? `Ocultar inactivos (${nInactivos})` : `Ver inactivos (${nInactivos})`}
          </button>
        )}
      </div>
    </div>
  )
}

