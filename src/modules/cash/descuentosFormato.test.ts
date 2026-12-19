// Mig 284 · formato del aviso y del reporte de descuentos.
import { describe, it, expect } from 'vitest'
import { rangoMes, lineaDescuento } from './descuentosFormato'

describe('rangoMes', () => {
  it('mes pasado completo; mes en curso hasta hoy; febrero bisiesto', () => {
    expect(rangoMes('2026-11', '2026-12-18')).toEqual({ desde: '2026-11-01', hasta: '2026-11-30' })
    expect(rangoMes('2026-12', '2026-12-18')).toEqual({ desde: '2026-12-01', hasta: '2026-12-18' })
    expect(rangoMes('2028-02', '2028-12-01')).toEqual({ desde: '2028-02-01', hasta: '2028-02-29' })
  })
})

describe('lineaDescuento', () => {
  it('hora CR · mesa · % · tipo · monto', () => {
    expect(lineaDescuento({ ticket_id: 't', numero_factura: '1', jornada: '2026-12-18', hora: '2026-12-18T19:05:00Z', turno: 'manana',
      area: 'S', mesa: '9', total_crc: 9000, descuento_crc: 3000, pct: 30, banda: '30', tipo_probable: 'Empleado', registrado: false,
      registro: null, registro_id: null, registro_exacto: null })).toBe('13:05 · Área S · Mesa 9 · 30 % · Empleado · ₡3.000')
  })
})
