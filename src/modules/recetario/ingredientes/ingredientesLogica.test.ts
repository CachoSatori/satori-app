// «Ligar ingredientes» (Recetario PR 8) · lógica pura. Datos ficticios (repo público).
import { describe, expect, it } from 'vitest'
import {
  armarFilas, avisoRaro, comoSeCompra, conversionDe, datoDe, datoQueFalta, eco, elegido, filaEnvio, fraseDeshacer, ingredientesDe, juegoDeHoy,
  leerAprovecha, leerDato, revisar,
  type Edicion, type Ingrediente, type Pregunta, type Producto, type Vinculo,
} from './ingredientesLogica'

const ING = (x: Partial<Ingrediente> = {}): Ingrediente => ({ id: 'i1', nombre: 'Ingrediente cinco', base: 'g', fichas: 2, areas: ['cocina'], frena: null, ejemplo: { cantidad: 20, ficha: 'Plato A' }, ...x })
const PROD = (x: Partial<Producto> = {}): Producto => ({ id: 'p1', nombre: 'Producto Z', unidad: 'botella', base: 'ml', contenido: 750, compras: 4, ...x })
const mapa = (...ps: Producto[]) => new Map(ps.map(p => [p.id, p]))
const ED = (x: Partial<Edicion> = {}): Edicion => ({ destino: 'producto', productos: [elegido('p1')], sugerencia: 'manual', preguntaId: null, desde: null, ...x })
const VIN = (x: Partial<Vinculo> = {}): Vinculo => ({ id: 'v1', insumoId: 'i1', insumo: 'Ingrediente cinco', insumoBase: 'g', destino: 'producto', productoId: 'p1', producto: 'Producto Z',
  productoBase: 'ml', rendimiento: 1, revisado: false, conversion: null, origen: null, faltaDato: true, cambioMedida: false, desde: null, en: '2026-12-20T10:00:00Z', ...x })
const PREG = (x: Partial<Pregunta> = {}): Pregunta => ({ id: 'q1', area: 'cocina', tipo: 'con_que_producto', estado: 'respondida', insumoId: 'i1', productoId: null,
  respuesta: { productos: [{ id: 'p1', nombre: 'Producto Z' }] }, respondio: 'Ana P.', aparato: null, preguntadoEn: '2026-12-21T10:00:00Z', respondidoEn: '2026-12-21T12:00:00Z', ...x })
const vinculos = (...ingredientes: Vinculo[]) => ({ local: 'L', hoy: '2026-12-23', ingredientes, lotes: [] })

describe('las tres preguntas y su conversión', () => {
  it('cada par de medidas tiene su pregunta; la misma medida, ninguna', () => {
    expect([datoQueFalta('g', 'ml'), datoQueFalta('ml', 'g')]).toEqual(['peso_litro', 'peso_litro'])
    expect([datoQueFalta('g', 'ud'), datoQueFalta('ud', 'g')]).toEqual(['peso_unidad', 'peso_unidad'])
    expect([datoQueFalta('ml', 'ud'), datoQueFalta('ud', 'ml')]).toEqual(['ml_unidad', 'ml_unidad'])
    expect([datoQueFalta('g', 'g'), datoQueFalta('g', null)]).toEqual([null, null])
  })
  it('conversión = unidades base del ingrediente por 1 del producto, en las seis direcciones, y vuelve al mismo número', () => {
    const casos = [['g', 'ml', 1030, 1.03], ['ml', 'g', 800, 1.25], ['g', 'ud', 80, 80], ['ud', 'g', 80, 0.0125], ['ml', 'ud', 330, 330], ['ud', 'ml', 40, 0.025]] as const
    for (const [i, p, dato, conv] of casos) {
      expect(conversionDe(i, p, dato), `${i}←${p}`).toBeCloseTo(conv, 10)
      expect(datoDe(i, p, conv), `${i}←${p}`).toBeCloseTo(dato, 6)
    }
  })
})

