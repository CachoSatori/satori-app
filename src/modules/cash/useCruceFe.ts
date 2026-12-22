// Compras F2 (mig 207): el cruce para Caja → Pendientes. Ver cruceFePendientes.tsx.
// La API se carga recién cuando hay rol de gerencia (import dinámico): sin rol, Caja no carga nada nuevo, y si la carga
// o la base fallan (sin red, antes de la 207) no se dibuja ninguna señal: la pantalla queda como siempre.
import { useEffect, useRef, useState } from 'react'
import { pedirRelectura, registrarRelectura } from './filaConfirmar'
import type { Conciliacion, CruceAlDia } from '../../shared/fe/cruce'

export const ROLES_CRUCE = ['owner', 'manager', 'contador']

type Cruce = Omit<CruceAlDia, 'conc'> & { conc: Conciliacion | null }
const SIN: Cruce = { conc: null, exactas: null, app: new Set(), soltadas: new Map(), errorUnir: null }

// Mig 300: abrir Pendientes une solos los pagos con su factura exacta y trae el cruce ya al día, en UNA llamada
// (getCruceAlDia; si falla, lee como antes). No toca ningún pago.
async function leerCruce(): Promise<Cruce | null> {
  try {
    const { getCruceAlDia } = await import('../../shared/api/feCruce')
    const r = await getCruceAlDia(null)
    return r.ok ? r.data : null
  } catch {
    return null
  }
}

/** El cruce para la pantalla de Pendientes. null = sin datos (sin rol de gerencia, sin red o antes de la 207).
 *  `recargar` pasa por la fila de «Confirmar» (filaConfirmar.ts): nunca compite con una confirmación en curso. */
export function useCruceFe(rol: string | undefined): Cruce & { recargar: () => void } {
  const [cruce, setCruce] = useState<Cruce>(SIN)
  const pedir = !!rol && ROLES_CRUCE.includes(rol)
  const pedido = useRef(0)   // gana la última lectura que SALIÓ: una vieja que llega tarde no pisa a la nueva
  useEffect(() => {
    if (!pedir) return
    let vivo = true
    const leer = async (conservar: boolean) => {
      const n = ++pedido.current
      const c = await leerCruce()
      if (vivo && n === pedido.current && (c || !conservar)) setCruce(c ?? SIN)
      return c !== null
    }
    const soltar = registrarRelectura(leer)
    void leer(false)
    return () => { vivo = false; soltar() }
  }, [pedir])
  return { ...(pedir ? cruce : SIN), recargar: pedirRelectura }
}
