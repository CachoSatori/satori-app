// @vitest-environment happy-dom
// Encuesta de ubicación (269) · lógica pura: lista blanca, retomar a mitad, presentación, resumen y link. Datos ficticios.
import { beforeEach, describe, expect, it } from 'vitest'
import {
  areaDelLink, presentacionLista, guardarEstadoLocal, juntar, leerEstadoLocal, parsearEncuesta, parsearRespuesta, pideEncuesta, presentacion,
  primeroSinResponder, resumir, textoAvance, textoRespuesta, type EncuestaUbicacion,
} from './encuestaLogica'

const BASE = {
  local: 'local-ficticio', area: 'cocina',
  productos: [
    { id: 'p1', nombre: 'Harina ficticia', unidad: 'paquete', contenido: 1000, unidad_base: 'g', costo: 99, proveedor: 'X' },
    { id: 'p2', nombre: 'Salsa ficticia', unidad: 'botella', contenido: 750, unidad_base: 'ml' },
    { id: 'p3', nombre: 'Alga ficticia', unidad: 'g', contenido: null, unidad_base: null },
  ],
  lugares: [{ id: 'L1', nombre: 'Estante', area: 'barra' }, { id: 'LC', nombre: 'Cámara', area: 'cocina' }, { id: 'LX', nombre: 'Otro', area: 'salon' }],
  empleados: [{ id: 'e1', nombre: 'Ana F.' }, { id: 'e2', nombre: 'Caro F.' }],
  borrador: [{ producto_id: 'p1', area: 'cocina', lugares: ['LC'], no_se_usa: false, no_se: false, empleado_id: 'e2' },
             { producto_id: 'p9', area: null, lugares: [], no_se_usa: false, no_se: true, empleado_id: 'e2' }],
}
const enc = (): EncuestaUbicacion => parsearEncuesta(BASE)!

beforeEach(() => localStorage.clear())

describe('encuestaLogica', () => {
  it('lista blanca: del producto solo id, nombre, unidad y contenido; lugares de Barra y Cocina', () => {
    const e = enc()
    expect(Object.keys(e.productos[0]).sort()).toEqual(['contenido', 'id', 'nombre', 'presentaciones', 'unidad', 'unidadBase'])
    expect(e.lugares.map(l => l.id)).toEqual(['L1', 'LC'])
    expect(parsearEncuesta({ ...BASE, area: 'salon' })).toBeNull()
  })

  it('una sola respuesta: área con lugares, «no se usa» o «no sé»', () => {
    expect(parsearRespuesta({ area: 'barra', lugares: ['L1', 'L1'] })).toEqual({ tipo: 'lugar', area: 'barra', lugares: ['L1'] })
    expect(parsearRespuesta({ area: 'barra', lugares: [] })).toBeNull()
    expect(parsearRespuesta({ no_se: true })).toEqual({ tipo: 'no_se' })
    expect(parsearRespuesta({ tipo: 'no_se_usa' })).toEqual({ tipo: 'no_se_usa' })
  })

  it('retomar a mitad: junta la base con el aparato; lo sin subir manda; lo que ya no está en la lista se cae', () => {
    const local = { empleadoId: 'e1', respuestas: { p1: { tipo: 'no_se' as const }, p2: { tipo: 'no_se_usa' as const }, p8: { tipo: 'no_se' as const } }, sinSubir: ['p2', 'p8'] }
    const j = juntar(enc(), local)
    expect(j.respuestas).toEqual({ p1: { tipo: 'lugar', area: 'cocina', lugares: ['LC'] }, p2: { tipo: 'no_se_usa' } })
    expect(j.sinSubir).toEqual(['p2'])
    expect(j.empleadoId).toBe('e1')
    expect(primeroSinResponder(enc().productos, j.respuestas)).toBe(2)
  })

  it('sin nada en el aparato, quien responde sale del borrador de la base', () => {
    expect(juntar(enc(), null).empleadoId).toBe('e2')
    expect(juntar({ ...enc(), empleados: [] }, null).empleadoId).toBeNull()
  })

  it('todo respondido → el resumen (posición = total)', () => {
    const r = { p1: { tipo: 'no_se' as const }, p2: { tipo: 'no_se' as const }, p3: { tipo: 'no_se_usa' as const } }
    expect(primeroSinResponder(enc().productos, r)).toBe(3)
    expect(resumir(enc().productos, r)).toEqual({ ubicados: 0, noSeUsa: 1, noSe: 2, sinResponder: 0 })
  })

  it('el borrador del aparato se guarda y se vuelve a leer (con la lista blanca)', () => {
    guardarEstadoLocal('local-ficticio', 'cocina', { empleadoId: 'e1', respuestas: { p1: { tipo: 'no_se' } }, sinSubir: ['p1', 'p7'] })
    expect(leerEstadoLocal('local-ficticio', 'cocina')).toEqual({ empleadoId: 'e1', respuestas: { p1: { tipo: 'no_se' } }, sinSubir: ['p1'] })
    expect(leerEstadoLocal('local-ficticio', 'barra')).toBeNull()
  })

  it('presentación, avance y texto de la respuesta', () => {
    const [p1, p2, p3] = enc().productos
    expect(presentacion(p1)).toBe('paquete · 1000 g')
    expect(presentacion(p2)).toBe('botella · 750 ml')
    expect(presentacion(p3)).toBe('gramos')
    expect(textoAvance(11, 40)).toBe('12 de 40')
    expect(textoRespuesta({ tipo: 'lugar', area: 'barra', lugares: ['L1'] }, enc().lugares)).toBe('Barra · Estante')
    expect(textoRespuesta(undefined, [])).toBe('Sin responder')
  })

  it('link directo: #encuesta y #encuesta-cocina', () => {
    expect(pideEncuesta('#encuesta')).toBe(true)
    expect(pideEncuesta('#encuesta-cocina')).toBe(true)
    expect(pideEncuesta('#otra')).toBe(false)
    expect(areaDelLink('#encuesta-cocina')).toBe('cocina')
    expect(areaDelLink('#encuesta')).toBeNull()
  })

  it('presentación: lista de opciones, «Otra» con texto, y desde el borrador de la base', () => {
    const conf = { presentaciones: ['Paquete 5 kg', 'Pieza 10 kg'] }
    expect(presentacionLista(conf, null)).toBe(false)
    expect(presentacionLista(conf, { texto: 'Pieza 10 kg', otra: false })).toBe(true)
    expect(presentacionLista(conf, { texto: 'Caja 2 kg', otra: false })).toBe(false)
    expect(presentacionLista(conf, { texto: '  ', otra: true })).toBe(false)
    expect(presentacionLista(conf, { texto: 'Bolsa', otra: true })).toBe(true)
    expect(presentacionLista({ presentaciones: null }, null)).toBe(true)
    expect(presentacionLista({ presentaciones: null }, { texto: 'x', otra: false })).toBe(false)
    expect(parsearRespuesta({ area: 'cocina', lugares: ['LC'], presentacion: 'Pieza 10 kg', presentacion_otra: false }))
      .toEqual({ tipo: 'lugar', area: 'cocina', lugares: ['LC'], presentacion: { texto: 'Pieza 10 kg', otra: false } })
    const e = parsearEncuesta({ ...BASE, productos: [{ id: 'p1', nombre: 'Carne ficticia', unidad: 'ud', presentaciones: ['A', 'B'] }] })!
    expect(e.productos[0].presentaciones).toEqual(['A', 'B'])
    expect(enc().productos[0].presentaciones).toBeNull()
  })
})
