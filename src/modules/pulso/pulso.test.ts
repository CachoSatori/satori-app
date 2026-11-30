// Pulso · fase 1 (SPEC-feed-pulso §2, §3, §8; D2 y D3 cambiadas por el dueño el 29-nov). Datos ficticios. Las pruebas
// que muerden: relevancia, tope de 12, orden (avisos y lo del día primero; después semana, quincena y mes), comparación
// correcta, quincena en hora CR, paridad con «Resumen» y sin nombres. Las tarjetas nuevas: `pulso.tarjetas.test.ts`.
import { describe, it, expect } from 'vitest'
import { fi } from '../../shared/utils'
import {
  armarPulso, candidatas, estadoLatido, fechaDelPulso, periodosDelPulso, puedeVerPulso, seleccionar,
  ROLES_PULSO, TOPE_DIARIO, type EntradaPulso, type Tarjeta,
} from './pulso'
import { lecturaDe, prod, rangoDe, rpcProductos, type Dia } from './pulso.fixture'
import { calcularPeriodo } from '../ventas/periodos'
import { cifrasDelRango, type Lectura } from '../ventas/resumenV2'
import { datos } from '../ventas/resumenV2.fixture'
import { armarLectura } from '../ventas/resumenV2'
import { TABS } from '../ventas/ventasTabs'

// Viernes 27-nov-2026: ayer (N) = jueves 26; base = jueves 19; quincena = 16–26 nov contra 16–26 oct.
const D = '2026-11-27'

function entrada(dias: Dia[], o: Partial<EntradaPulso> = {}, nombres: Record<string, string> = {}): EntradaPulso {
  const fecha = o.D ?? D
  return {
    D: fecha, nombreLocal: 'Local Ejemplo', periodos: periodosDelPulso(fecha),
    lectura: lecturaDe(dias, nombres), productos: null, latido: 'ok', ...o,
  }
}

/** Un fondo parejo de octubre y noviembre (10 facturas de ₡10.000 y 2 personas cada día) más lo que se pise. */
function conFondo(pisar: Dia[], desde = '2026-10-01', hasta = '2026-11-26'): Dia[] {
  const fijos = new Set(pisar.map(d => d.fecha))
  return [...rangoDe(desde, hasta, 10, 10_000, 2).filter(d => !fijos.has(d.fecha)), ...pisar]
}

const ids = (ts: readonly Tarjeta[]) => ts.map(t => t.id)
const de = (ts: readonly Tarjeta[], id: string) => ts.find(t => t.id === id)

describe('Pulso · quién lo ve (fase 1)', () => {
  it('los mismos roles que «Resumen» de Ventas v2; el personal no', () => {
    expect([...ROLES_PULSO].sort()).toEqual([...TABS.find(t => t.id === 'resumen')!.roles].sort())
    for (const r of ['salonero', 'cajero', 'barman', 'barback', 'runner', 'cocina', 'proveedor', '']) expect(puedeVerPulso(r)).toBe(false)
    for (const r of ['owner', 'manager', 'contador']) expect(puedeVerPulso(r)).toBe(true)
  })
})

describe('Pulso · fecha en hora CR (§3)', () => {
  it('23:30 CR del 15 (05:30 UTC del 16) sigue siendo el Pulso del 15', () => {
    expect(fechaDelPulso(new Date('2026-11-16T05:30:00Z'))).toBe('2026-11-15')
  })
  it('antes de las 06:00 CR se ve el Pulso de ayer; desde las 06:00, el de hoy', () => {
    expect(fechaDelPulso(new Date('2026-11-16T11:59:00Z'))).toBe('2026-11-15')   // 05:59 CR
    expect(fechaDelPulso(new Date('2026-11-16T12:00:00Z'))).toBe('2026-11-16')   // 06:00 CR
  })
})

