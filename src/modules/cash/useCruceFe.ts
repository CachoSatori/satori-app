// Compras F2 (mig 207): el cruce para Caja → Pendientes. Ver cruceFePendientes.tsx.
// La API se carga recién cuando hay rol de gerencia (import dinámico): sin rol, Caja no carga nada nuevo, y si la carga
// o la base fallan (sin red, antes de la 207) no se dibuja ninguna señal: la pantalla queda como siempre.
import { useCallback, useEffect, useState } from 'react'
import type { Conciliacion, CruceAlDia } from '../../shared/fe/cruce'

export const ROLES_CRUCE = ['owner', 'manager', 'contador']

type Cruce = Omit<CruceAlDia, 'conc'> & { conc: Conciliacion | null }
const SIN: Cruce = { conc: null, exactas: null, app: new Set(), soltadas: new Map(), errorUnir: null }

// Mig 300: abrir Pendientes une solos los pagos con su factura exacta y trae el cruce ya al día, en UNA llamada
// (getCruceAlDia; si falla, lee como antes). No toca ningún pago.
async function leerCruce(): Promise<Cruce> {
  try {
    const { getCruceAlDia } = await import('../../shared/api/feCruce')
    const r = await getCruceAlDia(null)
    return r.ok ? r.data : SIN
  } catch {
    return SIN
  }
}

/** El cruce para la pantalla de Pendientes. null = sin datos (sin rol de gerencia, sin red o antes de la 207). */
export function useCruceFe(rol: string | undefined): Cruce & { recargar: () => void } {
  const [cruce, setCruce] = useState<Cruce>(SIN)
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
  return { ...(pedir ? cruce : SIN), recargar }
}
