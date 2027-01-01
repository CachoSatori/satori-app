// Mig 352 (códigos por vigencia y tasting): lo que la base y el Edge saben por separado tiene que coincidir.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { REGLAS_TASTING } from '../src/shared/ndf/tastingNdf'

const sql = readFileSync('supabase/migrations/352_tasting_codigos_por_vigencia.sql', 'utf8')
const codigo = sql.replace(/--.*$/gm, '')

describe('352', () => {
  it('el tasting del Edge es el de la base: local, código, fecha y nombre', () => {
    const filas = [...codigo.matchAll(/\('([a-z-]+)',\s*'(\d+)',\s*'(\d{4}-\d\d-\d\d)',\s*'([^']+)',\s*'\w+',\s*'tasting'\)/g)]
    expect(filas.map(([, local, cod, desde, nombre]) => ({ local, codigo: cod, desde, nombre }))).toEqual(REGLAS_TASTING)
  })
  it('una transacción; sin caja (I5), sin pg_net, sin tocar la ingesta ni sus avisos', () => {
    expect(codigo.match(/^begin;$/gm)).toHaveLength(1)
    expect(codigo.match(/^commit;$/gm)).toHaveLength(1)
    expect(codigo).not.toMatch(/cash_movements|pg_net|net\.http|pos_ndf_ingestar|pax_alerta/)
  })
})
