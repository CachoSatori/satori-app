#!/usr/bin/env node
// ── pos-bridge · horas por plato del histórico, modo «solo horas» (mig 253) ─────────────────────────────────────────
//
//   node --import ./pos-bridge/register.mjs pos-bridge/horas.ts --desde 2026-11-01 --hasta 2026-11-30 --dry-run
//   node --import ./pos-bridge/register.mjs pos-bridge/horas.ts --desde 2026-11-01 --hasta 2026-11-30 --pausa-ms 1000
//
// Decisión del dueño, 11-dic: cargar las horas del histórico SIN tocar nada más. Reemplaza al B2 del #523 (reenviar la
// factura entera por `ingest-ndf` pisa montos y todo). Este script NO usa `ingest-ndf`: manda solo claves
// (factura, producto, día) con sus cinco horas a la Edge `ingest-ndf-horas`, que llama a `pos_ndf_horas_completar`
// (mig 253): solo llena horas en null, nunca inserta, borra ni toca otra columna.
//
// QUÉ LEE DEL PoS (solo SELECT, cada sentencia pasa por `assertSoloSelect` en `db.ts`), por día:
//   1. `sqlTiemposLineas` (tiempos.ts, el MISMO del agente): las líneas del pedido con sus horas;
//   2. `sqlCodigosFactura` (acá): los códigos de producto de cada factura cerrada del día. Nada de montos ni nombres.
// LA CLAVE Y LAS HORAS: las del agente en vivo, sin reimplementar nada — `pegarTiempos` sobre una factura armada solo con
// sus códigos (por cada hora: todas iguales o null). Lo único que agrega este script: una hora cuya fecha de pared no
// cae entre el día anterior y el siguiente de la factura (p. ej. un centinela 1900) NO se manda (null) y se cuenta
// (`fuera_de_rango`): nunca se guarda una hora absurda.
//
// POR CADA DÍA: lee → manda en SECO → si el seco trae algo raro, PARA sin escribir → (sin --dry-run) manda en real →
// exige que las actualizadas sean exactamente las que el seco dijo. Paradas (código 2): conflictos (hora guardada
// distinta de la nueva), claves de otro día, horas ilegibles, no encontradas (salvo --aceptar-no-encontradas, que solo se
// usa si Claude lo dice después de H1), real ≠ seco. Cualquier error de lectura o de red: código 1. Repetir un día no
// cambia nada (lo ya completo queda «ya completo»): retomar es volver a correr.
//
// NO toca el agente en vivo (otro endpoint; sin cursor, sin latido, sin mesas) ni `backfill.ts`. Nunca imprime el
// secreto ni la clave del PoS.

import { pathToFileURL } from 'node:url'

import type { EstadoFactura } from '../src/shared/ndf/mapTicket'
import type { TicketIngest } from '../src/shared/ndf/ingestNdf.ts'

import { enumerarDias, sumarDias } from './backfillPlan.ts'
import { describirAgente, loadAgenteConfig, type AgenteConfig } from './configAgente.ts'
import { loadEnv } from './config.ts'
import { assertFecha, DESDE, ESTADOS_CERRADAS, filtroEstado, HASTA, rangoDia, type Queryable } from './consulta.ts'
import { col, q, type Esquema } from './esquema.ts'
import { abrirSesion } from './extraerDia.ts'
import { HORAS_PEDIDOSDET, pegarTiempos, puedeLeerTiempos, sqlTiemposLineas, type CampoHora, type FilaTiempo } from './tiempos.ts'
import { texto } from '../src/shared/ndf/mapTicket.ts'

// ── Contrato con la Edge `ingest-ndf-horas` (espejo de src/shared/ndf/horasNdf.ts, que vive en main) ─────────────────

export const CAMPOS_HORA: readonly CampoHora[] = HORAS_PEDIDOSDET.map(([, c]) => c)
/** Tope por llamada de la Edge. Un día trae ~150–300 claves: casi siempre una sola llamada. */
export const MAX_CLAVES_POR_LLAMADA = 2000

export type ClaveHoras = { numero_factura: string; codigo_producto: string; dia: string } & Record<CampoHora, string | null>

export interface PayloadHoras { local: string; seco: boolean; claves: ClaveHoras[] }

