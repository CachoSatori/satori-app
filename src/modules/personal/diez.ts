// El 10 % de servicio · lo que manda la base (mig 351) y lo que se traduce en pantalla. La plata NO se calcula acá.
import { fechaTxt, sumarDias } from './logica'

export interface Participacion { ficha: string; participa: boolean }
export interface PersonaRegla { ficha: string; nombre: string; rol: string; activa: boolean; /** null = nadie lo definió todavía: no cobra y se avisa. */ participa: boolean | null; desde: string | null; despues: { desde: string; participa: boolean }[] | null }
export interface CambioRegla { en: string; por: string | null; desde: string; /** null = la regla misma. */ nombre: string | null; participa: boolean | null }
export interface ReglaServicio { local: string; hoy: string; puede_cambiar: boolean; version: number; regla_desde: string | null; personas: PersonaRegla[]; cambios: CambioRegla[] }

/** Como si ya estuviera guardado: solo para la vista previa. */
export interface Prueba { regla_desde?: string; desde?: string; participan?: Participacion[] }
export type EstadoDia = 'se_reparte' | 'sin_horas' | 'sin_regla' | 'falta_venta' | 'por_venir'
export interface PersonaReparto { ficha: string; nombre: string; participa: 'si' | 'no' | 'cambia' | 'sin_definir'; minutos: number; minutos_participa: number; exacto: number; total: number; dias: { dia: string; minutos: number; participa: boolean | null; cuota: number | null }[] }
export interface Reparto {
  desde: string; hasta: string; personas: PersonaReparto[]
  dias: { dia: string; estado: EstadoDia; servicio: number | null; facturas: number; minutos: number; en_curso: boolean }[]
  sin_repartir: { dia: string; monto: number; motivo: 'sin_horas' | 'sin_regla' }[]; falta_venta: string[]; sin_definir: string[]; sin_horas: string[]
  control: { pos: number; repartible: number; sin_repartir: number; a_repartir: number; repartido: number; facturas_sin_dato: number; facturas_anuladas: number; cuadra: boolean }
}
export interface VistaServicio {
  fuente: 'propinas'; /** null = la regla no rige ningún día del período. */ ahora: Reparto | null; nuevo: Reparto
  aparte: { cocina: { minutos: number; dias: number }; sin_ficha: { nombre: string; minutos: number }[]; turnos_abiertos: number }
}

// ── Período ──
export interface Periodo { desde: string; hasta: string }
/** La quincena (1–15, 16–fin) de un día. */
export function quincenaDe(iso: string): Periodo {
  const mes = iso.slice(0, 8), [a, m] = iso.split('-').map(Number)
  if (Number(iso.slice(8)) <= 15) return { desde: `${mes}01`, hasta: `${mes}15` }
  return { desde: `${mes}16`, hasta: new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10) }
}
/** La última que ya cerró: tiene todas las ventas y las horas. */
export const quincenaAnterior = (hoy: string): Periodo => quincenaDe(sumarDias(quincenaDe(hoy).desde, -1))
export const errorPeriodo = (p: Periodo): string | null =>
  !p.desde || !p.hasta ? 'Elegí desde y hasta qué día.' : p.hasta < p.desde ? 'El «hasta» no puede ser antes del «desde».' : p.hasta > sumarDias(p.desde, 61) ? 'Elegí hasta 62 días.' : null

/**
 * Qué se le pide a la base que pruebe. Si lo nuevo rige después del período que se mira, se prueba como si rigiera desde su primer día
 * (`simulado`): si no, la vista previa de una quincena ya cerrada nunca mostraría ninguna diferencia. La pantalla lo dice.
 */
export function armarPrueba(r: Pick<ReglaServicio, 'regla_desde'>, cambios: readonly Participacion[], desde: string, reglaDesde: string, p: Periodo): { prueba: Prueba | null; simulado: boolean } {
  const prueba: Prueba = {}
  let simulado = false
  const enPeriodo = (d: string) => { if (d && d <= p.hasta) return d; simulado = true; return p.desde }
  if (!r.regla_desde || r.regla_desde > p.hasta) prueba.regla_desde = enPeriodo(r.regla_desde ?? reglaDesde)
  if (cambios.length > 0) { prueba.desde = enPeriodo(desde); prueba.participan = [...cambios] }
  return { prueba: Object.keys(prueba).length > 0 ? prueba : null, simulado }
}

export interface FilaVista { ficha: string; nombre: string; minutos: number; participa: PersonaReparto['participa']; ahora: number | null; nuevo: number; diferencia: number | null }
export function filasVista(v: VistaServicio): FilaVista[] {
  const antes = new Map((v.ahora?.personas ?? []).map(p => [p.ficha, p.total]))
  return v.nuevo.personas.map(p => { const ahora = v.ahora ? antes.get(p.ficha) ?? 0 : null; return { ficha: p.ficha, nombre: p.nombre, minutos: p.minutos, participa: p.participa, ahora, nuevo: p.total, diferencia: ahora === null ? null : p.total - ahora } })
}

// ── Palabras ──
export const horasTxt = (min: number) => `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`
export const PARTICIPA: Record<PersonaReparto['participa'], string> = { si: 'participa', no: 'no participa', cambia: 'cambia en el período', sin_definir: 'sin definir' }
export const MOTIVO = { sin_horas: 'no hay horas de nadie que participe', sin_regla: 'la regla todavía no regía' } as const
export const diasTxt = (ds: readonly string[]) => ds.map(fechaTxt).join(', ')
export const cambioReglaTxt = (c: CambioRegla) => (c.nombre === null ? `Puso la regla desde el ${fechaTxt(c.desde)}` : `${c.nombre}: ${c.participa ? 'participa' : 'no participa'} desde el ${fechaTxt(c.desde)}`)
