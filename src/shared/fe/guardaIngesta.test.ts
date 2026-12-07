// Contenido por unidad, pieza 2: el adaptador de la guarda en la ingesta (`guardaIngesta.ts`). Datos FICTICIOS.
import { describe, expect, it } from 'vitest'
import type { ProductoCat } from './costos'
import { aConfirmarPorCodigo, guardaDeLinea, guardaDePropuesta, lineaFe, motivoFueraDeLote, textosGuarda } from './guardaIngesta'
import { propuestaCompleta, sugerirLinea, type Contexto, type LineaFe, type Origen, type Propuesta } from './sugerencias'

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

// ── Ronda 2 del #482: un código de modelo quitado del nombre no entra en el lote ────────────────────────────────────────
describe('ronda 2 #482 · código de modelo quitado del nombre: fuera del lote', () => {
  const art = (id: string, nombre: string) => prod(id, nombre, 'ud')
  const CAT = [art('pFi', 'Filtro'), art('pPi', 'Pila'), art('pVi', 'Vitamina'), art('pCu', 'Cuchilla'), art('pSe', 'Servilletas')]
  const M = new Map(CAT.map(p => [p.id, p]))
  const ctx: Contexto = { productos: CAT, reglas: [], reglasCuenta: [] }
  const L = (detalle: string, unidad_comercial: string | null = null): LineaFe => ({ ...linea(detalle), cabys: null, unidad_comercial })
  const motivo = (l: LineaFe) => {
    const p = sugerirLinea(l, ctx)
    return { p, m: motivoFueraDeLote(l, p, id => M.get(id)?.unidad, guardaDePropuesta(l, p, id => M.get(id))) }
  }
  it.each([
    ['Filtro 88B3', 'pFi', '88B3'], ['Pila CR2032', 'pPi', 'CR2032'], ['Vitamina B12', 'pVi', 'B12'], ['Cuchilla 5512X', 'pCu', '5512X'],
    ['Filtro REF 77A2', 'pFi', 'REF 77A2'],
  ])('«%s» → «%s» por nombre, completa, pero fuera del lote con su porqué', (detalle, id, cod) => {
    const { p, m } = motivo(L(detalle))
    expect(p).toMatchObject({ tipo: 'producto', producto_id: id, origen: 'nombre', codigoQuitado: cod })
    expect(propuestaCompleta(p)).toBe(true)
    expect(m).toBe('codigo')
    expect(aConfirmarPorCodigo(p)).toBe(`se quitó un código del nombre («${cod}»): ¿es el mismo producto?`)
  })
  it('control: «Servilletas paq 100» contra «Servilletas» (se quitó el empaque, no un código) sigue entrando', () => {
    const { p, m } = motivo(L('Servilletas paq 100', 'CJ'))
    expect(p).toMatchObject({ tipo: 'producto', producto_id: 'pSe', origen: 'nombre', factor: 100 })
    expect(p.tipo === 'producto' && p.codigoQuitado).toBeFalsy()
    expect(propuestaCompleta(p)).toBe(true)
    expect(m).toBeNull()
  })
  it('el código del proveedor (codigo_comercial) no cuenta como código de modelo', () => {
    const l = { ...L('Filtro ZQ-77'), codigo: 'ZQ-77' }
    const { p, m } = motivo(l)
    expect(p).toMatchObject({ tipo: 'producto', producto_id: 'pFi', origen: 'nombre' })
    expect(m).toBeNull()
  })
  it('elegido a mano o igual sin limpiar: sin el motivo', () => {
    expect(aConfirmarPorCodigo({ tipo: 'producto', producto_id: 'pFi', factor: 1, origen: 'manual', codigoQuitado: '88B3' })).toBeNull()
    const { p } = motivo(L('Filtro'))
    expect(aConfirmarPorCodigo(p)).toBeNull()    // el artículo ya se llama con el código: coincide sin limpiar, no se quitó nada para encontrarlo
    const conCod = [art('pF8', 'Filtro 88B3')]
    const q = sugerirLinea(L('FILTRO 88B3'), { productos: conCod, reglas: [], reglasCuenta: [] })
    expect(q).toMatchObject({ tipo: 'producto', producto_id: 'pF8', origen: 'nombre' })
    expect(q.tipo === 'producto' && q.codigoQuitado).toBeFalsy()
  })
})
