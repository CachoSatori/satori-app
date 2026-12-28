// Compras F3-mín (mig 208): conversión de unidades, promedio de 90 días, aviso de suba y «sin precio» nunca como ₡0.
// Los números son los mismos de scripts/sql/208_pruebas.sql (casos 05, 09, 10, 18, 20, 21, 23 y 24): la app y la base
// tienen que decir lo mismo.
import { describe, expect, it } from 'vitest'
import {
  avisoPrecio, convertirLinea, costoReferencia, costoTexto, guardaFactor, parsearAvisos, parsearCostos, promedio90,
  separarCambios, textoAvisoProveedor, valorizar, type AvisoPrecio,
} from './costos'

describe('convertirLinea (§6.1)', () => {
  it('3 cajas × 24 = 72 Ud a ₡1.000 sin IVA (₡72.000 / 72)', () => {
    expect(convertirLinea(3, 72000, 24)).toEqual({ cantidad: 72, costoUnitario: 1000 })
  })
  it('bolsa de 5 kg × 2 = 10.000 g a ₡1/g; por kg × 1000: 3.000 g a ₡1,3/g', () => {
    expect(convertirLinea(2, 10000, 5000)).toEqual({ cantidad: 10000, costoUnitario: 1 })
    expect(convertirLinea(3, 3900, 1000)).toEqual({ cantidad: 3000, costoUnitario: 1.3 })
  })
  it('factor 1 deja la línea como viene (no confunde la unidad del proveedor con la del producto)', () => {
    expect(convertirLinea(24, 26400, 1)).toEqual({ cantidad: 24, costoUnitario: 1100 })
    expect(convertirLinea(24, 26400, 24)?.costoUnitario).toBeCloseTo(45.833333, 6)
  })
  it('sin cantidad, sin monto o con factor 0 / negativo / NaN → null (no se inventa una compra)', () => {
    expect(convertirLinea(null, 1000, 1)).toBeNull()
    expect(convertirLinea(2, null, 1)).toBeNull()
    expect(convertirLinea(0, 1000, 1)).toBeNull()
    expect(convertirLinea(2, 1000, 0)).toBeNull()
    expect(convertirLinea(2, 1000, -24)).toBeNull()
    expect(convertirLinea(2, 1000, Number.NaN)).toBeNull()
    expect(convertirLinea(2, 0, 1)).toBeNull()
  })
})

describe('guardaFactor (3×)', () => {
  it('₡45,83 contra ₡1.100 → a confirmar; ₡1.100 contra ₡1.000 → vigente; sin compra anterior → vigente', () => {
    expect(guardaFactor(45.83, 1100)).toBe('a_confirmar')
    expect(guardaFactor(3400, 1100)).toBe('a_confirmar')
    expect(guardaFactor(1100, 1000)).toBe('vigente')
    expect(guardaFactor(3000, 1000)).toBe('vigente')   // justo 3× todavía vale
    expect(guardaFactor(45.83, null)).toBe('vigente')
  })
})

describe('promedio90 (§12.1)', () => {
  const hoy = '2026-11-30'
  const compras = [
    { fecha: '2026-08-22', cantidad: 72, costo: 1000 },   // hace 100 días: afuera
    { fecha: '2026-10-21', cantidad: 48, costo: 1000 },
    { fecha: '2026-11-20', cantidad: 24, costo: 1100 },
    { fecha: '2026-11-27', cantidad: 24, costo: 1100 },
    { fecha: '2026-11-24', cantidad: 10, costo: 1000 },
    { fecha: '2026-10-21', cantidad: 5, costo: 1000 },
  ]
  it('ponderado por cantidad, sin las de más de 90 días: 115.800 / 111 = ₡1.043,243243', () => {
    expect(promedio90(compras, hoy)).toBe(1043.243243)
  })
  it('no es el promedio simple de los precios (1.050) ni incluye la de hace 100 días (1.026,23)', () => {
    expect(promedio90(compras, hoy)).not.toBe(1050)
    expect(promedio90(compras, hoy, 365)).toBe(1026.229508)   // 187.800 / 183
  })
  it('el día 90 ya queda afuera; el 89 entra (mismo corte que la base: fecha > hoy − 90)', () => {
    expect(promedio90([{ fecha: '2026-09-01', cantidad: 1, costo: 500 }], hoy)).toBeNull()        // 90 días
    expect(promedio90([{ fecha: '2026-09-02', cantidad: 1, costo: 500 }], hoy)).toBe(500)          // 89 días
  })
  it('sin compras en 90 días → null (no 0)', () => {
    expect(promedio90([], hoy)).toBeNull()
  })
})

