import { describe, expect, it } from 'vitest'
import { colonesTexto, parsearConsumo } from './consumoLogica'
import { SECCIONES, conSigno, esperadosDe, franja, marcaEsperado, marcaGrupo, montoSeccion, parsearDebio, porciento, marcaBorrador, queFalta, repartirFaltan, rotuloDiferencia, secciones, textoCortesias, textoDebio, textoFaltan, textoReparto, type Grupo, type Teorico } from './debioLogica'
import { BARRA_322, COCINA_322 } from './respuesta322.testutil'

const B = parsearConsumo(BARRA_322); const C = parsearConsumo(COCINA_322)
const b = B.debio!; const c = C.debio!
const sb = secciones(B.productos, b); const sc = secciones(C.productos, c)
const ids = (k: keyof typeof sb) => sb[k].map(x => x.id)
const grupo = (id: string) => b.grupos.find(g => g.id === id)!
const [X, V, Y, W, N, Q, NEG, MP, SC, P3] = ['id14', 'id15', 'id16', 'id20', 'id21', 'id22', 'id23', 'id26', 'id27', 'id17']
const plano = (s: string | null) => (s ?? '').replace(/\s/g, ' ')

describe('debió gastarse (respuesta real de la 322, datos ficticios)', () => {
  it('sin la 322, o en el primer conteo, no hay comparación', () => {
    expect(parsearDebio({ productos: [] })).toBeNull()
    expect(parsearDebio({ teorico: null })).toBeNull()
  })
  it('«Para mirar» lleva solo lo seguro: con fichas sin ligar, lo que sale de más va en «Todavía no se sabe»', () => {
    expect(b.teorico.parcial).toBe(true)
    expect(Object.fromEntries(SECCIONES.map(k => [k, ids(k)]))).toEqual({ mirar: [V], faltan: [X], bien: [Y], negativo: [NEG], sin_comparar: [MP, SC, Q], sin_ficha: [W], no_van: [N] })
    const todo = secciones(B.productos, { ...b, grupos: b.grupos.map(g => ({ ...g, parcial: false, faltaCompra: false })) })
    expect(todo.mirar.map(x => x.id)).toEqual([X, V])      // con todo ligado, los dos, y la diferencia más grande en colones arriba
    expect(todo.faltan).toEqual([])
    const parte = secciones(B.productos, { ...b, grupos: b.grupos.map(g => ({ ...g, parcial: false, parte: true })) })
    expect(parte.mirar.map(x => x.id)).toEqual([V])        // a una parte de lo vendido le falta un dato: es lo mismo
  })
  it('ningún producto se pierde ni sale dos veces', () => {
    for (const [s, f] of [[sb, B.productos], [sc, C.productos]] as const) expect(SECCIONES.flatMap(k => s[k].flatMap(x => x.filas.map(y => y.producto_id))).sort()).toEqual(f.map(p => p.producto_id).sort())
  })
  it('un ingrediente que sale de dos productos es un solo renglón, con los dos adentro', () => {
    const x = sc.bien.find(r => r.id === P3)!
    expect(x).toMatchObject({ junto: true, grupo: { seGasto: 8940, debio: 8600, unidad: 'g' } })
    expect(x.filas.map(f => f.producto_id)).toEqual(['id17', 'id18'])
  })
  it('el rótulo dice para qué lado, y con algo parcial «hasta» o «al menos»; sin colones se dice por qué', () => {
    expect([X, V].map(id => rotuloDiferencia(grupo(id)))).toEqual(['Se gastó de más, hasta', 'Se gastó de menos, al menos'])
    expect(rotuloDiferencia({ ...grupo(X), parcial: false })).toBe('Se gastó de más')
    expect(marcaGrupo(grupo(MP))).toBe('sin colones: el costo a mano se cargó después de ese conteo')
    expect(marcaGrupo(grupo(SC))).toBe('sin colones: falta el costo')
  })
})

