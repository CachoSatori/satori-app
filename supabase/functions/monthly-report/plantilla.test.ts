// Plantillas de monthly-report (ventas y propinas) con el estándar de reportes adaptado a correo.
// Datos FICTICIOS (plantilla.ejemplo.ts). La vista previa del repo (docs/reportes/previews/) es la «foto»:
// si la plantilla cambia y la vista previa no, esta prueba cae. Para regenerarla:
//   ACTUALIZAR_PREVIEWS=1 npx vitest run supabase/functions/monthly-report/plantilla.test.ts
import { describe, it, expect } from 'vitest'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { buildVentasEmail, buildPropinasEmail, tituloPeriodo, rotuloSemana, diasSinRegistro } from './plantilla.ts'
import { verificarCorreo } from './correo-estandar.verificar.ts'
import { COLOR } from './correo-estandar.ts'
import { ventasEjemplo, propinasEjemplo, planMesEjemplo, planQuincenaEjemplo, planQ1Ejemplo } from './plantilla.ejemplo.ts'

const aqui = dirname(fileURLToPath(import.meta.url))
const previews = join(aqui, '../../../docs/reportes/previews')

function foto(nombre: string, html: string) {
  const ruta = join(previews, nombre)
  if (process.env.ACTUALIZAR_PREVIEWS === '1') writeFileSync(ruta, html)
  expect(existsSync(ruta), `falta ${nombre}: correr con ACTUALIZAR_PREVIEWS=1`).toBe(true)
  expect(html).toBe(readFileSync(ruta, 'utf8'))
}

