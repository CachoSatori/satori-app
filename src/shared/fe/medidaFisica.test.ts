// Cola P0 ítem 6 (3-dic): la MEDIDA del producto escrita en el detalle de la FE («85X120», «36x51», «26 8X27 3CM»,
// «20X30 CM») no es la cantidad por empaque. Casos del 2-dic: bolsas y una alambrina tomaron como factor una dimensión.
// Fixtures FICTICIOS (proveedor 999…, CABYS de relleno). El lote «Aceptar las N» exige propuesta completa y ningún
// «a confirmar» (InvPorFactura): acá se prueba con los mismos dos predicados.
import { describe, expect, it } from 'vitest'
import { contenidoDelDetalle } from './contenidoDelDetalle'
import { aConfirmarPorDescripcion, factorPara, propuestaCompleta, sugerirLinea, type Contexto, type LineaFe, type Propuesta } from './sugerencias'
import type { ProductoCat } from './costos'

const CAB_BOLSA = '3641111111111'   // empaques de plástico (no alimento)
const CAB_ALIM = '2411111111111'
const linea = (o: Partial<LineaFe> = {}): LineaFe => ({
  location_id: 'local-a', proveedor: '999000000001', numero_linea: 1, codigo: null, cabys: CAB_BOLSA, detalle: 'Producto uno',
  unidad: 'Unid', unidad_comercial: null, cantidad: 1, precio_unitario: 5000, descuento: null, subtotal: 5000, monto_total: 5000,
  impuesto_tarifa: 13, impuesto_monto: 650, total_linea: 5650, ...o,
})
const prod = (id: string, nombre: string, unidad: string): ProductoCat =>
  ({ id, location_id: 'local-a', nombre, unidad, area: 'general', categoria: 'insumos', cuenta_pl: 'descartables' })
const ctxCon = (p: ProductoCat, cabys: string): Contexto => ({
  productos: [p], reglasCuenta: [],
  reglas: [{ location_id: 'local-a', proveedor: '999000000002', llave: 'x', codigo_comercial: null, cabys, unidad: 'unid', producto_id: p.id, factor: 1 }],
})
/** ¿Entra en «Aceptar las N»? (los predicados de la descripción y de completa que usa la pantalla) */
const enLote = (p: Propuesta) => propuestaCompleta(p) && !aConfirmarPorDescripcion(p)

// formatos de medida: ninguno de sus números puede ser factor
const MEDIDAS = [
  'BOLSA FICTICIA NEGRA 85X120', 'Bolsa ficticia 36x51 transparente', 'BOLSA FICTICIA 26 8X27 3CM', 'BOLSA FICTICIA 20X30 CM',
  'Bolsa ficticia 61 x 91 cm', 'BOLSA FICTICIA 26,8X27,3CM', 'Bolsa ficticia 85×120', 'ALAMBRINA FICTICIA 40 X 1 MT',
  'Malla ficticia 1X50 m', 'Bolsa ficticia 20x30x10 cm', 'Plancha ficticia 14X4"',
]
const numerosDe = (d: string) => (d.match(/\d+/g) ?? []).map(Number)

