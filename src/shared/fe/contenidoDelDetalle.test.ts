// Factor automático desde la descripción (G017-04/269, B-1/B-2): tabla de contrato con descripciones FICTICIAS pero
// realistas, y la cascada de `sugerencias.ts` con el producto destino (unidad compatible, confianza, guarda ×3, bloque).
import { describe, expect, it } from 'vitest'
import { cabysNoAlimento, contenidoDelDetalle, factorDesdeContenido, textoLeido, type Confianza } from './contenidoDelDetalle'
import { aConfirmarPorDescripcion, coincideNombre, factorUnidad, nombreNuevo, propuestaCompleta, sugerirLinea, unidadPropuesta, type Contexto, type LineaFe } from './sugerencias'
import type { ProductoCat } from './costos'

type Fila = [detalle: string, um: string | null, uc: string | null, base: 'g' | 'ml' | 'ud', porUnidad: number, multipack: number, factor: number | null, confianza: Confianza, cabys?: string]
// detalle · UnidadMedida · UnidadComercial → base · porUnidad · multipack · factorPropuesto · confianza
const CONTRATO: Fila[] = [
  // libras, onzas, galones
  ['Arroz p/sushi 50lb', 'Unid', null, 'g', 22680, 1, 22680, 'media'],
  ['Arroz p/sushi 50lb', 'Unid', 'SACO', 'g', 22680, 1, 22680, 'alta'],
  ['Arroz p/sushi 50lb', 'Unid', 'LB', 'ud', 1, 1, null, 'baja'],            // ¿por libra o por saco? no se adivina
  ['Salmón entero 10 lbs', 'Unid', 'CJ', 'g', 4536, 1, 4536, 'alta'],
  ['Pimienta negra 8 oz', 'Unid', 'bolsa', 'g', 226.8, 1, 226.8, 'alta'],
  ['Aceite vegetal 1 gal', 'Unid', 'GAL', 'ml', 3785, 1, 3785, 'alta'],
  ['Aceite 18L', 'Unid', 'GAL', 'ud', 1, 1, null, 'baja'],
  ['Detergente 5 gal', 'Unid', 'cubeta', 'ml', 18925, 1, 18925, 'alta'],
  // litros, ml, cc, kg, g
  ['Aceite 18L', 'Unid', 'CJ', 'ml', 18000, 1, 18000, 'alta'],
  ['Aceite 18L', 'Unid', null, 'ml', 18000, 1, 18000, 'media'],
  ['Leche 1 L', 'Unid', null, 'ml', 1000, 1, 1000, 'media'],
  ['Leche 1L', 'Otros', null, 'ml', 1000, 1, 1000, 'media'],
  ['Mayonesa 3.8 L', 'Unid', null, 'ml', 3800, 1, 3800, 'media'],
  ['Tequila 1 lt', 'Unid', 'BOT', 'ml', 1000, 1, 1000, 'alta'],
  ['Ron 1.75L', 'Unid', 'BOT', 'ml', 1750, 1, 1750, 'alta'],
  ['Vino tinto 750 ml', 'Unid', 'BOT', 'ml', 750, 1, 750, 'alta'],
  ['Crema 250 cc', 'Unid', 'BOT', 'ml', 250, 1, 250, 'alta'],
  ['Harina 25 kg', 'Unid', 'SACO', 'g', 25000, 1, 25000, 'alta'],
  ['Queso 2.5kg', 'Unid', null, 'g', 2500, 1, 2500, 'media'],
  ['Queso 2,5 kg', 'Unid', 'paquete', 'g', 2500, 1, 2500, 'alta'],
  ['Azúcar 0.500 kg', 'Unid', 'BOLSA', 'g', 500, 1, 500, 'alta'],
  ['Hielo bolsa 2kg', 'Unid', 'bolsa', 'g', 2000, 1, 2000, 'alta'],
  // multipacks
  ['Cerveza 330ML 1X24', 'Unid', 'CJ', 'ml', 330, 24, 7920, 'alta'],
  ['Cerveza 330ML 1X24', 'Unid', null, 'ml', 330, 24, 7920, 'media'],
  ['Cerveza 330ML 1X24', 'Unid', 'BOT', 'ud', 1, 1, null, 'baja'],          // una botella no trae 24
  ['Vino 750ML 1X12', 'Unid', 'Caja', 'ml', 750, 12, 9000, 'alta'],
  ['Salsa 6x1L', 'Unid', 'CJ', 'ml', 1000, 6, 6000, 'alta'],
  ['Salsa soya 12 x 355 ml', 'Unid', 'PQ', 'ml', 355, 12, 4260, 'alta'],
  ['Agua 600ml x 24', 'Unid', 'fardo', 'ml', 600, 24, 14400, 'alta'],
  ['Atún lata 170g x12', 'Unid', 'CJ', 'g', 170, 12, 2040, 'alta'],
  ['Refresco 2.5L x6', 'Unid', 'pq', 'ml', 2500, 6, 15000, 'alta'],
  ['Jengibre encurtido 1kg caja 10', 'Unid', 'CJ', 'g', 1000, 10, 10000, 'alta'],
  ['Cerveza lata 473 ml caja x 24', 'Unid', 'CJ', 'ml', 473, 24, 11352, 'alta'],
  ['Panko 1kg 1x10', 'Unid', 'CJ', 'g', 1000, 10, 10000, 'alta'],
  ['Sake 720ml 1x12 cj/12', 'Unid', 'CJ', 'ml', 720, 12, 8640, 'alta'],   // dos veces el mismo empaque: uno
  ['Servilletas paq 100', 'Unid', 'PQ', 'ud', 1, 100, 100, 'alta'],
  ['Huevos 30 und', 'Unid', 'CJ', 'ud', 1, 30, 30, 'alta'],
  ['Cerveza 5,2% 355ml 1x6', 'Unid', 'six', 'ml', 355, 6, 2130, 'alta'],   // el % no es contenido
  // exclusiones y ambigüedades: no se propone
  ['Tornillo 14X4"', 'Unid', null, 'ud', 1, 1, null, 'baja'],
  ['Tornillo 14X4', 'Unid', null, 'ud', 1, 1, null, 'baja'],
  ['Broca 1/2"', 'Unid', null, 'ud', 1, 1, null, 'baja'],
  ['Manguera 3 pulg', 'Unid', null, 'ud', 1, 1, null, 'baja'],
  ['Tubo 2″ x 6', 'Unid', null, 'ud', 1, 6, 6, 'media'],                 // la pulgada sale; queda «x 6»
  ['IVA 13%', 'Unid', null, 'ud', 1, 1, null, 'baja'],
  ['Vino 13% 750ml', 'Unid', 'BOT', 'ml', 750, 1, 750, 'alta'],
  ['Pack 350 ml y 473 ml', 'Unid', null, 'ud', 1, 1, null, 'baja'],
  ['Cebolla 2kg 3kg', 'Unid', null, 'ud', 1, 1, null, 'baja'],
  ['Cajas 4x6', 'Unid', null, 'ud', 1, 1, null, 'baja'],
  ['Azúcar 1.000 g', 'Unid', 'BOLSA', 'ud', 1, 1, null, 'baja'],         // ¿mil o uno?: no se adivina
  ['Limones', 'Unid', null, 'ud', 1, 1, null, 'baja'],
  ['Nori 50 hojas', 'Unid', 'PQ', 'ud', 1, 1, null, 'baja'],
  ['Producto sin contenido', 'Unid', null, 'ud', 1, 1, null, 'baja'],
  ['Harina 1 kg', 'Kg', null, 'ud', 1, 1, null, 'baja'],                  // la cantidad ya viene en kg: manda la tabla
  ['Taladro 500 W 2 kg', 'Unid', null, 'ud', 1, 1, null, 'baja', '4211111111111'], // CABYS de maquinaria
  // ronda 2: con CABYS que no es alimento ni bebida la medida puede ser capacidad: no se lee
  ['Cloro 3.8 L', 'Unid', 'garrafa', 'ud', 1, 1, null, 'baja', '3533111111111'],      // limpieza (CPC 353)
  ['Bolsa basura 30 gal', 'Unid', 'PQ', 'ud', 1, 1, null, 'baja', '3641111111111'],  // descartable (CPC 364): capacidad
  // ronda 3: con CABYS no alimentario SÍ se lee el empaque en unidades, siempre «media» (nunca alta, aunque diga PQ o CJ)
  ['Servilleta 2 capas 100 und', 'Unid', 'PQ', 'ud', 1, 100, 100, 'media', '3219311111111'],
  ['Servilletas paq 100', 'Unid', 'PQ', 'ud', 1, 100, 100, 'media', '3219311111111'],
  ['Producto B caja 24 Ud', 'Unid', null, 'ud', 1, 24, 24, 'media', '1234567890123'],
  ['Vaso desechable 1X24', 'Unid', 'CJ', 'ud', 1, 24, 24, 'media', '3641111111111'],
  ['Bolsa basura 30 gal x 10', 'Unid', null, 'ud', 1, 10, 10, 'media', '3641111111111'], // capacidad no; empaque sí
  ['Pintura 1 galón', 'Unid', null, 'ud', 1, 1, null, 'baja', '3511111111111'],          // capacidad: nada leído
  ['Tornillo 3/4"', 'Unid', null, 'ud', 1, 1, null, 'baja', '4291111111111'],            // pulgadas: nada leído
  ['Herramienta 14X4', 'Unid', null, 'ud', 1, 1, null, 'baja', '4291111111111'],         // ambiguo: como antes
  // ítem 6: con CABYS no alimentario «14X4» es medida (no empaque); queda «caja 100», a confirmar (antes: ambiguo, sin factor)
  ['Tornillo 14X4 caja 100', 'Unid', null, 'ud', 1, 100, 100, 'media', '4291111111111'],
  ['Bolsa 1.000 ml paq 50', 'Unid', null, 'ud', 1, 1, null, 'baja', '3641111111111'],    // «1.000»: ambiguo, como antes
  ['Vasos caja 50 paq 25', 'Unid', null, 'ud', 1, 1, null, 'baja', '3641111111111'],     // dos empaques: como antes
  ['Producto B caja 24 Ud', 'Unid', null, 'ud', 1, 24, 24, 'media', '2311111111111'],    // alimento: sin cambios
  ['Sal fina 1 kg', 'Unid', 'bolsa', 'ud', 1, 1, null, 'baja', '1621111111111'],   // división no verificada: no se lee
  // ronda 2: fracciones («1/2 lb» no es «2 lb»)
  ['Mantequilla 1/2 lb', 'Unid', 'bolsa', 'g', 226.8, 1, 226.8, 'alta'],
  ['Queso 3/4 lb', 'Unid', 'paquete', 'g', 340.2, 1, 340.2, 'alta'],
  ['Leche 1/2 galón', 'Unid', null, 'ml', 1893, 1, 1893, 'media'],
  ['Harina 1 1/2 kg', 'Unid', 'bolsa', 'g', 1500, 1, 1500, 'alta'],
  ['Harina 1-1/2 kg', 'Unid', 'bolsa', 'g', 1500, 1, 1500, 'alta'],
  ['Crema 1/3 L', 'Unid', 'BOT', 'ml', 333.3, 1, 333.3, 'alta'],
  ['Pimienta 1/4 lb x 12', 'Unid', 'CJ', 'g', 113.4, 12, 1361, 'alta'],
  ['Salsa 5/7 kg', 'Unid', 'CJ', 'ud', 1, 1, null, 'baja'],                    // fracción no reconocida
  ['Queso 3/2 lb', 'Unid', 'CJ', 'ud', 1, 1, null, 'baja'],                    // impropia: no se adivina
  ['Papel 4pq/10ud', 'Unid', null, 'ud', 1, 1, null, 'baja'],                  // número tras «/»: no se lee solo
  ['Arroz 2-3 kg', 'Unid', 'SACO', 'ud', 1, 1, null, 'baja'],                  // rango: no se lee «3 kg»
  ['Tornillo 5/16"', 'Unid', null, 'ud', 1, 1, null, 'baja'],                  // pulgadas con fracción
]

