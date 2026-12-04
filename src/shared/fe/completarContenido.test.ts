// Contenido por unidad, pieza 4 (SPEC-contenido-por-unidad §4): la lógica de la lista «Completar contenido». Datos FICTICIOS.
import { describe, expect, it } from 'vitest'
import {
  aplicarCambio, armarFilas, botonesDeRol, contradiceFacturas, desdeOtro, guardarDeBoton, parsearPendientes, puedeCompletar, puedeCorregir,
  type ArticuloPendiente, type LineaPendiente, type Pendientes,
} from './completarContenido'
import { conContenido, parsearCostos, type ProductoCat } from './costos'
import { guardaDeLinea } from './guardaIngesta'

const HOY = '2026-12-04'
const linea = (o: Partial<LineaPendiente> = {}): LineaPendiente => ({
  fe_comprobante_id: 'c1', numero_linea: 1, fecha: '2026-11-28', proveedor: '3101000001', llave: 'c|X|unid', factor: 1,
  detalle: 'ACEITE SESAMO TOSTADO 500ML', codigo: null, unidad: 'Unid', unidad_comercial: null, cabys: '2163000000000', ...o,
})
const art = (o: Partial<ArticuloPendiente> & { id: string; nombre: string }): ArticuloPendiente => ({
  location_id: 'local-a', unidad: 'botella', area: 'cocina', categoria: 'alimentos', monto_30d: 0, lineas: [], ...o,
})
const datos = (productos: ArticuloPendiente[]): Pendientes => ({ hoy: HOY, rol: 'owner', faltan: productos.length, productos })

describe('parsearPendientes', () => {
  it('lee la respuesta sin inventar: sin factor o sin fecha, la línea no se usa; sin id, el artículo no entra', () => {
    const p = parsearPendientes({
      hoy: HOY, rol: 'manager', faltan: 2, productos: [
        { id: 'a1', location_id: 'local-a', nombre: 'Aceite', unidad: 'botella', area: 'cocina', categoria: 'alimentos', monto_30d: '12.5',
          lineas: [{ fecha: '2026-11-28T00:00:00', factor: '1', proveedor: 'p', llave: 'k', detalle: 'X 500ML' }, { fecha: '2026-11-01', factor: null }] },
        { nombre: 'sin id' },
      ],
    })
    expect(p.faltan).toBe(2)
    expect(p.productos).toHaveLength(1)
    expect(p.productos[0].monto_30d).toBe(12.5)
    expect(p.productos[0].lineas).toHaveLength(1)
    expect(p.productos[0].lineas[0].fecha).toBe('2026-11-28')
    expect(parsearPendientes(null)).toEqual({ hoy: null, rol: null, faltan: 0, productos: [] })
  })
})

describe('orden de §4.3 y botones por rol (D6-bis)', () => {
  it('categoría → monto 30 d → con sugerencia antes que sin → nombre; insumos marcados', () => {
    const f = armarFilas(datos([
      art({ id: 'i', nombre: 'Bolsa', unidad: 'ud', categoria: 'insumos' }),
      art({ id: 'c', nombre: 'Cerveza', categoria: 'cervezas', monto_30d: 999 }),
      art({ id: 'a2', nombre: 'Abadejo sin sugerencia', categoria: 'alimentos' }),
      art({ id: 'a3', nombre: 'Aceite', categoria: 'alimentos', lineas: [linea()] }),
      art({ id: 'a1', nombre: 'Atún', categoria: 'alimentos', monto_30d: 50 }),
      art({ id: 'v', nombre: 'Vino', categoria: 'vinos' }),
    ]), HOY)
    expect(f.map(x => x.articulo.id)).toEqual(['a1', 'a3', 'a2', 'v', 'c', 'i'])
    expect(f.find(x => x.articulo.id === 'i')?.insumo).toBe(true)
    expect(f.find(x => x.articulo.id === 'a3')?.desde).toBe('de la factura del 2026-11-28 (hace 6 días)')
    expect(f.find(x => x.articulo.id === 'a3')?.propuesta.contenido).toBe(500)
  })
  it('artículos de medida no entran aunque vinieran', () => {
    expect(armarFilas(datos([art({ id: 'm', nombre: 'Arroz', unidad: 'g' })]), HOY)).toEqual([])
  })
  it('manager: sin «No va en recetas»; owner y contador sí; cajero nada', () => {
    const insumo = armarFilas(datos([art({ id: 'i', nombre: 'Bolsa', unidad: 'ud', categoria: 'insumos' })]), HOY)[0]
    expect(botonesDeRol(insumo.propuesta.botones, 'owner').map(b => b.accion)).toEqual(['no_va', 'por_unidad', 'otro'])
    expect(botonesDeRol(insumo.propuesta.botones, 'contador').map(b => b.accion)).toEqual(['no_va', 'por_unidad', 'otro'])
    expect(botonesDeRol(insumo.propuesta.botones, 'manager').map(b => b.accion)).toEqual(['por_unidad', 'otro'])
    for (const r of ['cajero', 'salonero', '', null]) expect(botonesDeRol(insumo.propuesta.botones, r)).toEqual([])
    expect([puedeCompletar('manager'), puedeCorregir('manager'), puedeCorregir('contador'), puedeCompletar('cajero')]).toEqual([true, false, true, false])
  })
})

