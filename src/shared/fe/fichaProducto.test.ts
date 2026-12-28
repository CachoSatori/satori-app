// Ficha única del producto · lógica pura. Lo que no se sabe nunca es cero ni «nada». Datos ficticios.
import { describe, expect, it } from 'vitest'
import { parsearConsumo } from '../../modules/inventario/conteo/consumoLogica'
import {
  armarConteo, conMas, diaTexto, ingredientesDe, llegoDesde, proveedoresDe, queLeFalta, resumenFalta, resumenUsos, saltoDeCosto, ultimoPorLugar, versionesQueValen,
  type CompraCorta, type EntradaFalta, type VinculoIngrediente,
} from './fichaProducto'

const HOY = '2026-12-27'
const compra = (o: Partial<CompraCorta> = {}): CompraCorta =>
  ({ fecha: '2026-12-20', dia: o.fecha ?? '2026-12-20', proveedor: 'A', proveedorNombre: 'Mariscos Muestra', costo: 1000, cantidad: 2, factor: 1, tipo: 'compra', estado: 'vigente', ...o })

describe('último costo: si saltó 15 % o más', () => {
  it('contra el promedio de hasta 3 compras anteriores del MISMO proveedor (la regla de «Cambios de precio»)', () => {
    const antes = [compra({ costo: 900 }), compra({ costo: 1000 }), compra({ costo: 1100 }), compra({ costo: 5000 })]
    expect(saltoDeCosto([compra({ costo: 1180 }), ...antes])).toEqual({ pct: 18, contra: 'contra lo que venía cobrando' })
    expect(saltoDeCosto([compra({ costo: 1150 }), ...antes])?.pct).toBe(15)
    expect(saltoDeCosto([compra({ costo: 1149 }), ...antes])).toBeNull()
    expect(saltoDeCosto([compra({ costo: 800 }), ...antes])?.pct).toBe(-20)
  })
  it('no mezcla proveedores: el otro solo sirve si no hay compras anteriores del mismo, y se dice cuál', () => {
    const otro = compra({ proveedor: 'B', proveedorNombre: 'Pescados de Ejemplo', costo: 500 })
    expect(saltoDeCosto([compra({ costo: 1000 }), otro, compra({ costo: 1000 })])).toBeNull()
    expect(saltoDeCosto([compra({ costo: 1000 }), otro])).toEqual({ pct: 100, contra: 'contra Pescados de Ejemplo' })
  })
  it('no compara con otro factor, ni con una compra a confirmar, una nota de crédito o un costo ilegible; sin con qué, null', () => {
    expect(saltoDeCosto([compra({ costo: 2000 }), compra({ factor: 24 })])).toBeNull()
    expect(saltoDeCosto([compra({ costo: 9000, estado: 'a_confirmar' }), compra(), compra()])).toBeNull()
    expect(saltoDeCosto([compra({ costo: 2000, tipo: 'nc' }), compra(), compra({ costo: null })])).toBeNull()
    expect(saltoDeCosto([compra()])).toBeNull()
    expect(saltoDeCosto([])).toBeNull()
  })
  it('proveedores: sin repetir, del más reciente; «X y N más»', () => {
    expect(proveedoresDe([compra(), compra({ proveedor: 'B', proveedorNombre: null }), compra(), compra({ proveedor: 'C', estado: 'a_confirmar' })])).toEqual(['Mariscos Muestra', 'B'])
    expect([conMas([]), conMas(['A']), conMas(['A', 'B', 'C'])]).toEqual(['', 'A', 'A y 2 más'])
  })
})

const fila = (o: Record<string, unknown> = {}) => ({ producto_id: 'p1', nombre: 'Salmón ficticio', unidad: 'kg', habia: 5, entro: 3, quedo: 6, se_gasto: 2, colones: 2000,
  motivo: 'ok', negativo: false, faltan_desde: [], faltan_hasta: [], ...o })
const consumo = (desde: string | null, hasta: string | null, f: Record<string, unknown> | null) =>
  parsearConsumo({ local: 'x', area: 'cocina', desde, hasta, dias: 7, cobertura: {}, fechas: [], productos: f ? [f] : [] })

