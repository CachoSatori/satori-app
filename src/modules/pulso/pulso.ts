// ── Pulso · fase 1 (SPEC-feed-pulso §2, §3, §8; D1–D11 del dueño del 28-nov, D2 y D3 cambiadas el 29-nov) — PURO ─────
//
// Sin I/O ni Supabase: recibe lo que ya leen las pantallas de Ventas v2 —la lectura del PoS (`cargarLecturaDeRangos`,
// 190), productos (198), tiempos y horas (193), la meta (`ventas_metas`) y el latido (067)— y devuelve las tarjetas del
// día YA ORDENADAS Y CORTADAS.
//
// Reglas que este módulo hace cumplir:
//   · Pulso NO calcula nada propio (§1.3): cada cifra sale de `cifrasDelRango` / `cambioPct` (resumenV2.ts) y de
//     `popularidad`, `mixDelPeriodo`, `categoriaQueMasMovio`, `bebidasPorPersona` (productosV2.ts), `proyectarMes`
//     (proyeccion.ts), `calendario` y `mapaHorasTodos` (tiemposV2.ts), con los períodos de `calcularPeriodo`. Si Pulso y
//     Ventas no coinciden, es un bug (lo cuida la prueba de paridad).
//   · Misma entrada → mismo feed (§1.5): sin azar ni reloj. La fecha la decide `fechaDelPulso` (hora CR) afuera.
//   · Una idea por tarjeta: etiqueta · cifra · un cambio con su base · una frase (§1.1).
//   · Tope (D3, cambiada por el dueño el 29-nov): hasta 12 por día. El aviso del PoS (G11) no cuenta.
//   · Orden (29-nov): avisos y lo del día primero; después semana, quincena y mes (ver `Grupo`).
//   · Ninguna tarjeta de gerencia lleva nombres de personas (§4.1). Fase 1 = solo gerencia (owner, manager, contador).

import { dateCR, fi, horaCR } from '../../shared/utils'
import type { VentasProductosRpc } from '../../shared/api/posNdf'
import { bebidasPorPersona, categoriaQueMasMovio, mixDelPeriodo, popularidad } from '../ventas/productosV2'
import { calcularPeriodo, diaSemana, fechasCortas, sumarDias, type PeriodoV2, type Rango } from '../ventas/periodos'
import {
  avisoCalidad, cambioPct, cifrasDelRango, personasVpp, MUESTRA_CHICA_PERSONAS, UMBRAL_SIN_PAX_PCT, type CifrasRango, type Lectura,
} from '../ventas/resumenV2'
import { calendario, mapaHorasTodos, nombreQuincena } from '../ventas/tiemposV2'
import { mesDe, proyectarMes, rangoDeLecturaProyeccion } from '../ventas/proyeccion'
import { TAMANOS, type TiemposRpc } from '../ventas/tiemposV2Rpc'
import { PRIMERA_JORNADA_POS } from '../ventas/ventasFuente'

// ── Quién ve Pulso (fase 1) ─────────────────────────────────────────────────────────────────

import { ROLES_PULSO } from './rolesPulso'
export { ROLES_PULSO, puedeVerPulso } from './rolesPulso'

// ── Umbrales (§2 y §3; D9 = A: de partida, se recalibran a las dos semanas) ────────────────

/** El Pulso del día D (con los datos de D − 1) está disponible a esta hora CR. Antes se ve el anterior. */
export const HORA_DISPONIBLE_CR = 6
/** G2: cambio mínimo de personas contra la base. */
export const UMBRAL_PERSONAS_PCT = 10
/** G3: cambio mínimo de la venta por persona contra la base. */
export const UMBRAL_VPP_PCT = 5
/** G4: puntaje de «Novedades» = |cambio| ÷ este umbral (la tarjeta sale siempre). */
export const UMBRAL_QUINCENA_PCT = 5
/** G4: sale desde este día transcurrido de la quincena (antes es casi G1). */
export const DIA_MINIMO_QUINCENA = 3
/** G5: unidades de comida del día para que la tarjeta salga. */
export const MINIMO_UNIDADES_COMIDA = 50
/** G5: puntaje si el más pedido cambió contra la base (si no, 0). */
export const PUNTAJE_G5_CAMBIO = 1

/** G6: el ritmo tiene que apartarse de 100 % al menos estos puntos (o es lunes). */
export const UMBRAL_RITMO_PUNTOS = 5
/** G7: mesas medidas en el tamaño con más mesas, y cambio mínimo de la mediana en minutos. */
export const MINIMO_MESAS_TIEMPO = 20
export const UMBRAL_TIEMPO_MIN = 10
/** G8: parte del día que concentra la hora pico para salir aunque no haya cambiado. */
export const UMBRAL_PICO_PCT = 30
/** G10: cambio mínimo del delivery y parte mínima de la venta. */
export const UMBRAL_DELIVERY_PCT = 20
export const PARTE_MINIMA_DELIVERY_PCT = 5
/** G18: cambio mínimo de la parte de la venta de una categoría, en puntos. */
export const UMBRAL_MIX_PUNTOS = 2
/** G19: cambio mínimo de bebidas por persona. */
export const UMBRAL_BEBIDAS = 0.1

/** Tope diario (D3, cambiada por el dueño el 29-nov): hasta 12 tarjetas, sin contar el aviso del PoS. */
export const TOPE_DIARIO = 12

// ── Fecha ───────────────────────────────────────────────────────────────────────────────────

/**
 * La fecha `D` del Pulso que se muestra ahora (hora CR). Desde las 06:00 CR es hoy; antes, ayer (§3, «día no cerrado
 * todavía»). Los datos son de `D − 1` (`N` de `periodos.ts`).
 */
export function fechaDelPulso(ahora: Date = new Date(), horaDisponible = HORA_DISPONIBLE_CR): string {
  const hoy = dateCR(ahora)
  const hora = Number(horaCR(ahora).slice(0, 2))
  return hora < horaDisponible ? sumarDias(hoy, -1) : hoy
}


const DIAS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'] as const
const MESES = ['', 'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre',
  'octubre', 'noviembre', 'diciembre'] as const

/** Hasta cuántos días atrás se puede bajar en el feed (decisión del dueño, 30-nov). */
export const DIAS_ATRAS = 30

/** El día que sigue en el feed después de `ultimo` (el anterior), o `null` si ya se llegó a `DIAS_ATRAS`. */
export function diaSiguienteDelFeed(hoyPulso: string, ultimo: string): string | null {
  return ultimo > sumarDias(hoyPulso, -DIAS_ATRAS) ? sumarDias(ultimo, -1) : null
}

/** «viernes 27 de noviembre». */
export function fechaEnPalabras(d: string): string {
  return `${DIAS[diaSemana(d)]} ${Number(d.slice(8, 10))} de ${MESES[Number(d.slice(5, 7))]}`
}

// ── Los períodos que lee Pulso ──────────────────────────────────────────────────────────────

export interface PeriodosPulso {
  /** «Ayer» = `N`, con sus bases (mismo día de la semana anterior; año pasado, mismo día de semana). */
  ayer:     PeriodoV2
  /** La quincena de `N`, hasta `N`, con la misma quincena del mes anterior a los mismos días transcurridos. */
  quincena: PeriodoV2
  /** Solo los lunes: la semana cerrada (lunes a domingo = `N`), con la anterior y la del año pasado (−364). */
  semana:   PeriodoV2 | null
  /** Solo el día 1: el mes cerrado (el de `N`), con el anterior y el del año pasado (−364). */
  mes:      PeriodoV2 | null
  /** G6: el mes de `N` y lo que hay que leer para proyectarlo (el mes y las 8 semanas de los pesos). */
  mesEnCurso:  Rango
  lecturaMeta: Rango
}

