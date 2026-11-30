// Pulso · tarjetas que el dueño pasó a la fase 1 el 29-nov (SPEC-feed-pulso §2): G6 meta del mes, G7 tiempo en mesa,
// G8 hora pico, G9 mesas sin personas, G10 delivery, G12 mejor día de la semana, G13 semana cerrada, G16 cierre de
// quincena (en pulso.test.ts, con G4), G17 mes cerrado, G18 la categoría que movió el mes, G19 bebidas por persona.
// Cada una: sale cuando pasa su regla, NO sale cuando no la pasa, y su número es el de la función de Ventas v2.
// Al final, un día que junta todo (lunes 1): tope de 12 y orden. Datos ficticios, montos redondos.
import { describe, it, expect } from 'vitest'
import { fi } from '../../shared/utils'
import { armarPulso, periodosDelPulso, TOPE_DIARIO, type EntradaPulso, type Tarjeta } from './pulso'
import { lecturaDe, prod, rangoDe, rpcProductos, tiemposDe, type Dia } from './pulso.fixture'
import { cifrasDelRango, personasVpp } from '../ventas/resumenV2'
import { bebidasPorPersona } from '../ventas/productosV2'
import { mesDe, proyectarMes, rangoDeLecturaProyeccion } from '../ventas/proyeccion'
import { PRIMERA_JORNADA_POS } from '../ventas/ventasFuente'

const ids = (ts: readonly Tarjeta[]) => ts.map(t => t.id)
const de = (ts: readonly Tarjeta[], id: string) => ts.find(t => t.id === id)

function entrada(D: string, dias: Dia[], o: Partial<EntradaPulso> = {}): EntradaPulso {
  // Productos leídos sin nada (G5 no sale y no cuenta como fallida), para que `fallidas` mida solo lo de cada prueba.
  return { D, nombreLocal: 'Local Ejemplo', periodos: periodosDelPulso(D), lectura: lecturaDe(dias), productos: { ayer: rpcProductos([]), base: null }, latido: 'ok', ...o }
}

/** Fondo parejo: 10 facturas de ₡10.000 con 2 personas por día (₡100.000 y 20 personas). Lo de `pisar` reemplaza el día. */
function fondo(desde: string, hasta: string, pisar: Dia[] = [], extra: Dia[] = []): Dia[] {
  const fijos = new Set(pisar.map(d => d.fecha))
  return [...rangoDe(desde, hasta, 10, 10_000, 2).filter(d => !fijos.has(d.fecha)), ...pisar, ...extra]
}

// Viernes 27-nov-2026: N = jueves 26; base = jueves 19.
const VIE = '2026-11-27'

describe('G6 · Meta del mes (proyectarMes, la de «Resumen»)', () => {
  const dias = fondo('2026-09-01', '2026-11-26')
  it('sale si el ritmo se aparta 5 puntos o más; frase con avance, parte del mes y proyección', () => {
    const r = armarPulso(entrada(VIE, dias, { meta: 2_000_000 }))
    const g6 = de(r.tarjetas, 'G6')!
    // Paridad: la misma cuenta que «Resumen → Meta del mes».
    const N = '2026-11-26', mes = mesDe(N), rango = rangoDeLecturaProyeccion(mes, N)
    const netaPorDia = new Map(cifrasDelRango(lecturaDe(dias), rango).dias.map(d => [d.fecha, d.ventaNeta]))
    const p = proyectarMes({ meta: 2_000_000, mes, N, netaPorDia, primerDiaConDatos: PRIMERA_JORNADA_POS })
    expect(g6.cifra).toBe(`${Math.round(p.avancePct!)} %`)
    expect(g6.cifra).toBe('130 %')
    expect(g6.frase).toBe(`Vas al 130 % de la meta con el 87 % del mes. A este ritmo cerrás en ${fi(3_000_000)}.`)
    expect(g6.cambio).toEqual({ texto: '↑ ritmo 150 % de lo que tocaba a la fecha', tono: 'sube' })
    expect(g6.etiqueta).toBe('meta de noviembre · Local Ejemplo')
  })
  it('con el ritmo justo no sale un viernes; el lunes sí', () => {
    expect(de(armarPulso(entrada(VIE, dias, { meta: 3_000_000 })).tarjetas, 'G6')).toBeUndefined()
    const lunes = fondo('2026-09-01', '2026-11-29')
    expect(de(armarPulso(entrada('2026-11-30', lunes, { meta: 3_000_000 })).tarjetas, 'G6')).toBeDefined()
  })
  it('sin meta (0), en otro local (no se pide) o el día 1 (mes cerrado: va G17) no sale; si no se pudo leer, cuenta como fallida', () => {
    expect(de(armarPulso(entrada(VIE, dias, { meta: 0 })).tarjetas, 'G6')).toBeUndefined()
    expect(armarPulso(entrada(VIE, dias)).fallidas).toBe(0)
    const r = armarPulso(entrada(VIE, dias, { meta: null }))
    expect(de(r.tarjetas, 'G6')).toBeUndefined()
    expect(r.fallidas).toBe(1)
    expect(de(armarPulso(entrada('2026-12-01', fondo('2026-09-01', '2026-11-30'), { meta: 2_000_000 })).tarjetas, 'G6')).toBeUndefined()
  })
})