describe('contenidoDelDetalle — tabla de contrato', () => {
  it(`tiene 40 o más descripciones (${CONTRATO.length})`, () => expect(CONTRATO.length).toBeGreaterThanOrEqual(40))
  it.each(CONTRATO)('«%s» (%s / %s) → %s %s × %s = %s (%s)', (detalle, um, uc, base, porUnidad, multipack, factor, confianza, cabys) => {
    const c = contenidoDelDetalle(detalle, um, uc, cabys)
    expect({ base: c.base, porUnidad: c.porUnidad, multipack: c.multipack, factor: c.factorPropuesto, confianza: c.confianza })
      .toEqual({ base, porUnidad, multipack, factor, confianza })
    expect(c.porque.length).toBeGreaterThan(5)
    if (confianza === 'baja') expect(c.factorPropuesto).toBeNull()
  })
  it('sin contenido vs ambiguo: la cascada distingue (sinContenido)', () => {
    expect(contenidoDelDetalle('Limones', 'Unid', null).sinContenido).toBe(true)
    // ítem 6: «14X4"» es una medida física: ya no es «sin contenido» (D3 no pone × 1), es baja con el porqué
    expect(contenidoDelDetalle('Tornillo 14X4"', 'Unid', null).sinContenido).toBe(false)
    expect(contenidoDelDetalle('Tornillo 14X4"', 'Unid', null).porque).toContain('trae una medida')
    expect(contenidoDelDetalle('Tornillo 14X4', 'Unid', null).sinContenido).toBe(false)
    expect(contenidoDelDetalle('Pack 350 ml y 473 ml', 'Unid', null).porque).toContain('más de un contenido')
  })
  it('ronda 3, no alimento: empaque leído con su porqué en voseo y sinContenido=false; sin empaque, como antes (sinContenido)', () => {
    const paq = contenidoDelDetalle('Servilletas paq 100', 'Unid', null, '3219311111111')
    expect(paq.sinContenido).toBe(false)
    expect(paq.porque).toBe('el CABYS no es de alimento: se leyó el empaque (100 unidades), confirmalo')
    expect(paq.lectura).toBe('100 unidades')
    for (const d of ['Pintura 1 galón', 'Tornillo 3/4"', 'Bolsa basura 30 gal', 'Cloro 3.8 L', 'Saco 50 lb']) {
      const c = contenidoDelDetalle(d, 'Unid', null, '3511111111111')
      expect({ d, sin: c.sinContenido, f: c.factorPropuesto }).toEqual({ d, sin: true, f: null })
      expect(c.porque).toContain('capacidad')
    }
    // la capacidad nunca se lee aunque el producto destino sea g o litro
    const bolsa = contenidoDelDetalle('Bolsa basura 30 gal x 10', 'Unid', null, '3641111111111')
    expect(factorDesdeContenido(bolsa, 'litro')).toBeNull()
    expect(factorDesdeContenido(bolsa, 'galon')).toBeNull()
    expect(factorDesdeContenido(bolsa, 'ud')).toBe(10)
    // «24X12U» a un producto en paquete: 24 paquetes, también con no alimento
    expect(factorDesdeContenido(contenidoDelDetalle('Vasos 24X12U', 'Unid', null, '3641111111111'), 'paquete')).toBe(24)
  })
  it('CABYS: solo vacío, 01, 02, 04 y 21–24 (alimentos y bebidas) se leen; el resto (limpieza, descartables, maquinaria…) no', () => {
    expect(['4211111111111', '5411111111111', '9111111111111', '3533111111111', '3641111111111', '0311111111111', '1621111111111'].map(cabysNoAlimento))
      .toEqual([true, true, true, true, true, true, true])
    expect(['2111111111111', '2411111111111', '0111111111111', '0411111111111', '2299999999999', '', null].map(cabysNoAlimento))
      .toEqual([false, false, false, false, false, false, false])
  })
})

