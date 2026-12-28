// Contenido por unidad, pieza 1 (SPEC-contenido-por-unidad §3, §6.1). TODOS los datos son FICTICIOS: artículos,
// detalles, proveedores («P1», «P2») y llaves inventados. Mutación: `scripts/contenido/mutar_contenido.py`.
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import {
  avisoNombre, baseDeUnidad, guardaContenido, guardaPresentacion, HABITUALES, lecturaDelNombre, lecturasDeLinea, proponerContenido,
  PUNTOS_DE_ENTRADA, revisarRegla, textoContenido, textoUnidadComercial, UMBRAL_AVISO_NOMBRE,
  type ArticuloContenido, type EntradaGuarda, type LineaArticulo, type LineaGuarda, type PuntoDeEntrada,
} from './contenidoArticulo'
import { contenidoDelDetalle, UC_BOTELLA, UC_EMPAQUE, UC_ENVASE } from './contenidoDelDetalle'

const HOY = '2026-12-03'
const ALIM = '2399999000000' // CABYS ficticio de la división 23 (alimentos)
const BEB = '2449999000000'  // bebida (244)
const CERV = '2439999000000' // cerveza (243)
const LIMP = '3649999000000' // empaque de plástico (364): no alimentario

const art = (nombre: string, unidad: string, categoria = 'alimentos', extra: Partial<ArticuloContenido> = {}): ArticuloContenido =>
  ({ nombre, unidad, categoria, ...extra })
let n = 0
const lin = (detalle: string, o: Partial<LineaArticulo> = {}): LineaArticulo =>
  ({ fecha: '2026-11-25', proveedor: 'P1', llave: `k${(n += 1)}`, factor: 1, detalle, unidad: 'Unid', unidad_comercial: null, cabys: ALIM, ...o })
const g = (detalle: string, o: Partial<LineaGuarda> = {}): LineaGuarda => ({ detalle, unidad: 'Unid', unidad_comercial: null, cabys: ALIM, ...o })
const guarda = (linea: LineaGuarda, articulo: ArticuloContenido, factor: number | null = 1, punto: EntradaGuarda['punto'] = 'por_factura') =>
  guardaPresentacion({ punto, linea, factor, articulo })