export function periodosDelPulso(D: string): PeriodosPulso {
  const ayer = calcularPeriodo({ tipo: 'ayer', ancla: D })
  const N = ayer.N
  const quincena = calcularPeriodo({ tipo: 'quincena', ancla: D, dia: N })
  const semana = diaSemana(D) === 0 ? calcularPeriodo({ tipo: 'semana', ancla: D, dia: N }) : null
  const mes = Number(D.slice(8, 10)) === 1 ? calcularPeriodo({ tipo: 'mes', ancla: D, dia: N }) : null
  const mesEnCurso = mesDe(N)
  return { ayer, quincena, semana, mes, mesEnCurso, lecturaMeta: rangoDeLecturaProyeccion(mesEnCurso, N) }
}

/** Los rangos que hay que leer de la 190 (se juntan y se estiran en `cargarLecturaDeRangos`). */
export function rangosDelPulso(p: PeriodosPulso): Rango[] {
  const out: Rango[] = [p.ayer, p.quincena]
  for (const b of [p.ayer.bases.anteriorEquivalente, p.ayer.bases.anioMismoDiaSemana, p.quincena.bases.anteriorEquivalente]) {
    if (b) out.push(b)
  }
  for (const c of [p.semana, p.mes]) {
    if (!c) continue
    out.push(c)
    for (const b of [c.bases.anteriorEquivalente, c.bases.anioMismoDiaSemana]) if (b) out.push(b)
  }
  out.push(p.lecturaMeta)
  // El comentario de G1: el mismo día de semana de las últimas 8 semanas (queda dentro del mismo tramo: sin pedido nuevo).
  out.push({ desde: sumarDias(p.ayer.N, -7 * SEMANAS_CONTEXTO), hasta: sumarDias(p.ayer.N, -7) })
  return out.map(r => ({ desde: r.desde, hasta: r.hasta }))
}

// ── La tarjeta ──────────────────────────────────────────────────────────────────────────────

export type TarjetaId =
  | 'G11' | 'G0' | 'G1' | 'G2' | 'G3' | 'G4' | 'G5' | 'G6' | 'G7' | 'G8' | 'G9' | 'G10'
  | 'G13' | 'G12' | 'G16' | 'G17' | 'G18' | 'G19'

/** Orden del catálogo: desempata dentro del grupo. En el grupo 4 ES el orden: semana → quincena → mes. */
const ORDEN_CATALOGO: Record<TarjetaId, number> = {
  G11: 0, G0: 1, G1: 2, G9: 3, G2: 4, G3: 5, G4: 6, G5: 7, G6: 8, G7: 9, G8: 10, G10: 11,
  G13: 12, G12: 13, G16: 14, G17: 15, G18: 16, G19: 17,
}

/**
 * Orden con 12 (decisión del dueño del 29-nov: avisos y lo del día primero, después semana y mes):
 * 0 estado del dato (G11) · 1 ancla (G1 o G0) · 2 alertas del día (G9) · 3 novedades del día, de lo que más cambió a lo
 * que menos (|cambio| ÷ umbral) · 4 cierres de calendario, en orden fijo: semana (G13, G12) → quincena (G16) → mes
 * (G17, G18, G19).
 */
export type Grupo = 0 | 1 | 2 | 3 | 4

export type TonoCambio = 'sube' | 'baja' | 'gris'

export interface Cambio {
  /** «↑ 10 % contra el jueves pasado (20 nov)». La flecha y la palabra van siempre: nunca el color solo. */
  texto: string
  tono:  TonoCambio
}

/** Dónde abre «Ver en Ventas»: «Ayer» de un día, o el rango exacto de la tarjeta (la barra de Ventas: `p=rango`). */
export type EnlaceVentas =
  | { tab: 'resumen' | 'productos' | 'tiempos'; p: 'ayer'; d: string }
  | { tab: 'resumen' | 'productos' | 'tiempos'; p: 'rango'; desde: string; hasta: string }

export interface Tarjeta {
  id:          TarjetaId
  grupo:       Grupo
  /** Solo para «Novedades»: |cambio| ÷ umbral. */
  puntaje:     number
  /** «venta de ayer · Santa Teresa» (en minúsculas, con el local). */
  etiqueta:    string
  cifra:       string
  /** Debajo de la cifra, gris: «incluye 8 % estimado», «unidades de …». */
  nota:        string | null
  cambio:      Cambio | null
  /** Segunda base, en gris (G1: año pasado, mismo día de semana). */
  secundario:  string | null
  frase:       string
  /**
   * El «comentario» del post (decisión del dueño, 30-nov): 2 o 3 líneas que dan CONTEXTO al dato, armadas por plantilla
   * con datos que ya están en la lectura (día de semana, promedio del mes, mesas, el resto del mix…). Sin IA. `null` si
   * no hay con qué armarlo.
   */
  contexto:    string | null
  /** La fecha del DATO, para la cabecera del post: «jueves 26 de noviembre», «semana del 23–29 nov», «noviembre». */
  fechaDato:   string
  /** «Ver en Ventas»: la pestaña y el período de donde sale la cifra. */
  enlace:      EnlaceVentas | null
  roles:       readonly string[]
  /** Con G11: las cifras pueden cambiar («dato incompleto»). */
  incompleto:  boolean
  /** ¿Se puede compartir como imagen? (gerencia: todas las de fase 1). */
  compartible: boolean
}

/** Estado del latido del PoS para el día `N`. */
export type EstadoLatido = 'ok' | 'incompleto' | 'desconocido'

/**
 * ¿El agente leyó el PoS después de que terminó `N`? Si su última lectura es anterior a las 00:00 CR del día siguiente
 * (o nunca leyó), los datos de `N` pueden estar incompletos. Sin latido legible: «desconocido» (no se inventa aviso).
 */
export function estadoLatido(ultimoPollAt: string | null | undefined, N: string, leido: boolean): EstadoLatido {
  if (!leido) return 'desconocido'
  if (!ultimoPollAt) return 'incompleto'
  const t = Date.parse(ultimoPollAt)
  if (!Number.isFinite(t)) return 'incompleto'
  const finDeN = Date.parse(`${sumarDias(N, 1)}T00:00:00-06:00`)
  return t >= finDeN ? 'ok' : 'incompleto'
}

// ── Entrada ─────────────────────────────────────────────────────────────────────────────────

export interface EntradaPulso {
  /** La fecha `D` del Pulso (hora CR). */
  D:           string
  nombreLocal: string
  periodos:    PeriodosPulso
  /** La lectura de la 190 que cubre `rangosDelPulso`. `null` = no se pudo leer (error total). */
  lectura:     Lectura | null
  /** Las dos lecturas de la 198 (ayer y su base). `null` = no se pudo leer (la tarjeta G5 no sale). */
  productos:   { ayer: VentasProductosRpc; base: VentasProductosRpc | null } | null
  latido:      EstadoLatido
  /**
   * Tiempo sentado y horas de ayer y de su base (193). `null` = no se pudo leer (G7 y G8 cuentan como falladas);
   * `ayer: null` = la base no tiene la 193 (no salen, sin aviso). Ausente = no se pidió.
   */
  tiempos?:    { ayer: TiemposRpc | null; base: TiemposRpc | null } | null
  /**
   * Meta del mes de `N` en colones (`ventas_metas`, la misma de «Metas» y de «Resumen»: solo el local principal).
   * 0 = sin meta · `null` = no se pudo leer · ausente = no se pidió (otro local). El día 1, `N` es el último día del mes
   * que cerró: la misma meta sirve a G6 (mes en curso, no sale) y a G17 (mes cerrado).
   */
  meta?:       number | null
  /** El día 1: productos del mes cerrado y del anterior (198), para G18 y G19. `null` = no se pudo leer. */
  productosMes?: { mes: VentasProductosRpc; base: VentasProductosRpc | null } | null
}

