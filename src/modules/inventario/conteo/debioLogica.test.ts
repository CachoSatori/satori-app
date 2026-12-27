import { describe, expect, it } from 'vitest'
import { colonesTexto, parsearConsumo } from './consumoLogica'
import { avisoParcial, conSigno, esperadosDe, filaDebio, marcaEsperado, marcaGrupo, ordenar, parsearDebio, porciento, textoCoberturaFichas, textoComparados, textoCortesias, textoDebio, type Grupo } from './debioLogica'
import { BARRA_322, COCINA_322 } from './respuesta322.testutil'

const B = parsearConsumo(BARRA_322); const C = parsearConsumo(COCINA_322)
const b = B.debio!; const c = C.debio!
const fila = (id: string) => filaDebio(B.productos.find(p => p.producto_id === id)!, b)
const [X, V, Y, W, N, Q, NEG, MP, SC, P3] = ['id14', 'id15', 'id16', 'id20', 'id21', 'id22', 'id23', 'id26', 'id27', 'id17']
const plano = (s: string | null) => (s ?? '').replace(/\s/g, ' ')

describe('debió gastarse (respuesta real de la 322, datos ficticios)', () => {
  it('sin la 322, o en el primer conteo, no hay comparación', () => {
    expect(parsearDebio({ productos: [] })).toBeNull()
    expect(parsearDebio({ teorico: null })).toBeNull()
  })
  it('cada fila con su debió, su diferencia y su marca', () => {
    expect(fila(X)).toMatchObject({ debio: 5.9733, diferencia: 1.5267, diferenciaCrc: 27480, marca: '● para mirar · puede ser menor: faltan fichas' })
    expect(fila(V)).toMatchObject({ debio: 45, diferencia: -3, diferenciaCrc: -2400, marca: '● para mirar' })
    expect(fila(Y).marca).toBe('○ dentro de lo medible')
  })
  it('lo que no se sabe es null con su motivo, nunca 0', () => {
    for (const [id, m] of [[W, 'ninguna ficha dice cuánto lleva'], [N, 'no va en recetas']] as const) expect(fila(id)).toMatchObject({ debio: null, diferencia: null, diferenciaCrc: null, marca: m })
    expect(fila(Q)).toMatchObject({ debio: 0.12, diferencia: null, diferenciaCrc: null, marca: null })
    expect(fila(NEG).diferencia).toBeNull()
    expect(fila(MP)).toMatchObject({ diferencia: 2, diferenciaCrc: null, marca: '● para mirar · puede ser menor: faltan fichas · sin colones: el costo a mano se cargó después de ese conteo' })
    expect(fila(SC).marca).toMatch(/sin colones: falta el costo/)
  })
  it('un ingrediente que sale de dos productos se compara junto: ninguna de las dos filas lleva un número suelto', () => {
    const f = filaDebio(C.productos.find(p => p.producto_id === P3)!, c)
    expect(f).toMatchObject({ junto: true, debio: null, diferencia: null, marca: 'se compara junto: «Ingrediente Ficticio I3 322»' })
    expect(f.grupo).toMatchObject({ seGasto: 8940, debio: 8600, unidad: 'g' })
  })
  it('más diferencia en colones arriba, sin importar el signo', () => {
    expect(ordenar(B.productos, b).slice(0, 3).map(p => p.producto_id)).toEqual([X, V, Y])
    expect(ordenar(B.productos, b)).toHaveLength(B.productos.length)
  })
})

describe('nunca un total sin su cobertura (RC-12)', () => {
  it('con 91 % dice parcial, «al menos» y «hasta»; con 100 %, no', () => {
    expect(textoCoberturaFichas(b.teorico)).toBe('fichas de bebida: 91 % de la venta')
    expect(avisoParcial(b.teorico)?.titulo).toBe('PARCIAL: las fichas cubren el 91 % de la bebida vendida.')
    expect(plano(textoComparados(b.teorico, colonesTexto))).toMatch(/^En los 3 productos que se pueden comparar: se gastó ₡ 196 100 · debió gastarse al menos ₡ 169 920 · diferencia hasta \+₡ 26 180$/)
    expect(avisoParcial(c.teorico)).toBeNull()
    expect(textoComparados(c.teorico, colonesTexto)).not.toMatch(/al menos|hasta/)
  })
  it('si la base no dice si es parcial, se toma como parcial', () => {
    const t = parsearDebio({ teorico: { rubro: 'bebida', cobertura: { pct: 1 } }, grupos: [{ id: 'g', productos: ['p'] }] })!
    expect(t.teorico.parcial).toBe(true)
    expect(t.grupos[0].parcial).toBe(true)
  })
  it('sin ventas o sin nada para comparar no muestra ningún total', () => {
    const t = parsearDebio({ teorico: { rubro: 'comida', parcial: true, cobertura: { pct: null }, comparados: { grupos: 0, se_gasto_crc: null } } })!.teorico
    expect(avisoParcial(t)?.titulo).toMatch(/no hay venta de comida cargada/)
    expect(textoComparados(t, colonesTexto)).toMatch(/Todavía no hay ningún producto para comparar/)
    expect(textoDebio(t, colonesTexto)).toBeNull()
    expect(textoCortesias(t, colonesTexto)).toBeNull()
  })
  it('las cortesías van aparte y se dice qué queda adentro de la diferencia', () => {
    expect(plano(textoCortesias(b.teorico, colonesTexto))).toBe('Cortesías de todo el local, con su plato: comida ₡ 1 544 · bebida ₡ 2 160. Van aparte: no son diferencia. Sin detalle (no dicen qué fue): 4; quedan dentro de la diferencia.')
    expect(textoDebio(b.teorico, colonesTexto)).toMatch(/comida del personal todavía no se anota \(el PoS marcó 7\)/)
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
    expect(e.porProducto.get(X)).toEqual({ cantidad: 12.5267, margen: 0.5, parcial: true })
    expect(esperadosDe(C)!.porProducto.has(P3)).toBe(false)
    expect(esperadosDe({ desde: null, debio: b })).toBeNull()
  })
  const f = { contado: 5, lugares: 1, compartido: false }
  it('marca lo que se aleja más que el margen; con fichas sin ligar, solo si hay de más', () => {
    expect(marcaEsperado(f, { cantidad: 6, margen: 0.5, parcial: false })).toMatch(/hay menos/)
    expect(marcaEsperado(f, { cantidad: 6, margen: 0.5, parcial: true })).toBeNull()
    expect(marcaEsperado(f, { cantidad: 4, margen: 0.5, parcial: true })).toMatch(/hay más/)
    expect(marcaEsperado(f, { cantidad: 5.5, margen: 0.5, parcial: false })).toBeNull()
  })
  it('en varios lugares, compartido o sin contar no compara', () => {
    const e = { cantidad: 60, margen: 0, parcial: false }
    for (const x of [{ ...f, lugares: 2 }, { ...f, compartido: true }, { ...f, contado: null }]) expect(marcaEsperado(x, e)).toBeNull()
    expect(marcaEsperado(f, undefined)).toBeNull()
  })
})

it('a una parte le falta un dato: se dice', () => {
  const g = { ...b.grupos[0], parte: true, estado: 'medible' } as Grupo
  expect(marcaGrupo(g)).toMatch(/a una parte de lo vendido le falta un dato/)
})