// ── §6.1: propuesta por artículo ───────────────────────────────────────────────────────────────────────────────
describe('proponerContenido — fixtures de §6.1', () => {
  it('F01 «ACEITE SESAMO TOSTADO 500ML» · Unid → ml 500, media (una sola fuente)', () => {
    const p = proponerContenido(art('Aceite de sésamo', 'botella'), [lin('ACEITE SESAMO TOSTADO 500ML')], HOY)
    expect([p.base, p.contenido, p.confianza, p.fuente]).toEqual(['ml', 500, 'media', 'detalle'])
    expect(p.botones.map(b => b.texto)).toEqual(['Sí, 500 ml', 'Se usa por unidad', 'Otro…'])
  })
  it('F02 + segunda FE de otro proveedor «ACEITE SESAMO 0.5 L» → alta', () => {
    const p = proponerContenido(art('Aceite de sésamo', 'botella'),
      [lin('ACEITE SESAMO TOSTADO 500ML'), lin('ACEITE SESAMO 0.5 L', { proveedor: 'P2', fecha: '2026-11-20' })], HOY)
    expect([p.base, p.contenido, p.confianza]).toEqual(['ml', 500, 'alta'])
    expect(p.lecturas.filter(l => l.contenido !== null)).toHaveLength(2)
  })
  it('F03 «CERVEZA RUBIA 330ML 1X24» · CJ, factor 24 → ml 330, alta', () => {
    const p = proponerContenido(art('Cerveza rubia', 'botella', 'cervezas'), [lin('CERVEZA RUBIA 330ML 1X24', { unidad_comercial: 'CJ', factor: 24, cabys: CERV })], HOY)
    expect([p.base, p.contenido, p.confianza]).toEqual(['ml', 330, 'alta'])
  })
  it('F04 «VINO BLANCO SECO» → baja, botones 750 ml · 1 L · 375 ml (nunca preseleccionados)', () => {
    const p = proponerContenido(art('Vino blanco seco', 'botella', 'vinos'), [lin('VINO BLANCO SECO', { cabys: '2429999000000' })], HOY)
    expect([p.base, p.contenido, p.confianza]).toEqual([null, null, 'baja'])
    expect(p.botones.map(b => b.texto)).toEqual(['750 ml', '1 L', '375 ml', 'Otro…'])
    expect(p.botones.some(b => b.accion === 'aceptar')).toBe(false)
  })
  it('F05 «LIMON MESINO» → baja, primero «Se usa por unidad»', () => {
    const p = proponerContenido(art('Limón', 'ud'), [lin('LIMON MESINO')], HOY)
    expect(p.confianza).toBe('baja')
    expect(p.botones[0].accion).toBe('por_unidad')
  })
  it('F06 «NORI HOJAS X50» · PQ, artículo en paquete → ud 50, media (el empaque nunca es alta)', () => {
    const p = proponerContenido(art('Alga para rollos', 'paquete'), [lin('NORI HOJAS X50', { unidad_comercial: 'PQ' })], HOY)
    expect([p.base, p.contenido, p.confianza]).toEqual(['ud', 50, 'media'])
  })
  it('F07 «QUESO CREMA» · u. comercial «ud 250gr» → g 250, media, fuente unidad comercial (R-I4)', () => {
    const p = proponerContenido(art('Queso crema', 'ud'), [lin('QUESO CREMA', { unidad_comercial: 'ud 250gr' })], HOY)
    expect([p.base, p.contenido, p.confianza, p.fuente]).toEqual(['g', 250, 'media', 'unidad_comercial'])
  })
  it('F08 «BOLSA BASURA 30 GAL X10», CABYS no alimentario → no lee contenido; primero «No va en recetas»', () => {
    const p = proponerContenido(art('Bolsa de basura', 'paquete', 'insumos'), [lin('BOLSA BASURA 30 GAL X10', { cabys: LIMP })], HOY)
    expect([p.contenido, p.confianza]).toEqual([null, 'baja'])
    expect(p.botones.map(b => b.accion)).toEqual(['no_va', 'por_unidad', 'otro'])
  })
  it('F09 «SALSA PICANTE 150ML y 300ML» → baja: más de un contenido', () => {
    const p = proponerContenido(art('Salsa picante', 'botella'), [lin('SALSA PICANTE 150ML y 300ML')], HOY)
    expect(p.confianza).toBe('baja')
    expect(p.porque).toMatch(/más de un contenido/)
  })
  it('F10 «TORNILLO 85X120» → medida física: ni contenido ni empaque', () => {
    const p = proponerContenido(art('Tornillo', 'ud', 'insumos'), [lin('TORNILLO 85X120', { cabys: '4299999000000' })], HOY)
    expect([p.contenido, p.confianza]).toEqual([null, 'baja'])
    expect(p.lecturas.every(l => l.contenido === null)).toBe(true)
  })
})

