// 323 · Reconteos para gerencia: leer lo que manda la base y decirlo. Puro, sin red ni DOM.
import { dateCR, horaCR } from '../../../shared/utils'
import { numeroTexto } from './conteoLogica'

export type EstadoReconteo = 'pendiente' | 'contado' | 'cumplido' | 'anulado' | 'retirado'
export interface Reconteo {
  pedido: string; lugarId: string; productoId: string; nombre: string; unidad: string; estado: EstadoReconteo
  /** `tablet`: lo recontó el jefe por una duda, sin que nadie se lo pidiera. */
  origen: 'gerencia' | 'tablet'; motivo: string
  antes: number | null; antesNoEsta: boolean; despues: number | null; despuesNoEsta: boolean
  pidio: string | null; pidioEn: string | null; conto: string | null; contoEn: string | null; aparato: string | null
  retiro: string | null; retiroEn: string | null
}
const o = (d: unknown): Record<string, unknown> => (d && typeof d === 'object' && !Array.isArray(d) ? d as Record<string, unknown> : {})
const s = (x: unknown): string => (typeof x === 'string' ? x : '')
const sn = (x: unknown): string | null => (typeof x === 'string' && x ? x : null)
const nn = (x: unknown): number | null => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x))
const ESTADOS: readonly string[] = ['pendiente', 'contado', 'cumplido', 'anulado', 'retirado']

export const parsearReconteos = (d: unknown): Reconteo[] => (Array.isArray(d) ? d : []).map(y => {
  const x = o(y)
  return { pedido: s(x.pedido), lugarId: s(x.lugar_id), productoId: s(x.producto_id), nombre: s(x.nombre), unidad: s(x.unidad), motivo: s(x.motivo),
    estado: (ESTADOS.includes(s(x.estado)) ? s(x.estado) : 'pendiente') as EstadoReconteo, origen: x.origen === 'tablet' ? 'tablet' as const : 'gerencia' as const,
    antes: nn(x.antes), antesNoEsta: x.antes_no_esta === true, despues: nn(x.despues), despuesNoEsta: x.despues_no_esta === true,
    pidio: sn(x.pidio), pidioEn: sn(x.pidio_en), conto: sn(x.conto), contoEn: sn(x.conto_en), aparato: sn(x.aparato), retiro: sn(x.retiro), retiroEn: sn(x.retiro_en) }
}).filter(r => r.pedido && r.productoId)

/** Los que todavía no entraron en un conteo: los que faltan y los que esperan a los demás. */
export const abiertos = (rs: readonly Reconteo[]): Reconteo[] => rs.filter(r => r.estado === 'pendiente' || r.estado === 'contado')
const valor = (n: number | null, noEsta: boolean, vacio: string): string => (noEsta ? 'no está acá' : n === null ? vacio : numeroTexto(n))
export const textoAntes = (r: Reconteo): string => valor(r.antes, r.antesNoEsta, 'sin número')
export function textoDespues(r: Reconteo): string {
  if (r.estado === 'anulado') return 'quedó sin efecto'
  if (r.estado === 'retirado') return 'se retiró el pedido'
  if (r.estado === 'pendiente') return 'falta contarlo'
  return valor(r.despues, r.despuesNoEsta, '—')
}
/** Qué dejó el recuento, dicho simple. */
export function textoResultado(r: Reconteo): string {
  if (r.estado === 'contado') return 'Espera a que se cuente el resto de lo pedido.'
  if (r.estado === 'anulado') return 'Salió del lugar, o el lugar se contó entero de nuevo.'
  if (r.estado === 'retirado') return r.contoEn ? `Vale el de antes: lo recontado (${valor(r.despues, r.despuesNoEsta, '—')}) no entró.` : 'Vale el de antes.'
  if (r.estado !== 'cumplido') return ''
  return r.antes === r.despues && r.antesNoEsta === r.despuesNoEsta ? 'Dio lo mismo.' : 'Cambió.'
}
const quien = (n: string | null, en: string | null): string => `${n ?? '?'}${en ? ` · ${dateCR(en).slice(8, 10)}/${dateCR(en).slice(5, 7)} ${horaCR(en)}` : ''}`
export const textoPidio = (r: Reconteo): string => `${quien(r.pidio, r.pidioEn)}${r.origen === 'tablet' ? ' (por una duda)' : ''}`
/** Se recuenta hasta el día siguiente a la fecha del conteo; después, un pedido abierto solo se puede retirar. */
export const pedidoVencido = (fecha: string, hoy: string): boolean => Date.parse(hoy) - Date.parse(fecha) > 86_400_000
/** Retirar un pedido no vuelve a cerrar el área que el pedido reabrió. */
export const textoSigueAbierta = (area: string): string => `El conteo de ${area} sigue abierto: el jefe tiene que tocar «Cerrar conteo» otra vez en la tablet.`
export const textoRetiro = (r: Reconteo): string => (r.estado === 'retirado' ? ` · Retiró: ${quien(r.retiro, r.retiroEn)}` : '')
export const textoConto = (r: Reconteo): string => (r.contoEn ? quien(r.conto, r.contoEn) : '—')
