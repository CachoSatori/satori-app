// (16-nov) «Hoy» es Costa Rica (UTC-6): `new Date().toISOString().slice(0, 10)` es la fecha UTC y desde las 18:00 CR ya
// es «mañana». Guarda: ningún archivo de src/ (fuera de pruebas) usa ese patrón, salvo los lugares listados abajo.
import { test, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

const SRC = new URL('.', import.meta.url).pathname
const PATRON = /new Date\(\)\.toISOString\(\)\.(?:slice\(0, ?10\)|split\('T'\)\[0\]|substring\(0, ?10\))/g
// Lugares permitidos (con motivo). Un lugar nuevo hace caer la prueba.
const PERMITIDOS: Record<string, number> = {
  // carpeta del archivo en Storage (no la ve nadie ni se compara con fechas CR)
  'shared/api/documents.ts': 1,
  'shared/api/facturas.ts': 1,
}

function archivos(dir: string): string[] {
  return readdirSync(dir).flatMap(n => {
    const p = join(dir, n)
    return statSync(p).isDirectory() ? archivos(p) : [p]
  })
}

test('ningún «hoy» con la fecha UTC del aparato en src/ fuera de los lugares permitidos', () => {
  const malos: string[] = []
  for (const p of archivos(SRC)) {
    const rel = relative(SRC, p).split(sep).join('/')
    if (!/\.(ts|tsx)$/.test(rel) || /\.test\.tsx?$/.test(rel)) continue
    const n = (readFileSync(p, 'utf8').match(PATRON) ?? []).length
    if (n > (PERMITIDOS[rel] ?? 0)) malos.push(`${rel}: ${n}`)
  }
  expect(malos).toEqual([])
})