describe('proponerContenido — fuentes, confianza y ventana', () => {
  it('F11 caja «24 × 330 ml» con factor 1 a una botella: el cociente no da una pieza → se descarta con su porqué', () => {
    const p = proponerContenido(art('Cerveza rubia', 'botella', 'cervezas'), [lin('CERVEZA RUBIA 330ML 1X24', { unidad_comercial: 'CJ', cabys: CERV })], HOY)
    expect(p.contenido).toBeNull()
    expect(p.lecturas[0].porque).toMatch(/no da el contenido de una pieza/)
  })
  it('F12 TODAS las lecturas de los 90 días, la más reciente primero; las de antes de 90 días, fuera', () => {
    const p = proponerContenido(art('Salsa de soya', 'botella'), [
      lin('SALSA SOYA 1L', { fecha: '2026-10-01' }), lin('SALSA SOYA 1000 ML', { fecha: '2026-11-30' }),
      lin('SALSA SOYA 1 L', { fecha: '2026-09-05' }), lin('SALSA SOYA 500 ML', { fecha: '2026-09-04' }), // 89 días: dentro · 90: fuera
    ], HOY)
    expect(p.lecturas.map(l => l.fecha)).toEqual(['2026-11-30', '2026-10-01', '2026-09-05'])
    expect([p.contenido, p.confianza]).toEqual([1000, 'alta'])
  })
  it('F13 lecturas que no coinciden → baja, sin pre-llenar, sin marcar «mezcla»', () => {
    const p = proponerContenido(art('Salsa de soya', 'botella'), [lin('SALSA SOYA 1L'), lin('SALSA SOYA 500ML', { proveedor: 'P2' })], HOY)
    expect([p.base, p.contenido, p.confianza]).toEqual([null, null, 'baja'])
    expect(p.porque).toMatch(/no coinciden \(1 L, 500 ml\)/)
    expect(JSON.stringify(p)).not.toMatch(/mezcla/i)
  })
  it('F14 detalle + nombre del artículo: no son independientes → media', () => {
    const p = proponerContenido(art('Aceite de sésamo 500 ml', 'botella'), [lin('ACEITE SESAMO 500ML')], HOY)
    expect([p.contenido, p.confianza, p.fuente]).toEqual([500, 'media', 'detalle'])
  })
  it('F15 solo el nombre → media, fuente nombre; el nombre que contradice la factura → baja', () => {
    const solo = proponerContenido(art('Mirin 1 L', 'botella'), [], HOY)
    expect([solo.base, solo.contenido, solo.confianza, solo.fuente]).toEqual(['ml', 1000, 'media', 'nombre'])
    const contra = proponerContenido(art('Mirin 1 L', 'botella'), [lin('MIRIN 500ML')], HOY)
    expect(contra.confianza).toBe('baja')
  })
  it('F16 detalle + unidad comercial de la misma línea: independientes → alta', () => {
    const p = proponerContenido(art('Queso crema', 'ud'), [lin('QUESO CREMA 250G', { unidad_comercial: 'ud 250gr' })], HOY)
    expect([p.base, p.contenido, p.confianza]).toEqual(['g', 250, 'alta'])
  })
  it('F17 dos líneas con la MISMA llave y proveedor no son independientes → media', () => {
    const p = proponerContenido(art('Aceite de sésamo', 'botella'),
      [lin('ACEITE SESAMO 500ML', { llave: 'k-igual' }), lin('ACEITE SESAMO 500ML', { llave: 'k-igual', fecha: '2026-11-01' })], HOY)
    expect(p.confianza).toBe('media')
  })
  it('F18 alta exige CABYS de alimento: sin CABYS, aunque haya dos fuentes, media', () => {
    const p = proponerContenido(art('Aceite de sésamo', 'botella'),
      [lin('ACEITE SESAMO 500ML', { cabys: null }), lin('ACEITE SESAMO 0.5 L', { proveedor: 'P2', cabys: null })], HOY)
    expect(p.confianza).toBe('media')
  })
  it('F19 el empaque en un artículo en ud no es contenido (es el factor)', () => {
    const p = proponerContenido(art('Huevo', 'ud'), [lin('HUEVOS 30 UND', { unidad_comercial: 'CJ', factor: 30 })], HOY)
    expect(p.contenido).toBeNull()
    expect(p.lecturas[0].porque).toMatch(/es el empaque/)
  })
  it('F20 «REFRESCO COLA 12OZ» de una bebida: onza líquida → ml', () => {
    const p = proponerContenido(art('Refresco cola', 'botella', 'bebidas_sin_alcohol'), [lin('REFRESCO COLA 12OZ', { cabys: BEB })], HOY)
    expect(p.base).toBe('ml')
    expect(p.contenido).toBeCloseTo(354.9, 1)
  })
  it('F21 «cj 48ud/50gr» en la unidad comercial, factor 48 → g 50 (la barra separa dos datos)', () => {
    expect(textoUnidadComercial('cj 48ud/50gr')).toBe('cj 48ud 50gr')
    const p = proponerContenido(art('Galleta de arroz', 'ud'), [lin('GALLETA ARROZ', { unidad_comercial: 'cj 48ud/50gr', factor: 48 })], HOY)
    expect([p.base, p.contenido, p.fuente]).toEqual(['g', 50, 'unidad_comercial'])
  })
  it('F22 unidad comercial sin dígitos («CJ») no es lectura propia; «ud 1» tampoco', () => {
    expect(textoUnidadComercial('CJ')).toBeNull()
    expect(lecturasDeLinea(lin('X', { unidad_comercial: 'ud 1' }), art('X', 'ud')).map(l => l.fuente)).toEqual(['detalle'])
  })
  it('F23 artículos de medida: base fija, sin lecturas; los de conteo, null', () => {
    expect(baseDeUnidad('g')).toEqual({ base: 'g', contenido: 1 })
    expect(baseDeUnidad('litro')).toEqual({ base: 'ml', contenido: 1000 })
    expect(baseDeUnidad('galon')).toEqual({ base: 'ml', contenido: 3785 })
    for (const u of ['ud', 'botella', 'paquete', 'cubeta', 'orden']) expect(baseDeUnidad(u)).toBeNull()
    expect(proponerContenido(art('Arroz', 'g'), [lin('ARROZ 50LB')], HOY).estado).toBe('medida')
  })
  it('F24 ya completo o «no va en recetas»: no se propone nada', () => {
    expect(proponerContenido(art('Sake', 'botella', 'licores', { unidad_base: 'ml', contenido_base: 720, contenido_origen: 'manual' }), [lin('SAKE 1.8L')], HOY).estado).toBe('completo')
    expect(proponerContenido(art('Servilleta', 'paquete', 'insumos', { contenido_origen: 'no_aplica' }), [], HOY).estado).toBe('completo')
  })
  it('F25 paquete en g: el contenido es el del paquete entero («12 x 30 g» = 360 g)', () => {
    const p = proponerContenido(art('Galleta', 'paquete'), [lin('GALLETA 12 X 30 G')], HOY)
    expect([p.base, p.contenido]).toEqual(['g', 360])
  })
  it('F49 paquete con factor 2: el empaque se divide por el factor («x100» = 2 paquetes de 50)', () => {
    const p = proponerContenido(art('Alga para rollos', 'paquete'), [lin('NORI HOJAS X100', { unidad_comercial: 'PQ', factor: 2 })], HOY)
    expect([p.base, p.contenido]).toEqual(['ud', 50])
  })
  it('F26 sin facturas y sin medida en el nombre → baja, botones por categoría (cervezas: 330 · 355 · 500 ml)', () => {
    const p = proponerContenido(art('Cerveza negra', 'botella', 'cervezas'), [], HOY)
    expect(p.confianza).toBe('baja')
    expect(p.botones.map(b => b.contenido)).toEqual([...HABITUALES.cervezas, undefined])
  })
  it('F27 la lectura del nombre del artículo', () => {
    expect(lecturaDelNombre(art('Sake de mesa 1.8 L', 'botella'))?.contenido).toBe(1800)
    expect(lecturaDelNombre(art('Limón', 'ud'))).toBeNull()
  })
})

