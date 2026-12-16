// Plantillas de monthly-report (ventas y propinas) con el estándar de reportes adaptado a correo.
// Datos FICTICIOS (plantilla.ejemplo.ts). La vista previa del repo (docs/reportes/previews/) es la «foto»:
// si la plantilla cambia y la vista previa no, esta prueba cae. Para regenerarla:
//   ACTUALIZAR_PREVIEWS=1 npx vitest run supabase/functions/monthly-report/plantilla.test.ts
import { describe, it, expect } from 'vitest'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { buildVentasEmail, buildPropinasEmail, tituloPeriodo, rotuloSemana, diasSinRegistro, celdaVariacion } from './plantilla.ts'
import { verificarCorreo } from './correo-estandar.verificar.ts'
import { COLOR } from './correo-estandar.ts'
import { ventasEjemplo, propinasEjemplo, propinasQuincenaEjemplo, planMesEjemplo, planQuincenaEjemplo, planQ1Ejemplo } from './plantilla.ejemplo.ts'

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

// Quincena con comparación (decisión del dueño, 15-dic): la misma quincena del mes anterior.
describe('correo de propinas · quincena vs la misma quincena del mes anterior', () => {
  const pieQ = { pie: 'Satori, reporte de propinas, 2.ª quincena (16–30) de noviembre de 2026' }
  const html = buildPropinasEmail(propinasQuincenaEjemplo, planQuincenaEjemplo)
  const texto = verificarCorreo(html, pieQ)

  it('pozo total con su variación: 3.250.000 vs 3.000.000 = +8 %', () => {
    expect(texto).toContain('₡3.250.000 pozo repartido +8 % vs. ₡3.000.000')
  })
  it('promedio por día con registro, con los días de cada lado: 250.000 (13 días) vs 200.000 (15 días) = +25 %', () => {
    expect(texto).toContain('₡250.000 promedio por día, 13 días con registro +25 % vs. ₡200.000 por día en 15 días')
    expect(texto).toContain('Por día con registro, ₡250.000, +25 % vs. 2.ª quincena (16–31) de octubre.')
    // El promedio por turno pasa a la bajada (la fila de cifras admite 4).
    expect(texto).toContain('₡125.000 por turno en promedio')
    expect(texto).not.toContain('₡125.000 promedio por turno')
  })
  it('«N días sin registro» como en ventas', () => {
    expect(texto).toContain('2 días sin registro: 24 nov 26, 25 nov 26')
    const completo = verificarCorreo(buildPropinasEmail({ ...propinasQuincenaEjemplo,
      fechasConRegistro: Array.from({ length: 15 }, (_, i) => `2026-11-${16 + i}`) }, planQuincenaEjemplo), pieQ)
    expect(completo).not.toContain('sin registro')
    expect(completo).toContain('15 días con registro')
  })
  it('por sector, cada uno con su variación; el que no estaba en el comparado dice «sin datos»', () => {
    // Saloneros 1.560.000 vs 1.500.000 = +4 % (gris) · Cocina 620.000 vs 400.000 = ▲ +55 % · Runners 310.000 vs 500.000 = ▼ −38 %.
    expect(texto).toMatch(/Saloneros .*₡1\.560\.000 48 % \+4 %/)
    expect(html).toContain(`color:${COLOR.musgo};font-weight:600">▲ +55 %`)
    expect(html).toContain(`color:${COLOR.laca};font-weight:600">▼ −38 %`)
    expect(texto).toMatch(/Barra .*₡580\.000 18 % −3 %/)
    expect(texto).toMatch(/Gerencia .*₡180\.000 6 % sin datos/)
  })
  // (16-dic, menor de #556) un sector que estaba en la quincena comparada y en esta no tuvo turnos no desaparece.
  it('sector del comparado sin turnos ahora: fila «sin turnos» al final con lo de antes (no desaparece)', () => {
    const conCajeros = { ...propinasQuincenaEjemplo, prev: { ...propinasQuincenaEjemplo.prev!,
      sectores: [...propinasQuincenaEjemplo.prev!.sectores, { rol: 'cajero', total: 90_000 }, { rol: 'barback', total: 0 }] } }
    const t = verificarCorreo(buildPropinasEmail(conCajeros, planQuincenaEjemplo), pieQ)
    const sector = t.split('Por sector')[1]
    expect(sector).toMatch(/Cajeros sin turnos — antes ₡90\.000/)
    expect(sector.indexOf('Gerencia')).toBeLessThan(sector.indexOf('Cajeros'))   // al final, después de los de ahora
    expect(sector).not.toContain('Barback')                                         // sin propina antes tampoco: no sale
    // Ningún sector ahora (quincena sin turnos) y alguno antes: la sección sale igual, con sus filas «sin turnos».
    const vacia = verificarCorreo(buildPropinasEmail({ ...conCajeros, sectores: [], pool: 0, turnos: 0 }, planQuincenaEjemplo), pieQ)
    expect(vacia).toMatch(/Por sector[\s\S]*Saloneros sin turnos — antes ₡1\.500\.000/)
    expect(vacia).not.toMatch(/NaN|Infinity/)
    // El mensual no cambia (no compara).
    expect(buildPropinasEmail({ ...propinasEjemplo, prev: conCajeros.prev }, planMesEjemplo)).toBe(buildPropinasEmail(propinasEjemplo, planMesEjemplo))
  })
  it('quincena anterior sin datos: dice «sin datos», nunca % infinito ni NaN', () => {
    const h = buildPropinasEmail({ ...propinasQuincenaEjemplo, prev: { pool: 0, dias: 0, sectores: [] } }, planQuincenaEjemplo)
    const t = verificarCorreo(h, pieQ)
    expect(h).not.toMatch(/NaN|Infinity|∞/)
    expect(t).toContain('₡3.250.000 pozo repartido vs. 2.ª quincena (16–31) de octubre: sin datos')
    expect(t).toContain('13 días con registro vs. 2.ª quincena (16–31) de octubre: sin datos')
    expect(t).toContain('Por día con registro, ₡250.000; vs. 2.ª quincena (16–31) de octubre: sin datos.')
    expect(t).toMatch(/Saloneros .*48 % sin datos/)
    expect(t).not.toMatch(/[+−]\d+ % vs\./)
    // Turnos del comparado sin pozo (todo en cero) también es «sin datos».
    const cero = buildPropinasEmail({ ...propinasQuincenaEjemplo, prev: { pool: 0, dias: 3, sectores: [] } }, planQuincenaEjemplo)
    expect(cero).not.toMatch(/NaN|Infinity/)
    expect(cero).toContain('sin datos')
    expect(celdaVariacion(100, 0)).toContain('sin datos')
  })
  it('no agrega nada por persona del comparado (la tabla por persona queda igual que hoy)', () => {
    const sinPrev = buildPropinasEmail({ ...propinasQuincenaEjemplo, prev: { pool: 3_000_000, dias: 15, sectores: [] } }, planQuincenaEjemplo)
    const tabla = (h: string) => h.split('Lo que se llevó cada uno')[1].split('Por sector')[0]
    expect(tabla(html)).toBe(tabla(sinPrev))
  })
  it('el mensual no compara (el correo es el de siempre, aunque llegue un comparado)', () => {
    const mes = buildPropinasEmail({ ...propinasEjemplo, prev: { pool: 1, dias: 1, sectores: [] } }, planMesEjemplo)
    expect(mes).toBe(buildPropinasEmail(propinasEjemplo, planMesEjemplo))
    expect(mes).not.toContain('sin datos')
  })
  it('Q1 de diciembre vs Q1 de noviembre: rótulos de la Q1', () => {
    const t = verificarCorreo(buildPropinasEmail({ ...propinasQuincenaEjemplo,
      fechasConRegistro: Array.from({ length: 15 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`) }, planQ1Ejemplo),
    { pie: 'Satori, reporte de propinas, 1.ª quincena (1–15) de diciembre de 2026' })
    expect(t).toContain('vs. 1.ª quincena (1–15) de noviembre')
    expect(t).toContain('15 días con registro')
    expect(t).not.toContain('sin registro')
  })
  it('vista previa al día', () => foto('monthly-report-propinas-quincena.html', html))
})
