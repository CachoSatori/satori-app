// El 10 % de servicio · lo que manda la base (mig 351) y lo que se traduce en pantalla. La plata NO se calcula acá.
import { fechaTxt, sumarDias } from './logica'

export interface Participacion { ficha: string; participa: boolean }
export interface Tramo { desde: string; participa: boolean }
export interface PersonaRegla { ficha: string; nombre: string; rol: string; activa: boolean; /** Lo que vale hoy. null = sin definir: no cobra y se avisa. */ participa: boolean | null; desde: string | null; /** Todos, por fecha. */ tramos: Tramo[] }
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

/** Qué se prueba como si rigiera desde el primer día de los que se miran: solo la regla, o lo último de cada persona. */
export type Simulado = null | 'regla' | 'personas'
/** Los tramos de una persona con el cambio puesto, como van a quedar al guardar: con la misma fecha vale el último. */
export function conCambio(tramos: readonly Tramo[], cambio: Tramo | null): Tramo[] {
  return (cambio ? [...tramos.filter(t => t.desde !== cambio.desde), cambio] : [...tramos]).sort((a, b) => a.desde.localeCompare(b.desde))
}

/**
 * Qué se le pide a la base que pruebe. Lo decide cómo quedan los tramos (lo guardado más lo elegido), nunca si ya se guardó: así la vista previa da
 * lo mismo antes y después de guardar.
 *  · Si algo empieza después de los días que se miran, se prueba lo último de cada persona como si rigiera desde el primer día (`simulado`): si no, una
 *    quincena ya cerrada nunca mostraría lo nuevo.
 *  · Si alguien cambia adentro de esos días, van las fechas de verdad de todos, y se avisa que hay algo que empieza después (`despues`).
 * La regla, igual: si empieza después, se prueba desde el primer día.
 */
export function armarPrueba(r: { regla_desde: string | null; personas: readonly Pick<PersonaRegla, 'ficha' | 'tramos'>[] }, cambios: readonly Participacion[], desde: string, reglaDesde: string, p: Periodo): { prueba: Prueba | null; simulado: Simulado; despues: boolean } {
  const prueba: Prueba = {}
  let simulado: Simulado = null, despues = false
  const regla = [r.regla_desde, reglaDesde].filter(Boolean).sort()[0] ?? null
  if (!regla || regla > p.hasta) { prueba.regla_desde = p.desde; simulado = 'regla' } else if (regla !== r.regla_desde) prueba.regla_desde = regla

  const nuevo = new Map(cambios.map(c => [c.ficha, { desde, participa: c.participa }]))
  const quedan = r.personas.map(x => ({ ficha: x.ficha, tramos: conCambio(x.tramos, nuevo.get(x.ficha) ?? null) })).filter(x => x.tramos.length > 0)
  const hay = (f: (d: string) => boolean) => quedan.some(x => x.tramos.some(t => f(t.desde)))
  const empiezaDespues = hay(d => d > p.hasta), cambiaAdentro = hay(d => d > p.desde && d <= p.hasta)
  if (empiezaDespues && !cambiaAdentro) { simulado = 'personas'; prueba.desde = p.desde; prueba.participan = quedan.map(x => ({ ficha: x.ficha, participa: x.tramos.at(-1)!.participa })) }
  else {
    despues = empiezaDespues
    if (cambios.length > 0) { prueba.desde = desde; prueba.participan = [...cambios] }
  }
  return { prueba: Object.keys(prueba).length > 0 ? prueba : null, simulado, despues }
}

export interface FilaVista { ficha: string; nombre: string; minutos: number; participa: PersonaReparto['participa']; algunos: boolean; ahora: number | null; nuevo: number; diferencia: number | null }
/** Sin definir solo en una parte de sus días: los otros sí cuentan. */
export const algunosDias = (p: PersonaReparto) => p.participa === 'sin_definir' && p.dias.some(d => d.participa !== null)
export function filasVista(v: VistaServicio): FilaVista[] {
  const antes = new Map((v.ahora?.personas ?? []).map(p => [p.ficha, p.total]))
  return v.nuevo.personas.map(p => { const ahora = v.ahora ? antes.get(p.ficha) ?? 0 : null; return { ficha: p.ficha, nombre: p.nombre, minutos: p.minutos, participa: p.participa, algunos: algunosDias(p), ahora, nuevo: p.total, diferencia: ahora === null ? null : p.total - ahora } })
}

// ── Palabras ──
export const horasTxt = (min: number) => `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`
/** «Sí desde el 1 dic 2026 · No desde el 1 ene 2027». Repetir lo mismo no es un tramo nuevo. */
export const tramosTxt = (ts: readonly Tramo[]) => ts.filter((t, i) => i === 0 || ts[i - 1].participa !== t.participa).map(t => `${t.participa ? 'Sí' : 'No'} desde el ${fechaTxt(t.desde)}`).join(' · ')
export const PARTICIPA: Record<PersonaReparto['participa'], string> = { si: 'participa', no: 'no participa', cambia: 'cambia en el período', sin_definir: 'sin definir' }
export const MOTIVO = { sin_horas: 'no hay horas de nadie que participe', sin_regla: 'la regla todavía no regía' } as const
export const diasTxt = (ds: readonly string[]) => ds.map(fechaTxt).join(', ')
export const cambioReglaTxt = (c: CambioRegla) => (c.nombre === null ? `Puso la regla desde el ${fechaTxt(c.desde)}` : `${c.nombre}: ${c.participa ? 'participa' : 'no participa'} desde el ${fechaTxt(c.desde)}`)
