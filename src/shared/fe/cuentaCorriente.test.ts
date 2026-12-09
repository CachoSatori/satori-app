// Cuenta corriente (PR 2): las palabras de la pantalla cubren la lista CERRADA de la mig 235 (si la base suma un motivo,
// esta prueba cae antes de que la pantalla muestre una clave cruda), los JSON se leen sin inventar números y B-1 se
// avisa. Datos ficticios.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  MOTIVOS_A_REVISAR, MOTIVOS_FUERA, MOTIVOS_SIN_CUENTA, avisosEstadoDeCuenta, nombreMes, parsearEstadoDeCuenta, parsearSaldos,
  textoCajaAnotado, textoFuera, textoMotivo, titularCuenta, veCuentaCorriente,
} from './cuentaCorriente'

const SQL = readFileSync(resolve(__dirname, '../../../supabase/migrations/235_cc_proveedor_cuenta.sql'), 'utf8')
const CLAVE = /\b[a-z]+(?:_[a-z]+)+\b/

describe('cuenta corriente · palabras', () => {
  it('cada motivo de «a revisar» de la 235 (pago_de_mas, nc_en_duda y la lista de dudas) tiene texto y qué hacer', () => {
    const dudas = /array_position\(array\[([^\]]+)\]/.exec(SQL)?.[1] ?? ''
    const claves = [...dudas.matchAll(/'([a-z_]+)'/g)].map(m => m[1])
    expect(claves.length).toBeGreaterThanOrEqual(10)
    for (const k of ['pago_de_mas', 'nc_en_duda', ...claves]) {
      expect(MOTIVOS_A_REVISAR[k], k).toBeTruthy()
      expect(MOTIVOS_A_REVISAR[k].texto, k).not.toMatch(CLAVE)
      expect(MOTIVOS_A_REVISAR[k].queHacer.length, k).toBeGreaterThan(20)
    }
  })
  it('cada motivo de «fuera de cuenta» que escribe _cc_movimientos tiene texto', () => {
    const cuerpo = SQL.slice(SQL.indexOf('create function public._cc_movimientos'), SQL.indexOf('create function public._cc_cuentas'))
    const lits = new Set([...cuerpo.matchAll(/(?:then|else) '([a-z_]+)'/g)].map(m => m[1]))
    const noSonMotivos = new Set(['debe', 'haber', 'firme', 'en_duda', 'ingreso', 'pago', 'devolucion', 'normal'])
    const motivos = [...lits].filter(x => !noSonMotivos.has(x) && x.includes('_') || ['reclasificada'].includes(x))
    expect(motivos).toContain('factura_anterior_corte')
    for (const k of motivos) {
      if (k === 'pago_mixto') continue   // es duda (no saca al pago): va en MOTIVOS_A_REVISAR
      expect(MOTIVOS_FUERA[k], k).toBeTruthy()
    }
  })
  it('«sin cuenta» de cc_proveedores_saldos: los cuatro motivos con texto', () => {
    for (const k of ['sin_cedula', 'proveedor_inactivo', 'servicio_banco', 'no_emite_fe']) expect(MOTIVOS_SIN_CUENTA[k], k).toBeTruthy()
  })
  it('pago_de_mas → «Se pagó más de lo facturado»; una clave desconocida nunca sale cruda', () => {
    expect(textoMotivo('pago_de_mas').texto).toBe('Se pagó más de lo facturado')
    expect(textoMotivo('algo_nuevo_x').texto).not.toMatch(CLAVE)
    expect(textoFuera('algo_nuevo_x')).not.toMatch(CLAVE)
  })
  it('ningún texto usa «usted» (pantalla interna, voseo)', () => {
    const todo = JSON.stringify([MOTIVOS_A_REVISAR, MOTIVOS_FUERA, MOTIVOS_SIN_CUENTA])
    expect(todo).not.toMatch(/\busted\b|\brevise\b|\bsuba\b|\bconfirme\b/i)
  })
  it('roles: solo owner y contador', () => {
    expect(['owner', 'contador'].every(veCuentaCorriente)).toBe(true)
    expect(['manager', 'cajero', 'salonero', '', null, undefined].some(veCuentaCorriente)).toBe(false)
  })
})

describe('cuenta corriente · lectura y avisos', () => {
  it('parsea sin inventar: un campo que falta da 0 o null, un estado raro cae en «a revisar» (nunca «confiable»)', () => {
    const s = parsearSaldos({ contadores: { confiables: '2' }, cuentas: [{ supplier_id: 's1', estado: 'raro', motivos: ['pago_de_mas', 7] }] })
    expect(s.contadores).toMatchObject({ confiables: 2, a_revisar: 0, sin_cuenta: 0 })
    expect(s.cuentas[0]).toMatchObject({ estado: 'a_revisar', motivos: ['pago_de_mas'], caja_anotado: null, moneda: 'CRC' })
    expect(parsearSaldos(null).cuentas).toEqual([])
    expect(parsearEstadoDeCuenta({}).cuenta).toBeNull()
  })
  it('B-1 (D-11): un pago que sale por la fecha de la foto se avisa, con la fecha del corte que manda la base', () => {
    const base = { fe_reclasificadas: 0, pago_factura_anterior_corte: 0, fe_con_pago_anterior_corte: 0, credito_origen_no_aprobado: 0 }
    expect(avisosEstadoDeCuenta(base)).toEqual([])
    const a = avisosEstadoDeCuenta({ ...base, pago_factura_anterior_corte: 1 }, '2026-11-01T06:00:00Z')
    expect(a).toHaveLength(1)
    expect(a[0].clave).toBe('pago_factura_anterior_corte')
    expect(a[0].texto).toMatch(/^1 pago no cuenta porque su foto dice que paga una factura de antes del corte \(1 Nov 2026\)/)
    expect(avisosEstadoDeCuenta({ ...base, pago_factura_anterior_corte: 2 })[0].texto).toMatch(/^2 pagos no cuentan/)
  })
  it('«Caja ya tiene anotado» dice que no se suma ni se resta; sin saldo vivo no se muestra', () => {
    expect(textoCajaAnotado(1500)).toMatch(/Caja ya tiene anotado ₡1\.500 .*no se suma ni se resta/)
    expect(textoCajaAnotado(0)).toBeNull()
    expect(textoCajaAnotado(null)).toBeNull()
  })
  it('titular: confiable → firme; a revisar → «hasta» neto', () => {
    const c = { proveedor: 'Proveedor ficticio', saldo: 0, firme: 1500, neto: 2600, moneda: 'CRC' }
    expect(titularCuenta({ ...c, estado: 'confiable' })).toBe('Proveedor ficticio te debe ₡1.500')
    expect(titularCuenta({ ...c, estado: 'a_revisar' })).toBe('Puede que Proveedor ficticio te deba hasta ₡2.600')
  })
  it('mes en palabras', () => {
    expect(nombreMes('2026-11-01')).toBe('noviembre 2026')
  })
})