describe('ítem 6 · medida física: sin factor y fuera del lote', () => {
  for (const detalle of MEDIDAS) {
    for (const cabys of [CAB_BOLSA, null]) for (const unidad of ['ud', 'paquete']) {
      // «85X120» sin unidad con CABYS vacío sigue «ambiguo» (como antes); con CABYS no alimentario es medida
      it(`«${detalle}» · CABYS ${cabys ?? '—'} · producto en ${unidad}`, () => {
        const l = linea({ detalle, cabys })
        const c = contenidoDelDetalle(detalle, 'Unid', null, cabys)
        expect(c.factorPropuesto).toBeNull()
        expect(c.confianza).toBe('baja')
        expect(c.sinContenido).toBe(false)               // no cae al × 1 de D3
        const f = factorPara(l, unidad)
        expect(f.factor).toBeNull()
        expect(f.leido?.confianza).toBe('baja')
        for (const u of ['CJ', 'PQ', 'BOLSA']) {         // tampoco con una unidad comercial de empaque
          const cu = contenidoDelDetalle(detalle, 'Unid', u, cabys)
          if (cu.factorPropuesto !== null) expect(numerosDe(detalle)).not.toContain(cu.factorPropuesto)
          expect(cu.factorPropuesto).toBeNull()
        }
      })
    }
  }
  it('en la cascada (producto existente por CABYS y producto nuevo): sin factor, «a confirmar», fuera del lote', () => {
    for (const detalle of MEDIDAS) {
      const p = sugerirLinea(linea({ detalle }), ctxCon(prod('pB', detalle, 'ud'), CAB_BOLSA))
      expect(p, detalle).toMatchObject({ tipo: 'producto', factor: null })
      expect(aConfirmarPorDescripcion(p), detalle).not.toBeNull()
      expect(enLote(p), detalle).toBe(false)
      const n = sugerirLinea(linea({ detalle }), { productos: [], reglas: [], reglasCuenta: [] })
      expect(n.tipo, detalle).toBe('nuevo')
      expect(enLote(n), detalle).toBe(false)
      if (n.tipo === 'nuevo') expect(n.factor, detalle).toBeNull()
    }
  })
  it('el porqué nombra la medida (lo ve el personal)', () => {
    expect(contenidoDelDetalle('BOLSA FICTICIA 20X30 CM', 'Unid', null, CAB_BOLSA).porque)
      .toBe('la descripción trae una medida (20×30 cm): no es la cantidad por empaque; escribí el factor')
    expect(contenidoDelDetalle('BOLSA FICTICIA NEGRA 85X120', 'Unid', null, CAB_BOLSA).porque).toContain('(85×120)')
  })
  it('medida + otro dato confiable: se lee el otro dato, nunca un número de la medida', () => {
    const a = contenidoDelDetalle('Bolsa ficticia 20X30 CM paq 100', 'Unid', null, CAB_BOLSA)
    expect([a.factorPropuesto, a.confianza]).toEqual([100, 'media'])     // no alimento: siempre a confirmar
    const b = contenidoDelDetalle('Bolsa ficticia 85X120 x 10 und', 'Unid', null, CAB_BOLSA)
    expect([b.factorPropuesto, b.confianza]).toEqual([10, 'media'])
    const c = contenidoDelDetalle('Papel ficticio 20X30 CM PAQ 12', 'Unid', 'PQ', null)
    expect([c.factorPropuesto, c.confianza]).toEqual([12, 'alta'])
  })
})

describe('ítem 6 · packs legítimos: igual que antes', () => {
  // [detalle, unidad comercial, base, porUnidad, multipack, factor, confianza]
  const PACKS: [string, string | null, string, number, number, number, string][] = [
    ['Salsa ficticia 6X1L', 'CJ', 'ml', 1000, 6, 6000, 'alta'],
    ['Cerveza ficticia 12X355ML', 'CJ', 'ml', 355, 12, 4260, 'alta'],
    ['CAJA 24X330ML', null, 'ml', 330, 24, 7920, 'media'],
    ['Arroz ficticio 2X5KG', 'SACO', 'g', 5000, 2, 10000, 'alta'],
    ['Agua ficticia 6 x 1.5 L', 'CJ', 'ml', 1500, 6, 9000, 'alta'],
    ['Hielo ficticio 2X10 LB', 'CJ', 'g', 4536, 2, 9072, 'alta'],
    ['Leche ficticia 12x32oz', 'CJ', 'g', 907.2, 12, 10886, 'alta'],
    ['Cerveza ficticia 330ML 1X24', 'CJ', 'ml', 330, 24, 7920, 'alta'],
    ['Cerveza ficticia 24×355ml', 'CJ', 'ml', 355, 24, 8520, 'alta'],   // «×» ahora se lee como «x»
  ]
  it.each(PACKS)('«%s» (%s) → %s %s × %s = %s (%s)', (detalle, uc, base, porUnidad, multipack, factor, confianza) => {
    const c = contenidoDelDetalle(detalle, 'Unid', uc, CAB_ALIM)
    expect({ base: c.base, porUnidad: c.porUnidad, multipack: c.multipack, factor: c.factorPropuesto, confianza: c.confianza })
      .toEqual({ base, porUnidad, multipack, factor, confianza })
  })
})
