// Compras P1 (SPEC-bandeja-compras-ia §2.2, 2-dic): con «📊 Stock» en pausa, «Para hacer hoy» no manda a una pantalla
// en pausa: ni «sin stock» ni «stock bajo». El resto de los pendientes sigue igual.
import { describe, it, expect } from 'vitest'
import { calcularPendientes, fraseEstado, type SenalesInicio } from './pendientes'
import { modulosPara } from './modulos'
import { STOCK_EN_PAUSA } from '../pantallasPausa'

const BASE: SenalesInicio = {
  cashOpen: false, cashOpenHours: 0, tipOpen: false, tipOpenHours: 0, pendingCount: 0,
  invOutStock: 0, invLowStock: 0, sopsCount: 12, esLunes: false, diasSinCierre: 0, turnosViejos: 0,
}
const visibles = (role: string) => new Set(modulosPara(role).map(m => m.id))

describe('Para hacer hoy con Stock en pausa', () => {
  it('Stock está en pausa (spec §6 fila 1)', () => { expect(STOCK_EN_PAUSA).toBe(true) })

  it.each(['owner', 'manager', 'contador'])('%s: sin avisos de stock, aunque haya stock en cero o bajo', rol => {
    const p = calcularPendientes({ ...BASE, invOutStock: 3, invLowStock: 5 }, visibles(rol))
    expect(p.map(x => x.id)).toEqual([])
    expect(p.some(x => x.path.startsWith('/inventario'))).toBe(false)
    expect(fraseEstado(p)).toBe('Todo en orden.')
  })

  it('los demás pendientes siguen saliendo', () => {
    const p = calcularPendientes({ ...BASE, invOutStock: 2, pendingCount: 1 }, visibles('owner'))
    expect(p.map(x => x.id)).toEqual(['movimientos'])
  })
})
