// 287 · contenido del paquete, «¿Son N paquetes?» y «Lo pesé» (lógica pura). Datos ficticios.
import { describe, expect, it } from 'vitest'
import {
  PISO_PAQUETE, VACIO, enPaquetes, medidaSola, medidasDe, propuestasPeso, sumarValores, armarEnvio, contenidoTexto, parsearCatalogo, parsearProducto, pendienteDe, pidePaquete, textoPaquete,
  umbralPaquete, unidadTexto, type LugarConteo, type Medida, type ProductoConteo, type ValorLinea,
} from './conteoLogica'
import { alAbrir, conFraccion, conMedida, conTecla, numeroQueSeVe, type Tecla, type Tecleo } from './tecleo'

const prod = (x: Partial<ProductoConteo>): ProductoConteo => ({ id: 'p', nombre: 'Queso ficticio', unidad: 'ud', orden: 1, ...x })
const val = (n: number | null, extra: Partial<ValorLinea> = {}): ValorLinea => ({ ...VACIO, cantidad: n, ...extra })
const QUESO = prod({ unidad_base: 'g', contenido_base: 5000 })

describe('287 · contenido para leer', () => {
  it.each([
    ['g', 640, '640 g'], ['g', 5000, '5 kg'], ['g', 1500, '1,5 kg'], ['g', 1000, '1 kg'], ['g', 999, '999 g'],
    ['ml', 750, '750 ml'], ['ml', 1000, '1 L'], ['ml', 3785, '3,785 L'], ['ud', 24, '24 ud'],
  ] as const)('%s %d → %s', (b, c, t) => {
    expect(contenidoTexto({ unidad_base: b, contenido_base: c })).toBe(t)
  })
  it('sin contenido, contenido 1 o menos, o catálogo viejo: nada', () => {
    expect(contenidoTexto({})).toBe('')
    expect(contenidoTexto({ unidad_base: 'g', contenido_base: 1 })).toBe('')
    expect(contenidoTexto({ unidad_base: 'g', contenido_base: null })).toBe('')
    expect(contenidoTexto({ unidad_base: null, contenido_base: 5000 })).toBe('')
  })
  it('unidad con contenido: «ud · 5 kg», «litro · 1 L»; sin contenido, solo la unidad', () => {
    expect(unidadTexto(QUESO)).toBe('ud · 5 kg')
    expect(unidadTexto(prod({ unidad: 'ud', unidad_base: 'g', contenido_base: 640 }))).toBe('ud · 640 g')
    expect(unidadTexto(prod({ unidad: 'litro', unidad_base: 'ml', contenido_base: 1000 }))).toBe('litro · 1 L')
    expect(unidadTexto(prod({ unidad: 'g', unidad_base: 'g', contenido_base: 1 }))).toBe('g')
    expect(unidadTexto(prod({ unidad: 'ud' }))).toBe('ud')
  })
})

describe('287 · parser: lista blanca del contenido y catálogo viejo', () => {
  it('copia unidad_base y contenido_base válidos (número o texto numérico)', () => {
    expect(parsearProducto({ id: 'a', nombre: 'X', unidad: 'ud', orden: 1, unidad_base: 'g', contenido_base: '5000', costo: 9 }))
      .toEqual({ id: 'a', nombre: 'X', unidad: 'ud', orden: 1, unidad_base: 'g', contenido_base: 5000 })
  })
  it('basura o vacío: no se copia (y nada de costo)', () => {
    for (const malo of [{ unidad_base: 'kg', contenido_base: 5 }, { unidad_base: 'g', contenido_base: 0 },
      { unidad_base: 'g', contenido_base: 'mucho' }, { unidad_base: 'g', contenido_base: null }, { unidad_base: null, contenido_base: 5 }]) {
      const p = parsearProducto({ id: 'a', nombre: 'X', unidad: 'ud', orden: 1, ...malo })!
      expect(p).toEqual({ id: 'a', nombre: 'X', unidad: 'ud', orden: 1 })
    }
  })
  it('un catálogo guardado ANTES de la 287 (sin los campos) se lee igual: solo unidad, sin aviso', () => {
    const c = parsearCatalogo({ local: 'l', area: 'cocina', hoy: '2026-12-21', fecha_conteo: '2026-12-21', abierta: true, empleados: [],
      lugares: [{ id: 'L', nombre: 'Heladera ficticia', orden: 1, envio: null, productos: [{ id: 'a', nombre: 'Queso ficticio', unidad: 'ud', orden: 1 }] }] })!
    const p = c.lugares[0].productos[0]
    expect(unidadTexto(p)).toBe('ud')
    expect(umbralPaquete(p)).toBeNull()
    expect(pendienteDe(val(22540), p)).toBeNull()
  })
})

