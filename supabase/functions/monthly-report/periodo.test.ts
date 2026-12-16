// Período del reporte (periodo.ts) — decisión del dueño del 15-dic-2026 (reemplaza la del 16-nov de «1 al 14»):
//   · cron jobid 4 (`0 8 1,16 * *` = 02:00 CR de los días 1 y 16, body {"periodo":"quincena"}, mig 268): la última
//     quincena completa en CR. El 16 → Q1 (1–15) del mes en curso; el 1 → Q2 (16–último día) del mes anterior.
//     Cada una vs la misma quincena del mes anterior.
//   · cron jobid 3 (día 1, body {}): mes anterior completo vs el mes previo (sin cambios).
// Datos ficticios: no hay montos ni nombres acá, solo fechas y textos.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import {
  elegirPeriodo, planReporte, quincenaCompleta, quincenaPorDefectoCR, rangoQuincena, diaActualCR, mesLargo,
  diasDelRango, nombreQuincena, ULTIMO_DIA_Q1,
} from './periodo'

const ok = (periodo: unknown, ym: string, cuando: string, quincena?: unknown) => {
  const r = elegirPeriodo(periodo, ym, new Date(cuando), quincena)
  if (!r.ok) throw new Error(`esperaba ok, vino ${r.code}`)
  return r.plan
}

// Cron de los días 1 y 16 a las 02:00 CR (08:00 UTC): body {"periodo":"quincena"}, sin month ni quincena.
type CasoQ = { cuando: string; ym: string; q: 'q1' | 'q2'; desde: string; hasta: string; cDesde: string; cHasta: string
  dias: number; diasC: number; etiqueta: string; comparacion: string }
const QUINCENAS: CasoQ[] = [
  // Día 16 → Q1 del mes en curso.
  { cuando: '2026-12-16T08:00:00Z', ym: '2026-12', q: 'q1', desde: '2026-12-01', hasta: '2026-12-15', cDesde: '2026-11-01', cHasta: '2026-11-15',
    dias: 15, diasC: 15, etiqueta: '1.ª quincena (1–15) de diciembre de 2026', comparacion: 'vs 1.ª quincena (1–15) de noviembre' },
  { cuando: '2027-01-16T08:00:00Z', ym: '2027-01', q: 'q1', desde: '2027-01-01', hasta: '2027-01-15', cDesde: '2026-12-01', cHasta: '2026-12-15',
    dias: 15, diasC: 15, etiqueta: '1.ª quincena (1–15) de enero de 2027', comparacion: 'vs 1.ª quincena (1–15) de diciembre de 2026' },   // 16-dic: con el año
  { cuando: '2026-02-16T08:00:00Z', ym: '2026-02', q: 'q1', desde: '2026-02-01', hasta: '2026-02-15', cDesde: '2026-01-01', cHasta: '2026-01-15',
    dias: 15, diasC: 15, etiqueta: '1.ª quincena (1–15) de febrero de 2026', comparacion: 'vs 1.ª quincena (1–15) de enero' },
  // Día 1 → Q2 del mes anterior: 31 días (diciembre, cambio de año, vs noviembre de 30).
  { cuando: '2027-01-01T08:00:00Z', ym: '2026-12', q: 'q2', desde: '2026-12-16', hasta: '2026-12-31', cDesde: '2026-11-16', cHasta: '2026-11-30',
    dias: 16, diasC: 15, etiqueta: '2.ª quincena (16–31) de diciembre de 2026', comparacion: 'vs 2.ª quincena (16–30) de noviembre' },
  // 30 días (noviembre vs octubre de 31).
  { cuando: '2026-12-01T08:00:00Z', ym: '2026-11', q: 'q2', desde: '2026-11-16', hasta: '2026-11-30', cDesde: '2026-10-16', cHasta: '2026-10-31',
    dias: 15, diasC: 16, etiqueta: '2.ª quincena (16–30) de noviembre de 2026', comparacion: 'vs 2.ª quincena (16–31) de octubre' },
  // Febrero de 28 (2026) y de 29 (2028, bisiesto), vs enero de 31.
  { cuando: '2026-03-01T08:00:00Z', ym: '2026-02', q: 'q2', desde: '2026-02-16', hasta: '2026-02-28', cDesde: '2026-01-16', cHasta: '2026-01-31',
    dias: 13, diasC: 16, etiqueta: '2.ª quincena (16–28) de febrero de 2026', comparacion: 'vs 2.ª quincena (16–31) de enero' },
  { cuando: '2028-03-01T08:00:00Z', ym: '2028-02', q: 'q2', desde: '2028-02-16', hasta: '2028-02-29', cDesde: '2028-01-16', cHasta: '2028-01-31',
    dias: 14, diasC: 16, etiqueta: '2.ª quincena (16–29) de febrero de 2028', comparacion: 'vs 2.ª quincena (16–31) de enero' },
  // Marzo: su comparada es la Q2 de febrero (28 / 29).
  { cuando: '2026-04-01T08:00:00Z', ym: '2026-03', q: 'q2', desde: '2026-03-16', hasta: '2026-03-31', cDesde: '2026-02-16', cHasta: '2026-02-28',
    dias: 16, diasC: 13, etiqueta: '2.ª quincena (16–31) de marzo de 2026', comparacion: 'vs 2.ª quincena (16–28) de febrero' },
  { cuando: '2028-04-01T08:00:00Z', ym: '2028-03', q: 'q2', desde: '2028-03-16', hasta: '2028-03-31', cDesde: '2028-02-16', cHasta: '2028-02-29',
    dias: 16, diasC: 14, etiqueta: '2.ª quincena (16–31) de marzo de 2028', comparacion: 'vs 2.ª quincena (16–29) de febrero' },
]

