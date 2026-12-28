// «🧮 Líneas y costos» v2, Fase 0 — conversión desde UnidadMedida, llave gemela de la 208, nombre, similitud y la
// cascada de sugerencias (SPEC-lineas-y-costos-v2 §2). Datos ficticios.
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import type { ProductoCat } from './costos'
import {
  aConfirmarPorDescripcion, aConfirmarPorFactor, aConfirmarPorPresentacion, coincideNombre, esServicio, factorContraDescripcion, nombreNuevo, otraPresentacion, palabras, parecidos, sinCodigo, factorDeCostumbre, factorPara, factorUnidad, limpiarNombre, llave, normalizarLlave, normalizar, nuevoDesdeLinea, propuestaCompleta, similitud, sugerirLinea, tamanoDelNombre,
  unidadLlave, unidadPropuesta, UMBRAL_CABYS_PROPONE, unidadSueltaConContenido, vistaPrevia, type Contexto, type LineaFe, type ReglaProducto,
} from './sugerencias'
import { motivoFueraDeLote } from './guardaIngesta'
import { contenidoDelDetalle } from './contenidoDelDetalle'

const sql208 = fs.readFileSync(path.resolve(__dirname, '../../../supabase/migrations/208_compras_f3_lineas_costos.sql'), 'utf8')
const fuente = fs.readFileSync(path.resolve(__dirname, 'sugerencias.ts'), 'utf8')
const sql282 = fs.readFileSync(path.resolve(__dirname, '../../../supabase/migrations/282_inv_llave_descripcion_cabys.sql'), 'utf8')
// Generado con Postgres 16 y la 282 (scripts/sql/282_contrato.sql): la llave que da la base para cada caso ficticio
const contrato282 = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'llave282.contrato.json'), 'utf8')) as
  { codigo: string | null; cabys: string | null; detalle: string | null; unidad: string | null; llave: string }[]

describe('§2.2 conversión desde UnidadMedida — una fila por caso (A3, A4)', () => {
  it.each([
    ['Kg', 'g', 1000], ['kg', 'g', 1000], ['g', 'g', 1], ['Oz', 'g', 28.3495], ['L', 'litro', 1], ['mL', 'litro', 0.001],
    ['Gal', 'galon', 1], ['Gal', 'litro', 3.785],
    ['Unid', 'ud', 1], ['Unid', 'botella', 1], ['Unid', 'paquete', 1], ['Unid', 'cubeta', 1], ['Unid', 'orden', 1],
  ])('%s → %s = %s', (fe, prod, f) => expect(factorUnidad(fe, prod)).toBe(f))

  it.each([
    ['Unid', 'g'], ['Unid', 'litro'], ['Kg', 'ud'], ['Kg', 'litro'], ['L', 'g'], ['mL', 'ud'], ['Sp', 'ud'], ['Otros', 'g'], ['caja', 'ud'],
    [null, 'g'], ['Kg', null], ['', 'ud'],
  ])('par sin fila %s → %s: vacío, se pide (NUNCA «1»)', (fe, prod) => expect(factorUnidad(fe, prod)).toBeNull())

  it('unidad propuesta del producto nuevo (D3: Unid → ud)', () => {
    expect(['Kg', 'g', 'Oz', 'L', 'mL', 'Gal', 'Unid', 'Sp', 'Otros'].map(unidadPropuesta))
      .toEqual(['g', 'g', 'g', 'litro', 'litro', 'galon', 'ud', null, null])
  })
  it('unidades de servicio', () => {
    // 211: lo decide el clasificador único (CABYS primero, unidad EXACTA)
    expect(['Sp', 'Os', 'Al', 'Spe', 'St', 'min', 's'].every(u => esServicio(null, u))).toBe(true)
    expect(['Kg', 'Unid', 'L', null, 'sp', 'cm', 'H'].some(u => esServicio(null, u))).toBe(false)
    expect(esServicio('6921000000000', 'm³')).toBe(true)
    expect(esServicio('8700000000000', 'Unid')).toBe(true)
  })
  it('tamaño leído del nombre: solo para g o litro y con un único tamaño', () => {
    expect(tamanoDelNombre('Vino tinto de prueba 750 ml', 'litro')).toBe(0.75)
    expect(tamanoDelNombre('Harina de prueba 1 KG', 'g')).toBe(1000)
    expect(tamanoDelNombre('Salsa 500g', 'g')).toBe(500)
    expect(tamanoDelNombre('Aceite 1,5 L', 'litro')).toBe(1.5)
    expect(tamanoDelNombre('Vino 750 ml', 'ud')).toBeNull()
    expect(tamanoDelNombre('Pack 350 ml y 473 ml', 'litro')).toBeNull()
    expect(tamanoDelNombre('Producto sin tamaño', 'g')).toBeNull()
    expect(tamanoDelNombre('Vino 750 ml', 'g')).toBeNull()
  })
})

