/**
 * R3 recetas — arma el lote JSON del importador desde los archivos BAJADOS de Drive (xlsx). Corre en la máquina de
 * quien importa: los archivos reales quedan FUERA del repo y no se suben a ningún lado.
 *
 *   node --experimental-strip-types --import ./scripts/recetario/resolver-ts.mjs scripts/recetario/armar-lote.ts \
 *     --manifiesto <dir>/inventario_drive.json --fichas <dir>/fichas --tablero <dir>/dashboard.xlsx \
 *     [--cocteles <dir>/recetario_cocteles.xlsx] --salida <dir>/lote.json
 *
 * manifiesto: [{ "id": "<id de Drive>", "titulo": "<nombre del archivo>", "area": "cocina"|"barra",
 *               "carpeta": "completas"|"incompletas" }]; cada ficha en <fichas>/<id>.xlsx.
 * A pantalla va SOLO el resumen con conteos (sin nombres de platos). El lote se carga con la RPC
 * `recetario_importar_lote` (migración 248, solo owner).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as XLSX from 'xlsx'
import { armarLote, resumirLote, type ArchivoFicha } from '../../src/modules/recetario/importar/armarLote.ts'
import { leerCocteles } from '../../src/modules/recetario/importar/leerCocteles.ts'
import { leerGlosario } from '../../src/modules/recetario/importar/leerTablero.ts'
import type { Grilla } from '../../src/modules/recetario/importar/tipos.ts'

function arg(nombre: string, obligatorio = true): string | null {
  const i = process.argv.indexOf(`--${nombre}`)
  const v = i >= 0 ? process.argv[i + 1] : null
  if (!v && obligatorio) throw new Error(`falta --${nombre}`)
  return v ?? null
}

/** cellDates: una celda fecha llega como Date (nunca como número de serie que parezca una cantidad). */
function libro(ruta: string): XLSX.WorkBook {
  return XLSX.read(readFileSync(ruta), { cellDates: true })
}
function grilla(wb: XLSX.WorkBook, hoja: string): Grilla {
  const ws = wb.Sheets[hoja]
  return ws ? XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null }) : []
}

const manifiesto = JSON.parse(readFileSync(arg('manifiesto')!, 'utf8')) as
  { id: string; titulo: string; area: 'cocina' | 'barra'; carpeta: 'completas' | 'incompletas' }[]
const dirFichas = arg('fichas')!
const tablero = libro(arg('tablero')!)
const rutaCocteles = arg('cocteles', false)

const fichas: ArchivoFicha[] = manifiesto.map(m => {
  const wb = libro(join(dirFichas, `${m.id}.xlsx`))
  return { id: m.id, titulo: m.titulo, carpeta: m.carpeta, areaDrive: m.area, grilla: grilla(wb, wb.SheetNames[0]) }
})
const cocteles = rutaCocteles ? (() => { const wb = libro(rutaCocteles); return leerCocteles(wb.SheetNames.map(h => grilla(wb, h))) })() : undefined

const lote = armarLote({
  fichas,
  glosario: leerGlosario([grilla(tablero, 'Insumos cocina'), grilla(tablero, 'Insumos barra')]),
  tableroFichas: grilla(tablero, 'Fichas'),
  cocteles,
})
writeFileSync(arg('salida')!, JSON.stringify(lote))
console.log(JSON.stringify(resumirLote(lote), null, 1))
