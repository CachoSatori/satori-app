// Mejora 2 (24-dic) · Club → Resultados: la frase, los orígenes y lo que todavía no se mide. Datos inventados.
import { describe, it, expect } from 'vitest'
import {
  avisoCanjes, contraAnterior, costoMezclado, costoPor100, descuentosSinRegistrar, frase, fraseTxt, gente, loQueFalta, mesPalabra, mesVacio,
  mesesParaElegir, origenes, posAtrasado, salud,
} from './resultadosFormato'
import { reporteDePrueba, reporteVacio } from './reporteFixture.test-util'
import { tableroDePrueba, tableroVacio } from './tableroFixture.test-util'
import type { ReporteMes, TableroMes } from '../../shared/api/club'
import type { ResumenBanda } from '../../shared/api/descuentos'

const HOY = '2026-12'
/** Un mes normal de la app: 1 canje con su factura, sin carga inicial. */
function tablero(over: Partial<TableroMes['plata']> = {}): TableroMes {
  const t = tableroDePrueba({ mes: '2026-12', local: 'local-a' })
  t.plata = { ...t.plata, venta_respaldada_crc: 1_180_000, facturas_club: 20, tasa_efectiva_pct: 11.4, canjes: 1, canjes_crc: 1000, ...over }
  t.regalia = { facturas: 1, crc: 1000, en_canjes_crc: 1000 }
  t.pasivo = { ...t.pasivo, carga_inicial: { personas: 0, creditos: 0, crc: 0 } }
  return t
}
const kpis = (r: ReporteMes, over: Partial<ReporteMes['kpis']>): ReporteMes => ({ ...r, kpis: { ...r.kpis, ...over } })

describe('la frase', () => {
  it('dice la gente y la plata, y de qué mesas es la plata', () => {
    expect(fraseTxt(frase(reporteDePrueba(), tablero(), HOY)))
      .toBe('En diciembre el Club trajo 64 personas. Las mesas con socio, cupón o canje dejaron ₡1.180.000 después de descuentos y premios.')
  })
  it('la plata es lo COBRADO: no le resta otra vez el costo del Club (el descuento ya está en el precio y el canje va como regalía)', () => {
    const t = tablero({ costo_total_crc: 134_520 })
    expect(fraseTxt(frase(reporteDePrueba(), t, HOY))).toContain('₡1.180.000')
    expect(fraseTxt(frase(reporteDePrueba(), t, HOY))).not.toContain('1.045.480')
  })
  it('sin ninguna mesa cruzada NO dice «dejó ₡0»: dice que todavía no se mide', () => {
    const t = tablero({ venta_respaldada_crc: 0, facturas_club: 0, tasa_efectiva_pct: null })
    const txt = fraseTxt(frase(reporteDePrueba(), t, HOY))
    expect(txt).toBe('En diciembre el Club trajo 64 personas. Cuánta plata dejó todavía no se mide.')
    expect(txt).not.toContain('₡')
  })
  it('local sin facturas del PoS, una sola persona, nadie, y la plata sin leer', () => {
    expect(fraseTxt(frase(reporteDePrueba(), { ...tablero(), pos_sin_datos: true }, HOY))).toContain('el PoS no tiene facturas de este local en el mes')
    const una = { ...kpis(reporteDePrueba(), { personas: 1 }), equipo: { ...reporteDePrueba().equipo, personas_mes: 0 } }
    expect(fraseTxt(frase(una, null, HOY))).toBe('En diciembre el Club trajo 1 persona.')
    expect(fraseTxt(frase(reporteVacio(), tablero(), HOY))).toMatch(/^En diciembre nadie llegó de parte de un anfitrión\. Las mesas con socio/)
  })
  it('no promete gente «nueva» ni que no habría venido', () => {
    expect(fraseTxt(frase(reporteDePrueba(), tablero(), HOY))).not.toMatch(/nuev|sin el Club/i)
  })
  it('un mes de otro año lleva el año', () => {
    expect(mesPalabra('2025-12', HOY)).toBe('diciembre de 2025')
    expect(mesPalabra('2026-11', HOY)).toBe('noviembre')
  })
})

