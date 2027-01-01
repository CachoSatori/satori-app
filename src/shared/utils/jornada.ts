// «¿De qué día es esto?» cuando se trabaja pasada la medianoche (incidente del 31-dic: el restaurante cerró después de
// las 12 y la app solo ofrecía la fecha del calendario). Solo fechas de Costa Rica y textos: no calcula plata.
import { dateCR, horaCR } from './index'
import { fechaCorta } from '../../modules/cash/fechaPendiente'

/** Antes de esta hora (CR) lo más probable es que se esté terminando la noche de ayer. 05:59 sí; 06:00 ya no. */
export const FIN_MADRUGADA = '06:00'

/** El día de calendario anterior a «AAAA-MM-DD» (por `Date.UTC`: no depende de la zona del aparato). */
export function diaAnterior(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10)
}

export interface RelojCaja { hoy: string; ayer: string; madrugada: boolean }

/** Hoy, ayer y si es de madrugada, los tres del MISMO instante y en hora de Costa Rica. */
export function relojCaja(ahora: Date = new Date()): RelojCaja {
  const hoy = dateCR(ahora)
  return { hoy, ayer: diaAnterior(hoy), madrugada: horaCR(ahora) < FIN_MADRUGADA }
}

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']

/** «2026-12-31» → «jueves 31-dic». */
export function diaConNombre(iso: string): string {
  const [y, m, d] = (iso || '').split('-').map(Number)
  if (!y || !m || !d) return iso
  return `${DIAS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${fechaCorta(iso)}`
}