describe('«Todavía no se sabe»', () => {
  it('si la base no dice nada de los borradores, no se afirma nada y queda el orden por plata', () => {
    expect([null, false, true].map(enBorrador => marcaBorrador({ ...grupo(X), enBorrador }))).toEqual([null, 'ningún borrador de ficha lo lleva', 'un borrador de ficha lo lleva'])
    const g = parsearDebio({ teorico: {}, grupos: [{ id: 'g', productos: ['p'] }] })!.grupos[0]
    expect(g.enBorrador).toBeNull()
    const xs = [1, 2, 3, 4].map(i => ({ ...sb.faltan[0], id: `${i}`, grupo: { ...g, id: `${i}` } }))
    const r = repartirFaltan(xs)
    expect([r.vista.map(x => x.id), r.resto.map(x => x.id)]).toEqual([['1', '2', '3'], ['4']])
  })
  it('dice qué puede ser según lo que falte, y siempre que puede ser una falta real', () => {
    const t = (x: Partial<Teorico>) => textoFaltan({ ...b.teorico, ...x })
    const con = (x: string) => `Se gastó más de lo que piden las fichas. Puede ser ${x} o una falta real: todavía no se puede afirmar.`
    expect([t({}), t({ pct: 1, diasSinVenta: 2 }), t({ diasSinVenta: 2 }), t({ pct: 1, parcial: false })]).toEqual(
      [con('una ficha sin cargar'), con('ventas sin cargar'), con('una ficha sin cargar, ventas sin cargar'), con('una ficha de la otra área sin cargar, un dato que falta')])
  })
})

describe('nunca un total sin su cobertura (RC-12)', () => {
  const con = (x: Partial<Teorico>): Teorico => ({ ...c.teorico, ...x })
  it('una sola franja: fichas, días sin ventas o las dos; con todo, ninguna', () => {
    expect(franja(b.teorico)).toMatchObject({ titulo: 'Parcial: las fichas cubren el 91 % de la bebida vendida.', ligar: true })
    expect(franja(c.teorico)).toBeNull()
    expect(franja(con({ parcial: true, diasConVenta: 4, diasSinVenta: 3 }))).toMatchObject({ titulo: 'Parcial: faltan las ventas de 3 de los 7 días.', ligar: false })
    expect(franja({ ...b.teorico, diasConVenta: 6, diasSinVenta: 1 })?.titulo).toBe('Parcial: las fichas cubren el 91 % de la bebida vendida y faltan las ventas de 1 de los 7 días.')
    expect([queFalta(b.teorico), queFalta(con({ diasSinVenta: 3 })), queFalta({ ...b.teorico, diasSinVenta: 1 })]).toEqual(['faltan fichas', 'faltan ventas de 3 días', 'faltan fichas y ventas de 1 día'])
  })
  it('qué parte de lo gastado se compara y cuánta plata queda en cada grupo de afuera: suma justo el total', () => {
    const r = textoReparto(b.teorico, B.seGastoCrc, colonesTexto)
    expect(plano(r.comparado)).toBe('Se compara el 91 % de lo gastado: ₡ 196 100 de ₡ 215 500.')
    expect(plano(r.afuera)).toBe('Queda afuera: sin ficha ₡ 3 000 · con ficha y sin poder comparar ₡ 15 000 (1 sin costo, no suma) · no van en recetas ₡ 1 400.')
    for (const [t, x] of [[b.teorico, B], [c.teorico, C]] as const) expect(Object.values(t.reparto).reduce((a, y) => a + y.crc, 0)).toBe(x.seGastoCrc)
    expect(textoReparto(c.teorico, C.seGastoCrc, colonesTexto).afuera).toBeNull()
  })
  it('de más y de menos, por separado, cierran con las secciones', () => {
    expect(b.teorico.comparados).toMatchObject({ deMas: 28580, deMenos: -2400, diferencia: 26180 })
    expect(plano(montoSeccion('faltan', sb.faltan, b.teorico, colonesTexto))).toBe('hasta +₡ 27 480')
    expect(plano(montoSeccion('bien', sb.bien, b.teorico, colonesTexto))).toBe('+₡ 1 100 / ₡ 0')
    expect(plano(montoSeccion('sin_ficha', sb.sin_ficha, b.teorico, colonesTexto))).toBe('₡ 3 000')
  })
  it('si la base no dice si es parcial, se toma como parcial', () => {
    const t = parsearDebio({ teorico: { rubro: 'bebida', cobertura: { pct: 1 } }, grupos: [{ id: 'g', productos: ['p'] }] })!
    expect([t.teorico.parcial, t.teorico.comparados.parcial, t.grupos[0].parcial]).toEqual([true, true, true])
  })
  it('sin ventas o sin nada para comparar no muestra ningún total', () => {
    const t = parsearDebio({ teorico: { rubro: 'comida', parcial: true, cobertura: { pct: null }, comparados: { grupos: 0, se_gasto_crc: null } } })!.teorico
    expect(franja(t)?.titulo).toBe('Parcial: no hay venta de comida cargada.')
    expect(textoReparto(t, 0, colonesTexto)).toEqual({ comparado: 'Todavía no hay gasto con costo para comparar.', afuera: null })
    expect(textoDebio(t, colonesTexto)).toBeNull()
    expect(textoCortesias(t, colonesTexto)).toBeNull()
  })
  it('las cortesías van aparte y se dice qué queda adentro de la diferencia', () => {
    expect(plano(textoCortesias(b.teorico, colonesTexto))).toBe('Cortesías de todo el local, con su plato: comida ₡ 1 544 · bebida ₡ 2 160. Van aparte: no son diferencia. Sin detalle (no dicen qué fue): 4; quedan dentro de la diferencia.')
    expect(plano(textoDebio(b.teorico, colonesTexto))).toMatch(/debió gastarse al menos ₡ 169 920 .*comida del personal todavía no se anota \(el PoS marcó 7\)/)
  })
  it('porcentajes: ni 100 si falta algo ni 0 si hay algo', () => {
    expect([porciento(0.998), porciento(0.004), porciento(1), porciento(0), porciento(0.71)]).toEqual(['99 %', 'menos de 1 %', '100 %', '0 %', '71 %'])
    expect([conSigno(1.5), conSigno(-3), conSigno(0), conSigno(null)]).toEqual(['+1,5', '−3', '0', '—'])
  })
})

