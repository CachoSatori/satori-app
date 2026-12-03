// Mig 211 — lectura de fe_servicios y fe_gastos_por_cuenta sin inventar nada; textos de la confirmación (spec §5).
import { describe, expect, it } from 'vitest'
import { parsearGastos, parsearServicios, resumenEmisor, textoConfirmado } from './servicios'

describe('parsearServicios', () => {
  it('lee cada emisor; un estado desconocido es «por confirmar» (nunca confirmado); sin local o cédula se descarta', () => {
    const s = parsearServicios({ rol: 'owner', emisores: [
      { location_id: 'local-a', cedula: '310100000905', estado: 'confirmado', pago: 'banco', cuenta: 'servicios', facturas: '7', mixtas: 1,
        lineas: 8, divisiones: ['69', 1], otro_local: ['local-b'], cuenta_sugerida: 'servicios' },
      { location_id: 'local-a', cedula: '310100000906', estado: 'raro', pago: 'tarjeta' },
      { cedula: '310100000907' },
    ] })
    expect(s.emisores).toHaveLength(2)
    expect(s.emisores[0]).toMatchObject({ estado: 'confirmado', pago: 'banco', facturas: 7, mixtas: 1, divisiones: ['69'], otro_local: ['local-b'] })
    expect(s.emisores[1]).toMatchObject({ estado: 'por_confirmar', pago: null, facturas: 0, cuenta_sugerida: null })
  })
  it('basura → listas vacías', () => {
    expect(parsearServicios(null)).toEqual({ rol: null, emisores: [] })
  })
})

describe('parsearGastos', () => {
  it('origen desconocido → sin_cuenta; números como texto se leen', () => {
    const g = parsearGastos({ desde: '2026-11-01', hasta: '2026-11-30', total_crc: '1500.5', cuentas: [
      { cuenta: 'servicios', nombre: 'Servicios', origen: 'emisor', monto_crc: 1000, lineas: 2 },
      { cuenta: null, origen: 'otro', monto_crc: '500.5', lineas: 1 }] })
    expect(g.total_crc).toBe(1500.5)
    expect(g.cuentas[1]).toEqual({ cuenta: null, nombre: null, origen: 'sin_cuenta', monto_crc: 500.5, lineas: 1 })
  })
})

describe('parsearGastos · orígenes de la 212 y la 217', () => {
  it('heredada y gasto_emisor se conservan (antes caían en sin_cuenta)', () => {
    const g = parsearGastos({ cuentas: [{ cuenta: 'mantenimiento', origen: 'gasto_emisor', monto_crc: 3, lineas: 1 },
                                        { cuenta: 'limpieza', origen: 'heredada', monto_crc: -1, lineas: 1 }] })
    expect(g.cuentas.map(c => c.origen)).toEqual(['gasto_emisor', 'heredada'])
  })
})

describe('textos', () => {
  it('resumen y confirmación (spec §5)', () => {
    const e = parsearServicios({ emisores: [{ location_id: 'a', cedula: '310100000905', facturas: 7, mixtas: 2 }] }).emisores[0]
    expect(resumenEmisor(e)).toBe('7 facturas, todas de servicio · 2 mixtas')
    expect(textoConfirmado(true, 'banco', 7)).toBe('Listo: 7 factura(s) quedaron como servicio sin recepción.')
    expect(textoConfirmado(false, 'banco', 7)).toMatch(/siguen esperando recepción, como cualquier compra/)
    expect(textoConfirmado(true, 'caja', 3)).toMatch(/se paga por Caja/)
  })
})
