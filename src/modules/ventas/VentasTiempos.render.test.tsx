// @vitest-environment happy-dom
//
// «Tiempos» v2 en el DOM: la fila TOTAL del día de semana, el turno y cada quincena dan lo mismo que
// Contabilidad para el mismo período; abre en «Mes» (el en curso, a la fecha); el % del día de semana contra el
// mismo día de semana de cada base, «—» sin datos; la barra simple; si la 080 falla, el resto se ve. Datos ficticios. Reloj fijo DE NOCHE en CR
// (23:30 del 18-nov = 05:30 UTC del 19).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useEffect } from 'react'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'

let role = 'owner'
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { role } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/posNdf', async () => ({ ...(await vi.importActual<object>('../../shared/api/posNdf')), getSaloneroNombres: async () => ({}) }))

import type { FilaPromPaxRpc } from '../../shared/api/posNdf'
import { datos } from './resumenV2.fixture'
import { armarLectura } from './resumenV2'
import { diaCRDeFactura, franjaDeHora, horaCRDeFactura, personasCargadas } from './indicadores'
import { conInternas } from './resumenV2Datos'
import type { HoraRpc, InternaRpc, TiemposRpc } from './tiemposV2Rpc'
const fx = datos('2026-09-01', 78)
const lect = armarLectura(fx.tickets, fx.lineas)
const filas080: FilaPromPaxRpc[] = lect.facturas.map(f => ({
  dia: diaCRDeFactura(f.fecha_registra), franja: franjaDeHora(horaCRDeFactura(f.fecha_registra)),
  salonero_login: f.salonero_login, canal: f.canal ?? 'otro', tickets: 1, pax: 0, neta: f.neta, neta_sin_pax: 0, tickets_sin_pax: 0,
}))
// Mesas internas FICTICIAS: la primera factura de salón del 3, 4 y 5-nov.
const internas: InternaRpc[] = ['2026-11-03', '2026-11-04', '2026-11-05'].map(dia => {
  const f = lect.facturas.find(x => x.canal === 'salon' && diaCRDeFactura(x.fecha_registra) === dia)!
  return { id: f.id, dia, hora: horaCRDeFactura(f.fecha_registra), canal: 'salon', netaCts: Math.round(f.neta * 100), pax: personasCargadas(f) }
})
const lectInt = conInternas(lect, internas)
// Lo que devolvería la 193: horas de todos los canales (internas incluidas: son venta), en céntimos.
const horasRpc: HoraRpc[] = (() => {
  const m = new Map<string, HoraRpc>()
  for (const f of lect.facturas) {
    const dia = diaCRDeFactura(f.fecha_registra), hora = horaCRDeFactura(f.fecha_registra)
    const e = m.get(`${dia}|${hora}`) ?? { dia, hora, netaCts: 0, facturas: 0, pax: 0 }
    e.netaCts += Math.round(f.neta * 100); e.facturas += 1
    m.set(`${dia}|${hora}`, e)
  }
  return [...m.values()]
})()
let conLa193 = true
const tiempos = vi.fn(async (): Promise<TiemposRpc | null> => conLa193 ? {
  horas: horasRpc, sentados: [{ tamano: '2', n: 40, mediana: 58, promedio: 63.4 }, { tamano: '4', n: 12, mediana: 75, promedio: 80 }],
  descartes: { sin_pedido: 5, internas: 3, sin_pax: 2, menos_de_5: 1, mas_de_240: 1 },
} : null)
const cargar = vi.fn(async () => (conLa193 ? lectInt : { ...lect, internas: null }))
let turnosFallan = false
const turnos = vi.fn(async () => { if (turnosFallan) throw new Error('caída'); return filas080 })
vi.mock('./tiemposV2Datos', () => ({
  cargarLecturaDeRangos: (...a: unknown[]) => cargar(...(a as [])),
  cargarTiempos: (...a: unknown[]) => tiempos(...(a as [])),
  cargarTurnos: (...a: unknown[]) => turnos(...(a as [])),
  getLocalesVentas: vi.fn(async () => [{ id: 'santa-teresa', nombre: 'Local A' }]),
}))