describe('factorDesdeContenido y el texto «Leído de la descripción»', () => {
  const arroz = contenidoDelDetalle('Arroz p/sushi 50lb', 'Unid', 'SACO')
  const cerveza = contenidoDelDetalle('Cerveza 330ML 1X24', 'Unid', 'CJ')
  it('g ← g · litro y galón ← ml · ud y botella ← multipack; otro par null', () => {
    expect(factorDesdeContenido(arroz, 'g')).toBe(22680)
    expect(factorDesdeContenido(arroz, 'litro')).toBeNull()
    expect(factorDesdeContenido(arroz, 'ud')).toBeNull()            // sin multipack: sigue la tabla (D3)
    expect(factorDesdeContenido(cerveza, 'ud')).toBe(24)
    expect(factorDesdeContenido(cerveza, 'botella')).toBe(24)
    expect(factorDesdeContenido(cerveza, 'litro')).toBe(7.92)
    expect(factorDesdeContenido(cerveza, 'g')).toBeNull()
    expect(factorDesdeContenido(cerveza, 'paquete')).toBeNull()
    expect(factorDesdeContenido(contenidoDelDetalle('Aceite 18L', 'Unid', 'CJ'), 'galon')).toBe(4.7556)
  })
  it('«50 lb = 22 680 g» (espacio duro de miles, nunca el punto) y «24 × 330 ml = 24 ud»', () => {
    expect(textoLeido(arroz, 22680, 'g')).toBe('50 lb = 22 680 g')
    expect(textoLeido(cerveza, 24, 'ud')).toBe('24 × 330 ml = 24 ud')
    expect(textoLeido(cerveza, 7.92, 'litro')).toBe('24 × 330 ml = 7,92 L')
  })
})

