// Mig 283 (18-dic, el dueño): el portal del ENCARGADO de un negocio. Lee la respuesta de GET /api/portal/:token/encargado
// (una sección por negocio a su cargo: meta del mes, tarjetas del equipo, ranking por nombre de pila, invitaciones y
// beneficios) y arma los textos. Datos raros → se descartan (no se muestra nada; el portal no falla). Nunca hay datos de
// clientes: el equipo es solo nombre de pila y cantidad de tarjetas.
import type { TEXTOS } from './i18n'

type T = (typeof TEXTOS)['es']
const MES = /^\d{4}-\d{2}$/

export interface SeccionEncargado {
  negocio: string; mes: string; meta: number; tarjetas: number
  equipo: Array<{ nombre: string; tarjetas: number }>
  invitaciones: Array<{ mes: string; estado: 'disponible' | 'usada' | 'vencida'; vence_en: string; integrantes: number | null }>
  beneficios: Array<{ mes: string; beneficio: string }>
}

const entero = (v: unknown) => (Number.isInteger(Number(v)) && Number(v) >= 0 ? Number(v) : null)

export function leerEncargado(data: unknown): SeccionEncargado[] {
  if (!Array.isArray(data)) return []
  const out: SeccionEncargado[] = []
  for (const x of data as Array<Record<string, unknown>>) {
    if (!x || typeof x !== 'object' || typeof x.negocio !== 'string' || !x.negocio.trim() || typeof x.mes !== 'string' || !MES.test(x.mes)) continue
    const meta = entero(x.meta), tarjetas = entero(x.tarjetas)
    if (meta === null || meta < 1 || tarjetas === null) continue
    const equipo = (Array.isArray(x.equipo) ? x.equipo as Array<Record<string, unknown>> : [])
      .filter(m => m && typeof m.nombre === 'string' && m.nombre.trim() && entero(m.tarjetas) !== null)
      .map(m => ({ nombre: String(m.nombre), tarjetas: Number(m.tarjetas) }))
    const invitaciones = (Array.isArray(x.invitaciones) ? x.invitaciones as Array<Record<string, unknown>> : [])
      .filter(i => i && typeof i.mes === 'string' && MES.test(i.mes) && ['disponible', 'usada', 'vencida'].includes(String(i.estado)) && typeof i.vence_en === 'string')
      .map(i => ({ mes: String(i.mes), estado: i.estado as 'disponible' | 'usada' | 'vencida', vence_en: String(i.vence_en), integrantes: entero(i.integrantes) }))
    const beneficios = (Array.isArray(x.beneficios) ? x.beneficios as Array<Record<string, unknown>> : [])
      .filter(b => b && typeof b.mes === 'string' && MES.test(b.mes) && typeof b.beneficio === 'string' && b.beneficio.trim())
      .map(b => ({ mes: String(b.mes), beneficio: String(b.beneficio) }))
    out.push({ negocio: x.negocio, mes: x.mes, meta, tarjetas, equipo, invitaciones, beneficios })
  }
  return out
}

/** «2026-12» → «diciembre» (o «December»). */
export const mesNombre = (m: string, t: T) => t.meses[Number(m.slice(5, 7)) - 1] ?? m

/** Los textos de una sección (lo que pinta main.ts). `fecha` formatea un ISO a la fecha corta del portal. */
export function textosEncargado(s: SeccionEncargado, t: T, fecha: (iso: string) => string) {
  const llego = s.tarjetas >= s.meta
  return {
    titulo: t.enc_titulo(s.negocio),
    avance: t.enc_avance(s.tarjetas, s.meta),
    meta: llego ? t.enc_meta_ok : t.enc_meta_falta(s.meta - s.tarjetas),
    llenos: Math.min(s.meta, s.tarjetas),
    ganado: [
      ...s.invitaciones.map(i => i.estado === 'disponible' ? t.enc_inv_disponible(mesNombre(i.mes, t), fecha(i.vence_en))
        : i.estado === 'usada' ? t.enc_inv_usada(mesNombre(i.mes, t), i.integrantes ?? 0) : t.enc_inv_vencida(mesNombre(i.mes, t))),
      ...s.beneficios.map(b => t.enc_beneficio(mesNombre(b.mes, t), b.beneficio)),
    ],
  }
}
