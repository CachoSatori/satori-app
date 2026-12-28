// La ficha abierta desde una pantalla que no tiene el catálogo a mano («Ver conteos»: Stock y Consumo). Lee costos, cuentas y qué
// falta completar con las mismas llamadas de «Líneas y costos», una sola vez por apertura. El rol y el local los decide la base.
import { useCallback, useEffect, useState } from 'react'
import { getContenidoPendientes, getCostos } from '../../shared/api/invCompras'
import { getCuentasActivas } from '../../shared/api/feServicios'
import type { CostoProducto, CuentaPl } from '../../shared/fe/costos'
import { Boton, ErrorLectura } from '../../shared/ui/estandar'
import FichaProducto from './FichaProducto'

interface Datos { costos: CostoProducto[]; cuentas: CuentaPl[]; sinContenido: ReadonlySet<string> | null }
export default function FichaSuelta({ id, rol, onVolver }: { id: string; rol: string; onVolver: () => void }) {
  const [d, setD] = useState<Datos | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [vez, setVez] = useState(0)
  useEffect(() => {
    let vivo = true
    void Promise.all([getCostos(null), getCuentasActivas(), getContenidoPendientes(null)]).then(([k, c, pc]) => {
      if (!vivo) return
      if (!k.ok) { setError(k.error); return }
      setError(null)
      setD({ costos: k.data.productos, cuentas: c.ok ? c.data.map(x => ({ ...x, tipo: '', finance_account_id: null })) : [],
        sinContenido: pc.ok ? new Set(pc.data.productos.map(x => x.id)) : null })
    })
    return () => { vivo = false }
  }, [vez])
  const releer = useCallback(() => setVez(v => v + 1), [])
  const p = d?.costos.find(x => x.id === id)
  if (p && d) {
    return <FichaProducto p={p} catalogo={d.costos} productos={d.costos.filter(x => x.activo)} cuentas={d.cuentas} rol={rol} local={() => ''}
      pendiente={d.sinContenido ? d.sinContenido.has(id) : null} onVolver={onVolver} onHecho={releer} />
  }
  return (
    <div className="est ficha">
      <Boton variante="texto" onClick={onVolver}>‹ Volver</Boton>
      {error ? <ErrorLectura titulo={error} onReintentar={releer} /> : d ? <p className="est-nota" role="alert">Este producto no está en el catálogo que podés ver.</p>
        : <p className="est-nota" role="status">Leyendo la ficha…</p>}
    </div>
  )
}