describe('Pulso · tope de 12 y orden (decisión del dueño del 29-nov)', () => {
  it('hasta 12 todos los días (también lunes, 1 y 16)', () => {
    expect(TOPE_DIARIO).toBe(12)
    for (const fecha of ['2026-11-27', '2026-11-30', '2026-12-01', '2026-12-16']) {
      expect(armarPulso(entrada(conFondo([], '2026-10-01', '2026-12-15'), { D: fecha })).tope).toBe(12)
    }
  })

  const falsa = (id: Tarjeta['id'], grupo: Tarjeta['grupo'], puntaje: number): Tarjeta => ({
    id, grupo, puntaje, etiqueta: id, cifra: '1', nota: null, cambio: null, secundario: null, frase: id,
    enlace: null, roles: ROLES_PULSO, incompleto: false, compartible: true, contexto: null, fechaDato: '',
  })
  // Todas las tarjetas posibles, desordenadas. Grupo: 0 aviso · 1 ancla · 2 alerta del día · 3 novedades del día ·
  // 4 cierres de calendario (semana → quincena → mes).
  const todas = [
    falsa('G19', 4, 0), falsa('G5', 3, 1), falsa('G17', 4, 0), falsa('G2', 3, 5), falsa('G13', 4, 0), falsa('G9', 2, 0),
    falsa('G16', 4, 0), falsa('G10', 3, 20), falsa('G1', 1, 0), falsa('G12', 4, 0), falsa('G18', 4, 0), falsa('G3', 3, 4),
    falsa('G7', 3, 1.5), falsa('G11', 0, 0), falsa('G8', 3, 1), falsa('G6', 3, 2), falsa('G4', 3, 0.5),
  ]
  it('orden: aviso, ancla, alerta, lo del día por puntaje; después semana → quincena → mes', () => {
    expect(ids(seleccionar(todas, 99))).toEqual([
      'G11', 'G1', 'G9', 'G10', 'G2', 'G3', 'G6', 'G7', 'G5', 'G8', 'G4',
      'G13', 'G12', 'G16', 'G17', 'G18', 'G19',
    ])
  })
  it('se corta en 12 desde el final (lo de mes es lo primero que queda afuera); G11 no cuenta', () => {
    const doce = seleccionar(todas, TOPE_DIARIO)
    expect(doce.filter(t => t.id !== 'G11')).toHaveLength(12)
    expect(ids(doce)).toEqual(['G11', 'G1', 'G9', 'G10', 'G2', 'G3', 'G6', 'G7', 'G5', 'G8', 'G4', 'G13', 'G12'])
    expect(seleccionar(todas.filter(t => t.id !== 'G11'), 12)).toHaveLength(12)
  })
  it('un cierre de calendario nunca va antes que algo del día, aunque tenga más puntaje', () => {
    const r = seleccionar([falsa('G13', 4, 99), falsa('G4', 3, 0), falsa('G1', 1, 0)], 12)
    expect(ids(r)).toEqual(['G1', 'G4', 'G13'])
  })
  it('no hay mínimo: si solo tres dicen algo, salen tres', () => {
    expect(seleccionar([falsa('G1', 1, 0), falsa('G4', 3, 1)], 12)).toHaveLength(2)
  })
})

describe('Pulso · G1 venta de ayer (ancla) y la comparación', () => {
  it('sale primera, con la venta de ayer y el cambio contra el mismo día de la semana anterior', () => {
    const r = armarPulso(entrada(conFondo([{ fecha: '2026-11-26', facturas: 12, monto: 10_000, pax: 2 }])))
    const g1 = r.tarjetas[0]
    expect(g1.id).toBe('G1')
    expect(g1.cifra).toBe(fi(120_000))
    expect(g1.cambio).toEqual({ texto: '↑ 20 % contra el jueves pasado (19 nov)', tono: 'sube' })
    expect(g1.frase).toBe(`Ayer se vendieron ${fi(120_000)}: 20 % más que el jueves pasado.`)
    expect(g1.etiqueta).toBe('venta de ayer · Local Ejemplo')
  })
  it('una baja va en laca y dice «menos»', () => {
    const g1 = armarPulso(entrada(conFondo([{ fecha: '2026-11-26', facturas: 8, monto: 10_000, pax: 2 }]))).tarjetas[0]
    expect(g1.cambio).toEqual({ texto: '↓ 20 % contra el jueves pasado (19 nov)', tono: 'baja' })
    expect(g1.frase).toContain('20 % menos que el jueves pasado')
  })
  it('sin ventas en la base: «sin comparación», nunca 0 ni −100 %', () => {
    const dias = conFondo([]).filter(d => d.fecha !== '2026-11-19')
    const g1 = armarPulso(entrada(dias)).tarjetas[0]
    expect(g1.cambio).toEqual({ texto: 'sin comparación', tono: 'gris' })
    expect(g1.frase).toContain('No hay con qué comparar')
  })
  it('ayer sin ventas: una sola tarjeta «Ayer no hubo ventas en {local}»', () => {
    const dias = conFondo([]).filter(d => d.fecha !== '2026-11-26')
    const r = armarPulso(entrada(dias))
    expect(ids(r.tarjetas)).toEqual(['G0'])
    expect(r.tarjetas[0].frase).toBe('Ayer no hubo ventas en Local Ejemplo.')
  })
})

