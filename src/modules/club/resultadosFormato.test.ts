// Mejora 2 (24-dic) · Club → Resultados: la frase, los orígenes y lo que todavía no se mide. Datos inventados.
import { describe, it, expect } from 'vitest'
import {
  avisoCanjes, contraAnterior, costoPor100, descuentosSinRegistrar, faltaContar, frase, fraseTxt, lineaSocios, mesPalabra, mesVacio,
  mesesParaElegir, origenes, posAtrasado, salud, traida,
} from './resultadosFormato'
import { reporteDePrueba, reporteVacio } from './reporteFixture.test-util'
import { mesasDePrueba, tableroDePrueba, tableroVacio } from './tableroFixture.test-util'
import type { ReporteMes, TableroMes } from '../../shared/api/club'
import type { ResumenBanda } from '../../shared/api/descuentos'

const HOY = '2026-12'
const MESAS = mesasDePrueba({ anfitriones: { facturas: 12, personas: 40, venta_crc: 700_000 }, equipo: { facturas: 3, personas: 9, venta_crc: 180_000 },
  socios: { facturas: 5, personas: 22, venta_crc: 300_000 } }, { mesas: 3, personas: 7 })
/** Un mes normal de la app. La plata de `plata` y la de `mesas` son la misma, como en la base. */
function tablero(over: Partial<TableroMes['plata']> = {}, mesas = MESAS): TableroMes {
  const t = tableroDePrueba({ mes: '2026-12', local: 'local-a', mesas })
  t.plata = { ...t.plata, venta_respaldada_crc: mesas.venta_crc, facturas_club: mesas.facturas, tasa_efectiva_pct: 11.4, canjes: 1, canjes_crc: 1000, ...over }
  t.regalia = { facturas: 1, crc: 1000, en_canjes_crc: 1000 }
  t.pasivo = { ...t.pasivo, emitidos: { personas: 40, creditos: 6.7, crc: 120_000 } }
  return t
}
const banda = (b: ResumenBanda['banda'], tickets: number, sin_registrar: number): ResumenBanda => ({ banda: b, tickets, sin_registrar, descuento_crc: 0, descuento_sin_registrar_crc: 0 })
const NINGUNA = mesasDePrueba({}, { mesas: 3, personas: 7 })
const kpis = (r: ReporteMes, over: Partial<ReporteMes['kpis']>): ReporteMes => ({ ...r, kpis: { ...r.kpis, ...over } })