describe('cron de los días 1 y 16 → la última quincena completa vs la misma del mes anterior', () => {
  for (const c of QUINCENAS) {
    it(`${c.cuando} → ${c.q} ${c.desde}…${c.hasta} vs ${c.cDesde}…${c.cHasta}`, () => {
      const p = ok('quincena', '', c.cuando)
      expect(p.periodo).toBe('quincena')
      expect(p.quincena).toBe(c.q)
      expect(p.ym).toBe(c.ym)
      expect(p.rango).toEqual({ desde: c.desde, hasta: c.hasta })
      expect(p.rangoComparado).toEqual({ desde: c.cDesde, hasta: c.cHasta })
      expect(p.dias).toBe(c.dias)
      expect(p.diasComparado).toBe(c.diasC)
      expect(p.etiqueta).toBe(c.etiqueta)
      expect(p.titulo).toBe(`Reporte ${c.etiqueta}`)
      expect(p.comparacion).toBe(c.comparacion)
      expect(p.asuntoVentas).toBe(`📈 Satori — Ventas · Reporte ${c.etiqueta}`)
      expect(p.asuntoPropinas).toBe(`💰 Satori — Propinas · Reporte ${c.etiqueta}`)
      expect(p.asuntoVentas).not.toMatch(/mensual/)
      // Explícito = lo mismo.
      expect(ok('quincena', c.ym, c.cuando, c.q)).toEqual(p)
    })
  }

  it('Q1 + Q2 cubren el mes entero, sin huecos ni días repetidos, en todos los meses de 2026 a 2028', () => {
    for (const y of [2026, 2027, 2028]) for (let m = 1; m <= 12; m++) {
      const ym = `${y}-${String(m).padStart(2, '0')}`
      const q1 = rangoQuincena(ym, 'q1'), q2 = rangoQuincena(ym, 'q2')
      const ultimo = new Date(Date.UTC(y, m, 0)).getUTCDate()
      expect(q1).toEqual({ desde: `${ym}-01`, hasta: `${ym}-15` })
      expect(q2.desde).toBe(`${ym}-16`)
      expect(q2.hasta).toBe(`${ym}-${ultimo}`)
      expect(diasDelRango(q1) + diasDelRango(q2)).toBe(ultimo)
      expect(diasDelRango(q2)).toBeGreaterThanOrEqual(13)
      expect(diasDelRango(q2)).toBeLessThanOrEqual(16)
    }
  })
})

