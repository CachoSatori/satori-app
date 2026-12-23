// Compras F2 (mig 207): el cruce para Caja → Pendientes. Ver cruceFePendientes.tsx.
// La API se carga recién cuando hay rol de gerencia (import dinámico): sin rol, Caja no carga nada nuevo, y si la carga
// o la base fallan (sin red, antes de la 207) no se dibuja ninguna señal: la pantalla queda como siempre.
import { useCallback, useEffect, useRef, useState } from 'react'
import { pedirRelectura, registrarRelectura } from './filaConfirmar'
import type { Conciliacion, CruceAlDia } from '../../shared/fe/cruce'

export const ROLES_CRUCE = ['owner', 'manager', 'contador']

type Cruce = Omit<CruceAlDia, 'conc'> & { conc: Conciliacion | null }
/** Para decir en el detalle de un pago si todavía se lee o si falló (la lista, sin datos, no dibuja nada). */
export type EstadoCruceFe = 'leyendo' | 'listo' | 'falla'
/** Una red colgada puede no contestar nunca: pasado esto el detalle dice que falló. Si contesta después, igual se usa. */
export const TOPE_CRUCE_MS = 20_000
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
export function useCruceFe(rol: string | undefined): Cruce & { recargar: () => void; estado: EstadoCruceFe } {
  const [cruce, setCruce] = useState<Cruce>(SIN)
  const [estado, setEstado] = useState<EstadoCruceFe>('leyendo')
  const pedir = !!rol && ROLES_CRUCE.includes(rol)
  const pedido = useRef(0)   // gana la última lectura que SALIÓ: una vieja que llega tarde no pisa a la nueva
  useEffect(() => {
    if (!pedir) return
    let vivo = true
    // Si falla, queda lo que se veía. Devuelve los pagos unidos a su factura (por grupo o por su foto).
    const leer = async () => {
      const n = ++pedido.current
      const reloj = setTimeout(() => { if (vivo && n === pedido.current) setEstado('falla') }, TOPE_CRUCE_MS)
      const c = await leerCruce()
      clearTimeout(reloj)
      if (vivo && n === pedido.current) { setEstado(c ? 'listo' : 'falla'); if (c) setCruce(c) }
      if (!c?.conc) return null
      return new Set([...c.conc.comprobantes.map(x => (x.pago_via === 'grupo' ? x.pago_movimiento : null)),
        ...c.conc.recepciones.map(x => (x.comprobante_id ? x.movimiento : null))].filter((x): x is string => !!x))
    }
    const soltar = registrarRelectura(leer)
    void leer()
    return () => { vivo = false; soltar() }
  }, [pedir])
  const recargar = useCallback(() => { setEstado('leyendo'); pedirRelectura() }, [])
  return { ...(pedir ? cruce : SIN), recargar, estado }
}