describe('«Esperado»', () => {
  it('solo de los productos que se comparan solos', () => {
    const e = esperadosDe(B)!
    expect(e.desde).toBe('2026-11-02')
    expect(e.porProducto.get(X)).toEqual({ cantidad: 12.5267, margen: 0.5, parcial: true, faltaCompra: false })
    expect(esperadosDe(C)!.porProducto.has(P3)).toBe(false)
    expect(esperadosDe({ desde: null, debio: b })).toBeNull()
  })
  const f = { contado: 5, lugares: 1, compartido: false }
  it('marca lo que se aleja más que el margen; con fichas sin ligar, solo si hay de más', () => {
    expect(marcaEsperado(f, { cantidad: 6, margen: 0.5, parcial: false, faltaCompra: false })).toMatch(/hay menos/)
    expect(marcaEsperado(f, { cantidad: 6, margen: 0.5, parcial: true, faltaCompra: false })).toBeNull()
    expect(marcaEsperado(f, { cantidad: 4, margen: 0.5, parcial: true, faltaCompra: false })).toMatch(/hay más/)
    expect(marcaEsperado(f, { cantidad: 5.5, margen: 0.5, parcial: false, faltaCompra: false })).toBeNull()
  })
  it('nunca un «esperado» bajo cero: falta una compra, aunque esté en varios lugares o falten fichas', () => {
    const con = (esperado: number) => esperadosDe({ desde: '2026-11-02', debio: { ...b, grupos: [{ ...b.grupos[0], esperado, margen: 0.5 }] } })!.porProducto.get(X)!
    expect(con(-3)).toMatchObject({ cantidad: 0, faltaCompra: true })
    expect(con(-0.4)).toMatchObject({ cantidad: 0, faltaCompra: false })      // eso lo puede errar el conteo
    for (const x of [f, { ...f, lugares: 2 }, { ...f, compartido: true }]) expect(marcaEsperado(x, con(-3))).toBe('⚑ falta una compra: se vendió más de lo que había')
  })
  it('en varios lugares, compartido o sin contar no compara', () => {
    const e = { cantidad: 60, margen: 0, parcial: false, faltaCompra: false }
    for (const x of [{ ...f, lugares: 2 }, { ...f, compartido: true }, { ...f, contado: null }]) expect(marcaEsperado(x, e)).toBeNull()
    expect(marcaEsperado(f, undefined)).toBeNull()
  })
})

it('a una parte le falta un dato: se dice', () => {
  const g = { ...b.grupos[0], parte: true, estado: 'medible' } as Grupo
  expect(marcaGrupo(g)).toMatch(/a una parte de lo vendido le falta un dato/)
})