describe('G7 · Tiempo en mesa (pos_ventas_tiempos, 193)', () => {
  const dias = fondo('2026-10-01', '2026-11-26')
  const t = (n: number, ayer: number, base: number) => ({
    ayer: tiemposDe('2026-11-26', [{ tamano: '2', n: 5, mediana: 40 }, { tamano: '4', n, mediana: ayer }], []),
    base: tiemposDe('2026-11-19', [{ tamano: '4', n: 25, mediana: base }], []),
  })
  it('el tamaño con más mesas, 20 o más medidas y 10 minutos o más de cambio', () => {
    const g7 = de(armarPulso(entrada(VIE, dias, { tiempos: t(30, 80, 70) })).tarjetas, 'G7')!
    expect(g7.cifra).toBe('80 min')
    expect(g7.frase).toBe('Las mesas de 3 a 4 personas estuvieron 80 minutos, 10 más que el jueves pasado.')
    expect(g7.cambio?.tono).toBe('gris')
  })
  it('empate en cantidad de mesas: gana el tamaño más chico, sin importar el orden en que responde la 193', () => {
    const ayer = (orden: 'chico' | 'grande') => {
      const s = [{ tamano: '2' as const, n: 25, mediana: 50 }, { tamano: '4' as const, n: 25, mediana: 90 }]
      return tiemposDe('2026-11-26', orden === 'chico' ? s : [...s].reverse(), [])
    }
    const base = tiemposDe('2026-11-19', [{ tamano: '2', n: 25, mediana: 35 }, { tamano: '4', n: 25, mediana: 70 }], [])
    for (const orden of ['chico', 'grande'] as const) {
      const g7 = de(armarPulso(entrada(VIE, dias, { tiempos: { ayer: ayer(orden), base } })).tarjetas, 'G7')!
      expect(g7.frase).toBe('Las mesas de 1 a 2 personas estuvieron 50 minutos, 15 más que el jueves pasado.')
    }
  })
  it('con 9 minutos de cambio o menos de 20 mesas, no sale', () => {
    expect(de(armarPulso(entrada(VIE, dias, { tiempos: t(30, 79, 70) })).tarjetas, 'G7')).toBeUndefined()
    expect(de(armarPulso(entrada(VIE, dias, { tiempos: t(19, 90, 70) })).tarjetas, 'G7')).toBeUndefined()
  })
  it('si la 193 no se pudo leer: G7 y G8 cuentan como fallidas; si la base no la tiene, no salen sin aviso', () => {
    expect(armarPulso(entrada(VIE, dias, { tiempos: null })).fallidas).toBe(2)
    expect(armarPulso(entrada(VIE, dias, { tiempos: { ayer: null, base: null } })).fallidas).toBe(0)
  })
})