describe('Pulso · reglas de relevancia (§2.1)', () => {
  it('G2 personas: sale con un cambio de 10 % o más; con 5 %, no', () => {
    const sube = armarPulso(entrada(conFondo([{ fecha: '2026-11-26', facturas: 10, monto: 10_000, pax: 3 }])))
    expect(de(sube.tarjetas, 'G2')?.frase).toBe('Entraron 30 personas, 10 más que el jueves pasado.')
    // 21 contra 20 personas = 5 %: no dice nada nuevo.
    const casi = conFondo([{ fecha: '2026-11-26', facturas: 10, monto: 10_000, pax: 2 }])
    casi.push({ fecha: '2026-11-26', facturas: 0, monto: 0, pax: 0 })
    const l = lecturaDe(casi)
    const t0 = l.tickets.find(t => t.id === '2026-11-26-0')!
    ;(t0 as { pax: number }).pax = 3; (t0 as { pax_articulo: number }).pax_articulo = 3
    const r = armarPulso({ ...entrada([]), lectura: armarLectura(l.tickets, l.lineas) })
    expect(de(r.tarjetas, 'G2')).toBeUndefined()
  })

  it('G3 venta por persona: cambio de 5 % o más y 100 personas o más de cada lado; con menos, no compite', () => {
    // Ayer: 60 facturas de ₡12.000 con 2 personas (120 personas, ₡6.000) contra 60 de ₡10.000 (₡5.000): +20 %.
    const grande = [
      ...conFondo([], '2026-10-01', '2026-11-25').map(d => ({ ...d, facturas: 60 })),
      { fecha: '2026-11-26', facturas: 60, monto: 12_000, pax: 2 },
    ]
    const g3 = de(armarPulso(entrada(grande)).tarjetas, 'G3')
    expect(g3?.cifra).toBe(fi(6_000))
    expect(g3?.cambio?.texto).toBe('↑ 20 % contra el jueves pasado (19 nov)')
    expect(g3?.frase).toBe(`Cada persona dejó ${fi(6_000)}: 20 % más que el jueves pasado. Entró la misma gente.`)
    // El mismo cambio con 24 personas: muestra chica, no sale.
    const chica = conFondo([{ fecha: '2026-11-26', facturas: 12, monto: 12_000, pax: 2 }]).map(d =>
      d.fecha === '2026-11-26' ? d : { ...d, facturas: 12 })
    expect(de(armarPulso(entrada(chica)).tarjetas, 'G3')).toBeUndefined()
  })

  it('G5 lo más pedido: por UNIDADES y solo comida (D11 = A), con la bebida en la frase; menos de 50 unidades, no sale', () => {
    const ayer = rpcProductos([
      prod('Rollo Ejemplo', 30, 30 * 500_000), prod('Plato Caro Ejemplo', 25, 25 * 2_000_000),
      prod('Entrada Ejemplo', 10, 10 * 400_000), prod('Bebida Ejemplo', 80, 80 * 300_000, 'bebida'),
    ])
    const base = rpcProductos([prod('Plato Caro Ejemplo', 30, 1), prod('Rollo Ejemplo', 20, 1)])
    const r = armarPulso(entrada(conFondo([]), { productos: { ayer, base } }))
    const g5 = de(r.tarjetas, 'G5')!
    expect(g5.cifra).toBe('30')
    expect(g5.frase).toBe('El más pedido fue Rollo Ejemplo: 30 unidades. Segundo, Plato Caro Ejemplo. En bebidas, Bebida Ejemplo (80).')
    expect(g5.cambio?.texto).toBe('primero nuevo: el jueves pasado iba 2.º')
    const poco = rpcProductos([prod('Rollo Ejemplo', 30, 1), prod('Entrada Ejemplo', 19, 1), prod('Bebida Ejemplo', 99, 1, 'bebida')])
    expect(de(armarPulso(entrada(conFondo([]), { productos: { ayer: poco, base } })).tarjetas, 'G5')).toBeUndefined()
  })

  it('G5: si no se pudo leer productos, no sale y cuenta como tarjeta que falló', () => {
    const r = armarPulso(entrada(conFondo([]), { productos: null }))
    expect(de(r.tarjetas, 'G5')).toBeUndefined()
    expect(r.fallidas).toBe(1)
  })
})

