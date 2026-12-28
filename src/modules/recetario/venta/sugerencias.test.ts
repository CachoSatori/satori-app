// Recetario PR 7 · qué se sugiere y qué viene marcado (§2.4). Nombres ficticios.
//   · «mismo nombre» (marcado) es estricto: tildes, mayúsculas, plural y signos no importan; números, tamaños, letras
//     sueltas, «con/sin» y el orden sí. «Se parece» y «tal cual» NUNCA vienen marcados.
import { describe, expect, it } from 'vitest'
import { comoPreparacion, claveNombre, esParaLlevar, parecidos, sugerir, unidadEntera, vieneMarcada, type Ficha, type Producto, type Vendido } from './sugerencias'

const ficha = (id: string, nombre: string, area = 'cocina', tipo = 'plato'): Ficha => ({ id, nombre, area, tipo })
const prod = (id: string, nombre: string, x: Partial<Producto> = {}): Producto => ({ id, nombre, unidad: 'botella', area: 'barra', base: 'ml', contenido: 330, ...x })
const v = (nombre: string, categoria: string | null = 'comida', pct = 0.01, seCobra = pct > 0): Vendido => ({ codigo: 'c', nombre, categoria, pct, vendidos: 5, seCobra })
const FICHAS = [ficha('a', 'Plátano Ficticio con Queso'), ficha('b', 'Tazón Prueba'), ficha('c1', 'Combo 1'), ficha('t', 'Trago Ficticio', 'barra')]

describe('mismo nombre (viene marcado)', () => {
  it.each(['PLATANO FICTICIO CON QUESO', 'plátanos ficticios con queso', '  Plátano  Ficticio, con queso. '])('«%s» es la misma ficha', n => {
    const s = sugerir(v(n), FICHAS, [])
    expect([s.seccion, s.ficha?.id, vieneMarcada(s)]).toEqual(['mismo_nombre', 'a', true])
  })
  it.each([
    ['PLATANO FICTICIO SIN QUESO', 'con/sin'], ['TAZON PRUEBA GRANDE', 'tamaño'], ['TAZON PRUEBA 8 PZAS', 'número'],
    ['TAZON PRUEBA LLEVAR', 'para llevar'], ['PRUEBA TAZON', 'orden'], ['TAZON PRUEBA A', 'letra suelta'],
  ])('«%s» solo se parece (%s): no viene marcada', n => {
    const s = sugerir(v(n), FICHAS, [])
    expect(s.seccion).toBe('se_parece')
    expect(vieneMarcada(s)).toBe(false)
  })
  it('«Combo 2» no es «Combo 1»', () => expect(sugerir(v('COMBO 2'), FICHAS, []).seccion).not.toBe('mismo_nombre'))
  it('dos fichas con el mismo nombre: no elige sola; propone la del área que corresponde', () => {
    const fs = [ficha('p', 'Igual'), ficha('q', 'Igual', 'barra')]
    const s = sugerir(v('IGUAL', 'bebida'), fs, [])
    expect([s.seccion, s.porque, s.ficha?.id]).toEqual(['se_parece', 'varias_iguales', 'q'])
  })
  it('una bebida con el nombre de un plato no viene marcada', () => expect(vieneMarcada(sugerir(v('TAZON PRUEBA', 'bebida'), FICHAS, []))).toBe(false))
})

describe('se parece: dice por qué', () => {
  it.each(['TAZON PRUEBA (PARA LLEVAR)', 'Tazón prueba p/ llevar', 'TAZON PRUEBA TO GO'])('«%s» es el mismo, para llevar', n => {
    expect(esParaLlevar(n)).toBe(true)
    expect(sugerir(v(n), FICHAS, [])).toMatchObject({ seccion: 'se_parece', porque: 'para_llevar', similitud: 1 })
  })
  it('otro tamaño', () => {
    expect(sugerir(v('TAZON PRUEBA 500 ML'), FICHAS, []).porque).toBe('otro_tamano')
    expect(sugerir(v('MEDIA TAZON PRUEBA'), FICHAS, []).porque).toBe('otro_tamano')
  })
  it('empate: siempre la misma (nombre y id), venga como venga la lista', () => {
    const fs = [ficha('2', 'Rollo Beta'), ficha('1', 'Rollo Alfa')]
    expect(parecidos('ROLLO', fs).map(x => x.x.id)).toEqual(parecidos('ROLLO', [...fs].reverse()).map(x => x.x.id))
  })
})

