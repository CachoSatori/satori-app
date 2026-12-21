// Descarga de conteos (Excel y CSV): columnas, exclusión del historial importado y de los reemplazados, estados,
// contenido en unidad base, resumen por producto, CSV en español y XLSX con números como número. Datos ficticios.
import { describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import {
  COLUMNAS, COLUMNAS_RESUMEN, aCsv, armarFilas, envioIncluido, estadoExport, hojasXlsx, nombreArchivo, puedeExportar,
  rangoValido, resumenPorProducto, serialExcel, type EnvioExport, type LineaExport, type ProductoExport,
} from './exportConteos'

const base: Omit<EnvioExport, 'id' | 'lugar' | 'lugarOrden'> = {
  area: 'barra', fecha: '2026-12-14', tipo: 'completo', estado: 'vigente', origen: 'app', conto: 'Ana F.',
  desde: 'aparato «Tablet»', aprobadoPor: 'Dueño Ficticio', aprobadoEn: '2026-12-14T18:00:00Z', reconteo: false,
}
const ENVIOS: EnvioExport[] = [
  { ...base, id: 'e1', lugar: 'Estante A', lugarOrden: 1 },
  { ...base, id: 'e2', lugar: 'Heladera', lugarOrden: 2, aprobadoPor: null, aprobadoEn: null },
  { ...base, id: 'e3', lugar: 'Heladera', lugarOrden: 2, estado: 'reemplazado' },
  { ...base, id: 'e4', lugar: 'Estante A', lugarOrden: 1, fecha: '2026-12-07', origen: 'importado', conto: null, desde: 'planilla', aprobadoPor: null, aprobadoEn: null },
  { ...base, id: 'e5', lugar: 'Estante A', lugarOrden: 1, tipo: 'prueba' },
]
const LINEAS: LineaExport[] = [
  { envio_id: 'e1', producto_id: 'ron', cantidad: 2.5, cerradas: 2, fraccion: 0.5 },
  { envio_id: 'e1', producto_id: 'limon', cantidad: 1200, cerradas: null, fraccion: null },
  { envio_id: 'e2', producto_id: 'ron', cantidad: 1, cerradas: 1, fraccion: 0 },
  { envio_id: 'e3', producto_id: 'ron', cantidad: 9, cerradas: 9, fraccion: 0 },
  { envio_id: 'e4', producto_id: 'ron', cantidad: 7, cerradas: 7, fraccion: 0 },
  { envio_id: 'e5', producto_id: 'ron', cantidad: 99, cerradas: 99, fraccion: 0 },
]
const PRODS: ProductoExport[] = [
  { id: 'ron', nombre: 'Ron ficticio', unidad: 'botella', unidad_base: 'ml', contenido_base: 750 },
  { id: 'limon', nombre: 'Limón ficticio', unidad: 'g', unidad_base: 'g', contenido_base: 1 },
]

describe('exportConteos', () => {
  it('sin la casilla: solo los vigentes de la app (sin importados, sin reemplazados, nunca prueba)', () => {
    const f = armarFilas(ENVIOS, LINEAS, PRODS, false)
    expect(f.map(x => x.cantidad).sort((a, b) => a - b)).toEqual([1, 2.5, 1200])
    expect(f.some(x => x.estado === 'reemplazado' || x.estado === 'importado (historial)')).toBe(false)
  })
  it('con «Incluir historial importado»: suman importados y reemplazados; prueba sigue afuera', () => {
    const f = armarFilas(ENVIOS, LINEAS, PRODS, true)
    expect(f.map(x => x.cantidad).sort((a, b) => a - b)).toEqual([1, 2.5, 7, 9, 1200])
    expect(f.find(x => x.cantidad === 7)?.estado).toBe('importado (historial)')
    expect(f.find(x => x.cantidad === 9)?.estado).toBe('reemplazado')
    expect(envioIncluido({ tipo: 'prueba', estado: 'vigente', origen: 'app' }, true)).toBe(false)
  })
  it('una fila por producto y lugar con todas las columnas, en orden y con contenido en unidad base', () => {
    const f = armarFilas(ENVIOS, LINEAS, PRODS, false)
    const ron = f.find(x => x.lugar === 'Estante A' && x.producto === 'Ron ficticio')!
    expect(ron).toMatchObject({ fecha: '2026-12-14', area: 'Barra', unidad: 'botella', cerradas: 2, fraccion: 0.5, cantidad: 2.5,
      contenido: 750, unidadBase: 'ml', totalBase: 1875, conto: 'Ana F.', desde: 'aparato «Tablet»', aprobadoPor: 'Dueño Ficticio', estado: 'aprobado' })
    expect(f[0].lugar).toBe('Estante A')                  // orden del lugar
    expect(f.find(x => x.lugar === 'Heladera')?.estado).toBe('por aprobar')
    expect([...COLUMNAS]).toEqual(['Fecha', 'Área', 'Lugar', 'Producto', 'Unidad', 'Cerradas', 'Fracción', 'Cantidad',
      'Contenido por unidad', 'Unidad base', 'Total en unidad base', 'Contó', 'Desde', 'Aprobado por', 'Estado'])
  })
  it('sin contenido cargado (o unidad base «ud") el contenido queda vacío, nunca cero', () => {
    const f = armarFilas([ENVIOS[0]], [LINEAS[0]], [{ ...PRODS[0], unidad_base: 'ud', contenido_base: 1 }], false)
    expect(f[0]).toMatchObject({ contenido: null, unidadBase: null, totalBase: null })
  })
  it('estados: reconteo pedido y parcial', () => {
    expect(estadoExport({ ...ENVIOS[0], reconteo: true })).toBe('reconteo pedido')
    expect(estadoExport({ ...ENVIOS[1], tipo: 'parcial', aprobadoEn: null })).toBe('parcial')
    expect(estadoExport({ ...ENVIOS[1], tipo: 'parcial', aprobadoEn: '2026-12-21T20:00:00Z' })).toBe('aprobado a medias')   // 301
  })
  it('resumen por producto: suma de los lugares', () => {
    const r = resumenPorProducto(armarFilas(ENVIOS, LINEAS, PRODS, false))
    const ron = r.find(x => x.producto === 'Ron ficticio')!
    expect(ron).toMatchObject({ lugares: 2, cantidad: 3.5, totalBase: 2625, unidadBase: 'ml' })
  })
  it('CSV: BOM, «;», coma decimal, fecha dd/mm/aaaa y bloque de resumen', () => {
    const csv = aCsv(armarFilas(ENVIOS, LINEAS, PRODS, false))
    expect(csv.charCodeAt(0)).toBe(0xfeff)
    const lineas = csv.slice(1).split('\r\n')
    expect(lineas[0]).toBe(COLUMNAS.join(';'))
    expect(lineas[1]).toBe('14/12/2026;Barra;Estante A;Limón ficticio;g;;;1200;1;g;1200;Ana F.;aparato «Tablet»;Dueño Ficticio;aprobado')
    expect(lineas[2]).toContain(';2;0,5;2,5;750;ml;1875;')
    expect(lineas).toContain(COLUMNAS_RESUMEN.join(';'))
  })
  it('CSV: un texto con «;» o comillas va entre comillas', () => {
    const csv = aCsv(armarFilas([{ ...ENVIOS[0], lugar: 'Barra; "abajo"' }], [LINEAS[0]], PRODS, false))
    expect(csv).toContain(';"Barra; ""abajo""";')
  })
  it('XLSX: números como número, fecha como fecha de Excel y hoja de resumen', () => {
    const hojas = hojasXlsx(armarFilas(ENVIOS, LINEAS, PRODS, false))
    const libro = XLSX.utils.book_new()
    for (const h of hojas) XLSX.utils.book_append_sheet(libro, XLSX.utils.aoa_to_sheet(h.filas), h.nombre)
    const leido = XLSX.read(XLSX.write(libro, { type: 'array', bookType: 'xlsx' }), { type: 'array' })
    expect(leido.SheetNames).toEqual(['Conteo', 'Resumen por producto'])
    const h = leido.Sheets.Conteo
    expect(h.H2.t).toBe('n')                               // Cantidad
    expect(h.A2.t).toBe('n')                               // Fecha (serie de Excel)
    expect(h.A2.v).toBe(serialExcel('2026-12-14'))
    expect(serialExcel('2026-12-14')).toBe(46370)
  })
  it('nombre de archivo: un conteo y un rango', () => {
    expect(nombreArchivo({ desde: '2026-12-14', hasta: '2026-12-14', area: 'cocina' }, 'xlsx')).toBe('Conteo-Cocina-2026-12-14.xlsx')
    expect(nombreArchivo({ desde: '2026-12-01', hasta: '2026-12-14', area: null }, 'csv')).toBe('Conteos-2026-12-01-a-2026-12-14.csv')
  })
  it('roles: owner, manager y contador; nadie más', () => {
    expect(['owner', 'manager', 'contador'].every(puedeExportar)).toBe(true)
    expect(['cajero', 'salonero', 'barman', 'cocina', 'proveedor', ''].some(puedeExportar)).toBe(false)
  })
  it('rango: desde ≤ hasta y hasta un año', () => {
    expect(rangoValido('2026-12-01', '2026-12-14')).toBeNull()
    expect(rangoValido('2026-12-14', '2026-12-01')).not.toBeNull()
    expect(rangoValido('2025-01-01', '2026-12-14')).not.toBeNull()
  })
})