describe('Pulso · G4 quincena a la fecha, en hora CR', () => {
  it('compara contra la misma quincena del mes anterior A LA MISMA FECHA (16–26 oct), no entera', () => {
    // Octubre 27–31 con mucha venta: si la base no se recortara, la quincena «bajaría».
    const dias = conFondo([...rangoDe('2026-10-27', '2026-10-31', 100, 10_000, 2)])
    const g4 = de(armarPulso(entrada(dias)).tarjetas, 'G4')!
    expect(g4.cifra).toBe(fi(11 * 100_000))
    expect(g4.cambio?.texto).toBe('= parejo con la 2.ª quincena de octubre a la misma fecha (16–26 oct)')
    expect(g4.frase).toBe(`La 2.ª quincena de noviembre va en ${fi(1_100_000)}, pareja con la 2.ª quincena de octubre a la misma fecha (16–26 oct).`)
    expect(g4.grupo).toBe(3)
  })

  it('reloj a las 23:30 CR del 15 (05:30 UTC del 16): el Pulso es del 15 y la quincena va del 1 al 14', () => {
    const fecha = fechaDelPulso(new Date('2026-11-16T05:30:00Z'))
    const p = periodosDelPulso(fecha)
    expect(p.quincena).toMatchObject({ desde: '2026-11-01', hasta: '2026-11-14', enCurso: true })
    expect(p.quincena.bases.anteriorEquivalente).toMatchObject({ desde: '2026-10-01', hasta: '2026-10-14' })
  })

  it('el 16 desde las 06:00 CR: la 1.ª quincena cerró y sale UNA tarjeta, G16 (cierre), no G4', () => {
    const fecha = fechaDelPulso(new Date('2026-11-16T12:00:00Z'))
    expect(fecha).toBe('2026-11-16')
    // Ayer (15) con más gente: G2 sale; el cierre va DESPUÉS de lo del día.
    const dias = conFondo([{ fecha: '2026-11-15', facturas: 10, monto: 10_000, pax: 3 }], '2026-10-01', '2026-11-15')
    const r = armarPulso(entrada(dias, { D: fecha }))
    expect(de(r.tarjetas, 'G4')).toBeUndefined()
    const g16 = de(r.tarjetas, 'G16')!
    expect(g16.etiqueta).toBe('cierre de quincena · Local Ejemplo')
    expect(g16.grupo).toBe(4)
    expect(g16.cifra).toBe(fi(15 * 100_000))
    expect(g16.cambio?.texto).toBe('= parejo por día con la 1.ª quincena de octubre (1–15 oct)')
    // El 16-nov-2026 es lunes: también cierra la semana. Orden: lo del día, semana, quincena.
    expect(ids(r.tarjetas)).toEqual(['G1', 'G2', 'G13', 'G12', 'G16'])
  })

  it('los días 1 y 2 de la quincena no sale (es casi la de ayer)', () => {
    const r = armarPulso(entrada(conFondo([], '2026-10-01', '2026-11-17'), { D: '2026-11-18' }))   // N = 17: día 2
    expect(de(r.tarjetas, 'G4')).toBeUndefined()
    const r3 = armarPulso(entrada(conFondo([], '2026-10-01', '2026-11-18'), { D: '2026-11-19' }))  // N = 18: día 3
    expect(de(r3.tarjetas, 'G4')).toBeDefined()
  })
})