describe('correo de ventas', () => {
  const html = buildVentasEmail(ventasEjemplo, planMesEjemplo)
  const texto = verificarCorreo(html, { pie: 'Satori, reporte de ventas, octubre de 2026' })

  it('cabecera, título del período y bajada con la conclusión', () => {
    expect(texto).toContain('Satori Reporte de ventas octubre de 2026')
    expect(texto).toContain('Octubre 2026')
    expect(texto).toContain('Se vendieron ₡48.250.000 en 30 días con registro, +18 % vs. mes anterior (septiembre).')
    expect(texto).toContain('El salón hizo el 86 % de la venta y el mejor día de la semana fue el sábado.')
  })
  it('mismas cifras que el correo anterior, con formato del estándar', () => {
    // Ticket por persona: (salón + caja) ÷ pax desde el PoS (16-nov, #245) = (41,3 M + 4,15 M) ÷ 3.120.
    for (const s of ['₡48.250.000', '₡41.300.000', '₡2.800.000', '₡4.150.000', '3.120', '₡14.567', '₡1.608.333', '₡41.000.000']) expect(texto).toContain(s)
    // Variación +18 %: dentro de 70–130 %, va en gris y sin flecha.
    expect(html).not.toContain('▲')
    expect(texto).toContain('Ana Prueba')
    expect(texto).toContain('Roll de ejemplo')
    expect(texto).toContain('612')
  })
  it('una suba de más de 130 % va en musgo con ▲; una baja de menos de 70 % en laca con ▼', () => {
    const sube = buildVentasEmail({ ...ventasEjemplo, prevNeta: 30_000_000 }, planMesEjemplo)
    expect(sube).toContain(`color:${COLOR.musgo};font-weight:600">▲ +61 %`)
    const baja = buildVentasEmail({ ...ventasEjemplo, prevNeta: 80_000_000 }, planMesEjemplo)
    expect(baja).toContain(`color:${COLOR.laca};font-weight:600">▼ −40 %`)
  })
  it('sin mes anterior no inventa variación', () => {
    const h = buildVentasEmail({ ...ventasEjemplo, prevNeta: 0 }, planMesEjemplo)
    expect(h).not.toMatch(/vs\. /)
  })
  it('quincena Q2: título con sus días, comparación por promedio por día (no por total)', () => {
    // Ejemplo ficticio: 30 días con registro y ₡48.250.000 vs 29 días y ₡41.000.000.
    // Por día: 1.608.333 vs 1.413.793 = +13,8 % → «+14 %». Por total sería +18 %: el correo no debe decirlo.
    const q = buildVentasEmail(ventasEjemplo, planQuincenaEjemplo)
    const t = verificarCorreo(q, { pie: 'Satori, reporte de ventas, 2.ª quincena (16–30) de noviembre de 2026' })
    expect(tituloPeriodo(planQuincenaEjemplo)).toBe('2.ª quincena (16–30) de noviembre')
    expect(t).toContain('2.ª quincena (16–30) de noviembre')
    expect(t).toContain('por día, ₡1.608.333, +14 % vs. 2.ª quincena (16–31) de octubre.')
    expect(t).toContain('vs. ₡1.413.793 por día')
    expect(t).toContain('vs. 2.ª quincena (16–31) de octubre: ₡41.000.000 en 29 días')
    expect(t).not.toContain('+18 %')
    // Con los mismos totales y menos días del lado comparado, la variación por día cambia (muerde el denominador).
    const t2 = verificarCorreo(buildVentasEmail({ ...ventasEjemplo, prevDias: 15 }, planQuincenaEjemplo),
      { pie: 'Satori, reporte de ventas, 2.ª quincena (16–30) de noviembre de 2026' })
    // 41.000.000 / 15 = 2.733.333 por día → 1.608.333 es −41 %: baja fuerte, ▼ y en laca.
    expect(t2).toContain('−41 %')
  })
  it('quincena Q1: título «1.ª quincena (1–15)» y tramos rotulados por días (el 15 no queda como «Semana 3»)', () => {
    const v = { ...ventasEjemplo, semanas: [
      { sem: '1', total: 7, dias: 7, avg: 1 }, { sem: '2', total: 7, dias: 7, avg: 1 }, { sem: '3', total: 1, dias: 1, avg: 1 }] }
    const t = verificarCorreo(buildVentasEmail(v, planQ1Ejemplo), { pie: 'Satori, reporte de ventas, 1.ª quincena (1–15) de diciembre de 2026' })
    expect(tituloPeriodo(planQ1Ejemplo)).toBe('1.ª quincena (1–15) de diciembre')
    expect(t).toContain('Días 1–7')
    expect(t).toContain('Días 8–14')
    expect(t).toContain('Día 15')
    expect(t).not.toContain('Semana 3')
    expect(rotuloSemana(planQuincenaEjemplo, '3', 0)).toBe('Días 16–21')
    expect(rotuloSemana(planQuincenaEjemplo, '5', 2)).toBe('Días 29–30')
    expect(rotuloSemana(planMesEjemplo, '5', 4)).toBe('Semana 5')
  })
  it('quincena: «N días sin registro: fechas» junto al promedio por día, solo si faltan días del rango', () => {
    const pie = { pie: 'Satori, reporte de ventas, 2.ª quincena (16–30) de noviembre de 2026' }
    const completo = verificarCorreo(buildVentasEmail(ventasEjemplo, planQuincenaEjemplo), pie)
    expect(completo).not.toContain('sin registro')
    const faltan = ventasEjemplo.fechasConVenta.filter((f) => f !== '2026-11-24' && f !== '2026-11-25')
    const t = verificarCorreo(buildVentasEmail({ ...ventasEjemplo, fechasConVenta: faltan }, planQuincenaEjemplo), pie)
    expect(t).toContain('2 días sin registro: 24 nov 26, 25 nov 26')
    // Uno solo, en singular, y el borde del rango (el 16) cuenta.
    const t1 = verificarCorreo(buildVentasEmail({ ...ventasEjemplo, fechasConVenta: ventasEjemplo.fechasConVenta.filter((f) => f !== '2026-11-16') }, planQuincenaEjemplo), pie)
    expect(t1).toContain('1 día sin registro: 16 nov 26')
    // Q2 de febrero de 2028 (29 días): llega hasta el 29 y no inventa un 30.
    expect(diasSinRegistro({ desde: '2028-02-16', hasta: '2028-02-29' }, [])).toHaveLength(14)
    expect(diasSinRegistro({ desde: '2028-02-16', hasta: '2028-02-29' }, []).at(-1)).toBe('2028-02-29')
    // El mensual no la muestra (su correo no cambia).
    expect(buildVentasEmail({ ...ventasEjemplo, fechasConVenta: [] }, planMesEjemplo)).not.toContain('sin registro')
  })
  it('quincena sin comparado (sin días) no inventa variación ni divide por cero', () => {
    const h = buildVentasEmail({ ...ventasEjemplo, prevNeta: 0, prevDias: 0 }, planQuincenaEjemplo)
    expect(h).not.toMatch(/NaN|Infinity|vs\. /)
  })
  it('escapa nombres que vienen de la base', () => {
    const h = buildVentasEmail({ ...ventasEjemplo, topSal: [{ ...ventasEjemplo.topSal[0], nombre: '<img src=x onerror=1>' }] }, planMesEjemplo)
    expect(h).not.toContain('<img')
  })
  it('vista previa al día', () => foto('monthly-report-ventas.html', html))
})

describe('correo de propinas', () => {
  const html = buildPropinasEmail(propinasEjemplo, planMesEjemplo)
  const texto = verificarCorreo(html, { pie: 'Satori, reporte de propinas, octubre de 2026' })

  it('bajada con la conclusión y cifras clave', () => {
    expect(texto).toContain('Se repartieron ₡6.480.000 en 58 turnos: ₡111.724 por turno en promedio.')
    expect(texto).toContain('El mejor día fue el sábado (₡152.000 por turno) y el más bajo, el lunes (₡84.000).')
    expect(texto).toContain('turnos: 28 mediodía, 30 noche')
    expect(texto).toContain('pozo de barra, 18 % del total')
  })
  it('mismas cifras que el correo anterior', () => {
    for (const s of ['₡85.000', '₡136.667', '₡640.000', '₡24.615', '45 %', 'Saloneros', 'Gerencia']) expect(texto).toContain(s)
    expect(texto).not.toMatch(/take-home|pool/i)
  })
  it('sin turnos no divide por cero', () => {
    const h = buildPropinasEmail({ ...propinasEjemplo, turnos: 0, amCount: 0, pmCount: 0, diasSem: [], semanas: [] }, planMesEjemplo)
    expect(h).not.toMatch(/NaN|Infinity/)
  })
  it('vista previa al día', () => foto('monthly-report-propinas.html', html))
})
