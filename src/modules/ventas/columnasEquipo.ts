// Las 22 columnas de «Equipo» (# · Salonero · 20 cifras), en cuatro grupos (rediseño de usabilidad, dic-2026, PR 5). Una sola
// definición para la tabla de la compu, la lista del celular y la ficha: el mismo rótulo y el mismo valor en los tres lados.
// Solo escribe lo que ya calculó `equipoV2.ts` y `mixPorPersona.ts`: acá no hay ninguna cuenta.
import type { Meta } from '../../shared/types/ventas'
import type { Equipo, Evaluacion, FilaEquipo, IcpFila, OrdenEquipo } from './equipoV2'
import type { VentaPorPersona } from './indicadores'
import type { Tapas } from './mixPorPersona'
import { fi, getMeta, metaColor, ratioCBClass } from './ventasUtils'

export const pct1 = (x: number) => `${x.toFixed(1).replace('.', ',')} %`
export const fmtCambio = (x: number | null) => x === null ? 'sin comparación'
  : Math.abs(x) < 0.05 ? '0,0 %' : `${x > 0 ? '▲ +' : '▼ −'}${Math.abs(x).toFixed(1).replace('.', ',')} %`
export const claseCambio = (x: number | null, chica = false) => x === null || chica || Math.abs(x) < 0.05 ? 'gris' : x > 0 ? 'sube' : 'baja'
export const fmtVpp = (v: number | null | undefined) => v === null || v === undefined ? '—' : fi(Math.round(v))
const fmtN5 = (x: number | null | undefined) => x === null || x === undefined ? '—' : x.toFixed(1).replace('.', ',')
const fmtPctTapa = (x: number | null | undefined) => x === null || x === undefined ? '—' : pct1(x)

export type GrupoEquipo = 'venta' | 'consumo' | 'tapas' | 'evaluacion'
export const GRUPOS_EQUIPO: readonly { id: GrupoEquipo; nombre: string }[] = [
  { id: 'venta', nombre: 'Venta' }, { id: 'consumo', nombre: 'Consumo' },
  { id: 'tapas', nombre: 'Tapas y postres' }, { id: 'evaluacion', nombre: 'Evaluación' },
]

/** Todo lo de una persona en el período. */
export interface PersonaEquipo {
  f:  FilaEquipo
  ev: Evaluacion | null
  /** `undefined` = no se pudieron leer las propinas. */
  icp: IcpFila | undefined
  /** `undefined` = no hay lectura de la 255; `null` = sin mesas de salón en el período. */
  tapas: Tapas | null | undefined
}
export interface ReglasEquipo { metas: Meta; umbralMesas: number }
/** La fila EQUIPO. */
export interface TotalEquipo { general: Equipo['general']; vpp: VentaPorPersona; tapas: Tapas | null }

export interface Celda { txt: string; sub?: string; clase?: string; color?: string }
type OrdenOTapa = OrdenEquipo | 'vsTurno' | 'promPlato' | 'n5' | 'n6' | 'n7' | 'n8' | 'n9' | 'icp' | 'pctMeta' | 'consistencia' | 'tendencia' | 'racha'
export interface ColumnaEquipo {
  id: OrdenOTapa
  nombre: string
  grupo: GrupoEquipo
  /** Qué mide, para el encabezado de la tabla. */
  ayuda?: string
  celda: (p: PersonaEquipo, r: ReglasEquipo) => Celda
  /** El valor en la fila EQUIPO, si lo tiene. */
  total?: (t: TotalEquipo) => Celda
}

// Con pocas personas la fila va atenuada: sin el color de la meta.
const deMeta = (p: PersonaEquipo, r: ReglasEquipo, valor: number, cual: 'promPax' | 'bebPax') =>
  p.f.muestraChica ? undefined : metaColor(valor, getMeta(r.metas, p.f.nombre, cual))
const deTapas = (fmt: (x: number | null | undefined) => string, k: 'n5' | 'n6' | 'n7' | 'n8' | 'n9') => ({
  celda: (p: PersonaEquipo, r: ReglasEquipo): Celda =>
    ({ txt: fmt(p.tapas?.[k]), color: (!p.tapas || p.tapas.mesas < r.umbralMesas) && !p.f.muestraChica ? 'var(--c-gris)' : undefined }),
  total: (t: TotalEquipo): Celda => ({ txt: fmt(t.tapas?.[k]) }),
})

