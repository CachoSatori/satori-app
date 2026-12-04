// Mig 224 (hallazgo 291): lógica pura de «Pasar a otro artículo y desactivar». Datos ficticios.
import { describe, expect, it } from 'vitest'
import type { CostoProducto } from './costos'
import {
  destinosPosibles, notaContenidoValida, notaDeshacerValida, parsearReasignaciones, parsearVista, puedeReasignar, textoContenido, textoReasignar,
} from './reasignar'

const c = (id: string, nombre: string, o: Partial<CostoProducto> = {}): CostoProducto => ({
  id, location_id: 'local-a', nombre, unidad: 'ud', area: 'cocina', categoria: 'alimentos', cuenta_pl: 'alimentos', activo: true,
  costo_manual: null, ultimo: null, ultimo_fecha: null, ultimo_proveedor: null, promedio_90: null, compras_90: 0, cantidad_30d: 0,
  referencia: null, fuente: null, sin_precio: true, ...o,
})

describe('reasignar · quién', () => {
  it('owner y contador sí; manager, cajero y vacío no (D-291-1)', () => {
    expect(['owner', 'contador', 'manager', 'cajero', ''].map(puedeReasignar)).toEqual([true, true, false, false, false])
  })
})

describe('reasignar · destinos posibles', () => {
  const origen = c('o', 'Alga nori X50')
  const cat = [origen, c('b', 'Alga nori'), c('z', 'Arroz'), c('i', 'Alga inactiva', { activo: false }),
    c('u', 'Alga en botella', { unidad: 'botella' }), c('l', 'Alga otro local', { location_id: 'local-b' })]
  it('solo activos, del mismo local, misma unidad y distintos del origen, por nombre', () => {
    expect(destinosPosibles(origen, cat).map(x => x.id)).toEqual(['b', 'z'])
  })
  it('cada filtro muerde: sin ninguno, aparecen los otros', () => {
    expect(destinosPosibles({ ...origen, unidad: 'botella' }, cat).map(x => x.id)).toEqual(['u'])
    expect(destinosPosibles({ ...origen, location_id: 'local-b' }, cat).map(x => x.id)).toEqual(['l'])
  })
})

describe('reasignar · vista y texto', () => {
  it('lee la vista de la base; números ausentes o basura no inventan nada', () => {
    expect(parsearVista({ reglas: 2, movimientos: '5', fotos_quedan: 0, referencia_origen: 1000, referencia_destino: null, lejos_x3: true }))
      .toEqual({ reglas: 2, movimientos: 5, fotosQuedan: 0, referenciaOrigen: 1000, referenciaDestino: null, lejosX3: true,
        contenidoOrigen: null, contenidoDestino: null, contenidoDistinto: false })
    expect(parsearVista(null)).toEqual({ reglas: 0, movimientos: 0, fotosQuedan: 0, referenciaOrigen: null, referenciaDestino: null, lejosX3: false,
      contenidoOrigen: null, contenidoDestino: null, contenidoDistinto: false })
    expect(parsearVista({ referencia_origen: 'x', lejos_x3: 'true' }).referenciaOrigen).toBeNull()
    expect(parsearVista({ lejos_x3: 'true' }).lejosX3).toBe(false)
  })
  it('dice cuántas asociaciones y compras pasan, que queda inactivo y que se deshace', () => {
    const t = textoReasignar('A', 'B', parsearVista({ reglas: 2, movimientos: 1 }))
    expect(t).toBe('Se pasan 2 asociaciones y 1 compra de «A» a «B», con el mismo factor. «A» queda inactivo (no se borra) y se puede deshacer.')
  })
  it('sin asociaciones: solo queda inactivo', () => {
    expect(textoReasignar('A', 'B', parsearVista({ reglas: 0 }))).toContain('no tiene asociaciones vigentes: solo queda inactivo')
  })
  it('avisa las fotos que quedan y los costos que se alejan ×3', () => {
    const t = textoReasignar('A', 'B', parsearVista({ reglas: 1, movimientos: 1, fotos_quedan: 1, lejos_x3: true }))
    expect(t).toContain('1 compra de foto queda en «A»')
    expect(t).toContain('se alejan más de 3 veces')
  })
})

describe('reasignar · contenido por unidad (D-291-4, hallazgo 322)', () => {
  const distinta = { reglas: 1, movimientos: 1, contenido_origen: { unidad_base: 'ml', contenido_base: 750 },
    contenido_destino: { unidad_base: 'ml', contenido_base: '1000' }, contenido_distinto: true }
  it('lee los dos contenidos y si son distintos; basura o faltante es null', () => {
    const v = parsearVista(distinta)
    expect([v.contenidoOrigen, v.contenidoDestino, v.contenidoDistinto]).toEqual([{ base: 'ml', contenido: 750 }, { base: 'ml', contenido: 1000 }, true])
    expect(parsearVista({ contenido_origen: { unidad_base: 'ml', contenido_base: 0 } }).contenidoOrigen).toBeNull()
    expect(parsearVista({ contenido_origen: { contenido_base: 750 } }).contenidoOrigen).toBeNull()
    expect(parsearVista({ contenido_origen: 'x', contenido_distinto: 'true' })).toMatchObject({ contenidoOrigen: null, contenidoDistinto: false })
  })
  it('el texto muestra los dos contenidos y pide confirmar con el porqué', () => {
    const t = textoReasignar('Vino A', 'Vino B', parsearVista(distinta))
    expect(t).toContain('Ojo: el contenido es distinto: «Vino A» trae 750 ml y «Vino B» trae 1000 ml.')
    expect(t).toContain('confirmalo y escribí por qué')
  })
  it('mismo contenido o uno sin contenido: el texto no lo menciona', () => {
    expect(textoReasignar('A', 'B', parsearVista({ ...distinta, contenido_distinto: false }))).not.toContain('contenido')
    expect(textoReasignar('A', 'B', parsearVista({ ...distinta, contenido_destino: null, contenido_distinto: false }))).not.toContain('contenido')
  })
  it('«750 ml»; la nota de pasar igual va de 3 a 500 (como la base)', () => {
    expect(textoContenido({ base: 'g', contenido: 750 })).toBe('750 g')
    expect(['', ' ok ', 'otra', 'x'.repeat(501)].map(notaContenidoValida)).toEqual([false, false, true, false])
  })
})

describe('reasignar · historial y nota', () => {
  it('lee las filas de la bitácora (asociaciones = reglas nuevas)', () => {
    expect(parsearReasignaciones([{ id: 'r', origen_id: 'o', destino_id: 'd', en: '2026-12-03T10:00:00Z', rol: 'owner', vigente: true,
      deshecho_en: null, reglas_nuevas: ['x', 'y'], nota: null }])).toEqual([{ id: 'r', origen_id: 'o', destino_id: 'd',
      en: '2026-12-03T10:00:00Z', rol: 'owner', vigente: true, deshecho_en: null, reglas: 2, nota: null }])
  })
  it('la nota del deshacer va de 3 a 500 caracteres (como la base)', () => {
    expect(['', '  ab ', 'abc', 'x'.repeat(500), 'x'.repeat(501)].map(notaDeshacerValida)).toEqual([false, false, true, true, false])
  })
})
