// Mig 337 · Lo que no se mide en «Consumo» y las marcas de «Stock». Datos e ids ficticios.
import { describe, expect, it } from 'vitest'
import { marcasGasta, parsearNoTocaba, parsearSeGasta, periodoDeMes, proximoDia1, textoNoTocaba, type FilaGasta } from './aparteLogica'
import { parsearConsumo, textoCobertura } from './consumoLogica'
import { diaCorto } from './frecuenciaLogica'
import { estadoStock, parsearStock, textoMensual } from './revisionLogica'

const n = (x: number) => String(x)
const marcas = (f: Partial<FilaGasta>) => marcasGasta({ producto_id: 'a', nombre: 'A', unidad: 'kg', comprado: 1, compradoCrc: 1, compartido: false, comprasAConfirmar: 0, cambio: null, ajuste: null, ajusteCrc: null,
  comprasSinCosto: 0, llegoPorFoto: 0, llegoSinConfirmar: 0, ...f }, n, diaCorto, '2026-12-28', '2027-01-01')
const f = (fecha: string, sirven = 1) => ({ fecha, lugares: 1, sirven })

describe('aparteLogica', () => {
  it('una base sin la 337, o sin reglas, no inventa los renglones', () => {
    const c = parsearConsumo({ productos: [] })
    expect([c.seGasta, c.noTocaba, parsearSeGasta({ productos: 3 }), parsearNoTocaba(null)]).toEqual([null, null, null, null])
    expect(textoCobertura(c.cobertura)).not.toMatch(/tocaba/)
  })
  it('lo que no se sabe queda en null, nunca 0', () => {
    const g = parsearSeGasta({ detalle: [{ producto_id: 'a', comprado: null, comprado_crc: null, cambio: 'raro', ajuste: null }] })!
    expect(g.detalle[0]).toMatchObject({ comprado: null, compradoCrc: null, cambio: null, ajuste: null })
    expect([g.cambioCrc, g.compartidos.compradoCrc]).toEqual([null, null])
  })
  it('dice qué pasó con el que cambió en el medio', () => {
    expect(marcas({ cambio: 'dejo', ajuste: 9 })).toEqual(['dejó de contarse en este período: el 28-dic había 9, que también se da por gastado (va aparte)'])
    expect(marcas({ cambio: 'dejo' })[0]).toMatch(/el 28-dic no tiene número, así que no se sabe cuánto había/)
    expect(marcas({ cambio: 'empezo', ajuste: -3 })).toEqual(['empezó a contarse: el 1-ene quedaban 3, que se restan (van aparte)'])
    expect(marcas({ cambio: 'empezo' })[0]).toMatch(/su primer número es el próximo día 1/)
    expect(marcas({})).toEqual([])
  })
  it('no tocaba: muestra el número si lo contaron igual, y lo comprado', () => {
    const x = { ...parsearNoTocaba({ detalle: [{ producto_id: 'a', habia: 0, quedo: null, comprado: 5 }] })!.detalle[0] }
    expect(textoNoTocaba(x, n, diaCorto, '2026-12-28', '2027-01-01')).toBe('el 28-dic había 0 · compró 5')
    expect(textoNoTocaba({ ...x, habia: null, comprado: null }, n, diaCorto, null, '2027-01-01')).toBe('compró —')
  })
  it('el mes: los dos últimos días 1 con conteo que sirve, sin pasarse de la fecha que se mira', () => {
    const fechas = [f('2027-01-04'), f('2027-01-01'), f('2026-12-28'), f('2026-12-01'), f('2026-11-01')]
    expect(periodoDeMes(fechas, '2027-01-04')).toEqual({ desde: '2026-12-01', hasta: '2027-01-01' })
    expect(periodoDeMes(fechas, '2026-12-28')).toEqual({ desde: '2026-11-01', hasta: '2026-12-01' })
    expect(periodoDeMes([f('2027-01-01'), f('2026-12-01', 0), f('2026-11-30')], '2027-01-01')).toBeNull()
  })
  it('el próximo día 1, también en diciembre y si hoy es día 1 sin contar', () => {
    expect([proximoDia1('2026-12-28'), proximoDia1('2027-01-01'), proximoDia1('2027-01-01', false), proximoDia1('2027-01-02', false)]).toEqual(['2027-01-01', '2027-02-01', '2027-01-01', '2027-02-01'])
  })
  it('stock: «no se cuenta» gana a cualquier otro estado; un mensual dice de cuándo es su número', () => {
    const s = parsearStock({ productos: [{ producto_id: 'a', no_se_cuenta: true, sin_total: true, compartido: true, stock: null }, { producto_id: 'b', frecuencia: 'mensual', ancla: '2027-01-01', conteo: 4, stock: 9 },
      { producto_id: 'c', frecuencia: 'mensual', ancla: null, sin_total: true, stock: null }, { producto_id: 'd', ancla: '2027-01-04', stock: 0 }] }).productos
    expect(s.map(estadoStock)).toEqual(['no_se_cuenta', 'anclado', 'sin_total', 'anclado'])
    expect(s.map(x => textoMensual(x, '2027-01-12'))).toEqual([null, 'una vez al mes: contado el 1-ene', 'una vez al mes: sin contar, toca el 1-feb', null])
  })
})