describe('de dónde vino la gente', () => {
  it.each([[64, 13], [80, 32], [5, 0], [5, 5], [0, 0]])('la suma de los orígenes es el total de la frase (%i personas, %i del equipo)', (personas, equipo) => {
    const r = { ...kpis(reporteDePrueba(), { personas }), equipo: { ...reporteDePrueba().equipo, personas_mes: equipo } }
    const suma = origenes(r).reduce((s, o) => s + o.personas, 0)
    expect(suma).toBe(personas)
    expect(gente(r)).toBe(personas)
    if (personas > 0) expect(fraseTxt(frase(r, null, HOY))).toContain(`trajo ${personas} persona`)
    expect(origenes(r).map(o => o.personas)).toEqual([personas - equipo, equipo])
  })
  it('contra el mes anterior: compara solo un mes terminado', () => {
    expect(contraAnterior(reporteDePrueba(), false, HOY)).toEqual({ tono: 'bien', texto: '▲ 12 más que en noviembre' })
    expect(contraAnterior(reporteDePrueba(), true, HOY)).toEqual({ tono: 'igual', texto: 'En todo noviembre fueron 52' })
    expect(contraAnterior(kpis(reporteDePrueba(), { personas: 40 }), false, HOY)).toEqual({ tono: 'mal', texto: '▼ 12 menos que en noviembre' })
    expect(contraAnterior(reporteVacio(), false, HOY)).toBeNull()
    expect(contraAnterior(reporteDePrueba({ mes: '2026-01' }), false, HOY)?.texto).toContain('en diciembre de 2025')
  })
})

describe('lo que todavía no se mide, se dice', () => {
  it('las mesas con tarjeta: su venta no está en la plata (el Tablero cruza socio, cupón y canje)', () => {
    expect(loQueFalta(reporteDePrueba(), tablero())).toBe('Lo que gastó la gente que llegó con tarjeta (19 tarjetas) todavía no se mide: no está en la plata de arriba.')
    expect(loQueFalta(reporteDePrueba(), tablero({ facturas_club: 0 }))).toContain('todavía no se suma en ninguna pantalla')
    expect(loQueFalta(kpis(reporteDePrueba(), { tarjetas: 4, cupones_usados: 4 }), tablero())).toBeNull()
  })
  it('el costo no se dice si el mes mezcla canjes viejos: la carga inicial, o canjes sin ninguna factura', () => {
    expect(costoPor100(tablero())).toEqual({ valor: '₡11,4', motivo: null })
    const carga = tablero(); carga.pasivo = { ...carga.pasivo, carga_inicial: { personas: 5, creditos: 1, crc: 1000 } }
    const huerfanos = tablero({ canjes: 568 }); huerfanos.plata.por_motivo = { ...huerfanos.plata.por_motivo, canje: { facturas: 0, venta_crc: 0 } }
    for (const t of [carga, huerfanos]) {
      expect(costoMezclado(t)).toBe(true)
      expect(costoPor100(t).valor).toBeNull()
      expect(costoPor100(t).motivo).toContain('todavía no se mide')
    }
  })
  it('un canje que el PoS no tiene como regalía sigue adentro de la plata: se avisa', () => {
    expect(avisoCanjes(tablero())).toBeNull()
    expect(avisoCanjes(tablero({ canjes_crc: 5000 }))).toContain('sigue contada')
  })
  it('mes vacío: nada de nada; con una visita de socio ya no lo es', () => {
    expect(mesVacio(reporteVacio(), tableroVacio())).toBe(true)
    expect(mesVacio({ ...reporteVacio(), socios: { ...reporteVacio().socios!, visitas: 1 } }, tableroVacio())).toBe(false)
    expect(mesVacio(reporteDePrueba(), tableroVacio())).toBe(false)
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