describe('G8 · Hora pico (mapaHorasTodos, todos los canales)', () => {
  const dias = fondo('2026-10-01', '2026-11-26')
  const t = (ayer: { hora: number; neta: number }[], base: { hora: number; neta: number }[]) => ({
    ayer: tiemposDe('2026-11-26', [], ayer), base: tiemposDe('2026-11-19', [], base),
  })
  it('sale si concentra 30 % o más, aunque sea la misma hora', () => {
    const g8 = de(armarPulso(entrada(VIE, dias, {
      tiempos: t([{ hora: 19, neta: 30_000 }, { hora: 20, neta: 40_000 }, { hora: 21, neta: 30_000 }], [{ hora: 20, neta: 100 }]),
    })).tarjetas, 'G8')!
    expect(g8.cifra).toBe('20:00')
    expect(g8.frase).toBe('El pico fue a las 20:00, con el 40 % de la venta del día.')
  })
  it('con menos de 30 % sale solo si cambió de hora contra la base', () => {
    const parejo = [18, 19, 20, 21, 22].map((hora, i) => ({ hora, neta: i === 2 ? 28_000 : 18_000 }))
    expect(de(armarPulso(entrada(VIE, dias, { tiempos: t(parejo, [{ hora: 20, neta: 1 }]) })).tarjetas, 'G8')).toBeUndefined()
    const g8 = de(armarPulso(entrada(VIE, dias, { tiempos: t(parejo, [{ hora: 19, neta: 1 }]) })).tarjetas, 'G8')!
    expect(g8.frase).toBe('El pico fue a las 20:00, con el 28 % de la venta del día. El jueves pasado había sido a las 19:00.')
  })
})

describe('G9 · Mesas sin personas cargadas (avisoCalidad, el aviso de «Resumen»)', () => {
  it('pasa el 5 %: alerta, va después del ancla y antes de lo demás, sin nombres', () => {
    const dias = fondo('2026-10-01', '2026-11-26', [{ fecha: '2026-11-26', facturas: 10, monto: 10_000, pax: 3 }],
      [{ fecha: '2026-11-26', facturas: 1, monto: 10_000, pax: 0, tag: 's' }])
    // Con los nombres de los saloneros en la lectura: la tarjeta no los usa (el detalle por salonero queda en «Resumen»).
    const r = armarPulso(entrada(VIE, dias, { lectura: lecturaDe(dias, { '026': 'Ana Ficticia' }) }))
    const g9 = de(r.tarjetas, 'G9')!
    expect(g9.cifra).toBe('9 %')   // 1 de 11
    expect(g9.nota).toBe('1 de 11 mesas de salón de ayer')
    expect(g9.cambio).toEqual({ texto: '↑ arriba del límite de 5 %', tono: 'baja' })
    expect(ids(r.tarjetas).slice(0, 3)).toEqual(['G1', 'G9', 'G2'])
    expect(JSON.stringify(r.tarjetas)).not.toMatch(/Ana|Fictici|salonero/)
  })
  it('con 5 % o menos no sale', () => {
    const dias = fondo('2026-10-01', '2026-11-26', [{ fecha: '2026-11-26', facturas: 30, monto: 10_000, pax: 2 }],
      [{ fecha: '2026-11-26', facturas: 1, monto: 10_000, pax: 0, tag: 's' }])
    expect(de(armarPulso(entrada(VIE, dias)).tarjetas, 'G9')).toBeUndefined()
  })
})

describe('G10 · Delivery (totales.delivery de la 190)', () => {
  const con = (baseFacturas: number) => fondo('2026-10-01', '2026-11-26', [], [
    { fecha: '2026-11-26', facturas: 10, monto: 10_000, pax: 0, canal: 'delivery', tag: 'd' },
    { fecha: '2026-11-19', facturas: baseFacturas, monto: 10_000, pax: 0, canal: 'delivery', tag: 'd' },
  ])
  it('cambio de 20 % o más y 5 % o más de la venta', () => {
    const g10 = de(armarPulso(entrada(VIE, con(5))).tarjetas, 'G10')!
    expect(g10.cifra).toBe(fi(100_000))
    expect(g10.nota).toBe('el 50 % de la venta')
    expect(g10.frase).toBe('El delivery fue el 50 % de la venta: 100 % más que el jueves pasado.')
  })
  it('con mucho cambio pero menos del 5 % de la venta, no sale', () => {
    // Ayer: ₡4.000 de delivery sobre ₡104.000 (3,8 %) contra ₡2.000 el jueves pasado (+100 %).
    const poco = fondo('2026-10-01', '2026-11-26', [], [
      { fecha: '2026-11-26', facturas: 1, monto: 4_000, pax: 0, canal: 'delivery', tag: 'd' },
      { fecha: '2026-11-19', facturas: 1, monto: 2_000, pax: 0, canal: 'delivery', tag: 'd' },
    ])
    expect(de(armarPulso(entrada(VIE, poco)).tarjetas, 'G10')).toBeUndefined()
  })
  it('con 11 % de cambio no sale; sin delivery en la base, tampoco (sin comparación)', () => {
    expect(de(armarPulso(entrada(VIE, con(9))).tarjetas, 'G10')).toBeUndefined()
    expect(de(armarPulso(entrada(VIE, con(0))).tarjetas, 'G10')).toBeUndefined()
  })
})