export interface ResultadoPulso {
  tarjetas: Tarjeta[]
  /** Tarjetas que no salieron por un error de su fuente (aviso «No se pudieron leer N tarjetas»). */
  fallidas: number
  tope:     number
}

// ── Textos ──────────────────────────────────────────────────────────────────────────────────

const ROLES_G: readonly string[] = ROLES_PULSO

const pctTxt = (x: number) => `${Math.round(Math.abs(x))} %`
const numTxt = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
const anioDe = (d: string) => Number(d.slice(0, 4))

/** «el jueves pasado». */
const diaPasado = (N: string) => `el ${DIAS[diaSemana(N)]} pasado`

function tonoDe(c: number | null, malaNoticiaSiBaja = true): TonoCambio {
  if (c === null || Math.abs(c) < 1) return 'gris'
  if (c > 0) return 'sube'
  return malaNoticiaSiBaja ? 'baja' : 'gris'
}

/** «↑ 10 % contra el jueves pasado (20 nov)» · «= parejo con …» · «sin comparación». */
function textoCambio(c: number | null, contra: string, fechas: string | null, unidad = ''): Cambio {
  if (c === null) return { texto: 'sin comparación', tono: 'gris' }
  const f = fechas ? ` (${fechas})` : ''
  if (Math.abs(c) < 1) return { texto: `= parejo${unidad} con ${contra}${f}`, tono: 'gris' }
  return { texto: `${c > 0 ? '↑' : '↓'} ${pctTxt(c)}${unidad} contra ${contra}${f}`, tono: tonoDe(c) }
}

/** «10 % más que» / «10 % menos que» / «lo mismo que». */
function masMenos(c: number): string {
  if (Math.abs(c) < 1) return 'lo mismo que'
  return `${pctTxt(c)} ${c > 0 ? 'más' : 'menos'} que`
}

const etiqueta = (que: string, local: string) => `${que} · ${local}`

function enlaceDe(tab: 'resumen' | 'productos' | 'tiempos', p: 'ayer', d: string): EnlaceVentas {
  return { tab, p, d }
}

const enlaceRango = (tab: 'resumen' | 'productos' | 'tiempos', r: Rango): EnlaceVentas =>
  ({ tab, p: 'rango', desde: r.desde, hasta: r.hasta })

const decTxt = (x: number) => x.toFixed(1).replace('.', ',')
const mesNombre = (d: string) => MESES[Number(d.slice(5, 7))]
const mayus = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
const horaTxt = (h: number) => `${String(h).padStart(2, '0')}:00`

// ── Las tarjetas ────────────────────────────────────────────────────────────────────────────

interface Ctx {
  e:        EntradaPulso
  incompleto: boolean
  ayer:     CifrasRango
  base:     CifrasRango | null
  baseAnio: CifrasRango | null
}

function base(t: Omit<Tarjeta, 'roles' | 'incompleto' | 'compartible' | 'nota' | 'secundario' | 'contexto' | 'fechaDato'> &
  Partial<Pick<Tarjeta, 'nota' | 'secundario' | 'contexto' | 'fechaDato'>>, incompleto: boolean): Tarjeta {
  // `fechaDato` vacío = la del día del dato (`N`); lo completa `candidatas`.
  return { nota: null, secundario: null, contexto: null, fechaDato: '', ...t, roles: ROLES_G, incompleto, compartible: true }
}

// ── Plantillas del comentario (contexto) ────────────────────────────────────────────────────

const DIAS_PLURAL = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados', 'domingos'] as const
/** «el sábado 14». */
const elDia = (d: string) => `el ${DIAS[diaSemana(d)]} ${Number(d.slice(8, 10))}`
/** Semanas que mira el contexto de G1 (el mismo día de semana). */
export const SEMANAS_CONTEXTO = 8

/**
 * G1: el mismo día de semana de las últimas 8 semanas (promedio de los que abrieron, como mínimo 2) y el promedio por
 * día abierto del mes a la fecha (desde el día 3). Todo con `cifrasDelRango`: los mismos números que «Resumen».
 */
export function contextoG1(l: Lectura, N: string, venta: number): string | null {
  const partes: string[] = []
  const previos = Array.from({ length: SEMANAS_CONTEXTO }, (_, k) => sumarDias(N, -7 * (k + 1)))
    .map(d => cifrasDelRango(l, { desde: d, hasta: d }).totales.ventaNeta)
    .filter(v => v > 0)
  if (previos.length >= 2) {
    const prom = previos.reduce((a, b) => a + b, 0) / previos.length
    const c = cambioPct(venta, prom)
    if (c !== null) {
      partes.push(`Los ${DIAS_PLURAL[diaSemana(N)]} de las últimas ${SEMANAS_CONTEXTO} semanas promediaron ${fi(Math.round(prom))}: ayer quedó ${Math.abs(c) < 1 ? 'parejo' : `${pctTxt(c)} ${c > 0 ? 'arriba' : 'abajo'}`}.`)
    }
  }
  if (Number(N.slice(8, 10)) >= 3) {
    const mes = cifrasDelRango(l, { desde: `${N.slice(0, 8)}01`, hasta: N })
    if (mes.ventaPorDiaAbierto !== null) {
      partes.push(`En ${mesNombre(N)} el promedio por día abierto va en ${fi(Math.round(mes.ventaPorDiaAbierto))}.`)
    }
  }
  return partes.length ? partes.join(' ') : null
}

/** Mesas de salón con personas cargadas (sin dueños, regalías totales ni las que quedaron sin pax). */
const mesasConPax = (c: CifrasRango) => c.vpp.facturasSalon - c.vpp.mesasDuenos - c.vpp.regaliasTotales - c.vpp.facturasSinPax
const personasPorMesa = (c: CifrasRango): number | null => (mesasConPax(c) > 0 ? c.vpp.personasCargadas / mesasConPax(c) : null)

function g11(e: EntradaPulso): Tarjeta {
  return base({
    id: 'G11', grupo: 0, puntaje: 0,
    etiqueta: etiqueta('datos del PoS', e.nombreLocal),
    cifra: 'Faltan datos',
    cambio: null,
    frase: `Faltan datos de ayer: el PoS no respondió después del cierre del ${fechaEnPalabras(e.periodos.ayer.N)}. Las cifras pueden cambiar.`,
    contexto: 'Cuando el PoS mande lo que falta, el Pulso se vuelve a armar solo con las cifras completas.',
    enlace: null,
  }, true)
}

function g0(e: EntradaPulso, incompleto: boolean): Tarjeta {
  return base({
    id: 'G0', grupo: 1, puntaje: 0,
    etiqueta: etiqueta('venta de ayer', e.nombreLocal),
    cifra: fi(0),
    cambio: null,
    frase: `Ayer no hubo ventas en ${e.nombreLocal}.`,
    contexto: 'El PoS no registró ninguna factura ese día. Si el local abrió, conviene revisar el agente del PoS.',
    enlace: enlaceDe('resumen', 'ayer', e.periodos.ayer.N),
  }, incompleto)
}