describe('lo que se guarda', () => {
  const fila = armarFilas(datos([art({ id: 'a', nombre: 'Aceite', lineas: [linea()] })]), HOY)[0]
  it('«Sí, 500 ml» = origen factura; del nombre = origen nombre; habitual; por unidad; no va', () => {
    const [si, porUnidad] = fila.propuesta.botones
    expect(guardarDeBoton(si, fila.articulo, fila.propuesta)).toMatchObject({ base: 'ml', contenido: 500, origen: 'factura' })
    expect(guardarDeBoton(porUnidad, fila.articulo, fila.propuesta)).toMatchObject({ base: 'ud', contenido: 1, origen: 'habitual' })
    const delNombre = armarFilas(datos([art({ id: 'n', nombre: 'Salsa de soya 250 ml' })]), HOY)[0]
    expect(guardarDeBoton(delNombre.propuesta.botones[0], delNombre.articulo, delNombre.propuesta)).toMatchObject({ contenido: 250, origen: 'nombre' })
    const vino = armarFilas(datos([art({ id: 'v', nombre: 'Vino tinto', categoria: 'vinos' })]), HOY)[0]
    expect(guardarDeBoton(vino.propuesta.botones[0], vino.articulo, vino.propuesta)).toMatchObject({ base: 'ml', contenido: 750, origen: 'habitual' })
    expect(guardarDeBoton({ accion: 'no_va', texto: '' }, fila.articulo, fila.propuesta)).toMatchObject({ base: null, contenido: null, origen: 'no_aplica' })
    expect(guardarDeBoton({ accion: 'otro', texto: '' }, fila.articulo, fila.propuesta)).toBeNull()
  })
  it('«Se usa por unidad» en un paquete no guarda 1: pide cuántas trae', () => {
    expect(guardarDeBoton({ accion: 'por_unidad', texto: '' }, { unidad: 'paquete' }, fila.propuesta)).toBeNull()
  })
  it('«Otro…» convierte con la tabla única y frena lo que la base rechazaría', () => {
    const botella = { unidad: 'botella', categoria: 'licores' }
    expect(desdeOtro(1.8, 'L', botella)).toMatchObject({ ok: true, guardar: { base: 'ml', contenido: 1800, origen: 'manual' }, texto: '1 botella = 1,8 L' })
    expect(desdeOtro(2, 'kg', { unidad: 'paquete', categoria: 'alimentos' })).toMatchObject({ ok: true, guardar: { base: 'g', contenido: 2000 } })
    expect(desdeOtro(12, 'oz', { unidad: 'ud', categoria: 'cervezas' })).toMatchObject({ ok: true, guardar: { base: 'ml', contenido: 354.9 } })
    expect(desdeOtro(1, 'oz', { unidad: 'ud', categoria: 'alimentos' })).toMatchObject({ ok: true, guardar: { base: 'g', contenido: 28.3 } })
    expect(desdeOtro(1, 'lb', { unidad: 'ud', categoria: 'alimentos' })).toMatchObject({ ok: true, guardar: { base: 'g', contenido: 453.6 } })
    expect(desdeOtro(50, 'ud', { unidad: 'paquete', categoria: 'alimentos' })).toMatchObject({ ok: true, guardar: { base: 'ud', contenido: 50 } })
    expect(desdeOtro(2.5, 'ud', { unidad: 'paquete', categoria: 'alimentos' }).ok).toBe(false)
    expect(desdeOtro(3, 'ud', { unidad: 'ud', categoria: 'alimentos' }).ok).toBe(false)
    expect(desdeOtro(0, 'ml', botella).ok).toBe(false)
    expect(desdeOtro(null, 'ml', botella).ok).toBe(false)
    expect(desdeOtro(Number.NaN, 'ml', botella).ok).toBe(false)
    expect(desdeOtro(1001, 'L', botella).ok).toBe(false)
  })
  it('al revés (§4.2): lo elegido que contradice una factura de 90 días avisa con la guarda única; lo de hace más, no', () => {
    expect(contradiceFacturas(fila.articulo, { base: 'ml', contenido: 750 }, HOY)).toMatch(/la factura dice 500 ml/)
    expect(contradiceFacturas(fila.articulo, { base: 'ml', contenido: 500 }, HOY)).toBeNull()
    expect(contradiceFacturas(fila.articulo, { base: null, contenido: null }, HOY)).toBeNull()
    const vieja = { ...fila.articulo, lineas: [linea({ fecha: '2026-08-01' })] }
    expect(contradiceFacturas(vieja, { base: 'ml', contenido: 750 }, HOY)).toBeNull()
  })
})

