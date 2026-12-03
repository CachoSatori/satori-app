// Medición de la pieza 1 (SPEC-contenido-por-unidad). En el gate corre solo con datos FICTICIOS; con
// MEDIR_CONTENIDO_JSON=<archivo fuera del repo> (de `extraer.sql`, prod en solo lectura) escribe los conteos reales en
// MEDIR_SALIDA (o a pantalla).
import { readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { medir, type DatosMedicion } from './medir'

const FICTICIO: DatosMedicion = {
  hoy: '2026-12-03',
  productos: [
    { id: 1, nombre: 'Aceite de sésamo', unidad: 'botella', categoria: 'alimentos', activo: true },
    { id: 2, nombre: 'Limón', unidad: 'ud', categoria: 'alimentos', activo: true },
    { id: 3, nombre: 'Harina', unidad: 'g', categoria: 'alimentos', activo: true },
    { id: 4, nombre: 'Licor de coco', unidad: 'botella', categoria: 'licores', activo: true },
    { id: 5, nombre: 'Queso crema', unidad: 'ud', categoria: 'alimentos', activo: true },
    { id: 6, nombre: 'Viejo', unidad: 'ud', categoria: 'alimentos', activo: false },
  ],
  reglas: [
    { id: 1, producto_id: 1, proveedor: 'a', llave: 'k1', factor: 1 },
    { id: 2, producto_id: 1, proveedor: 'b', llave: 'k2', factor: 1 },
    { id: 3, producto_id: 2, proveedor: 'a', llave: 'k3', factor: 1 },
    { id: 4, producto_id: 3, proveedor: 'a', llave: 'k4', factor: 1 },
    { id: 5, producto_id: 4, proveedor: 'c', llave: 'k5', factor: 1 },
    { id: 6, producto_id: 5, proveedor: 'a', llave: 'k6', factor: 1 },
  ],
  lineas: [
    { regla_id: 1, fecha: '2026-11-30', detalle: 'ACEITE SESAMO 500ML', codigo: null, unidad: 'Unid', unidad_comercial: null, cabys: '2199999000000' },
    { regla_id: 2, fecha: '2026-11-01', detalle: 'ACEITE SESAMO 0.5 L', codigo: null, unidad: 'Unid', unidad_comercial: null, cabys: '2199999000000' },
    { regla_id: 3, fecha: '2026-11-30', detalle: 'LIMON MESINO', codigo: null, unidad: 'Unid', unidad_comercial: null, cabys: '0199999000000' },
    { regla_id: 4, fecha: '2026-11-30', detalle: 'HARINA', codigo: null, unidad: 'Unid', unidad_comercial: null, cabys: '2399999000000' },
    { regla_id: 5, fecha: '2026-11-30', detalle: 'RON AÑEJO 750ML', codigo: null, unidad: 'Unid', unidad_comercial: null, cabys: '2419999000000' },
    { regla_id: 6, fecha: '2026-11-30', detalle: 'QUESO CREMA', codigo: null, unidad: 'Unid', unidad_comercial: 'ud 250gr', cabys: '2299999000000' },
  ],
}

describe('medir (datos ficticios)', () => {
  const m = medir(FICTICIO)
  it('catálogo y §1.2', () => {
    expect(m.catalogo).toEqual({ productos: 6, activos: 5, deMedida: 1, deConteo: 4 })
    expect(m.porCategoria.alimentos).toMatchObject({ deConteo: 3, conFe: 3, ultimaFe: 2, algunaFe: 2, alta: 1, media: 1, baja: 1 })
    expect(m.porCategoria.licores).toMatchObject({ deConteo: 1, algunaFe: 1, media: 1 })
  })
  it('§1.3, §1.4 y el umbral', () => {
    expect(m.reglas.vigentes).toBe(6)
    expect(m.reglas.factor1).toMatchObject({ botella: 3, ud: 2, g: 1 })
    expect(m.reglas.revisarFactor).toBe(1)
    expect(m.reglas.avisosNombre).toBe(1) // el ron contra el licor de coco
    expect(m.reglas.sinPalabras).toBe(1)
    expect(m.unidadComercial).toEqual({ reglasConContenido: 1, sinContenidoEnDetalle: 1 })
    // 1 aviso de 6 (16,7 %) en todos los umbrales: ninguno cumple ≤ 5 %
    expect(m.reglas.umbralFijado).toBeNull()
  })
  it('no devuelve textos: solo números (y la fecha)', () => {
    const textos = JSON.stringify(m).match(/"[^"]*"/g) ?? []
    for (const p of FICTICIO.productos) expect(textos.join(' ')).not.toContain(p.nombre)
    for (const l of FICTICIO.lineas) expect(textos.join(' ')).not.toContain(l.detalle as string)
  })
})

describe.runIf(!!process.env.MEDIR_CONTENIDO_JSON)('medir (prod, solo lectura)', () => {
  it('imprime los conteos', () => {
    const d = JSON.parse(readFileSync(process.env.MEDIR_CONTENIDO_JSON as string, 'utf8')) as DatosMedicion
    const salida = JSON.stringify(medir(d), null, 1)
    if (process.env.MEDIR_SALIDA) writeFileSync(process.env.MEDIR_SALIDA, salida)
    else process.stdout.write(`MEDICION ${salida}\n`)
  })
})