/** G1 · Venta de ayer (ancla). */
function g1({ e, incompleto, ayer, base: b, baseAnio }: Ctx): Tarjeta {
  const N = e.periodos.ayer.N
  const bA = e.periodos.ayer.bases.anteriorEquivalente
  const c = b ? cambioPct(ayer.totales.ventaNeta, b.totales.ventaNeta) : null
  const cAnio = baseAnio ? cambioPct(ayer.totales.ventaNeta, baseAnio.totales.ventaNeta) : null
  const monto = fi(ayer.totales.ventaNeta)
  const frase = c === null
    ? `Ayer se vendieron ${monto}. No hay con qué comparar: ${diaPasado(N)} no hubo ventas del PoS.`
    : `Ayer se vendieron ${monto}: ${masMenos(c)} ${diaPasado(N)}.`
  const bAnio = e.periodos.ayer.bases.anioMismoDiaSemana
  const secundario = cAnio === null || !bAnio ? null
    : `Año pasado, mismo día de semana (${fechasCortas(bAnio, anioDe(e.D))}): ${Math.abs(cAnio) < 1 ? '= parejo' : `${cAnio > 0 ? '↑' : '↓'} ${pctTxt(cAnio)}`}`
  return base({
    id: 'G1', grupo: 1, puntaje: 0,
    etiqueta: etiqueta('venta de ayer', e.nombreLocal),
    cifra: monto,
    cambio: textoCambio(c, diaPasado(N), bA ? fechasCortas(bA, anioDe(e.D)) : null),
    secundario,
    frase,
    contexto: e.lectura ? contextoG1(e.lectura, N, ayer.totales.ventaNeta) : null,
    enlace: enlaceDe('resumen', 'ayer', N),
  }, incompleto)
}

/** G2 · Personas. Sale si el cambio es ≥ 10 % contra el mismo día de la semana anterior. */
function g2({ e, incompleto, ayer, base: b }: Ctx): Tarjeta | null {
  if (!b) return null
  const c = cambioPct(ayer.totales.pax, b.totales.pax)
  if (c === null || Math.abs(c) < UMBRAL_PERSONAS_PCT) return null
  const N = e.periodos.ayer.N
  const bA = e.periodos.ayer.bases.anteriorEquivalente
  const dif = Math.round(ayer.totales.pax - b.totales.pax)
  return base({
    id: 'G2', grupo: 3, puntaje: Math.abs(c) / UMBRAL_PERSONAS_PCT,
    etiqueta: etiqueta('personas de ayer', e.nombreLocal),
    cifra: numTxt(ayer.totales.pax),
    cambio: textoCambio(c, diaPasado(N), bA ? fechasCortas(bA, anioDe(e.D)) : null),
    frase: `Entraron ${numTxt(ayer.totales.pax)} personas, ${numTxt(Math.abs(dif))} ${dif > 0 ? 'más' : 'menos'} que ${diaPasado(N)}.`,
    contexto: (() => {
      const a = personasPorMesa(ayer), pb = personasPorMesa(b)
      if (a === null) return null
      return `Fueron ${numTxt(mesasConPax(ayer))} mesas de salón con personas cargadas: ${decTxt(a)} personas por mesa${pb === null ? '' : ` (${diaPasado(N)}, ${decTxt(pb)})`}.`
    })(),
    enlace: enlaceDe('resumen', 'ayer', N),
  }, incompleto)
}

/** G3 · Venta por persona (la única, D4). Cambio ≥ 5 % y 100 personas o más de cada lado. */
function g3({ e, incompleto, ayer, base: b }: Ctx): Tarjeta | null {
  if (!b || ayer.vpp.valor === null) return null
  if (personasVpp(ayer) < MUESTRA_CHICA_PERSONAS || personasVpp(b) < MUESTRA_CHICA_PERSONAS) return null
  const c = cambioPct(ayer.vpp.valor, b.vpp.valor)
  if (c === null || Math.abs(c) < UMBRAL_VPP_PCT) return null
  const N = e.periodos.ayer.N
  const bA = e.periodos.ayer.bases.anteriorEquivalente
  const cGente = cambioPct(ayer.totales.pax, b.totales.pax)
  const gente = cGente === null ? '' : Math.abs(cGente) < 2 ? ' Entró la misma gente.'
    : cGente > 0 ? ' Entró más gente.' : ' Entró menos gente.'
  const estimado = Math.round(ayer.vpp.pctEstimado)
  return base({
    id: 'G3', grupo: 3, puntaje: Math.abs(c) / UMBRAL_VPP_PCT,
    etiqueta: etiqueta('venta por persona de ayer', e.nombreLocal),
    cifra: fi(ayer.vpp.valor),
    nota: estimado > 0 ? `incluye ${estimado} % estimado` : null,
    cambio: textoCambio(c, diaPasado(N), bA ? fechasCortas(bA, anioDe(e.D)) : null),
    frase: `Cada persona dejó ${fi(ayer.vpp.valor)}: ${masMenos(c)} ${diaPasado(N)}.${gente}`,
    contexto: `La venta de salón fue ${fi(Math.round(ayer.vpp.netaSalon))} entre ${numTxt(personasVpp(ayer))} personas${estimado > 0 ? `, ${estimado} % estimadas` : ''}. Las mesas de dueños y las regalías totales no cuentan.`,
    enlace: enlaceDe('resumen', 'ayer', N),
  }, incompleto)
}

/**
 * G4 · Quincena a la fecha y G16 · Cierre de quincena: UNA sola función, así no se duplican. G4 sale desde el día 3 de
 * la quincena, contra la misma quincena del mes anterior a los mismos días transcurridos (mismo largo). El día que la
 * quincena cierra (D = 1 o 16) sale G16, con los cierres de calendario, y compara la VENTA POR DÍA ABIERTO
 * (`ventaPorDiaAbierto`): la 2.ª quincena tiene de 13 a 16 días según el mes, y comparar el total daría un cambio que es
 * solo el largo del mes.
 */
function g4(e: EntradaPulso, l: Lectura, incompleto: boolean): Tarjeta | null {
  const q = e.periodos.quincena
  const cerrada = !q.enCurso
  if (!cerrada && q.dias < DIA_MINIMO_QUINCENA) return null
  const p = cifrasDelRango(l, q)
  if (p.totales.ventaNeta <= 0) return null
  const bq = q.bases.anteriorEquivalente
  const b = bq ? cifrasDelRango(l, bq) : null
  const c = !b ? null
    : cerrada ? cambioPct(p.ventaPorDiaAbierto, b.ventaPorDiaAbierto)
    : cambioPct(p.totales.ventaNeta, b.totales.ventaNeta)
  const nombre = nombreQuincena(q)
  const nombreBase = bq ? nombreQuincena({ natural: { desde: bq.desde, hasta: bq.hasta }, ancla: e.D }) : null
  const fechasBase = bq ? fechasCortas(bq, anioDe(e.D)) : null
  const monto = fi(p.totales.ventaNeta)
  const contra = nombreBase ? `la ${nombreBase}${cerrada ? '' : ' a la misma fecha'}` : ''
  const mayus = nombre.charAt(0).toUpperCase() + nombre.slice(1)
  const porDia = cerrada ? ' por día' : ''
  const cabeza = cerrada
    ? `La ${nombre} cerró en ${monto} (${fi(p.ventaPorDiaAbierto)} por día abierto)`
    : `La ${nombre} va en ${monto}`
  let frase: string
  if (c === null) frase = `${cabeza}. Sin comparación: no hay ventas en la quincena anterior.`
  else if (Math.abs(c) < 1) frase = `${cabeza}, pareja${porDia} con ${contra} (${fechasBase}).`
  else frase = `${cabeza}, ${pctTxt(c)} ${c > 0 ? 'arriba' : 'abajo'}${porDia} de ${contra} (${fechasBase}).`
  return base({
    id: cerrada ? 'G16' : 'G4', grupo: cerrada ? 4 : 3, puntaje: c === null ? 0 : Math.abs(c) / UMBRAL_QUINCENA_PCT,
    etiqueta: etiqueta(cerrada ? 'cierre de quincena' : 'quincena a la fecha', e.nombreLocal),
    cifra: monto,
    nota: `${mayus}${cerrada ? `, ${fi(p.ventaPorDiaAbierto)} por día abierto` : `, ${q.dias} ${q.dias === 1 ? 'día' : 'días'}`}`,
    cambio: textoCambio(c, contra || 'la quincena anterior', fechasBase, porDia),
    frase,
    fechaDato: cerrada ? nombre : '',
    contexto: cerrada
      ? (() => {
          const mejor = calendario(p.dias, q).mejor
          return `Tuvo ${p.diasAbiertos} ${p.diasAbiertos === 1 ? 'día abierto' : 'días abiertos'}.${mejor ? ` El mejor fue ${elDia(mejor.fecha)}, con ${fi(mejor.ventaNeta)}.` : ''}`
        })()
      : `Van ${p.diasAbiertos} ${p.diasAbiertos === 1 ? 'día abierto' : 'días abiertos'}, ${fi(Math.round(p.ventaPorDiaAbierto ?? 0))} por día${b?.ventaPorDiaAbierto && nombreBase ? `; la ${nombreBase} iba en ${fi(Math.round(b.ventaPorDiaAbierto))} por día` : ''}.`,
    // «Ver en Ventas» abre EXACTAMENTE el rango de la tarjeta (también para días anteriores y antes de las 06:00).
    enlace: { tab: 'resumen', p: 'rango', desde: q.desde, hasta: q.hasta },
  }, incompleto)
}

