// Contenido por unidad, pieza 2: el adaptador de la guarda en la ingesta (`guardaIngesta.ts`). Datos FICTICIOS.
import { describe, expect, it } from 'vitest'
import type { ProductoCat } from './costos'
import { guardaDeLinea, guardaDePropuesta, lineaFe, motivoFueraDeLote, textosGuarda } from './guardaIngesta'
import { aConfirmarPorEmpaque, sugerirLinea, type LineaFe, type Origen, type Propuesta } from './sugerencias'

const prod = (id: string, nombre: string, unidad: string, extra: object = {}) =>
  ({ id, location_id: 'L', nombre, unidad, area: 'cocina', categoria: 'alimentos', cuenta_pl: 'alimentos', ...extra }) as ProductoCat
const P = new Map([
  ['pCaf', prod('pCaf', 'Café en cápsulas', 'ud', { unidad_base: 'ud', contenido_base: 1 })],
  ['pVin', prod('pVin', 'Vino tinto 750 ml', 'botella')],
  ['pLe', prod('pLe', 'Leche entera 1 L', 'botella')],
])
const linea = (detalle: string): LineaFe => ({
  location_id: 'L', proveedor: 'P1', numero_linea: 1, codigo: null, cabys: '2399999000000', detalle, unidad: 'Unid', unidad_comercial: null,
  cantidad: 1, precio_unitario: 1000, descuento: null, subtotal: 1000, monto_total: 1000, impuesto_tarifa: 13, impuesto_monto: 130, total_linea: 1130,
})
const aProd = (producto_id: string, origen: Origen = 'nombre'): Propuesta =>
  ({ tipo: 'producto', producto_id, factor: 1, origen })
const unidadDe = (id: string) => P.get(id)?.unidad

describe('guardaDeLinea / guardaDePropuesta', () => {
  it('café molido 1 kg → cápsulas: otro contenido; el aviso para la bitácora es «otro_contenido»', () => {
    const g = guardaDeLinea('foto', linea('CAFE MOLIDO 1KG'), P.get('pCaf'), 1)
    expect([g?.aviso, g?.fueraDeLote, g?.contenido]).toEqual(['otro_contenido', true, 'la factura dice 1 kg y este artículo se usa por unidad'])
  })
  it('sin artículo, o una propuesta que no es a un artículo existente: sin guarda', () => {
    expect(guardaDeLinea('a_mano', linea('X'), undefined, 1)).toBeNull()
    expect(guardaDePropuesta(linea('X'), { tipo: 'nada' }, id => P.get(id))).toBeNull()
    expect(guardaDePropuesta(linea('X'), { tipo: 'producto', producto_id: '', factor: null, origen: 'manual' }, id => P.get(id))).toBeNull()
    expect(guardaDePropuesta(linea('X'), { tipo: 'cuenta', cuenta: 'c', origen: 'manual' }, id => P.get(id))).toBeNull()
  })
  it('el punto de entrada sale del origen: «manual» es a mano; lo demás, Por factura (mismo resultado: una sola guarda)', () => {
    const a = guardaDePropuesta(linea('VINO TINTO 375ML'), aProd('pVin', 'manual'), id => P.get(id))
    const b = guardaDePropuesta(linea('VINO TINTO 375ML'), aProd('pVin', 'cabys'), id => P.get(id))
    expect(a?.contenido).toBe('la factura dice 375 ml y «Vino tinto 750 ml» es de 750 ml')
    expect(a).toEqual(b)
  })
  it('«ambos» cuando avisan las dos', () => {
    expect(guardaDeLinea('a_mano', linea('PAPEL ALUMINIO 1KG'), P.get('pCaf'), 1)?.aviso).toBe('ambos')
  })
  it('textos: frases con mayúscula y punto', () => {
    expect(textosGuarda({ contenido: 'la factura dice 1 kg', nombre: 'el nombre no se parece' })).toEqual(['La factura dice 1 kg.', 'El nombre no se parece.'])
    expect(textosGuarda({ contenido: null, nombre: null })).toEqual([])
  })
  it('lineaFe: el formato de `inv_movimientos.origen_linea`', () => {
    expect(lineaFe('506ficticia', 7)).toBe('fe:506ficticia:7')
  })
})

describe('motivoFueraDeLote', () => {
  it('con aviso de la guarda: fuera del lote («guarda»); sin aviso: entra', () => {
    const l = linea('CAFE MOLIDO 1KG')
    const p = aProd('pCaf')
    expect(motivoFueraDeLote(l, p, unidadDe, guardaDePropuesta(l, p, id => P.get(id)))).toBe('guarda')
    const l2 = linea('LECHE ENTERA 1000 ML')
    const p2 = aProd('pLe')
    expect(motivoFueraDeLote(l2, p2, unidadDe, guardaDePropuesta(l2, p2, id => P.get(id)))).toBeNull()
  })
  it('los motivos de antes siguen: solo uno por uno, factor leído a confirmar, «¿O es X?»', () => {
    const l = linea('LECHE ENTERA 1000 ML')
    expect(motivoFueraDeLote(l, { ...aProd('pLe'), soloUnoPorUno: true } as Propuesta, unidadDe, null)).toBe('solo_uno')
    expect(motivoFueraDeLote(l, { ...aProd('pLe'), leido: { texto: 'x', confianza: 'media', porque: 'p' } } as Propuesta, unidadDe, null)).toBe('descripcion')
    expect(motivoFueraDeLote(l, { ...aProd('pLe'), alternativa: 'pVin' } as Propuesta, unidadDe, null)).toBe('alternativa')
    expect(motivoFueraDeLote(l, { tipo: 'cuenta', cuenta: 'c', origen: 'emisor', soloUnoPorUno: true }, unidadDe, null)).toBe('solo_uno')
  })
  it('factor que contradice la descripción', () => {
    const l = { ...linea('LAVAPLATOS 18.9 L') }
    const P2 = new Map([['pL', prod('pL', 'Lavaplatos', 'litro')]])
    expect(motivoFueraDeLote(l, { tipo: 'producto', producto_id: 'pL', factor: 1000, origen: 'manual' }, id => P2.get(id)?.unidad, null)).toBe('factor')
  })
})

