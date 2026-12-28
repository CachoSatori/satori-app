// «Pendientes» de Compras: el número de arriba es la suma de los renglones y nunca hay un cero que mienta.
import { describe, expect, it } from 'vitest'
import type { ProveedorSinPapel } from './cruce'
import { armarRenglones, deOtros, fraseArriba, partesLineas, partesPrecios, partesSinFoto, RENGLONES, suyos, textoSuma, type IdRenglon, type Leido } from './pendientesCompras'

const nada: Leido = { listo: true, falla: null, partes: [] }
const con = (n: number): Leido => ({ ...nada, partes: partesPrecios(n) })
const todos = (o: Partial<Record<IdRenglon, Leido>> = {}) =>
  armarRenglones({ ...Object.fromEntries(RENGLONES.map(r => [r.id, nada])) as Record<IdRenglon, Leido>, ...o })

describe('Pendientes de Compras · lo puro', () => {
  it('cuenta cosas y temas: la suma de los renglones de la persona, sin los de otros', () => {
    const rs = todos({ lineas: { ...nada, partes: [{ n: 9, uno: 'línea nueva', varios: 'líneas nuevas' }, { n: 1, uno: 'compra', varios: 'compras' }] }, precios: con(6), 'pedir-fe': con(1), conteo: con(2) })
    expect(fraseArriba(rs, 'contador', 'al-dia').texto).toBe('17 cosas · 3 temas')
    expect(fraseArriba(rs, 'manager', 'no-la-ve').texto).toBe('2 cosas · 1 tema')
    expect(textoSuma(deOtros(rs, 'manager'))).toBe('17 cosas · 3 temas')
    expect(rs.find(r => r.id === 'lineas')?.detalle).toBe('9 líneas nuevas · 1 compra')
    for (const rol of ['owner', 'manager', 'contador']) expect(suyos(rs, rol).length + deOtros(rs, rol).length).toBe(8)
  })

  it('un renglón sin leer no suma, dice «sin comprobar» y no deja decir «Estás al día», aunque sea de otro', () => {
    const falla: Leido = { ...con(5), falla: 'no se leyó' }
    const propio = todos({ precios: falla })
    expect(propio.find(r => r.id === 'precios')).toMatchObject({ estado: 'sin-comprobar', cosas: 0, detalle: 'no se leyó' })
    expect(fraseArriba(propio, 'contador', 'al-dia').texto).toBe('No se pudo comprobar todo')
    expect(fraseArriba(propio, 'manager', 'no-la-ve').texto).toBe('No se pudo comprobar todo')
    expect(fraseArriba(todos({ precios: falla, lineas: con(3) }), 'contador', 'al-dia').texto).toBe('3 cosas · 1 tema · 1 sin comprobar')
  })

  it('«Estás al día» solo con todo leído y las facturas entrando', () => {
    expect(fraseArriba(todos(), 'contador', 'al-dia')).toEqual({ texto: 'Estás al día', tono: 'musgo' })
    // el encargado no puede leer la ingesta: nunca se le afirma que está al día
    expect(fraseArriba(todos(), 'manager', 'no-la-ve')).toEqual({ texto: 'Sin pendientes de lo que ya llegó', tono: undefined })
    expect(fraseArriba(todos(), 'contador', 'atrasada').texto).toBe('Sin pendientes de lo que ya llegó')
    expect(fraseArriba(todos(), 'contador', 'fallo').texto).toBe('No se pudo comprobar todo')
    expect(fraseArriba(todos(), 'contador', 'leyendo').texto).toBe('Leyendo…')
    expect(fraseArriba(todos({ conteo: { ...nada, listo: false } }), 'contador', 'al-dia').texto).toBe('Leyendo…')
    expect(fraseArriba(todos({ precios: { ...nada, listo: false }, lineas: con(3) }), 'contador', 'al-dia').texto).toBe('Leyendo…')   // nunca un número a medias
  })

  it('el dueño no tiene renglones acá: no se le dice que está al día', () => {
    expect(fraseArriba(todos({ precios: con(3) }), 'owner', 'al-dia').texto).toBe('Nada a tu cargo en esta lista')
  })

  it('un aviso apagado no es un cero ni una falla', () => {
    const rs = todos({ 'pedir-fe': { ...nada, apagado: 'apagado para tu local' } })
    expect(rs.find(r => r.id === 'pedir-fe')).toMatchObject({ estado: 'apagado', cosas: 0 })
    expect(fraseArriba(rs, 'manager', 'no-la-ve').texto).toBe('Sin pendientes de lo que ya llegó')
  })

  it('un proveedor sin factura física que está solo «en plazo» no se cuenta; con una vencida, cuenta una vez', () => {
    const p = (vencidas: number) => ({ supplier_id: `s${vencidas}`, vencidas, facturas: [{}, {}, {}] }) as unknown as ProveedorSinPapel
    expect(partesSinFoto([], [p(0)]).map(x => x.n)).toEqual([0, 0])
    expect(partesSinFoto([], [p(0), p(3)]).map(x => x.n)).toEqual([0, 1])
  })

  it('sin la cola no inventa partes', () => { expect(partesLineas(null).map(p => p.n)).toEqual([0, 0, 0]) })
})