// ── Hallazgo 313: envase de una pieza ≠ empaque ────────────────────────────────────────────────────────────────
describe('UC_ENVASE (313)', () => {
  it('F28 lata, frasco, garrafa… son de una pieza: separados de UC_EMPAQUE y de UC_BOTELLA', () => {
    for (const e of ['lata', 'frasco', 'garrafa', 'bidon', 'tarro', 'cubeta', 'balde']) {
      expect(UC_ENVASE.has(e)).toBe(true)
      expect(UC_EMPAQUE.has(e)).toBe(false)
      expect(UC_BOTELLA.has(e)).toBe(false)
    }
  })
  it('F29 «LATA» con «1X24» no son 24 en una lata → baja; «LATA» con «355ML» → alta', () => {
    expect(contenidoDelDetalle('Cerveza 355ML 1X24', 'Unid', 'LATA').confianza).toBe('baja')
    const una = contenidoDelDetalle('Cerveza 355ML', 'Unid', 'LATA')
    expect([una.base, una.porUnidad, una.confianza]).toEqual(['ml', 355, 'alta'])
    const caja = contenidoDelDetalle('Cerveza 355ML 1X24', 'Unid', 'CJ')
    expect([caja.factorPropuesto, caja.confianza]).toEqual([8520, 'alta'])
  })
})

// ── §3.3 y §3.4: LA guarda (hallazgo 312) ──────────────────────────────────────────────────────────────────────
describe('guardaPresentacion — fixtures de §6.1', () => {
  it('F30 «CAFE MOLIDO 1KG» → Café en cápsulas (ud, 1): guarda de contenido, fuera de lote', () => {
    const r = guarda(g('CAFE MOLIDO 1KG'), art('Café en cápsulas', 'ud', 'alimentos', { unidad_base: 'ud', contenido_base: 1 }))
    expect(r.contenido).toBe('la factura dice 1 kg y este artículo se usa por unidad')
    expect([r.fueraDeLote, r.segundoToque]).toEqual([true, true])
    expect(r.ofrecer).toEqual(['es_otro', 'asociar_igual'])
  })
  it('F31 «RON AÑEJO 750ML» → Licor de coco (ml 750): contenido igual, AVISO DE NOMBRE, fuera de lote', () => {
    const r = guarda(g('RON AÑEJO 750ML', { cabys: '2419999000000' }), art('Licor de coco', 'botella', 'licores', { unidad_base: 'ml', contenido_base: 750 }))
    expect(r.contenido).toBeNull()
    expect(r.nombre).toBe('el nombre de la factura no se parece a “Licor de coco”')
    expect(r.fueraDeLote).toBe(true)
  })
  it('F32 «SAKE MESA 1.8L» → Sake de mesa (ml 720): «la factura dice 1,8 L y el artículo es de 720 ml»', () => {
    const r = guarda(g('SAKE MESA 1.8L'), art('Sake de mesa', 'botella', 'licores', { unidad_base: 'ml', contenido_base: 720 }))
    expect(r.contenido).toBe('la factura dice 1,8 L y el artículo es de 720 ml')
    expect(r.nombre).toBeNull()
  })
  it('F33 «LECHE ENTERA 1000 ML» → Leche entera (ml 1 000): sin aviso (±1 %)', () => {
    const r = guarda(g('LECHE ENTERA 1000 ML'), art('Leche entera', 'botella', 'alimentos', { unidad_base: 'ml', contenido_base: 1000 }))
    expect([r.contenido, r.nombre, r.fueraDeLote]).toEqual([null, null, false])
    expect(r.ofrecer).toEqual(['asociar_igual'])
  })
  it('F34 «REFRESCO COLA 12OZ» → Refresco cola (ml 355): sin aviso (onza líquida)', () => {
    const r = guarda(g('REFRESCO COLA 12OZ', { cabys: BEB }), art('Refresco cola', 'botella', 'bebidas_sin_alcohol', { unidad_base: 'ml', contenido_base: 355 }))
    expect([r.contenido, r.nombre]).toEqual([null, null])
  })
})

