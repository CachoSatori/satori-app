// «¿Qué producto es?»: los que más se parecen, a un toque, y un buscador (28-dic). Reemplaza la lista de todo el catálogo: con 440
// productos no se podía encontrar uno en el celular.
import { useState } from 'react'
import { costoTexto, type CostoProducto, type ProductoCat } from '../../shared/fe/costos'
import { cantidadTexto, unaUnidad } from '../../shared/fe/fichaProducto'
import { filtrarProductos } from '../../shared/fe/productosAsociaciones'
import './ficha.css'

/** Cuántos resultados se muestran; con más, se pide otra palabra. */
const TOPE = 8
/** Lo que distingue a dos de nombre parecido: cómo se cuenta, cuánto trae, a cuánto y a quién fue la última compra. */
function rasgos(p: ProductoCat, c: CostoProducto | undefined): string {
  const [base, trae] = [p.unidad_base ?? c?.unidad_base, p.contenido_base ?? c?.contenido_base]
  return [`por ${unaUnidad(p.unidad)}`, base && trae && base !== p.unidad ? `trae ${cantidadTexto(trae)} ${base}` : null,
    c && c.ultimo !== null ? costoTexto(c.ultimo) : c ? 'sin compras que cuenten' : null, c?.ultimo_proveedor].filter(Boolean).join(' · ')
}

export default function ElegirProducto({ nombre, productos, parecidos, elegido, costos = [], onElegir }: {
  /** la línea, para el nombre accesible */
  nombre: string
  productos: readonly ProductoCat[]
  parecidos: readonly ProductoCat[]
  elegido: ProductoCat | null
  costos?: readonly CostoProducto[]
  onElegir: (p: ProductoCat) => void
}) {
  const [q, setQ] = useState('')
  const hallados = q.trim() ? filtrarProductos(productos, q) : []
  // lo elegido con el buscador queda a la vista entre los parecidos
  const chips = elegido && !parecidos.some(p => p.id === elegido.id) ? [elegido, ...parecidos] : parecidos
  const opcion = (p: ProductoCat) => (
    <button key={p.id} type="button" className="elegir-op" data-producto={p.id} aria-pressed={elegido?.id === p.id} onClick={() => { onElegir(p); setQ('') }}>{p.nombre}<small>{rasgos(p, costos.find(c => c.id === p.id))}</small></button>
  )
  return (
    <div className="elegir" role="group" aria-label={`Producto para ${nombre}`}>
      <strong>¿Qué producto es?</strong>
      {chips.length > 0 && <div className="elegir-ops" data-bloque="parecidos">{chips.map(opcion)}</div>}
      <input type="search" aria-label={`Buscar producto para ${nombre}`} placeholder={chips.length ? 'Buscar otro' : 'Buscar por nombre'} value={q} onChange={e => setQ(e.target.value)} />
      {q.trim() !== '' && (
        <div className="elegir-ops" data-bloque="hallados">
          {hallados.slice(0, TOPE).map(opcion)}
          {hallados.length === 0 && <span role="status">Ningún producto con «{q}».</span>}
          {hallados.length > TOPE && <span role="status">y {hallados.length - TOPE} más: escribí otra palabra.</span>}
        </div>
      )}
    </div>
  )
}