// Cron del 1: body {} (sin periodo) → mensual de siempre.
const MENSUALES: Array<{ cuando: string; ym: string; hasta: string; cDesde: string; cHasta: string; mes: string; prev: string }> = [
  { cuando: '2026-12-01T08:00:00Z', ym: '2026-11', hasta: '2026-11-30', cDesde: '2026-10-01', cHasta: '2026-10-31', mes: 'noviembre de 2026', prev: 'octubre' },
  { cuando: '2027-03-01T08:00:00Z', ym: '2027-02', hasta: '2027-02-28', cDesde: '2027-01-01', cHasta: '2027-01-31', mes: 'febrero de 2027', prev: 'enero' },
  // 16-dic (menor de #556): enero vs diciembre del año anterior → con el año
  { cuando: '2027-02-01T08:00:00Z', ym: '2027-01', hasta: '2027-01-31', cDesde: '2026-12-01', cHasta: '2026-12-31', mes: 'enero de 2027', prev: 'diciembre de 2026' },
]

describe('cron del día 1 → mes anterior completo (intacto)', () => {
  for (const c of MENSUALES) {
    for (const periodo of [undefined, null, '', 'mes']) {
      it(`${c.cuando} periodo=${JSON.stringify(periodo)} → ${c.ym}-01…${c.hasta} vs ${c.cDesde}…${c.cHasta}`, () => {
        const p = ok(periodo, '', c.cuando)
        expect(p.periodo).toBe('mes')
        expect(p.ym).toBe(c.ym)
        expect(p.rango).toEqual({ desde: `${c.ym}-01`, hasta: c.hasta })
        expect(p.rangoComparado).toEqual({ desde: c.cDesde, hasta: c.cHasta })
        expect(p.titulo).toBe(`Reporte mensual de ${c.mes}`)
        expect(p.comparacion).toBe(`vs mes anterior (${c.prev})`)
        expect(p.asuntoVentas).toBe(`📈 Satori — Ventas · Reporte mensual de ${c.mes}`)
        expect(p.asuntoPropinas).toBe(`💰 Satori — Propinas · Reporte mensual de ${c.mes}`)
      })
    }
  }

  it('los días 1 y 16 SIN periodo siguen siendo el mensual (la quincena la pide el cron, no la fecha)', () => {
    expect(ok(undefined, '', '2027-01-01T08:00:00Z').rango).toEqual({ desde: '2026-12-01', hasta: '2026-12-31' })
    const p = ok(undefined, '', '2026-12-16T08:00:00Z')
    expect(p.periodo).toBe('mes')
    expect(p.rango).toEqual({ desde: '2026-11-01', hasta: '2026-11-30' })
  })

  it('month explícito + mes: igual que antes', () => {
    const p = ok('mes', '2026-09', '2026-11-20T18:00:00Z')
    expect(p.rango).toEqual({ desde: '2026-09-01', hasta: '2026-09-30' })
    expect(p.rangoComparado).toEqual({ desde: '2026-08-01', hasta: '2026-08-31' })
  })
})