describe('la frase', () => {
  it('habla solo de la gente traída (anfitriones y equipo): su gente y su plata, de las mismas mesas; sin los socios', () => {
    expect(traida(MESAS)).toEqual({ facturas: 15, personas: 49, venta_crc: 880_000 })
    expect(reporteDePrueba().kpis.personas).toBe(64)   // otra cuenta: la anotada por la caja
    expect(fraseTxt(frase(reporteDePrueba(), tablero(), HOY))).toBe('En diciembre, anfitriones y equipo trajeron 49 personas, que dejaron ₡880.000 después de descuentos.')
  })
  it('más socios no la inflan: cambia la segunda línea, no la frase', () => {
    const mas = mesasDePrueba({ ...MESAS.por_origen, socios: { facturas: 50, personas: 200, venta_crc: 5_000_000 } }, MESAS.sin_medir)
    expect(fraseTxt(frase(reporteDePrueba(), tablero({}, mas), HOY))).toBe(fraseTxt(frase(reporteDePrueba(), tablero(), HOY)))
    expect(lineaSocios(tablero({}, mas))).toBe('Aparte, los socios y quienes vinieron con ellos: 200 personas y ₡5.000.000.')
  })
  it('dice «después de descuentos» y no «premios»: los créditos ganados no están restados, ni el costo se resta otra vez', () => {
    const txt = fraseTxt(frase(reporteDePrueba(), tablero({ costo_total_crc: 134_520 }), HOY))
    expect(txt).not.toMatch(/premio/)
    expect(txt).toContain('₡880.000')
  })
  it('la segunda línea: los socios, y quien vino a usar créditos si hubo; sin ninguno, no sale', () => {
    expect(lineaSocios(tablero())).toBe('Aparte, los socios y quienes vinieron con ellos: 22 personas y ₡300.000.')
    const canje = mesasDePrueba({ ...MESAS.por_origen, canjes: { facturas: 1, personas: 1, venta_crc: 0 } })
    expect(lineaSocios(tablero({}, canje))).toBe('Aparte, los socios y quienes vinieron con ellos: 22 personas y ₡300.000; quienes vinieron a usar créditos: 1 persona y ₡0.')
    expect(lineaSocios(tablero({}, mesasDePrueba({ anfitriones: MESAS.por_origen.anfitriones })))).toBeNull()
    expect(lineaSocios(null)).toBeNull()
  })
  it('sin ninguna mesa cruzada NO dice «dejaron ₡0» ni «trajeron»: dice lo que anotó la caja y que la plata no se puede medir', () => {
    const soloSocios = mesasDePrueba({ socios: MESAS.por_origen.socios }, { mesas: 3, personas: 7 })
    for (const m of [NINGUNA, soloSocios]) {
      expect(fraseTxt(frase(reporteDePrueba(), tablero({}, m), HOY)))
        .toBe('En diciembre la caja anotó 64 personas con tarjeta o cupón. La plata todavía no se puede medir: ninguna de esas mesas tiene su factura cerrada.')
    }
  })
  it('local sin facturas del PoS, una sola persona, nadie, y la plata sin leer', () => {
    expect(fraseTxt(frase(reporteDePrueba(), { ...tablero(), pos_sin_datos: true }, HOY))).toContain('el PoS no tiene facturas de este local en el mes')
    expect(fraseTxt(frase(kpis(reporteDePrueba(), { personas: 1 }), null, HOY))).toBe('En diciembre la caja anotó 1 persona con tarjeta o cupón.')
    expect(fraseTxt(frase(reporteVacio(), null, HOY))).toBe('En diciembre nadie llegó con tarjeta o cupón.')
    expect(fraseTxt(frase(reporteVacio(), tablero({}, mesasDePrueba({ socios: MESAS.por_origen.socios })), HOY))).toBe('En diciembre nadie llegó con tarjeta o cupón.')
    const una = mesasDePrueba({ equipo: { facturas: 1, personas: 1, venta_crc: 9000 } })
    expect(fraseTxt(frase(reporteVacio(), tablero({}, una), HOY))).toBe('En diciembre, anfitriones y equipo trajeron 1 persona, que dejó ₡9.000 después de descuentos.')
  })
  it('no promete gente «nueva» ni que no habría venido', () => {
    expect(fraseTxt(frase(reporteDePrueba(), tablero(), HOY))).not.toMatch(/nuev|sin el Club/i)
  })
  it('un mes de otro año lleva el año', () => {
    expect(mesPalabra('2025-12', HOY)).toBe('diciembre de 2025')
    expect(mesPalabra('2026-11', HOY)).toBe('noviembre')
  })
})

describe('de dónde vino la gente y cuánto dejó', () => {
  it('cada origen con su gente y su plata; suman todo el Club', () => {
    const o = origenes(MESAS)
    expect(o.map(x => [x.clave, x.personas, x.venta_crc])).toEqual([['anfitriones', 40, 700_000], ['equipo', 9, 180_000], ['socios', 22, 300_000]])
    expect(o.reduce((s, x) => s + x.personas, 0)).toBe(71)
    expect(o.reduce((s, x) => s + x.venta_crc, 0)).toBe(1_180_000)
  })
  it('los canjes salen solo si hubo: si no se mostraran, la suma no daría', () => {
    const m = mesasDePrueba({ ...MESAS.por_origen, canjes: { facturas: 1, personas: 2, venta_crc: 0 } })
    expect(origenes(m).map(x => x.clave)).toEqual(['anfitriones', 'equipo', 'socios', 'canjes'])
    expect(origenes(m).reduce((s, x) => s + x.personas, 0)).toBe(m.personas)
  })
  it('contra el mes anterior: compara solo un mes terminado', () => {
    expect(contraAnterior(reporteDePrueba(), false, HOY)).toEqual({ tono: 'bien', texto: '▲ 12 más que en noviembre' })
    expect(contraAnterior(reporteDePrueba(), true, HOY)).toEqual({ tono: 'igual', texto: 'En todo noviembre fueron 52' })
    expect(contraAnterior(kpis(reporteDePrueba(), { personas: 40 }), false, HOY)).toEqual({ tono: 'mal', texto: '▼ 12 menos que en noviembre' })
    expect(contraAnterior(reporteVacio(), false, HOY)).toBeNull()
    expect(contraAnterior(reporteDePrueba({ mes: '2026-01' }), false, HOY)?.texto).toContain('en diciembre de 2025')
  })
})