// ── En la cascada ────────────────────────────────────────────────────────────────────────────────────────────────
const prod = (o: Partial<ProductoCat> & { id: string; nombre: string }): ProductoCat =>
  ({ location_id: 'local-a', unidad: 'g', area: 'cocina', categoria: 'alimentos', cuenta_pl: 'alimentos', ...o })
const linea = (o: Partial<LineaFe> = {}): LineaFe => ({
  location_id: 'local-a', proveedor: '999000000001', numero_linea: 1, codigo: null, cabys: CAB, detalle: 'Producto uno',
  unidad: 'Unid', unidad_comercial: null, cantidad: 1, precio_unitario: 24000, descuento: null, subtotal: 24000, monto_total: 24000,
  impuesto_tarifa: 13, impuesto_monto: 3120, total_linea: 27120, ...o,
})
// por CABYS (paso 4): el nombre con «1x24» no cubre 2/3 del detalle para la coincidencia por nombre
const CAB = '2411111111111'
const reglaCab = (producto_id: string) =>
  ({ location_id: 'local-a', proveedor: '999000000002', llave: 'x', codigo_comercial: null, cabys: CAB, unidad: 'unid', producto_id, factor: 1 })
const ctx = (o: Partial<Contexto> = {}): Contexto =>
  ({ productos: [], reglas: (o.productos ?? []).map(p => reglaCab(p.id)), reglasCuenta: [], ...o })
