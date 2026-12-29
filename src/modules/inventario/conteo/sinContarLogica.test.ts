// «Se compra y no se cuenta»: qué entra, en qué orden y cómo se dice. Datos e ids ficticios.
import { describe, expect, it } from 'vitest'
import { armarSinContar, desdeHace, porcentaje, textoSinContar, ultimoAprobado, type Compra, type DatosSinContar } from './sinContarLogica'

const compra = (producto_id: string, cantidad: number, costo_crc: number | null, x: Partial<Compra> = {}): Compra =>
  ({ producto_id, cantidad, costo_crc, estado: 'vigente', fecha: '2026-12-10', ...x })
const prod = (id: string, x = {}) => ({ id, nombre: `Producto ${id}`, unidad: 'kg', area: 'cocina', activo: true, inventariable: true, ...x })
const datos = (x: Partial<DatosSinContar> = {}): DatosSinContar => ({
  compras: [compra('contado', 10, 100), compra('sin', 2, 50), compra('sin', 1, 50), compra('falta', 4, 100), compra('nuevo', 1, 10)],
  productos: ['contado', 'sin', 'falta', 'nuevo'].map(i => prod(i)),
  lugares: [{ id: 'B1', nombre: 'Barra ficticia', area: 'barra' }, { id: 'C1', nombre: 'Cámara ficticia', area: 'cocina' }],
  ubicaciones: [{ producto_id: 'contado', lugar_id: 'C1', desde: null }, { producto_id: 'falta', lugar_id: 'C1', desde: null }, { producto_id: 'nuevo', lugar_id: 'C1', desde: '2026-12-22T03:00:00Z' }],
  ultimo: { barra: '2026-12-21', cocina: '2026-12-21' }, contados: ['contado'], ...x })
const armar = (x: Partial<DatosSinContar> = {}) => armarSinContar(datos(x), '2026-11-23', '2026-12-22')

describe('armarSinContar', () => {
  it('lo contado no sale; el resto, del gasto más grande al más chico, distinguiendo sin lugar de con lugar', () => {
    const r = armar()
    expect(r.filas.map(f => [f.id, f.estado, f.gasto, f.compras])).toEqual([['falta', 'con_lugar', 400, 1], ['sin', 'sin_lugar', 150, 2], ['nuevo', 'con_lugar', 10, 1]])
    expect([r.gasto, r.comprado, r.productosComprados]).toEqual([560, 1560, 4])
  })
  it('lo no inventariable no aparece ni pesa en el porcentaje', () => {
    const r = armar({ productos: [prod('contado'), prod('sin', { inventariable: false }), prod('falta'), prod('nuevo')] })
    expect(r.filas.map(f => f.id)).toEqual(['falta', 'nuevo'])
    expect(r.comprado).toBe(1410)
  })
  it('un lugar dado de baja no cuenta como lugar; sin lugar sale aunque lo hayan contado antes', () => {
    expect(armar({ lugares: [] }).filas.every(f => f.estado === 'sin_lugar')).toBe(true)
    expect(armar({ lugares: [] }).filas.map(f => f.id)).toContain('contado')
  })
  it('es plata: va por la fecha de la factura (el primer y el último día entran), no por cuándo llegó (336)', () => {
    const r = armarSinContar(datos({ compras: [compra('sin', 1, 5, { fecha: '2026-12-22' }), compra('nuevo', 1, 4, { fecha: '2026-11-23' }), compra('falta', 1, 5, { fecha: '2026-11-22' })] }), '2026-11-23', '2026-12-22')
    expect(r.filas.map(f => f.id)).toEqual(['sin', 'nuevo'])
  })
  it('337: lo que no se cuenta no se reclama (con o sin lugar) y sigue en lo comprado; un mensual, solo si el último conteo fue un día 1', () => {
    const f = (x: [string, 'mensual' | 'nunca'][], y: Partial<DatosSinContar> = {}) => { const r = armar({ frecuencias: new Map(x), ...y }); return [r.filas.map(i => i.id), r.noSeCuentan, r.noTocaban, r.comprado] }
    expect(f([['sin', 'nunca'], ['falta', 'nunca']])).toEqual([['nuevo'], 2, 0, 1560])
    expect(f([['falta', 'mensual'], ['sin', 'mensual']])).toEqual([['sin', 'nuevo'], 0, 1, 1560])   // sin lugar se avisa igual: el día 1 nadie lo va a contar
    expect(f([['falta', 'mensual']], { ultimo: { barra: '2026-12-21', cocina: '2026-12-01' } })).toEqual([['falta', 'sin', 'nuevo'], 0, 0, 1560])
  })
  it('a confirmar no suma y se cuenta; sin costo es null, va al final y se cuenta', () => {
    const r = armar({ compras: [compra('sin', 1, null), compra('falta', 1, 5), compra('nuevo', 9, 9, { estado: 'a_confirmar' })] })
    expect(r.filas.map(f => [f.id, f.gasto])).toEqual([['falta', 5], ['sin', null]])
    expect([r.aConfirmar, r.sinCosto]).toEqual([1, 1])
  })
})

describe('textos', () => {
  it('cada caso dice lo suyo', () => {
    const t = Object.fromEntries(armar().filas.map(f => [f.id, textoSinContar(f)]))
    expect(t.sin).toBe('Sin lugar de conteo')
    expect(t.falta).toBe('Tiene lugar y no se contó: Cámara ficticia (Cocina)')
    expect(t.nuevo).toBe('Tiene lugar: Cámara ficticia (Cocina) · se lo pusieron el 21/12, el día del último conteo o después')
  })
  it('un área sin conteo aprobado lo dice; no acusa de no haber contado', () => {
    const f = armar({ ultimo: { barra: '2026-12-21', cocina: null } }).filas.find(x => x.id === 'falta')!
    expect(textoSinContar(f)).toMatch(/Cocina todavía no tiene un conteo aprobado/)
    expect(textoSinContar(f)).not.toMatch(/no se contó/)
  })
  it('porcentaje: sin total no hay número; lo muy chico no es 0', () => {
    expect([porcentaje(22, 100), porcentaje(1, 1000), porcentaje(0, 0)]).toEqual(['22 %', 'menos de 1 %', null])
  })
})

it('último conteo: el más nuevo APROBADO del área; el que se está haciendo hoy no cuenta', () => {
  const e = [{ area: 'barra', fecha: '2026-12-14', aprobado: true }, { area: 'barra', fecha: '2026-12-21', aprobado: true }, { area: 'barra', fecha: '2026-12-28', aprobado: false }, { area: 'cocina', fecha: '2026-12-28', aprobado: false }]
  expect([ultimoAprobado(e, 'barra'), ultimoAprobado(e, 'cocina')]).toEqual(['2026-12-21', null])
})
it('30 días que terminan hoy, los dos incluidos', () => expect(desdeHace('2026-12-22', 30)).toBe('2026-11-23'))
