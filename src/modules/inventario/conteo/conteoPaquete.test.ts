// 287 · contenido del paquete y «¿Contaste en gramos?» (lógica pura). Datos ficticios.
import { describe, expect, it } from 'vitest'
import {
  PISO_PAQUETE, VACIO, sumarValores, armarEnvio, contenidoTexto, parsearCatalogo, parsearProducto, pendienteDe, pidePaquete, textoPaquete,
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

describe('287 · aviso «¿Contaste en gramos?»', () => {
  it('el caso del 14-dic: 22 540 en un paquete de 5 kg pregunta; 4,508 no', () => {
    expect(pendienteDe(val(22540), QUESO)).toBe('paquete')
    expect(pendienteDe(val(4.508), QUESO)).toBeNull()
  })
  it('umbral = el contenido de UN paquete (5000 pregunta, 4999 no)', () => {
    expect(pidePaquete(val(5000), QUESO)).toBe(true)
    expect(pidePaquete(val(4999), QUESO)).toBe(false)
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
    expect(textoPaquete(b, 750)).toEqual({ titulo: '¿Contaste en mililitros?',
      cuerpo: 'Este producto se cuenta por botella de 750 ml. Poné cuántas botellas hay.', si: 'Sí, son 750 botellas' })
  })
  it('no aplica: unidad g (ya cuenta en gramos), base ud, contenido 1, o ya respondido', () => {
    expect(pidePaquete(val(22540), prod({ unidad: 'g', unidad_base: 'g', contenido_base: 1 }))).toBe(false)
    expect(pidePaquete(val(22540), prod({ unidad: 'paquete', unidad_base: 'ud', contenido_base: 12 }))).toBe(false)
    expect(pidePaquete(val(22540), QUESO)).toBe(true)
    expect(pidePaquete(val(22540, { gramos_confirmado: true }), QUESO)).toBe(false)
  })
  it('texto del aviso para «ud»: neutro («cada ud es de …», sirve para lata, unidad o paquete)', () => {
    expect(textoPaquete(QUESO, 22540)).toEqual({ titulo: '¿Contaste en gramos?',
      cuerpo: 'Este producto se cuenta por unidad: cada ud es de 5 kg. Poné cuántas unidades hay.', si: 'Sí, son 22540 ud' })
    const lata = prod({ nombre: 'Soda ficticia', unidad: 'ud', unidad_base: 'ml', contenido_base: 350 })
    expect(textoPaquete(lata, 1).cuerpo).toBe('Este producto se cuenta por unidad: cada ud es de 350 ml. Poné cuántas unidades hay.')
    expect(textoPaquete(lata, 1).cuerpo).not.toContain('paquete')
    expect(textoPaquete(prod({ unidad: 'paquete', unidad_base: 'g', contenido_base: 640 }), 700).cuerpo)
      .toBe('Este producto se cuenta por paquete de 640 g. Poné cuántos paquetes hay.')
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