describe('guardaPresentacion — reglas', () => {
  it('F35 sin contenido guardado, contra el NOMBRE (lo de hoy): «VINO TINTO 375ML» → «Vino tinto 750 ml»', () => {
    expect(guarda(g('VINO TINTO 375ML'), art('Vino tinto 750 ml', 'botella', 'vinos')).contenido)
      .toBe('la factura dice 375 ml y «Vino tinto 750 ml» es de 750 ml')
  })
  it('F36 un lado no dice nada: sin guarda de contenido', () => {
    expect(guardaContenido(g('VINO TINTO RESERVA'), 1, art('Vino tinto', 'botella', 'vinos', { unidad_base: 'ml', contenido_base: 750 }))).toBeNull()
    expect(guardaContenido(g('VINO TINTO 375ML'), 1, art('Vino tinto', 'botella', 'vinos'))).toBeNull()
  })
  it('F37 artículo de medida: solo la clase (ml contra g contradice; la cantidad es el factor)', () => {
    expect(guardaContenido(g('ACEITE 500ML'), 0.5, art('Harina', 'g'))).toBe('la factura dice 500 ml y este artículo se mide en peso (g)')
    expect(guardaContenido(g('HARINA 25KG'), 25000, art('Harina', 'g'))).toBeNull()
    expect(guardaContenido(g('SOYA 1 GAL'), 1, art('Soya', 'galon'))).toBeNull()
  })
  it('F37b artículo de medida con el tamaño en el NOMBRE: avisa la presentación (ronda 2 de la pieza 2, como AUD-286)', () => {
    expect(guardaContenido(g('RON AÑEJO 375ML', { cabys: '2419999000000' }), 0.375, art('Ron añejo 750 ml', 'litro', 'licores')))
      .toBe('la factura dice 375 ml y «Ron añejo 750 ml» es de 750 ml')
    expect(guardaContenido(g('RON AÑEJO 750ML', { cabys: '2419999000000' }), 0.75, art('Ron añejo 750 ml', 'litro', 'licores'))).toBeNull()
    // con la base guardada (la 222: g → g, 1) un artículo de medida sigue comparando solo la clase, nunca 25 000 contra 1
    expect(guardaContenido(g('HARINA 25KG'), 25000, art('Harina', 'g', 'alimentos', { unidad_base: 'g', contenido_base: 1 }))).toBeNull()
    expect(guardaContenido(g('ACEITE 500ML'), 0.5, art('Harina', 'g', 'alimentos', { unidad_base: 'g', contenido_base: 1 }))).toMatch(/peso \(g\)/)
  })
  it('F38 paquete en unidades, con el factor: «x50» a un paquete de 100 contradice; de 50, no', () => {
    expect(guardaContenido(g('NORI X50', { unidad_comercial: 'PQ' }), 1, art('Alga', 'paquete', 'alimentos', { unidad_base: 'ud', contenido_base: 100 })))
      .toBe('la factura dice 50 ud y el artículo es de 100 ud')
    expect(guardaContenido(g('NORI X50', { unidad_comercial: 'PQ' }), 1, art('Alga', 'paquete', 'alimentos', { unidad_base: 'ud', contenido_base: 50 }))).toBeNull()
    // con factor 2 (la caja trae 2 paquetes): 25 por paquete
    expect(guardaContenido(g('NORI X50', { unidad_comercial: 'PQ' }), 2, art('Alga', 'paquete', 'alimentos', { unidad_base: 'ud', contenido_base: 25 }))).toBeNull()
  })
  it('F39 CABYS no alimentario: la medida puede ser capacidad, sin guarda de contenido', () => {
    expect(guardaContenido(g('BOLSA BASURA 30 GAL', { cabys: LIMP }), 1, art('Bolsa basura', 'ud', 'insumos', { unidad_base: 'ud', contenido_base: 1 }))).toBeNull()
  })
  it('F40 la unidad comercial con contenido también cuenta en la guarda (R-I4)', () => {
    expect(guardaContenido(g('QUESO CREMA', { unidad_comercial: 'ud 250gr' }), 1, art('Queso crema', 'ud', 'alimentos', { unidad_base: 'g', contenido_base: 500 })))
      .toBe('la factura dice 250 g y el artículo es de 500 g')
  })
  it('F41 aviso de nombre: el código del proveedor no cuenta; «coincide» manda aunque la similitud sea baja', () => {
    expect(avisoNombre({ detalle: '[AB123] LIMONES MANDARINA', codigo: 'AB123' }, { nombre: 'Limón mandarina' })).toBeNull()
    expect(avisoNombre({ detalle: 'SALSA SOYA 1L' }, { nombre: 'Salsa de soya' })).toBeNull()
    expect(avisoNombre({ detalle: 'PAPEL ALUMINIO' }, { nombre: 'Salmón fresco' })).toMatch(/no se parece/)
  })
  it('F42 el umbral: justo en el umbral no avisa, debajo sí', () => {
    // «a b c» contra «a d e»: Dice = 2·1/6 = 0,333…
    expect(avisoNombre({ detalle: 'arroz blanco grano' }, { nombre: 'arroz rojo largo' }, 1 / 3)).toBeNull()
    expect(avisoNombre({ detalle: 'arroz blanco grano' }, { nombre: 'arroz rojo largo' }, 0.34)).toMatch(/no se parece/)
    // «coincide» (todas las palabras del artículo, 2/3 del detalle) no avisa aunque el umbral sea más alto que la similitud
    expect(avisoNombre({ detalle: 'LIMONES MANDARINA VERDES' }, { nombre: 'Limón mandarina' }, 0.9)).toBeNull()
    expect(UMBRAL_AVISO_NOMBRE).toBeGreaterThan(0)
    expect(UMBRAL_AVISO_NOMBRE).toBeLessThan(1)
  })
})