export const CAMPOS_TOTALES = [
  'claves', 'claves_sin_hora', 'claves_no_encontradas', 'claves_sin_ticket', 'claves_sin_linea', 'claves_otro_dia',
  'horas_ilegibles', 'lineas_encontradas', 'lineas_a_completar', 'lineas_actualizadas', 'lineas_ya_completas',
  'lineas_con_conflicto', 'columnas_a_llenar',
] as const
export type TotalesHoras = Record<(typeof CAMPOS_TOTALES)[number], number>

export interface RespuestaHoras { ok: true; local: string; seco: boolean; totales: TotalesHoras }

export function esRespuestaHoras(v: unknown): v is RespuestaHoras {
  if (!v || typeof v !== 'object') return false
  const r = v as Partial<RespuestaHoras>
  if (r.ok !== true || typeof r.seco !== 'boolean' || !r.totales || typeof r.totales !== 'object') return false
  return CAMPOS_TOTALES.every((k) => Number.isInteger((r.totales as unknown as Record<string, unknown>)[k]))
}

/** La URL de la Edge de horas sale de la de la ingesta del `.env` (mismo proyecto): `…/ingest-ndf` → `…/ingest-ndf-horas`. */
export function urlHoras(ingestUrl: string): string {
  const u = new URL(ingestUrl)
  if (!/\/functions\/v1\/ingest-ndf\/?$/.test(u.pathname)) {
    throw new Error('INGEST_URL no termina en /functions/v1/ingest-ndf: no se adivina la URL de ingest-ndf-horas')
  }
  u.pathname = u.pathname.replace(/\/ingest-ndf\/?$/, '/ingest-ndf-horas')
  return u.toString()
}

// ── Lectura del PoS ─────────────────────────────────────────────────────────────────────────────────────────────────

/** Los códigos de producto de cada factura del día (mismo filtro de estado y fecha que `sqlDetalle`). Sin montos. */
export function sqlCodigosFactura(esq: Esquema, estados: readonly EstadoFactura[] = ESTADOS_CERRADAS): string {
  const F = `${q('dbo')}.${q(esq.facturas.tabla)}`
  const D = `${q('dbo')}.${q(esq.facturasdet.tabla)}`
  const cf = (c: string) => q(col(esq, 'facturas', c))
  const cd = (c: string) => q(col(esq, 'facturasdet', c))
  return `SELECT DISTINCT
  CAST(d.${cd('numerofactura')} AS varchar(40)) AS numero_factura,
  d.${cd('producto')}                           AS codigo
FROM ${D} d
INNER JOIN ${F} f ON f.${cf('numero')} = d.${cd('numerofactura')}
WHERE ${filtroEstado(`f.${cf('estado')}`, estados)}
  AND f.${cf('fecha')} >= ${DESDE} AND f.${cf('fecha')} < ${HASTA}`
}

export interface FilaCodigo { numero_factura: unknown; codigo: unknown }

export interface ClavesDia {
  claves:        ClaveHoras[]
  /** (factura, producto) del día. */
  total:         number
  /** de esas, con al menos una hora (son las que se mandan). */
  conHora:       number
  /** horas descartadas por fecha absurda (fuera de día−1 … día+1). */
  fueraDeRango:  number
}

/**
 * Las claves del día con sus horas, con el MISMO cruce del agente (`pegarTiempos`). Solo viajan las que tienen al menos
 * una hora; una hora cuya fecha de pared no cae entre el día anterior y el siguiente se manda null y se cuenta.
 */
export function armarClaves(dia: string, codigos: readonly FilaCodigo[], tiempos: readonly FilaTiempo[]): ClavesDia {
  const porFactura = new Map<string, Set<string>>()
  for (const f of codigos) {
    const nf = texto(f.numero_factura), cod = texto(f.codigo)
    if (nf === null || cod === null) continue
    let s = porFactura.get(nf)
    if (!s) porFactura.set(nf, (s = new Set()))
    s.add(cod)
  }
  const tickets = [...porFactura].map(([nf, cods]) =>
    ({ numero_factura: nf, items: [...cods].map((codigo) => ({ codigo })) }) as unknown as TicketIngest)
  const { tickets: con } = pegarTiempos(tickets, tiempos)

  const min = sumarDias(dia, -1), max = sumarDias(dia, 1)
  const claves: ClaveHoras[] = []
  let total = 0, fueraDeRango = 0
  for (const t of con) {
    for (const it of t.items) {
      total++
      const k = { numero_factura: String(t.numero_factura), codigo_producto: String(it.codigo), dia } as ClaveHoras
      for (const c of CAMPOS_HORA) {
        const v = (it as unknown as Record<string, string | null>)[c] ?? null
        const fecha = v === null ? null : v.slice(0, 10)
        if (fecha !== null && (fecha < min || fecha > max)) { fueraDeRango++; k[c] = null } else k[c] = v
      }
      if (CAMPOS_HORA.some((c) => k[c] !== null)) claves.push(k)
    }
  }
  return { claves, total, conHora: claves.length, fueraDeRango }
}