describe('el eco', () => {
  it('usa un caso de la propia ficha y cambia con el número (20 g son 19 ml con 1030)', () => {
    expect(eco(ING(), PROD(), 1030, 100)).toBe('Así queda: 20 g de la ficha «Plato A» son 19 ml del producto.')
    expect(eco(ING(), PROD(), 103, 100)).toBe('Así queda: 20 g de la ficha «Plato A» son 194 ml del producto.')
  })
  it('cambia con «se aprovecha», también con la misma medida', () => {
    expect(eco(ING({ ejemplo: { cantidad: 76, ficha: 'Plato A' } }), PROD({ base: 'g' }), null, 76)).toBe('Así queda: para 76 g de la ficha «Plato A» se gastan 100 g del producto.')
    expect(eco(ING(), PROD(), 1000, 50)).toBe('Así queda: 20 g de la ficha «Plato A» son 20 ml del producto ya limpio; se gastan 40 ml.')
  })
  it('sin el dato no hay eco: no se inventa', () => { expect(eco(ING(), PROD(), null, 100)).toBeNull() })
})

describe('números', () => {
  it('«se aprovecha»: más de 0 y hasta 100', () => {
    for (const x of ['0', '100,1', '120', '-5', 'abc', '']) expect(leerAprovecha(x).ok, x).toBe(false)
    for (const x of ['0,5', '76', '100', '100 %']) expect(leerAprovecha(x).ok, x).toBe(true)
  })
  it('«1 030» vale; «1.030» no se adivina', () => {
    expect(leerDato('1 030')).toEqual({ ok: true, valor: 1030 })
    expect(leerDato('1.03')).toEqual({ ok: true, valor: 1.03 })
    expect(leerDato('1.030')).toMatchObject({ ok: false, error: '¿1030 o 1,030? Escribilo sin punto.' })
  })
  it('un valor raro avisa con los topes de la base', () => {
    expect([avisoRaro('peso_litro', 499), avisoRaro('peso_litro', 1601), avisoRaro('peso_unidad', 0.9)].every(Boolean)).toBe(true)
    expect([avisoRaro('peso_litro', 500), avisoRaro('peso_litro', 1600), avisoRaro('peso_unidad', 1), avisoRaro('ml_unidad', 1)]).toEqual([null, null, null, null])
  })
  it('cómo se compra', () => {
    expect([comoSeCompra(PROD()), comoSeCompra(PROD({ unidad: 'g', base: 'g', contenido: 1 })), comoSeCompra(PROD({ base: null, contenido: null }))])
      .toEqual(['botella de 750 ml', 'en gramos', 'por botella · sin contenido cargado'])
  })
})

describe('lo que se manda', () => {
  const ps = mapa(PROD())
  it('sin el dato se puede ligar, queda «falta un dato» y NO va ninguna conversión (nunca 1)', () => {
    expect(revisar(ING(), ED(), ps)).toEqual({ ok: true, error: null, faltaDato: true, raro: false })
    const f = filaEnvio(ING(), ED(), ps, true)
    expect(f.productos).toEqual([{ producto_id: 'p1', producto_base: 'ml' }])
    expect(f.conversion_origen).toBeUndefined()
  })
  it('un número que no sirve frena la fila; no se manda como si faltara', () => {
    expect(revisar(ING(), ED({ productos: [elegido('p1', { dato: '1.030' })] }), ps).ok).toBe(false)
    expect(revisar(ING(), ED({ productos: [elegido('p1', { dato: '0' })] }), ps).ok).toBe(false)
    expect(revisar(ING(), ED({ productos: [elegido('p1', { aprovecha: '101' })] }), ps).ok).toBe(false)
  })
  it('«se aprovecha» va solo si alguien lo tocó, y nunca de un manager', () => {
    const tocado = ED({ productos: [elegido('p1', { aprovecha: '76', dato: '1000' })] })
    expect(filaEnvio(ING(), tocado, ps, true).productos![0]).toEqual({ producto_id: 'p1', producto_base: 'ml', rendimiento: 0.76, conversion: 1 })
    expect(filaEnvio(ING(), tocado, ps, false).productos![0]).not.toHaveProperty('rendimiento')
    expect(filaEnvio(ING(), ED(), ps, true).productos![0]).not.toHaveProperty('rendimiento')
  })
  it('cambiar un producto conserva la conversión guardada de los otros, sin redondear', () => {
    const e = ED({ productos: [elegido('p1', { conversionAntes: 1.0301234567 }), elegido('p2')] })
    expect(filaEnvio(ING(), e, mapa(PROD(), PROD({ id: 'p2', base: 'g', contenido: 1 })), true).productos![0].conversion).toBe(1.0301234567)
  })
  it('el origen es del jefe solo si el número quedó como él lo dijo', () => {
    const e = (datoDelJefe: boolean) => filaEnvio(ING(), ED({ productos: [elegido('p1', { dato: '1030', datoDelJefe })] }), ps, true).conversion_origen
    expect([e(true), e(false)]).toEqual(['jefe', 'gerencia'])
  })
})