describe('contrato: una sola guarda para todos los puntos de entrada (312)', () => {
  it('F43 los puntos de entrada esperados (pieza 2 y siguientes los conectan)', () => {
    expect([...PUNTOS_DE_ENTRADA]).toEqual(['por_factura', 'a_mano', 'foto', 'asistente_ia'])
  })
  it('F44 el mismo caso da el MISMO resultado en todos los puntos: ningún camino con menos guarda', () => {
    const casos: [LineaGuarda, ArticuloContenido][] = [
      [g('CAFE MOLIDO 1KG'), art('Café en cápsulas', 'ud', 'alimentos', { unidad_base: 'ud', contenido_base: 1 })],
      [g('RON AÑEJO 750ML'), art('Licor de coco', 'botella', 'licores', { unidad_base: 'ml', contenido_base: 750 })],
      [g('LECHE ENTERA 1000 ML'), art('Leche entera', 'botella', 'alimentos', { unidad_base: 'ml', contenido_base: 1000 })],
    ]
    for (const [l, a] of casos) {
      const base = guarda(l, a, 1, 'por_factura')
      for (const p of PUNTOS_DE_ENTRADA) expect(guarda(l, a, 1, p)).toEqual(base)
    }
  })
  it('F45 un punto de entrada desconocido no pasa en silencio', () => {
    expect(() => guardaPresentacion({ punto: 'otro' as never, linea: g('X'), factor: 1, articulo: art('X', 'ud') })).toThrow(/desconocido/)
  })
})