const cerveza = [prod({ id: 'pC', nombre: 'Cerveza', unidad: 'ud', categoria: 'cervezas', cuenta_pl: 'cervezas' })]

describe('sugerirLinea — factor desde la descripción', () => {
  it('«Cerveza 330ML 1X24» por Unid con CJ a un producto en ud: × 24, alta, entra en bloque (antes × 1)', () => {
    const p = sugerirLinea(linea({ detalle: 'Cerveza 330ML 1X24', unidad_comercial: 'CJ' }), ctx({ productos: cerveza }))
    expect(p).toMatchObject({ tipo: 'producto', producto_id: 'pC', factor: 24, leido: { texto: '24 × 330 ml = 24 ud', confianza: 'alta' } })
    expect(aConfirmarPorDescripcion(p)).toBeNull()
  })
  it('la misma sin unidad comercial: × 24 pero media → «a confirmar» con el porqué (fuera del bloque)', () => {
    const p = sugerirLinea(linea({ detalle: 'Cerveza 330ML 1X24' }), ctx({ productos: cerveza }))
    expect(p).toMatchObject({ factor: 24, leido: { confianza: 'media' } })
    expect(aConfirmarPorDescripcion(p)).toContain('no confirma que sea el empaque')
    expect(propuestaCompleta(p)).toBe(true)                                     // se puede aceptar en su línea
  })
  it('guarda ×3: alta solo si el costo por ud queda dentro de ×3 del último del producto', () => {
    const l = linea({ detalle: 'Cerveza 330ML 1X24', unidad_comercial: 'CJ' })   // ₡24 000 / 24 = ₡1000 por ud
    const ok = sugerirLinea(l, ctx({ productos: cerveza, ultimoDe: new Map([['pC', 900]]), tipoCambio: 1 }))
    expect(ok).toMatchObject({ factor: 24, leido: { confianza: 'alta' } })
    const lejos = sugerirLinea(l, ctx({ productos: cerveza, ultimoDe: new Map([['pC', 100]]), tipoCambio: 1 }))
    expect(lejos).toMatchObject({ factor: 24, leido: { confianza: 'media' } })
    expect(aConfirmarPorDescripcion(lejos)).toContain('más de 3 veces')
    const sinTc = sugerirLinea(l, ctx({ productos: cerveza, ultimoDe: new Map([['pC', 900]]), tipoCambio: null }))
    expect(sinTc).toMatchObject({ leido: { confianza: 'media' } })              // hay historial y no se pudo comparar
    const sinHist = sugerirLinea(l, ctx({ productos: cerveza, ultimoDe: new Map(), tipoCambio: 1 }))
    expect(sinHist).toMatchObject({ leido: { confianza: 'alta' } })              // sin historial: alcanza con la unidad comercial
  })
  it('«Arroz p/sushi 50lb» con catálogo vacío: producto nuevo en g (no ud), × 22 680, «Leído de la descripción»', () => {
    const p = sugerirLinea(linea({ detalle: 'Arroz p/sushi 50lb', unidad_comercial: 'SACO', impuesto_tarifa: 1 }), ctx())
    expect(p).toMatchObject({ tipo: 'nuevo', factor: 22680, nuevo: { unidad: 'g', nombre: 'Arroz p/sushi 50 lb' }, leido: { texto: '50 lb = 22 680 g', confianza: 'alta' } })
    expect(propuestaCompleta(p)).toBe(true)
  })
  it('producto nuevo con multipack («1X24») sigue en ud con × 24', () => {
    expect(sugerirLinea(linea({ detalle: 'Cerveza 330ML 1X24', unidad_comercial: 'CJ' }), ctx()))
      .toMatchObject({ tipo: 'nuevo', factor: 24, nuevo: { unidad: 'ud' } })
  })
  it('ambiguo («Cajas 4x6») a un producto en ud: NO propone el 1 de D3; queda ✏️ con el porqué', () => {
    const p = sugerirLinea(linea({ detalle: 'Cajas 4x6' }), ctx({ productos: [prod({ id: 'pK', nombre: 'Cajas', unidad: 'ud' })] }))
    expect(p).toMatchObject({ tipo: 'producto', factor: null, leido: { confianza: 'baja' } })
    expect(propuestaCompleta(p)).toBe(false)
    expect(aConfirmarPorDescripcion(p)).toContain('ambiguo')
  })
  it('ítem 6: medida en pulgadas («Tornillo 14X4"») sin otro dato: sin factor (no el × 1 de D3), a confirmar', () => {
    const p = sugerirLinea(linea({ detalle: 'Tornillo 14X4"' }), ctx({ productos: [prod({ id: 'pT', nombre: 'Tornillo', unidad: 'ud' })] }))
    expect(p).toMatchObject({ tipo: 'producto', producto_id: 'pT', factor: null, origen: 'cabys', leido: { confianza: 'baja' } })
    expect(propuestaCompleta(p)).toBe(false)
    expect(aConfirmarPorDescripcion(p)).toContain('trae una medida')
  })
  it('pulgadas sueltas («Broca 1/2"») no se leen: D3 sigue (× 1, sin «leído»)', () => {
    const p = sugerirLinea(linea({ detalle: 'Broca 1/2"' }), ctx({ productos: [prod({ id: 'pT', nombre: 'Broca', unidad: 'ud' })] }))
    expect(p).toEqual({ tipo: 'producto', producto_id: 'pT', factor: 1, origen: 'cabys' })
  })
  it('una línea por Kg no cambia: manda la tabla («Harina 25 kg» por Kg → × 1000)', () => {
    const p = sugerirLinea(linea({ detalle: 'Harina 25 kg', unidad: 'Kg' }), ctx({ productos: [prod({ id: 'pH', nombre: 'Harina' })] }))
    expect(p).toEqual({ tipo: 'producto', producto_id: 'pH', factor: 1000, origen: 'cabys' })
  })
  it('«Salsa 6x1L» a un producto en litro: × 6; en galón: × 1,5852', () => {
    const l = linea({ detalle: 'Salsa 6x1L', unidad_comercial: 'CJ' })
    expect(sugerirLinea(l, ctx({ productos: [prod({ id: 'pS', nombre: 'Salsa', unidad: 'litro' })] }))).toMatchObject({ factor: 6 })
    expect(sugerirLinea(l, ctx({ productos: [prod({ id: 'pS', nombre: 'Salsa', unidad: 'galon' })] }))).toMatchObject({ factor: 1.5852 })
  })
})