/** Un día del PoS: dos SELECT (por `conn.query`, que pasa cada uno por el candado de solo lectura). */
export async function leerDiaHoras(conn: Queryable, esq: Esquema, dia: string): Promise<ClavesDia> {
  const r = rangoDia(dia)
  const cods = await conn.query<FilaCodigo>(sqlCodigosFactura(esq), r)
  if (cods.rows.length === 0) return { claves: [], total: 0, conHora: 0, fueraDeRango: 0 }
  const tiempos = await conn.query<FilaTiempo>(sqlTiemposLineas(esq), r)
  return armarClaves(dia, cods.rows, tiempos.rows)
}

// ── Envío ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>
class ErrorDefinitivo extends Error {}
const dormir = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** Un POST; un reintento solo si puede ser pasajero (red o 5xx). Un 4xx o una respuesta rara: error de una. */
export async function enviarHoras(
  destino: { url: string; secreto: string }, payload: PayloadHoras, fetchImpl: FetchLike = globalThis.fetch,
  esperaMs = 3000,
): Promise<RespuestaHoras> {
  let ultimo: Error | null = null
  for (let i = 0; i <= 1; i++) {
    if (i > 0) await dormir(esperaMs)
    try {
      const res = await fetchImpl(destino.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-ingest-secret': destino.secreto },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(60_000),
      })
      if (res.status >= 500) { ultimo = new Error(`ingest-ndf-horas respondió ${res.status}`); continue }
      if (!res.ok) throw new ErrorDefinitivo(`ingest-ndf-horas rechazó el lote (${res.status}): ${(await res.text().catch(() => '')).slice(0, 200)}`)
      const j: unknown = await res.json()
      if (!esRespuestaHoras(j)) throw new ErrorDefinitivo(`respuesta inesperada de ingest-ndf-horas: ${JSON.stringify(j).slice(0, 200)}`)
      if (j.seco !== payload.seco) throw new ErrorDefinitivo('ingest-ndf-horas devolvió otro modo (seco/real) que el pedido')
      return j
    } catch (e) {
      if (e instanceof ErrorDefinitivo) throw e
      ultimo = e instanceof Error ? e : new Error(String(e))
    }
  }
  throw ultimo ?? new Error('no se pudo mandar el lote')
}

// ── Paradas ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Lo que frena antes de escribir (en el seco). Vacío = se puede seguir. */
export function anomalias(t: TotalesHoras, opts: { aceptarNoEncontradas: boolean }): string[] {
  const a: string[] = []
  if (t.lineas_con_conflicto > 0) a.push(`conflictos=${t.lineas_con_conflicto} (hora guardada distinta de la del PoS)`)
  if (t.claves_otro_dia > 0) a.push(`otro_dia=${t.claves_otro_dia} (la factura está guardada en otro día)`)
  if (t.horas_ilegibles > 0) a.push(`ilegibles=${t.horas_ilegibles}`)
  if (t.claves_no_encontradas > 0 && !opts.aceptarNoEncontradas) {
    a.push(`no_encontradas=${t.claves_no_encontradas} (sin_ticket=${t.claves_sin_ticket} sin_linea=${t.claves_sin_linea})`)
  }
  return a
}

export function sumarTotales(a: TotalesHoras, b: TotalesHoras): TotalesHoras {
  const r = { ...a }
  for (const k of CAMPOS_TOTALES) r[k] = a[k] + b[k]
  return r
}
export const totalesVacios = (): TotalesHoras =>
  Object.fromEntries(CAMPOS_TOTALES.map((k) => [k, 0])) as TotalesHoras