describe('costoReferencia y «sin precio» (§7.4)', () => {
  it('promedio → último → a mano', () => {
    expect(costoReferencia(1043.24, 1100, 500)).toEqual({ valor: 1043.24, fuente: 'promedio_90', sinPrecio: false })
    expect(costoReferencia(null, 1100, 500)).toEqual({ valor: 1100, fuente: 'ultimo', sinPrecio: false })
    expect(costoReferencia(null, null, 500)).toEqual({ valor: 500, fuente: 'manual', sinPrecio: false })
  })
  it('sin nada → valor null y sinPrecio; un 0 cargado tampoco es precio', () => {
    expect(costoReferencia(null, null, null)).toEqual({ valor: null, fuente: null, sinPrecio: true })
    expect(costoReferencia(0, 0, 0)).toEqual({ valor: null, fuente: null, sinPrecio: true })
  })
  it('valorizar: lo sin precio va aparte con su cantidad; NUNCA suma como ₡0 ni se esconde', () => {
    const v = valorizar([
      { id: 'a', nombre: 'Producto A', cantidad: 10, costo: 1000 },
      { id: 'c', nombre: 'Producto C', cantidad: 4, costo: null },
      { id: 'z', nombre: 'Producto Z', cantidad: 2, costo: 0 },
    ])
    expect(v.total).toBe(10000)
    expect(v.valorizados).toBe(1)
    expect(v.sinPrecio.map(x => x.id)).toEqual(['c', 'z'])
    expect(v.cantidadSinValorizar).toBe(6)
  })
  it('costoTexto: «sin precio» en vez de ₡0; decimales para el costo por gramo', () => {
    expect(costoTexto(null)).toBe('sin precio')
    expect(costoTexto(1043.243243)).toBe('₡1.043,24')
    expect(costoTexto(1.3)).toBe('₡1,3')
    expect(costoTexto(1.069231)).toBe('₡1,0692')
  })
  it('parsearCostos: una referencia 0 o ausente se lee como «sin precio», nunca como costo', () => {
    const c = parsearCostos({ hoy: '2026-11-30', productos: [
      { id: '1', nombre: 'Producto C', referencia: null, sin_precio: true },
      { id: '2', nombre: 'Producto Z', referencia: 0, sin_precio: false },
      { id: '3', nombre: 'Producto A', referencia: '1043.243243', sin_precio: false, fuente: 'promedio_90' },
    ] })
    expect(c.productos.map(p => [p.referencia, p.sin_precio])).toEqual([[null, true], [null, true], [1043.243243, false]])
    expect(c.productos[2].fuente).toBe('promedio_90')
  })
})