describe('quincena: bordes en hora CR y validación', () => {
  it('15-dic 23:59 CR (16-dic 05:59 UTC): la Q1 de diciembre aún no terminó → por defecto la Q2 de noviembre', () => {
    const cuando = '2026-12-16T05:59:00Z'
    expect(diaActualCR(new Date(cuando))).toBe(15)
    expect(quincenaPorDefectoCR(new Date(cuando))).toEqual({ ym: '2026-11', q: 'q2' })
    expect(quincenaCompleta('2026-12', 'q1', new Date(cuando))).toBe(false)
    expect(ok('quincena', '', cuando).rango).toEqual({ desde: '2026-11-16', hasta: '2026-11-30' })
    const r = elegirPeriodo('quincena', '2026-12', new Date(cuando), 'q1')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.code).toBe('quincena_incompleta')
  })
  it('16-dic 00:00 CR (06:00 UTC): ya es la Q1 de diciembre, que incluye el 15', () => {
    const cuando = '2026-12-16T06:00:00Z'
    expect(diaActualCR(new Date(cuando))).toBe(16)
    expect(quincenaPorDefectoCR(new Date(cuando))).toEqual({ ym: '2026-12', q: 'q1' })
    expect(ok('quincena', '', cuando).rango).toEqual({ desde: '2026-12-01', hasta: '2026-12-15' })
  })
  it('31-dic 23:59 CR (01-ene 05:59 UTC): todavía no cerró la Q2 de diciembre → sigue la Q1 de diciembre', () => {
    const cuando = '2027-01-01T05:59:00Z'
    expect(quincenaPorDefectoCR(new Date(cuando))).toEqual({ ym: '2026-12', q: 'q1' })
    const r = elegirPeriodo('quincena', '2026-12', new Date(cuando), 'q2')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.code).toBe('quincena_incompleta')
  })
  it('1-ene 00:00 CR (06:00 UTC): la Q2 de diciembre, comparada con la Q2 de noviembre', () => {
    const p = ok('quincena', '', '2027-01-01T06:00:00Z')
    expect(p.rango).toEqual({ desde: '2026-12-16', hasta: '2026-12-31' })
    expect(p.rangoComparado).toEqual({ desde: '2026-11-16', hasta: '2026-11-30' })
  })
  it('re-intento tardío (2 y 17, mediodía CR) manda la misma quincena que el cron', () => {
    expect(ok('quincena', '', '2026-12-17T18:00:00Z').rango).toEqual({ desde: '2026-12-01', hasta: '2026-12-15' })
    expect(ok('quincena', '', '2027-01-02T18:00:00Z').rango).toEqual({ desde: '2026-12-16', hasta: '2026-12-31' })
  })
  it('month sin quincena → la última completa de ese mes; quincena sin month → la última completa de ese número', () => {
    expect(ok('quincena', '2026-10', '2026-12-10T18:00:00Z').quincena).toBe('q2')
    expect(ok('quincena', '2026-12', '2026-12-20T18:00:00Z').quincena).toBe('q1')
    expect(elegirPeriodo('quincena', '2026-12', new Date('2026-12-10T18:00:00Z')).ok).toBe(false)
    expect(ok('quincena', '', '2026-12-10T18:00:00Z', 'q1').rango).toEqual({ desde: '2026-11-01', hasta: '2026-11-15' })
    expect(ok('quincena', '', '2026-12-20T18:00:00Z', 'q1').rango).toEqual({ desde: '2026-12-01', hasta: '2026-12-15' })
    expect(ok('quincena', '', '2026-12-20T18:00:00Z', 'q2').rango).toEqual({ desde: '2026-11-16', hasta: '2026-11-30' })
  })
  it('periodo desconocido → 400 periodo; quincena desconocida → 400 quincena; quincena con «mes» → 400 quincena', () => {
    for (const bad of ['quincenal', 'QUINCENA', 2, true, {}]) {
      const r = elegirPeriodo(bad, '', new Date('2026-12-16T08:00:00Z'))
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.code).toBe('periodo')
    }
    for (const bad of ['q3', 'Q1', 1, '2026-12-1', true]) {
      const r = elegirPeriodo('quincena', '', new Date('2026-12-16T08:00:00Z'), bad)
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.code).toBe('quincena')
    }
    const r = elegirPeriodo('mes', '', new Date('2026-12-16T08:00:00Z'), 'q1')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.code).toBe('quincena')
  })
  it('la Q1 corta en el 15 en todos los meses; rango inválido tira', () => {
    expect(ULTIMO_DIA_Q1).toBe(15)
    expect(rangoQuincena('2027-02', 'q1')).toEqual({ desde: '2027-02-01', hasta: '2027-02-15' })
    expect(() => rangoQuincena('2027-13', 'q2')).toThrow()
    expect(nombreQuincena('2028-02', 'q2')).toBe('2.ª quincena (16–29)')
  })
  it('mesLargo y planReporte del mensual de enero comparan con diciembre del año anterior', () => {
    expect(mesLargo('2027-01')).toBe('enero de 2027')
    expect(planReporte('mes', '2027-01').rangoComparado).toEqual({ desde: '2026-12-01', hasta: '2026-12-31' })
    // (16-dic, menor de #556) la comparación de enero dice el año; la de febrero (mismo año) no
    expect(planReporte('mes', '2027-01').comparacion).toBe('vs mes anterior (diciembre de 2026)')
    expect(planReporte('quincena', '2027-01', 'q2').comparacion).toBe('vs 2.ª quincena (16–31) de diciembre de 2026')
    expect(planReporte('mes', '2027-02').comparacion).toBe('vs mes anterior (enero)')
    expect(planReporte('quincena', '2026-12', 'q1').comparacion).toBe('vs 1.ª quincena (1–15) de noviembre')
    expect(planReporte('mes', '2027-01').quincena).toBeUndefined()
  })
})