function linea(t: TotalesHoras): string {
  return `encontradas=${t.lineas_encontradas} a_completar=${t.lineas_a_completar} actualizadas=${t.lineas_actualizadas} ` +
    `ya_completas=${t.lineas_ya_completas} no_encontradas=${t.claves_no_encontradas} (sin_ticket=${t.claves_sin_ticket} ` +
    `sin_linea=${t.claves_sin_linea}) otro_dia=${t.claves_otro_dia} conflictos=${t.lineas_con_conflicto} ` +
    `ilegibles=${t.horas_ilegibles} columnas=${t.columnas_a_llenar}`
}

// ── El barrido ──────────────────────────────────────────────────────────────────────────────────────────────────────

export interface PuertosHoras {
  leerDia(dia: string): Promise<ClavesDia>
  enviar(payload: PayloadHoras): Promise<RespuestaHoras>
  pausar(ms: number): Promise<void>
  log(l: string): void
}

export interface OpcionesHoras { local: string; dias: string[]; dryRun: boolean; pausaMs: number; aceptarNoEncontradas: boolean }

export interface ResultadoHoras {
  /** 0 ok · 1 error · 2 parada por anomalía (nada escrito en ese día). */
  codigo: 0 | 1 | 2
  dias: number
  claves: number
  conHora: number
  fueraDeRango: number
  seco: TotalesHoras
  real: TotalesHoras
  motivo: string | null
}

function partir<T>(xs: T[], n: number): T[][] {
  const r: T[][] = []
  for (let i = 0; i < xs.length; i += n) r.push(xs.slice(i, i + n))
  return r
}

export async function correrHoras(p: PuertosHoras, o: OpcionesHoras): Promise<ResultadoHoras> {
  const res: ResultadoHoras = {
    codigo: 0, dias: 0, claves: 0, conHora: 0, fueraDeRango: 0, seco: totalesVacios(), real: totalesVacios(), motivo: null,
  }
  for (let i = 0; i < o.dias.length; i++) {
    const dia = o.dias[i]
    try {
      const d = await p.leerDia(dia)
      res.dias++; res.claves += d.total; res.conHora += d.conHora; res.fueraDeRango += d.fueraDeRango
      let seco = totalesVacios(), real = totalesVacios()
      const lotes = partir(d.claves, MAX_CLAVES_POR_LLAMADA)
      for (const l of lotes) seco = sumarTotales(seco, (await p.enviar({ local: o.local, seco: true, claves: l })).totales)
      res.seco = sumarTotales(res.seco, seco)
      const malas = anomalias(seco, o)
      if (malas.length) {
        res.codigo = 2; res.motivo = `${dia}: ${malas.join(' · ')}`
        p.log(`    ${dia}  ✖ PARADA (seco, nada escrito): ${malas.join(' · ')}`)
        break
      }
      if (!o.dryRun) {
        for (const l of lotes) real = sumarTotales(real, (await p.enviar({ local: o.local, seco: false, claves: l })).totales)
        res.real = sumarTotales(res.real, real)
        if (real.lineas_actualizadas !== seco.lineas_a_completar || anomalias(real, o).length) {
          res.codigo = 2
          res.motivo = `${dia}: real ≠ seco (actualizadas=${real.lineas_actualizadas}, el seco dijo ${seco.lineas_a_completar})`
          p.log(`    ${dia}  ✖ PARADA: ${res.motivo}`)
          break
        }
      }
      p.log(`    ${dia}  claves=${d.total} con_hora=${d.conHora} fuera_de_rango=${d.fueraDeRango} ` +
        `${linea(o.dryRun ? seco : { ...seco, lineas_actualizadas: real.lineas_actualizadas })}${o.dryRun ? '  (seco: NO se escribe)' : ''}`)
    } catch (e) {
      res.codigo = 1; res.motivo = `${dia}: ${e instanceof Error ? e.message : String(e)}`
      p.log(`    ${dia}  ✖ ${res.motivo}`)
      break
    }
    if (o.pausaMs > 0 && i < o.dias.length - 1) await p.pausar(o.pausaMs)
  }
  const t = o.dryRun ? res.seco : { ...res.seco, lineas_actualizadas: res.real.lineas_actualizadas }
  p.log(`TOTAL · días=${res.dias} · claves=${res.claves} con_hora=${res.conHora} fuera_de_rango=${res.fueraDeRango} · ${linea(t)} · ` +
    `errores=${res.codigo === 1 ? 1 : 0} paradas=${res.codigo === 2 ? 1 : 0} · ${o.dias[o.dias.length - 1] ?? '-'}…${o.dias[0] ?? '-'} · ` +
    `${o.dryRun ? 'SECO' : 'REAL'}`)
  return res
}

