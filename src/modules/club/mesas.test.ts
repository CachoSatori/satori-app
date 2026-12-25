// «La mesa es el botón»: agrupar y nombrar los pedidos abiertos sin juntar ni perder ninguno. Datos ficticios.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { elegirLocal, posDePedido, posDeFactura, type PedidoAbierto } from '../../shared/api/club'
import { compararAreas, nombreArea } from './areasPos'
import { diaPedido, lineaFactura, lineaPos, nombreBoton, nombreListo, nombreMesa, parecidas, pideFactura, sectores, sinMesa } from './mesas'

const ped = (pedido: string, area: string | null, mesa: string | null, extra: Partial<PedidoAbierto> = {}): PedidoAbierto =>
  ({ pedido, clave: `pedido:20260101:${pedido}`, area, mesa, salonero: 'Salonero A', total_crc: 1000, pax: 2, actualizado: '2026-01-01T18:00:00Z', ...extra })

beforeEach(() => elegirLocal('santa-teresa'))
afterEach(() => elegirLocal(null))

describe('el nombre de las áreas (dueño, 24-dic: M = Salón, 3 = Barra)', () => {
  it('es de cada local: un área o un local que no está muestra su código, no el nombre de otro', () => {
    expect([nombreArea('M'), nombreArea('3'), nombreArea('B'), nombreArea(null)]).toEqual(['Salón', 'Barra', 'Área B', null])
    expect([nombreArea('M', 'nosara'), nombreArea('3', null)]).toEqual(['Área M', 'Área 3'])
  })
  it('Salón, Barra y después lo desconocido por código', () => {
    expect(['B', '3', '10', 'M', '2'].sort((a, b) => compararAreas(a, b))).toEqual(['M', '3', '2', '10', 'B'])
    expect(['M', '3'].sort((a, b) => compararAreas(a, b, 'nosara'))).toEqual(['3', 'M'])
  })
  it('también en la línea de la factura y en la de la confirmación del canje', () => {
    const f = { numero_factura: '9', hora: '2026-01-01T18:00:00Z', total_crc: 1000, area: '3', mesa: '1', pedido: null }
    expect(lineaFactura(f)).toBe('12:00 · ₡1.000 · Mesa 1 · Barra')
    expect(lineaPos(posDePedido(ped('14', 'M', '7')))).toBe('Pedido 14 · Mesa 7 · Salón · ₡1.000')
  })
})

describe('sectores', () => {
  it('por área y en orden de número (2 antes que 10), con los sin mesa al final', () => {
    const r = sectores([ped('9', 'M', '10'), ped('3', 'M', '2'), ped('5', '3', '4'), ped('8', 'M', '0'), ped('7', 'M', null), ped('6', 'M', 'B1')])
    expect(r.map(s => [s.titulo, s.mesas.map(m => m.pedido.mesa ?? '-')])).toEqual([
      ['Salón', ['2', '10', 'B1']], ['Barra', ['4']], ['Sin número de mesa', ['-', '0']]])
  })
  it('ningún pedido se pierde ni se junta: dos en la misma mesa son dos botones marcados', () => {
    const r = sectores([ped('15', 'M', '7'), ped('14', 'M', '7'), ped('16', '3', '7'), ped('17', 'M', '8')])
    const todos = r.flatMap(s => s.mesas)
    expect(todos.map(m => [m.pedido.pedido, m.repetida, m.otraArea])).toEqual([['14', true, true], ['15', true, true], ['17', false, false], ['16', false, true]])
    expect(new Set(todos.map(m => m.clave)).size).toBe(4)
  })
  it('un solo sector sin área no lleva título', () => {
    expect(sectores([ped('1', null, '1')])[0].titulo).toBeNull()
  })
})

describe('nombres', () => {
  it('«0», vacío y null son «sin mesa»; «10» y «B1» no', () => {
    expect([null, undefined, '', ' ', '0', '00', '10', 'B1', '1'].map(sinMesa)).toEqual([true, true, true, true, true, true, false, false, false])
  })
  it('la mesa en grande: con mesa, sin mesa y con factura', () => {
    expect(nombreMesa(posDePedido(ped('14', 'M', '7')))).toBe('Mesa 7 · Salón')
    expect(nombreMesa(posDePedido(ped('14', null, '7')))).toBe('Mesa 7')
    expect(nombreMesa(posDePedido(ped('14', 'M', '0')))).toBe('Pedido 14')
    expect(nombreMesa(posDeFactura({ numero_factura: '9', hora: '2026-01-01T18:00:00Z', total_crc: 1, mesa: null, pedido: null }))).toBe('Factura sin mesa')
  })
  it('«Listo» suma el pedido solo si la mesa tenía más de uno', () => {
    const v = posDePedido(ped('14', '3', '1'))
    expect(nombreListo(v, false)).toBe('Mesa 1 · Barra')
    expect(nombreListo(v, true)).toBe('Mesa 1 · Barra · pedido 14')
  })
  it('el nombre del botón empieza por la mesa y trae lo que la distingue', () => {
    expect(nombreBoton(ped('15', 'M', '7', { clave: null }), '₡1.000')).toBe('Mesa 7, Salón, pedido 15, 2 personas, Salonero A, ₡1.000')
    expect(nombreBoton(ped('15', 'M', null, { clave: null, pax: null, salonero: null }), null)).toBe('Pedido 15, sin número de mesa, sin personas cargadas')
  })
  it('el día sale solo si el pedido no es de hoy', () => {
    expect(diaPedido('pedido:20260101:3')).toBe('del 01/01')
    expect(diaPedido(null)).toBeNull()
  })
})

describe('lo que se puede confundir', () => {
  const a = ped('14', 'M', '7'), b = ped('15', 'M', '7'), c = ped('16', '3', '7'), d = ped('17', 'M', '8')
  it('otro pedido en la misma mesa · la misma mesa en otra área · las dos cosas · nada', () => {
    expect(parecidas(posDePedido(a), [a, b, d])).toBe('En esta mesa hay 2 pedidos abiertos: este es el 14.')
    expect(parecidas(posDePedido(c), [a, b, c, d])).toBe('También está abierta la Mesa 7 · Salón: esta es la Mesa 7 · Barra.')
    expect(parecidas(posDePedido(a), [a, b, c, d])).toBe('En esta mesa hay 2 pedidos abiertos: este es el 14. También está abierta la Mesa 7 · Barra: esta es la Mesa 7 · Salón.')
    expect(parecidas(posDePedido(d), [a, b, c, d])).toBeNull()
    expect(parecidas(posDePedido(a), null)).toBeNull()
  })
  it('los avisos de la base que mandan a la factura', () => {
    expect(pideFactura('El pedido 14 ya no está abierto: elegí la factura de la lista')).toBe(true)
    expect(pideFactura('Puente sin datos: elegí la factura')).toBe(true)
    expect(pideFactura('Supera las personas de la mesa (2 pax; ya registradas 1).')).toBe(false)
  })
})