// Hallazgos 403 y 286 (decisión del dueño 7-dic): «Unid» con unidad comercial de EMPAQUE, artículo de conteo, factor 1 y
// sin multipack legible → «a confirmar», fuera del lote. Datos FICTICIOS.
describe('empaque con factor 1', () => {
  const PE = new Map([
    ['pRef', prod('pRef', 'Refresco X', 'ud')],
    ['pBot', prod('pBot', 'Refresco X', 'botella')],
    ['pG', prod('pG', 'Arroz', 'g')],
  ])
  const unidadE = (id: string) => PE.get(id)?.unidad
  const conUc = (detalle: string, unidad_comercial: string | null, unidad = 'Unid'): LineaFe => ({ ...linea(detalle), unidad, unidad_comercial })
  const ctx = { productos: [...PE.values()].filter(p => p.id === 'pRef'), reglas: [], reglasCuenta: [] }

  it('«Refresco X» Unid/CJ → factor 1 propuesto (D3, sin cambio) y fuera del lote con el porqué', () => {
    const l = conUc('Refresco X', 'CJ')
    const p = sugerirLinea(l, ctx)
    expect(p).toMatchObject({ tipo: 'producto', producto_id: 'pRef', factor: 1 })   // no cambia el factor propuesto
    expect(aConfirmarPorEmpaque(l, p, unidadE)).toBe('la factura dice caja («CJ») y el factor es 1')
    expect(motivoFueraDeLote(l, p, unidadE, guardaDePropuesta(l, p, id => PE.get(id)))).toBe('empaque')
  })
  it('«Refresco X 1X24» Unid/CJ → como hoy: 24 con confianza alta, entra en el lote', () => {
    const l = conUc('Refresco X 1X24', 'CJ')
    const p = sugerirLinea(l, ctx)
    expect(p).toMatchObject({ tipo: 'producto', factor: 24, leido: { confianza: 'alta' } })
    expect(aConfirmarPorEmpaque(l, p, unidadE)).toBeNull()
    expect(motivoFueraDeLote(l, p, unidadE, guardaDePropuesta(l, p, id => PE.get(id)))).toBeNull()
  })
  it('Unid sin unidad comercial → como hoy (entra)', () => {
    const l = conUc('Refresco X', null)
    const p = sugerirLinea(l, ctx)
    expect(p).toMatchObject({ tipo: 'producto', factor: 1 })
    expect(motivoFueraDeLote(l, p, unidadE, guardaDePropuesta(l, p, id => PE.get(id)))).toBeNull()
  })
  it('unidad comercial «BOT» (una pieza) → como hoy', () => {
    const l = conUc('Refresco X', 'BOT')
    const p: Propuesta = { tipo: 'producto', producto_id: 'pBot', factor: 1, origen: 'nombre' }
    expect(aConfirmarPorEmpaque(l, p, unidadE)).toBeNull()
    expect(motivoFueraDeLote(l, p, unidadE, null)).toBeNull()
  })
  it('elegido a mano y producto nuevo: igual; otro empaque se nombra («PAQ» → paquete; «DISPLAY» → empaque)', () => {
    const l = conUc('Refresco X', 'paq.')
    expect(aConfirmarPorEmpaque(l, { tipo: 'producto', producto_id: 'pBot', factor: 1, origen: 'manual' }, unidadE))
      .toBe('la factura dice paquete («paq.») y el factor es 1')
    const nuevo: Propuesta = { tipo: 'nuevo', nuevo: { nombre: 'Refresco Y', unidad: 'ud', area: 'barra', categoria: 'c', cuenta: 'c' }, factor: 1, origen: 'nuevo' }
    expect(aConfirmarPorEmpaque(conUc('Refresco Y', 'DISPLAY'), nuevo, unidadE)).toBe('la factura dice empaque («DISPLAY») y el factor es 1')
    expect(motivoFueraDeLote(conUc('Refresco Y', 'DISPLAY'), nuevo, unidadE, null)).toBe('empaque')
  })
  it('no aplica: factor distinto de 1, artículo en g, unidad de medida que no es «Unid», propuesta de cuenta', () => {
    const l = conUc('Refresco X', 'CJ')
    expect(aConfirmarPorEmpaque(l, { tipo: 'producto', producto_id: 'pRef', factor: 12, origen: 'manual' }, unidadE)).toBeNull()
    expect(aConfirmarPorEmpaque(l, { tipo: 'producto', producto_id: 'pG', factor: 1, origen: 'manual' }, unidadE)).toBeNull()
    expect(aConfirmarPorEmpaque(conUc('Refresco X', 'CJ', 'Kg'), { tipo: 'producto', producto_id: 'pRef', factor: 1, origen: 'manual' }, unidadE)).toBeNull()
    expect(aConfirmarPorEmpaque(l, { tipo: 'cuenta', cuenta: 'c', origen: 'manual' }, unidadE)).toBeNull()
  })
})
