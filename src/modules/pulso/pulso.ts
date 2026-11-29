// ── Pulso · fase 1 (SPEC-feed-pulso §2.1, §3, §8; decisiones D1–D11 del dueño, 28-nov) — PURO ─────────────────────
//
// Sin I/O ni Supabase: recibe la lectura del PoS que ya arma Ventas v2 (`cargarLecturaDeRangos`, función 190), las dos
// lecturas de productos (función 198) y el latido (067), y devuelve las tarjetas del día YA ORDENADAS Y CORTADAS.
//
// Reglas que este módulo hace cumplir:
//   · Pulso NO calcula nada propio (§1.3): cada cifra sale de `cifrasDelRango` / `cambioPct` (resumenV2.ts) y de
//     `popularidad` (productosV2.ts), con los períodos de `calcularPeriodo` (periodos.ts). Si Pulso y «Resumen» no
//     coinciden, es un bug (lo cuida la prueba de paridad).
//   · Misma entrada → mismo feed (§1.5): sin azar ni reloj. La fecha la decide `fechaDelPulso` (hora CR) afuera.
//   · Una idea por tarjeta: etiqueta · cifra · un cambio con su base · una frase (§1.1).
//   · Tope (D3 = A): 6 un día común, 8 los lunes y los días 1 y 16. El aviso del PoS (G11) no cuenta.
//   · Ninguna tarjeta de gerencia lleva nombres de personas (§4.1). Fase 1 = solo gerencia (owner, manager, contador).

import { dateCR, fi, horaCR } from '../../shared/utils'
import type { VentasProductosRpc } from '../../shared/api/posNdf'
import { popularidad } from '../ventas/productosV2'
import { calcularPeriodo, diaSemana, fechasCortas, sumarDias, type PeriodoV2, type Rango } from '../ventas/periodos'
import { cambioPct, cifrasDelRango, personasVpp, MUESTRA_CHICA_PERSONAS, type CifrasRango, type Lectura } from '../ventas/resumenV2'
import { nombreQuincena } from '../ventas/tiemposV2'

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

export const TOPE_COMUN = 6
export const TOPE_CIERRE = 8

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

/** ¿`D` es día de cierre de calendario? Lunes, 1 y 16 (D3 = A). */
export function esDiaDeCierre(D: string): boolean {
  const dia = Number(D.slice(8, 10))
  return diaSemana(D) === 0 || dia === 1 || dia === 16
}

export const topeDelDia = (D: string): number => (esDiaDeCierre(D) ? TOPE_CIERRE : TOPE_COMUN)

const DIAS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'] as const
const MESES = ['', 'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre',
  'octubre', 'noviembre', 'diciembre'] as const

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
}

export function periodosDelPulso(D: string): PeriodosPulso {
  const ayer = calcularPeriodo({ tipo: 'ayer', ancla: D })
  const quincena = calcularPeriodo({ tipo: 'quincena', ancla: D, dia: ayer.N })
  return { ayer, quincena }
}

/** Los rangos que hay que leer de la 190 (se juntan y se estiran en `cargarLecturaDeRangos`). */
export function rangosDelPulso(p: PeriodosPulso): Rango[] {
  const out: Rango[] = [p.ayer, p.quincena]
  for (const b of [p.ayer.bases.anteriorEquivalente, p.ayer.bases.anioMismoDiaSemana, p.quincena.bases.anteriorEquivalente]) {
    if (b) out.push(b)
  }
  return out.map(r => ({ desde: r.desde, hasta: r.hasta }))
}

// ── La tarjeta ──────────────────────────────────────────────────────────────────────────────

export type TarjetaId = 'G11' | 'G0' | 'G1' | 'G2' | 'G3' | 'G4' | 'G5'

/** Orden del catálogo: desempata dentro del grupo (§3). */
const ORDEN_CATALOGO: Record<TarjetaId, number> = { G11: 0, G0: 1, G1: 2, G2: 3, G3: 4, G4: 5, G5: 6 }

/** 0 estado del dato · 1 ancla · 2 cierres de calendario · 3 alertas · 4 novedades (§3). */
export type Grupo = 0 | 1 | 2 | 3 | 4

export type TonoCambio = 'sube' | 'baja' | 'gris'

export interface Cambio {
  /** «↑ 10 % contra el jueves pasado (20 nov)». La flecha y la palabra van siempre: nunca el color solo. */
  texto: string
  tono:  TonoCambio
}

/** Dónde abre «Ver en Ventas»: «Ayer» de un día, o el rango exacto de la tarjeta (la barra de Ventas: `p=rango`). */
export type EnlaceVentas =
  | { tab: 'resumen' | 'productos'; p: 'ayer'; d: string }
  | { tab: 'resumen'; p: 'rango'; desde: string; hasta: string }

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

function enlaceDe(tab: 'resumen' | 'productos', p: 'ayer', d: string): EnlaceVentas {
  return { tab, p, d }
}

// ── Las tarjetas ────────────────────────────────────────────────────────────────────────────

interface Ctx {
  e:        EntradaPulso
  incompleto: boolean
  ayer:     CifrasRango
  base:     CifrasRango | null
  baseAnio: CifrasRango | null
}

function base(t: Omit<Tarjeta, 'roles' | 'incompleto' | 'compartible' | 'nota' | 'secundario'> &
  Partial<Pick<Tarjeta, 'nota' | 'secundario'>>, incompleto: boolean): Tarjeta {
  return { nota: null, secundario: null, ...t, roles: ROLES_G, incompleto, compartible: true }
}

