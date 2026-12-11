// Proveedores PR 3: el front (`shared/api/proveedores.ts` y `utils/altaProveedor.ts`) contra la firma y las respuestas
// REALES de la mig 245 (`proveedor_buscar`, `proveedor_alta`), leídas del .sql. Si la base cambia un parámetro o una
// clave de la respuesta, esta prueba cae antes que la pantalla.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { argsAlta } from './proveedores'

const sql = fs.readFileSync(path.resolve(__dirname, '../../../supabase/migrations/245_proveedor_identidad.sql'), 'utf8')

function firma(nombre: string): string[] {
  const i = sql.indexOf(`create function public.${nombre}(`)
  expect(i, nombre).toBeGreaterThanOrEqual(0)
  const ini = i + `create function public.${nombre}(`.length
  const cab = sql.slice(ini, sql.indexOf('\nreturns', ini))   // la lista de parámetros, hasta «returns»
  return [...cab.matchAll(/\b(p_\w+)\s+(text|uuid|integer)/g)].map(m => m[1])
}
function cuerpo(nombre: string): string {
  const i = sql.indexOf(`create function public.${nombre}(`)
  return sql.slice(i, sql.indexOf('\n$$;', i))
}
const claves = (s: string) => new Set([...s.matchAll(/'(\w+)',\s/g)].map(m => m[1]))

describe('contrato front ↔ 245', () => {
  it('argsAlta manda exactamente los 15 parámetros de proveedor_alta, con los mismos nombres', () => {
    const a = argsAlta({ cedula: '3101000001', emiteFe: 'si', nombre: 'X' })
    expect(Object.keys(a).sort()).toEqual(firma('proveedor_alta').sort())
    expect(firma('proveedor_alta')).toHaveLength(15)
  })
  it('buscarProveedor usa p_texto y p_limite (los de proveedor_buscar)', () => {
    expect(firma('proveedor_buscar')).toEqual(['p_texto', 'p_limite'])
    expect(fs.readFileSync(path.resolve(__dirname, 'proveedores.ts'), 'utf8')).toMatch(/rpc\('proveedor_buscar', \{ p_texto: texto, p_limite: 20 \}\)/)
  })
  it('las claves que lee la pantalla existen en las respuestas de la base', () => {
    const b = claves(cuerpo('proveedor_buscar'))
    for (const k of ['tipo', 'supplier_id', 'nombre', 'razon_social', 'cedula', 'activo', 'emite_fe', 'fusionado_en', 'n_fe', 'ultima'])
      expect(b.has(k), `buscar.${k}`).toBe(true)
    const t = cuerpo('proveedor_buscar')
    for (const v of ["'proveedor'", "'emisor'", "'hacienda'"]) expect(t).toContain(`'tipo', ${v}`)
    const a = claves(cuerpo('proveedor_alta'))
    for (const k of ['accion', 'supplier_id', 'nombre', 'cedula', 'emite_fe', 'sin_fe_por_confirmar', 'cedula_corregida_por_fe', 'posibles_duplicados'])
      expect(a.has(k), `alta.${k}`).toBe(true)
    const c = cuerpo('proveedor_alta')
    for (const v of ['creado', 'existente', 'ya_existe_desactivado']) expect(c).toContain(`'accion', '${v}'`)
  })
  it('los errores de la base llegan con su código: 22023 (identidad, cédula, nombre) y 42501 (rol, datos de pago)', () => {
    const c = cuerpo('proveedor_alta')
    for (const e of ['IDENTIDAD_REQUERIDA', 'CEDULA_INVALIDA', 'CEDULA_RECEPTOR', 'NOMBRE_REQUERIDO']) expect(c).toMatch(new RegExp(`${e}:[^']*' using errcode = '22023'`))
    expect(c).toMatch(/SOLO_DUENO:[^']*' using errcode = '42501'/)
  })
})