// ── CLI ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ArgsHoras { desde: string; hasta: string; dryRun: boolean; pausaMs: number; aceptarNoEncontradas: boolean }

export const USO_HORAS = `Uso: node --import ./pos-bridge/register.mjs pos-bridge/horas.ts --desde AAAA-MM-DD --hasta AAAA-MM-DD
  [--dry-run]                 seco: el servidor cuenta lo que haría y NO escribe nada
  [--pausa-ms N]              pausa entre días (0–10000; por defecto 1000)
  [--aceptar-no-encontradas]  no para por claves sin ticket o sin línea (solo si Claude lo dice después de H1)`

export function parsearArgsHoras(argv: string[]): ArgsHoras {
  const a: ArgsHoras = { desde: '', hasta: '', dryRun: false, pausaMs: 1000, aceptarNoEncontradas: false }
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i]
    const valor = () => { const v = argv[++i]; if (v === undefined) throw new Error(`falta el valor de ${x}`); return v }
    if (x === '--desde') a.desde = assertFecha(valor())
    else if (x === '--hasta') a.hasta = assertFecha(valor())
    else if (x === '--dry-run') a.dryRun = true
    else if (x === '--aceptar-no-encontradas') a.aceptarNoEncontradas = true
    else if (x === '--pausa-ms') {
      const n = Number(valor())
      if (!Number.isInteger(n) || n < 0 || n > 10_000) throw new Error('--pausa-ms: entero de 0 a 10000')
      a.pausaMs = n
    } else throw new Error(`opción desconocida: ${x}\n${USO_HORAS}`)
  }
  if (!a.desde || !a.hasta) throw new Error(`faltan --desde y --hasta\n${USO_HORAS}`)
  if (a.desde > a.hasta) throw new Error('--desde es posterior a --hasta')
  if (a.desde < '2024-01-01') throw new Error('--desde antes de 2024-01-01: el histórico de prod empieza ahí')
  return a
}

const ts = () => new Date().toISOString()

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  if (argv.includes('-h') || argv.includes('--help')) { console.log(USO_HORAS); return }
  const args = parsearArgsHoras(argv)
  const cfg: AgenteConfig = loadAgenteConfig(loadEnv())
  const url = urlHoras(cfg.ingestUrl)
  console.log(`[${ts()}] horas pos-ndf (solo horas, mig 253) · ${describirAgente(cfg)} · destino ${new URL(url).host}/…/ingest-ndf-horas`)
  if (args.dryRun) console.log(`[${ts()}] SECO: el servidor cuenta y NO escribe nada.`)
  const sesion = await abrirSesion(cfg.pos)
  try {
    if (!puedeLeerTiempos(sesion.esquema)) throw new Error('el PoS no tiene FAC_PedidosDet con las horas: nada que cargar')
    const dias = enumerarDias(args.desde, args.hasta, 'reciente-primero')
    console.log(`[${ts()}] PoS (solo lectura): ${sesion.origen} · ${args.desde} … ${args.hasta} · ${dias.length} día(s) · pausa ${args.pausaMs} ms`)
    const r = await correrHoras({
      leerDia: (d) => leerDiaHoras(sesion.conn, sesion.esquema, d),
      enviar:  (pl) => enviarHoras({ url, secreto: cfg.ingestSecret }, pl),
      pausar:  dormir,
      log:     (l) => console.log(`[${ts()}]${l.startsWith(' ') ? '' : ' '}${l}`),
    }, { local: cfg.local, dias, dryRun: args.dryRun, pausaMs: args.pausaMs, aceptarNoEncontradas: args.aceptarNoEncontradas })
    if (r.codigo !== 0) console.error(`[${ts()}] ${r.codigo === 2 ? 'PARADA' : 'ERROR'}: ${r.motivo}`)
    process.exitCode = r.codigo
  } finally {
    await sesion.close()
  }
}

const esEntrypoint = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (esEntrypoint) {
  main().catch((e: unknown) => {
    console.error(`\n✖ ${e instanceof Error ? e.message : String(e)}`)
    process.exitCode = 1
  })
}