describe('G12 y G13 · Lunes: semana cerrada y mejor día', () => {
  const LUN = '2026-11-30'   // N = domingo 29: semana 23–29 contra 16–22
  const dias = fondo('2026-10-01', '2026-11-29', [
    { fecha: '2026-11-28', facturas: 20, monto: 10_000, pax: 2 },   // sábado 28: el mejor
    { fecha: '2026-11-20', facturas: 15, monto: 10_000, pax: 2 },   // la semana anterior, el viernes
  ])
  it('G13: la venta de lunes a domingo contra la anterior', () => {
    const g13 = de(armarPulso(entrada(LUN, dias)).tarjetas, 'G13')!
    expect(g13.cifra).toBe(fi(800_000))
    expect(g13.cambio?.texto).toBe('↑ 7 % contra la semana anterior (16–22 nov)')
    expect(g13.frase).toBe(`La semana cerró en ${fi(800_000)}, 7 % arriba de la anterior (16–22 nov).`)
    expect(g13.enlace).toEqual({ tab: 'resumen', p: 'rango', desde: '2026-11-23', hasta: '2026-11-29' })
  })
  it('G12: el mejor día y si cambió contra la semana anterior', () => {
    const g12 = de(armarPulso(entrada(LUN, dias)).tarjetas, 'G12')!
    expect(g12.cifra).toBe(fi(200_000))
    expect(g12.frase).toBe(`El sábado fue el mejor día: ${fi(200_000)}. La semana pasada había sido el viernes.`)
  })
  it('lunes después de un domingo cerrado: «Ayer no hubo ventas» y, igual, los cierres de la semana', () => {
    const cerrado = dias.filter(d => d.fecha !== '2026-11-29')
    const r = armarPulso(entrada(LUN, cerrado))
    expect(ids(r.tarjetas)).toEqual(['G0', 'G13', 'G12'])
    expect(r.tarjetas[0].frase).toBe('Ayer no hubo ventas en Local Ejemplo.')
    expect(de(r.tarjetas, 'G13')!.cifra).toBe(fi(700_000))
  })
  it('un martes no salen', () => {
    const r = armarPulso(entrada('2026-12-01', fondo('2026-10-01', '2026-11-30')))
    expect(de(r.tarjetas, 'G12')).toBeUndefined()
    expect(de(r.tarjetas, 'G13')).toBeUndefined()
  })
})

