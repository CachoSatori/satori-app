/** Mig 332 · Estado de «Se cuenta» para el catálogo: lo guardado de cada local a la vista, el filtro y lo elegido. */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { frecuenciasLeer } from '../../../shared/api/invFrecuencia'
import { decididaDe, type Frecuencia, type FrecuenciaProducto } from './frecuenciaLogica'

export interface SeCuenta {
  /** ¿Se muestra? No mientras carga, si no se pudo leer ni si la base todavía no tiene la 332 */
  activa: boolean
  /** owner y contador, según la base */
  puede: boolean
  error: string | null
  de: (id: string) => FrecuenciaProducto | undefined
  filtro: Frecuencia | ''
  setFiltro: (f: Frecuencia | '') => void
  pasa: (p: { id: string; activo: boolean }) => boolean
  elegidos: ReadonlySet<string>
  elegir: (ids: readonly string[], si: boolean) => void
  releer: () => void
}

export function useSeCuenta(productos: readonly { location_id: string }[]): SeCuenta {
  const locales = useMemo(() => [...new Set(productos.map(p => p.location_id))].sort().join('|'), [productos])
  const [leido, setLeido] = useState<{ de: ReadonlyMap<string, FrecuenciaProducto>; puede: boolean } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [vuelta, setVuelta] = useState(0)
  const [filtro, setFiltro] = useState<Frecuencia | ''>('')
  const [elegidos, setElegidos] = useState<ReadonlySet<string>>(new Set())

  useEffect(() => {
    if (!locales) return
    let vivo = true
    void Promise.all(locales.split('|').map(frecuenciasLeer)).then(rs => {
      if (!vivo) return
      const mal = rs.find(r => !r.ok)
      if (mal && !mal.ok) { setLeido(null); setError(mal.error); return }
      setError(null)
      const datos = rs.flatMap(r => (r.ok && r.data ? [r.data] : []))
      setLeido(datos.length === rs.length ? { de: new Map(datos.flatMap(d => [...d.productos])), puede: datos.every(d => d.puedeCambiar) } : null)
    })
    return () => { vivo = false }
  }, [locales, vuelta])

  const de = useCallback((id: string) => leido?.de.get(id), [leido])
  const pasa = useCallback((p: { id: string; activo: boolean }) => !leido || !filtro || (p.activo && decididaDe(leido.de.get(p.id)) === filtro), [leido, filtro])
  const elegir = useCallback((ids: readonly string[], si: boolean) => setElegidos(v => {
    const n = new Set(v)
    for (const id of ids) { if (si) n.add(id); else n.delete(id) }
    return n
  }), [])
  return { activa: leido !== null, puede: leido?.puede ?? false, error, de, filtro, setFiltro, pasa, elegidos, elegir, releer: useCallback(() => setVuelta(v => v + 1), []) }
}
