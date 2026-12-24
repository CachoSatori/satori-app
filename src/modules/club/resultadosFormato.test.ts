// Mejora 2 (24-dic) · Club → Resultados: la frase, los orígenes y lo que todavía no se mide. Datos inventados.
import { describe, it, expect } from 'vitest'
import {
  avisoCanjes, contraAnterior, costoPor100, descuentosSinRegistrar, frase, fraseTxt, loQueFalta, mesPalabra, mesVacio,
  mesesParaElegir, origenes, posAtrasado, salud,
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
  return t
}
const NINGUNA = mesasDePrueba({}, { mesas: 3, personas: 7 })
const kpis = (r: ReporteMes, over: Partial<ReporteMes['kpis']>): ReporteMes => ({ ...r, kpis: { ...r.kpis, ...over } })

describe('la frase', () => {
  it('UNA frase: la gente y la plata son de las MISMAS mesas (no la gente anotada con la plata de otras)', () => {
    expect(reporteDePrueba().kpis.personas).toBe(64)   // otra cuenta: la anotada por la caja
    expect(fraseTxt(frase(reporteDePrueba(), tablero(), HOY))).toBe('En diciembre el Club trajo 71 personas y dejó ₡1.180.000 después de descuentos y premios.')
  })
  it('la plata es lo COBRADO: no le resta otra vez el costo del Club (el descuento ya está en el precio y el canje va como regalía)', () => {
    const t = tablero({ costo_total_crc: 134_520 })
    expect(fraseTxt(frase(reporteDePrueba(), t, HOY))).toContain('₡1.180.000')
    expect(fraseTxt(frase(reporteDePrueba(), t, HOY))).not.toContain('1.045.480')
  })
  it('sin ninguna mesa cruzada NO dice «dejó ₡0» ni «trajo»: dice lo que anotó la caja y que la plata no se puede medir', () => {
    const txt = fraseTxt(frase(reporteDePrueba(), tablero({}, NINGUNA), HOY))
    expect(txt).toBe('En diciembre la caja anotó 64 personas con tarjeta o cupón. La plata todavía no se puede medir: ninguna mesa del Club tiene su factura cerrada.')
    expect(txt).not.toContain('₡')
  })
  it('local sin facturas del PoS, una sola persona, nadie, y la plata sin leer', () => {
    expect(fraseTxt(frase(reporteDePrueba(), { ...tablero(), pos_sin_datos: true }, HOY))).toContain('el PoS no tiene facturas de este local en el mes')
    expect(fraseTxt(frase(kpis(reporteDePrueba(), { personas: 1 }), null, HOY))).toBe('En diciembre la caja anotó 1 persona con tarjeta o cupón.')
    expect(fraseTxt(frase(reporteVacio(), null, HOY))).toBe('En diciembre nadie llegó con tarjeta o cupón.')
    const una = mesasDePrueba({ socios: { facturas: 1, personas: 1, venta_crc: 9000 } })
    expect(fraseTxt(frase(reporteVacio(), tablero({}, una), HOY))).toBe('En diciembre el Club trajo 1 persona y dejó ₡9.000 después de descuentos y premios.')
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
  it('cada origen con su gente y su plata; suman el total de la frase', () => {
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

describe('lo que no se pudo medir, se dice aparte', () => {
  it('cuántas mesas y cuánta gente, y por qué', () => {
    expect(loQueFalta(tablero())).toBe('Aparte, 3 mesas (7 personas) quedaron sin medir: la factura se anuló, no apareció en el PoS o la caja todavía no cerró.')
    expect(loQueFalta(tablero({}, mesasDePrueba(MESAS.por_origen, { mesas: 1, personas: 1 })))).toMatch(/^Aparte, 1 mesa \(1 persona\) quedó sin medir/)
    expect(loQueFalta(tablero({}, NINGUNA))).toContain('3 mesas (7 personas)')
  })
  it('si no quedó ninguna, también lo dice; sin mesas o sin plata, nada', () => {
    expect(loQueFalta(tablero({}, mesasDePrueba(MESAS.por_origen)))).toBe('Están todas las mesas que registró la caja: ninguna quedó sin medir.')
    expect(loQueFalta(tableroVacio())).toBeNull()
    expect(loQueFalta(tablero({}, mesasDePrueba({})))).toBeNull()
    expect(loQueFalta(null)).toBeNull()
  })
  it('el costo de un mes con canjes viejos ya se puede decir: la base no los mezcla', () => {
    const t = tablero({ canjes: 0, canjes_crc: 0, canjes_viejos: 568, canjes_viejos_crc: 9_000_000 })
    t.pasivo = { ...t.pasivo, carga_inicial: { personas: 5, creditos: 1, crc: 1000 } }
    expect(costoPor100(t)).toEqual({ valor: '₡11,4', motivo: null })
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
