// Mig 258: los días del personal armados desde promedios, el ranking por venta por persona y el contrato con la base.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { armarDiasPersonales, baldeDesdePromedios, reemplazarBalde } from './misDiasPromedios'
import { aggSalonero } from './ventasUtils'
import { rankingVentaPorPersona, diasEntre } from './miRendimientoUtils'
import { umbralMuestraChica } from './equipoV2'
import { COLUMNAS_MI_DIA, type MiDiaFila } from '../../shared/api/misDias'
import type { DiasMap, SaloneroDay } from '../../shared/types/ventas'

const fila = (o: Partial<MiDiaFila>): MiDiaFila => ({
  dia: '2030-02-04', pax: 0, icom: 0, ibeb: 0, salon_pax: null, salon_item: null, total_item: null, plato: null, bebida: null, prods: [], ...o,
})

describe('baldeDesdePromedios', () => {
  it('día con personas: la venta por persona, el ticket por ítem y los promedios vuelven iguales', () => {
    const b = baldeDesdePromedios(fila({ pax: 12, icom: 20, ibeb: 10, salon_pax: 15000, total_item: 6500, plato: 8000, bebida: 3000 }))
    expect(b.promPax).toBe(15000)
    expect(b.total / (b.iCom + b.iBeb)).toBe(6500)
    expect(b.promPlato).toBe(8000)
    expect(b.promBebida).toBe(3000)
    expect(b.bebPax).toBeCloseTo(10 / 12)
    expect(b.delivery).toBe(6500 * 30 - 15000 * 12)
  })

  it('día sin personas: la venta de salón sale del promedio por ítem', () => {
    const b = baldeDesdePromedios(fila({ pax: 0, icom: 2, ibeb: 4, salon_item: 1500, total_item: 3200, plato: 4500, bebida: 2500 }))
    expect(b.total - (b.delivery ?? 0)).toBe(1500 * 6)
    expect(b.promPax).toBe(0)
  })

  it('los productos llegan en unidades, sin montos', () => {
    const b = baldeDesdePromedios(fila({ prods: [['ROLL', 3, 3]] }))
    expect(b.prods).toEqual([['ROLL', 3, 0]])
  })
})

describe('armarDiasPersonales', () => {
  const filas = [
    fila({ dia: '2030-02-04', pax: 10, icom: 20, ibeb: 10, salon_pax: 20000, total_item: 7000, plato: 8000, bebida: 2000,
           prods: [['ROLL', 20, 3], ['CERVEZA', 10, 5]] }),
    fila({ dia: '2030-02-05', pax: 30, icom: 40, ibeb: 20, salon_pax: 10000, total_item: 5000, plato: 6000, bebida: 2000 }),
  ]
  it('un balde por día a nombre de la clave; venta por persona del período = la ponderada por personas', () => {
    const { dias, pm } = armarDiasPersonales(filas, 'PERSONA')
    expect(Object.keys(dias)).toEqual(['2030-02-04', '2030-02-05'])
    const a = aggSalonero('PERSONA', ['2030-02-04', '2030-02-05'], dias, pm)
    expect(a.promPax).toBeCloseTo((20000 * 10 + 10000 * 30) / 40)
    expect(a.pax).toBe(40)
    expect(pm['ROLL'].tipo).toBe('comida')
    expect(pm['CERVEZA'].tipo).toBe('bebida')
    expect(pm['ROLL'].clasificacion).toBe('Rolls')
  })

  it('«Ver como»: reemplaza solo el balde de esa persona y deja los demás', () => {
    const otro: SaloneroDay = { pax: 5, total: 50000, com: 0, beb: 0, iCom: 0, iBeb: 0, iva: 0, serv: 0, promPax: 10000,
      promPlato: 0, promBebida: 0, ratioCB: 0, ratioU: 0, bebPax: 0, prods: [] }
    const local: DiasMap = { '2030-02-04': { fileName: 'x', uploadedAt: 'x', saloneros: { PERSONA: { ...otro, total: 123456 }, OTRA: otro } } }
    const out = reemplazarBalde(local, 'PERSONA', armarDiasPersonales(filas, 'PERSONA').dias)
    expect((out['2030-02-04'].saloneros.PERSONA as SaloneroDay).total).toBe(7000 * 30)
    expect(out['2030-02-04'].saloneros.OTRA).toBe(otro)
    expect(out['2030-02-05'].saloneros.PERSONA).toBeTruthy()
  })
})

describe('rankingVentaPorPersona (misma regla que la 258)', () => {
  // Los mismos números que la batería SQL (caso 06): por venta sería 4.º de 5; por venta por persona, 2.º de 4.
  const aggs = [
    { nombre: 'E1', total: 240000, pax: 12, promPax: 20000 },
    { nombre: 'E2', total: 300000, pax: 10, promPax: 30000 },
    { nombre: 'E3', total: 300000, pax: 20, promPax: 15000 },
    { nombre: 'E4', total: 100000, pax: 10, promPax: 10000 },
    { nombre: 'E5', total: 400000, pax: 5,  promPax: 80000 },
  ]
  it('ordena por venta por persona entre quienes llegan a la muestra', () => {
    expect(rankingVentaPorPersona('E1', aggs, 10)).toEqual({ pos: 2, of: 4, muestraMin: 10 })
  })
  it('quien no llega a la muestra queda sin posición', () => {
    expect(rankingVentaPorPersona('E5', aggs, 10)).toEqual({ pos: null, of: null, muestraMin: 10 })
  })
  it('sin venta en el período, sin ranking', () => {
    expect(rankingVentaPorPersona('NADIE', aggs, 10)).toBeNull()
  })
  it('la muestra es la de «Equipo»: 30 personas, no más de 10 por día', () => {
    expect(umbralMuestraChica(diasEntre('2030-02-04', '2030-02-04'))).toBe(10)
    expect(umbralMuestraChica(diasEntre('2030-02-01', '2030-02-28'))).toBe(30)
    expect(diasEntre('2030-02-04', '2030-02-01')).toBe(1)
  })
})

describe('contrato con pos_mi_dias (mig 258)', () => {
  const sql = readFileSync(new URL('../../../supabase/migrations/258_mi_rendimiento_sin_total.sql', import.meta.url), 'utf8')
  const def = sql.slice(sql.indexOf('create function public.pos_mi_dias'), sql.indexOf('language plpgsql', sql.indexOf('create function public.pos_mi_dias')))
  const cols = [...def.slice(def.indexOf('returns table (')).matchAll(/^\s+(\w+)\s+(?:date|numeric|jsonb)/gm)].map(m => m[1])

  it('la base devuelve exactamente las columnas que lee la pantalla', () => {
    expect(cols).toEqual([...COLUMNAS_MI_DIA])
  })
  it('ninguna columna es un monto total (venta, total, neta, com, beb, delivery, salon)', () => {
    for (const c of cols) expect(c).not.toMatch(/^(total|venta|ventas|neta|com|beb|delivery|salon)$/)
  })
  it('el personal ya no lee facturas ni líneas (sin la rama de la 191)', () => {
    const tk = sql.slice(sql.indexOf('create or replace function public.pos_ventas_tickets_rango'), sql.indexOf('create or replace function public.pos_ventas_lineas'))
    const ln = sql.slice(sql.indexOf('create or replace function public.pos_ventas_lineas'), sql.indexOf('create function public.pos_mi_dias'))
    for (const f of [tk, ln]) expect(f).not.toMatch(/'salonero', 'barman'/)
  })
})
