// «Qué pedir hoy», lo primero de Proveedores (28-dic). Elige el local (Santa Teresa primero; el manager, el suyo) y muestra la
// lista de la 310. `?pedir=<proveedor>` abre un pedido y `?local=<id>` su local: así «atrás» del teléfono vuelve a la lista y el
// Inicio llega al local que corresponde. Solo owner, contador y manager (`vePedidos`); el cajero ni la carga.
import { useCallback, useEffect, useState } from 'react'
import { ErrorLectura } from '../../shared/ui/estandar'
import { misLocales, stockLeer, type LocalVisible } from '../../shared/api/invConteo'
import { localPorDefecto, ordenarLocales } from '../../shared/utils/ordenLocales'
import { todayCR } from '../../shared/utils'
import { AREAS } from '../inventario/conteo/conteoLogica'
import { QuePedir } from '../inventario/conteo/QuePedir'
import type { UltimoConteo } from '../inventario/conteo/quePedirLogica'
import '../inventario/conteo/conteo.css'

/** El último conteo de cada producto del local, de las dos áreas. null si alguna no se pudo leer: no se muestra a medias. */
async function ultimoConteo(local: string): Promise<ReadonlyMap<string, UltimoConteo> | null> {
  const areas = await Promise.all(AREAS.map(a => stockLeer(local, a, todayCR())))
  const m = new Map<string, UltimoConteo>()
  for (const r of areas) {
    if (!r.ok) return null
    for (const f of r.data.productos) {
      const compartido = f.compartido || m.has(f.producto_id)
      m.set(f.producto_id, { cantidad: f.conteo, fecha: f.ancla, compartido })
    }
  }
  return m
}

export default function QuePedirHoy({ usuario, local: pedido, proveedor, ir }: {
  usuario: string; local: string | null; proveedor: string | null; ir: (local: string | null, proveedor: string | null) => void
}) {
  const [locales, setLocales] = useState<LocalVisible[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [vuelta, setVuelta] = useState(0)
  useEffect(() => {
    let vivo = true
    void misLocales().then(r => { if (!vivo) return; if (r.ok) { setLocales(ordenarLocales(r.data)); setError(null) } else setError(r.error) })
    return () => { vivo = false }
  }, [vuelta])
  const local = locales?.find(l => l.id === pedido)?.id ?? (locales ? localPorDefecto(locales, null) : null)
  const elegir = useCallback((id: string | null) => ir(local, id), [ir, local])
  if (locales?.length === 0) return null   // sin local asignado: la lista de abajo ya lo dice
  return (
    <section className="qp-hoy" data-bloque="que-pedir-hoy" aria-labelledby="qp-hoy-titulo">
      {!proveedor && (
        <div className="qp-hoy-cabeza">
          <h2 id="qp-hoy-titulo" className="cnt-titulo">Qué pedir hoy</h2>
          {locales && locales.length > 1 && (
            <label className="cnt-local">Local{' '}
              <select value={local ?? ''} onChange={e => ir(e.target.value, null)}>
                {locales.map(l => <option key={l.id} value={l.id}>{l.nombre}</option>)}
              </select>
            </label>
          )}
        </div>
      )}
      {error ? <ErrorLectura titulo={`No se pudo leer a quién toca pedirle hoy. ${error}`} onReintentar={() => { setError(null); setVuelta(v => v + 1) }} />
        : !local ? <p className="cnt-nota">Cargando…</p>
          : <QuePedir key={local} local={local} usuario={usuario} elegido={proveedor} onElegir={elegir} ultimoConteo={ultimoConteo} />}
    </section>
  )
}