describe('D8 y textos', () => {
  it('F46 «revisar factor»: factor 1 hacia g, litro o galón; hacia ud o botella, no', () => {
    expect(revisarRegla({ factor: 1, detalle: 'HARINA' }, { nombre: 'Harina', unidad: 'g' })).toEqual(['factor'])
    expect(revisarRegla({ factor: 1, detalle: 'VINO' }, { nombre: 'Vino', unidad: 'botella' })).toEqual([])
    expect(revisarRegla({ factor: 1000, detalle: 'HARINA 1KG' }, { nombre: 'Harina', unidad: 'g' })).toEqual([])
  })
  it('F47 «revisar asociación»: sin ninguna palabra en común', () => {
    expect(revisarRegla({ factor: 2, detalle: 'PAPEL ALUMINIO 30CM' }, { nombre: 'Salmón fresco', unidad: 'ud' })).toEqual(['asociacion'])
    expect(revisarRegla({ factor: 2, detalle: 'SALMON ENTERO' }, { nombre: 'Salmón fresco', unidad: 'ud' })).toEqual([])
  })
  it('F48 textoContenido', () => {
    expect([textoContenido('ml', 750), textoContenido('ml', 1800), textoContenido('g', 250), textoContenido('g', 1000), textoContenido('ud', 50)])
      .toEqual(['750 ml', '1,8 L', '250 g', '1 kg', '50 ud'])
  })
})