describe('lo que la frase no cuenta, se dice debajo', () => {
  const B = [banda('10', 60, 12), banda('15', 40, 17), banda('30', 9, 5), banda('otro', 4, 4)]
  it('créditos ganados, mesas sin medir y facturas con 10 o 15 % sin registrar (no las de empleado), con su camino a «Revisar»', () => {
    expect(faltaContar(tablero(), B)).toEqual([
      { clave: 'creditos', texto: 'No resta ₡120.000 en créditos que ganaron los anfitriones: se pagan si los usan.' },
      { clave: 'mesas', texto: 'Quedaron sin medir 3 mesas (7 personas): la factura se anuló, no apareció o la caja todavía no cerró.' },
      { clave: 'descuentos', texto: '29 facturas con 10 o 15 % de descuento que nadie registró: pueden ser del Club.', revisar: true },
    ])
    expect(faltaContar(tablero({}, mesasDePrueba(MESAS.por_origen, { mesas: 1, personas: 1 })), [banda('10', 1, 1)]).map(f => f.texto).slice(1)).toEqual([
      'Quedó sin medir 1 mesa (1 persona): la factura se anuló, no apareció o la caja todavía no cerró.', '1 factura con 10 o 15 % de descuento que nadie registró: puede ser del Club.'])
  })
  it('si la frase no trae plata, los créditos no dicen «no resta»', () => {
    expect(faltaContar(tablero({}, NINGUNA), B)[0].texto).toBe('Los anfitriones ganaron ₡120.000 en créditos: se pagan si los usan.')
  })
  it('NUNCA afirma que está todo: ni con todo medido, ni mientras cuenta los descuentos, ni si no se pudieron contar', () => {
    const t = tablero({}, mesasDePrueba(MESAS.por_origen))
    t.pasivo = { ...t.pasivo, emitidos: { personas: 0, creditos: 0, crc: 0 } }
    expect(faltaContar(t, [banda('10', 9, 0)])).toEqual([])
    expect(faltaContar(t, undefined)).toEqual([{ clave: 'descuentos', texto: 'Contando las facturas con descuento sin registrar…' }])
    expect(faltaContar(t, null)).toEqual([{ clave: 'descuentos', texto: 'No se pudo contar cuántas facturas con 10 o 15 % de descuento quedaron sin registrar.', revisar: true }])
    expect(faltaContar(null, B)).toEqual([])
    expect(faltaContar({ ...t, pos_sin_datos: true }, B)).toEqual([])
  })
  it('el costo por cada ₡100 cuenta los créditos al ganarse, y no los cuenta otra vez al usarse', () => {
    // 1.180.000 cobrados; 132.000 de descuentos y cortesías + 1.000 de un canje; 120.000 ganados
    expect(costoPor100(tablero({ costo_total_crc: 133_000, canjes_crc: 1000, tasa_efectiva_pct: 11.3 }))).toEqual({ valor: '₡21,4', alUsarse: '₡11,3', motivo: null })
    expect(costoPor100(tablero({ costo_total_crc: 632_000, canjes_crc: 500_000, tasa_efectiva_pct: 53.6 })).valor).toBe('₡21,4')
    const sin = tablero(); sin.pasivo = { ...sin.pasivo, emitidos: { personas: 0, creditos: 0, crc: 0 } }
    expect(costoPor100(sin)).toEqual({ valor: '₡11,4', alUsarse: null, motivo: null })
    expect(costoPor100(tablero({ tasa_efectiva_pct: null })).valor).toBeNull()
  })
  it('un canje que el PoS no tiene como regalía sigue adentro de la plata: se avisa', () => {
    expect(avisoCanjes(tablero())).toBeNull()
    expect(avisoCanjes(tablero({ canjes_crc: 5000 }))).toContain('sigue contada')
  })
  it('mes vacío: nada de nada; con una visita de socio ya no lo es', () => {
    expect(mesVacio(reporteVacio(), tableroVacio())).toBe(true)
    expect(mesVacio({ ...reporteVacio(), socios: { ...reporteVacio().socios!, visitas: 1 } }, tableroVacio())).toBe(false)
    expect(mesVacio(reporteDePrueba(), tableroVacio())).toBe(false)
    expect(mesVacio(reporteVacio(), tablero({}, NINGUNA))).toBe(false)   // hay mesas registradas, aunque no se midan
  })
})