describe('sugerencias: qué viene marcado', () => {
  const fila = (ing: Ingrediente, ps: Producto[], vs: Vinculo[] = [], qs: Pregunta[] = []) => armarFilas([ing], mapa(...ps), vinculos(...vs), qs)[0]
  const g = { base: 'g' as const, unidad: 'g', contenido: 1 }
  it('mismo nombre y misma medida: marcado', () => {
    expect(fila(ING({ nombre: 'Queso azul' }), [PROD({ nombre: 'queso  AZUL', ...g })])).toMatchObject({ seccion: 'mismo', marcadaDeEntrada: true })
  })
  it('con uno del mismo nombre no ofrece los otros parecidos', () => {
    expect(fila(ING({ nombre: 'Ajo fresco' }), [PROD({ nombre: 'Ajo fresco', ...g }), PROD({ id: 'p2', nombre: 'Queso fresco', ...g })])).toMatchObject({ seccion: 'mismo', candidatos: ['p1'] })
  })
  it('se parece, varios, otra medida o sin contenido: nunca marcado', () => {
    expect(fila(ING({ nombre: 'Queso azul' }), [PROD({ nombre: 'Queso azul importado', ...g })])).toMatchObject({ seccion: 'parece', marcadaDeEntrada: false })
    expect(fila(ING({ nombre: 'Harina 00' }), [PROD({ nombre: 'Harina 000', ...g })])).toMatchObject({ seccion: 'parece', marcadaDeEntrada: false })
    expect(fila(ING({ nombre: 'Queso azul' }), [PROD({ nombre: 'Queso azul uno', ...g }), PROD({ id: 'p2', nombre: 'Queso azul dos', ...g })])).toMatchObject({ seccion: 'varios', marcadaDeEntrada: false })
    expect(fila(ING({ nombre: 'Salsa A' }), [PROD({ nombre: 'Salsa A' })])).toMatchObject({ seccion: 'dato', marcadaDeEntrada: false })
    expect(fila(ING({ nombre: 'Salsa A' }), [PROD({ nombre: 'Salsa A', base: null, contenido: null })])).toMatchObject({ seccion: 'dato', marcadaDeEntrada: false })
    expect(fila(ING({ nombre: 'Sal' }), [PROD({ nombre: 'Queso' })])).toMatchObject({ seccion: 'sin', marcadaDeEntrada: false })
  })
  it('lo que contestó el jefe vuelve como sugerencia marcada, con quién lo dijo', () => {
    const f = fila(ING(), [PROD()], [], [PREG({ aparato: 'Tablet ficticia' })])
    expect(f).toMatchObject({ seccion: 'jefe', marcadaDeEntrada: true, dijo: 'Lo dijo Ana P., desde la tablet «Tablet ficticia»' })
    expect(f.propuesta).toMatchObject({ sugerencia: 'jefe', preguntaId: 'q1' })
  })
  it('el número raro del jefe se muestra sin marcar; «No sé» no propone nada', () => {
    const peso = (numero: number) => PREG({ id: 'q2', tipo: 'peso_litro', productoId: 'p1', respuesta: { numero } })
    expect(fila(ING(), [PROD()], [VIN()], [peso(1030)])).toMatchObject({ seccion: 'jefe', marcadaDeEntrada: true })
    expect(fila(ING(), [PROD()], [VIN()], [peso(103)])).toMatchObject({ seccion: 'jefe', marcadaDeEntrada: false })
    expect(fila(ING({ nombre: 'Sal' }), [PROD()], [], [PREG({ respuesta: { noSe: true } })])).toMatchObject({ seccion: 'sin', dijo: 'Cocina contestó «No sé»' })
  })
  it('cambió la medida: un número contestado antes de ligarlo no se propone; uno de después, sí', () => {
    const v = VIN({ cambioMedida: true, conversion: 2, en: '2026-12-22T00:00:00Z' })
    const q = (respondidoEn: string) => PREG({ tipo: 'peso_litro', productoId: 'p1', respuesta: { numero: 1030 }, respondidoEn })
    expect(fila(ING(), [PROD()], [v], [q('2026-12-21T00:00:00Z')])).toMatchObject({ seccion: 'falta', marcadaDeEntrada: false })
    expect(fila(ING(), [PROD()], [v], [q('2026-12-23T00:00:00Z')])).toMatchObject({ seccion: 'jefe', marcadaDeEntrada: true })
  })
  it('ligado y sin nada que falte: no está en la lista; con una pregunta sin contestar: no viene marcado', () => {
    expect(armarFilas([ING()], mapa(PROD()), vinculos(VIN({ faltaDato: false })), [])).toEqual([])
    expect(fila(ING({ nombre: 'Queso' }), [PROD({ nombre: 'Queso', ...g })], [], [PREG({ estado: 'pendiente', respuesta: null })]).marcadaDeEntrada).toBe(false)
  })
  it('el juego que vale hoy es el de la fecha más nueva que no pasó', () => {
    expect(juegoDeHoy([VIN({ id: 'a' }), VIN({ id: 'b', desde: '2026-12-01' }), VIN({ id: 'c', desde: '2027-01-04' })], '2026-12-23').map(v => v.id)).toEqual(['b'])
  })
})