describe('G17, G18 y G19 · Día 1: el mes cerrado', () => {
  const UNO = '2026-12-01'   // N = 30-nov: noviembre (30 días) contra octubre (31 días)
  const dias = fondo('2026-09-01', '2026-11-30', rangoDe('2026-11-01', '2026-11-30', 11, 10_000, 2))
  const mixNov = rpcProductos([prod('Rollo Ejemplo', 100, 75_000_000), prod('Bebida Ejemplo', 1_200, 25_000_000, 'bebida')])
  const mixOct = rpcProductos([prod('Rollo Ejemplo', 100, 80_000_000), prod('Bebida Ejemplo', 620, 20_000_000, 'bebida')])
  it('G17: la venta del mes y su cambio POR DÍA abierto (los meses no tienen el mismo largo), con la meta', () => {
    const g17 = de(armarPulso(entrada(UNO, dias, { meta: 3_000_000 })).tarjetas, 'G17')!
    expect(g17.cifra).toBe(fi(3_300_000))
    expect(g17.cambio?.texto).toBe('↑ 10 % por día contra octubre (1–31 oct)')
    expect(g17.frase).toBe(`Noviembre cerró en ${fi(3_300_000)} (${fi(110_000)} por día abierto), 10 % arriba por día de octubre. Llegó al 110 % de la meta.`)
    // Sin meta (otro local), no la menciona.
    expect(de(armarPulso(entrada(UNO, dias)).tarjetas, 'G17')!.frase).not.toMatch(/meta/)
  })
  it('G18: la categoría que más cambió su parte de la venta, en puntos (2 o más)', () => {
    const g18 = de(armarPulso(entrada(UNO, dias, { productosMes: { mes: mixNov, base: mixOct } })).tarjetas, 'G18')!
    // Con dos categorías, las dos se mueven lo mismo; `categoriaQueMasMovio` (la de «Productos») se queda con la primera.
    expect(g18.frase).toBe('Comida pasó del 80 % al 75 % de la venta.')
    expect(g18.cambio?.texto).toBe('↓ 5,0 puntos contra octubre')
    expect(g18.cifra).toBe('75 %')
    const casi = rpcProductos([prod('Rollo Ejemplo', 100, 79_000_000), prod('Bebida Ejemplo', 620, 21_000_000, 'bebida')])
    expect(de(armarPulso(entrada(UNO, dias, { productosMes: { mes: casi, base: mixOct } })).tarjetas, 'G18')).toBeUndefined()
  })
  it('G19: bebidas por persona del mes con las personas de la venta por persona; cambio de 0,1 o más', () => {
    // Noviembre: 1.200 bebidas ÷ 660 personas = 1,8 · octubre: 620 ÷ 620 = 1,0.
    const g19 = de(armarPulso(entrada(UNO, dias, { productosMes: { mes: mixNov, base: mixOct } })).tarjetas, 'G19')!
    expect(g19.cifra).toBe('1,8')
    expect(g19.frase).toBe('Cada persona tomó 1,8 bebidas, 0,8 más que en octubre.')
    // El cambio se mide sobre lo que se muestra (un decimal): 680 ÷ 660 = 1,03 → «1,0» contra «1,0»: no sale.
    const igual = rpcProductos([prod('Bebida Ejemplo', 680, 1, 'bebida')])
    expect(de(armarPulso(entrada(UNO, dias, { productosMes: { mes: igual, base: mixOct } })).tarjetas, 'G19')).toBeUndefined()
    // 726 ÷ 660 = 1,10 contra 1,00: justo 0,1, sale.
    const borde = rpcProductos([prod('Bebida Ejemplo', 726, 1, 'bebida')])
    expect(de(armarPulso(entrada(UNO, dias, { productosMes: { mes: borde, base: mixOct } })).tarjetas, 'G19')?.frase)
      .toBe('Cada persona tomó 1,1 bebidas, 0,1 más que en octubre.')
  })
  it('G19 usa las personas de la venta por persona (cargadas + ESTIMADAS), no solo las cargadas', () => {
    // Noviembre con una mesa sin personas por día: el estimador le suma personas; el PAX cargado no.
    const conSinPax = [...dias, ...rangoDe('2026-11-01', '2026-11-30', 1, 10_000, 0).map(d => ({ ...d, tag: 's' }))]
    const l = lecturaDe(conSinPax)
    const pm = periodosDelPulso(UNO).mes!
    const c = cifrasDelRango(l, pm)
    expect(c.vpp.personasEstimadas).toBeGreaterThan(0)
    const conEstimadas = bebidasPorPersona(mixNov, personasVpp(c)).valor!
    const soloCargadas = bebidasPorPersona(mixNov, c.totales.pax).valor!
    const dec = (x: number) => x.toFixed(1).replace('.', ',')
    expect(dec(conEstimadas)).not.toBe(dec(soloCargadas))   // si no, la prueba no distinguiría
    const g19 = de(armarPulso(entrada(UNO, conSinPax, { productosMes: { mes: mixNov, base: mixOct } })).tarjetas, 'G19')!
    expect(g19.cifra).toBe(dec(conEstimadas))
  })
  it('si los productos del mes no se pudieron leer, G18 y G19 cuentan como fallidas', () => {
    expect(armarPulso(entrada(UNO, dias, { productosMes: null })).fallidas).toBe(2)
  })
})