describe('cuánto hay y el último período', () => {
  it('lo contado, con su día; y lo que se gastó', () => {
    expect(armarConteo([consumo('2026-12-14', '2026-12-21', fila())], 'p1', HOY)).toEqual({
      hay: { cantidad: 6, fecha: '2026-12-21' }, pendiente: null, sinPeriodo: null,
      periodo: { desde: '2026-12-14', hasta: '2026-12-21', seGasto: 2, colones: 2000, negativo: false } })
  })
  it('contado en cero ES cero; sin número NO es cero: vale el conteo anterior con SU fecha y se dice qué faltó', () => {
    expect(armarConteo([consumo('2026-12-14', '2026-12-21', fila({ quedo: 0 }))], 'p1', HOY).hay).toEqual({ cantidad: 0, fecha: '2026-12-21' })
    const c = armarConteo([consumo('2026-12-14', '2026-12-21', fila({ quedo: null, se_gasto: null, colones: null, motivo: 'falta_b',
      faltan_hasta: [{ lugar: 'Cámara', estado: 'sin_contar' }] }))], 'p1', HOY)
    expect(c.hay).toEqual({ cantidad: 5, fecha: '2026-12-14' })
    expect(c.pendiente).toBe('El 21 de diciembre: «Cámara» no se contó.')
    expect(c.periodo).toBeNull()
    expect(c.sinPeriodo).toContain('sin dato el 21 de diciembre')
  })
  it('una fecha más nueva aprobada a medias que sí lo tiene manda sobre la de por defecto', () => {
    const c = armarConteo([consumo('2026-12-07', '2026-12-14', fila({ quedo: 9 })), consumo('2026-12-14', '2026-12-21', fila({ habia: 9, quedo: 4, se_gasto: 8 }))], 'p1', HOY)
    expect(c.hay).toEqual({ cantidad: 4, fecha: '2026-12-21' })
    expect(c.periodo?.seGasto).toBe(8)
  })
  it('primer conteo, o ninguno: no hay período y se dice por qué', () => {
    const p = armarConteo([consumo(null, '2026-12-21', fila({ habia: null, se_gasto: null, motivo: 'primer_conteo' }))], 'p1', HOY)
    expect([p.hay?.cantidad, p.periodo, p.sinPeriodo]).toEqual([6, null, 'sin dato: primer conteo, falta el anterior'])
    expect(armarConteo([consumo('2026-12-14', '2026-12-21', null)], 'p1', HOY)).toEqual({ hay: null, pendiente: null, periodo: null, sinPeriodo: 'Todavía no se contó.' })
  })
  it('lo que llegó desde el conteo: compras menos devoluciones, desde ese día; si la lista viene cortada antes, no se sabe', () => {
    const cs = [compra({ dia: '2026-12-22', cantidad: 4 }), compra({ dia: '2026-12-21', cantidad: 1 }), compra({ dia: '2026-12-22', cantidad: -2, tipo: 'nc' }),
      compra({ dia: '2026-12-23', cantidad: 50, estado: 'a_confirmar' }), compra({ dia: '2026-12-20', cantidad: 9 })]
    expect(llegoDesde(cs, '2026-12-21', true)).toBe(3)
    expect(llegoDesde(cs.slice(0, 4), '2026-12-21', true)).toBeNull()
    expect(llegoDesde(cs.slice(0, 4), '2026-12-21', false)).toBe(3)
  })
  it('un conteo de otro año lo dice; por lugar vale el más nuevo', () => {
    expect([diaTexto('2026-12-21', HOY), diaTexto('2025-12-29', HOY)]).toEqual(['21 de diciembre', '29 de diciembre de 2025'])
    expect(ultimoPorLugar([{ lugar: 'a', fecha: '2026-12-14', cantidad: 1 }, { lugar: 'a', fecha: '2026-12-21', cantidad: 2 }]).get('a')?.cantidad).toBe(2)
  })
})

const v = (o: Partial<VinculoIngrediente> = {}): VinculoIngrediente =>
  ({ insumoId: 'i1', insumo: 'Salmón limpio', base: 'g', productoId: 'p1', rendimiento: 0.82, revisado: true, faltaDato: false, desde: null, ...o })
