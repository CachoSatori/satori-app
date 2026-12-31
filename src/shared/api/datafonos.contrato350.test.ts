// Mig 350 ↔ código: que la base lea cada campo que manda el lector, que el control traiga lo que la pantalla usa, y que la
// vuelta atrás saque todo lo que la 350 crea. La batería de verdad es scripts/sql/350_pruebas.py.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { parseLiquidacion } from '../liq/parseLiquidacion'
import { itemsFicticios } from '../liq/pdfFicticio.testutil'

const lee = (r: string) => readFileSync(join(__dirname, '../../..', r), 'utf8').replace(/--.*$/gm, '')
const sql = lee('supabase/migrations/350_datafono_liquidaciones.sql'), atras = lee('scripts/sql/350_rollback.sql')

it('datafono_ingestar lee cada campo de la cabecera y de las líneas', () => {
  const r = parseLiquidacion({ paginas: 1, items: itemsFicticios(), resto: [] })
  for (const k of Object.keys(r.cabecera)) expect(sql, k).toContain(`c ->> '${k}'`)
  for (const k of Object.keys(r.lineas[0])) expect(sql, k).toContain(`l ->> '${k}'`)
})
it('datafono_control trae cada campo de ControlDatafonos', () => {
  const tipo = /interface ControlDatafonos \{([\s\S]*?)\n\}/.exec(readFileSync(join(__dirname, 'datafonos.ts'), 'utf8'))![1]
  const control = sql.slice(sql.indexOf('function public.datafono_control()'))
  const campos = [...tipo.matchAll(/(\w+):/g)].map(m => m[1])
  expect(campos.length).toBeGreaterThan(20)
  for (const k of campos) expect(control, k).toContain(`'${k}'`)
})
it('la vuelta atrás saca cada tabla y función, y no toca Storage por SQL (Supabase lo frena)', () => {
  const creadas = [...sql.matchAll(/create (?:table|function) (public\.\w+)/g)].map(m => m[1])
  expect(creadas).toHaveLength(16)
  for (const x of creadas) expect(atras, x).toMatch(new RegExp(`${x.replace('.', '\\.')}[ (,;]`))
  expect(atras).not.toMatch(/storage\./)
})
