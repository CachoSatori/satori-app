// Mig 229 (ítem 42): lógica pura de editar, fusionar (freno de I17) y aceptar en lote con deshacer. Datos ficticios.
import { describe, expect, it } from 'vitest'
import {
  armarLote, cambiosDeEdicion, frenoDeVista, nuevoOp, parsearDeshacer, parsearLote, puedeEditar, textoDeshacer, textoLote,
} from './catalogo'
import type { ItemAceptar } from './porFactura'

const actual = { nombre: 'Alga ficticia COD-12', area: 'cocina', categoria: 'alimentos', inventariable: true }

describe('editar', () => {
  it('solo owner y contador (D6-bis: el manager solo completa vacíos)', () => {
    expect(['owner', 'contador', 'manager', 'cajero'].map(puedeEditar)).toEqual([true, true, false, false])
  })
  it('manda solo lo que cambió (null = no cambia) y normaliza espacios', () => {
    const r = cambiosDeEdicion(actual, { ...actual, nombre: '  Alga   ficticia ', inventariable: false }, ['Otro'])
    expect(r).toEqual({ cambios: { nombre: 'Alga ficticia', area: null, categoria: null, inventariable: false }, hay: true, error: null })
    expect(cambiosDeEdicion(actual, { ...actual, nombre: ' Alga ficticia COD-12 ' }, []).hay).toBe(false)
  })
  it('nombre repetido en el local (sin mayúsculas ni espacios de más), corto o largo: error', () => {
    expect(cambiosDeEdicion(actual, { ...actual, nombre: 'NORI  FICTICIO' }, ['Nori ficticio']).error).toContain('Ya hay un producto')
    expect(cambiosDeEdicion(actual, { ...actual, nombre: 'x' }, []).error).toContain('de 2 a 120')
    expect(cambiosDeEdicion(actual, { ...actual, nombre: 'x'.repeat(121) }, []).error).toContain('de 2 a 120')
    // cambiar solo mayúsculas del propio nombre no choca consigo mismo (la lista son los OTROS)
    expect(cambiosDeEdicion(actual, { ...actual, nombre: 'ALGA FICTICIA COD-12' }, ['Nori']).error).toBeNull()
  })
  it('área o categoría fuera de la lista: error', () => {
    expect(cambiosDeEdicion(actual, { ...actual, area: 'patio' }, []).error).toBe('Elegí el área.')
    expect(cambiosDeEdicion(actual, { ...actual, categoria: 'otra' }, []).error).toBe('Elegí la categoría.')
  })
})

describe('fusionar: freno de I17', () => {
  it('lee el motivo de la vista o null', () => {
    expect(frenoDeVista({ freno: ' tiene conteos vivos ' })).toBe('tiene conteos vivos')
    expect(frenoDeVista({ freno: null })).toBeNull()
    expect(frenoDeVista({})).toBeNull()
    expect(frenoDeVista(null)).toBeNull()
  })
})

const linea = (n: number, local = 'local-a') => ({ local, proveedor: '310100000901', codigo: `C-${n}`, cabys: null, detalle: `Producto ${n}`, unidad: 'kg' })
const item = (n: number, d: ItemAceptar['decision'], grupo = `g${n}`, local = 'local-a'): ItemAceptar => ({ grupo, numero_linea: n, linea: linea(n, local), decision: d })

describe('aceptar en lote', () => {
  it('arma UNA llamada con lo de pantalla: una línea por grupo, en orden, con su destino', () => {
    const r = armarLote([
      item(1, { tipo: 'producto', producto_id: 'pA', factor: 1000 }),
      item(2, { tipo: 'producto', producto_id: 'pA', factor: 1000 }, 'g1'),   // mismo grupo: una sola vez
      item(3, { tipo: 'cuenta', cuenta: 'servicios' }),
      item(4, { tipo: 'nuevo', nuevo: { nombre: ' Producto cuatro ', unidad: 'g', area: 'cocina', categoria: 'alimentos', cuenta: 'alimentos' }, factor: 1000 }),
    ])
    expect('error' in r).toBe(false)
    if ('error' in r) return
    expect(r.local).toBe('local-a')
    expect(r.items).toEqual([
      { linea: 1, proveedor: '310100000901', codigo: 'C-1', cabys: null, detalle: 'Producto 1', unidad: 'kg', destino: 'producto', producto_id: 'pA', factor: 1000 },
      { linea: 3, proveedor: '310100000901', codigo: 'C-3', cabys: null, detalle: 'Producto 3', unidad: 'kg', destino: 'cuenta', cuenta: 'servicios' },
      { linea: 4, proveedor: '310100000901', codigo: 'C-4', cabys: null, detalle: 'Producto 4', unidad: 'kg', destino: 'nuevo', factor: 1000,
        nuevo: { nombre: 'Producto cuatro', unidad: 'g', area: 'cocina', categoria: 'alimentos', cuenta: 'alimentos' } },
    ])
  })
  it('vacío o de dos locales: no se manda', () => {
    expect(armarLote([])).toEqual({ error: 'No hay líneas para aceptar.' })
    expect('error' in armarLote([item(1, { tipo: 'cuenta', cuenta: 'x' }), item(2, { tipo: 'cuenta', cuenta: 'x' }, 'g2', 'local-b')])).toBe(true)
  })
  it('más de 200 líneas: en partes', () => {
    const muchas = Array.from({ length: 201 }, (_, i) => item(i + 1, { tipo: 'cuenta', cuenta: 'x' }))
    expect(armarLote(muchas)).toEqual({ error: 'Son más de 200 líneas: aceptalas en partes.' })
  })
  it('lee el resultado y lo dice', () => {
    const r = parsearLote({ resultado: 'aceptado', id: 'l1', hechas: 3, ya_estaban: 1, creados: 1, reactivados: 0, a_confirmar: 2 })
    expect(r).toEqual({ resultado: 'aceptado', id: 'l1', hechas: 3, yaEstaban: 1, creados: 1, reactivados: 0, aConfirmar: 2 })
    expect(textoLote(r)).toBe('Listo: 3 asociada(s) en un solo paso. Las facturas siguientes del mismo proveedor entran solas. 1 artículo(s) nuevo(s). 2 compra(s) quedaron «a confirmar».')
    expect(textoLote(parsearLote({ resultado: 'sin_cambios', ya_estaban: 2 }))).toContain('no cambió nada')
  })
  it('el deshacer dice lo que NO tocó y por qué', () => {
    const r = parsearDeshacer({ resultado: 'deshecho', deshechas: 2, tocadas: [{ i: 1, linea: 4, motivo: 'cambio_despues' }, { i: 2, linea: null, motivo: 'articulo_inactivo' }],
                                desactivados: 1, quedan_activos: [{ id: 'p', motivo: 'tiene_asociaciones' }] })
    expect(r.tocadas).toEqual([{ linea: 4, motivo: 'cambio_despues' }, { linea: null, motivo: 'articulo_inactivo' }])
    expect(textoDeshacer(r)).toBe('Deshecho: 2 línea(s) volvieron a como estaban. No se tocaron: línea 4 (se cambió después), una línea (su asociación anterior apunta a un artículo inactivo); quedan como están ahora. 1 artículo(s) creado(s) por el lote quedaron inactivos. 1 artículo(s) creado(s) por el lote siguen activos porque otra asociación los usa.')
    expect(textoDeshacer(parsearDeshacer({ resultado: 'ya_estaba' }))).toBe('Ese lote ya estaba deshecho.')
  })
  it('el op es un uuid nuevo cada vez', () => {
    const a = nuevoOp()
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(nuevoOp()).not.toBe(a)
  })
})
