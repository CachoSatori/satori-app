// ── pos-bridge · D0: ¿el PoS llena las cinco horas de la línea del pedido? (SOLO LECTURA) ────────────────────────────
//
// Diagnóstico del 11-dic: en prod `pedido_preparando_en` y `pedido_sirve_en` llegan siempre vacíos. El código del puente
// es simétrico para las cinco horas (lo prueba `tiempos.test.ts`, «diagnóstico»); lo que falta saber es el DATO: si el
// PoS tiene esas columnas y si las llena. Esto lo mide, por mes, en `FAC_PedidosDet` y `FAC_PedidosDetApp`.
//
// Contrato:
//   · solo `SELECT` (cada sentencia pasa por `assertSoloSelect` en `db.ts`, y las pruebas lo revisan acá también);
//   · solo CONTEOS: ninguna fila, ningún monto, ningún nombre, login ni producto sale de la base;
//   · no manda nada a ninguna parte (no usa el ingest ni el secreto: solo la conexión de solo lectura al PoS);
//   · columnas que no existen → no se consultan (sale «ausente»): una columna que falta YA es la respuesta.
//
// Uso (en la PC, lo corre el bloque D0 del PASE): node --import ./pos-bridge/register.mjs pos-bridge/diagnosticoHoras.ts

import { pathToFileURL } from 'node:url'

import { loadEnv, loadPosConfig } from './config.ts'
import { abrirConexion } from './db.ts'
import type { Queryable } from './consulta.ts'

export const TABLAS_D0 = ['FAC_PedidosDet', 'FAC_PedidosDetApp'] as const
export const HORAS_D0 = ['FechaRegistra', 'FechaEnvia', 'FechaPreparando', 'FechaPrepara', 'FechaSirve'] as const
type Hora = (typeof HORAS_D0)[number]
const CORTA: Record<Hora, string> = {
  FechaRegistra: 'registra', FechaEnvia: 'envia', FechaPreparando: 'preparando', FechaPrepara: 'prepara', FechaSirve: 'sirve',
}
/** Desde qué mes se mide (el histórico que va en B2). */
export const DESDE_D0 = '2024-01-01'

/** Catálogo: qué columnas de hora (y `Estado`) existen en cada tabla, con su tipo. */
export function sqlColumnasD0(): string {
  return `SELECT c.TABLE_NAME AS tabla, c.COLUMN_NAME AS columna, c.DATA_TYPE AS tipo
FROM INFORMATION_SCHEMA.COLUMNS c
WHERE c.TABLE_SCHEMA = 'dbo'
  AND c.TABLE_NAME IN (${TABLAS_D0.map((t) => `'${t}'`).join(', ')})
  AND c.COLUMN_NAME IN (${[...HORAS_D0, 'Estado'].map((c) => `'${c}'`).join(', ')})
ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION`
}

const q = (s: string) => `[${s.replace(/]/g, ']]')}]`
const cuenta = (cond: string) => `SUM(CASE WHEN ${cond} THEN 1 ELSE 0 END)`

/**
 * Conteos por mes de una tabla. `presentes` = columnas que existen (de `sqlColumnasD0`). El mes sale de `FechaRegistra`
 * (la hora de la línea); las líneas sin `FechaRegistra` van al mes «sin-fecha». Solo conteos.
 */
export function sqlConteoD0(tabla: (typeof TABLAS_D0)[number], presentes: ReadonlySet<string>): string {
  const tiene = (c: string) => presentes.has(c)
  if (!tiene('FechaRegistra')) throw new Error(`${tabla}: sin FechaRegistra no hay mes por el que agrupar`)
  const c = (h: Hora) => `d.${q(h)}`
  const mes = `COALESCE(CONVERT(char(7), ${c('FechaRegistra')}, 120), 'sin-fecha')`
  const cols: string[] = [
    `${mes} AS mes`,
    'COUNT(*) AS lineas',
    tiene('Estado') ? `${cuenta(`d.${q('Estado')} = 'X'`)} AS anuladas` : 'NULL AS anuladas',
  ]
  for (const h of HORAS_D0) {
    cols.push(tiene(h) ? `${cuenta(`${c(h)} IS NOT NULL`)} AS ${CORTA[h]}` : `NULL AS ${CORTA[h]}`)
  }
  for (const h of ['FechaPreparando', 'FechaSirve'] as const) {
    cols.push(tiene(h)
      ? `${cuenta(`${c(h)} IS NOT NULL AND ${c(h)} <> ${c('FechaRegistra')}`)} AS ${CORTA[h]}_distinta`
      : `NULL AS ${CORTA[h]}_distinta`)
  }
  // Centinela: un PoS que «llena» con 1900-01-01 en vez de dejar NULL (el puente lo tomaría como hora válida).
  const cent = HORAS_D0.filter(tiene).map((h) => `${c(h)} < '19010101'`)
  cols.push(cent.length ? `${cuenta(cent.join(' OR '))} AS centinela_1900` : 'NULL AS centinela_1900')
  return `SELECT
  ${cols.join(',\n  ')}
FROM ${q('dbo')}.${q(tabla)} d
WHERE ${c('FechaRegistra')} >= '${DESDE_D0.replace(/-/g, '')}' OR ${c('FechaRegistra')} IS NULL
GROUP BY ${mes}
ORDER BY ${mes}`
}

