// Compras F2 (mig 207): el cruce para Caja → Pendientes. Solo lectura; ver cruceFePendientes.tsx.
// La API se carga recién cuando hay rol de gerencia (import dinámico): sin rol, Caja no carga nada nuevo, y si la carga
// o la base fallan (sin red, antes de la 207) no se dibuja ninguna señal: la pantalla queda como siempre.
import { useCallback, useEffect, useState } from 'react'
import type { Conciliacion } from '../../shared/fe/cruce'

export const ROLES_CRUCE = ['owner', 'manager', 'contador']

async function leerCruce(): Promise<Conciliacion | null> {
  try {
    const { getConciliacion } = await import('../../shared/api/feCruce')
    const r = await getConciliacion(null, 120)
    return r.ok ? r.data : null
  } catch {
    return null
  }
}

/** El cruce para la pantalla de Pendientes. null = sin datos (sin rol de gerencia, sin red o antes de la 207). */
export function useCruceFe(rol: string | undefined): { conc: Conciliacion | null; recargar: () => void } {
  const [conc, setConc] = useState<Conciliacion | null>(null)
  const pedir = !!rol && ROLES_CRUCE.includes(rol)
  const recargar = useCallback(() => {
    if (!pedir) return
    void leerCruce().then(setConc)
  }, [pedir])
  useEffect(() => {
    if (!pedir) return
    let vivo = true
    void leerCruce().then(c => { if (vivo) setConc(c) })
    return () => { vivo = false }
  }, [pedir])
  return { conc: pedir ? conc : null, recargar }
}