function g11(e: EntradaPulso): Tarjeta {
  return base({
    id: 'G11', grupo: 0, puntaje: 0,
    etiqueta: etiqueta('datos del PoS', e.nombreLocal),
    cifra: 'Faltan datos',
    cambio: null,
    frase: `Faltan datos de ayer: el PoS no respondió después del cierre del ${fechaEnPalabras(e.periodos.ayer.N)}. Las cifras pueden cambiar.`,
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
    id: 'G2', grupo: 4, puntaje: Math.abs(c) / UMBRAL_PERSONAS_PCT,
    etiqueta: etiqueta('personas de ayer', e.nombreLocal),
    cifra: numTxt(ayer.totales.pax),
    cambio: textoCambio(c, diaPasado(N), bA ? fechasCortas(bA, anioDe(e.D)) : null),
    frase: `Entraron ${numTxt(ayer.totales.pax)} personas, ${numTxt(Math.abs(dif))} ${dif > 0 ? 'más' : 'menos'} que ${diaPasado(N)}.`,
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
    id: 'G3', grupo: 4, puntaje: Math.abs(c) / UMBRAL_VPP_PCT,
    etiqueta: etiqueta('venta por persona de ayer', e.nombreLocal),
    cifra: fi(ayer.vpp.valor),
    nota: estimado > 0 ? `incluye ${estimado} % estimado` : null,
    cambio: textoCambio(c, diaPasado(N), bA ? fechasCortas(bA, anioDe(e.D)) : null),
    frase: `Cada persona dejó ${fi(ayer.vpp.valor)}: ${masMenos(c)} ${diaPasado(N)}.${gente}`,
    enlace: enlaceDe('resumen', 'ayer', N),
  }, incompleto)
}

/**
 * G4 · Quincena a la fecha. Sale desde el día 3 de la quincena (contra la misma quincena del mes anterior, los mismos
 * días transcurridos: mismo largo). El día que la quincena cierra (D = 1 o 16) sale como cierre, en el grupo de cierres
 * de calendario, y compara la VENTA POR DÍA ABIERTO (`ventaPorDiaAbierto`, como G16): la 2.ª quincena tiene de 13 a 16
 * días según el mes, y comparar el total entero daría un cambio que es solo el largo del mes.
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
    id: 'G4', grupo: cerrada ? 2 : 4, puntaje: c === null ? 0 : Math.abs(c) / UMBRAL_QUINCENA_PCT,
    etiqueta: etiqueta(cerrada ? 'quincena cerrada' : 'quincena a la fecha', e.nombreLocal),
    cifra: monto,
    nota: `${mayus}${cerrada ? `, ${fi(p.ventaPorDiaAbierto)} por día abierto` : `, ${q.dias} ${q.dias === 1 ? 'día' : 'días'}`}`,
    cambio: textoCambio(c, contra || 'la quincena anterior', fechasBase, porDia),
    frase,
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
    id: 'G5', grupo: 4, puntaje: cambio1 ? PUNTAJE_G5_CAMBIO : 0,
    etiqueta: etiqueta('lo más pedido ayer', e.nombreLocal),
    cifra: numTxt(primero.servidas),
    nota: `unidades de ${primero.nombre}`,
    cambio,
    frase: partes.join(' '),
    enlace: enlaceDe('productos', 'ayer', N),
  }, incompleto)
}

// ── Selección (§3): función pura, misma entrada → mismo feed ────────────────────────────────

/** Ordena por grupo, puntaje (solo «Novedades») y orden del catálogo, y corta en el tope. G11 no cuenta. */
export function seleccionar(candidatas: readonly Tarjeta[], tope: number): Tarjeta[] {
  const orden = [...candidatas].sort((a, b) =>
    a.grupo - b.grupo
    || (a.grupo === 4 ? b.puntaje - a.puntaje : 0)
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

/** Las candidatas del día, sin ordenar (las que pasan su regla de relevancia). */
export function candidatas(e: EntradaPulso): { tarjetas: Tarjeta[]; fallidas: number } {
  const out: Tarjeta[] = []
  let fallidas = 0
  const incompleto = e.latido === 'incompleto'
  if (incompleto) out.push(g11(e))
  if (!e.lectura) return { tarjetas: out, fallidas: 5 }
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
  if (ayer.totales.ventaNeta <= 0) {
    // §3: «Ayer no hubo ventas»: una sola tarjeta, más las de calendario si tocan (en fase 1, solo el cierre de quincena).
    out.push(g0(e, incompleto))
    const q = g4(e, l, incompleto)
    if (q && q.grupo === 2) out.push(q)
    return { tarjetas: out, fallidas }
  }
  out.push(g1(ctx))
  for (const t of [g2(ctx), g3(ctx), g4(e, l, incompleto)]) if (t) out.push(t)
  if (!e.productos) fallidas += 1
  else {
    const t = g5(e, e.productos, incompleto)
    if (t) out.push(t)
  }
  return { tarjetas: out, fallidas }
}

/** El Pulso de gerencia del día: candidatas → relevancia → orden → tope. */
export function armarPulso(e: EntradaPulso): ResultadoPulso {
  const tope = topeDelDia(e.D)
  const { tarjetas, fallidas } = candidatas(e)
  return { tarjetas: seleccionar(tarjetas, tope), fallidas, tope }
}

/** El texto que se comparte cuando no se puede compartir la imagen (y la alternativa de la imagen). */
export function textoDeTarjeta(t: Tarjeta, D: string): string {
  return `Satori · Pulso del ${fechaEnPalabras(D)}\n${t.etiqueta}: ${t.cifra}\n${t.frase}`
}