/** G5 · Lo más pedido ayer (D11 = A): por unidades, solo comida, con la bebida en la frase. */
function g5(e: EntradaPulso, prod: NonNullable<EntradaPulso['productos']>, incompleto: boolean): Tarjeta | null {
  const comida = popularidad(prod.ayer, 'comida').productos
  const total = comida.reduce((s, p) => s + p.servidas, 0)
  if (total < MINIMO_UNIDADES_COMIDA || comida.length === 0) return null
  const [primero, segundo] = comida
  const bebida = popularidad(prod.ayer, 'bebida').productos[0]
  const N = e.periodos.ayer.N
  let cambio: Cambio
  let cambio1 = false
  if (!prod.base) cambio = { texto: 'sin comparación', tono: 'gris' }
  else {
    const lugar = popularidad(prod.base, 'comida').productos.findIndex(p => p.clave === primero.clave)
    if (lugar === 0) cambio = { texto: `= también fue el primero ${diaPasado(N)}`, tono: 'gris' }
    else {
      cambio1 = true
      cambio = lugar === -1
        ? { texto: `primero nuevo: ${diaPasado(N)} no se pidió`, tono: 'gris' }
        : { texto: `primero nuevo: ${diaPasado(N)} iba ${lugar + 1}.º`, tono: 'gris' }
    }
  }
  const partes = [`El más pedido fue ${primero.nombre}: ${numTxt(primero.servidas)} unidades.`]
  if (segundo) partes.push(`Segundo, ${segundo.nombre}.`)
  if (bebida) partes.push(`En bebidas, ${bebida.nombre} (${numTxt(bebida.servidas)}).`)
  return base({
    id: 'G5', grupo: 3, puntaje: cambio1 ? PUNTAJE_G5_CAMBIO : 0,
    etiqueta: etiqueta('lo más pedido ayer', e.nombreLocal),
    cifra: numTxt(primero.servidas),
    nota: `unidades de ${primero.nombre}`,
    cambio,
    frase: partes.join(' '),
    contexto: (() => {
      const k = Math.min(3, comida.length)
      if (k < 2) return null
      const suma = comida.slice(0, k).reduce((s2, x) => s2 + x.servidas, 0)
      return `Los ${k === 3 ? 'tres' : 'dos'} primeros suman ${numTxt(suma)} de las ${numTxt(total)} unidades de comida (${Math.round((suma / total) * 100)} %).`
    })(),
    enlace: enlaceDe('productos', 'ayer', N),
  }, incompleto)
}

// ── Tarjetas del día que se sumaron el 29-nov (G6–G10) ──────────────────────────────────────

/** G6 · Meta del mes. Solo con meta. Sale si el ritmo se aparta 5 puntos o más de 100 %, o los lunes. */
function g6(e: EntradaPulso, l: Lectura, meta: number, incompleto: boolean): Tarjeta | null {
  if (!(meta > 0)) return null
  const { mesEnCurso: mes, lecturaMeta, ayer } = e.periodos
  const N = ayer.N
  const netaPorDia = new Map(cifrasDelRango(l, lecturaMeta).dias.map(d => [d.fecha, d.ventaNeta]))
  const p = proyectarMes({ meta, mes, N, netaPorDia, primerDiaConDatos: PRIMERA_JORNADA_POS })
  if (p.estado !== 'enCurso' || p.ritmo === null || p.avancePct === null) return null
  const puntos = (p.ritmo - 1) * 100
  if (Math.abs(puntos) < UMBRAL_RITMO_PUNTOS && diaSemana(e.D) !== 0) return null
  const parte = Math.round(p.parteDelMes * 100)
  const rango = p.ponderada && p.rango > 0 ? ` (± ${fi(p.rango)})` : ''
  return base({
    id: 'G6', grupo: 3, puntaje: Math.abs(puntos) / UMBRAL_RITMO_PUNTOS,
    etiqueta: etiqueta(`meta de ${mesNombre(N)}`, e.nombreLocal),
    cifra: `${Math.round(p.avancePct)} %`,
    nota: `de la meta (${fi(p.meta)}), con el ${parte} % del mes`,
    cambio: Math.abs(puntos) < 1
      ? { texto: '= ritmo justo para la meta', tono: 'gris' }
      : { texto: `${puntos > 0 ? '↑' : '↓'} ritmo ${Math.round(p.ritmo * 100)} % de lo que tocaba a la fecha`, tono: puntos > 0 ? 'sube' : 'baja' },
    frase: `Vas al ${Math.round(p.avancePct)} % de la meta con el ${parte} % del mes. A este ritmo cerrás en ${fi(p.proyeccion)}${rango}.`,
    contexto: p.necesarioPorDia === 0 || p.necesarioPorDia === null
      ? 'La meta del mes ya está cumplida.'
      : `Faltan ${p.diasQueFaltan} ${p.diasQueFaltan === 1 ? 'día' : 'días'}: para llegar a la meta hacen falta ${fi(Math.round(p.necesarioPorDia))} por día.`,
    enlace: enlaceRango('resumen', { desde: mes.desde, hasta: N }),
  }, incompleto)
}

/**
 * G7 · Tiempo en mesa: mediana del tamaño de mesa con más mesas ayer. 20 mesas o más y cambio de 10 minutos o más.
 * Empate en cantidad de mesas: gana el tamaño más chico (orden fijo de `tamano`), no el orden en que responde la 193.
 */