import { abrirCajon, cajon, cerrarCajon, comparacionPuesta, compararCon, opcionesDeComparar, opcionesDePeriodo, periodoPuesto, verTiempos } from './barraVentas.testutil'
import VentasTiempos from './VentasTiempos'
import { armarDiasMap } from './ventasDiasDesdePos'
import { fi, getContabilidadDays, totalesContabilidad } from './ventasUtils'
import { diaSemana } from './periodos'
import { fmtPctSigno } from './tiemposV2'
import { CORTE_HIST } from './mesesTemporadas'

const ultima = { url: '' }
function Url() {
  const l = useLocation()
  useEffect(() => { ultima.url = l.pathname + l.search }, [l])
  return null
}
const abrir = (url: string) => render(<MemoryRouter initialEntries={[url]}><VentasTiempos /><Url /></MemoryRouter>)

function diasConta(desde: string, hasta: string) {
  const { dias } = armarDiasMap(fx.tickets, fx.lineas, { desde: '2026-09-01', hasta: '2026-11-17' }, { uploadedAt: 'x', avisar: () => {} })
  return [9, 10, 11].flatMap(m => getContabilidadDays(2026, m, dias, {})).filter(d => d.fecha >= desde && d.fecha <= hasta)
}
const contabilidad = (desde: string, hasta: string) => totalesContabilidad(diasConta(desde, hasta))
const netaTotal = () => document.querySelector('[data-fila="total"] [data-neta="total"]')!.textContent

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-19T05:30:00Z'))
  role = 'owner'
  turnosFallan = false
  conLa193 = true
  tiempos.mockClear()
  cargar.mockClear()
  turnos.mockClear()
})
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('VentasTiempos', () => {
  it('abre en «Mes a la fecha» (1 al 17-nov), con mesas internas marcadas: TOTAL del día de semana y del turno = Contabilidad', async () => {
    abrir('/ventas?tab=tiempos')
    await verTiempos()
    const tot = contabilidad('2026-11-01', '2026-11-17')
    expect(netaTotal()).toBe(fi(tot.ventaNeta))
    expect(document.querySelector('[data-fila="total-turno"] b')!.textContent).toBe(fi(tot.ventaNeta))
    expect(document.querySelector('[data-nota="internas"]')).toBeNull()
    expect(document.body.textContent).toContain('Mapa por hora · todos los canales')
    expect(turnos).not.toHaveBeenCalled() // con la 193 el turno sale de sus horas
    // Tiempo sentado por tamaño, con N y lo descartado.
    expect([...document.querySelector('[data-tamano="2"]')!.querySelectorAll('td')].map(t => t.textContent)).toEqual(['1 a 2 personas', '40', '58 min', '63 min'])
    expect([...document.querySelector('[data-tamano="7+"]')!.querySelectorAll('td')].map(t => t.textContent)).toEqual(['7 o más', '0', '—', '—'])
    expect(document.body.textContent).toContain('5 cuentas sin pedido')
    expect(document.querySelectorAll('[data-dow]')).toHaveLength(7)
    expect(document.querySelector('[data-dow="0"]')!.textContent).toContain('Lunes')
    expect(cargar).toHaveBeenCalledWith('santa-teresa', expect.arrayContaining([{ desde: '2026-11-01', hasta: '2026-11-17' }]))
    expect(tiempos).toHaveBeenCalledWith('santa-teresa', expect.objectContaining({ desde: '2026-11-01', hasta: '2026-11-17' }))
    // Barra simple: «Mes» elegido, «Los dos» por defecto, con el nombre concreto de cada base.
    expect(periodoPuesto()).toEqual(['Mes'])
    abrirCajon()
    expect(comparacionPuesta()).toEqual(['Los dos'])
    expect(opcionesDeComparar()).toEqual(['Los dos', 'Mes anterior a la misma fecha', 'Año pasado, mismo día de semana', 'Año pasado, mismas fechas'])
    cerrarCajon()
    expect(screen.queryByLabelText('Base B')).toBeNull()
    expect(document.body.textContent).not.toMatch(/Índice/)
  })

  it('día de semana: Día · Promedio por día · vs cada base (%) · Venta por persona; el % es contra el mismo día de semana', async () => {
    abrir('/ventas?tab=tiempos')
    const tabla = await verTiempos()
    expect([...tabla.querySelectorAll('th')].map(t => t.textContent)).toEqual(
      ['Día', 'Promedio por día', 'vs mes anterior a la misma fecha', 'vs año pasado, mismo día de semana', 'Venta por persona'])
    // A mano, desde Contabilidad: promedio por día abierto de cada día de semana, nov 1–17 contra oct 1–17.
    const prom = (desde: string, hasta: string) => {
      const ds = diasConta(desde, hasta)
      return [0, 1, 2, 3, 4, 5, 6].map(dow => {
        const xs = ds.filter(d => diaSemana(d.fecha) === dow && d.ventaNeta > 0)
        return xs.length ? xs.reduce((s, d) => s + d.ventaNeta, 0) / xs.length : null
      })
    }
    const nov = prom('2026-11-01', '2026-11-17'), oct = prom('2026-10-01', '2026-10-17')
    for (let dow = 0; dow < 7; dow++) {
      const fila = document.querySelector(`[data-dow="${dow}"]`)!
      const esperado = nov[dow] !== null && oct[dow] ? fmtPctSigno((nov[dow]! / oct[dow]! - 1) * 100) : '—'
      expect(fila.querySelector('[data-vs="anteriorEquivalente"]')!.textContent).toBe(esperado)
      // El fixture no tiene 2025: sin datos para comparar → «—», en gris.
      expect(fila.querySelector('[data-vs="anioMismoDiaSemana"]')!.textContent).toBe('—')
      expect(fila.querySelector('[data-vs="anioMismoDiaSemana"]')!.className).toContain('gris')
      expect(fila.querySelector('[data-detalle="dia"]')!.textContent).toMatch(/^\d+ días? abiertos? · venta neta /)
    }
    const conSigno = document.querySelector('[data-dow="0"] [data-vs="anteriorEquivalente"]')!
    expect(conSigno.textContent).toMatch(/^[+−]\d+,\d %$|^0,0 %$|^—$/)
    expect(conSigno.className).toMatch(conSigno.textContent!.startsWith('+') ? /sube/ : conSigno.textContent!.startsWith('−') ? /baja/ : /gris/)
    // TOTAL: venta por día abierto del período contra la de la base.
    const tn = diasConta('2026-11-01', '2026-11-17').filter(d => d.ventaNeta > 0)
    const to = diasConta('2026-10-01', '2026-10-17').filter(d => d.ventaNeta > 0)
    const pn = tn.reduce((s, d) => s + d.ventaNeta, 0) / tn.length, po = to.reduce((s, d) => s + d.ventaNeta, 0) / to.length
    expect(document.querySelector('[data-fila="total"] [data-vs="anteriorEquivalente"]')!.textContent).toBe(fmtPctSigno((pn / po - 1) * 100))
    expect(document.querySelector('[data-nota="que-compara"]')!.textContent).toBe(
      'El % compara el promedio por día de cada día de semana con el del mismo día de semana del mes anterior a la misma fecha y del año pasado, mismo día de semana.')
  })

  it('«Comparar con» una sola base: una sola columna de %, en la URL y sin volver a leer', async () => {
    abrir('/ventas?tab=tiempos')
    await verTiempos()
    // «Meses y temporadas» se monta con la tabla y lee los años en SU efecto (después de pintar): bajo carga la
    // tabla se encontraba antes de esa lectura y se contaba 1 en vez de 2 (CI de main, 3-dic). Se espera esa
    // lectura antes de contar; así lo que se compara es solo lo que dispara el cambio de «Comparar con».
    await vi.waitFor(() => expect(cargar).toHaveBeenCalledWith('santa-teresa', [{ desde: CORTE_HIST, hasta: '2026-11-17' }]))
    const llamadas = cargar.mock.calls.length
    compararCon('Mes anterior a la misma fecha')
    await vi.waitFor(() => expect(ultima.url).toContain('c=anterior'))
    // La URL cambia antes del redibujo: se espera a que quede una sola columna y no se cuenta de inmediato.
    await vi.waitFor(() => {
      expect(document.querySelectorAll('[data-dow="0"] [data-vs]')).toHaveLength(1)
      expect(document.querySelector('[data-quincena="2026-11-01"] [data-vs="anioMismoDiaSemana"]')).toBeNull()
      expect(screen.getByRole('group', { name: 'Período y comparación' }).textContent).not.toContain('2025')
    })
    expect(cargar.mock.calls.length).toBe(llamadas)
  })

  it('«Comparar con» = «Año pasado, mismas fechas» (repuesta): lee esa base y la muestra sola', async () => {
    abrir('/ventas?tab=tiempos')
    await verTiempos()
    compararCon('Año pasado, mismas fechas')
    await vi.waitFor(() => expect(ultima.url).toContain('c=anioFechas'))
    await vi.waitFor(() => {
      expect(document.querySelector('[data-dow="0"] [data-vs="anioMismasFechas"]')).not.toBeNull()
      expect(document.querySelectorAll('[data-dow="0"] [data-vs]')).toHaveLength(1)
    })
    // Con alguna llamada, no con la ÚLTIMA: mientras se lee la base nueva el contenido se desmonta y, al volver,
    // «Meses y temporadas» lee sus años de nuevo (de la memoria por tramo); esa lectura puede quedar última o no.
    expect(cargar).toHaveBeenCalledWith('santa-teresa', expect.arrayContaining([{ desde: '2025-11-01', hasta: '2025-11-17' }]))
    expect(document.body.textContent).toContain('1–17 nov · hasta ayer vs 1–17 nov 2025')
    expect(document.querySelector('[data-dow="0"] [data-vs="anioMismasFechas"]')!.textContent).toBe('—') // el fixture no tiene 2025
  })

  it('períodos repuestos: «Año a la fecha» y «Temporada» leen su período y muestran la tabla', async () => {
    abrir('/ventas?tab=tiempos&p=anioALaFecha')
    await verTiempos()
    expect(cargar).toHaveBeenCalledWith('santa-teresa', expect.arrayContaining([{ desde: '2026-01-01', hasta: '2026-11-17' }]))
    expect(periodoPuesto()).toEqual(['Año'])
    cleanup(); cargar.mockClear()
    abrir('/ventas?tab=tiempos&p=temporada')
    await verTiempos()
    expect(periodoPuesto()).toEqual(['Temporada'])
    expect(cargar).toHaveBeenCalled()
    expect(document.body.textContent).toMatch(/temporada anterior/)
  })

  it('una sola barra: Período con todas las opciones; Desde y Hasta solo con Rango', async () => {
    abrir('/ventas?tab=tiempos')
    await verTiempos()
    abrirCajon()
    expect(opcionesDePeriodo()).toEqual(['Ayer', 'Semana', 'Quincena', 'Mes', 'Año', 'Temporada', 'Rango', 'Hoy → En vivo'])
    expect(screen.queryByLabelText('Desde')).toBeNull()
    fireEvent.click(cajon().getByRole('button', { name: 'Rango' }))
    await vi.waitFor(() => expect(ultima.url).toContain('p=rango'))
    await vi.waitFor(() => {
      expect(screen.getByLabelText('Desde')).toBeTruthy()
      expect(screen.getByLabelText('Hasta')).toBeTruthy()
    })
  })

  it('quincenas: 12 filas; la 1.ª de noviembre = Contabilidad del 1 al 15; la de ahora va a la fecha', async () => {
    abrir('/ventas?tab=tiempos&p=mesALaFecha')
    await verTiempos()
    await screen.findByRole('table', { name: 'Quincenas' })
    expect(document.querySelectorAll('[data-quincena]')).toHaveLength(12)
    const q1 = [...document.querySelector('[data-quincena="2026-11-01"]')!.querySelectorAll('td')].map(td => td.textContent)
    expect(q1[0]).toBe('1.ª quincena de noviembre')
    expect(q1[1]).toBe(fi(contabilidad('2026-11-01', '2026-11-15').ventaNeta))
    expect(q1[6]).toMatch(/^▲ \+|^▼ −/) // contra la misma quincena de octubre
    expect(q1[7]).toBe('sin comparación') // el fixture no tiene 2025
    const q2 = document.querySelector('[data-quincena="2026-11-16"]')!.textContent
    expect(q2).toContain('a la fecha (al 17)')
    expect(document.body.textContent).toContain('vs misma quincena del mes anterior')
  })

  it('calendario: el mejor día marcado y cada día con su venta de Contabilidad', async () => {
    abrir('/ventas?tab=tiempos&p=mes&d=2026-10-01')
    await verTiempos()
    await screen.findByRole('grid', { name: 'Calendario 2026-10' })
    expect(document.querySelectorAll('.vt2t-cal .dia')).toHaveLength(31)
    expect(document.querySelectorAll('.vt2t-cal .dia.mejor')).toHaveLength(1)
    expect(document.body.textContent).toMatch(/Mejor día: 2026-10-\d\d/)
    const tot = contabilidad('2026-10-01', '2026-10-31')
    expect(netaTotal()).toBe(fi(tot.ventaNeta))
  })

  it('sin la 193 (base vieja): turno por la 080 = Contabilidad, mapa solo de salón, sin tiempo sentado', async () => {
    conLa193 = false
    abrir('/ventas?tab=tiempos')
    await verTiempos()
    const tot = contabilidad('2026-11-01', '2026-11-17')
    expect(netaTotal()).toBe(fi(tot.ventaNeta))
    expect(document.querySelector('[data-fila="total-turno"] b')!.textContent).toBe(fi(tot.ventaNeta))
    expect(turnos).toHaveBeenCalled()
    expect(document.body.textContent).toContain('Mapa por hora · solo salón')
    expect(screen.queryByRole('table', { name: 'Tiempo sentado' })).toBeNull()
  })

  it('si la 080 falla (sin la 193), se avisa y el resto de la pestaña se ve', async () => {
    conLa193 = false
    turnosFallan = true
    abrir('/ventas?tab=tiempos')
    await verTiempos()
    expect(document.body.textContent).toContain('No se pudo leer el reparto por turno')
    expect(screen.getByRole('table', { name: 'Quincenas' })).toBeTruthy()
  })

  it('«Hoy» (repuesto) no lee nada y lleva a En vivo; «Ayer» (repuesto) lee ese día', async () => {
    abrir('/ventas?tab=tiempos&p=hoy')
    fireEvent.click(await screen.findByRole('button', { name: /Ir a En vivo/ }))
    expect(cargar).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(ultima.url).toContain('tab=envivo'))
    cleanup()
    abrir('/ventas?tab=tiempos&p=ayer')
    await verTiempos()
    expect(cargar).toHaveBeenCalledWith('santa-teresa', expect.arrayContaining([{ desde: '2026-11-17', hasta: '2026-11-17' }]))
  })

  // Rediseño dic-2026, PR 6.
  it('a la vista, sin tocar nada: «Por turno» y «Mapa por hora»; lo demás, cinco secciones cerradas en orden', async () => {
    abrir('/ventas?tab=tiempos')
    await screen.findByRole('button', { name: 'Día de semana' })
    expect([...document.querySelectorAll('.est-titulo-bloque')].map(e => e.textContent)).toEqual(['Por turno', 'Mapa por hora · todos los canales'])
    expect(screen.getByRole('table', { name: 'Mapa por hora' })).toBeTruthy()
    const botones = [...document.querySelectorAll('.vt-seccion-cab button')]
    expect(botones.map(b => b.getAttribute('aria-label'))).toEqual(['Día de semana', 'Quincenas', 'Calendario', 'Meses y temporadas', 'Tiempo sentado'])
    expect(botones.map(b => b.getAttribute('aria-expanded'))).toEqual(Array(5).fill('false'))
    expect(screen.queryByRole('table', { name: 'Día de semana' })).toBeNull()
  })
  it('«Por turno»: cada valor con su rótulo; las dos partes suman la venta y el 100 %', async () => {
    abrir('/ventas?tab=tiempos')
    await screen.findByRole('button', { name: 'Día de semana' })
    const num = (t: string) => Number(t.replace(/\D/g, ''))
    const t = ['mañana', 'noche'].map(id => {
      const e = document.querySelector(`[data-turno="${id}"]`)!
      expect(e.querySelector('.est-etq')!.textContent).toBe('Venta neta')
      expect(e.querySelector('[data-dato="vpp"]')!.parentElement!.textContent).toMatch(/^Venta por persona (₡[\d.]+|—)$/)
      const pct = e.querySelector('[data-dato="pct"]')!.parentElement!.textContent!
      expect(pct).toMatch(/^\d+,\d % de la venta$/)
      expect(parseFloat(e.querySelector<HTMLElement>('.vt-barrita i')!.style.width)).toBeCloseTo(parseFloat(pct.replace(',', '.')), 0)
      return { neta: num(e.querySelector('[data-dato="neta"]')!.textContent!), pct: Number(pct.replace(',', '.').split(' ')[0]) }
    })
    expect(document.querySelector('[data-turno="mañana"]')!.textContent).toContain('Mediodía (hasta las 16:59)')
    const total = num(document.querySelector('[data-fila="total-turno"] b')!.textContent!)
    expect(t[0].neta + t[1].neta).toBe(total)
    for (const x of t) expect(Math.abs(x.pct - x.neta / total * 100)).toBeLessThan(0.06)
  })
  it('«Meses y temporadas» lee los años recién al abrirla; las demás no piden nada más', async () => {
    abrir('/ventas?tab=tiempos')
    await screen.findByRole('button', { name: 'Día de semana' })
    const antes = cargar.mock.calls.length
    const historia = () => (cargar.mock.calls as unknown[][]).filter(c => JSON.stringify(c[1]).includes(`"desde":"${CORTE_HIST}"`)).length
    expect(historia()).toBe(0)
    for (const n of ['Día de semana', 'Quincenas', 'Calendario', 'Tiempo sentado']) fireEvent.click(screen.getByRole('button', { name: n }))
    await screen.findByRole('table', { name: 'Quincenas' })
    expect(cargar.mock.calls.length).toBe(antes)
    fireEvent.click(screen.getByRole('button', { name: 'Meses y temporadas' }))
    await vi.waitFor(() => expect(historia()).toBe(1))
  })
  it('el titular de «Día de semana» dice el mejor día de su tabla', async () => {
    abrir('/ventas?tab=tiempos')
    const b = await screen.findByRole('button', { name: 'Día de semana' })
    const [, dia, monto] = b.querySelector('small')!.textContent!.match(/^El mejor: (\S+) · (₡[\d.]+) por día$/)!
    await verTiempos()
    const filas = [...document.querySelectorAll('[data-dow]')].map(tr => ({ dia: tr.querySelector('td')!.firstChild!.textContent!.toLowerCase(), v: tr.querySelectorAll('td')[1].textContent! }))
    const max = filas.filter(f => f.v !== '—').sort((x, y) => Number(y.v.replace(/\D/g, '')) - Number(x.v.replace(/\D/g, '')))[0]
    expect({ dia, v: monto }).toEqual(max)
  })
})
