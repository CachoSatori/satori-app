// Reparseo 275 · arma el script de datos (SQL) que completa fe_comprobantes.receptor_nombre de las FE viejas.
//
// Por qué en dos pasos: el XML NO está en la base (solo `xml_path` + `xml_sha256`); vive en Storage (bucket fe-xml) y
// los agentes no usan pg_net (lección g). Entonces:
//   1. `extraer` (Node, service role, SOLO LECTURA de base y Storage): baja cada XML, comprueba que su sha256 sea el de
//      la fila, lo lee con el MISMO parser que fe-ingesta (src/shared/fe/parseFe.ts, vía reparsear() de
//      scripts/fe/275-reparseo-receptor.ts: nada de parseo duplicado) y escribe FUERA del repo ensayo-<ref>.sql y
//      aplicar-<ref>.sql (plantilla aplicar.sql + las filas).
//   2. El SQL se corre por el conector del ref (execute_sql): primero el ensayo (rollback), después, con firma, aplicar.
//   3. `vuelta` arma rollback-<ref>.sql con los ids que devolvió aplicar (solo uuid).
//
//   SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… CONFIRMO_REF=<ref> \
//     node --experimental-strip-types scripts/datos/reparseo-fe-275/reparseo.ts extraer --salida <dir fuera del repo> [--desde AAAA-MM-DD]
//   node --experimental-strip-types scripts/datos/reparseo-fe-275/reparseo.ts vuelta <ids.txt> --salida <dir> --ref <ref>
//
// El secreto NUNCA va al repo ni a un chat. Los .sql generados llevan el nombre del receptor: no se suben a ningún lado.
import { createHash } from 'node:crypto'
import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { reparsear, type DepsReparseo, type FilaFe, type Resumen } from '../../fe/275-reparseo-receptor.ts'

export interface FilaDatos { clave: string; sha: string; nombre: string }

const RE_CLAVE = /^[0-9A-Za-z]{50}$/
const RE_SHA = /^[0-9a-f]{64}$/
const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const LOTE = 500

/** Literal SQL estándar (standard_conforming_strings = on): comillas duplicadas; sin NUL. */
export function lit(s: string): string {
  if (s.includes('\0')) throw new Error('texto con NUL: no va a SQL')
  return `'${s.replace(/'/g, "''")}'`
}

export function sha256Hex(b: Uint8Array): string {
  return createHash('sha256').update(b).digest('hex')
}

export const md5Hex = (s: string): string => createHash('md5').update(s, 'utf8').digest('hex')

/** Reemplaza UNA marca (tiene que estar exactamente una vez) y la línea de cierre por commit/rollback. */
export function armar(plantilla: string, marca: string, bloque: string, fin: 'commit' | 'rollback'): string {
  const partes = plantilla.split(marca)
  if (partes.length !== 2) throw new Error(`la plantilla tiene que traer la marca ${marca} exactamente una vez`)
  const conDatos = partes[0] + bloque + partes[1]
  const lineasFin = conDatos.split('\n').filter(l => l.startsWith('-- @@FIN@@')).length
  if (lineasFin !== 1) throw new Error('la plantilla tiene que traer la línea -- @@FIN@@ exactamente una vez')
  return conDatos.replace(/^-- @@FIN@@.*$/m, `${fin};`)
}

export function bloqueDatos(filas: FilaDatos[]): string {
  if (filas.length === 0) throw new Error('no hay filas para completar')
  const vistas = new Set<string>()
  const vals = filas.map(f => {
    if (!RE_CLAVE.test(f.clave)) throw new Error('clave con forma inválida')
    if (!RE_SHA.test(f.sha)) throw new Error('sha con forma inválida')
    if (vistas.has(f.clave)) throw new Error('clave repetida en los datos')
    vistas.add(f.clave)
    return `(${lit(f.clave)}, ${lit(f.sha)}, ${lit(f.nombre)})`
  })
  const out: string[] = []
  for (let i = 0; i < vals.length; i += LOTE) {
    out.push(`insert into _rp275 (clave, sha, nombre) values\n  ${vals.slice(i, i + LOTE).join(',\n  ')};`)
  }
  return out.join('\n')
}

export function bloqueIds(ids: string[]): string {
  const limpios = [...new Set(ids.map(s => s.trim().toLowerCase()).filter(Boolean))]
  if (limpios.length === 0) throw new Error('no hay ids')
  for (const id of limpios) if (!RE_UUID.test(id)) throw new Error('id con forma inválida (se esperan uuid)')
  const out: string[] = []
  for (let i = 0; i < limpios.length; i += LOTE) {
    out.push(`insert into _rp275_vuelta (id) values\n  ${limpios.slice(i, i + LOTE).map(id => `(${lit(id)}::uuid)`).join(',\n  ')};`)
  }
  return out.join('\n')
}

export interface DepsExtraer {
  pagina(desde: string | null, despuesDe: string | null, n: number): Promise<FilaFe[]>
  bajarBytes(ruta: string): Promise<Uint8Array>
}
export interface ResultadoExtraer { filas: FilaDatos[]; resumen: Resumen & { sha_distinto: number } }

