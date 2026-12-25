// Mig 318: en el Cierre del día ya cerrado, qué propinas de ese día se corrigieron después. Solo informa: ningún número sellado cambia.
import { useEffect, useState } from 'react'
import type { CorreccionDelDia } from '../../shared/api/propinaCorreccion'
import { fi, shiftLabel } from '../../shared/utils'
import { textoEleccion } from '../tips/correccionTurno'
import { fechaCorta } from './fechaPendiente'

export default function PropinaCorregidaCierre({ fecha, local }: { fecha: string; local: string | undefined }) {
  const [leido, setLeido] = useState<{ fecha: string; filas: CorreccionDelDia[] | 'fallo' } | null>(null)
  useEffect(() => {
    let vivo = true
    import('../../shared/api/propinaCorreccion').then(m => m.correccionesDelDia(fecha, local)).catch(() => 'fallo' as const).then(filas => { if (vivo) setLeido({ fecha, filas }) })
    return () => { vivo = false }
  }, [fecha, local])
  if (!leido || leido.fecha !== fecha || leido.filas.length === 0) return null
  return (
    <div data-testid="propina-corregida" style={{ marginTop: '0.75rem', padding: '0.5rem 0.75rem', borderLeft: '3px solid var(--c-oro-texto)', background: 'var(--c-oro-fondo)', fontSize: '0.78rem', lineHeight: 1.45 }}>
      {leido.filas === 'fallo' ? 'No se pudo leer si se corrigió alguna propina después del cierre.' : <>
        <strong>Propina corregida después del cierre</strong>
        {leido.filas.map(c => (
          <div key={c.id}>{shiftLabel(c.turno)} del {fechaCorta(c.fecha)}: {textoEleccion(c.eleccion, fi(Math.abs(c.diferencia)))}. Motivo: {c.motivo}</div>
        ))}
        <div style={{ color: 'var(--c-gris)' }}>Los números de este cierre no cambian.</div>
      </>}
    </div>
  )
}