describe('quién lo usa', () => {
  it('de cada ingrediente vale el juego de fecha más nueva que ya empezó', () => {
    expect(ingredientesDe([v()], 'p1', HOY)).toHaveLength(1)
    expect(ingredientesDe([v(), v({ productoId: 'p2', desde: '2026-12-01' })], 'p1', HOY)).toEqual([])         // desde diciembre se hace con otro
    expect(ingredientesDe([v(), v({ productoId: 'p2', desde: '2027-01-10' })], 'p1', HOY)).toHaveLength(1)      // el cambio todavía no empezó
    expect(ingredientesDe([v({ desde: '2027-01-10' })], 'p1', HOY)).toHaveLength(1)                             // ninguno empezó: el primero
  })
  it('la versión que vale: la última publicada; si no hay, el borrador más nuevo; una rechazada, nunca', () => {
    const x = (id: string, estado: string, numero: number | null, actualizado = '2026-12-01') => ({ id, receta: 'r', estado, numero, actualizado })
    expect(versionesQueValen([x('b', 'borrador', null, '2026-12-20'), x('1', 'publicada', 1), x('2', 'publicada', 2)]).get('r')?.id).toBe('2')
    expect(versionesQueValen([x('a', 'borrador', null, '2026-12-01'), x('b', 'borrador', null, '2026-12-20'), x('z', 'rechazada', 9)]).get('r')?.id).toBe('b')
    expect(versionesQueValen([x('z', 'rechazada', 9)]).size).toBe(0)
  })
  it('sin ligar NO es «0 recetas»', () => {
    expect(resumenUsos({ ingredientes: [], recetas: [] })).toBe('ningún ingrediente ligado')
    expect(resumenUsos({ ingredientes: [v()], recetas: [] })).toBe('ninguna receta todavía')
  })
})

describe('qué le falta', () => {
  const ok: EntradaFalta = { activo: true, sinPrecio: false, categoria: 'alimentos', contenido: false, noVaEnRecetas: false, inventariable: true,
    lugares: [{ id: 'l', nombre: 'Cámara', area: 'cocina' }], comprasAConfirmar: 0, usos: { ingredientes: [v()], recetas: [] } }
  const claves = (o: Partial<EntradaFalta>) => queLeFalta({ ...ok, ...o }).map(f => `${f.clave}:${f.estado}`)
  it('todo comprobado y bien: «nada»', () => { expect(claves({})).toEqual([]); expect(resumenFalta([])).toBe('nada') })
  it('cada cosa que falta', () => {
    expect(claves({ sinPrecio: true, contenido: true, lugares: [], comprasAConfirmar: 2, usos: { ingredientes: [], recetas: [] } }))
      .toEqual(['precio:falta', 'contenido:falta', 'lugar:falta', 'confirmar:falta', 'ligar:falta'])
    expect(claves({ usos: { ingredientes: [v({ revisado: false }), v({ insumoId: 'i2', faltaDato: true })], recetas: [] } })).toEqual(['aprovecha:i1:falta', 'dato:i2:falta'])
  })
  it('lo que no se pudo leer es «sin comprobar», nunca «nada»', () => {
    const f = queLeFalta({ ...ok, contenido: null, inventariable: undefined, comprasAConfirmar: undefined, usos: undefined })
    expect(f.every(x => x.estado === 'sin_comprobar')).toBe(true)
    expect(resumenFalta(f)).toBe('4 sin comprobar')
    expect(resumenFalta([...f, ...queLeFalta({ ...ok, sinPrecio: true })])).toBe('1 cosa y 4 sin comprobar')
    expect(claves({ lugares: undefined })).toEqual(['lugar:sin_comprobar'])
  })
  it('no se pide lo que no corresponde: lo que no se cuenta, limpieza y descartables, «No va en recetas», inactivo', () => {
    const nada = { ingredientes: [], recetas: [] }
    expect(claves({ inventariable: false, lugares: [] })).toEqual([])
    expect(claves({ categoria: 'insumos', usos: nada })).toEqual([])
    expect(claves({ noVaEnRecetas: true, usos: nada })).toEqual([])
    expect(claves({ activo: false, sinPrecio: true, usos: nada })).toEqual([])
  })
})
