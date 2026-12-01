// «🧮 Líneas y costos» v2, Fase 0 — conversión desde UnidadMedida, llave gemela de la 208, nombre, similitud y la
// cascada de sugerencias (SPEC-lineas-y-costos-v2 §2). Datos ficticios.
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import type { ProductoCat } from './costos'
import {
  coincideNombre, esServicio, factorUnidad, limpiarNombre, llave, normalizar, nuevoDesdeLinea, propuestaCompleta, similitud, sugerirLinea, tamanoDelNombre,
  unidadLlave, unidadPropuesta, vistaPrevia, type Contexto, type LineaFe, type ReglaProducto,
} from './sugerencias'

const sql208 = fs.readFileSync(path.resolve(__dirname, '../../../supabase/migrations/208_compras_f3_lineas_costos.sql'), 'utf8')
const fuente = fs.readFileSync(path.resolve(__dirname, 'sugerencias.ts'), 'utf8')

describe('§2.2 conversión desde UnidadMedida — una fila por caso (A3, A4)', () => {
  it.each([
    ['Kg', 'g', 1000], ['kg', 'g', 1000], ['g', 'g', 1], ['Oz', 'g', 28.35], ['L', 'litro', 1], ['mL', 'litro', 0.001],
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
  it('la llave tiene el formato de la 208 (c|código|unidad · d|cabys|detalle|unidad)', () => {
    expect(sql208).toContain(`then 'c|' || btrim(p_codigo) || '|' || coalesce(p_unidad, 's/u')`)
    expect(sql208).toContain(`else 'd|' || coalesce(nullif(btrim(coalesce(p_cabys, '')), ''), '-') || '|' || coalesce(public._inv_norm(p_detalle), '-')`)
    expect(sql208).toContain(`select coalesce(public._inv_norm(p_unidad_comercial), public._inv_norm(p_unidad), 's/u');`)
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
  it('4 · mismo CABYS en el local con UN producto (otro proveedor) → ese; con dos, no', () => {
    const productos = [prod({ id: 'p1', nombre: 'Uno' }), prod({ id: 'p2', nombre: 'Dos' })]
    const r1 = regla({ producto_id: 'p1', proveedor: '999000000002', cabys: '1111111111111' })
    expect(sugerirLinea(linea({ codigo: null }), ctx({ productos, reglas: [r1] }))).toMatchObject({ tipo: 'producto', producto_id: 'p1', origen: 'cabys' })
    const r2 = regla({ producto_id: 'p2', proveedor: '999000000003', cabys: '1111111111111' })
    expect(sugerirLinea(linea({ codigo: null, detalle: 'Zzz' }), ctx({ productos, reglas: [r1, r2] })).tipo).toBe('nuevo')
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
