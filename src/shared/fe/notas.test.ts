import { describe, expect, it } from 'vitest'
import casosJson from './refEfecto.casos.json'
import { EFECTO_TEXTO, notaPorResolver, textoAvisoNotas, refEfecto, resumenNotasFactura, textoNota } from './notas'
import { leerAvisoNotas, leerSaldos } from '../api/feCruce'
import type { NotaUnida } from './cruce'

const nota = (o: Partial<NotaUnida>): NotaUnida => ({ id: 'n', tipo: 'nota_credito', total: 1000, efecto: 'devolucion', origen: 'auto',
  descontado: false, clave_fin: '0000000002', ...o })

describe('refEfecto (gemela de fe_ref_efecto)', () => {
  it('la tabla de casos compartida con la batería SQL', () => {
    for (const c of casosJson.casos) expect(refEfecto(c.version, c.codigo), c.id).toBe(c.esperado)
  })
  it('v4.3: 02 corrige TEXTO (sin efecto) y 03 corrige MONTO (ajuste); en v4.4 el 03 no existe', () => {
    expect(refEfecto('4.3', '02')).toBe('sin_efecto')
    expect(refEfecto('4.3', '03')).toBe('ajuste_precio')
    expect(refEfecto('4.4', '03')).toBe('por_decidir')
    expect(refEfecto('4.4', '02')).toBe('ajuste_precio')
  })
  it('sin código, sin versión o algo raro → por decidir / tabla 4.4', () => {
    expect(refEfecto(null, null)).toBe('por_decidir')
    expect(refEfecto(undefined, '06')).toBe('devolucion')
    expect(refEfecto('4.4', 'toString')).toBe('por_decidir')
  })
})

describe('textos de la pantalla', () => {
  it('resumen de la factura: cantidad, efecto, suma y total a pagar', () => {
    expect(resumenNotasFactura({ notas: [nota({ total: 10000 })], esperado: 20000, moneda: 'CRC' }))
      .toBe('Tiene 1 nota de crédito: devolución · ₡10.000 · Total a pagar ₡20.000')
    expect(resumenNotasFactura({ notas: [], esperado: 1, moneda: 'CRC' })).toBeNull()
    expect(resumenNotasFactura({ notas: [nota({ total: 500 }), nota({ id: 'b', total: 500, efecto: 'ajuste_precio' }),
                                         nota({ id: 'd', tipo: 'nota_debito', total: 300, efecto: 'debito' })], esperado: 9300, moneda: 'CRC' }))
      .toBe('Tiene 2 notas de crédito: devolución, cambio de precio · ₡1.000 · Tiene 1 nota de débito · ₡300 · Total a pagar ₡9.300')
  })
  it('la nota dice a qué factura corrige, y si se unió a mano', () => {
    const f = { id: 'f', clave_fin: '0000000001', consecutivo: '1', emisor_nombre: 'Proveedor A' }
    expect(textoNota({ factura_ref: f, nc_efecto: 'devolucion', nc_vinculo: 'unida', nc_origen: 'auto' })).toBe('Corrige la factura …0001 de Proveedor A: devolución')
    expect(textoNota({ factura_ref: f, nc_efecto: 'anula', nc_vinculo: 'unida', nc_origen: 'manual' })).toBe('Corrige la factura …0001 de Proveedor A: anula la factura (a mano)')
    expect(textoNota({ factura_ref: f, nc_efecto: null, nc_vinculo: 'otro_emisor', nc_origen: 'auto' })).toBe('Apunta a la factura …0001 de Proveedor A, pero no se une sola')
    expect(textoNota({ factura_ref: null, nc_efecto: null, nc_vinculo: 'sin_factura', nc_origen: 'auto' })).toBeNull()
  })
  it('notas por resolver: para revisar o sin su factura; nunca una factura', () => {
    expect(notaPorResolver({ tipo: 'nota_credito', estado: 'para_revisar', nc_vinculo: 'unida' })).toBe(true)
    expect(notaPorResolver({ tipo: 'nota_credito', estado: 'nota_sin_factura', nc_vinculo: 'sin_factura' })).toBe(true)
    expect(notaPorResolver({ tipo: 'nota_credito', estado: 'nota_espera_factura', nc_vinculo: 'espera_factura' })).toBe(false)
    expect(notaPorResolver({ tipo: 'factura', estado: 'para_revisar', nc_vinculo: null })).toBe(false)
  })
  it('cada efecto tiene texto', () => {
    for (const e of ['anula', 'devolucion', 'ajuste_precio', 'por_decidir', 'sustituye', 'sin_efecto', 'debito', 'excede'] as const) expect(EFECTO_TEXTO[e]).toBeTruthy()
  })
})

describe('lectores de la API (lo que no viene, null; nunca un saldo inventado)', () => {
  it('saldos a favor: solo los > 0, con la última NC no descontada', () => {
    const s = leerSaldos({ saldos: [
      { factura_id: 'f1', moneda: 'CRC', saldo: 4000, emisor_nombre: 'Proveedor A', notas: [
        { id: 'n0', tipo: 'nota_credito', descontado: true, clave_fin: '1' }, { id: 'n1', tipo: 'nota_credito', descontado: false, clave_fin: '2' }] },
      { factura_id: 'f2', saldo: 0 }, { factura_id: 'f3', saldo: 'x' }, { saldo: 5 }] })
    expect(s).toEqual([{ factura_id: 'f1', location_id: null, emisor_nombre: 'Proveedor A', consecutivo: null, clave_fin: null, moneda: 'CRC',
                         saldo: 4000, nota_id: 'n1', nota_clave_fin: '2' }])
    expect(leerSaldos(null)).toEqual([])
  })
  it('aviso de la Bandeja: null si no hay notas o viene roto', () => {
    expect(leerAvisoNotas(null)).toBeNull()
    expect(leerAvisoNotas({ total: 'x', esperado: 1 })).toBeNull()
    expect(leerAvisoNotas({ moneda: 'CRC', total: 30000, esperado: 20000, notas_credito: 1, notas_debito: 0, anulada: false }))
      .toEqual({ moneda: 'CRC', total: 30000, esperado: 20000, notas_credito: 1, notas_debito: 0, anulada: false })
  })
})

describe('aviso de la Bandeja (D10)', () => {
  it('con NC: el total a pagar; anulada lo dice; sin notas: nada', () => {
    expect(textoAvisoNotas({ moneda: 'CRC', total: 30000, esperado: 20000, notas_credito: 1, notas_debito: 0, anulada: false }))
      .toBe('Esta factura tiene una nota de crédito. Total a pagar: ₡20.000')
    expect(textoAvisoNotas({ moneda: 'CRC', total: 30000, esperado: 0, notas_credito: 2, notas_debito: 0, anulada: true }))
      .toBe('Esta factura tiene 2 notas de crédito que la anula. Total a pagar: ₡0')
    expect(textoAvisoNotas({ moneda: 'CRC', total: 10000, esperado: 11500, notas_credito: 0, notas_debito: 1, anulada: false }))
      .toBe('Esta factura tiene una nota de débito. Total a pagar: ₡11.500')
    expect(textoAvisoNotas(null)).toBeNull()
  })
})