describe('287 · aviso «¿Son N paquetes?»', () => {
  it('el caso del 14-dic: 22 540 en un paquete de 5 kg pregunta; 4,508 no', () => {
    expect(pendienteDe(val(22540), QUESO)).toBe('paquete')
    expect(pendienteDe(val(4.508), QUESO)).toBeNull()
  })
  it('umbral = el contenido de UN paquete (300 pregunta, 299 no)', () => {
    const lata = prod({ unidad_base: 'g', contenido_base: 300 })
    expect(pidePaquete(val(300), lata)).toBe(true)
    expect(pidePaquete(val(299), lata)).toBe(false)
  })
  it.each([
    ['paquete', 'g', 2268, 235], ['ud', 'g', 1000, 540], ['cubeta', 'ml', 20000, 12.5], ['ud', 'g', 1000, 100], ['ud', 'g', 56, 182],
  ] as const)('28-dic: bajo un paquete pero imposible: %s de %s %d con %d pregunta', (unidad, unidad_base, contenido_base, n) => {
    expect(pendienteDe(val(n), prod({ unidad, unidad_base, contenido_base }))).toBe('paquete')
  })
  it.each([
    ['botella', 'ml', 330, 57], ['botella', 'ml', 350, 127], ['botella', 'ml', 350, 24], ['litro', 'ml', 1000, 10.5], ['ud', 'ml', 1000, 13],
    ['ud', 'ml', 750, 65], ['cubeta', 'ml', 17000, 4.6], ['ud', 'g', 5000, 8], ['ud', 'g', 70, 78], ['ud', 'g', 70, 140], ['ud', 'ud', 1, 190], ['ud', 'g', 1000, 99],
  ] as const)('normal, no pregunta: %s de %s %d con %d', (unidad, unidad_base, contenido_base, n) => {
    expect(pendienteDe(val(n), prod({ unidad, unidad_base, contenido_base }))).toBeNull()
  })
  it('paquete chico: el piso de 150 manda (bolsas de 70 g: 149 no pregunta, 150 sí)', () => {
    const sobre = prod({ unidad_base: 'g', contenido_base: 70 })
    expect(umbralPaquete(sobre)).toBe(PISO_PAQUETE)
    expect(pidePaquete(val(149), sobre)).toBe(false)
    expect(pidePaquete(val(150), sobre)).toBe(true)
  })
  it('botella de 750 ml: 750 pregunta (en mililitros)', () => {
    const b = prod({ nombre: 'Ron ficticio', unidad: 'botella', unidad_base: 'ml', contenido_base: 750 })
    expect(pendienteDe(val(750), b)).toBe('paquete')
    expect(textoPaquete(b, val(750))).toEqual({ titulo: '¿Son 750 botellas?', cuerpo: 'Cada botella es de 750 ml.', si: 'Sí, son 750 botellas' })
  })
  it('no aplica: unidad g (ya cuenta en gramos), base ud, contenido 1, o ya respondido', () => {
    expect(pidePaquete(val(22540), prod({ unidad: 'g', unidad_base: 'g', contenido_base: 1 }))).toBe(false)
    expect(pidePaquete(val(22540), prod({ unidad: 'paquete', unidad_base: 'ud', contenido_base: 12 }))).toBe(false)
    expect(pidePaquete(val(22540), QUESO)).toBe(true)
    expect(pidePaquete(val(22540, { gramos_confirmado: true }), QUESO)).toBe(false)
  })
  it('texto para «ud»: «unidad» (sirve para lata, frasco o paquete); al sumar, pregunta por lo sumado', () => {
    expect(textoPaquete(QUESO, val(22540))).toEqual({ titulo: '¿Son 22540 unidades?', cuerpo: 'Cada unidad es de 5 kg.', si: 'Sí, son 22540 unidades' })
    expect(textoPaquete(prod({ unidad: 'paquete', unidad_base: 'g', contenido_base: 640 }), val(700)).cuerpo).toBe('Cada paquete es de 640 g.')
    expect(textoPaquete(QUESO, val(1503, { de: { n: 1500, antes: val(3) } })))
      .toEqual({ titulo: '¿Sumaste 1500 unidades?', cuerpo: 'Cada unidad es de 5 kg. Ya había 3.', si: 'Sí, son 1503 unidades' })
  })
  it('«+ Sumar» después de confirmar: si el total cambia, vuelve a preguntar; si no cambia, queda confirmado', () => {
    const confirmado = val(6000, { gramos_confirmado: true })
    const sumado = sumarValores(confirmado, val(10))
    expect(sumado.cantidad).toBe(6010)
    expect(sumado.gramos_confirmado).toBe(false)
    expect(pendienteDe(sumado, QUESO)).toBe('paquete')
    expect(sumarValores(confirmado, val(0)).gramos_confirmado).toBe(true)
  })
  it('sin responder no viaja; respondido («Sí, son N») viaja con la confirmación', () => {
    const lugar: LugarConteo = { id: 'L', nombre: 'Heladera ficticia', orden: 1, envio: null, productos: [QUESO] }
    const base = { id: 'e', lugar, empleado_id: 'emp', tipo: 'completo' as const, enviado_en: '2026-12-21T14:00:00Z' }
    const sin = armarEnvio({ ...base, valores: { p: val(22540) } })
    expect(sin.ok).toBe(false)
    const con = armarEnvio({ ...base, valores: { p: val(22540, { gramos_confirmado: true }) } })
    expect(con.ok && con.envio.lineas[0]).toMatchObject({ cantidad: 22540, gramos_confirmado: true })
  })
})

