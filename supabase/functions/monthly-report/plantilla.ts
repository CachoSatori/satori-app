// ─────────────────────────────────────────────────────────────────────────────────────────────
//  Plantillas de los dos correos de monthly-report (ventas y propinas), con el estándar de reportes
//  Satori adaptado a correo (correo-estandar.ts). SOLO forma y redacción: las cifras llegan ya
//  calculadas por index.ts (calcVentas / calcPropinas) y acá no se calcula nada nuevo, salvo porcentajes
//  y promedios de presentación que el correo anterior ya mostraba.
//
//  Los tipos de entrada son estructurales (solo los campos que el correo usa), así index.ts puede
//  cambiar de dónde lee los datos (p. ej. del PoS) sin tocar este archivo, mientras entregue estos campos.
// ─────────────────────────────────────────────────────────────────────────────────────────────

import {
  cabecera, celdaNombre, cifras, crc, documento, esc, fechaCorta, gris, miles, nombreFrase, nombrePropio, pct,
  pie, seccion, tabla, titulo, variacion, barrita, tonoVariacion, COLOR, type Cifra,
} from './correo-estandar.ts'
import { nombreQuincena, type PlanReporte } from './periodo.ts'

export interface VentasCorreo {
  total: number; salon: number; caj: number; delivery: number
  pax: number; iCom: number; iBeb: number; diasVentas: number; prevNeta: number
  /** Días con venta del período comparado: en una quincena la variación va por promedio por día (15-dic). */
  prevDias: number
  /** Fechas `YYYY-MM-DD` del período con venta neta > 0 (para «N días sin registro» de la quincena). */
  fechasConVenta: readonly string[]
  topSal: Array<{ nombre: string; ventas: number; servicios: number; ticketProm: number; constancia: number; irs: number }>
  topComida: Array<{ nombre: string; qty: number; monto: number }>
  topBebidas: Array<{ nombre: string; qty: number; monto: number }>
  semanas: Array<{ sem: string; total: number; dias: number; avg: number }>
  diasSem: Array<{ dia: string; avg: number; count: number }>
}

export interface PropinasCorreo {
  pool: number; barra: number; turnos: number
  amCount: number; pmCount: number; amPool: number; pmPool: number
  topProp: Array<{ nombre: string; take: number; dias: number; rol: string; prom: number; constancia: number }>
  sectores: Array<{ rol: string; total: number; pct: number }>
  semanas: Array<{ sem: string; total: number; avg: number; count: number }>
  diasSem: Array<{ dia: string; avg: number; count: number }>
  /** Fechas `YYYY-MM-DD` con al menos un turno cerrado («días con registro»; solo lo usa la quincena). */
  fechasConRegistro?: readonly string[]
  /**
   * Quincena (decisión del dueño, 15-dic): la misma quincena del mes anterior, calculada con la misma función
   * (propinas.ts). Pozo, días con registro y total por sector; nada por persona. Sin esto (mensual) no se compara.
   */
  prev?: { pool: number; dias: number; sectores: ReadonlyArray<{ rol: string; total: number }> }
}

type Plan = Pick<PlanReporte, 'periodo' | 'ym' | 'etiqueta' | 'comparacion' | 'quincena' | 'rango'>

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

/** Título de página: «Octubre 2026» (mes) · «2.ª quincena (16–30) de noviembre» (quincena). */
export function tituloPeriodo(plan: Plan): string {
  const [y, m] = plan.ym.split('-')
  const mes = MESES[Number(m) - 1] ?? ''
  if (plan.periodo === 'quincena') return `${nombreQuincena(plan.ym, plan.quincena ?? 'q1')} de ${mes}`
  return `${mes.charAt(0).toUpperCase()}${mes.slice(1)} ${y}`
}

/** «vs mes anterior (septiembre)» → «vs. mes anterior (septiembre)» (estándar: «vs.»). */
export function contra(plan: Plan): string {
  return plan.comparacion.replace(/^vs\.?\s+/, 'vs. ')
}

const dias = (n: number) => `${n} ${n === 1 ? 'día' : 'días'}`