describe('guarda estática: index.ts usa el plan para rangos, comparación y asuntos', () => {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'index.ts'), 'utf8')
  const codigo = src.split('\n').filter(l => !l.trim().startsWith('//')).join('\n')
  it('ventas compara contra plan.rangoComparado y propinas usa plan.rango', () => {
    expect(codigo).toMatch(/calcVentas\(supabase, plan\.rango, plan\.rangoComparado\)/)
    expect(codigo).toMatch(/calcPropinas\(supabase, plan\.rango\)/)
  })
  it('asuntos y fila de comparación salen del plan (no texto fijo «vs mes anterior» ni asunto armado a mano)', () => {
    expect(codigo).toMatch(/send\(plan\.asuntoVentas, html, cc\)/)
    expect(codigo).toMatch(/send\(plan\.asuntoPropinas, html, cc\)/)
    // La fila de comparación vive en la plantilla (plantilla.ts, 16-nov): sale de plan.comparacion.
    const plantilla = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'plantilla.ts'), 'utf8')
      .split('\n').filter(l => !l.trim().startsWith('//')).join('\n')
    expect(plantilla).toMatch(/plan\.comparacion/)
    expect(codigo).toMatch(/buildVentasEmail\(v, plan\)/)
    expect(codigo).not.toMatch(/'vs mes anterior'/)
    expect(plantilla).not.toMatch(/'vs mes anterior'/)
  })
  it('la quincena compara por día: prevDias sale de los días con venta del período COMPARADO y llega a la plantilla', () => {
    expect(codigo).toMatch(/const prevDias = totalesDelPeriodo\(prev\.dias\)\.diasVentas/)
    expect(codigo).toMatch(/diasVentas, prevNeta, prevDias, fechasConVenta,/)
    // «días sin registro»: una fecha entra solo si el día tuvo venta neta > 0 (igual que diasVentas).
    expect(codigo).toMatch(/if \(dayTotal <= 0\) continue\n\s*fechasConVenta\.push\(fecha\)/)
  })
  it('un período inválido corta con 400 antes de leer la base', () => {
    expect(codigo).toMatch(/if \(!elegido\.ok\) return falla\(400, elegido\.code, elegido\.error\)/)
    expect(codigo.indexOf('elegirPeriodo(')).toBeLessThan(codigo.indexOf('await calcVentas('))
    // La quincena del body llega a elegirPeriodo (sin ella, el cron no podría pedir una puntual).
    expect(codigo).toMatch(/elegirPeriodo\(body\.periodo, ym, new Date\(\), body\.quincena\)/)
  })
})