export const COLUMNAS_EQUIPO: readonly ColumnaEquipo[] = [
  { id: 'venta', nombre: 'Venta', grupo: 'venta', celda: p => ({ txt: fi(p.f.venta), clase: 'vt-bold' }), total: t => ({ txt: fi(t.general.venta) }) },
  { id: 'personas', nombre: 'Personas (PAX)', grupo: 'venta', celda: p => ({ txt: String(p.f.personas) }), total: t => ({ txt: String(t.general.personas) }) },
  {
    id: 'vpp', nombre: 'Venta por persona', grupo: 'venta',
    celda: ({ f }) => ({ txt: fmtVpp(f.vpp?.vpp.valor), sub: f.vpp && f.vpp.vpp.pctEstimado > 0 ? `incluye ${pct1(f.vpp.vpp.pctEstimado)} est.` : undefined }),
    total: t => ({ txt: fmtVpp(t.vpp.valor) }),
  },
  {
    id: 'vsTurno', nombre: 'vs equipo de su turno', grupo: 'venta',
    celda: ({ f }) => { const x = f.vpp?.vsTurno ?? null; return { txt: x === null ? '—' : fmtCambio(x), clase: `vt2-delta ${claseCambio(x, f.muestraChica)}` } },
  },
  {
    id: 'promPax', nombre: 'Prom/PAX cargado', grupo: 'venta',
    celda: (p, r) => ({ txt: fi(p.f.promPax), color: deMeta(p, r, p.f.promPax, 'promPax') }), total: t => ({ txt: fi(t.general.promPax) }),
  },
  {
    id: 'bebPax', nombre: 'Beb/PAX', grupo: 'consumo',
    celda: (p, r) => ({ txt: p.f.bebPax.toFixed(2), color: deMeta(p, r, p.f.bebPax, 'bebPax') }), total: t => ({ txt: t.general.bebPax.toFixed(2) }),
  },
  {
    id: 'ratioCB', nombre: 'Comida/bebida', grupo: 'consumo',
    celda: ({ f }) => ({ txt: `${f.ratioCB.toFixed(2)}:1`, clase: f.muestraChica ? undefined : ratioCBClass(f.ratioCB) }),
    total: t => ({ txt: `${t.general.ratioCB.toFixed(2)}:1`, clase: ratioCBClass(t.general.ratioCB) }),
  },
  { id: 'promPlato', nombre: 'Prom/plato', grupo: 'consumo', celda: ({ f }) => ({ txt: f.promPlato > 0 ? fi(f.promPlato) : '—' }) },
  { id: 'ticketItem', nombre: 'Ticket/ítem', grupo: 'consumo', celda: ({ f }) => ({ txt: fi(f.ticketItem) }), total: t => ({ txt: fi(t.general.ticketItem) }) },
  { id: 'n5', nombre: 'Tapas cada 10 productos', grupo: 'tapas', ayuda: 'De cada 10 productos de comida de sus mesas, cuántos fueron tapas', ...deTapas(fmtN5, 'n5') },
  { id: 'n6', nombre: 'Tapas en su venta', grupo: 'tapas', ayuda: 'Neta de tapas ÷ neta de comida de sus mesas', ...deTapas(fmtPctTapa, 'n6') },
  { id: 'n7', nombre: 'Mesas con tapa', grupo: 'tapas', ayuda: 'Mesas con al menos una tapa vendida', ...deTapas(fmtPctTapa, 'n7') },
  { id: 'n8', nombre: 'Postres cada 10 productos', grupo: 'tapas', ayuda: 'De cada 10 productos de comida de sus mesas, cuántos fueron postres', ...deTapas(fmtN5, 'n8') },
  { id: 'n9', nombre: 'Mesas con postre', grupo: 'tapas', ayuda: 'Mesas con al menos un postre vendido', ...deTapas(fmtPctTapa, 'n9') },
  { id: 'icp', nombre: 'ICP', grupo: 'evaluacion', celda: ({ icp }) => ({ txt: icp === undefined || icp === null ? '—' : icp === 'barra' ? 'no aplica' : pct1(icp.icp) }) },
  { id: 'pctMeta', nombre: '% meta', grupo: 'evaluacion', celda: ({ ev }) => ({ txt: ev?.pctMeta == null ? '—' : `${ev.pctMeta.toFixed(0)} %` }) },
  { id: 'dias', nombre: 'Días', grupo: 'evaluacion', celda: ({ f }) => ({ txt: String(f.dias) }) },
  { id: 'consistencia', nombre: 'Consistencia', grupo: 'evaluacion', celda: ({ ev }) => ({ txt: ev ? `${ev.consistencia.toFixed(0)} %` : '—' }) },
  { id: 'tendencia', nombre: 'Tendencia', grupo: 'evaluacion', celda: ({ ev }) => ({ txt: ev?.tendencia == null ? '—' : fmtCambio(ev.tendencia) }) },
  { id: 'racha', nombre: 'Racha', grupo: 'evaluacion', celda: ({ ev }) => ({ txt: ev && ev.racha > 0 ? `${ev.racha} d` : '—' }) },
]

export const columnaEquipo = (id: ColumnaEquipo['id']): ColumnaEquipo => COLUMNAS_EQUIPO.find(c => c.id === id)!
/** Las columnas de un grupo; «Evaluación» solo para quien ve el detalle (`veDetalleEquipo`). */
export const columnasDe = (g: GrupoEquipo): ColumnaEquipo[] => COLUMNAS_EQUIPO.filter(c => c.grupo === g)
export const gruposPara = (detalle: boolean) => GRUPOS_EQUIPO.filter(g => detalle || g.id !== 'evaluacion')
/** «4 días · 14,1 % del equipo · muestra chica» */
export const lineaDe = (f: FilaEquipo) => `${f.dias} ${f.dias === 1 ? 'día' : 'días'} · ${pct1(f.pctDelEquipo)} del equipo${f.muestraChica ? ' · muestra chica' : ''}`