/**
 * Días del rango (mismo mes) SIN registro de venta, en orden. Un día que el puente no cargó baja el total pero no el
 * promedio por día (que divide por días con registro): por eso el correo de la quincena los nombra. No hay en la base
 * un registro de días cerrados del local, así que acá salen todos (cerrado o sin cargar): lo decide quien lee.
 */
export function diasSinRegistro(rango: { desde: string; hasta: string }, conVenta: readonly string[]): string[] {
  const hay = new Set(conVenta)
  const ym = rango.desde.slice(0, 8)
  const fuera: string[] = []
  for (let d = Number(rango.desde.slice(8, 10)); d <= Number(rango.hasta.slice(8, 10)); d++) {
    const f = `${ym}${String(d).padStart(2, '0')}`
    if (!hay.has(f)) fuera.push(f)
  }
  return fuera
}

/**
 * Rótulo de un tramo «semana» (index.ts agrupa por día del mes: 1–7, 8–14, 15–21, 22–28, 29–fin). En una
 * quincena el tramo se recorta al período y se rotula con sus días («Días 16–21»), porque con Q1 = 1–15 y
 * Q2 = 16–fin los tramos no son semanas enteras. En el mensual sigue «Semana N».
 */
export function rotuloSemana(plan: Plan, sem: string, i: number): string {
  if (plan.periodo !== 'quincena') return `Semana ${i + 1}`
  const n = Number(sem)
  const desde = Math.max((n - 1) * 7 + 1, Number(plan.rango.desde.slice(8, 10)))
  const hasta = Math.min(n === 5 ? 31 : n * 7, Number(plan.rango.hasta.slice(8, 10)))
  return desde === hasta ? `Día ${desde}` : `Días ${desde}–${hasta}`
}
const turnosTxt = (n: number) => `${n} ${n === 1 ? 'turno' : 'turnos'}`
const minus = (s: string) => s.toLocaleLowerCase('es')

/**
 * Variación para una celda de tabla: «▲ +45 %» / «▼ −40 %» / «+12 %» con el color del estándar; sin base
 * (el comparado no tiene ese dato o es 0) dice «sin datos», nunca un % infinito.
 */
export function celdaVariacion(actual: number, anterior: number): string {
  const t = tonoVariacion(actual, anterior)
  if (!t) return gris('sin datos')
  const d = (actual - anterior) / anterior * 100
  const color = t === 'sube' ? COLOR.musgo : t === 'baja' ? COLOR.laca : COLOR.gris
  const flecha = t === 'sube' ? '▲ ' : t === 'baja' ? '▼ ' : ''
  return `<span style="color:${color};font-weight:600">${flecha}${d > 0 ? '+' : ''}${pct(d)}</span>`
}