export interface FilaD0 {
  mes: unknown; lineas: unknown; anuladas: unknown
  registra: unknown; envia: unknown; preparando: unknown; prepara: unknown; sirve: unknown
  preparando_distinta: unknown; sirve_distinta: unknown; centinela_1900: unknown
}

const n = (v: unknown): string => (v === null || v === undefined ? 'ausente' : String(Number(v)))

/** Una línea por mes, solo números. */
export function lineaD0(tabla: string, f: FilaD0): string {
  return `D0 ${tabla} ${String(f.mes)} lineas=${n(f.lineas)} anuladas=${n(f.anuladas)} registra=${n(f.registra)} ` +
    `envia=${n(f.envia)} preparando=${n(f.preparando)} prepara=${n(f.prepara)} sirve=${n(f.sirve)} ` +
    `preparando_distinta=${n(f.preparando_distinta)} sirve_distinta=${n(f.sirve_distinta)} centinela_1900=${n(f.centinela_1900)}`
}

/** El veredicto, por tabla: ¿el PoS tiene y llena preparando y sirve? */
export function veredictoD0(tabla: string, presentes: ReadonlySet<string>, filas: readonly FilaD0[]): string {
  const suma = (k: keyof FilaD0) => filas.reduce((a, f) => a + (f[k] === null || f[k] === undefined ? 0 : Number(f[k])), 0)
  const partes: string[] = []
  for (const h of ['FechaPreparando', 'FechaSirve'] as const) {
    const k = CORTA[h] as keyof FilaD0
    if (!presentes.has(h)) partes.push(`${CORTA[h]}: la COLUMNA NO EXISTE (dato: el PoS no la tiene)`)
    else if (suma(k) === 0) partes.push(`${CORTA[h]}: existe y está VACÍA en todo el período (dato: el PoS no la llena)`)
    else partes.push(`${CORTA[h]}: el PoS la llena en ${suma(k)} de ${suma('lineas')} líneas (si prod sigue en null: código)`)
  }
  return `D0 VEREDICTO ${tabla} · ${partes.join(' · ')}`
}

export async function correrD0(conn: Queryable, log: (s: string) => void): Promise<void> {
  const cat = await conn.query<{ tabla: unknown; columna: unknown; tipo: unknown }>(sqlColumnasD0())
  for (const tabla of TABLAS_D0) {
    const mias = cat.rows.filter((r) => String(r.tabla).toLowerCase() === tabla.toLowerCase())
    const presentes = new Set(mias.map((r) => String(r.columna)))
    const desc = [...HORAS_D0, 'Estado'].map((c) => {
      const r = mias.find((x) => String(x.columna) === c)
      return `${c}:${r ? String(r.tipo) : 'ausente'}`
    })
    log(`D0 COLUMNAS ${tabla} ${mias.length ? desc.join(',') : 'TABLA-SIN-COLUMNAS-DE-HORA'}`)
    if (!presentes.has('FechaRegistra')) { log(`D0 SALTEADA ${tabla} · sin FechaRegistra (no se puede agrupar por mes)`); continue }
    const r = await conn.query<FilaD0>(sqlConteoD0(tabla, presentes))
    for (const f of r.rows) log(lineaD0(tabla, f))
    log(veredictoD0(tabla, presentes, r.rows))
  }
  log('D0 FIN · solo conteos · nada enviado')
}

async function main(): Promise<void> {
  const conn = await abrirConexion(loadPosConfig(loadEnv()))
  try { await correrD0(conn, (s) => console.log(s)) } finally { await conn.close() }
}

const esEntrypoint = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (esEntrypoint) {
  main().catch((e: unknown) => {
    console.error(`\n✖ ${e instanceof Error ? e.message : String(e)}`)
    process.exitCode = 1
  })
}
