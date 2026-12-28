// Medición de la pieza 2 (SPEC-contenido-por-unidad §6 fila 2) y medición base por local (PR 1 ola 1, pieza 6). En el gate
// corre solo con datos FICTICIOS; con
// MEDIR_INGESTA_JSON=<archivo fuera del repo> (de `extraerIngesta.sql`, prod en solo lectura) escribe los conteos reales
// en MEDIR_SALIDA (o a pantalla).
import { readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { aDatosIngesta, ALIAS_CAJA, medirIngesta, type DatosIngesta, type LineaIngesta } from './medirIngesta'
import { BASE_FICTICIO } from './medirIngesta.base.fixture'
import { UC_EMPAQUE } from '../../src/shared/fe/contenidoDelDetalle'

const L = 'local-a'
const linea = (n: number, detalle: string, o: Partial<LineaIngesta> = {}): LineaIngesta => ({
  location_id: L, proveedor: 'P1', numero_linea: n, codigo: `C-${n}`, cabys: '2399999000000', detalle, unidad: 'Unid', unidad_comercial: null,
  cantidad: 1, precio_unitario: 1000, descuento: null, subtotal: 1000, monto_total: 1000, impuesto_tarifa: 13, impuesto_monto: 130, total_linea: 1130,
  veces: 1, llave: `c|C-${n}|unid`, tipo_cambio: 1, ...o,
})
const regla = (n: number, producto_id: string, llave = `c|C-${n}|caja`) =>
  ({ location_id: L, proveedor: 'P1', llave, codigo_comercial: `C-${n}`, cabys: '2399999000000', unidad: 'caja', producto_id, factor: 1 })
const prod = (id: string, nombre: string, unidad: string, categoria = 'alimentos') =>
  ({ id, location_id: L, nombre, unidad, area: 'cocina', categoria, cuenta_pl: 'alimentos' })

const FICTICIO: DatosIngesta = {
  productos: [prod('pV', 'Vino tinto 750 ml', 'botella', 'vinos'), prod('pLic', 'Licor de coco', 'botella', 'licores'), prod('pLe', 'Leche entera 1 L', 'botella')],
  // la regla de la propia línea (misma llave) se saca al repetir: queda la de «otra unidad» → propone por código
  reglas: [regla(1, 'pV'), regla(1, 'pV', 'c|C-1|unid'), regla(2, 'pLic'), regla(3, 'pLe')],
  reglasCuenta: [], emisores: [], ultimo: {}, cuentaServicios: null,
  lineas: [
    linea(1, 'VINO TINTO 375ML', { veces: 2 }),           // otra presentación: AUD-286 y la guarda avisan (contenido)
    linea(2, 'RON AÑEJO 750ML', { cabys: '2419999000000' }), // nombre que no se parece: solo la guarda
    linea(3, 'LECHE ENTERA 1000 ML', { veces: 5 }),       // sin aviso, entra en lote
    linea(4, 'PRODUCTO NUEVO FICTICIO'),                  // producto nuevo (no cuenta en «a artículo existente»)
  ],
}

describe('medirIngesta (datos ficticios)', () => {
  const m = medirIngesta(FICTICIO, undefined, 1)
  it('cuenta las propuestas a artículo existente y los avisos de la guarda, con las repeticiones', () => {
    expect(m.lineas).toEqual({ total: 9, distintas: 4, aArticuloExistente: 8, distintasAArticuloExistente: 3 })
    expect(m.avisos).toMatchObject({ total: 3, otroContenido: 2, nombre: 1, ambos: 0 })
    expect(m.avisos.pct).toBe(37.5)
    expect(m.aud286).toEqual({ avisaba: 2, sinGuardaDeContenido: 0, guardaContenidoNueva: 0 })
  })
  it('el lote antes y después: por la guarda sale el ron (el vino ya salía por AUD-286) y, desde el 28-dic, el producto nuevo', () => {
    expect(m.lote.salenPorGuarda).toBe(1)
    expect(m.lote.antes - m.lote.despues).toBe(2)
  })
  it('no devuelve textos: solo números', () => {
    const s = JSON.stringify(m)
    for (const l of FICTICIO.lineas) expect(s).not.toContain(l.detalle as string)
    for (const p of FICTICIO.productos) expect(s).not.toContain(p.nombre)
  })
})

// Prueba de contrato: las claves que ya devolvía la medición de la pieza 2 no cambian (PR 1 ola 1 solo SUMA `base`).
const forma = (o: unknown, pre = ''): string[] =>
  o && typeof o === 'object' && !Array.isArray(o)
    ? Object.entries(o).flatMap(([k, v]) => (k === 'porOrigen' || k === 'porLocal' ? [`${pre}${k}`] : [`${pre}${k}`, ...forma(v, `${pre}${k}.`)]))
    : []
describe('medirIngesta: contrato de la salida', () => {
  it('las claves de antes siguen iguales y solo se suma «base»', () => {
    const claves = forma(medirIngesta(FICTICIO, undefined, 1))
    expect(claves.filter(k => !k.startsWith('base'))).toEqual([
      'lineas', 'lineas.total', 'lineas.distintas', 'lineas.aArticuloExistente', 'lineas.distintasAArticuloExistente',
      'avisos', 'avisos.total', 'avisos.pct', 'avisos.otroContenido', 'avisos.nombre', 'avisos.ambos', 'avisos.porOrigen',
      'avisos.conUmbral034', 'avisos.conUmbral034.total', 'avisos.conUmbral034.pct',
      'lote', 'lote.antes', 'lote.despues', 'lote.pctAntes', 'lote.pctDespues', 'lote.bajaPuntos', 'lote.salenPorGuarda',
      'aud286', 'aud286.avisaba', 'aud286.sinGuardaDeContenido', 'aud286.guardaContenidoNueva',
      'p2', 'p2.lineasX3', 'p2.msHoy', 'p2.msConGuarda', 'p2.subida',
      'criterios', 'criterios.avisosHasta5', 'criterios.loteBajaHasta2Puntos', 'criterios.p2Hasta10',
    ])
    expect(claves.filter(k => k.startsWith('base'))).toEqual(['base', 'base.porLocal'])
  })
})

describe('medición base por local (PR 1 ola 1, datos ficticios)', () => {
  const { porLocal } = medirIngesta(BASE_FICTICIO, undefined, 1).base
  const a = porLocal['local-a'], b = porLocal['local-b']
  it('separa por local', () => expect(Object.keys(porLocal).sort()).toEqual(['local-a', 'local-b']))
  it('(a) líneas con regla vigente: de producto, de cuenta y el %', () =>
    expect(a.reglas).toEqual({ lineas: 16, conReglaProducto: 2, conReglaCuenta: 3, conRegla: 5, pct: 31.25 }))
  it('(b) sin regla: completas y las que entran en el lote', () => {
    expect(a.lote).toEqual({ sinRegla: 11, completas: 10, entran: 1 }) // #479: el lector nuevo deja una propuesta más «a confirmar»; #481: dos cajas con factor 1 («empaque») salen del lote; 9-dic: «ACEITE 1GL 3785 ML» por Unid (× 2) entra: un solo contenido de una pieza; 28-dic: los tres productos nuevos ya no entran
    expect(b.lote).toEqual({ sinRegla: 4, completas: 4, entran: 4 })
    expect(b.reglas).toEqual({ lineas: 4, conReglaProducto: 0, conReglaCuenta: 0, conRegla: 0, pct: 0 })
  })
  it('(c) artículos activos sin unidad base, con «no va en recetas» aparte', () => {
    expect(a.articulos).toEqual({ activos: 10, sinUnidadBase: 4, noAplica: 1 })
    expect(b.articulos).toEqual({ activos: 1, sinUnidadBase: 0, noAplica: 0 })
  })
  it('(d) líquida en g y alimento en ml', () => expect(a.baseRara).toEqual({ liquidaEnG: 1, alimentoEnMl: 1 }))
  it('(e) «oz» y «N gl» en el detalle, y cuántas dan contenido', () =>
    expect(a.detalle).toEqual({ oz: 4, ozConContenido: 3, gl: 3, glConContenido: 3 }))
  it('(f) empaque con factor 1: en propuestas y en reglas', () => expect(a.empaqueFactor1).toEqual({ propuestas: 4, reglas: 1 }))
  it('(g) pares con el mismo nombreNuevo()', () => {
    expect(a.mismoNombre).toEqual({ pares: 3, grupos: 1 })
    expect(b.mismoNombre).toEqual({ pares: 0, grupos: 0 })
  })
  it('(h) códigos con más de una unidad y cuántos uniría el alias de caja (406)', () => {
    expect(a.codigos).toEqual({ conMasDeUnaUnidad: 2, aliasCajaUne: 1, quedanEnUna: 1 })
    expect([...ALIAS_CAJA].every(u => UC_EMPAQUE.has(u))).toBe(true)
  })
  it('no devuelve textos: solo números (y el id del local)', () => {
    const s = JSON.stringify(porLocal)
    for (const l of BASE_FICTICIO.lineas) expect(s).not.toContain(l.detalle as string)
    for (const p of BASE_FICTICIO.productos) expect(s).not.toContain(p.nombre)
    for (const r of BASE_FICTICIO.reglas) expect(s).not.toContain(r.codigo_comercial as string)
  })
})

describe('aDatosIngesta: el JSON compacto de extraerIngesta.sql', () => {
  const compacto = {
    campos: {}, servicios: true,
    productos: [[1, 'local-a', 'Arroz', 'g', 'cocina', 'alimentos', 'alimentos', 'g', 1, 'medida'], [2, 'local-a', 'Alga para rollos', 'paquete', 'cocina', 'alimentos', 'alimentos', null, null, null],
      [3, 'local-a', 'Servilleta', 'ud', 'general', 'insumos', 'insumos', null, null, 'no_aplica']],
    reglas: [['local-a', 'h1', 'k1', 'A1', '2399999000000', 'cj', 1, 1]],
    reglasCuenta: [['local-a', 'h2', 'k2', 'servicios', '2026-12-01T00:00:00Z']],
    emisores: [['local-a', 'h2', true, 'servicios']],
    ultimo: { 1: 5 },
    lineas: [['local-a', 'h1', 'A1', '2399999000000', 'ARROZ', 'Unid', 'caja', 13, 'k3', 2, 1, 1, 1000],
      ['local-a', 'h2', null, '2399999000000', 'SERVICIO', 'Unid', null, 13, 'k2', 1, 1, 1, 1000]],
  }
  it('arma los tipos y cuenta igual que con los objetos', () => {
    const d = aDatosIngesta(compacto)
    expect(d.cuentaServicios).toBe('servicios')
    expect(d.reglas[0]).toMatchObject({ producto_id: '1', unidad: 'cj', factor: 1 })
    expect(d.lineas[0]).toMatchObject({ codigo: 'A1', unidad_comercial: 'caja', veces: 2, precio_unitario: 1000 })
    const { porLocal } = medirIngesta(d, undefined, 1).base
    expect(porLocal['local-a'].articulos).toEqual({ activos: 3, sinUnidadBase: 1, noAplica: 1 })
    expect(porLocal['local-a'].reglas).toMatchObject({ lineas: 3, conReglaCuenta: 1, conRegla: 1 })
    expect(porLocal['local-a'].codigos).toEqual({ conMasDeUnaUnidad: 1, aliasCajaUne: 1, quedanEnUna: 1 })
    expect(porLocal['local-a'].empaqueFactor1.reglas).toBe(1)
  })
  it('un JSON viejo (sin unidad_base) cuenta los artículos como sin unidad base', () => {
    const viejo = { ...compacto, productos: compacto.productos.map(f => f.slice(0, 7)) }
    expect(medirIngesta(aDatosIngesta(viejo), undefined, 1).base.porLocal['local-a'].articulos).toEqual({ activos: 3, sinUnidadBase: 3, noAplica: 0 })
  })
  it('los objetos ya armados pasan tal cual', () => expect(aDatosIngesta(BASE_FICTICIO)).toBe(BASE_FICTICIO))
})

describe.runIf(!!process.env.MEDIR_INGESTA_JSON)('medirIngesta (prod, solo lectura)', () => {
  it('imprime los conteos', () => {
    const d = aDatosIngesta(JSON.parse(readFileSync(process.env.MEDIR_INGESTA_JSON as string, 'utf8')))
    const salida = JSON.stringify(medirIngesta(d), null, 1)
    if (process.env.MEDIR_SALIDA) writeFileSync(process.env.MEDIR_SALIDA, salida)
    else process.stdout.write(`MEDICION ${salida}\n`)
  }, 300000)
})