describe('Un lunes 1 con todo: tope de 12 y orden (avisos y lo del día primero, después semana, quincena y mes)', () => {
  const D = '2026-06-01'   // lunes; N = domingo 31-may; base = 24-may; semana 25–31 may; mes = mayo
  const dias: Dia[] = [
    ...rangoDe('2026-02-01', '2026-05-31', 60, 10_000, 2).filter(d => d.fecha !== '2026-05-31'),
    { fecha: '2026-05-31', facturas: 60, monto: 12_000, pax: 3 },                              // G2 (+50 %) y G3 (−20 %)
    { fecha: '2026-05-31', facturas: 5, monto: 10_000, pax: 0, tag: 's' },                     // G9 (5 de 65)
    { fecha: '2026-05-31', facturas: 10, monto: 10_000, pax: 0, canal: 'delivery', tag: 'd' }, // G10
    { fecha: '2026-05-24', facturas: 2, monto: 10_000, pax: 0, canal: 'delivery', tag: 'd' },
  ]
  const todo = (o: Partial<EntradaPulso> = {}) => entrada(D, dias, {
    meta: 20_000_000,
    productos: { ayer: rpcProductos([prod('Rollo Ejemplo', 60, 1)]), base: rpcProductos([prod('Plato Ejemplo', 60, 1)]) },
    tiempos: {
      ayer: tiemposDe('2026-05-31', [{ tamano: '4', n: 30, mediana: 85 }], [{ hora: 20, neta: 400_000 }, { hora: 19, neta: 300_000 }, { hora: 21, neta: 300_000 }]),
      base: tiemposDe('2026-05-24', [{ tamano: '4', n: 30, mediana: 70 }], [{ hora: 19, neta: 1 }]),
    },
    productosMes: {
      mes: rpcProductos([prod('Rollo Ejemplo', 100, 70_000_000), prod('Bebida Ejemplo', 8_000, 30_000_000, 'bebida')]),
      base: rpcProductos([prod('Rollo Ejemplo', 100, 80_000_000), prod('Bebida Ejemplo', 3_600, 20_000_000, 'bebida')]),
    },
    ...o,
  })
  it('14 candidatas → salen 12: lo del día completo y la semana; la quincena y el mes cerrado entran, G18 y G19 quedan afuera', () => {
    const r = armarPulso(todo())
    expect(r.tope).toBe(TOPE_DIARIO)
    expect(r.tarjetas).toHaveLength(12)
    expect(ids(r.tarjetas)).toEqual([
      'G1', 'G9',                                  // ancla y alerta
      'G10', 'G2', 'G3', 'G7', 'G5', 'G8',         // lo del día, por puntaje
      'G13', 'G12', 'G16', 'G17',                  // semana → quincena → mes (cortado en 12)
    ])
  })
  it('con el aviso del PoS (G11) salen 13: el aviso va primero y no cuenta para el tope', () => {
    const r = armarPulso(todo({ latido: 'incompleto' }))
    expect(r.tarjetas).toHaveLength(13)
    expect(r.tarjetas[0].id).toBe('G11')
    expect(r.tarjetas.filter(t => t.id !== 'G11')).toHaveLength(12)
  })
  it('ningún cierre de calendario aparece antes que una tarjeta del día', () => {
    const r = armarPulso(todo())
    const primerCierre = r.tarjetas.findIndex(t => t.grupo === 4)
    expect(r.tarjetas.slice(primerCierre).every(t => t.grupo === 4)).toBe(true)
  })
})