function g7(e: EntradaPulso, t: { ayer: TiemposRpc; base: TiemposRpc | null }, incompleto: boolean): Tarjeta | null {
  const top = [...t.ayer.sentados].filter(x => Number.isFinite(x.mediana)).sort((a, b) => b.n - a.n || a.tamano.localeCompare(b.tamano))[0]
  if (!top || top.n < MINIMO_MESAS_TIEMPO) return null
  const b = t.base?.sentados.find(x => x.tamano === top.tamano)
  if (!b || !Number.isFinite(b.mediana) || b.n <= 0) return null
  const dif = Math.round(top.mediana - b.mediana)
  if (Math.abs(dif) < UMBRAL_TIEMPO_MIN) return null
  const N = e.periodos.ayer.N
  const tam = TAMANOS.find(x => x.id === top.tamano)?.label ?? top.tamano
  const bA = e.periodos.ayer.bases.anteriorEquivalente
  return base({
    id: 'G7', grupo: 3, puntaje: Math.abs(dif) / UMBRAL_TIEMPO_MIN,
    etiqueta: etiqueta('tiempo en mesa de ayer', e.nombreLocal),
    cifra: `${Math.round(top.mediana)} min`,
    nota: `mesas de ${tam} · ${top.n} mesas`,
    // Más o menos tiempo sentado no es bueno ni malo por sí solo: va en gris, con flecha y palabra.
    cambio: { texto: `${dif > 0 ? '↑' : '↓'} ${Math.abs(dif)} min contra ${diaPasado(N)}${bA ? ` (${fechasCortas(bA, anioDe(e.D))})` : ''}`, tono: 'gris' },
    frase: `Las mesas de ${tam} estuvieron ${Math.round(top.mediana)} minutos, ${Math.abs(dif)} ${dif > 0 ? 'más' : 'menos'} que ${diaPasado(N)}.`,
    contexto: `Se midieron ${top.n} mesas de ${tam}. Es el tiempo desde que se abre la cuenta hasta que se cobra, no el de cocina.`,
    enlace: enlaceDe('tiempos', 'ayer', N),
  }, incompleto)
}

/** La hora pico de un día (todos los canales, 193) y su parte de la venta del día, con `mapaHorasTodos`. */
function picoDelDia(t: TiemposRpc, dia: string): { hora: number; pct: number; segunda: { hora: number; pct: number } | null } | null {
  const abiertos = [0, 0, 0, 0, 0, 0, 0]
  abiertos[diaSemana(dia)] = 1
  const m = mapaHorasTodos(t.horas, { desde: dia, hasta: dia }, abiertos)
  if (m.totalSalon <= 0 || m.horas.length === 0) return null
  const fila = m.celdas[diaSemana(dia)]
  const hora = m.horas.reduce((x, h) => (fila[h] > fila[x] ? h : x), m.horas[0])
  const resto = m.horas.filter(h => h !== hora && fila[h] > 0)
  const h2 = resto.length ? resto.reduce((x, h) => (fila[h] > fila[x] ? h : x), resto[0]) : null
  return {
    hora, pct: (fila[hora] / m.totalSalon) * 100,
    segunda: h2 === null ? null : { hora: h2, pct: (fila[h2] / m.totalSalon) * 100 },
  }
}

/** G8 · Hora pico. Sale si la hora pico cambió contra la base o concentra 30 % o más de la venta del día. */
function g8(e: EntradaPulso, t: { ayer: TiemposRpc; base: TiemposRpc | null }, incompleto: boolean): Tarjeta | null {
  const N = e.periodos.ayer.N
  const bA = e.periodos.ayer.bases.anteriorEquivalente
  const p = picoDelDia(t.ayer, N)
  if (!p) return null
  const pb = t.base && bA ? picoDelDia(t.base, bA.desde) : null
  const cambio = pb !== null && pb.hora !== p.hora
  if (!cambio && p.pct < UMBRAL_PICO_PCT) return null
  const pct = Math.round(p.pct)
  return base({
    id: 'G8', grupo: 3, puntaje: cambio ? 1 : p.pct / UMBRAL_PICO_PCT,
    etiqueta: etiqueta('hora pico de ayer', e.nombreLocal),
    cifra: horaTxt(p.hora),
    nota: `el ${pct} % de la venta del día`,
    cambio: pb === null ? { texto: 'sin comparación', tono: 'gris' }
      : cambio ? { texto: `${diaPasado(N)} fue a las ${horaTxt(pb.hora)}`, tono: 'gris' }
      : { texto: `= misma hora pico que ${diaPasado(N)}`, tono: 'gris' },
    frase: `El pico fue a las ${horaTxt(p.hora)}, con el ${pct} % de la venta del día.${cambio ? ` ${mayus(diaPasado(N))} había sido a las ${horaTxt(pb!.hora)}.` : ''}`,
    contexto: p.segunda
      ? `La hora que le siguió fue las ${horaTxt(p.segunda.hora)}, con el ${Math.round(p.segunda.pct)} %. Cuenta todos los canales, delivery incluido.`
      : 'Cuenta todos los canales, delivery incluido.',
    enlace: enlaceDe('tiempos', 'ayer', N),
  }, incompleto)
}

/** G9 · Mesas sin personas cargadas (alerta): solo si pasa el 5 % (`avisoCalidad`, el mismo aviso de «Resumen»). */
function g9({ e, incompleto, ayer }: Ctx): Tarjeta | null {
  const a = avisoCalidad(ayer)
  if (!a.supera) return null
  const pct = Math.round(a.pctSinPax)
  return base({
    id: 'G9', grupo: 2, puntaje: 0,
    etiqueta: etiqueta('mesas sin personas cargadas', e.nombreLocal),
    cifra: `${pct} %`,
    nota: `${ayer.vpp.facturasSinPax} de ${ayer.vpp.facturasSalon - ayer.vpp.mesasDuenos - ayer.vpp.regaliasTotales} mesas de salón de ayer`,
    cambio: { texto: `↑ arriba del límite de ${UMBRAL_SIN_PAX_PCT} %`, tono: 'baja' },
    // Sin nombres: el detalle por salonero queda en «Resumen».
    frase: `Al ${pct} % de las mesas de ayer le faltó cargar las personas. La venta por persona de ayer lleva más estimación.`,
    contexto: 'Sin personas cargadas, la venta por persona se estima con mesas parecidas. El detalle de cada mesa está en «Resumen».',
    enlace: enlaceDe('resumen', 'ayer', e.periodos.ayer.N),
  }, incompleto)
}

/** G10 · Delivery: cambio de 20 % o más contra la base y 5 % o más de la venta. */
function g10({ e, incompleto, ayer, base: b }: Ctx): Tarjeta | null {
  if (!b || ayer.totales.ventaNeta <= 0) return null
  const d = ayer.totales.delivery
  const parte = (d / ayer.totales.ventaNeta) * 100
  const c = cambioPct(d, b.totales.delivery)
  if (c === null || Math.abs(c) < UMBRAL_DELIVERY_PCT || parte < PARTE_MINIMA_DELIVERY_PCT) return null
  const N = e.periodos.ayer.N
  const bA = e.periodos.ayer.bases.anteriorEquivalente
  return base({
    id: 'G10', grupo: 3, puntaje: Math.abs(c) / UMBRAL_DELIVERY_PCT,
    etiqueta: etiqueta('delivery de ayer', e.nombreLocal),
    cifra: fi(d),
    nota: `el ${Math.round(parte)} % de la venta`,
    cambio: textoCambio(c, diaPasado(N), bA ? fechasCortas(bA, anioDe(e.D)) : null),
    frase: `El delivery fue el ${Math.round(parte)} % de la venta: ${masMenos(c)} ${diaPasado(N)}.`,
    contexto: `${mayus(diaPasado(N))} el delivery fue ${fi(b.totales.delivery)}, el ${Math.round((b.totales.delivery / b.totales.ventaNeta) * 100)} % de la venta. El resto de ayer, ${fi(ayer.totales.ventaNeta - d)}, fue salón y para llevar.`,
    enlace: enlaceDe('resumen', 'ayer', N),
  }, incompleto)
}

// ── Cierres de calendario (G12, G13, G17–G19) ───────────────────────────────────────────────