// ── Ventas ────────────────────────────────────────────────────────────────────────────────────
export function buildVentasEmail(v: VentasCorreo, plan: Plan): string {
  const reporte = 'Reporte de ventas'
  const vs = contra(plan)

  // Quincena (15-dic): la Q2 tiene de 13 a 16 días, así que la comparación justa es por PROMEDIO POR DÍA
  // (venta ÷ días con registro, de los dos lados), no por el total. El mensual sigue comparando totales.
  const esQ = plan.periodo === 'quincena'
  const prom = v.diasVentas > 0 ? v.total / v.diasVentas : 0
  const promPrev = v.prevDias > 0 ? v.prevNeta / v.prevDias : 0

  // Bajada: la conclusión en una o dos oraciones.
  const partes: string[] = []
  let frase = `Se vendieron ${crc(v.total)} en ${dias(v.diasVentas)} con registro`
  if (esQ) {
    if (prom > 0 && promPrev > 0) {
      const d = (prom - promPrev) / promPrev * 100
      frase += `; por día, ${crc(prom)}, ${d > 0 ? '+' : ''}${pct(d)} ${vs}`
    }
  } else if (v.prevNeta > 0) {
    const d = (v.total - v.prevNeta) / v.prevNeta * 100
    frase += `, ${d > 0 ? '+' : ''}${pct(d)} ${vs}`
  }
  partes.push(frase + '.')
  const extra: string[] = []
  if (v.total > 0 && v.salon > 0) extra.push(`el salón hizo el ${pct(v.salon / v.total * 100)} de la venta`)
  if (v.diasSem.length > 0) extra.push(`el mejor día de la semana fue el ${minus(v.diasSem[0].dia)}`)
  if (extra.length) partes.push(extra.join(' y ').replace(/^./, (c) => c.toUpperCase()) + '.')
  const bajada = esc(partes.join(' '))

  const lista: Cifra[] = esQ
    ? [
      // Total sin % (períodos de distinto largo): solo el total del comparado y sus días, en gris.
      { valor: crc(v.total), etiqueta: 'ventas totales',
        variacionHtml: v.prevNeta > 0 ? gris(`${contra(plan)}: ${crc(v.prevNeta)} en ${dias(v.prevDias)}`) : '' },
    ]
    : [
      { valor: crc(v.total), etiqueta: 'ventas totales', variacionHtml: variacion(v.total, v.prevNeta, `vs. ${crc(v.prevNeta)}`) },
    ]
  if (v.diasVentas > 0) {
    // Quincena: junto al promedio por día, los días del rango sin registro (verificador #553, 15-dic).
    const faltan = esQ ? diasSinRegistro(plan.rango, v.fechasConVenta) : []
    const sinReg = faltan.length
      ? gris(`${dias(faltan.length)} sin registro: ${faltan.map(fechaCorta).join(', ')}`) : ''
    const vari = esQ ? variacion(prom, promPrev, `vs. ${crc(promPrev)} por día`) : ''
    lista.push(esQ
      ? { valor: crc(prom), etiqueta: 'promedio por día', variacionHtml: [vari, sinReg].filter(Boolean).join('<br>') }
      : { valor: crc(prom), etiqueta: 'promedio por día' })
  }
  if (v.pax > 0) lista.push({ valor: miles(v.pax), etiqueta: 'personas en salón' })
  // 16-nov (ventas del PoS): el pax incluye las mesas cobradas con login de caja, así que el ticket por
  // persona es (salón de meseros + salón de caja) ÷ pax — la misma definición que la app (getDayStats).
  if (v.pax > 0 && v.salon + v.caj > 0) lista.push({ valor: crc((v.salon + v.caj) / v.pax), etiqueta: 'ticket promedio por persona' })

  let html = cabecera(reporte, plan.etiqueta) + titulo(tituloPeriodo(plan), bajada) + cifras(lista)

  // Por canal
  const canales: Array<[string, number]> = []
  if (v.salon > 0) canales.push(['Salón', v.salon])
  if (v.delivery > 0) canales.push(['Delivery', v.delivery])
  if (v.caj > 0) canales.push(['Caja y para llevar', v.caj])
  if (canales.length) {
    const max = Math.max(...canales.map((c) => c[1]))
    html += seccion('Por canal', 'Cuánto vendió cada canal y qué parte del total es.')
    html += tabla(
      [{ titulo: 'canal', ancho: 34 }, { titulo: '', ancho: 28 }, { titulo: 'ventas', ancho: 22, derecha: true }, { titulo: 'del total', ancho: 16, derecha: true }],
      canales.map(([n, m]) => [celdaNombre(n), barrita(m, max, m === max), crc(m), pct(m / v.total * 100)]),
    )
  }

  // Comida y bebidas
  const iTotal = v.iCom + v.iBeb
  if (iTotal > 0) {
    const max = Math.max(v.iCom, v.iBeb)
    html += seccion('Comida y bebidas', 'Ítems vendidos de cada tipo.')
    html += tabla(
      [{ titulo: 'tipo', ancho: 34 }, { titulo: '', ancho: 28 }, { titulo: 'ítems', ancho: 22, derecha: true }, { titulo: 'del total', ancho: 16, derecha: true }],
      [
        [celdaNombre('Comida'), barrita(v.iCom, max, v.iCom === max), miles(v.iCom), pct(v.iCom / iTotal * 100)],
        [celdaNombre('Bebidas'), barrita(v.iBeb, max, v.iBeb > v.iCom), miles(v.iBeb), pct(v.iBeb / iTotal * 100)],
      ],
    )
  }

  // Semana a semana
  if (v.semanas.length > 0) {
    const max = Math.max(...v.semanas.map((s) => s.total))
    html += seccion('Semana a semana', 'Venta de salón por semana del mes y su promedio por día.')
    html += tabla(
      [{ titulo: 'semana', ancho: 30 }, { titulo: '', ancho: 26 }, { titulo: 'ventas', ancho: 22, derecha: true }, { titulo: 'por día', ancho: 22, derecha: true }],
      v.semanas.map((s, i) => [celdaNombre(rotuloSemana(plan, s.sem, i), dias(s.dias)), barrita(s.total, max, s.total === max), crc(s.total), crc(s.avg)]),
    )
  }

  // Por día de la semana
  if (v.diasSem.length > 0) {
    const max = v.diasSem[0].avg
    html += seccion('Por día de la semana', 'Venta de salón promedio de cada día, de mayor a menor.')
    html += tabla(
      [{ titulo: 'día', ancho: 30 }, { titulo: '', ancho: 30 }, { titulo: 'días', ancho: 16, derecha: true }, { titulo: 'promedio', ancho: 24, derecha: true }],
      v.diasSem.map((d, i) => [celdaNombre(d.dia), barrita(d.avg, max, i === 0), String(d.count), crc(d.avg)]),
    )
  }

  // Saloneros
  if (v.topSal.length > 0) {
    html += seccion('Saloneros', 'Ordenados por IRS: 45 % ticket por persona, 35 % constancia y 20 % personas por servicio.')
    html += tabla(
      [{ titulo: 'salonero', ancho: 30 }, { titulo: 'IRS', ancho: 10, derecha: true }, { titulo: 'ticket por persona', ancho: 20, derecha: true }, { titulo: 'días y constancia', ancho: 20, derecha: true }, { titulo: 'ventas', ancho: 20, derecha: true }],
      v.topSal.map((s) => [
        celdaNombre(nombrePropio(s.nombre)),
        String(s.irs),
        s.ticketProm > 0 ? crc(s.ticketProm) : gris('—'),
        `${s.servicios}${gris(`, ${pct(s.constancia)}`)}`,
        crc(s.ventas),
      ]),
    )
  }

  // Productos
  const prod = (lista: VentasCorreo['topComida']) => lista.slice(0, 5).map((p) => [
    celdaNombre(nombreFrase(p.nombre)), miles(p.qty), crc(p.monto),
  ])
  const colsProd = [{ titulo: 'producto', ancho: 56 }, { titulo: 'unidades', ancho: 18, derecha: true }, { titulo: 'ventas', ancho: 26, derecha: true }]
  if (v.topComida.length > 0) {
    html += seccion('Comida más vendida', 'Los 5 platos con más venta del período.')
    html += tabla(colsProd, prod(v.topComida))
  }
  if (v.topBebidas.length > 0) {
    html += seccion('Bebidas más vendidas', 'Las 5 bebidas con más venta del período.')
    html += tabla(colsProd, prod(v.topBebidas))
  }

  html += pie(minus(reporte), plan.etiqueta)
  return documento(`Satori, ${minus(reporte)}, ${plan.etiqueta}`, html)
}

