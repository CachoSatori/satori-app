// 287 · contenido del paquete, «¿Son N paquetes?» y «Lo pesé» (lógica pura). Datos ficticios.
import { describe, expect, it } from 'vitest'
import {
  PISO_PAQUETE, VACIO, enPaquetes, medidasDe, propuestaPeso, sumarValores, armarEnvio, contenidoTexto, parsearCatalogo, parsearProducto, pendienteDe, pidePaquete, textoPaquete,
  umbralPaquete, unidadTexto, type LugarConteo, type ProductoConteo, type ValorLinea,
} from './conteoLogica'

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
    ['paquete', 'g', 2268, 235], ['ud', 'g', 1000, 540], ['cubeta', 'ml', 20000, 12.5], ['ud', 'g', 1000, 100],
  ] as const)('28-dic: bajo un paquete pero imposible: %s de %s %d con %d pregunta', (unidad, unidad_base, contenido_base, n) => {
    expect(pendienteDe(val(n), prod({ unidad, unidad_base, contenido_base }))).toBe('paquete')
  })
  it.each([
    ['botella', 'ml', 330, 57], ['botella', 'ml', 350, 127], ['botella', 'ml', 350, 24], ['litro', 'ml', 1000, 10.5], ['ud', 'ml', 1000, 13],
    ['ud', 'ml', 750, 65], ['cubeta', 'ml', 17000, 4.6], ['ud', 'g', 5000, 8], ['ud', 'g', 70, 78], ['ud', 'ud', 1, 190], ['ud', 'g', 1000, 99],
  ] as const)('normal, no pregunta: %s de %s %d con %d', (unidad, unidad_base, contenido_base, n) => {
    expect(pendienteDe(val(n), prod({ unidad, unidad_base, contenido_base }))).toBeNull()
  })
  it('paquete chico: el piso de 100 manda (sobres de 10 g: 99 no pregunta, 100 sí)', () => {
    const sobre = prod({ unidad_base: 'g', contenido_base: 10 })
    expect(umbralPaquete(sobre)).toBe(PISO_PAQUETE)
    expect(pidePaquete(val(99), sobre)).toBe(false)
    expect(pidePaquete(val(100), sobre)).toBe(true)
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

describe('28-dic · lo pesado se convierte a paquetes', () => {
  const KILO = prod({ unidad_base: 'g', contenido_base: 1000 })
  const CUBETA = prod({ unidad: 'cubeta', unidad_base: 'ml', contenido_base: 20000 })
  it('en qué se puede decir; la primera es la propuesta', () => {
    expect(medidasDe(KILO)).toEqual(['g', 'kg'])
    expect(medidasDe(CUBETA)).toEqual(['L', 'ml'])
    expect(medidasDe(prod({ unidad: 'litro', unidad_base: 'ml', contenido_base: 1000 }))).toEqual(['ml'])
    expect(medidasDe(prod({ unidad: 'g', unidad_base: 'g', contenido_base: 1 }))).toEqual([])
    expect(medidasDe(prod({ unidad_base: 'ud', contenido_base: 24 }))).toEqual([])
    expect(medidasDe(prod({}))).toEqual([])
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
  it('propuesta del aviso: gramos; en una cubeta, litros; y el resultado ya no pregunta', () => {
    const a = propuestaPeso(val(1500), KILO)!
    expect(a).toMatchObject({ texto: '1500 g', valor: { cantidad: 1.5, gramos_confirmado: false } })   // «Ver conteos» no dice «¿paquetes? confirmó»
    expect(pendienteDe(a.valor, KILO)).toBeNull()
    expect(propuestaPeso(val(12.5), CUBETA)).toMatchObject({ texto: '12,5 L', valor: { cantidad: 0.625 } })
  })
  it('sumando: se convierte solo lo sumado (3 + 1500 g = 4,5, no 1,503)', () => {
    expect(propuestaPeso(val(1503, { de: { n: 1500, antes: val(3) } }), KILO)).toMatchObject({ texto: '1500 g', valor: { cantidad: 4.5 } })
  })
  it('sin lectura que sirva no se propone nada: lo sumado era normal, o seguiría siendo imposible', () => {
    expect(propuestaPeso(val(6002, { de: { n: 2, antes: val(6000, { gramos_confirmado: true }) } }), KILO)).toBeNull()
    expect(propuestaPeso(val(500000), KILO)).toBeNull()
  })
  it('de dónde salió el número no viaja', () => {
    const lugar: LugarConteo = { id: 'L', nombre: 'Estante ficticio', orden: 1, envio: null, productos: [KILO] }
    const r = armarEnvio({ id: 'e', lugar, empleado_id: 'emp', tipo: 'parcial', enviado_en: '2026-12-28T14:00:00Z',
      valores: { p: val(1503, { gramos_confirmado: true, de: { n: 1500, antes: val(3) } }) } })
    expect(r.ok && Object.keys(r.envio.lineas[0]).sort()).toEqual(['cantidad', 'cerradas', 'fraccion', 'fuera_confirmado', 'gramos_confirmado', 'producto_id'])
  })
})
