// @vitest-environment happy-dom
//
// «Resumen» v2 en el DOM: la cifra de venta neta y la fila TOTAL del detalle son las de Contabilidad para el
// mismo período; el contador abre con el detalle desplegado; «Hoy» manda a En vivo; la barra vive en la URL.
// Datos ficticios. Reloj fijo DE NOCHE en CR (23:30 del 18-nov = 05:30 UTC del 19).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useEffect } from 'react'
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'

let role = 'owner'
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { role } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
// «Qué explica el cambio» (3.5.2) lee su RPC: acá no se prueba (ver __paridad__/resumen352.paridad.test.tsx).
vi.mock('../../shared/api/posNdf', async orig => ({
  ...(await orig<typeof import('../../shared/api/posNdf')>()),
  getPromPaxAgregado: vi.fn(async () => []),
  getSaloneroNombres: vi.fn(async () => ({})),
}))

import { datos } from './resumenV2.fixture'
import { armarLectura, cifrasDelRango } from './resumenV2'
import { mesDe, proyectarMes } from './proyeccion'
import { marcarInternas } from './tiemposV2Rpc'
import { getLocalesVentas } from './resumenV2Datos'
import type { Meta } from '../../shared/types/ventas'
const fx = datos('2026-09-01', 78)
const cargar = vi.fn(async () => armarLectura(fx.tickets, fx.lineas, { '026': 'SALONERO_A', '027': 'SALONERO_B' }))
const cargarRango = vi.fn(async () => armarLectura(fx.tickets, fx.lineas, {}))
vi.mock('./resumenV2Datos', () => ({
  cargarLecturaResumen: (...a: unknown[]) => cargar(...(a as [])),
  cargarLecturaRango: (...a: unknown[]) => cargarRango(...(a as [])),
  getLocalesVentas: vi.fn(async () => [{ id: 'santa-teresa', nombre: 'Local A' }]),
}))

import VentasResumen from './VentasResumen'
import { abrirCajon, abrirSeccion, compararCon, cerrarCajon, opcionesDePeriodo, tocarCifra, verDetallePorDia } from './barraVentas.testutil'
import { armarDiasMap } from './ventasDiasDesdePos'
import { fi, getContabilidadDays, totalesContabilidad } from './ventasUtils'

const ultima = { url: '' }
function Url() {
  const l = useLocation()
  useEffect(() => { ultima.url = l.pathname + l.search }, [l])
  return null
}
const abrir = (url: string, metas?: Meta) => render(<MemoryRouter initialEntries={[url]}><VentasResumen metas={metas} /><Url /></MemoryRouter>)
const META_NOV = 5_000_000 // ficticia
const metas = { restaurante: { '2026-11': META_NOV }, margen: {}, global: {}, salMetas: {} } as unknown as Meta