describe('residual de 312/314 · hallazgo 286: la guarda compara contra el contenido REAL', () => {
  const cat: ProductoCat[] = [{ id: 'k', location_id: 'local-a', nombre: 'Café en cápsulas', unidad: 'ud', area: 'barra', categoria: 'alimentos', cuenta_pl: 'alimentos' }]
  const costos = parsearCostos({ productos: [{ id: 'k', referencia: 100, unidad_base: 'ud', contenido_base: 1 }] }).productos
  const l = { detalle: 'CAFE MOLIDO 1KG', unidad: 'Unid', unidad_comercial: null, cabys: '2391000000000' }
  it('parsearCostos lee unidad_base y contenido_base (y no toma uno sin el otro)', () => {
    expect(costos[0]).toMatchObject({ unidad_base: 'ud', contenido_base: 1 })
    expect(parsearCostos({ productos: [{ id: 'x', unidad_base: 'ml' }] }).productos[0]).toMatchObject({ unidad_base: null, contenido_base: null })
    expect(parsearCostos({ productos: [{ id: 'x', unidad_base: 'litro', contenido_base: 2 }] }).productos[0].unidad_base).toBeNull()
  })
  it('sin el contenido el artículo de conteo no dice nada (sin aviso); con conContenido, «a confirmar: otro contenido»', () => {
    expect(guardaDeLinea('por_factura', l, cat[0], 1)?.contenido).toBeNull()
    const [k] = conContenido(cat, costos)
    expect(k).toMatchObject({ unidad_base: 'ud', contenido_base: 1 })
    expect(guardaDeLinea('por_factura', l, k, 1)?.contenido).toMatch(/la factura dice 1 kg y este artículo se usa por unidad/)
    expect(conContenido(cat, [])[0]).toMatchObject({ unidad_base: null, contenido_base: null })
  })
})

describe('P2 · volumen ×3 de prod (4-dic: 162 artículos sin contenido, 972 líneas de 90 días, hasta 106 por artículo)', () => {
  it('arma y ordena 486 artículos con 3 228 líneas (uno con 318) en menos de 1 s', () => {
    const detalles = ['ACEITE SESAMO 500ML', 'CERVEZA RUBIA 330ML 1X24', 'VINO BLANCO SECO', 'QUESO CREMA', 'NORI HOJAS X50', 'LIMON MESINO']
    const productos = Array.from({ length: 486 }, (_, i) => art({
      id: `p${i}`, nombre: `Artículo ficticio ${i}`, categoria: ['alimentos', 'vinos', 'cervezas', 'insumos'][i % 4], monto_30d: i % 7,
      lineas: Array.from({ length: i === 0 ? 318 : 6 }, (_, k) => linea({ detalle: detalles[(i + k) % 6], fecha: `2026-11-${String(1 + (k % 28)).padStart(2, '0')}`, llave: `k${k % 3}` })),
    }))
    const t0 = performance.now()
    const filas = armarFilas(datos(productos), HOY)
    const ms = performance.now() - t0
    expect(filas).toHaveLength(486)
    expect(ms).toBeLessThan(1000)
  })
})

describe('ronda 2 · aplicarCambio (el ítem en el lugar, sin volver a bajar la lista)', () => {
  it('guardar saca el artículo y baja el contador; deshacer lo devuelve una sola vez', () => {
    const a = art({ id: 'a', nombre: 'A' })
    const b = art({ id: 'b', nombre: 'B' })
    const p = datos([a, b])
    const sin = aplicarCambio(p, { tipo: 'guardado', id: 'a' })
    expect(sin.productos.map(x => x.id)).toEqual(['b'])
    expect(sin.faltan).toBe(1)
    const con = aplicarCambio(sin, { tipo: 'deshecho', articulo: a })
    expect(con.productos.map(x => x.id).sort()).toEqual(['a', 'b'])
    expect(con.faltan).toBe(2)
    expect(aplicarCambio(con, { tipo: 'deshecho', articulo: a }).faltan).toBe(2)
  })
})