// ── Pieza 2: los puntos de entrada DE VERDAD llaman a la guarda (hallazgo 312; patrón de `ventasSoloPos.test.ts`) ──
describe('contrato pieza 2: cada camino que asocia a un artículo existente pasa por la guarda única', () => {
  const RAIZ = new URL('../../..', import.meta.url).pathname
  const leer = (r: string) => readFileSync(join(RAIZ, r), 'utf8').replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '')
  const archivos = (dir: string): string[] => readdirSync(dir).flatMap(n => {
    const p = join(dir, n)
    return statSync(p).isDirectory() ? archivos(p) : [p]
  })
  const fuentes = archivos(join(RAIZ, 'src'))
    .filter(p => /\.(ts|tsx)$/.test(p) && !/\.test\.tsx?$|\.testutil\.ts$/.test(p))
    .map(p => ({ ruta: relative(RAIZ, p), texto: readFileSync(p, 'utf8').replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '') }))
  // dónde vive cada punto de entrada que existe hoy, y la llamada que lo prueba
  const CABLEADO: Record<Exclude<PuntoDeEntrada, 'asistente_ia'>, { archivo: string; llamada: RegExp }[]> = {
    por_factura: [{ archivo: 'src/modules/inventario/InvPorFactura.tsx', llamada: /guardaDePropuesta\(\s*r\s*,\s*propuestaDe\(/ }],
    a_mano: [
      // «Por factura»: lo elegido a mano (Editor, «Es ese») es una propuesta con origen «manual» → punto «a_mano»
      { archivo: 'src/shared/fe/guardaIngesta.ts', llamada: /p\.origen === 'manual' \? 'a_mano'/ },
      { archivo: 'src/modules/inventario/FichaAcciones.tsx', llamada: /guardaDeLinea\(\s*'a_mano'/ },
    ],
    foto: [{ archivo: 'src/modules/inventario/InvLineasCostos.tsx', llamada: /guardaDeLinea\(\s*'foto'/ }],
  }
  it('F49 cada punto de entrada que existe en el código llama a la guarda; el asistente de IA todavía no existe', () => {
    for (const [punto, sitios] of Object.entries(CABLEADO)) {
      for (const s of sitios) expect(leer(s.archivo), `${punto} en ${s.archivo}`).toMatch(s.llamada)
    }
    expect([...PUNTOS_DE_ENTRADA].filter(p => !(p in CABLEADO))).toEqual(['asistente_ia'])
    // si aparece un camino del asistente que asocia, esta prueba obliga a cablearlo
    expect(fuentes.filter(f => /'asistente_ia'/.test(f.texto)).map(f => f.ruta)).toEqual(['src/shared/fe/contenidoArticulo.ts'])
  })
  // ronda 2 (verificador): F50 mira LLAMADA por llamada y su componente, no el archivo entero
  /** Llamadas que asocian sin pasar por la guarda A PROPÓSITO (una por una, con el porqué). */
  const PERMITIDAS: { archivo: string; componente: string; llamada: RegExp; porque: string }[] = [
    { archivo: 'src/modules/inventario/InvLineasCostos.tsx', componente: 'AConfirmarCard', llamada: /^resolverLinea\(\{ local: m\.location_id, \.\.\.r \}, 'producto', m\.producto_id,/,
      porque: '«Corregir factor»: el MISMO artículo con otro factor (no cambia de artículo)' },
  ]
  /** Cada llamada a `aceptarEnFila`, `resolverLinea` o `confirmarFoto` en src/modules, con su componente (función de arriba). */
  const llamadas = (f: { ruta: string; texto: string }) => {
    const out: { componente: string; llamada: string; cuerpo: string }[] = []
    const funciones = [...f.texto.matchAll(/^(?:export (?:default )?)?function (\w+)/gm)].map(m => ({ nombre: m[1], desde: m.index ?? 0 }))
    for (const m of f.texto.matchAll(/\b(aceptarEnFila|resolverLinea|confirmarFoto)\(/g)) {
      const en = m.index ?? 0
      let k = en + m[0].length, nivel = 1
      while (k < f.texto.length && nivel > 0) { if (f.texto[k] === '(') nivel += 1; else if (f.texto[k] === ')') nivel -= 1; k += 1 }
      const i = funciones.findLastIndex(x => x.desde < en)
      const fn = funciones[i] ?? { nombre: '(módulo)', desde: 0 }
      const hasta = funciones[i + 1]?.desde ?? f.texto.length
      out.push({ componente: fn.nombre, llamada: f.texto.slice(en, k).replace(/\s+/g, ' '), cuerpo: f.texto.slice(fn.desde, hasta) })
    }
    return out
  }
  /** Los argumentos de primer nivel de una llamada («f(a, { b, c }, 'x')» → ['a', '{ b, c }', "'x'"]). */
  const argumentos = (llamada: string) => {
    const dentro = llamada.slice(llamada.indexOf('(') + 1, -1)
    const out: string[] = []
    let nivel = 0, desde = 0
    for (let k = 0; k < dentro.length; k += 1) {
      const ch = dentro[k]
      if ('([{'.includes(ch)) nivel += 1
      else if (')]}'.includes(ch)) nivel -= 1
      else if (ch === ',' && nivel === 0) { out.push(dentro.slice(desde, k).trim()); desde = k + 1 }
    }
    out.push(dentro.slice(desde).trim())
    return out
  }
  it('F50 cada LLAMADA que asocia una línea a un artículo pasa por la guarda en su componente (o está permitida con su porqué)', () => {
    const sinGuarda: string[] = []
    let vistas = 0
    for (const f of fuentes.filter(x => x.ruta.startsWith('src/modules/'))) {
      for (const c of llamadas(f)) {
        vistas += 1
        // a una cuenta (literal): no hay artículo
        if (argumentos(c.llamada)[1] === "'cuenta'") continue
        if (PERMITIDAS.some(p => p.archivo === f.ruta && p.componente === c.componente && p.llamada.test(c.llamada))) continue
        if (!/\bguardaDe(Linea|Propuesta)\(/.test(c.cuerpo)) sinGuarda.push(`${f.ruta} · ${c.componente} · ${c.llamada.slice(0, 80)}`)
      }
    }
    expect(vistas).toBeGreaterThanOrEqual(6)
    expect(sinGuarda).toEqual([])
    // y nadie llama a las funciones de la base por fuera de la API
    expect(fuentes.filter(f => f.ruta.startsWith('src/modules/') && /inv_linea_resolver|inv_foto_confirmar/.test(f.texto)).map(f => f.ruta)).toEqual([])
  })
  it('F51 ninguna pantalla compara por su cuenta: `otraPresentacion`, `guardaContenido` y `avisoNombre` solo dentro de src/shared/fe', () => {
    const porSuCuenta = fuentes.filter(f => !f.ruta.startsWith('src/shared/fe/') && /\b(otraPresentacion|guardaContenido|avisoNombre|guardaPresentacion)\(/.test(f.texto))
    expect(porSuCuenta.map(f => f.ruta)).toEqual([])
    // y la única llamada a `guardaPresentacion` fuera de su archivo es el adaptador de la ingesta
    expect(fuentes.filter(f => f.ruta !== 'src/shared/fe/contenidoArticulo.ts' && /\bguardaPresentacion\(/.test(f.texto)).map(f => f.ruta))
      .toEqual(['src/shared/fe/guardaIngesta.ts'])
  })
  it('F52 «Por factura»: el lote filtra con la guarda (`motivoFueraDeLote` con `guardaDe(r)`)', () => {
    expect(leer('src/modules/inventario/InvPorFactura.tsx')).toMatch(/motivoFueraDeLote\(r, propuestaDe\(r\.grupo\), [^)]*\)?[^)]*, guardaDe\(r\)\)/)
  })
})