describe('Comentario de cada post (contexto por plantilla, 30-nov) y fecha del dato', () => {
  const ctx = (ts: readonly Tarjeta[], id: string) => de(ts, id)?.contexto
  it('G1: el mismo día de semana de las últimas 8 semanas y el promedio del mes', () => {
    const dias = fondo('2026-09-01', '2026-11-26', [{ fecha: '2026-11-26', facturas: 12, monto: 10_000, pax: 2 }])
    const g1 = de(armarPulso(entrada(VIE, dias)).tarjetas, 'G1')!
    expect(g1.contexto).toBe(`Los jueves de las últimas 8 semanas promediaron ${fi(100_000)}: ayer quedó 20 % arriba. En noviembre el promedio por día abierto va en ${fi(100_769)}.`)
    expect(g1.fechaDato).toBe('jueves 26 de noviembre')
  })
  it('G1 el día 1 o 2 del mes no habla del promedio del mes; con menos de 2 semanas de historia, tampoco del día de semana', () => {
    const g1 = de(armarPulso(entrada('2026-11-03', fondo('2026-10-27', '2026-11-02'))).tarjetas, 'G1')!
    expect(g1.contexto).toBeNull()
  })
  it('G2: mesas y personas por mesa, contra el jueves pasado', () => {
    const dias = fondo('2026-10-01', '2026-11-26', [{ fecha: '2026-11-26', facturas: 10, monto: 10_000, pax: 3 }])
    expect(ctx(armarPulso(entrada(VIE, dias)).tarjetas, 'G2')).toBe('Fueron 10 mesas de salón con personas cargadas: 3,0 personas por mesa (el jueves pasado, 2,0).')
  })
  it('G2: las mesas sin personas no cuentan para «personas por mesa»', () => {
    const dias = fondo('2026-10-01', '2026-11-26', [{ fecha: '2026-11-26', facturas: 10, monto: 10_000, pax: 3 }],
      [{ fecha: '2026-11-26', facturas: 2, monto: 10_000, pax: 0, tag: 's' }])
    expect(ctx(armarPulso(entrada(VIE, dias)).tarjetas, 'G2')).toBe('Fueron 10 mesas de salón con personas cargadas: 3,0 personas por mesa (el jueves pasado, 2,0).')
  })
  it('G4: días abiertos y venta por día contra la quincena anterior', () => {
    expect(ctx(armarPulso(entrada(VIE, fondo('2026-10-01', '2026-11-26'))).tarjetas, 'G4'))
      .toBe(`Van 11 días abiertos, ${fi(100_000)} por día; la 2.ª quincena de octubre iba en ${fi(100_000)} por día.`)
  })
  it('G5: cuánto suman los tres primeros', () => {
    const ayer = rpcProductos([prod('Rollo Ejemplo', 30, 1), prod('Plato Ejemplo', 20, 1), prod('Entrada Ejemplo', 10, 1), prod('Postre Ejemplo', 40, 1, 'postre')])
    const r = armarPulso(entrada(VIE, fondo('2026-10-01', '2026-11-26'), { productos: { ayer, base: null } }))
    expect(ctx(r.tarjetas, 'G5')).toBe('Los tres primeros suman 60 de las 60 unidades de comida (100 %).')
  })
  it('G6: lo que hace falta por día para llegar', () => {
    const r = armarPulso(entrada(VIE, fondo('2026-09-01', '2026-11-26'), { meta: 4_000_000 }))
    expect(ctx(r.tarjetas, 'G6')).toBe(`Faltan 4 días: para llegar a la meta hacen falta ${fi(350_000)} por día.`)
  })
  it('G7 y G8: cuántas mesas se midieron y la hora que siguió al pico', () => {
    const t = {
      ayer: tiemposDe('2026-11-26', [{ tamano: '4', n: 30, mediana: 80 }], [{ hora: 20, neta: 40_000 }, { hora: 19, neta: 35_000 }, { hora: 21, neta: 25_000 }]),
      base: tiemposDe('2026-11-19', [{ tamano: '4', n: 30, mediana: 60 }], [{ hora: 20, neta: 1 }]),
    }
    const r = armarPulso(entrada(VIE, fondo('2026-10-01', '2026-11-26'), { tiempos: t }))
    expect(ctx(r.tarjetas, 'G7')).toBe('Se midieron 30 mesas de 3 a 4 personas. Es el tiempo desde que se abre la cuenta hasta que se cobra, no el de cocina.')
    expect(ctx(r.tarjetas, 'G8')).toBe('La hora que le siguió fue las 19:00, con el 35 %. Cuenta todos los canales, delivery incluido.')
  })
  it('G10: el delivery de la base y el resto de ayer', () => {
    const dias = fondo('2026-10-01', '2026-11-26', [], [
      { fecha: '2026-11-26', facturas: 10, monto: 10_000, pax: 0, canal: 'delivery', tag: 'd' },
      { fecha: '2026-11-19', facturas: 5, monto: 10_000, pax: 0, canal: 'delivery', tag: 'd' },
    ])
    expect(ctx(armarPulso(entrada(VIE, dias)).tarjetas, 'G10'))
      .toBe(`El jueves pasado el delivery fue ${fi(50_000)}, el 33 % de la venta. El resto de ayer, ${fi(100_000)}, fue salón y para llevar.`)
  })
  it('G12 y G13 (lunes): parte del mejor día y promedio por día; la fecha del dato es la semana', () => {
    const dias = fondo('2026-10-01', '2026-11-29', [{ fecha: '2026-11-28', facturas: 20, monto: 10_000, pax: 2 }])
    const r = armarPulso(entrada('2026-11-30', dias))
    expect(ctx(r.tarjetas, 'G12')).toBe(`Fue el 25 % de la venta de la semana (${fi(800_000)}).`)
    expect(ctx(r.tarjetas, 'G13')).toBe(`Promedió ${fi(114_286)} por día abierto (7 días); la anterior, ${fi(100_000)}.`)
    expect(de(r.tarjetas, 'G13')!.fechaDato).toBe('semana del 23–29 nov')
  })
  it('G16, G17, G18 y G19 (día 1): días abiertos, el mejor día, el mix y las bebidas', () => {
    const dias = fondo('2026-09-01', '2026-11-30', [{ fecha: '2026-11-21', facturas: 30, monto: 10_000, pax: 2 }])
    const mes = rpcProductos([prod('Rollo Ejemplo', 100, 75_000_000), prod('Bebida Ejemplo', 1_200, 25_000_000, 'bebida')])
    const base = rpcProductos([prod('Rollo Ejemplo', 100, 80_000_000), prod('Bebida Ejemplo', 620, 20_000_000, 'bebida')])
    const r = armarPulso(entrada('2026-12-01', dias, { productosMes: { mes, base } }))
    expect(ctx(r.tarjetas, 'G16')).toBe(`Tuvo 15 días abiertos. El mejor fue el sábado 21, con ${fi(300_000)}.`)
    expect(de(r.tarjetas, 'G16')!.fechaDato).toBe('2.ª quincena de noviembre')
    expect(ctx(r.tarjetas, 'G17')).toBe(`Tuvo 30 días abiertos. El mejor fue el sábado 21, con ${fi(300_000)}.`)
    expect(de(r.tarjetas, 'G17')!.fechaDato).toBe('noviembre')
    expect(ctx(r.tarjetas, 'G18')).toBe('Así quedó la venta de noviembre: Comida 75 %, Bebida 25 %.')
    // 30 días × 20 personas + 40 más el sábado 21 = 640.
    expect(ctx(r.tarjetas, 'G19')).toBe('En salón se vendieron 1.200 bebidas para 640 personas.')
  })
  it('G0: ayer sin ventas lo dice y sugiere revisar el PoS', () => {
    const r = armarPulso(entrada(VIE, fondo('2026-10-01', '2026-11-25')))
    expect(ctx(r.tarjetas, 'G0')).toBe('El PoS no registró ninguna factura ese día. Si el local abrió, conviene revisar el agente del PoS.')
  })
  it('ningún comentario lleva nombres de personas', () => {
    const dias = fondo('2026-10-01', '2026-11-26', [{ fecha: '2026-11-26', facturas: 10, monto: 10_000, pax: 3 }])
    const r = armarPulso(entrada(VIE, dias, { lectura: lecturaDe(dias, { '026': 'Ana Ficticia' }) }))
    expect(r.tarjetas.map(t => t.contexto ?? '').join(' ')).not.toMatch(/Ana|Fictici/)
  })
})