describe('Pulso · paridad con «Resumen» (§8: la misma función, el mismo número)', () => {
  const fx = datos('2026-09-01', 90)
  const L: Lectura = armarLectura(fx.tickets, fx.lineas, {})
  const D2 = '2026-11-20'
  it('G1 = «Resumen» con «Ayer»; G4 = «Resumen» con «Quincena»', () => {
    const r = armarPulso({ D: D2, nombreLocal: 'Local Ejemplo', periodos: periodosDelPulso(D2), lectura: L, productos: null, latido: 'ok' })
    const ayer = calcularPeriodo({ tipo: 'ayer', ancla: D2 })
    const quincena = calcularPeriodo({ tipo: 'quincena', ancla: D2 })
    expect(de(r.tarjetas, 'G1')!.cifra).toBe(fi(cifrasDelRango(L, ayer).totales.ventaNeta))
    expect(de(r.tarjetas, 'G4')!.cifra).toBe(fi(cifrasDelRango(L, quincena).totales.ventaNeta))
  })
  it('misma entrada, mismo feed', () => {
    const e = { D: D2, nombreLocal: 'Local Ejemplo', periodos: periodosDelPulso(D2), lectura: L, productos: null, latido: 'ok' as const }
    expect(armarPulso(e)).toEqual(armarPulso({ ...e, periodos: periodosDelPulso(D2) }))
  })
})

describe('Pulso · aviso del PoS (G11) y privacidad', () => {
  it('latido: ok solo si el PoS leyó después del cierre de ayer (00:00 CR)', () => {
    expect(estadoLatido('2026-11-27T06:05:00Z', '2026-11-26', true)).toBe('ok')          // 00:05 CR del 27
    expect(estadoLatido('2026-11-27T05:55:00Z', '2026-11-26', true)).toBe('incompleto')  // 23:55 CR del 26
    expect(estadoLatido(null, '2026-11-26', true)).toBe('incompleto')
    expect(estadoLatido('2026-11-27T06:05:00Z', '2026-11-26', false)).toBe('desconocido')
  })
  it('con el latido atrasado, G11 va primero, no cuenta para el tope y las demás salen como «dato incompleto»', () => {
    const r = armarPulso(entrada(conFondo([{ fecha: '2026-11-26', facturas: 10, monto: 10_000, pax: 3 }]), { latido: 'incompleto' }))
    expect(r.tarjetas[0].id).toBe('G11')
    expect(r.tarjetas[1].id).toBe('G1')
    expect(r.tarjetas.slice(1).every(t => t.incompleto)).toBe(true)
  })
  it('ninguna tarjeta de gerencia lleva nombres de personas (ni las de los saloneros de la lectura)', () => {
    const nombres = { '026': 'Ana Ficticia', '027': 'Luis Ficticio' }
    const { tarjetas } = candidatas(entrada(conFondo([{ fecha: '2026-11-26', facturas: 10, monto: 10_000, pax: 3 }]), {}, nombres))
    const texto = JSON.stringify(tarjetas)
    expect(texto).not.toMatch(/Ana|Luis|Fictici/)
    for (const t of tarjetas) expect([...t.roles].sort()).toEqual(['contador', 'manager', 'owner'])
  })
})