describe('avisoPrecio (§6.3)', () => {
  const previas = [
    { fecha: '2026-11-10', cantidad: 24, costo: 1000, factor: 24 },
    { fecha: '2026-10-21', cantidad: 48, costo: 1000, factor: 24 },
    { fecha: '2026-08-22', cantidad: 72, costo: 1000, factor: 24 },
    { fecha: '2026-07-01', cantidad: 72, costo: 400, factor: 24 },   // la cuarta no entra al promedio
  ]
  it('₡1.100 contra el promedio de las 3 anteriores (₡1.000) = +10 % > 8 % → suba', () => {
    expect(avisoPrecio({ fecha: '2026-11-20', cantidad: 24, costo: 1100, factor: 24 }, previas))
      .toEqual({ antes: 1000, despues: 1100, pct: 10, sentido: 'suba' })
  })
  it('umbral 15 % → sin aviso; una baja grande también avisa (puede ser un factor mal puesto)', () => {
    expect(avisoPrecio({ fecha: '2026-11-20', cantidad: 24, costo: 1100, factor: 24 }, previas, 15)).toBeNull()
    expect(avisoPrecio({ fecha: '2026-11-20', cantidad: 24, costo: 800, factor: 24 }, previas)?.sentido).toBe('baja')
  })
  it('factor nuevo (kg × 1000 contra bolsa × 5000) → sin aviso aunque suba 30 %', () => {
    expect(avisoPrecio({ fecha: '2026-11-28', cantidad: 3000, costo: 1.3, factor: 1000 },
                       [{ fecha: '2026-10-31', cantidad: 10000, costo: 1, factor: 5000 }])).toBeNull()
    expect(avisoPrecio({ fecha: '2026-11-28', cantidad: 3000, costo: 1.3, factor: 5000 },
                       [{ fecha: '2026-10-31', cantidad: 10000, costo: 1, factor: 5000 }])?.pct).toBe(30)
  })
  it('sin compras anteriores → sin aviso', () => {
    expect(avisoPrecio({ fecha: '2026-11-28', cantidad: 1, costo: 9999 }, [])).toBeNull()
  })
  it('parsearAvisos + texto para copiar: con «usted», sin enviar nada', () => {
    const [a] = parsearAvisos({ avisos: [{ movimiento_id: 'm', producto: 'Producto A', unidad: 'ud', fecha: '2026-11-20',
      antes: '1000', despues: 1100, pct: 10, sentido: 'suba', impacto_mensual: 8200 }] })
    expect(a.impacto_mensual).toBe(8200)
    const t = textoAvisoProveedor(a)
    expect(t).toContain('₡1.000,00')
    expect(t).toContain('₡1.100,00')
    expect(t).toContain('+10 %')
    expect(t).toMatch(/¿Nos confirma/)
    expect(t).not.toMatch(/\b(vos|confirmás|tenés)\b/)
  })
})

describe('separarCambios · qué cambio de precio es «chico» (27-dic)', () => {
  const av = (movimiento_id: string, impacto_mensual: number | null, cantidad_30d: number | null = 10, pct: number | null = 9) => ({ movimiento_id, impacto_mensual, cantidad_30d, pct }) as AvisoPrecio
  it('menos de ₡5.000 por mes, suba o baja; ₡5.000 justos, sin compras en 30 días o sin dato quedan a la vista; no se pierde ninguno', () => {
    const r = separarCambios([av('a', 9000), av('b', -9000), av('c', 5000), av('d', 4999.99), av('e', -20), av('f', 0, 0), av('g', null), av('h', 100, null)])
    expect(r.grandes.map(x => x.movimiento_id)).toEqual(['a', 'b', 'c', 'f', 'g', 'h'])
    expect(r.chicos.map(x => x.movimiento_id)).toEqual(['d', 'e'])
  })
  it('un cambio de 15 % o más nunca es chico, aunque pese poco; sin el %, tampoco', () => {
    const r = separarCambios([av('sube', 300, 10, 47.9), av('baja', -300, 10, -20), av('justo', 300, 10, 15), av('sin', 300, 10, null), av('chico', 300, 10, -14.9)])
    expect(r.grandes.map(x => x.movimiento_id)).toEqual(['sube', 'baja', 'justo', 'sin'])
    expect(r.chicos.map(x => x.movimiento_id)).toEqual(['chico'])
  })
})