// ── Agregado del coordinador (1-dic): caso real visto por el dueño, con datos FICTICIOS de la misma forma ─────────────
describe('paso 4 y producto nuevo: CABYS genérico, categoría y nombre', () => {
  const CAB_ALIM = '2399999999999'                       // «otros alimentos»: genérico
  const dulce = prod({ id: 'pDL', nombre: 'Dulce de leche pq 6kg', unidad: 'g', categoria: 'alimentos', cuenta_pl: 'alimentos' })
  const refresco = prod({ id: 'pRf', nombre: 'Refresco de cola', unidad: 'ud', categoria: 'bebidas_sin_alcohol', cuenta_pl: 'bebidas_sin_alcohol' })
  const agua = prod({ id: 'pAg', nombre: 'Agua embotellada', unidad: 'ud', categoria: 'bebidas_sin_alcohol', cuenta_pl: 'bebidas_sin_alcohol' })
  const PROV = '999000000001'
  const r = (producto_id: string, cabys: string, proveedor = PROV) =>
    ({ location_id: 'local-a', proveedor, llave: `k-${producto_id}`, codigo_comercial: null, cabys, unidad: 'unid', producto_id, factor: 1 })
  const c4 = (): Contexto => ({
    productos: [dulce, refresco, agua], reglasCuenta: [],
    // el proveedor vende de todo (dos bebidas y el dulce); el dulce es el ÚNICO producto con ese CABYS en el local
    reglas: [r('pDL', CAB_ALIM), r('pRf', '2441111111111'), r('pAg', '2441222222222')],
  })
  const L = (detalle: string, o: Partial<LineaFe> = {}) => linea({ detalle, cabys: CAB_ALIM, unidad: 'Unid', impuesto_tarifa: 1, ...o })

  it.each([
    ['EDAMAME 1LB', 'Edamame 1 lb', 'g', 453.6],
    ['EDAMAME SHELLED 1 LB', 'Edamame shelled 1 lb', 'g', 453.6],
    ['GYOZA DE CERDO 24X12U CJ', 'Gyoza de cerdo', 'ud', 288],   // PR 4 ola 1: el empaque no va en el nombre
  ])('«%s»: NO propone «Dulce de leche…» por CABYS; nuevo «%s» en %s × %s, con la alternativa visible', (detalle, nombre, unidad, factor) => {
    const p = sugerirLinea(L(detalle), c4())
    expect(p).toMatchObject({ tipo: 'nuevo', factor, alternativa: 'pDL', nuevo: { nombre, unidad, categoria: 'alimentos', cuenta: 'alimentos' } })
    expect(p.tipo === 'producto' && p.producto_id).toBe(false)
  })
  it('«24X12U» a un producto en paquete: 24 (paquetes de 12)', () => {
    const c = contenidoDelDetalle('GYOZA DE CERDO 24X12U CJ', 'Unid', null)
    expect([c.multipack, c.paquetes, factorDesdeContenido(c, 'ud'), factorDesdeContenido(c, 'paquete')]).toEqual([288, 24, 288, 24])
    expect(c.lectura).toBe('24 × 12 unidades')
  })
  it('«FILETE DE TILAPIA CAJA 4.54 KG» de un proveedor que vende de todo: Alimentos por CABYS (no «Bebidas sin alcohol»), × 4540 g', () => {
    const p = sugerirLinea(L('FILETE DE TILAPIA CAJA 4.54 KG', { cabys: '2122222222222', impuesto_tarifa: 13 }), c4())
    expect(p).toMatchObject({ tipo: 'nuevo', factor: 4540, nuevo: { nombre: 'Filete de tilapia caja 4.54 kg', unidad: 'g', categoria: 'alimentos', cuenta: 'alimentos' } })
  })
  it('sin certeza (CABYS fuera de la tabla, proveedor mixto, IVA 13 %): categoría y cuenta vacías', () => {
    const p = sugerirLinea(L('Cosa rara', { cabys: '3899999999999', impuesto_tarifa: 13 }), c4())
    expect(p).toMatchObject({ tipo: 'nuevo', nuevo: { categoria: '', cuenta: '' } })
  })
  it('categoría por nombre parecido del local antes que el CABYS', () => {
    const p = sugerirLinea(L('Agua embotellada sabor limón', { cabys: '2122222222222' }), c4())
    // «Agua embotellada» cubre 2 de 4 palabras: no es el mismo producto (nombre), pero es el más parecido → su categoría
    expect(p).toMatchObject({ tipo: 'nuevo', nuevo: { categoria: 'bebidas_sin_alcohol', cuenta: 'bebidas_sin_alcohol' } })
  })
})