function contabilidad(anio: number, mes: number) {
  const { dias } = armarDiasMap(fx.tickets, fx.lineas, { desde: '2026-09-01', hasta: '2026-11-17' }, { uploadedAt: 'x', avisar: () => {} })
  return totalesContabilidad(getContabilidadDays(anio, mes, dias, {}))
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-19T05:30:00Z'))
  role = 'owner'
  cargar.mockClear()
  cargarRango.mockClear()
})
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('VentasResumen', () => {
  it('octubre: la venta neta de la tarjeta y la fila TOTAL = Contabilidad de octubre', async () => {
    abrir('/ventas?tab=resumen&p=mes&d=2026-10-01')
    const tot = contabilidad(2026, 10)
    const tarjeta = await screen.findByText((_, el) => el?.getAttribute('data-cifra') === 'ventaNeta')
    expect(tarjeta.querySelector('.vt-cifra-val')!.textContent).toBe(fi(tot.ventaNeta))
    await verDetallePorDia()
    const fila = document.querySelector('[data-fila="total"]')!
    const celdas = [...fila.querySelectorAll('td')].map(td => td.textContent)
    // 3.5.2: + Prom/PAX del período (salón ÷ PAX cargado), el mismo número que la fila TOTAL de la vieja «Ventas».
    expect(celdas).toEqual(['TOTAL', '', fi(tot.ventaBruta), fi(tot.iva), fi(tot.serv), fi(tot.ventaNeta),
      fi(tot.salon), fi(tot.delivery), String(tot.pax), fi(tot.promPax)])
    // La barra: las fechas exactas y contra qué; la frase larga queda en el cajón. Y la bajada con datos.
    expect(screen.getByRole('group', { name: 'Período y comparación' }).textContent).toContain('1–31 oct vs 1–30 sep y ')
    abrirCajon()
    expect(document.querySelector('[data-nota="en-palabras"]')!.textContent).toContain('1 al 31 de octubre (31 días) contra el mes anterior (1–30 sep)')
    cerrarCajon()
    expect(document.body.textContent).toMatch(/Vas \d+ % (arriba|abajo) del mes anterior \(1–30 sep\)/)
    // Las tarjetas nombran la base con sus fechas (pedido del dueño del 18-nov), no «período anterior».
    // PR 4: en corto a la vista; el nombre, las fechas y el valor de la base, al tocar la cifra.
    expect(tarjeta.textContent).toMatch(/[▲▼] [+−]\d+,\d % anterior/)
    expect(tarjeta.textContent).not.toContain('1–30 sep')
    expect(tocarCifra('ventaNeta').textContent).toContain('vs mes anterior (1–30 sep): ₡')
    tocarCifra('ventaPorPersona')
    expect(document.body.textContent).not.toMatch(/período anterior/i)
    // Personas = PAX de Contabilidad; venta por persona con su rótulo de estimadas.
    expect(document.querySelector('[data-cifra="personas"] .vt-cifra-val')!.textContent).toBe(tot.pax.toLocaleString('es-CR'))
    expect(document.querySelector('[data-cifra="ventaPorPersona"]')!.textContent).toMatch(/incluye \d+,\d % estimado/)
  })

  it('la flecha, el signo y el color dicen lo mismo que el valor contra su base', async () => {
    abrir('/ventas?tab=resumen&p=mes&d=2026-10-01&c=anterior')
    await verDetallePorDia()
    const num = (t: string) => Number(t.replace(/\D/g, ''))
    let conCambio = 0
    for (const id of ['ventaNeta', 'personas', 'ventaPorPersona', 'cuentaPromedio']) {
      const c = tocarCifra(id)
      const d = c.querySelector('.vt2-delta')!
      if (d.classList.contains('gris')) continue
      conCambio++
      const sube = num(c.querySelector('.vt-cifra-val')!.textContent!) > num(c.querySelector('[data-base] strong')!.textContent!)
      expect(d.textContent, id).toMatch(sube ? /^▲ \+/ : /^▼ −/)
      expect(d.classList.contains(sube ? 'sube' : 'baja'), id).toBe(true)
    }
    expect(conCambio).toBeGreaterThan(1)
  })

  it('por defecto «Ayer» (17-nov, el último día cerrado) y un solo aviso de mesas sin personas; con «Ver cuáles», por salonero', async () => {
    abrir('/ventas?tab=resumen')
    const ver = await screen.findByRole('button', { name: 'Ver cuáles' })
    const aviso = document.querySelectorAll('[data-bloque="alerta-ayer"]')
    expect(aviso).toHaveLength(1)
    expect(aviso[0].textContent).toMatch(/\d+ mesas? de ayer sin personas cargadas\./)
    expect(document.querySelector('[data-bloque="cuales"]')).toBeNull()
    fireEvent.click(ver)
    const cuales = document.querySelector('[data-bloque="cuales"]')!
    expect(cuales.textContent).toMatch(/Ayer \(2026-11-17\): mesas sin pax\s*\d+ de \d+ mesas de salón sin pax \(\d+,\d %\)/)
    // El número del titular es el mismo del detalle.
    expect(cuales.querySelector('p')!.textContent!.split(' ')[0]).toBe(aviso[0].querySelector('strong')!.textContent!.split(' ')[0])
    expect(cuales.textContent).toMatch(/(se cargaron enteras|se cargó entera) desde la caja/)
    expect(cuales.querySelectorAll('li').length).toBeGreaterThan(0)
    expect(cargar).toHaveBeenCalledWith('santa-teresa', expect.objectContaining({ tipo: 'ayer', desde: '2026-11-17' }))
  })

  it('el contador abre con el detalle por día desplegado; el owner, plegado. Las otras dos secciones, cerradas para los dos', async () => {
    for (const [r, si] of [['contador', 'true'], ['owner', 'false']] as const) {
      cleanup()
      role = r
      abrir('/ventas?tab=resumen&p=mesALaFecha')
      const estado = async (n: string) => (await screen.findByRole('button', { name: n })).getAttribute('aria-expanded')
      expect(await estado('Detalle por día'), r).toBe(si)
      expect(screen.queryByRole('table', { name: 'Detalle por día' }) !== null).toBe(r === 'contador')
      expect(await estado('Qué explica el cambio')).toBe('false')
      expect(await estado('Salón en detalle')).toBe('false')
    }
  })

  it('lo que la persona abrió o cerró se mantiene al cambiar de período', async () => {
    role = 'contador'
    abrir('/ventas?tab=resumen&p=mes&d=2026-10-01')
    await verDetallePorDia()
    fireEvent.click(screen.getByRole('button', { name: 'Detalle por día' }))
    await abrirSeccion('Qué explica el cambio')
    fireEvent.click(screen.getByRole('button', { name: 'Período anterior' }))
    await vi.waitFor(() => expect(ultima.url).toContain('d=2026-09'))
    const b = await screen.findByRole('button', { name: 'Detalle por día' })
    expect(b.getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByRole('button', { name: 'Qué explica el cambio' }).getAttribute('aria-expanded')).toBe('true')
  })

  it('una cifra sin base lo dice en corto y, al tocarla, dice por qué', async () => {
    abrir('/ventas?tab=resumen&p=rango&desde=2024-01-05&hasta=2024-01-10&c=anterior')
    await screen.findByRole('button', { name: 'Detalle por día' })
    expect(document.querySelector('[data-cifra="ventaNeta"] button')!.textContent).toContain('sin comparación anterior')
    expect(document.querySelector('[data-nota-base]')).toBeNull()
    tocarCifra('ventaNeta')
    expect(document.querySelectorAll('[data-nota-base]')).toHaveLength(1)
    expect(document.querySelector('[data-nota-base]')!.textContent!.length).toBeGreaterThan(20)
  })

  it('«Temporada»: que es otra temporada se lee sin tocar nada, una vez; lo demás de las bases, al tocar', async () => {
    abrir('/ventas?tab=resumen&p=temporada')
    await screen.findByRole('button', { name: 'Detalle por día' })
    const notas = () => [...document.querySelectorAll('[data-nota-base]')].map(e => e.textContent!)
    expect(document.querySelector('.vt-cifra button[aria-expanded="true"]')).toBeNull()
    expect(notas()).toHaveLength(1)
    expect(notas()[0]).toContain('Otra temporada: mirá la dirección, no el nivel')
    tocarCifra('ventaNeta')
    expect(notas().filter(n => n.includes('Otra temporada'))).toHaveLength(1)
    cleanup()
    abrir('/ventas?tab=resumen&p=mes&d=2026-10-01')      // sin temporada, nada a la vista
    await screen.findByRole('button', { name: 'Detalle por día' })
    expect(notas()).toEqual([])
  })

  it('en corto y al tocar dicen el mismo cambio, con el mismo color, para cada base y en el mismo orden', async () => {
    abrir('/ventas?tab=resumen&p=mes&d=2026-10-01')
    await screen.findByRole('button', { name: 'Detalle por día' })
    const CORTO: Record<string, string> = { anteriorEquivalente: 'anterior', anioMismoDiaSemana: 'año pasado' }
    for (const id of ['ventaNeta', 'personas', 'ventaPorPersona', 'cuentaPromedio']) {
      const corto = [...document.querySelectorAll(`[data-cifra="${id}"] .vt2-delta`)].map(d => ({ t: d.textContent!, c: d.className }))
      const largo = [...tocarCifra(id).querySelectorAll('[data-base]')]
      expect(largo.map(d => d.getAttribute('data-base'))).toEqual(['anteriorEquivalente', 'anioMismoDiaSemana'])
      expect(corto).toEqual(largo.map(d => ({ t: `${d.firstChild!.textContent} ${CORTO[d.getAttribute('data-base')!]}`, c: d.className })))
    }
  })

  it('si el PoS no se puede leer, «Reintentar» vuelve a leer', async () => {
    cargar.mockRejectedValueOnce(new Error('caída de prueba'))
    abrir('/ventas?tab=resumen')
    // La tarjeta «Hoy» tiene su propio aviso: se mira el del período.
    const aviso = (await screen.findByText('No se pudo leer el PoS.')).closest<HTMLElement>('.est-error-lectura')!
    expect(document.body.textContent).not.toContain('caída de prueba')
    fireEvent.click(within(aviso).getByRole('button', { name: 'Reintentar' }))
    await screen.findByRole('button', { name: 'Detalle por día' })
    expect(screen.queryByText('No se pudo leer el PoS.')).toBeNull()
  })

  it('«Hoy» (repuesto) no lee nada y lleva a En vivo; el Período tiene todas las opciones', async () => {
    abrir('/ventas?tab=resumen&p=hoy')
    fireEvent.click(await screen.findByRole('button', { name: /Ir a En vivo/ }))
    expect(cargar).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(ultima.url).toContain('tab=envivo'))
    fireEvent.click(screen.getByRole('button', { name: /^Más/ }))
    expect(opcionesDePeriodo()).toEqual(['Ayer', 'Semana', 'Quincena', 'Mes', 'Año', 'Temporada', 'Rango', 'Hoy → En vivo'])
    expect(screen.queryByRole('group', { name: 'Comparar con' })).toBeNull()
  })

  it('períodos repuestos: «Año a la fecha» y «Temporada» leen su período', async () => {
    abrir('/ventas?tab=resumen&p=anioALaFecha')
    await verDetallePorDia()
    expect(cargar).toHaveBeenCalledWith('santa-teresa', expect.objectContaining({ tipo: 'anioALaFecha', desde: '2026-01-01', hasta: '2026-11-17' }))
    cleanup(); cargar.mockClear()
    abrir('/ventas?tab=resumen&p=temporada')
    await verDetallePorDia()
    expect(cargar).toHaveBeenCalledWith('santa-teresa', expect.objectContaining({ tipo: 'temporada' }))
  })

  it('«Comparar con» = «Año pasado, mismas fechas» (repuesta): un solo %, con su nombre y fechas, sin volver a leer', async () => {
    abrir('/ventas?tab=resumen&p=mesALaFecha')
    await verDetallePorDia()
    const llamadas = cargar.mock.calls.length
    compararCon('Año pasado, mismas fechas')
    await vi.waitFor(() => expect(ultima.url).toContain('c=anioFechas'))
    expect(document.querySelectorAll('[data-cifra="ventaNeta"] .vt2-delta')).toHaveLength(1)
    expect(document.body.textContent).toContain('1–17 nov · hasta ayer vs 1–17 nov 2025')
    expect(cargar.mock.calls.length).toBe(llamadas)
  })

  it('«Comparar con» una sola base: cada cifra con un solo %, en la URL y sin volver a leer', async () => {
    abrir('/ventas?tab=resumen&p=mesALaFecha')
    await verDetallePorDia()
    expect(document.querySelectorAll('[data-cifra="ventaNeta"] .vt2-delta')).toHaveLength(2)
    const llamadas = cargar.mock.calls.length
    compararCon('Mes anterior a la misma fecha')
    await vi.waitFor(() => expect(ultima.url).toContain('c=anterior'))
    expect(document.querySelectorAll('[data-cifra="ventaNeta"] .vt2-delta')).toHaveLength(1)
    expect(document.querySelector('[data-cifra="ventaNeta"] .vt2-delta')!.textContent).toMatch(/ anterior$/)
    expect(tocarCifra('ventaNeta').textContent).toContain('vs mes anterior a la misma fecha (1–17 oct)')
    expect(document.body.textContent).not.toContain('2025')
    expect(screen.queryByLabelText('Base B')).toBeNull()
    expect(cargar.mock.calls.length).toBe(llamadas)
  })

  it('meta del mes: noviembre a la fecha (hasta ayer, 1–17 nov), con la proyección de `proyeccion.ts`', async () => {
    abrir('/ventas?tab=resumen&p=ayer', metas)
    // Rediseño dic-2026: la tarjeta dice el mes, hasta qué día llega y qué días suma.
    const bloque = await screen.findByRole('region', { name: 'Meta de noviembre' })
    await vi.waitFor(() => expect(bloque.textContent).toContain('Vendido del 1 al 17'))
    expect(bloque.textContent).toContain('hasta ayer · mar 17')
    // Lee el mes hasta ayer y las 8 semanas lunes–domingo de los pesos (21-sep a 15-nov) hasta el 17-nov.
    expect(cargarRango).toHaveBeenCalledWith('santa-teresa', { desde: '2026-09-21', hasta: '2026-11-17' })
    const rango = { desde: '2026-09-21', hasta: '2026-11-17' }
    const l = armarLectura(fx.tickets, fx.lineas, {})
    const esperado = proyectarMes({ meta: META_NOV, mes: mesDe('2026-11-17'), N: '2026-11-17',
      netaPorDia: new Map(cifrasDelRango(l, rango).dias.map(d => [d.fecha, d.ventaNeta])), primerDiaConDatos: '2024-01-05' })
    await vi.waitFor(() => expect(document.querySelector('[data-meta="proyeccion"] .est-cifra-val')).not.toBeNull())
    expect(document.querySelector('[data-meta="proyeccion"] .est-cifra-val')!.textContent).toBe(fi(Math.round(esperado.proyeccion)))
    expect(document.querySelector('[data-meta="vendido"] .est-cifra-val')!.textContent).toBe(fi(Math.round(esperado.vendido)))
    expect(document.querySelector('[data-meta="necesario"]')!.textContent).toContain('por día · 13 días')
    expect(document.querySelector('[data-meta="falta"]')!.textContent).toContain('13 días que faltan (con hoy)')
    // El % de la meta aparece una sola vez (en «Vendido»); la proyección dice cuánto sobra o falta.
    expect(document.querySelector('[data-meta="vendido"]')!.textContent).toMatch(/de ₡5\.000\.000 · \d+ %/)
    expect(document.querySelector('[data-meta="proyeccion"]')!.textContent).toMatch(/₡[\d.]+ (arriba|debajo)/)
    expect(document.querySelector('[data-meta="proyeccion"]')!.textContent).not.toMatch(/\d+ %/)
    // Lo vendido a la fecha = la tarjeta de «Mes a la fecha» (mismo camino que Contabilidad).
    expect(esperado.vendido).toBe(cifrasDelRango(l, { desde: '2026-11-01', hasta: '2026-11-17' }).totales.ventaNeta)
  })

  it('meta del mes con mesas internas marcadas (decisión del dueño 18-nov 13:45): lo vendido es el de Contabilidad, igual', async () => {
    const base = armarLectura(fx.tickets, fx.lineas, {})
    const elegidas = base.facturas.filter(f => f.canal === 'salon' && f.fecha_registra.startsWith('2026-11-1')).slice(0, 3)
    const internas = elegidas.map(f => ({ id: f.id, dia: f.fecha_registra.slice(0, 10), hora: 20, canal: 'salon', netaCts: Math.round(f.neta * 100), pax: 2 }))
    cargarRango.mockResolvedValueOnce({ ...base, facturas: marcarInternas(base.facturas, internas), internas })
    abrir('/ventas?tab=resumen&p=ayer', metas)
    await vi.waitFor(() => expect(document.querySelector('[data-meta="vendido"] .est-cifra-val')).not.toBeNull())
    const conta = cifrasDelRango(base, { desde: '2026-11-01', hasta: '2026-11-17' }).totales.ventaNeta
    expect(document.querySelector('[data-meta="vendido"] .est-cifra-val')!.textContent).toBe(fi(conta))
  })

  it('meta del mes: sin meta cargada lo dice y no lee nada de más', async () => {
    abrir('/ventas?tab=resumen&p=ayer', { ...metas, restaurante: {} } as Meta)
    await screen.findByText(/No hay meta cargada para noviembre/)
    expect(cargarRango).not.toHaveBeenCalled()
  })

  it('meta del mes en otro local: avisa que no tiene meta propia y no lee ni proyecta', async () => {
    vi.mocked(getLocalesVentas).mockResolvedValue([{ id: 'santa-teresa', nombre: 'Local A' }, { id: 'local-b', nombre: 'Local B' }])
    abrir('/ventas?tab=resumen&p=ayer&local=local-b', metas)
    await screen.findByText(/Este local todavía no tiene meta propia/)
    expect(cargarRango).not.toHaveBeenCalled()
    expect(document.querySelector('[data-meta="proyeccion"]')).toBeNull()
    expect(cargar).toHaveBeenCalledWith('local-b', expect.objectContaining({ tipo: 'ayer' }))
    vi.mocked(getLocalesVentas).mockResolvedValue([{ id: 'santa-teresa', nombre: 'Local A' }])
  })
})