describe('ingredientes que usan las fichas', () => {
  it('cuenta fichas activas, prefiere la publicada, separa áreas (sushi es de Cocina) y ordena por lo que frena', () => {
    const r = ingredientesDe({
      recetas: [{ id: 'r1', nombre: 'Plato A', area: 'sushi', activa: true }, { id: 'r2', nombre: 'Trago T', area: 'barra', activa: true }, { id: 'r3', nombre: 'Vieja', area: 'cocina', activa: false }],
      versiones: [{ id: 'v1', receta_id: 'r1', location_id: null, numero: 1, estado: 'publicada' }, { id: 'v1b', receta_id: 'r1', location_id: null, numero: null, estado: 'borrador' },
        { id: 'v2', receta_id: 'r2', location_id: null, numero: null, estado: 'borrador' }, { id: 'v3', receta_id: 'r3', location_id: null, numero: 1, estado: 'publicada' }, { id: 'v4', receta_id: 'r1', location_id: 'otro', numero: 1, estado: 'publicada' }],
      lineas: [{ version_id: 'v1', insumo_id: 'a', cantidad: 1, unidad: 'kg' }, { version_id: 'v1b', insumo_id: 'b', cantidad: 5, unidad: 'g' }, { version_id: 'v2', insumo_id: 'a', cantidad: 5, unidad: 'g' },
        { version_id: 'v2', insumo_id: 'c', cantidad: null, unidad: 'a_gusto' }, { version_id: 'v3', insumo_id: 'b', cantidad: 5, unidad: 'g' }, { version_id: 'v4', insumo_id: 'b', cantidad: 5, unidad: 'g' }],
      insumos: ['a', 'b', 'c'].map(id => ({ id, nombre: `Ing ${id}`, base: 'g' as const, activo: true })),
    }, 'este', new Map([['c', 0.1]]))
    expect(r.map(i => [i.id, i.fichas, i.areas, i.ejemplo])).toEqual([['c', 1, ['barra'], null], ['a', 2, ['cocina', 'barra'], { cantidad: 1000, ficha: 'Plato A' }]])
  })
})

it('deshacer informa lo que quedó como estaba, con su nombre y motivo', () => {
  expect(fraseDeshacer({ lote: 'l', deshechos: 48, yaDeshecho: false, quedaron: [{ i: 2, motivo: 'cambio_despues' }, { i: 1, motivo: 'anterior_inactivo' }] }, ['Uno', 'Dos']))
    .toBe('48 deshechos; 2 quedaron como estaban («Dos»: alguien lo cambió después · «Uno»: el producto que tenía antes está dado de baja).')
  expect(fraseDeshacer({ lote: 'l', deshechos: 21, yaDeshecho: false, quedaron: [{ i: 2, motivo: 'cambio_despues' }] })).toBe('21 deshechos; 1 quedó como estaba (alguien lo cambió después).')
  expect(fraseDeshacer({ lote: 'l', deshechos: 1, yaDeshecho: false, quedaron: [] })).toBe('1 deshecho.')
})