// ── Hallazgos 402 («GL» = galón) y 401 (onza líquida en un artículo nuevo de bebida) · PR 2 ola 1 ─────────────────────
describe('402 · «GL», «GLS» y «GLN» son galón (3785 ml), solo con número delante o como unidad', () => {
  const ALIM = '2122222222222'
  it('«Salsa 1GL» y «Salsa 4X1GL» con CABYS de alimento → 3 785 y 15 140 ml', () => {
    expect(contenidoDelDetalle('Salsa 1GL', 'Unid', null, ALIM)).toMatchObject({ base: 'ml', porUnidad: 3785, multipack: 1, factorPropuesto: 3785, lectura: '1 gal' })
    expect(contenidoDelDetalle('Salsa 4X1GL', 'Unid', null, ALIM)).toMatchObject({ base: 'ml', porUnidad: 3785, multipack: 4, factorPropuesto: 15140 })
    expect(contenidoDelDetalle('Salsa 1 gls', 'Unid', null, ALIM)).toMatchObject({ factorPropuesto: 3785 })
    expect(contenidoDelDetalle('Salsa 2gln', 'Unid', null, ALIM)).toMatchObject({ factorPropuesto: 7570 })
  })
  it('«GL» como unidad comercial: 1 galón (media, solo la unidad lo dice)', () => {
    expect(contenidoDelDetalle('Salsa de la casa', 'Unid', 'GL', ALIM)).toMatchObject({ base: 'ml', factorPropuesto: 3785, confianza: 'media' })
  })
  it('«Limpiador 1GL» con CABYS 353 (limpieza): el contenido no se lee', () => {
    expect(contenidoDelDetalle('Limpiador 1GL', 'Unid', null, '3531111111111')).toMatchObject({ sinContenido: true, factorPropuesto: null })
  })
  it('«Angel» y «gl» suelto no se leen', () => {
    expect(contenidoDelDetalle('Salsa Angel', 'Unid', null, ALIM)).toMatchObject({ sinContenido: true, factorPropuesto: null })
    expect(contenidoDelDetalle('Salsa gl', 'Unid', null, ALIM)).toMatchObject({ sinContenido: true, factorPropuesto: null })
    expect(contenidoDelDetalle('Salsa GL picante', 'Unid', null, ALIM)).toMatchObject({ sinContenido: true, factorPropuesto: null })
  })
  it('la foto con unidad «GL» es galón (tabla de §2.2 vía el alias), y «1GL» no queda pegado en el nombre nuevo', () => {
    expect(unidadPropuesta('GL')).toBe('galon')
    expect(factorUnidad('gls', 'litro')).toBe(3.785)
    expect(unidadPropuesta('Angel')).toBeNull()
    // PR 4 ola 1: el tamaño de una pieza, canónico (el galón queda en galón); el empaque «4X» no va en el nombre
    expect(nombreNuevo('SALSA 4X1GL')).toBe('Salsa 1 gal')
    expect(nombreNuevo('Salsa 1GL')).toBe('Salsa 1 gal')
    // el producto creado con ese nombre sigue coincidiendo con su detalle (paso 5)
    expect(coincideNombre('Salsa 1GL', 'Salsa 1 gal')).toBe(true)
  })
})

