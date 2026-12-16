// «Lugares y orden» (270) · lógica pura: leer la respuesta, el link directo y el conteo a medias en el aparato.
import { describe, expect, it } from 'vitest'
import { areaDelLinkLugares, ayer, lugaresAMedias, parsearLugares, pideLugares, type LecturaAparato } from './lugaresLogica'
import type { ItemCola } from './colaConteo'

const item = (lugar: string, local = 'local-ficticio'): ItemCola => ({
  id: `i-${lugar}`, modo: 'aparato', local, area: 'barra', fecha_catalogo: '2026-12-14', creado_en: 'x', intentos: 0, estado: 'pendiente',
  envio: { id: `e-${lugar}`, lugar_id: lugar, empleado_id: 'e1', tipo: 'parcial', enviado_en: '2026-12-14T13:00:00Z', lineas: [] },
})
const lectura = (cola: ItemCola[], borradores: Record<string, unknown>): LecturaAparato => ({
  cola, claves: Object.keys(borradores), leer: k => (k in borradores ? JSON.stringify(borradores[k]) : null),
})

describe('lugaresLogica', () => {
  it('parsearLugares: lista blanca y descarta lo ilegible', () => {
    const r = parsearLugares({ local: 'l', area: 'cocina', lugares: [
      { id: 'L1', nombre: 'Cámara', orden: 2, conteo_abierto: true, productos: [{ id: 'p1', nombre: 'Arroz', unidad: 'kg', orden: 1, contado: true, costo: 99 }, { nombre: 'sin id' }] },
      { nombre: 'sin id' }] })
    expect(r).toEqual({ local: 'l', area: 'cocina', lugares: [{ id: 'L1', nombre: 'Cámara', orden: 2, conteoAbierto: true,
      productos: [{ id: 'p1', nombre: 'Arroz', unidad: 'kg', contado: true }] }] })
    expect(parsearLugares({ local: 'l', area: 'bodega', lugares: [] })).toBeNull()
    expect(parsearLugares(null)).toBeNull()
  })

  it('link directo: #lugares y #lugares-<área>', () => {
    expect(pideLugares('#lugares')).toBe(true)
    expect(pideLugares('#lugares-cocina')).toBe(true)
    expect(pideLugares('#encuesta')).toBe(false)
    expect(areaDelLinkLugares('#lugares/Barra')).toBe('barra')
    expect(areaDelLinkLugares('#lugares')).toBeNull()
  })

  it('ayer: cruza el mes', () => {
    expect(ayer('2026-12-01')).toBe('2026-11-30')
    expect(ayer('2026-12-15')).toBe('2026-12-14')
  })

  it('a medias: la cola del local y los borradores con algo tecleado de una fecha que todavía se envía', () => {
    const a = lectura([item('L1'), item('LX', 'otro-local')], {
      'inv.conteo.borrador:aparato:local-ficticio:L2:2026-12-14': { valores: { p1: { cantidad: 3 } } },
      'inv.conteo.borrador:aparato:local-ficticio:L3:2026-12-14': { valores: { p1: { cantidad: null } } },   // nada tecleado
      'inv.conteo.borrador:aparato:local-ficticio:L4:2026-12-07': { valores: { p1: { cantidad: 2 } } },     // fecha cerrada
      'inv.conteo.borrador:sesion:local-ficticio:L5:2026-12-14': { valores: { p1: { cantidad: 2 } } },      // otra app
      'inv.conteo.borrador:aparato:local-ficticio:L6:2026-12-14': 'ilegible',
    })
    expect([...lugaresAMedias('local-ficticio', a, '2026-12-14')].sort()).toEqual(['L1', 'L2'])
  })
})