/** G13 · Semana cerrada (lunes): la venta neta de lunes a domingo contra la anterior; en gris, el año pasado. */
function g13(e: EntradaPulso, l: Lectura, s: PeriodoV2, incompleto: boolean): Tarjeta | null {
  const p = cifrasDelRango(l, s)
  if (p.totales.ventaNeta <= 0) return null
  const bA = s.bases.anteriorEquivalente
  const bY = s.bases.anioMismoDiaSemana
  const c = bA ? cambioPct(p.totales.ventaNeta, cifrasDelRango(l, bA).totales.ventaNeta) : null
  const cY = bY ? cambioPct(p.totales.ventaNeta, cifrasDelRango(l, bY).totales.ventaNeta) : null
  const fA = bA ? fechasCortas(bA, anioDe(e.D)) : null
  const tramo = c === null ? '' : Math.abs(c) < 1 ? `, pareja con la anterior (${fA})` : `, ${pctTxt(c)} ${c > 0 ? 'arriba' : 'abajo'} de la anterior (${fA})`
  return base({
    id: 'G13', grupo: 4, puntaje: 0,
    etiqueta: etiqueta('semana cerrada', e.nombreLocal),
    cifra: fi(p.totales.ventaNeta),
    nota: `lunes a domingo, ${fechasCortas(s, anioDe(e.D))}`,
    cambio: textoCambio(c, 'la semana anterior', fA),
    secundario: cY === null || !bY ? null
      : `Año pasado, misma semana (${fechasCortas(bY, anioDe(e.D))}): ${Math.abs(cY) < 1 ? '= parejo' : `${cY > 0 ? '↑' : '↓'} ${pctTxt(cY)}`}`,
    frase: `La semana cerró en ${fi(p.totales.ventaNeta)}${tramo}.`,
    fechaDato: `semana del ${fechasCortas(s, anioDe(e.D))}`,
    contexto: (() => {
      const bv = bA ? cifrasDelRango(l, bA).ventaPorDiaAbierto : null
      return `Promedió ${fi(Math.round(p.ventaPorDiaAbierto ?? 0))} por día abierto (${p.diasAbiertos} ${p.diasAbiertos === 1 ? 'día' : 'días'})${bv ? `; la anterior, ${fi(Math.round(bv))}` : ''}.`
    })(),
    enlace: enlaceRango('resumen', s),
  }, incompleto)
}

/** G12 · Mejor día de la semana (lunes): `calendario(...).mejor`, y si fue el mismo día de semana que la anterior. */
function g12(e: EntradaPulso, l: Lectura, s: PeriodoV2, incompleto: boolean): Tarjeta | null {
  const mejor = calendario(cifrasDelRango(l, s).dias, s).mejor
  if (!mejor) return null
  const bA = s.bases.anteriorEquivalente
  const antes = bA ? calendario(cifrasDelRango(l, bA).dias, bA).mejor : null
  const dia = DIAS[diaSemana(mejor.fecha)]
  const diaAntes = antes ? DIAS[diaSemana(antes.fecha)] : null
  const igual = diaAntes === dia
  return base({
    id: 'G12', grupo: 4, puntaje: 0,
    etiqueta: etiqueta('mejor día de la semana', e.nombreLocal),
    cifra: fi(mejor.ventaNeta),
    nota: `${dia} ${Number(mejor.fecha.slice(8, 10))}`,
    cambio: diaAntes === null ? { texto: 'sin comparación', tono: 'gris' }
      : igual ? { texto: `= también el ${dia} la semana pasada`, tono: 'gris' }
      : { texto: `la semana pasada fue el ${diaAntes}`, tono: 'gris' },
    frase: `El ${dia} fue el mejor día: ${fi(mejor.ventaNeta)}.${diaAntes === null ? '' : igual ? ' La semana pasada también.' : ` La semana pasada había sido el ${diaAntes}.`}`,
    fechaDato: `semana del ${fechasCortas(s, anioDe(e.D))}`,
    contexto: (() => {
      const total = cifrasDelRango(l, s).totales.ventaNeta
      return total > 0 ? `Fue el ${Math.round((mejor.ventaNeta / total) * 100)} % de la venta de la semana (${fi(total)}).` : null
    })(),
    enlace: enlaceRango('resumen', s),
  }, incompleto)
}

/**
 * G17 · Mes cerrado (día 1). Compara la VENTA POR DÍA ABIERTO contra el mes anterior (los meses tienen de 28 a 31
 * días: la misma regla que G16); el total va en la cifra y, si hay meta, cuánto se llegó.
 */
function g17(e: EntradaPulso, l: Lectura, m: PeriodoV2, meta: number | null | undefined, incompleto: boolean): Tarjeta | null {
  const p = cifrasDelRango(l, m)
  if (p.totales.ventaNeta <= 0) return null
  const bA = m.bases.anteriorEquivalente
  const bY = m.bases.anioMismoDiaSemana
  const b = bA ? cifrasDelRango(l, bA) : null
  const c = b ? cambioPct(p.ventaPorDiaAbierto, b.ventaPorDiaAbierto) : null
  const cY = bY ? cambioPct(p.ventaPorDiaAbierto, cifrasDelRango(l, bY).ventaPorDiaAbierto) : null
  const nombre = mayus(mesNombre(m.desde))
  const nombreBase = bA ? mesNombre(bA.desde) : ''
  const fA = bA ? fechasCortas(bA, anioDe(e.D)) : null
  const conMeta = meta && meta > 0 ? ` Llegó al ${Math.round((p.totales.ventaNeta / meta) * 100)} % de la meta.` : ''
  const tramo = c === null ? '' : Math.abs(c) < 1 ? `, parejo por día con ${nombreBase}` : `, ${pctTxt(c)} ${c > 0 ? 'arriba' : 'abajo'} por día de ${nombreBase}`
  return base({
    id: 'G17', grupo: 4, puntaje: 0,
    etiqueta: etiqueta('mes cerrado', e.nombreLocal),
    cifra: fi(p.totales.ventaNeta),
    nota: `${nombre}, ${fi(p.ventaPorDiaAbierto)} por día abierto`,
    cambio: textoCambio(c, nombreBase || 'el mes anterior', fA, ' por día'),
    secundario: cY === null || !bY ? null
      : `Año pasado, mismos días de semana: ${Math.abs(cY) < 1 ? '= parejo' : `${cY > 0 ? '↑' : '↓'} ${pctTxt(cY)}`} por día`,
    frase: `${nombre} cerró en ${fi(p.totales.ventaNeta)} (${fi(p.ventaPorDiaAbierto)} por día abierto)${tramo}.${conMeta}`,
    fechaDato: mesNombre(m.desde),
    contexto: (() => {
      const mejor = calendario(p.dias, m).mejor
      return `Tuvo ${p.diasAbiertos} días abiertos.${mejor ? ` El mejor fue ${elDia(mejor.fecha)}, con ${fi(mejor.ventaNeta)}.` : ''}`
    })(),
    enlace: enlaceRango('resumen', m),
  }, incompleto)
}