describe('28-dic · «‹ Contar»: la duda es del número, no de la tecla', () => {
  const HONGO = prod({ unidad: 'paquete', unidad_base: 'g', contenido_base: 2268 })
  const BOLSA = prod({ unidad_base: 'g', contenido_base: 100 })
  const teclas = (t: Tecleo, ks: string) => [...ks].reduce((x, k) => k === '½' ? conFraccion(x, 0.5) : conTecla(x, (k === '<' ? 'borrar' : k) as Tecla), t)
  const contar = (p: ProductoConteo, n: string, medida: Medida | 'sola' = 'sola') => conMedida(teclas(conMedida(alAbrir(p, undefined), p, medida), n), p, null)
  const pend = (t: Tecleo, p: ProductoConteo) => [numeroQueSeVe(t, p).cantidad, pendienteDe(numeroQueSeVe(t, p), p)]
  it.each([['sin tocar', ''], ['coma', ','], ['coma repetida', ',,'], ['borrar y volver a poner', '<9'], ['borrar todo, borrar en vacío y volver', '<<<<<<<0,009'],
    ['cero a la izquierda', '00,009'], ['tope de decimales', '0,0095'], ['coma y tope', '0,009,7']])('20 → 0,009 · %s: sigue preguntando', (_, ks) => {
    expect(pend(teclas(contar(HONGO, '20'), ks), HONGO)).toEqual([0.009, 'paquete'])
  })
  it('otro número ya no tiene la duda, y elegir la medida la contesta aunque dé el mismo número', () => {
    expect(pend(teclas(contar(HONGO, '20'), '3'), HONGO)).toEqual([3, null])
    expect(pend(contar(HONGO, '20', 'g'), HONGO)).toEqual([0.009, null])
    const dudoso = numeroQueSeVe(contar(HONGO, '20'), HONGO)
    const corregir = alAbrir(HONGO, dudoso)
    expect(pend(teclas(corregir, '<'), HONGO)[0]).toBe(0)
    expect(pend(teclas(corregir, '0,009'), HONGO)).toEqual([0.009, 'paquete'])
    expect(pend(teclas(conMedida(corregir, HONGO, 'g'), '20'), HONGO)).toEqual([0.009, null])
  })
  it('después de «‹ Contar», 1500 y «Lo pesé» son los 1500, no lo de antes', () => {
    const t = conMedida(teclas(contar(BOLSA, '10'), '1500'), BOLSA, 'sola')
    expect(pend(t, BOLSA)).toEqual([15, null])
  })
})