describe('tamaños en la clave', () => {
  it('«750ml» = «750 ml»; «1,5 l» = «1.5L» y no es «15 l»', () => {
    expect(claveNombre('Vino 750ml')).toBe(claveNombre('VINO 750 ML'))
    expect(claveNombre('Agua 1,5 l')).toBe(claveNombre('AGUA 1.5L'))
    expect(claveNombre('Agua 1,5 l')).not.toBe(claveNombre('Agua 15 l'))
  })
})

describe('no gasta producto y se vende tal cual', () => {
  it('nombre entero de la lista o familia sin cobro: viene marcado', () => {
    for (const x of [v('PERSONAS', null, 0), v('TARJETA DE REGALO', null), v('Cualquiera', 'giftcard'), v('INVITADO', 'pax', 0)]) {
      const s = sugerir(x, FICHAS, [])
      expect([s.seccion, vieneMarcada(s)], x.nombre).toEqual(['no_gasta', true])
    }
  })
  it('una palabra suelta no alcanza, y lo que se cobra en la familia de personas lo decide alguien', () => {
    expect(sugerir(v('PERSONAS ROLLO ESPECIAL'), FICHAS, []).seccion).not.toBe('no_gasta')
    expect(sugerir(v('EVENTO', 'pax', 0.01), FICHAS, []).seccion).toBe('sin_ficha')
    expect(sugerir(v('EVENTO', 'pax', 0, true), FICHAS, []).seccion).toBe('sin_ficha')   // se cobró poco: la parte redondea a 0
  })
  it('sin ficha y con producto parecido: tal cual, sin marcar', () => {
    const s = sugerir(v('GASEOSA FICTICIA', 'bebida'), FICHAS, [prod('p', 'Gaseosa Ficticia 330 ml')])
    expect([s.seccion, s.producto?.id, vieneMarcada(s)]).toEqual(['tal_cual', 'p', false])
  })
  it('ligar una gaseosa tal cual no hace que las otras «se parezcan» a su ficha', () => {
    const fs = [ficha('r', 'GASEOSA UNO', 'barra', 'reventa')]
    expect(sugerir(v('GASEOSA DOS', 'bebida'), fs, [prod('p', 'Gaseosa Dos 330 ml')])).toMatchObject({ seccion: 'tal_cual', producto: { id: 'p' } })
    expect(sugerir(v('GASEOSA UNO', 'bebida'), fs, []).seccion).toBe('mismo_nombre')
  })
  it('la unidad entera se propone en la medida del producto; una parte o un dato que falta, se pregunta', () => {
    const p = prod('p', 'Gaseosa Ficticia 330 ml')
    expect(unidadEntera(v('GASEOSA FICTICIA', 'bebida'), p)).toEqual({ cantidad: 330, unidad: 'ml' })
    for (const n of ['COPA FICTICIA', 'FICTICIA SHOT', 'JARRA FICTICIA', 'FICTICIA 700']) expect(unidadEntera(v(n, 'bebida'), p), n).toBeNull()
    expect(unidadEntera(v('GASEOSA FICTICIA', 'bebida'), { ...p, contenido: null })).toBeNull()
    expect(unidadEntera(v('GASEOSA FICTICIA', 'bebida'), { ...p, unidad: 'g', base: 'g', contenido: 1 })).toBeNull()
  })
})

it('250 vendidos contra 150 fichas y 450 productos: menos de 3 s aunque la máquina esté cargada', () => {
  const fs = Array.from({ length: 150 }, (_, i) => ficha(`f${i}`, `Plato Ficticio Numero${i} Grupo${i % 9}`))
  const ps = Array.from({ length: 450 }, (_, i) => prod(`p${i}`, `Producto Ficticio${i} Marca${i % 30} 330 ml`))
  const t = performance.now()
  for (let i = 0; i < 250; i += 1) sugerir(v(`COSA ${i} GRUPO${i % 9} MARCA${i % 30}`, null), fs, ps)
  expect(performance.now() - t).toBeLessThan(3000)
})

it('como preparación: el mismo nombre estricto, también para llevar; una bebida no es una preparación de Cocina', () => {
  const ps = [ficha('p1', 'Caldo Ficticio 2', 'cocina', 'preparacion')]
  expect(comoPreparacion(v('CALDO FICTICIO 2 PARA LLEVAR'), ps)?.id).toBe('p1')
  expect(comoPreparacion(v('CALDO FICTICIO 3'), ps)).toBeNull()
  expect(comoPreparacion(v('CALDO FICTICIO 2', 'bebida'), ps)).toBeNull()
})
