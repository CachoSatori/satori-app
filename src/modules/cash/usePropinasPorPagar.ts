// Los turnos de propinas de los últimos 30 días que se pueden pagar, para la Caja Diaria y el Cierre del día.
// Un fallo NO es «no hay propinas»: se dice, se puede reintentar y lo que ya se veía de ese día no se borra.
// Se PAGA solo con lo recién leído: si no, los movimientos pueden venir de una copia sin un pago ya hecho, y se pagaría dos veces.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { getTipPayoutsSince, type TipPayoutSummary } from '../../shared/api/tips'

/** Pasado este tiempo sin respuesta, la lectura cuenta como fallada (objeto para poder achicarlo en pruebas). */
export const TOPE_PROPINAS = { ms: 12_000 }
export const NO_SE_LEYO = 'No se pudieron leer las propinas por pagar.'
export const CONFIRMAR_SIN_LEER = 'No están leídas las propinas por pagar: puede haber propinas sin pagar que acá no se ven.\n\n¿Seguir y sellar igual?'
/** Qué se está viendo mientras no se puede leer. */
export const detalleSinLeer = (lista: TipPayoutSummary[] | null, aLaVista: number) =>
  aLaVista > 0 ? 'Lo que se ve es de la última vez que se pudieron leer. Tocá Reintentar para poder pagar.' : lista ? 'La última vez que se leyeron no había, pero puede haber nuevas.' : 'Puede haber propinas sin pagar.'

export const NO_SE_PAGO = 'No se registró: las propinas por pagar no están recién leídas. Revisá la lista y volvé a tocar.'

export interface PropinasPorPagar {
  estado: 'cargando' | 'fallo' | 'leido'
  /** null = de este día todavía no se leyó nada. Con `fallo`, lo de la última vez que se pudo. */
  lista: TipPayoutSummary[] | null
  reintentar: () => void
  /** ¿Se puede pagar AHORA? Mira el valor vigente, no el de cuando se dibujó: puede cambiar con una pregunta abierta. */
  puedePagar: () => boolean
}

/** `dia` null = no hace falta leer. `vuelta`: cuando cambia, se vuelve a leer. */
export function usePropinasPorPagar(dia: string | null, vuelta?: unknown): PropinasPorPagar {
  const [intento, setIntento] = useState(0)
  // Un objeto por pedido: el resultado vale solo si es el del último.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const pedido = useMemo(() => ({}), [dia, vuelta, intento])
  const [res, setRes] = useState<{ pedido: object; dia: string; lista: TipPayoutSummary[] | null; fallo: boolean } | null>(null)

  useEffect(() => {
    if (!dia) return
    let vigente = true
    let reloj: ReturnType<typeof setTimeout> | undefined
    const desde = new Date(dia + 'T12:00:00')
    desde.setDate(desde.getDate() - 30)   // una impaga vieja reaparece hasta que se paga
    Promise.race([
      getTipPayoutsSince(desde.toISOString().slice(0, 10)),
      new Promise<never>((_, no) => { reloj = setTimeout(() => no(new Error('sin respuesta')), TOPE_PROPINAS.ms) }),
    ])
      .then(lista => { if (vigente) setRes({ pedido, dia, lista, fallo: false }) })
      .catch(() => { if (vigente) setRes(r => ({ pedido, dia, lista: r?.dia === dia ? r.lista : null, fallo: true })) })
      .finally(() => clearTimeout(reloj))
    return () => { vigente = false; clearTimeout(reloj) }
  }, [dia, pedido])

  const estado = res?.pedido !== pedido ? 'cargando' : res.fallo ? 'fallo' : 'leido'
  const vigente = useRef(estado)
  useLayoutEffect(() => { vigente.current = estado })
  return {
    estado,
    lista: res && res.dia === dia ? res.lista : null,
    reintentar: () => setIntento(n => n + 1),
    puedePagar: () => vigente.current === 'leido',
  }
}