/** G18 · La categoría que movió el mes (día 1): `categoriaQueMasMovio`; solo si cambió 2 puntos o más. */
function g18(e: EntradaPulso, m: PeriodoV2, pm: { mes: VentasProductosRpc; base: VentasProductosRpc | null }, incompleto: boolean): Tarjeta | null {
  if (!pm.base) return null
  const actual = mixDelPeriodo(pm.mes)
  const previo = mixDelPeriodo(pm.base)
  const { categoria, puntos } = categoriaQueMasMovio(actual, previo)
  if (!categoria || puntos === null || Math.abs(puntos) < UMBRAL_MIX_PUNTOS) return null
  const antes = (previo.categorias.find(c => c.categoria === categoria.categoria)?.participacion ?? 0) * 100
  const ahora = (actual.categorias.find(c => c.categoria === categoria.categoria)?.participacion ?? 0) * 100
  const rot = categoria.rotulo || categoria.categoria
  const nombreBase = m.bases.anteriorEquivalente ? mesNombre(m.bases.anteriorEquivalente.desde) : 'el mes anterior'
  return base({
    id: 'G18', grupo: 4, puntaje: 0,
    etiqueta: etiqueta('la categoría que movió el mes', e.nombreLocal),
    cifra: `${Math.round(ahora)} %`,
    nota: `${rot}: parte de la venta de ${mesNombre(m.desde)}`,
    cambio: { texto: `${puntos > 0 ? '↑' : '↓'} ${decTxt(Math.abs(puntos))} puntos contra ${nombreBase}`, tono: 'gris' },
    frase: `${mayus(rot)} pasó del ${Math.round(antes)} % al ${Math.round(ahora)} % de la venta.`,
    fechaDato: mesNombre(m.desde),
    contexto: `Así quedó la venta de ${mesNombre(m.desde)}: ${[...actual.categorias].sort((x, y) => y.participacion - x.participacion).slice(0, 3)
      .map(x => `${x.rotulo || x.categoria} ${Math.round(x.participacion * 100)} %`).join(', ')}.`,
    enlace: enlaceRango('productos', m),
  }, incompleto)
}

/** G19 · Bebidas por persona del mes (día 1): `bebidasPorPersona` con las personas de la venta por persona (D4). */
function g19(e: EntradaPulso, l: Lectura, m: PeriodoV2, pm: { mes: VentasProductosRpc; base: VentasProductosRpc | null }, incompleto: boolean): Tarjeta | null {
  const bA = m.bases.anteriorEquivalente
  if (!pm.base || !bA) return null
  const cm = cifrasDelRango(l, m)
  const bm = bebidasPorPersona(pm.mes, personasVpp(cm))
  const a = bm.valor
  const b = bebidasPorPersona(pm.base, personasVpp(cifrasDelRango(l, bA))).valor
  if (a === null || b === null) return null
  const dif = Math.round((a - b) * 10) / 10
  if (Math.abs(dif) < UMBRAL_BEBIDAS) return null
  const nombreBase = mesNombre(bA.desde)
  return base({
    id: 'G19', grupo: 4, puntaje: 0,
    etiqueta: etiqueta('bebidas por persona del mes', e.nombreLocal),
    cifra: decTxt(a),
    nota: `bebidas por persona de salón en ${mesNombre(m.desde)}`,
    cambio: { texto: `${dif > 0 ? '↑' : '↓'} ${decTxt(Math.abs(dif))} contra ${nombreBase} (${decTxt(b)})`, tono: dif > 0 ? 'sube' : 'baja' },
    frase: `Cada persona tomó ${decTxt(a)} bebidas, ${decTxt(Math.abs(dif))} ${dif > 0 ? 'más' : 'menos'} que en ${nombreBase}.`,
    fechaDato: mesNombre(m.desde),
    contexto: `En salón se vendieron ${numTxt(bm.vendidas)} bebidas para ${numTxt(personasVpp(cm))} personas${Math.round(cm.vpp.pctEstimado) > 0 ? ` (${Math.round(cm.vpp.pctEstimado)} % de las personas, estimadas)` : ''}.`,
    enlace: enlaceRango('productos', m),
  }, incompleto)
}

// ── Selección (§3): función pura, misma entrada → mismo feed ────────────────────────────────

/** Ordena por grupo, puntaje (solo «Novedades») y orden del catálogo, y corta en el tope. G11 no cuenta. */
export function seleccionar(candidatas: readonly Tarjeta[], tope: number): Tarjeta[] {
  const orden = [...candidatas].sort((a, b) =>
    a.grupo - b.grupo
    || (a.grupo === 3 ? b.puntaje - a.puntaje : 0)
    || ORDEN_CATALOGO[a.id] - ORDEN_CATALOGO[b.id])
  const out: Tarjeta[] = []
  let contadas = 0
  for (const t of orden) {
    if (t.id === 'G11') { out.push(t); continue }
    if (contadas >= tope) continue
    out.push(t); contadas += 1
  }
  return out
}

/** Las candidatas del día, sin ordenar (las que pasan su regla de relevancia), con la fecha del dato completa. */
export function candidatas(e: EntradaPulso): { tarjetas: Tarjeta[]; fallidas: number } {
  const r = candidatasCrudas(e)
  const N = fechaEnPalabras(e.periodos.ayer.N)
  return { ...r, tarjetas: r.tarjetas.map(t => (t.fechaDato ? t : { ...t, fechaDato: N })) }
}

function candidatasCrudas(e: EntradaPulso): { tarjetas: Tarjeta[]; fallidas: number } {
  const out: Tarjeta[] = []
  let fallidas = 0
  const incompleto = e.latido === 'incompleto'
  if (incompleto) out.push(g11(e))
  if (!e.lectura) return { tarjetas: out, fallidas: 1 }
  const l = e.lectura
  const pa = e.periodos.ayer
  const ayer = cifrasDelRango(l, pa)
  const bA = pa.bases.anteriorEquivalente
  const bAnio = pa.bases.anioMismoDiaSemana
  const ctx: Ctx = {
    e, incompleto, ayer,
    base: bA ? cifrasDelRango(l, bA) : null,
    baseAnio: bAnio ? cifrasDelRango(l, bAnio) : null,
  }
  const agregar = (...ts: (Tarjeta | null)[]) => { for (const t of ts) if (t) out.push(t) }

  // Cierres de calendario: salen también si ayer no hubo ventas (§3).
  const { semana, mes } = e.periodos
  const q = g4(e, l, incompleto)
  const calendarioDelDia = (): void => {
    if (semana) agregar(g13(e, l, semana, incompleto), g12(e, l, semana, incompleto))
    if (q && q.id === 'G16') agregar(q)
    if (mes) {
      agregar(g17(e, l, mes, e.meta, incompleto))
      if (e.productosMes === null) fallidas += 2
      else if (e.productosMes) agregar(g18(e, mes, e.productosMes, incompleto), g19(e, l, mes, e.productosMes, incompleto))
    }
  }

  if (ayer.totales.ventaNeta <= 0) {
    agregar(g0(e, incompleto))
    calendarioDelDia()
    return { tarjetas: out, fallidas }
  }
  agregar(g1(ctx), g9(ctx), g2(ctx), g3(ctx), q && q.id === 'G4' ? q : null, g10(ctx))
  if (!e.productos) fallidas += 1
  else agregar(g5(e, e.productos, incompleto))
  if (e.meta === null) fallidas += 1
  else if (e.meta) agregar(g6(e, l, e.meta, incompleto))
  if (e.tiempos === null) fallidas += 2
  else if (e.tiempos?.ayer) {
    const t = { ayer: e.tiempos.ayer, base: e.tiempos.base }
    agregar(g7(e, t, incompleto), g8(e, t, incompleto))
  }
  calendarioDelDia()
  return { tarjetas: out, fallidas }
}

/** El Pulso de gerencia del día: candidatas → relevancia → orden → tope. */
export function armarPulso(e: EntradaPulso): ResultadoPulso {
  const tope = TOPE_DIARIO
  const { tarjetas, fallidas } = candidatas(e)
  return { tarjetas: seleccionar(tarjetas, tope), fallidas, tope }
}

/** El texto que se comparte cuando no se puede compartir la imagen (y la alternativa de la imagen). */
export function textoDeTarjeta(t: Tarjeta, D: string): string {
  return `Satori · Pulso del ${fechaEnPalabras(D)}\n${t.etiqueta}: ${t.cifra}\n${t.frase}`
}
