// Compras F2 (mig 207): el cruce para Caja → Pendientes. Solo lectura; ver cruceFePendientes.tsx.
// La API se carga recién cuando hay rol de gerencia (import dinámico): sin rol, Caja no carga nada nuevo, y si la carga
// o la base fallan (sin red, antes de la 207) no se dibuja ninguna señal: la pantalla queda como siempre.
import { useCallback, useEffect, useState } from 'react'
import type { Conciliacion, ParExacto } from '../../shared/fe/cruce'

export const ROLES_CRUCE = ['owner', 'manager', 'contador']

interface Cruce { conc: Conciliacion | null; exactas: Map<string, ParExacto> | null }

// Mig 264: las parejas exactas 1 a 1 se leen junto con el cruce; si fallan (antes de la 264, sin red) no hay pareja y la
// pantalla queda como antes de la 264.
async function leerCruce(): Promise<Cruce> {
  try {
    const { getConciliacion, getPagoExactas } = await import('../../shared/api/feCruce')
    const exactas = (async () => {
      try {
        const e = await getPagoExactas(null)
        return e.ok ? e.data : null
      } catch {
        return null
      }
    })()
    const r = await getConciliacion(null, 120)
    return { conc: r.ok ? r.data : null, exactas: await exactas }
  } catch {
    return { conc: null, exactas: null }
  }
}

/** El cruce para la pantalla de Pendientes. null = sin datos (sin rol de gerencia, sin red o antes de la 207). */
export function useCruceFe(rol: string | undefined): { conc: Conciliacion | null; exactas: Map<string, ParExacto> | null; recargar: () => void } {
  const [cruce, setCruce] = useState<Cruce>({ conc: null, exactas: null })
  const pedir = !!rol && ROLES_CRUCE.includes(rol)
  const recargar = useCallback(() => {
    if (!pedir) return
    void leerCruce().then(setCruce)
  }, [pedir])
  useEffect(() => {
    if (!pedir) return
    let vivo = true
    void leerCruce().then(c => { if (vivo) setCruce(c) })
    return () => { vivo = false }
  }, [pedir])
  return { conc: pedir ? cruce.conc : null, exactas: pedir ? cruce.exactas : null, recargar }
}