describe('Pulso · G16 (G4 el día 1): venta POR DÍA, no el total (la 2.ª quincena cambia de largo según el mes)', () => {
  // Venta pareja todos los días (₡100.000): el total de la 2.ª quincena cambia solo por el largo del mes.
  it.each([
    ['2026-12-01', '16–30 nov', '16–31 oct', 15, 'noviembre', 'octubre'],    // 30 contra 31 días
    ['2026-03-01', '16–28 feb', '16–31 ene', 13, 'febrero', 'enero'],        // 28 contra 31 días
    ['2026-04-01', '16–31 mar', '16–28 feb', 16, 'marzo', 'febrero'],        // 31 contra 28 días
  ])('D = %s: «parejo por día» contra (%s vs %s)', (fecha, _q, fechasBase, dias, mes, mesBase) => {
    const dias0 = rangoDe('2026-01-01', '2026-11-30', 10, 10_000, 2).concat(rangoDe('2025-12-01', '2025-12-31', 10, 10_000, 2))
    const r = armarPulso(entrada(dias0, { D: fecha }))
    expect(de(r.tarjetas, 'G4')).toBeUndefined()
    const g4 = de(r.tarjetas, 'G16')!
    expect(g4.grupo).toBe(4)
    expect(g4.cifra).toBe(fi(dias * 100_000))
    expect(g4.cambio).toEqual({ texto: `= parejo por día con la 2.ª quincena de ${mesBase} (${fechasBase})`, tono: 'gris' })
    expect(g4.frase).toBe(`La 2.ª quincena de ${mes} cerró en ${fi(dias * 100_000)} (${fi(100_000)} por día abierto), pareja por día con la 2.ª quincena de ${mesBase} (${fechasBase}).`)
    expect(g4.puntaje).toBe(0)
  })
  it('una suba real por día se ve, aunque el total sea menor por el largo del mes', () => {
    // Febrero 16–28: ₡110.000 por día (13 días) contra enero 16–31: ₡100.000 por día (16 días).
    const dias0 = conFondo(rangoDe('2026-02-16', '2026-02-28', 11, 10_000, 2), '2026-01-01', '2026-02-28')
    const g4 = de(armarPulso(entrada(dias0, { D: '2026-03-01' })).tarjetas, 'G16')!
    expect(g4.cambio).toEqual({ texto: '↑ 10 % por día contra la 2.ª quincena de enero (16–31 ene)', tono: 'sube' })
  })
  it('«Ver en Ventas» abre el rango exacto de la quincena de la tarjeta', () => {
    const g4 = de(armarPulso(entrada(conFondo([]))).tarjetas, 'G4')!
    expect(g4.enlace).toEqual({ tab: 'resumen', p: 'rango', desde: '2026-11-16', hasta: '2026-11-26' })
  })
})

describe('Pulso · bordes que pidió el verificador', () => {
  it('G3: con 100 personas o más ayer pero menos de 100 en la base, no sale (muestra chica en la base)', () => {
    // Ayer 60 facturas × 2 personas = 120; base (jueves 19) 40 × 2 = 80. Cambio de venta por persona +20 %.
    const dias0 = [
      ...rangoDe('2026-10-01', '2026-11-25', 60, 10_000, 2).map(d => (d.fecha === '2026-11-19' ? { ...d, facturas: 40 } : d)),
      { fecha: '2026-11-26', facturas: 60, monto: 12_000, pax: 2 },
    ]
    expect(de(armarPulso(entrada(dias0)).tarjetas, 'G3')).toBeUndefined()
    // Control: con la base en 60 facturas (120 personas) sí sale.
    const control = dias0.map(d => (d.fecha === '2026-11-19' ? { ...d, facturas: 60 } : d))
    expect(de(armarPulso(entrada(control)).tarjetas, 'G3')).toBeDefined()
  })
  it('latido en el borde exacto: 00:00:00 CR del día siguiente es «ok»; un segundo antes, «incompleto»', () => {
    expect(estadoLatido('2026-11-27T06:00:00Z', '2026-11-26', true)).toBe('ok')
    expect(estadoLatido('2026-11-27T00:00:00-06:00', '2026-11-26', true)).toBe('ok')
    expect(estadoLatido('2026-11-27T05:59:59Z', '2026-11-26', true)).toBe('incompleto')
  })
})
