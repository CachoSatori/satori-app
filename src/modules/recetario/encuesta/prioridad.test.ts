// Mig 280 · prioridad por venta (pura). Nombres, códigos y montos ficticios.
import { describe, expect, it } from 'vitest'
import { emparejar, itemsPrioridad, resumenParejas, UMBRAL_PAREJA, ventaPorCodigo, type RecetaParaPareja } from './prioridad'
import type { VentasProductosRpc } from '../../../shared/api/posNdf'

const fila = (codigo: string | null, nombre: string, familia: number, montoCts: number) =>
  ({ codigo, nombre, familia, canal: 'salon', unidades: 1, montoCts, facturas: 1, categoria: 'comida', unidadesCero: 0 })

const RPC: Pick<VentasProductosRpc, 'productos' | 'catalogo' | 'netaCts'> = {
  productos: [
    fila('101', 'ROLL FICTICIO MANGO', 1, 50_000), fila('101', 'ROLL FICTICIO MANGO', 1, 10_000),
    fila('102', 'TRAGO FICTICIO AZUL', 2, 30_000),
    fila('103', 'COSA SIN FICHA', 1, 15_000),
    fila('104', 'CORTESIA FICTICIA', 6, 99_000),      // familia que no es venta
    fila(null, 'SIN CODIGO', 1, 5_000),
  ],
  catalogo: [{ codigo: '102', nombre: 'Trago ficticio azul', familia: 2, rinde: 1, vistoDesde: '2026-01-01', vistoHasta: '2026-12-01', categoria: 'bebida' }],
  netaCts: 120_000,
}
const RECETAS: RecetaParaPareja[] = [
  { id: 'r-roll', nombre: 'Roll ficticio mango', tipo: 'plato' },
  { id: 'r-trago', nombre: 'Trago ficticio azul', tipo: 'plato' },
  { id: 'r-salsa', nombre: 'Salsa ficticia mango', tipo: 'preparacion' },
  { id: 'r-vieja', nombre: 'Cosa sin ficha', tipo: 'plato', activa: false },
]

describe('prioridad por venta (280)', () => {
  it('venta por código: solo familias de venta, con código, de mayor a menor; nombre del catálogo', () => {
    const v = ventaPorCodigo(RPC)
    expect(v.codigos.map(c => [c.codigo, c.cts])).toEqual([['101', 60_000], ['102', 30_000], ['103', 15_000]])
    expect(v.codigos[1].nombre).toBe('Trago ficticio azul')
    expect(v.netaCts).toBe(120_000)
  })

  it('empareja con la similitud de sugerencias.ts; preparaciones e inactivas no entran', () => {
    const p = emparejar(ventaPorCodigo(RPC).codigos, RECETAS)
    expect(p.map(x => [x.codigo, x.recetaId])).toEqual([['101', 'r-roll'], ['102', 'r-trago'], ['103', null]])
  })

  it('por debajo del umbral no hay pareja', () => {
    const p = emparejar([{ codigo: '9', nombre: 'Roll otra cosa', cts: 1 }], [{ id: 'x', nombre: 'Roll ficticio mango largo', tipo: 'plato' }])
    expect(p[0].similitud).toBeLessThan(UMBRAL_PAREJA)
    expect(p[0].recetaId).toBeNull()
  })

  it('items: fracción por ficha (nunca montos), suma ≤ 1, varios códigos a la misma ficha se suman', () => {
    const p = emparejar([...ventaPorCodigo(RPC).codigos, { codigo: '105', nombre: 'Roll ficticio mango', cts: 6_000 }], RECETAS)
    const it = itemsPrioridad(p, 120_000)
    expect(it).toEqual([{ receta_id: 'r-roll', venta_pct: 0.55, codigos: 2 }, { receta_id: 'r-trago', venta_pct: 0.25, codigos: 1 }])
    expect(Object.keys(it[0]).sort()).toEqual(['codigos', 'receta_id', 'venta_pct'])
    expect(it.reduce((s, x) => s + x.venta_pct, 0)).toBeLessThanOrEqual(1)
    expect(itemsPrioridad(p, 0)).toEqual([])
  })

  it('redondea hacia abajo: tres tercios no pasan de 1', () => {
    const p = ['a', 'b', 'c'].map(c => ({ codigo: c, nombre: c, cts: 1, recetaId: 'r' + c, similitud: 1 }))
    expect(itemsPrioridad(p, 3).reduce((s, x) => s + x.venta_pct, 0)).toBeLessThanOrEqual(1)
  })

  it('resumen: códigos que hacen el 80 %, parte con ficha y sin pareja dentro del 80 %', () => {
    const p = emparejar(ventaPorCodigo(RPC).codigos, RECETAS)
    expect(resumenParejas(p, 120_000)).toEqual({ codigos80: 3, codigos: 3, conFichaPct: 75, sinPareja80: 1 })
  })
})