// ── Propinas ──────────────────────────────────────────────────────────────────────────────────
const SECTOR: Record<string, string> = {
  salonero: 'Saloneros', barman: 'Barra', cocina: 'Cocina', runner: 'Runners',
  manager: 'Gerencia', cajero: 'Cajeros', barback: 'Barback',
}

export function buildPropinasEmail(p: PropinasCorreo, plan: Plan): string {
  const reporte = 'Reporte de propinas'
  const prom = p.turnos > 0 ? p.pool / p.turnos : 0
  const vs = contra(plan)

  // Quincena (decisión del dueño, 15-dic): se compara con la misma quincena del mes anterior. El pozo total va con
  // su variación (pedido del dueño) y, como la Q2 tiene de 13 a 16 días, también el PROMEDIO POR DÍA CON REGISTRO
  // (pozo ÷ días con al menos un turno cerrado), con los días de cada lado. Sin datos del comparado: «sin datos».
  const esQ = plan.periodo === 'quincena' && p.prev !== undefined
  const prev = p.prev
  const diasReg = p.fechasConRegistro?.length ?? 0
  const promDia = diasReg > 0 ? p.pool / diasReg : 0
  const prevPool = prev?.pool ?? 0, prevDias = prev?.dias ?? 0
  const hayPrev = prevPool > 0 && prevDias > 0
  const promDiaPrev = hayPrev ? prevPool / prevDias : 0

  let bajada = `Se repartieron ${crc(p.pool)} en ${turnosTxt(p.turnos)}`
  bajada += p.turnos > 0 ? `: ${crc(prom)} por turno en promedio.` : '.'
  if (esQ && diasReg > 0) {
    bajada += ` Por día con registro, ${crc(promDia)}`
    if (hayPrev) {
      const d = (promDia - promDiaPrev) / promDiaPrev * 100
      bajada += `, ${d > 0 ? '+' : ''}${pct(d)} ${vs}.`
    } else bajada += `; ${vs}: sin datos.`
  }
  if (p.diasSem.length > 0) {
    const mejor = p.diasSem[0], peor = p.diasSem[p.diasSem.length - 1]
    bajada += ` El mejor día fue el ${minus(mejor.dia)} (${crc(mejor.avg)} por turno)`
    bajada += p.diasSem.length > 1 ? ` y el más bajo, el ${minus(peor.dia)} (${crc(peor.avg)}).` : '.'
  }

  const sinDatos = gris(`${vs}: sin datos`)
  const lista: Cifra[] = esQ
    ? [
      { valor: crc(p.pool), etiqueta: 'pozo repartido',
        variacionHtml: hayPrev ? variacion(p.pool, prevPool, `vs. ${crc(prevPool)}`) : sinDatos },
    ]
    : [{ valor: crc(p.pool), etiqueta: 'pozo repartido' }]
  if (esQ) {
    const faltan = diasSinRegistro(plan.rango, p.fechasConRegistro ?? [])
    const sinReg = faltan.length ? gris(`${dias(faltan.length)} sin registro: ${faltan.map(fechaCorta).join(', ')}`) : ''
    const vari = hayPrev ? variacion(promDia, promDiaPrev, `vs. ${crc(promDiaPrev)} por día en ${dias(prevDias)}`) : sinDatos
    lista.push({ valor: crc(promDia), etiqueta: `promedio por día, ${dias(diasReg)} con registro`,
      variacionHtml: [vari, sinReg].filter(Boolean).join('<br>') })
  }
  lista.push({ valor: String(p.turnos), etiqueta: `turnos: ${p.amCount} mediodía, ${p.pmCount} noche` })
  // Quincena: el promedio por turno queda en la bajada (la fila de cifras admite 4).
  if (p.turnos > 0 && !esQ) lista.push({ valor: crc(prom), etiqueta: 'promedio por turno' })
  if (p.barra > 0) lista.push({ valor: crc(p.barra), etiqueta: `pozo de barra, ${pct(p.pool > 0 ? p.barra / p.pool * 100 : 0)} del total` })

  let html = cabecera(reporte, plan.etiqueta) + titulo(tituloPeriodo(plan), esc(bajada)) + cifras(lista)

  // Mediodía y noche
  const turnos: string[][] = []
  if (p.amCount > 0) turnos.push([celdaNombre('Mediodía'), String(p.amCount), crc(p.amPool / p.amCount)])
  if (p.pmCount > 0) turnos.push([celdaNombre('Noche'), String(p.pmCount), crc(p.pmPool / p.pmCount)])
  if (turnos.length) {
    html += seccion('Mediodía y noche', 'Pozo promedio por turno de cada servicio.')
    html += tabla([{ titulo: 'turno', ancho: 46 }, { titulo: 'turnos', ancho: 24, derecha: true }, { titulo: 'promedio por turno', ancho: 30, derecha: true }], turnos)
  }

  // Semana a semana
  if (p.semanas.length > 0) {
    const max = Math.max(...p.semanas.map((s) => s.avg))
    html += seccion('Semana a semana', 'Pozo promedio por turno en cada semana del mes.')
    html += tabla(
      [{ titulo: 'semana', ancho: 30 }, { titulo: '', ancho: 30 }, { titulo: 'turnos', ancho: 16, derecha: true }, { titulo: 'promedio', ancho: 24, derecha: true }],
      p.semanas.map((s, i) => [celdaNombre(rotuloSemana(plan, s.sem, i)), barrita(s.avg, max, s.avg === max), String(s.count), crc(s.avg)]),
    )
  }

  // Por día de la semana
  if (p.diasSem.length > 0) {
    const max = p.diasSem[0].avg
    html += seccion('Por día de la semana', 'Pozo promedio por turno de cada día, de mayor a menor.')
    html += tabla(
      [{ titulo: 'día', ancho: 30 }, { titulo: '', ancho: 30 }, { titulo: 'turnos', ancho: 16, derecha: true }, { titulo: 'promedio', ancho: 24, derecha: true }],
      p.diasSem.map((d, i) => [celdaNombre(d.dia), barrita(d.avg, max, i === 0), String(d.count), crc(d.avg)]),
    )
  }

  // Lo que se llevó cada uno
  if (p.topProp.length > 0) {
    html += seccion('Lo que se llevó cada uno', 'Las 8 personas con más propina en el período; constancia = turnos trabajados sobre el total.')
    html += tabla(
      [{ titulo: 'persona', ancho: 32 }, { titulo: 'turnos', ancho: 12, derecha: true }, { titulo: 'total', ancho: 20, derecha: true }, { titulo: 'por turno', ancho: 20, derecha: true }, { titulo: 'constancia', ancho: 16, derecha: true }],
      p.topProp.map((e) => [celdaNombre(nombrePropio(e.nombre), e.rol), String(e.dias), crc(e.take), crc(e.prom), pct(e.constancia)]),
    )
  }

  // Por sector
  // (16-dic, menor de #556) Quincena: un sector que tuvo propina en la quincena comparada y en esta no tuvo turnos sale
  // igual, al final, como fila «sin turnos» con lo que se llevó antes (no desaparece de la tabla).
  const soloAntes = esQ && prev
    ? prev.sectores.filter((s) => s.total > 0 && !p.sectores.some((a) => a.rol === s.rol)).sort((a, b) => b.total - a.total)
    : []
  if (p.sectores.length > 0 || soloAntes.length > 0) {
    const max = p.sectores[0]?.total ?? 0
    if (esQ && prev) {
      // Quincena: cada sector contra el mismo sector de la misma quincena del mes anterior (total vs total).
      const antes: Record<string, number> = {}
      for (const s of prev.sectores) antes[s.rol] = s.total
      html += seccion('Por sector', `Cuánto se llevó cada sector, qué parte del pozo es y su variación ${vs}.`)
      html += tabla(
        [{ titulo: 'sector', ancho: 24 }, { titulo: '', ancho: 22 }, { titulo: 'total', ancho: 20, derecha: true }, { titulo: 'del pozo', ancho: 14, derecha: true }, { titulo: 'variación', ancho: 20, derecha: true }],
        [
          ...p.sectores.map((s, i) => [celdaNombre(SECTOR[s.rol] ?? s.rol), barrita(s.total, max, i === 0), crc(s.total), pct(s.pct), celdaVariacion(s.total, antes[s.rol] ?? 0)]),
          ...soloAntes.map((s) => [celdaNombre(SECTOR[s.rol] ?? s.rol), '', gris('sin turnos'), gris('—'), gris(`antes ${crc(s.total)}`)]),
        ],
      )
    } else {
      html += seccion('Por sector', 'Cuánto se llevó cada sector y qué parte del pozo es.')
      html += tabla(
        [{ titulo: 'sector', ancho: 30 }, { titulo: '', ancho: 30 }, { titulo: 'total', ancho: 24, derecha: true }, { titulo: 'del pozo', ancho: 16, derecha: true }],
        p.sectores.map((s, i) => [celdaNombre(SECTOR[s.rol] ?? s.rol), barrita(s.total, max, i === 0), crc(s.total), pct(s.pct)]),
      )
    }
  }

  html += pie(minus(reporte), plan.etiqueta)
  return documento(`Satori, ${minus(reporte)}, ${plan.etiqueta}`, html)
}