describe('28-dic · lo pesado se convierte a paquetes', () => {
  const KILO = prod({ unidad_base: 'g', contenido_base: 1000 })
  const CUBETA = prod({ unidad: 'cubeta', unidad_base: 'ml', contenido_base: 20000 })
  it('en qué se puede decir', () => {
    expect(medidasDe(KILO)).toEqual(['g', 'kg'])
    expect(medidasDe(CUBETA)).toEqual(['ml', 'L'])
    expect(medidasDe(prod({ unidad: 'g', unidad_base: 'g', contenido_base: 1 }))).toEqual([])
    expect(medidasDe(prod({ unidad_base: 'ud', contenido_base: 24 }))).toEqual([])
    expect(medidasDe(prod({}))).toEqual([])
  })
  it('la medida se elige sola si hay una sola posible', () => {
    expect([1500, 100, 1.5, 9].map(n => medidaSola(n, KILO))).toEqual(['g', 'g', 'kg', 'kg'])
    expect([12.5, 4, 1500].map(n => medidaSola(n, CUBETA))).toEqual(['L', 'L', 'ml'])
  })
  // [número, y por paquete: «g» / «L» = la elige y no pregunta; «?» = pregunta con las dos]
  const cien = prod({ unidad_base: 'g', contenido_base: 100 })
  const HONGO = prod({ unidad: 'paquete', unidad_base: 'g', contenido_base: 2268 })
  it.each([
    [10, '?', '?', '?', '?', '?'], [20, 'g 0.2', '?', '?', '?', '?'], [50, 'g 0.5', '?', '?', '?', '?'], [80, 'g 0.8', '?', '?', '?', '?'],
    [150, 'g 1.5', 'g 0.15', 'g 0.066', 'g 0.03', 'ml 0.008'], [300, 'g 3', 'g 0.3', 'g 0.132', 'g 0.06', 'ml 0.015'],
    [1500, 'g 15', 'g 1.5', 'g 0.661', 'g 0.3', 'ml 0.075'],
    [1.5, '?', 'kg 1.5', 'kg 0.661', 'kg 0.3', 'L 0.075'], [12.5, '?', '?', 'kg 5.511', 'kg 2.5', 'L 0.625'],
  ] as const)('tabla: %d en 100 g, 1 kg, 2,268 kg, 5 kg y 20 L', (n, ...espera) => {
    expect([cien, KILO, HONGO, QUESO, CUBETA].map(p => {
      const medida = medidaSola(n, p)!
      const v = val(enPaquetes(n, medida, p), { de: { n, antes: null, medida, sola: true } })
      return pendienteDe(v, p) ? '?' : `${medida} ${v.cantidad}`
    })).toEqual(espera)
  })
  it('tres decimales; algo que hay nunca queda en 0; lo que no entra en la base, null', () => {
    expect(enPaquetes(1500, 'g', KILO)).toBe(1.5)
    expect(enPaquetes(1.5, 'kg', KILO)).toBe(1.5)
    expect(enPaquetes(235, 'g', prod({ unidad_base: 'g', contenido_base: 2268 }))).toBe(0.104)
    expect(enPaquetes(12.5, 'L', CUBETA)).toBe(0.625)
    expect(enPaquetes(5, 'ml', CUBETA)).toBe(0.001)
    expect(enPaquetes(0, 'g', KILO)).toBe(0)
    expect(enPaquetes(999999, 'kg', prod({ unidad_base: 'g', contenido_base: 56 }))).toBeNull()
  })
  const lee = (v: ValorLinea, p: ProductoConteo) => propuestasPeso(v, p).map(x => [x.texto, x.valor.cantidad, x.probable])
  it('propuesta del aviso: gramos; en una cubeta, litros; y el resultado ya no pregunta', () => {
    expect(lee(val(1500), KILO)).toEqual([['1500 g', 1.5, true]])
    const a = propuestasPeso(val(1500), KILO)[0]
    expect(a.valor.gramos_confirmado).toBe(false)      // «Ver conteos» no dice «¿paquetes? confirmó»
    expect(pendienteDe(a.valor, KILO)).toBeNull()
    expect(lee(val(12.5), CUBETA)).toEqual([['12,5 L', 0.625, true]])
    expect(lee(val(235), prod({ unidad_base: 'g', contenido_base: 2268 }))).toEqual([['235 g', 0.104, true]])
  })
  it('si ninguna lectura es creíble, se ofrecen sin destacar: 40 galones, 50 paquetes de 5 kg', () => {
    expect(lee(val(40), prod({ unidad: 'galon', unidad_base: 'ml', contenido_base: 3785 }))).toEqual([['40 ml', 0.011, false], ['40 L', 10.568, false]])
    expect(lee(val(50), QUESO)).toEqual([['50 g', 0.01, false], ['50 kg', 10, false]])
  })
  it('sumando: se convierte solo lo sumado (3 + 1500 g = 4,5, no 1,503)', () => {
    expect(lee(val(1503, { de: { n: 1500, antes: val(3) } }), KILO)).toEqual([['1500 g', 4.5, true]])
  })
  it('sin lectura que sirva no se propone nada: lo sumado era normal, o seguiría siendo imposible', () => {
    expect(propuestasPeso(val(6002, { de: { n: 2, antes: val(6000, { gramos_confirmado: true }) } }), KILO)).toEqual([])
    expect(propuestasPeso(val(500000), KILO)).toEqual([])
  })
  const pesado = (n: number, medida: 'g' | 'kg', p: ProductoConteo, sola = false) => val(enPaquetes(n, medida, p), { de: { n, antes: null, medida, sola } })
  it('adivinado y ambiguo: «¿20 gramos o 20 kilos?», las dos a un toque, ninguna destacada; al sumar también', () => {
    const v = pesado(20, 'g', HONGO, true)
    expect(textoPaquete(HONGO, v)).toEqual({ titulo: '¿20 gramos o 20 kilos?', cuerpo: 'Cada paquete es de 2,268 kg.', si: null })
    expect(lee(v, HONGO)).toEqual([['20 g', 0.009, false], ['20 kg', 8.818, false]])
    for (const x of propuestasPeso(v, HONGO)) expect(pendienteDe(x.valor, HONGO)).toBeNull()
    expect(lee(val(3.009, { de: { n: 20, antes: val(3), medida: 'g', sola: true } }), HONGO)).toEqual([['20 g', 3.009, false], ['20 kg', 11.818, false]])
  })
  it('90 + 20 de 1 kg: la pregunta y los botones dicen las dos; con 20 kilos, el total se pregunta después', () => {
    const v = val(90.02, { de: { n: 20, antes: val(90), medida: 'g', sola: true } })
    expect(textoPaquete(KILO, v).titulo).toBe('¿20 gramos o 20 kilos?')
    expect(lee(v, KILO)).toEqual([['20 g', 90.02, false], ['20 kg', 110, false]])
    const kilos = propuestasPeso(v, KILO)[1].valor
    expect(pendienteDe(kilos, KILO)).toBe('paquete')
    expect(textoPaquete(KILO, kilos)).toEqual({ titulo: '¿Sumaste 20 unidades?', cuerpo: 'Cada unidad es de 1 kg. Ya había 90.', si: 'Sí, son 110 unidades' })
    expect(lee(kilos, KILO)).toEqual([['20 g', 90.02, false]])
  })
  it('si la eligió la persona, no pregunta: ni 20 g ni 20 kilos', () => {
    expect(pendienteDe(pesado(20, 'g', HONGO), HONGO)).toBeNull()
    expect(pendienteDe(pesado(20, 'kg', HONGO), HONGO)).toBeNull()
  })
  it('salvo que dé imposible: 1,5 g de 1 kg pregunta por los kilos; 1500 kilos, por los gramos', () => {
    const v = pesado(1.5, 'g', KILO)
    expect(textoPaquete(KILO, v)).toEqual({ titulo: '¿Eran 1,5 kilos?', cuerpo: '1,5 g es muy poco: cada unidad es de 1 kg.', si: 'No, son 1,5 g' })
    expect(lee(v, KILO)).toEqual([['1,5 kg', 1.5, true]])
    expect(pendienteDe({ ...v, gramos_confirmado: true }, KILO)).toBeNull()
    expect(lee(pesado(1500, 'kg', KILO), KILO)).toEqual([['1500 g', 1.5, true]])
  })
  it('de dónde salió el número no viaja', () => {
    const lugar: LugarConteo = { id: 'L', nombre: 'Estante ficticio', orden: 1, envio: null, productos: [KILO] }
    const r = armarEnvio({ id: 'e', lugar, empleado_id: 'emp', tipo: 'parcial', enviado_en: '2026-12-28T14:00:00Z',
      valores: { p: val(1503, { gramos_confirmado: true, de: { n: 1500, antes: val(3) } }) } })
    expect(r.ok && Object.keys(r.envio.lineas[0]).sort()).toEqual(['cantidad', 'cerradas', 'fraccion', 'fuera_confirmado', 'gramos_confirmado', 'producto_id'])
  })
})