describe('PoS atrasado', () => {
  const ahora = new Date('2026-12-25T05:30:00Z')   // 24-dic 23:30 en Costa Rica
  it('hasta una hora no avisa; después dice desde cuándo, en hora de Costa Rica', () => {
    expect(posAtrasado('2026-12-25T04:31:00Z', ahora)).toBeNull()
    expect(posAtrasado('2026-12-24T20:10:00Z', ahora)).toBe('El PoS no manda datos desde las 14:10. La gente está al día; la plata puede estar atrasada.')
    expect(posAtrasado('2026-12-24T04:10:00Z', ahora)).toContain('desde el 23 de diciembre a las 22:10')
  })
  it('sin latido (local sin PoS) no se inventa un atraso', () => {
    expect(posAtrasado(null, ahora)).toBeNull()
    expect(posAtrasado('x', ahora)).toBeNull()
  })
})

describe('salud del Club', () => {
  const bandas: ResumenBanda[] = [
    { banda: '10', tickets: 40, sin_registrar: 10, descuento_crc: 0, descuento_sin_registrar_crc: 0 },
    { banda: '15', tickets: 60, sin_registrar: 19, descuento_crc: 0, descuento_sin_registrar_crc: 0 },
    { banda: 'otro', tickets: 50, sin_registrar: 50, descuento_crc: 0, descuento_sin_registrar_crc: 0 },
  ]
  const de = (f: ReturnType<typeof salud>, c: string) => f.find(x => x.clave === c)!
  it('los cuatro números, con lo que la base da; «otro» no cuenta (la caja no lo puede registrar)', () => {
    const f = salud(reporteDePrueba(), bandas, 240)
    expect(f.map(x => x.clave)).toEqual(['descuentos', 'vuelven', 'cupones', 'anfitriones'])
    expect(de(f, 'descuentos')).toMatchObject({ pct: 71, meta: 80, texto: '71 de 100 facturas con descuento dicen de quién fue.' })
    expect(de(f, 'cupones')).toMatchObject({ pct: 40, texto: 'En el mes: 10 pedidos y 4 usados.' })
    expect(de(f, 'anfitriones')).toMatchObject({ pct: 9, texto: '21 de 240 inscriptos hoy, sin contar al equipo.' })
    expect(descuentosSinRegistrar(bandas)).toBe(29)
  })
  it('lo que no se mide o no se pudo leer no sale como 0 %', () => {
    const f = salud(reporteVacio(), null, null)
    expect(f.map(x => x.pct)).toEqual([null, null, null, null])
    expect(de(f, 'vuelven').texto).toBe('Todavía no se mide.')
    expect(de(f, 'descuentos').texto).toBe('No se pudo leer.')
    expect(de(salud(reporteVacio(), undefined, null), 'descuentos').texto).toBe('Leyendo…')
  })
})

describe('selector de mes', () => {
  it('el mes en curso y los 11 anteriores, cruzando el año', () => {
    const m = mesesParaElegir('2026-02')
    expect(m).toHaveLength(12)
    expect(m[0]).toEqual({ mes: '2026-02', etiqueta: 'Febrero 2026' })
    expect(m[2]).toEqual({ mes: '2025-12', etiqueta: 'Diciembre 2025' })
    expect(m[11].mes).toBe('2025-03')
  })
})