describe('401 · artículo nuevo con contenido en onzas: líquida si es bebida', () => {
  it('«Jarabe 32OZ» CABYS 24: nace en litro, × 0,9464, media, fuera del lote, «onza leída como líquida»', () => {
    const p = sugerirLinea(linea({ detalle: 'Jarabe 32OZ', cabys: '2441111111111' }), ctx())
    expect(p).toMatchObject({ tipo: 'nuevo', factor: 0.9464, nuevo: { unidad: 'litro', categoria: 'bebidas_sin_alcohol' },
      leido: { texto: '32 oz = 0,9464 L', confianza: 'media', porque: 'onza leída como líquida' } })
    expect(aConfirmarPorDescripcion(p)).toBe('onza leída como líquida')
  })
  it('también con botella (BOT): una bebida en oz nunca entra en el lote', () => {
    const p = sugerirLinea(linea({ detalle: 'Jarabe 32OZ', cabys: '2441111111111', unidad_comercial: 'BOT' }), ctx())
    expect(p).toMatchObject({ factor: 0.9464, nuevo: { unidad: 'litro' }, leido: { confianza: 'media' } })
    expect(aConfirmarPorDescripcion(p)).toBe('onza leída como líquida')
  })
  it('CABYS sin categoría pero categoría de bebida por el nombre parecido: también líquida', () => {
    const vinos = [prod({ id: 'pV', nombre: 'Vermut rojo', unidad: 'botella', categoria: 'vinos', cuenta_pl: 'vinos' })]
    // el CABYS 21 no es bebida y no hay regla que lo asocie: la categoría sale del nombre parecido (a)
    const p = sugerirLinea(linea({ detalle: 'Vermut rojo dulce reserva 25.4 oz', cabys: '2122222222222' }), { productos: vinos, reglas: [], reglasCuenta: [] })
    expect(p).toMatchObject({ tipo: 'nuevo', nuevo: { unidad: 'litro', categoria: 'vinos' }, factor: 0.7512, leido: { porque: 'onza leída como líquida' } })
  })
  it('«Queso 8OZ» CABYS 22: en g como hoy (onza de peso)', () => {
    const p = sugerirLinea(linea({ detalle: 'Queso 8OZ', cabys: '2211111111111' }), ctx())
    expect(p).toMatchObject({ tipo: 'nuevo', factor: 226.8, nuevo: { unidad: 'g' }, leido: { texto: '8 oz = 226,8 g', confianza: 'media' } })
    expect(aConfirmarPorDescripcion(p)).not.toBe('onza leída como líquida')
  })
  it('«Queso 8OZ» con BOLSA: en g y alta, como hoy', () => {
    const p = sugerirLinea(linea({ detalle: 'Queso 8OZ', cabys: '2211111111111', unidad_comercial: 'BOLSA' }), ctx())
    expect(p).toMatchObject({ factor: 226.8, nuevo: { unidad: 'g' }, leido: { confianza: 'alta' } })
    expect(aConfirmarPorDescripcion(p)).toBeNull()
  })
  it('botella en oz que no es bebida: sigue en g, pero baja a media con «¿onza de peso o líquida?»', () => {
    const p = sugerirLinea(linea({ detalle: 'Salsa picante 5OZ', cabys: '2399999999999', unidad_comercial: 'BOT' }), ctx())
    expect(p).toMatchObject({ tipo: 'nuevo', nuevo: { unidad: 'g' }, factor: 141.7, leido: { confianza: 'media', porque: '¿onza de peso o líquida?' } })
    expect(aConfirmarPorDescripcion(p)).toBe('¿onza de peso o líquida?')
  })
  it('botella en ml que no es bebida: sin cambio (alta)', () => {
    const p = sugerirLinea(linea({ detalle: 'Salsa picante 150 ml', cabys: '2399999999999', unidad_comercial: 'BOT' }), ctx())
    expect(p).toMatchObject({ nuevo: { unidad: 'litro' }, leido: { confianza: 'alta' } })
  })
  it('un producto EXISTENTE no cambia (la onza líquida es solo para el artículo nuevo)', () => {
    const jarabe = [prod({ id: 'pJ', nombre: 'Jarabe', unidad: 'g', categoria: 'bebidas_sin_alcohol', cuenta_pl: 'bebidas_sin_alcohol' })]
    const p = sugerirLinea(linea({ detalle: 'Jarabe 32OZ', cabys: CAB }), ctx({ productos: jarabe }))
    expect(p).toMatchObject({ tipo: 'producto', producto_id: 'pJ', factor: 907.2 })
  })
})