/** Lee el universo (FE con XML y receptor_nombre vacío) y devuelve las filas a completar. Reusa reparsear() tal cual. */
export async function extraer(deps: DepsExtraer, desde: string | null, tam = 200): Promise<ResultadoExtraer> {
  const filas: FilaDatos[] = []
  const shaDe = new Map<string, string>()
  let shaDistinto = 0
  const d: DepsReparseo = {
    async pagina(_d, despuesDe, n) {
      const p = await deps.pagina(desde, despuesDe, n)
      for (const f of p) shaDe.set(f.xml_path, f.xml_sha256)
      return p
    },
    async bajarXml(ruta) {
      const b = await deps.bajarBytes(ruta)
      if (sha256Hex(b) !== shaDe.get(ruta)) { shaDistinto++; return '' }   // '' → parsearFe «roto» → no se completa
      // Mismo texto que parseó fe-ingesta: el archivo es TextEncoder(texto); ignoreBOM conserva un BOM si lo había.
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b)
    },
    async completar(clave, sha, nombre) { filas.push({ clave, sha, nombre }); return 'completado' },
  }
  const r = await reparsear(d, desde ?? '', true, tam)
  return { filas, resumen: { ...r, ilegibles: r.ilegibles - shaDistinto, completadas: filas.length, sha_distinto: shaDistinto } }
}

const AQUI = dirname(fileURLToPath(import.meta.url))
const RAIZ_REPO = resolve(AQUI, '..', '..', '..')

function salidaSegura(dir: string): string {
  const abs = resolve(dir)
  if (abs === RAIZ_REPO || abs.startsWith(RAIZ_REPO + sep)) throw new Error('--salida tiene que estar FUERA del repo (los .sql llevan nombres)')
  return abs
}

function escribir(ruta: string, texto: string): void {
  writeFileSync(ruta, texto, { encoding: 'utf8', mode: 0o600 })
  chmodSync(ruta, 0o600)
  console.log(`${md5Hex(texto)}  ${ruta}`)
}

function arg(args: string[], n: string): string | null {
  const i = args.indexOf(n)
  return i >= 0 ? (args[i + 1] ?? null) : null
}

async function main(): Promise<void> {
  const [modo, ...args] = process.argv.slice(2)
  const salida = arg(args, '--salida')
  if (!salida) throw new Error('falta --salida <dir fuera del repo>')
  const dir = salidaSegura(salida)

  if (modo === 'vuelta') {
    const ref = arg(args, '--ref')
    if (!args[0] || !ref) throw new Error('uso: vuelta <ids.txt> --salida <dir> --ref <ref>')
    const ids = readFileSync(args[0], 'utf8').split(/[\s,]+/)
    const plantilla = readFileSync(join(AQUI, 'rollback.sql'), 'utf8')
    const bloque = bloqueIds(ids)
    escribir(join(dir, `rollback-ensayo-${ref}.sql`), armar(plantilla, '-- @@IDS@@', bloque, 'rollback'))
    escribir(join(dir, `rollback-${ref}.sql`), armar(plantilla, '-- @@IDS@@', bloque, 'commit'))
    return
  }
  if (modo !== 'extraer') throw new Error('modo: extraer | vuelta')

  const url = process.env.SUPABASE_URL ?? ''
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  const ref = process.env.CONFIRMO_REF ?? ''
  if (!url || !key || !ref || !url.includes(ref)) {
    throw new Error('Faltan SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / CONFIRMO_REF (el ref tiene que estar en la URL).')
  }
  const desde = arg(args, '--desde')
  const { createClient } = await import('@supabase/supabase-js')
  const sb = createClient(url, key, { auth: { persistSession: false } })
  const deps: DepsExtraer = {
    async pagina(d, despuesDe, n) {
      let q = sb.from('fe_comprobantes').select('clave, xml_path, xml_sha256').is('receptor_nombre', null)
        .not('xml_path', 'is', null).order('clave').limit(n)
      if (d) q = q.gte('fecha_emision', `${d}T00:00:00-06:00`)
      if (despuesDe) q = q.gt('clave', despuesDe)
      const { data, error } = await q
      if (error) throw new Error(`lectura: ${error.message}`)
      return (data ?? []) as FilaFe[]
    },
    async bajarBytes(ruta) {
      const { data, error } = await sb.storage.from('fe-xml').download(ruta)
      if (error || !data) throw new Error(`Storage: ${error?.message ?? 'sin datos'}`)
      return new Uint8Array(await data.arrayBuffer())
    },
  }
  const r = await extraer(deps, desde)
  const plantilla = readFileSync(join(AQUI, 'aplicar.sql'), 'utf8')
  const bloque = bloqueDatos(r.filas)
  escribir(join(dir, `ensayo-${ref}.sql`), armar(plantilla, '-- @@DATOS@@', bloque, 'rollback'))
  escribir(join(dir, `aplicar-${ref}.sql`), armar(plantilla, '-- @@DATOS@@', bloque, 'commit'))
  // Resumen sin nombres ni montos: cantidades y cuentas (texto de los paréntesis).
  console.log(JSON.stringify({ desde: desde ?? '(todas con XML)', md5_plantilla: md5Hex(plantilla), ...r.resumen }, null, 2))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(e instanceof Error ? e.message : String(e)); process.exit(1) })
}