describe('gemelas de _inv_norm / _inv_unidad / _inv_llave (contrato con la 208)', () => {
  it('los acentos que traduce la 208 son exactamente los de acá', () => {
    const m = sql208.match(/translate\(lower\(coalesce\(p, ''\)\), '([^']+)', '([^']+)'\)/)
    expect(m).not.toBeNull()
    expect(fuente).toContain(`const ACENTOS = '${m?.[1]}'`)
    expect(fuente).toContain(`const SIN_ACENTO = '${m?.[2]}'`)
  })
  it('la llave tiene el formato de la 208 + 282 (c|código|unidad · d|cabys|descripción|unidad; código = CABYS va por descripción)', () => {
    expect(sql282).toContain(`then 'c|' || btrim(p_codigo) || '|' || coalesce(p_unidad, 's/u')`)
    expect(sql282).toContain(`and btrim(p_codigo) is distinct from nullif(btrim(coalesce(p_cabys, '')), '')`)
    expect(sql282).toContain(`else 'd|' || coalesce(nullif(btrim(coalesce(p_cabys, '')), ''), '-') || '|' || coalesce(public._inv_norm_llave(p_detalle), '-')`)
    expect(sql208).toContain(`select coalesce(public._inv_norm(p_unidad_comercial), public._inv_norm(p_unidad), 's/u');`)
  })
  it('282: las expresiones de lote y fecha son las mismas, en el mismo orden, en SQL y en TS', () => {
    const cuerpo = sql282.slice(sql282.indexOf('create function public._inv_norm_llave'), sql282.indexOf('revoke all on function public._inv_norm_llave'))
    const sql = [...cuerpo.matchAll(/^\s+'(\(\?<!\[[^']+)', ' ', 'g'\)/gm)].map(m => m[1])
    const bloque = fuente.slice(fuente.indexOf('const SIN_LOTE_NI_FECHA'), fuente.indexOf('export function normalizarLlave'))
    const ts = [...bloque.matchAll(/^ {2}\/(.+)\/g,$/gm)].map(m => m[1].replace(/\\\//g, '/'))
    expect(sql).toHaveLength(6)
    expect(ts).toEqual(sql)
  })
  it('282: contrato con Postgres — la gemela da la MISMA llave en cada caso generado por la base', () => {
    expect(contrato282.length).toBeGreaterThanOrEqual(30)
    for (const c of contrato282) expect(llave(c.codigo, c.cabys, c.detalle, c.unidad)).toBe(c.llave)
  })
  it('normalizar, unidad y llave', () => {
    expect(normalizar('  Limón   ÑAME\tVerde ')).toBe('limon name verde')
    expect(normalizar('   ')).toBeNull()
    expect(unidadLlave('Kg', null)).toBe('kg')
    expect(unidadLlave('Unid', 'Caja')).toBe('caja')
    expect(unidadLlave(null, null)).toBe('s/u')
    expect(llave(' ABC-1 ', '123', 'x', 'kg')).toBe('c|ABC-1|kg')
    expect(llave('  ', '1234567890123', 'Atún  Rojo', 'unid')).toBe('d|1234567890123|atun rojo|unid')
    expect(llave(null, null, null, null)).toBe('d|-|-|s/u')
    // 282: código = CABYS → por descripción; otro código, igual que antes
    expect(llave('9990000000001', '9990000000001', 'Vino ficticio tinto', 'unid')).toBe('d|9990000000001|vino ficticio tinto|unid')
    expect(llave('9990000000001', '9990000000001', 'Vino ficticio tinto', 'unid')).not.toBe(llave('9990000000001', '9990000000001', 'Vino ficticio blanco', 'unid'))
    expect(normalizarLlave('Queso ficticio LOTE L-2231 vence 12/2027')).toBe('queso ficticio')
    expect(normalizarLlave('Broca ficticia 1/4 9/16 1-3/16')).toBe('broca ficticia 1/4 9/16 1-3/16')
    expect(normalizarLlave('Harina ficticia lote 6kg')).toBe('harina ficticia lote 6kg')
    expect(normalizarLlave('Lata ficticia lote 6 latas')).not.toBe(normalizarLlave('Lata ficticia lote 12 latas'))
  })
})

describe('nombre propuesto y similitud', () => {
  it('limpiarNombre: mayúscula inicial, sin códigos ni dobles espacios', () => {
    expect(limpiarNombre('  SALMON   FRESCO  00123456 ')).toBe('Salmon fresco')
    expect(limpiarNombre('ARROZ ** GRANO 750ML')).toBe('Arroz grano 750ml')
    expect(limpiarNombre(null)).toBe('')
  })
  it('acentos, mayúsculas, plural y orden no cambian la similitud', () => {
    expect(similitud('LIMONES MANDARINA', 'Limón mandarina')).toBe(1)
    expect(similitud('Queso crema', 'crema de queso')).toBe(1)
  })
  it('falso amigo: comparten una palabra, no alcanzan el umbral', () => {
    expect(similitud('Salsa de soya', 'Soya en grano')).toBeLessThan(0.6)
    expect(similitud('Atún en lata', 'Salmón fresco')).toBe(0)
  })
})

// ── La cascada ──────────────────────────────────────────────────────────────────────────────────────────────────
const prod = (o: Partial<ProductoCat> & { id: string; nombre: string }): ProductoCat =>
  ({ location_id: 'local-a', unidad: 'g', area: 'cocina', categoria: 'alimentos', cuenta_pl: 'alimentos', ...o })
const linea = (o: Partial<LineaFe> = {}): LineaFe => ({
  location_id: 'local-a', proveedor: '999000000001', numero_linea: 1, codigo: 'P-1', cabys: '1111111111111', detalle: 'Producto uno',
  unidad: 'Kg', unidad_comercial: null, cantidad: 2, precio_unitario: 5000, descuento: null, subtotal: 10000, monto_total: 10000,
  impuesto_tarifa: 1, impuesto_monto: 100, total_linea: 10100, ...o,
})
const regla = (o: Partial<ReglaProducto> & { producto_id: string }): ReglaProducto =>
  ({ location_id: 'local-a', proveedor: '999000000001', llave: 'x', codigo_comercial: null, cabys: null, unidad: 'kg', factor: 1000, ...o })
const ctx = (o: Partial<Contexto> = {}): Contexto => ({ productos: [], reglas: [], reglasCuenta: [], ...o })

describe('sugerirLinea — §2.1', () => {
  it('catálogo vacío: producto nuevo ya llenado, Kg → g × 1000, tarifa 1 % → Alimentos (completo, un toque)', () => {
    const p = sugerirLinea(linea({ detalle: 'SALMON  FRESCO' }), ctx())
    expect(p).toEqual({ tipo: 'nuevo', origen: 'nuevo', factor: 1000,
                        nuevo: { nombre: 'Salmon fresco', unidad: 'g', area: 'general', categoria: 'alimentos', cuenta: 'alimentos' } })
    expect(propuestaCompleta(p)).toBe(true)
  })
  it('D3: «Unid» → ud con factor 1; tarifa 13 % sin historia → falta la categoría (✏️, no se adivina)', () => {
    const p = sugerirLinea(linea({ unidad: 'Unid', impuesto_tarifa: 13 }), ctx())
    expect(p.tipo === 'nuevo' && p.factor).toBe(1)
    expect(p.tipo === 'nuevo' && p.nuevo.unidad).toBe('ud')
    expect(p.tipo === 'nuevo' && p.nuevo.categoria).toBe('')
    expect(propuestaCompleta(p)).toBe(false)
  })
  it('categoría y cuenta (1-dic): proveedor que vende de todo → vacías (no se adivina); de una sola categoría → esa; área la más usada', () => {
    const productos = [prod({ id: 'a', nombre: 'A', categoria: 'licores', cuenta_pl: 'licores', area: 'barra' }),
                       prod({ id: 'b', nombre: 'B', categoria: 'licores', cuenta_pl: 'licores', area: 'barra' }),
                       prod({ id: 'c', nombre: 'C', categoria: 'vinos', cuenta_pl: 'vinos', area: 'barra' })]
    const reglas = ['a', 'b', 'c'].map(id => regla({ producto_id: id }))
    expect(nuevoDesdeLinea(linea({ impuesto_tarifa: 13, detalle: 'Otra cosa' }), ctx({ productos, reglas })))
      .toMatchObject({ categoria: '', cuenta: '', area: 'barra' })
    const dos = ['a', 'b'].map(id => regla({ producto_id: id }))
    expect(nuevoDesdeLinea(linea({ impuesto_tarifa: 13, detalle: 'Otra cosa' }), ctx({ productos, reglas: dos })))
      .toMatchObject({ categoria: 'licores', cuenta: 'licores', area: 'barra' })
  })
  it('2 · mismo proveedor + código con otra unidad → mismo producto, factor por la tabla (no el viejo)', () => {
    const productos = [prod({ id: 'pS', nombre: 'Salmón' })]
    const reglas = [regla({ producto_id: 'pS', codigo_comercial: 'P-1', unidad: 'caja', factor: 5000 })]
    expect(sugerirLinea(linea(), ctx({ productos, reglas }))).toEqual({ tipo: 'producto', producto_id: 'pS', factor: 1000, origen: 'codigo' })
  })
  it('282: código = CABYS no propone por «mismo código» (un vino nuevo no cae en el surtido)', () => {
    const productos = [prod({ id: 'pV', nombre: 'Vinos ficticios (surtido)', unidad: 'litro' })]
    const reglas = [regla({ producto_id: 'pV', codigo_comercial: '1111111111111', cabys: '1111111111111', unidad: 'caja', factor: 0.75 })]
    const l = linea({ codigo: '1111111111111', cabys: '1111111111111', detalle: 'Vino ficticio rosado', unidad: 'Unid' })
    expect(sugerirLinea(l, ctx({ productos, reglas }))).not.toMatchObject({ origen: 'codigo' })
    // control: con un código propio sí propone por código
    const r2 = [regla({ producto_id: 'pV', codigo_comercial: 'V-1', unidad: 'caja', factor: 0.75 })]
    expect(sugerirLinea(linea({ codigo: 'V-1', detalle: 'Vino ficticio rosado', unidad: 'Unid' }), ctx({ productos, reglas: r2 }))).toMatchObject({ origen: 'codigo' })
  })
  it('4 · mismo CABYS en el local con UN producto (otro proveedor) → ese; con dos, no', () => {
    const productos = [prod({ id: 'p1', nombre: 'Uno' }), prod({ id: 'p2', nombre: 'Dos' })]
    const r1 = regla({ producto_id: 'p1', proveedor: '999000000002', cabys: '1111111111111' })
    expect(sugerirLinea(linea({ codigo: null, detalle: 'UNO' }), ctx({ productos, reglas: [r1] }))).toMatchObject({ tipo: 'producto', producto_id: 'p1', origen: 'cabys' })
    const r2 = regla({ producto_id: 'p2', proveedor: '999000000003', cabys: '1111111111111' })
    expect(sugerirLinea(linea({ codigo: null, detalle: 'Zzz' }), ctx({ productos, reglas: [r1, r2] })).tipo).toBe('nuevo')
  })
  it('4 · 9-dic: el CABYS es una categoría: comparte material pero no es el mismo producto (0,67) → nuevo con «¿o es X?»; ≥ 0,8 sí', () => {
    // ficticio, la forma del caso real: «Vaso de 2oz almidón de maíz» no es «Plato 8x8 s/d almidón maíz» (mismo CABYS)
    const productos = [prod({ id: 'pPl', nombre: 'Plato 8x8 s/d almidon maiz', unidad: 'ud' })]
    const reglas = [regla({ producto_id: 'pPl', proveedor: '999000000002', cabys: '3649000000000', unidad: 'unid', factor: 1 })]
    const vaso = linea({ codigo: null, cabys: '3649000000000', detalle: 'Vaso de 2oz almidon de maiz', unidad: 'Unid' })
    expect(similitud(vaso.detalle, 'Plato 8x8 s/d almidon maiz')).toBeCloseTo(2 / 3, 5)
    expect(sugerirLinea(vaso, ctx({ productos, reglas }))).toMatchObject({ tipo: 'nuevo', alternativa: 'pPl', nuevo: { nombre: 'Vaso de almidon de maiz 2 oz' } })
    // otra variedad de la misma marca (0,57): tampoco
    const vermut = [prod({ id: 'pVr', nombre: 'Vermut marca x rosso 750ml', unidad: 'litro' })]
    const rv = [regla({ producto_id: 'pVr', proveedor: '999000000002', cabys: '2422000000000', unidad: 'unid', factor: 0.75 })]
    expect(sugerirLinea(linea({ codigo: null, cabys: '2422000000000', detalle: 'Vermut Marca X Extra Dry 750ml', unidad: 'Unid' }), ctx({ productos: vermut, reglas: rv })))
      .toMatchObject({ tipo: 'nuevo', alternativa: 'pVr' })
    // el mismo producto con el tamaño escrito distinto (1,0) sí se propone por CABYS
    expect(sugerirLinea(linea({ codigo: null, cabys: '3649000000000', detalle: 'PLATO 8X8 S/D ALMIDON MAIZ', unidad: 'Unid' }), ctx({ productos, reglas })))
      .toMatchObject({ tipo: 'producto', producto_id: 'pPl', origen: 'cabys' })
    expect(UMBRAL_CABYS_PROPONE).toBe(0.8)
  })
  it('4 · el CABYS de OTRO local no cuenta (multi-local)', () => {
    const productos = [prod({ id: 'pB', nombre: 'Uno', location_id: 'local-b' })]
    const reglas = [regla({ producto_id: 'pB', location_id: 'local-b', cabys: '1111111111111' })]
    expect(sugerirLinea(linea({ detalle: 'Zzz' }), ctx({ productos, reglas })).tipo).toBe('nuevo')
  })
  it('ronda 2 · falso amigo por nombre: «LECHE DE COCO» no es «Leche» (cubre 1 de 2 palabras); «Leche entera 1 L» sí es «Leche entera»', () => {
    const productos = [prod({ id: 'pL', nombre: 'Leche', unidad: 'litro' })]
    expect(sugerirLinea(linea({ detalle: 'LECHE DE COCO', cabys: null, unidad: 'L' }), ctx({ productos })).tipo).toBe('nuevo')
    expect(coincideNombre('LECHE DE COCO', 'Leche')).toBe(false)
    expect(coincideNombre('Leche entera 1 L', 'Leche entera')).toBe(true)
    expect(coincideNombre('SALMON FRESCO 750ML KG', 'Salmón fresco')).toBe(true)
    expect(coincideNombre('Queso crema philadelphia', 'Queso crema')).toBe(true)
    expect(coincideNombre('Queso', 'Queso crema')).toBe(false)
  })
  it('4 · CABYS con nombre muy distinto (Costilla → Lomo): NO se propone (sigue la cascada) y queda como alternativa; parecido, sí', () => {
    const productos = [prod({ id: 'pLo', nombre: 'Lomo de res' })]
    const reglas = [regla({ producto_id: 'pLo', proveedor: '999000000002', cabys: '1111111111111' })]
    expect(sugerirLinea(linea({ codigo: null, detalle: 'COSTILLA DE CERDO' }), ctx({ productos, reglas })))
      .toMatchObject({ tipo: 'nuevo', alternativa: 'pLo', nuevo: { nombre: 'Costilla de cerdo' } })
    expect(sugerirLinea(linea({ codigo: null, detalle: 'LOMO RES PREMIUM' }), ctx({ productos, reglas })))
      .toEqual({ tipo: 'producto', producto_id: 'pLo', factor: 1000, origen: 'cabys' })
  })
  it('V4 · la cuenta de servicio de OTRO local no se propone (multi-local)', () => {
    const reglasCuenta = [{ location_id: 'local-b', proveedor: '999000000001', llave: 'a', cuenta_pl: 'limpieza', creado_en: '2026-11-20T10:00:00Z' }]
    expect(sugerirLinea(linea({ unidad: 'Sp' }), ctx({ reglasCuenta })))
      .toEqual({ tipo: 'cuenta', cuenta: '', origen: 'servicios', motivo: 'por la unidad (Sp)' })
  })
  it('5 · un producto con el MISMO nombre en otro local no se ofrece (multi-local)', () => {
    const productos = [prod({ id: 'pB', nombre: 'Limón mandarina', location_id: 'local-b' })]
    expect(sugerirLinea(linea({ detalle: 'Limón mandarina', cabys: null }), ctx({ productos })).tipo).toBe('nuevo')
  })
  it('5 · nombre parecido: un único candidato sobre el umbral; dos, ninguno', () => {
    const uno = [prod({ id: 'pL', nombre: 'Limón mandarina' })]
    expect(sugerirLinea(linea({ detalle: 'LIMONES MANDARINA', cabys: null }), ctx({ productos: uno }))).toMatchObject({ producto_id: 'pL', origen: 'nombre', factor: 1000 })
    const dos = [...uno, prod({ id: 'pL2', nombre: 'Mandarina limón' })]
    expect(sugerirLinea(linea({ detalle: 'LIMONES MANDARINA', cabys: null }), ctx({ productos: dos })).tipo).toBe('nuevo')
  })
  it('5 · un producto de otra unidad: asocia pero el factor queda vacío (se pide)', () => {
    const productos = [prod({ id: 'pV', nombre: 'Vino tinto', unidad: 'litro' })]
    const p = sugerirLinea(linea({ detalle: 'Vino tinto', unidad: 'Kg' }), ctx({ productos }))
    expect(p).toMatchObject({ tipo: 'producto', producto_id: 'pV', factor: null })
    expect(propuestaCompleta(p)).toBe(false)
  })
  it('«Unid» a un producto en litro con el tamaño en el nombre → propuesto y marcado «leído del nombre»', () => {
    const productos = [prod({ id: 'pV', nombre: 'Vino tinto', unidad: 'litro' })]
    expect(sugerirLinea(linea({ detalle: 'Vino tinto 750 ml', unidad: 'Unid', cabys: '2421111111111' }), ctx({ productos })))
      .toMatchObject({ producto_id: 'pV', factor: 0.75, leidoDelNombre: true })
  })
  it('7 · unidad de servicio → la última cuenta del proveedor; sin historia, falta elegir', () => {
    const reglasCuenta = [
      { location_id: 'local-a', proveedor: '999000000001', llave: 'a', cuenta_pl: 'limpieza', creado_en: '2026-11-01T10:00:00Z' },
      { location_id: 'local-a', proveedor: '999000000001', llave: 'b', cuenta_pl: 'servicios', creado_en: '2026-11-20T10:00:00Z' },
    ]
    expect(sugerirLinea(linea({ unidad: 'Sp' }), ctx({ reglasCuenta })))
      .toEqual({ tipo: 'cuenta', cuenta: 'servicios', origen: 'servicio', motivo: 'por la unidad (Sp)' })
    // 211: sin historia sigue siendo CUENTA (por elegir), nunca «nada» ni producto
    expect(sugerirLinea(linea({ unidad: 'Os' }), ctx())).toEqual({ tipo: 'cuenta', cuenta: '', origen: 'servicios', motivo: 'por la unidad (Os)' })
  })
  describe('211 · clasificador primero (SPEC-servicios-clasificador-211 §3.1, §6.1 cascada)', () => {
    it('C2 · unidad Sp sin historial, con «Servicios» activa → cuenta Servicios, completa (entra en «Aceptar las sugeridas»)', () => {
      const p = sugerirLinea(linea({ unidad: 'Sp' }), ctx({ cuentaServicios: 'servicios' }))
      expect(p).toEqual({ tipo: 'cuenta', cuenta: 'servicios', origen: 'servicios', motivo: 'por la unidad (Sp)' })
      expect(propuestaCompleta(p)).toBe(true)
    })
    it('C3 · CABYS de servicio con «Unid» → cuenta (hoy salía como producto nuevo «ud»)', () => {
      const p = sugerirLinea(linea({ cabys: '8700000000000', unidad: 'Unid', codigo: null }), ctx({ cuentaServicios: 'servicios' }))
      expect(p).toMatchObject({ tipo: 'cuenta', cuenta: 'servicios', motivo: 'por CABYS (servicio)' })
    })
    it('C1 · agua por m³ (CABYS 69) → cuenta; C6 · electricidad como bien (17) → cuenta «agua, luz o gas»', () => {
      expect(sugerirLinea(linea({ cabys: '6921000000000', unidad: 'm³' }), ctx({ cuentaServicios: 'servicios' }))).toMatchObject({ tipo: 'cuenta' })
      expect(sugerirLinea(linea({ cabys: '1700000000000', unidad: 'Unid' }), ctx({ cuentaServicios: 'servicios' })))
        .toMatchObject({ tipo: 'cuenta', motivo: 'por CABYS (agua, luz o gas)' })
    })
    it('C4 · «cm» (centímetro) NO es servicio: sigue la cascada de producto', () => {
      expect(sugerirLinea(linea({ unidad: 'cm', cabys: null, detalle: 'Zzz' }), ctx({ cuentaServicios: 'servicios' })).tipo).toBe('nuevo')
    })
    it('(b) servicio con el MISMO código que una regla de producto en otra unidad → propone CUENTA, no ese producto', () => {
      const productos = [prod({ id: 'pS', nombre: 'Salmón' })]
      const reglas = [regla({ producto_id: 'pS', codigo_comercial: 'P-1', unidad: 'caja', factor: 5000 })]
      expect(sugerirLinea(linea({ unidad: 'Sp' }), ctx({ productos, reglas, cuentaServicios: 'servicios' })))
        .toMatchObject({ tipo: 'cuenta', cuenta: 'servicios' })
    })
    it('(c) emisor confirmado como proveedor de servicios → su cuenta («cuenta del proveedor»); solo en SU local', () => {
      const emisores = [{ location_id: 'local-a', cedula: '999000000001', es_servicio: true, cuenta_pl: 'mantenimiento' }]
      expect(sugerirLinea(linea({ unidad: 'Sp' }), ctx({ emisores, cuentaServicios: 'servicios' })))
        .toMatchObject({ tipo: 'cuenta', cuenta: 'mantenimiento', origen: 'emisor' })
      const otro = [{ location_id: 'local-b', cedula: '999000000001', es_servicio: true, cuenta_pl: 'mantenimiento' }]
      expect(sugerirLinea(linea({ unidad: 'Sp' }), ctx({ emisores: otro, cuentaServicios: 'servicios' }))).toMatchObject({ cuenta: 'servicios' })
      const no = [{ location_id: 'local-a', cedula: '999000000001', es_servicio: false, cuenta_pl: null }]
      expect(sugerirLinea(linea({ unidad: 'Sp' }), ctx({ emisores: no, cuentaServicios: 'servicios' }))).toMatchObject({ cuenta: 'servicios', origen: 'servicios' })
    })
    it('D5 · división 63 (comida servida): cuenta, pero solo UNA POR UNA', () => {
      expect(sugerirLinea(linea({ cabys: '6300000000000', unidad: 'Unid' }), ctx({ cuentaServicios: 'servicios' })))
        .toMatchObject({ tipo: 'cuenta', soloUnoPorUno: true })
    })
    it('C8 · mercadería de siempre (Kg, CABYS 23) no cambia', () => {
      expect(sugerirLinea(linea({ cabys: '2300000000000', detalle: 'Zzz' }), ctx({ cuentaServicios: 'servicios' })).tipo).toBe('nuevo')
    })
  })
  it('vista previa: 2 Kg → 2000 g a ₡5/g (y con tipo de cambio en otra moneda)', () => {
    expect(vistaPrevia(linea(), 1000, 1)).toEqual({ cantidad: 2000, costoCrc: 5 })
    expect(vistaPrevia(linea({ subtotal: 20 }), 1000, 500)).toEqual({ cantidad: 2000, costoCrc: 5 })
    expect(vistaPrevia(linea({ cantidad: null }), 1000, 1)).toBeNull()
  })
  it('propuestaCompleta rechaza factor vacío, cero o fuera de rango', () => {
    expect(propuestaCompleta({ tipo: 'producto', producto_id: 'x', factor: null, origen: 'manual' })).toBe(false)
    expect(propuestaCompleta({ tipo: 'producto', producto_id: 'x', factor: 0, origen: 'manual' })).toBe(false)
    expect(propuestaCompleta({ tipo: 'producto', producto_id: 'x', factor: 100001, origen: 'manual' })).toBe(false)
    expect(propuestaCompleta({ tipo: 'cuenta', cuenta: '', origen: 'manual' })).toBe(false)
    expect(propuestaCompleta({ tipo: 'nada' })).toBe(false)
  })
})

// ronda 3: con CABYS no alimentario se lee el EMPAQUE (no la capacidad), siempre «a confirmar», nunca en bloque
describe('factorPara — CABYS no alimentario (ronda 3)', () => {
  const NA = '3219311111111'
  const ud = (detalle: string, cabys = NA, unidad_comercial: string | null = null) =>
    factorPara(linea({ unidad: 'Unid', detalle, cabys, unidad_comercial, codigo: null }), 'ud')
  it.each([
    ['Servilletas paq 100', NA, 100], ['Producto B caja 24 Ud', '1234567890123', 24], ['Vaso desechable 1X24', '3641111111111', 24],
  ])('«%s» (CABYS %s) a un producto en ud → × %s, media, con el porqué', (detalle, cabys, f) => {
    const r = ud(detalle, cabys)
    expect(r.factor).toBe(f)
    expect(r.leidoDelNombre).toBe(true)
    expect(r.leido?.confianza).toBe('media')
    expect(r.leido?.porque).toContain('el CABYS no es de alimento: se leyó el empaque')
    expect(r.leido?.texto).toBe(`${f} unidades = ${f} ud`)
  })
  it('aunque la unidad comercial diga CJ o PQ, sigue media (no entra en «Aceptar las N»)', () => {
    expect(ud('Vaso desechable 1X24', '3641111111111', 'CJ').leido?.confianza).toBe('media')
    expect(ud('Servilletas paq 100', NA, 'PQ').leido?.confianza).toBe('media')
  })
  it.each(['Pintura 1 galón', 'Tornillo 3/4"', 'Producto sin empaque'])('«%s» no alimento sin empaque: nada leído, × 1 de D3 como antes', detalle => {
    const r = ud(detalle, '3511111111111')
    expect(r).toEqual({ factor: 1, leidoDelNombre: false })
  })
  it('no alimento a un producto en g o litro: la capacidad no se lee (factor vacío, como antes)', () => {
    const l = linea({ unidad: 'Unid', detalle: 'Bolsa basura 30 gal x 10', cabys: '3641111111111', codigo: null })
    expect(factorPara(l, 'litro')).toEqual({ factor: null, leidoDelNombre: false })
    expect(factorPara(l, 'g')).toEqual({ factor: null, leidoDelNombre: false })
  })
  it('alimento sin cambios: «Producto B caja 24 Ud» con CABYS 23 → × 24 media; «Servilletas paq 100» sin CABYS y PQ → alta', () => {
    expect(ud('Producto B caja 24 Ud', '2311111111111')).toMatchObject({ factor: 24, leido: { confianza: 'media' } })
    expect(ud('Producto B caja 24 Ud', '2311111111111').leido?.porque).not.toContain('CABYS')
    expect(ud('Servilletas paq 100', '', 'PQ')).toMatchObject({ factor: 100, leido: { confianza: 'alta' } })
  })
  it('en la cascada: producto del catálogo por nombre → propuesta a confirmar (fuera del bloque); producto nuevo → ud × 24 a confirmar', () => {
    const vaso = prod({ id: 'p-vaso', nombre: 'Vaso desechable', unidad: 'ud', categoria: 'insumos', cuenta_pl: 'descartables' })
    const l = linea({ unidad: 'Unid', detalle: 'Vaso desechable 1X24', cabys: '3641111111111', codigo: null, impuesto_tarifa: 13 })
    const p = sugerirLinea(l, ctx({ productos: [vaso] }))
    expect(p).toMatchObject({ tipo: 'producto', producto_id: 'p-vaso', factor: 24, origen: 'nombre' })
    expect(aConfirmarPorDescripcion(p)).toContain('confirmalo')
    const n = sugerirLinea(l, ctx())
    expect(n).toMatchObject({ tipo: 'nuevo', factor: 24, nuevo: { unidad: 'ud' } })
    expect(aConfirmarPorDescripcion(n)).toContain('confirmalo')
    // sin empaque: × 1 y NO queda a confirmar (como antes)
    const sin = sugerirLinea(linea({ unidad: 'Unid', detalle: 'Vaso desechable', cabys: '3641111111111', codigo: null }), ctx({ productos: [vaso] }))
    expect(sin).toMatchObject({ tipo: 'producto', factor: 1 })
    expect(aConfirmarPorDescripcion(sin)).toBeNull()
  })
})

// ── AUD-286 · guarda de presentación (Grok G-019): otra presentación nunca va en lote ─────────────────────────────────
describe('AUD-286 · guarda de presentación', () => {
  const vino = prod({ id: 'pV', nombre: 'Vino Ficticio Tinto 750 ml', unidad: 'botella' })
  const l375 = (o: Partial<LineaFe> = {}) => linea({ detalle: 'VINO FICTICIO TINTO 375ML', unidad: 'Unid', codigo: null, cabys: null, ...o })
  it('el caso de la spec §1.1: 375 ml por Unid → «Vino … 750 ml» (botella) por nombre: × 1 completa, pero a confirmar y fuera del lote', () => {
    const p = sugerirLinea(l375(), ctx({ productos: [vino] }))
    expect(p).toMatchObject({ tipo: 'producto', producto_id: 'pV', factor: 1, origen: 'nombre' })
    expect(propuestaCompleta(p)).toBe(true)                                       // se puede aceptar en su línea
    expect(aConfirmarPorPresentacion(p)).toBe('la factura dice 375 ml y «Vino Ficticio Tinto 750 ml» es de 750 ml')
  })
  it('aplica a los tres pasos que proponen un producto existente: código, CABYS y nombre', () => {
    const porCodigo = sugerirLinea(l375({ codigo: 'V-1' }), ctx({ productos: [vino], reglas: [regla({ producto_id: 'pV', codigo_comercial: 'V-1', unidad: 'bot', factor: 1 })] }))
    const porCabys = sugerirLinea(l375({ cabys: '2421111111111' }), ctx({ productos: [vino], reglas: [regla({ producto_id: 'pV', proveedor: '999000000002', cabys: '2421111111111' })] }))
    const porNombre = sugerirLinea(l375(), ctx({ productos: [vino] }))
    expect([porCodigo, porCabys, porNombre].map(p => [p.tipo === 'producto' && p.origen, !!aConfirmarPorPresentacion(p)]))
      .toEqual([['codigo', true], ['cabys', true], ['nombre', true]])
  })
  it('misma medida escrita distinto (1 L contra 1000 ml; 1.75 L contra 1750 ml): sin guarda, igual que antes', () => {
    const leche = prod({ id: 'pL', nombre: 'Leche entera 1 L', unidad: 'litro' })
    const p = sugerirLinea(linea({ detalle: 'LECHE ENTERA 1000 ML', unidad: 'L', codigo: null, cabys: null }), ctx({ productos: [leche] }))
    expect(p).toEqual({ tipo: 'producto', producto_id: 'pL', factor: 1, origen: 'nombre' })
    expect(aConfirmarPorPresentacion(p)).toBeNull()
    expect(otraPresentacion('Ron ficticio 1.75L', 'Ron ficticio 1750 ml')).toBeNull()
    expect(otraPresentacion('Pimienta 1 lb', 'Pimienta 453,6 g')).toBeNull()              // dentro del 1 %
  })
  it('un producto sin medida en el nombre (o una línea sin medida): sin cambio de comportamiento', () => {
    const sinMedida = prod({ id: 'pV', nombre: 'Vino ficticio tinto', unidad: 'botella' })
    expect(sugerirLinea(l375(), ctx({ productos: [sinMedida] }))).toEqual({ tipo: 'producto', producto_id: 'pV', factor: 1, origen: 'nombre' })
    expect(sugerirLinea(l375({ detalle: 'Vino ficticio tinto' }), ctx({ productos: [vino] })))
      .toEqual({ tipo: 'producto', producto_id: 'pV', factor: 1, origen: 'nombre' })
  })
  it('otra clase (g contra ml), el multipack no cuenta y lo ambiguo no decide', () => {
    expect(otraPresentacion('Salsa ficticia 500 g', 'Salsa ficticia 500 ml')).toBe('la factura dice 500 g y «Salsa ficticia 500 ml» es de 500 ml')
    expect(otraPresentacion('Cerveza ficticia 330ML 1X24', 'Cerveza ficticia 330 ml')).toBeNull()
    expect(otraPresentacion('Cerveza ficticia 473ML 1X24', 'Cerveza ficticia 330 ml')).toContain('473 ml')
    expect(otraPresentacion('Pack 350 ml y 473 ml', 'Pack 350 ml')).toBeNull()               // dos contenidos: no se lee uno
    expect(otraPresentacion('Harina ficticia 1.5L', 'Harina ficticia 25 kg')).toBe('la factura dice 1,5 L y «Harina ficticia 25 kg» es de 25 kg')
  })
  it('ronda 2 · centilitros: «75cl» y «70 CL» se leen (× 10 ml)', () => {
    expect(otraPresentacion('VINO FICTICIO TINTO 75CL', 'Vino Ficticio Tinto 750 ml')).toBeNull()
    expect(otraPresentacion('Ron ficticio 70 CL', 'Ron ficticio 750 ml')).toBe('la factura dice 700 ml y «Ron ficticio 750 ml» es de 750 ml')
  })
  it('ronda 2 · onza contra ml: onza LÍQUIDA (29,5735 ml), no peso; contra g sigue siendo peso', () => {
    expect(otraPresentacion('Cerveza ficticia 12oz', 'Cerveza ficticia 355 ml')).toBeNull()
    expect(otraPresentacion('Cerveza ficticia 355 ml', 'Cerveza ficticia 12 oz')).toBeNull()
    expect(otraPresentacion('Cerveza ficticia 16oz', 'Cerveza ficticia 355 ml')).toBe('la factura dice 16 oz y «Cerveza ficticia 355 ml» es de 355 ml')
    expect(otraPresentacion('Pimienta ficticia 8 oz', 'Pimienta ficticia 226,8 g')).toBeNull()
    expect(otraPresentacion('Pimienta ficticia 8 oz', 'Pimienta ficticia 500 g')).toContain('8 oz')
  })
  it('un producto nuevo o una cuenta no llevan la guarda', () => {
    expect(aConfirmarPorPresentacion(sugerirLinea(l375(), ctx()))).toBeNull()
    expect(aConfirmarPorPresentacion({ tipo: 'cuenta', cuenta: 'x', origen: 'manual' })).toBeNull()
  })
})

// ── Ronda 2 (coordinador, 2-dic): código del proveedor en la descripción y factor que contradice la medida ─────────────
describe('ronda 2 · código del proveedor dentro de la descripción', () => {
  it('sinCodigo: el prefijo entre corchetes y el código literal al inicio con « - », «:» o espacio', () => {
    expect(sinCodigo('[ZZ001] LAVAPLATOS FICTICIO 18.9 L')).toBe('LAVAPLATOS FICTICIO 18.9 L')
    expect(sinCodigo('  [ZZ001]-LAVAPLATOS FICTICIO')).toBe('LAVAPLATOS FICTICIO')
    expect(sinCodigo('ZZ001 - LAVAPLATOS FICTICIO', 'ZZ001')).toBe('LAVAPLATOS FICTICIO')
    expect(sinCodigo('zz001: LAVAPLATOS FICTICIO', 'ZZ001')).toBe('LAVAPLATOS FICTICIO')
    expect(sinCodigo('ZZ001 LAVAPLATOS FICTICIO', 'ZZ001')).toBe('LAVAPLATOS FICTICIO')
    expect(sinCodigo('ZZ0012 LAVAPLATOS', 'ZZ001')).toBe('ZZ0012 LAVAPLATOS')        // pegado: no es el código
    expect(sinCodigo('LAVAPLATOS ZZ001', 'ZZ001')).toBe('LAVAPLATOS ZZ001')          // solo al inicio
    expect(sinCodigo('[ZZ001]')).toBe('[ZZ001]')                                      // no queda nada: tal cual
    expect(sinCodigo(null)).toBeNull()
  })
  it('el nombre del producto nuevo sale sin el código; palabras() no lo usa', () => {
    expect(nombreNuevo('[ZZ001] LAVAPLATOS FICTICIO 18.9 L')).toBe('Lavaplatos ficticio 18.9 L')
    expect(limpiarNombre('[ZZ001] LAVAPLATOS FICTICIO')).toBe('Lavaplatos ficticio')
    expect([...palabras('[ZZ001] LAVAPLATOS FICTICIO')]).toEqual(['lavaplato', 'ficticio'])
    const p = sugerirLinea(linea({ detalle: 'ZZ001 - LAVAPLATOS FICTICIO 18.9 L', codigo: 'ZZ001', cabys: null, unidad: 'Unid' }), ctx())
    expect(p.tipo === 'nuevo' && p.nuevo.nombre).toBe('Lavaplatos ficticio 18.9 L')
  })
  it('con el código adelante, la coincidencia por nombre encuentra el producto (antes el código restaba cobertura)', () => {
    const productos = [prod({ id: 'pLv', nombre: 'Lavaplatos ficticio', unidad: 'litro' })]
    expect(coincideNombre('[ZZ001] LAVAPLATOS FICTICIO 18.9 L', 'Lavaplatos ficticio')).toBe(true)
    expect(sugerirLinea(linea({ detalle: 'ZZ001: LAVAPLATOS FICTICIO', codigo: 'ZZ001', cabys: null, unidad: 'L' }), ctx({ productos })))
      .toMatchObject({ tipo: 'producto', producto_id: 'pLv', origen: 'nombre' })
  })
})

describe('ronda 2 · factor que contradice la medida de la descripción', () => {
  const lv = (o: Partial<LineaFe> = {}) => linea({ detalle: '[ZZ001] LAVAPLATOS FICTICIO 18.9 L', unidad: 'Unid', cabys: '3531111111111', ...o })
  it('«… 18.9 L» a un producto en litro con factor 1000: a confirmar con el porqué; 18,9 (o dentro de 1 %) no', () => {
    expect(factorContraDescripcion(lv(), 'litro', 1000)).toBe('el factor no coincide con la descripción (dice 18,9 L; factor 1000)')
    expect(factorContraDescripcion(lv(), 'litro', 18.9)).toBeNull()
    expect(factorContraDescripcion(lv(), 'litro', 19)).toBeNull()
    expect(factorContraDescripcion(lv(), 'litro', 19.2)).toContain('factor 19,2')
    expect(factorContraDescripcion(lv(), 'g', 1000)).toBeNull()                      // otra clase: no se contrasta
  })
  it('con multipack contrasta medida × piezas; en g y en galón también', () => {
    const cer = linea({ detalle: 'Cerveza ficticia 330ML 1X24', unidad: 'Unid', cabys: null })
    expect(factorContraDescripcion(cer, 'litro', 7.92)).toBeNull()
    expect(factorContraDescripcion(cer, 'litro', 0.33)).toBe('el factor no coincide con la descripción (dice 24 × 330 ml; factor 0,33)')
    expect(factorContraDescripcion(linea({ detalle: 'Arroz ficticio 50lb', unidad: 'Unid' }), 'g', 50)).toContain('dice 50 lb')
    expect(factorContraDescripcion(lv(), 'galon', 5)).toBeNull()                     // 18,9 L = 4,9934 gal: dentro de 1 %
  })
  it('no aplica: línea que ya viene en una medida, producto en ud o botella, sin contenido o sin factor', () => {
    expect(factorContraDescripcion(lv({ unidad: 'L' }), 'litro', 1)).toBeNull()
    expect(factorContraDescripcion(lv(), 'ud', 1)).toBeNull()
    expect(factorContraDescripcion(lv(), 'botella', 1)).toBeNull()
    expect(factorContraDescripcion(lv({ detalle: 'LAVAPLATOS FICTICIO' }), 'litro', 1000)).toBeNull()
    expect(factorContraDescripcion(lv(), 'litro', null)).toBeNull()
  })
  it('aConfirmarPorFactor: producto existente (por su unidad), nuevo (la suya) y cuenta (nunca)', () => {
    const unidad = (id: string) => (id === 'pLv' ? 'litro' : undefined)
    expect(aConfirmarPorFactor(lv(), { tipo: 'producto', producto_id: 'pLv', factor: 1000, origen: 'manual' }, unidad)).toContain('factor 1000')
    expect(aConfirmarPorFactor(lv(), { tipo: 'producto', producto_id: 'pLv', factor: 18.9, origen: 'manual' }, unidad)).toBeNull()
    expect(aConfirmarPorFactor(lv(), { tipo: 'nuevo', nuevo: { nombre: 'X', unidad: 'litro', area: 'a', categoria: 'c', cuenta: 'c' }, factor: 1000, origen: 'manual' }, unidad))
      .toContain('dice 18,9 L')
    expect(aConfirmarPorFactor(lv(), { tipo: 'cuenta', cuenta: 'x', origen: 'manual' }, unidad)).toBeNull()
  })
})

// ── PR 4 ola 1 · nombre propuesto limpio (hallazgo 404(a); SPEC-lineas-y-costos-v2 §2.3; D-XML-2 «intermedia») ─────────
describe('PR 4 ola 1 · nombreNuevo: qué es + tamaño de UNA pieza', () => {
  it.each([
    // códigos: al inicio, en el medio y al final; con prefijo, sueltos y el codigo_comercial literal
    ['REF 77A2 Aceite ficticio 1L', null, 'Aceite ficticio 1 L'],
    ['Aceite ficticio COD 5512X oliva 500 ml', null, 'Aceite ficticio oliva 500 ml'],
    ['Aceite ficticio oliva 500 ml REF 77A2', null, 'Aceite ficticio oliva 500 ml'],
    ['Queso ficticio ZZ-123 crema 1kg', 'ZZ-123', 'Queso ficticio crema 1 kg'],
    ['ZZ-123 Queso ficticio crema 1kg', 'ZZ-123', 'Queso ficticio crema 1 kg'],
    ['Salsa ficticia 77A2 picante', null, 'Salsa ficticia picante'],
    ['[ZZ001] LAVAPLATOS FICTICIO 18.9 L', null, 'Lavaplatos ficticio 18.9 L'],
    // tamaño pegado, canónico y al final
    ['RON X ANEJO 750ML', null, 'Ron x anejo 750 ml'],
    ['RON X ANEJO 0.75L', null, 'Ron x anejo 750 ml'],
    ['Ron x añejo 75CL', null, 'Ron x añejo 750 ml'],
    ['HARINA FICTICIA 1KG', null, 'Harina ficticia 1 kg'],
    ['750ML Vino ficticio tinto', null, 'Vino ficticio tinto 750 ml'],
    ['Salsa ficticia 4X1GL', null, 'Salsa ficticia 1 gal'],
    ['Arroz ficticio 50lb', null, 'Arroz ficticio 50 lb'],
    ['Leche ficticia 1/2 galón', null, 'Leche ficticia 1/2 gal'],
    ['Jarabe ficticio 32OZ', null, 'Jarabe ficticio 32 oz'],
    // coma decimal: la misma forma que el punto
    ['Salsa ficticia 1,5L', null, 'Salsa ficticia 1.5 L'],
    ['Salsa ficticia 1.5L', null, 'Salsa ficticia 1.5 L'],
    // multipack y empaque: fuera; el tamaño de la pieza queda
    ['Cerveza ficticia 355ML 1X24', null, 'Cerveza ficticia 355 ml'],
    ['Cerveza ficticia 12 x 355 ml', null, 'Cerveza ficticia 355 ml'],
    ['Cerveza ficticia 330ml x 24', null, 'Cerveza ficticia 330 ml'],
    ['Agua ficticia 600 ml X6', null, 'Agua ficticia 600 ml'],
    ['Agua ficticia X6', null, 'Agua ficticia'],
    ['Arroz ficticio 1,5 lb', null, 'Arroz ficticio 1.5 lb'],
    ['Te ficticio CJ 12', null, 'Te ficticio'],
    ['Te ficticio caja x 24 500 ml', null, 'Te ficticio 500 ml'],
    ['Servilletas ficticias paq 100', null, 'Servilletas ficticias'],
    ['Huevos ficticios 24 UND', null, 'Huevos ficticios'],
    ['Gyoza ficticia 24X12U CJ', null, 'Gyoza ficticia'],
    // dos tamaños o ilegible: sin tamaño (y sin conector colgando)
    ['Cebolla ficticia 2kg 3kg', null, 'Cebolla ficticia'],
    ['Pack ficticio 350 ml y 473 ml', null, 'Pack ficticio'],
    ['Azúcar ficticia 1.000 g', null, 'Azúcar ficticia'],
    // lo que dice QUÉ es se queda: dimensión, porcentaje, un dígito pegado a letras
    ['Tornillo ficticio 14X4"', null, 'Tornillo ficticio 14x4"'],
    ['Cajas ficticias 4x6', null, 'Cajas ficticias 4x6'],
    ['Cerveza ficticia 5,2% 355ml', null, 'Cerveza ficticia 5,2% 355 ml'],
    ['Refresco 7up ficticio 355 ml', null, 'Refresco 7up ficticio 355 ml'],
    ['Aceite ficticio 3785 ML', null, 'Aceite ficticio 3785 ml'],
    // ronda 2 del #482: el prefijo es una palabra entera («Refresco-2L» no es «ref» + código)
    ['Refresco-2L', null, 'Refresco-2l'],
    ['Refresco ficticio REF-77A2', null, 'Refresco ficticio'],
  ])('«%s» (código %s) → «%s»', (detalle, codigo, esperado) => {
    expect(nombreNuevo(detalle, codigo)).toBe(esperado)
  })
  it('el artículo nuevo de la cascada sale sin el codigo_comercial aunque esté en el medio', () => {
    const p = sugerirLinea(linea({ codigo: 'ZQ-9', cabys: null, unidad: 'Unid', detalle: 'Vinagre ficticio ZQ-9 blanco 1L' }), ctx())
    expect(p.tipo === 'nuevo' && p.nuevo.nombre).toBe('Vinagre ficticio blanco 1 L')
  })
  it('tope de 120 con el tamaño incluido: el tamaño no se corta', () => {
    const n = nombreNuevo(`${'palabra '.repeat(30)}750ML`)
    expect(n.length).toBeLessThanOrEqual(120)
    expect(n.endsWith(' 750 ml')).toBe(true)
  })
  it('proveedor A «750ML 1X12» y proveedor B «0.75L» dan el mismo nombre', () => {
    const a = sugerirLinea(linea({ proveedor: '999000000001', codigo: 'A-1', cabys: null, unidad: 'Unid', detalle: 'RON X ANEJO 750ML 1X12' }), ctx())
    const b = sugerirLinea(linea({ proveedor: '999000000002', codigo: 'B-7', cabys: null, unidad: 'Unid', detalle: 'RON X ANEJO 0.75L' }), ctx())
    expect(a.tipo === 'nuevo' && a.nuevo.nombre).toBe('Ron x anejo 750 ml')
    expect(b.tipo === 'nuevo' && b.nuevo.nombre).toBe('Ron x anejo 750 ml')
  })
  // los dos artículos de ron: con los dos, «coincideNombre» no decide (dos candidatos) y antes salía un artículo nuevo duplicado
  const rones = [prod({ id: 'pR750', nombre: 'Ron x añejo 750 ml', unidad: 'botella' }), prod({ id: 'pR375', nombre: 'Ron x añejo 375 ml', unidad: 'botella' })]
  it('paso 5: B «RON X ANEJO 0.75L» propone el «Ron x añejo 750 ml» ya creado (origen «nombre»), no un nuevo', () => {
    const p = sugerirLinea(linea({ proveedor: '999000000002', codigo: 'B-7', cabys: null, unidad: 'Unid', unidad_comercial: 'BOT', detalle: 'RON X ANEJO 0.75L' }), ctx({ productos: rones }))
    expect(p).toMatchObject({ tipo: 'producto', producto_id: 'pR750', origen: 'nombre' })
    expect(aConfirmarPorPresentacion(p)).toBeNull()
  })
  it('paso 5 con el código del proveedor en el medio: también encuentra el artículo', () => {
    const p = sugerirLinea(linea({ codigo: 'B-7', cabys: null, unidad: 'Unid', detalle: 'RON B-7 X ANEJO 375ML' }), ctx({ productos: rones }))
    expect(p).toMatchObject({ tipo: 'producto', producto_id: 'pR375', origen: 'nombre' })
  })
  it('«375 ml» contra el artículo «750 ml» (único candidato) sigue siendo «otra presentación»', () => {
    const p = sugerirLinea(linea({ codigo: null, cabys: null, unidad: 'Unid', detalle: 'RON X ANEJO 375ML' }), ctx({ productos: [rones[0]] }))
    expect(p).toMatchObject({ tipo: 'producto', producto_id: 'pR750', origen: 'nombre' })
    expect(aConfirmarPorPresentacion(p)).toContain('la factura dice 375 ml')
  })
  it('el nombre propuesto se relee con la misma presentación (la guarda compara contra el nombre del artículo)', () => {
    for (const d of ['RON X ANEJO 0.75L', 'Salsa ficticia 4X1GL', 'Arroz ficticio 50lb', 'Salsa ficticia 1,5L', 'Aceite ficticio 3785 ML', 'Jarabe ficticio 32OZ'])
      expect(otraPresentacion(d, nombreNuevo(d)), d).toBeNull()
  })
})

describe('9-dic · «Unid» con el contenido de una pieza en la descripción entra en el lote', () => {
  // ficticio, la forma del caso real: «Crema dulce marca x 1L», 12 Unid → 12 L
  const crema = linea({ codigo: null, cabys: '2222900000100', detalle: 'CREMA DULCE MARCA X 1L', unidad: 'Unid', unidad_comercial: 'Unid', cantidad: 12, impuesto_tarifa: 1 })
  it('producto nuevo en litro, factor 1, confianza alta: completo; al lote no va solo porque es un producto nuevo (28-dic)', () => {
    const p = sugerirLinea(crema, ctx())
    expect(p).toMatchObject({ tipo: 'nuevo', factor: 1, nuevo: { unidad: 'litro' }, leido: { confianza: 'alta', porque: 'cada unidad de la factura es 1 L (lo dice la descripción)' } })
    expect(propuestaCompleta(p)).toBe(true)
    expect(aConfirmarPorDescripcion(p)).toBeNull()
    expect(motivoFueraDeLote(crema, p, () => null, null)).toBe('nuevo')
    const litro = { id: 'pCr', location_id: crema.location_id, nombre: 'Crema dulce marca', unidad: 'litro', area: 'cocina', categoria: 'alimentos', cuenta_pl: 'alimentos' }
    const existe = sugerirLinea(crema, ctx({ productos: [litro] }))
    expect(existe).toMatchObject({ tipo: 'producto', producto_id: 'pCr', factor: 1 })
    expect(motivoFueraDeLote(crema, existe, () => 'litro', null)).toBeNull()
  })
  it('sin unidad comercial también («Te verde 50g» → 50 g); a un artículo existente pasa por la guarda ×3', () => {
    const te = linea({ codigo: null, cabys: '2391300000000', detalle: 'TE VERDE 50g', unidad: 'Unid', unidad_comercial: null, subtotal: 2000, cantidad: 1 })
    expect(sugerirLinea(te, ctx())).toMatchObject({ tipo: 'nuevo', factor: 50, leido: { confianza: 'alta' } })
    const productos = [prod({ id: 'pT', nombre: 'Te verde', unidad: 'g' })]
    // 2000 / 50 g = 40 ₡/g: con el último a 40, alta; con el último a 4, más de ×3: media (a confirmar)
    expect(factorPara(te, 'g', { ultimo: 40, tipoCambio: 1 }).leido?.confianza).toBe('alta')
    expect(factorPara(te, 'g', { ultimo: 4, tipoCambio: 1 }).leido).toMatchObject({ confianza: 'media', porque: 'con este factor el costo se aleja más de 3 veces del último del producto' })
    expect(sugerirLinea(te, ctx({ productos, ultimoDe: new Map([['pT', 4]]), tipoCambio: 1 }))).toMatchObject({ tipo: 'producto', leido: { confianza: 'media' } })
  })
  it.each([
    ['multipack: ¿la caja o la lata?', { detalle: 'CERVEZA 330ML 1X24' }],
    ['onzas: ¿peso o líquida?', { detalle: 'SALSA 32OZ' }],
    ['unidad comercial de empaque (CJ)', { unidad_comercial: 'CJ' }],
    ['unidad comercial de medida (LB)', { detalle: 'ARROZ 50LB', unidad_comercial: 'LB' }],
    ['dos contenidos', { detalle: 'SALSA 350ML 473ML' }],
    ['factura en Kg (manda la tabla)', { unidad: 'Kg' }],
  ])('no aplica: %s', (_t, o) => {
    const l = { ...crema, ...o }
    const c = contenidoDelDetalle(l.detalle, l.unidad, l.unidad_comercial, l.cabys)
    expect(unidadSueltaConContenido(l, c, 'litro') || unidadSueltaConContenido(l, c, 'g')).toBe(false)
    const p = sugerirLinea(l, ctx())
    if ((p.tipo === 'nuevo' || p.tipo === 'producto') && p.leido) expect(p.leido.porque).not.toMatch(/^cada unidad de la factura es/)
  })
  it('a un artículo por unidad (ud) no aplica: el contenido no es el factor', () => {
    const c = contenidoDelDetalle(crema.detalle, crema.unidad, crema.unidad_comercial, crema.cabys)
    expect(unidadSueltaConContenido(crema, c, 'ud')).toBe(false)
    expect(unidadSueltaConContenido(crema, c, 'litro')).toBe(true)
  })
})

describe('28-dic · parecidos y factor de costumbre', () => {
  const pr = (id: string, nombre: string, location_id = linea().location_id): ProductoCat => ({ id, location_id, nombre, unidad: 'g', area: 'cocina', categoria: 'alimentos', cuenta_pl: 'alimentos' })
  const rg = (o: Partial<ReglaProducto>): ReglaProducto => ({ location_id: linea().location_id, proveedor: linea().proveedor, llave: 'x', codigo_comercial: null, cabys: null, unidad: 'unid', producto_id: 'a', factor: 24, ...o })
  it('el mismo CABYS ya asociado pesa: ofrece uno sin ninguna palabra en común y desempata a favor', () => {
    const l = linea({ codigo: null, cabys: '2222222222222', detalle: 'TOMATE FRESCO' })
    const productos = [pr('a', 'Tomate verde'), pr('b', 'Tomate rojo'), pr('c', 'Jitomate')]
    const reglas = [rg({ cabys: '2222222222222', producto_id: 'b' }), rg({ cabys: '2222222222222', producto_id: 'c' })]
    expect(parecidos(l, { productos, reglas }).map(p => p.id)).toEqual(['b', 'a', 'c'])
    expect(parecidos(l, { productos, reglas: [] }).map(p => p.id)).toEqual(['b', 'a'])
    expect(parecidos(l, { productos, reglas: reglas.map(x => ({ ...x, location_id: 'otro-local' })) }).map(p => p.id)).toEqual(['b', 'a'])   // la regla de otro local no pesa
    expect(parecidos(linea({ codigo: null, cabys: null, detalle: 'TOMATE VERDE' }), { productos, reglas }).map(p => p.id)).toEqual(['a', 'b'])
  })
  it('nunca ofrece un producto de otro local', () => {
    expect(parecidos(linea({ codigo: null, detalle: 'TOMATE' }), { productos: [pr('z', 'Tomate', 'otro-local'), pr('a', 'Tomate')], reglas: [] }).map(p => p.id)).toEqual(['a'])
  })
  it('costumbre: el factor del proveedor para esa unidad; si no hay, el de los demás; si no coinciden, ninguna', () => {
    const l = linea({ unidad: 'Unid', unidad_comercial: null })
    expect(factorDeCostumbre(l, 'a', [rg({}), rg({ proveedor: 'otro', factor: 12 })])).toBe(24)
    expect(factorDeCostumbre(l, 'a', [rg({ proveedor: 'otro', factor: 12 })])).toBe(12)
    expect(factorDeCostumbre(l, 'a', [rg({}), rg({ factor: 12 })])).toBeNull()
    expect(factorDeCostumbre(l, 'a', [rg({ unidad: 'cj' }), rg({ producto_id: 'b' }), rg({ location_id: 'otro-local' })])).toBeNull()
  })
})
