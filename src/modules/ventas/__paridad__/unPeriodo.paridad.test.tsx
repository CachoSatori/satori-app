// @vitest-environment happy-dom
//
// PR 8 · ICP, Cajas y canales y Por línea usan el período, la comparación y el local de arriba. Cambia el rango que reciben, no la
// cuenta: acá la pantalla de ANTES (congelada en `viejas/`, copia de main) y la de ahora leen la misma base ficticia con el mismo
// rango, y tienen que decir lo mismo, cada cifra con su rótulo. Sin equivalencias.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useEffect, type ReactElement } from 'react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { baseFicticia } from './baseFicticia.fixture'
import { comparar, EQUIVALENCIAS } from './equivalencias.testutil'
import { aplanar, leerPantalla, partir } from './loQueSeLee.testutil'

const AHORA = new Date('2026-12-18T02:40:00Z')   // jueves 17-dic, 20:40 en Costa Rica (en UTC ya es 18)
const HOY = '2026-12-17'

const st = vi.hoisted(() => ({
  role: 'owner', base: null as null | { fetch: typeof fetch; enVuelo: () => number },
  propinas: 'todas' as 'todas' | 'ninguna' | 'salteadas', pedidos: [] as string[], caida: false,
}))
vi.mock('../../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u-1', role: st.role } }) }))
vi.mock('../../../shared/api/supabase', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabase: createClient('http://base-ficticia.test', 'clave-falsa', { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: (...a) => st.base!.fetch(...a) } }) }
})

import { getAllEmployees } from '../../../shared/api/admin'
import { getProductMap } from '../../../shared/api/ventas'
import type { DiasMap, ProductMap } from '../../../shared/types/ventas'
import { limpiarCacheLineas } from '../lineasPeriodo'
import { getDiasMapDesdePos } from '../ventasDiasDesdePos'
import { rangoPos } from '../ventasFuente'
import { fusionarProductMap } from '../ventasUtils'
import VentasCajeros from '../VentasCajeros'
import VentasICP from '../VentasICP'
import VentasModule from '../VentasModule'
import VentasSaloneroLineas from '../VentasSaloneroLineas'
import CajerosVieja from './viejas/VentasCajeros.vieja.testutil'
import ICPVieja from './viejas/VentasICP.vieja.testutil'
import LineasVieja from './viejas/VentasSaloneroLineas.vieja.testutil'

const CASOS = [
  { caso: 'mes en curso', url: 'p=mesALaFecha', desde: '2026-12-01', hasta: '2026-12-16', mes: '2026-12', entero: true },
  { caso: 'mes cerrado', url: 'p=mes&d=2026-11-10', desde: '2026-11-01', hasta: '2026-11-30', mes: '2026-11', entero: true },
  { caso: 'semana', url: 'p=semana&d=2026-11-18', desde: '2026-11-16', hasta: '2026-11-22', mes: '2026-11', entero: false },
  { caso: 'año', url: 'p=anioALaFecha', desde: '2026-01-01', hasta: '2026-12-16', mes: '2026', entero: true },
  { caso: 'ayer', url: 'p=ayer', desde: '2026-12-16', hasta: '2026-12-16', mes: '2026-12', entero: false },
  { caso: 'quincena', url: 'p=quincena&d=2026-11-20', desde: '2026-11-16', hasta: '2026-11-30', mes: '2026-11', entero: false },
  { caso: 'rango', url: 'p=rango&desde=2026-10-20&hasta=2026-11-09', desde: '2026-10-20', hasta: '2026-11-09', mes: '2026', entero: false },
]
type Caso = typeof CASOS[number]

/** Dos turnos por día y local, con propina de cada empleado: siempre los mismos números. */
let empleados: { id: string }[] = []
function sesiones() {
  const out: Record<string, unknown>[] = []
  for (let i = 0, d = Date.parse('2025-10-01T00:00:00Z'); d <= Date.parse(`${HOY}T00:00:00Z`); d += 86_400_000, i++) {
    if (st.propinas === 'ninguna' || (st.propinas === 'salteadas' && i % 3 === 0)) continue
    const f = new Date(d).toISOString().slice(0, 10)
    for (const [k, turno] of (['AM', 'PM'] as const).entries()) {
      out.push({
        id: `${f}-${turno}`, session_date: f, shift_type: turno, status: 'closed', location_id: 'santa-teresa', exchange_rate: 500,
        tip_entries: empleados.map((e, j) => ({ employee_id: e.id, hours_worked: 5 + (j % 3), payout_crc: 7_000 + 100 * ((i + j) % 9), points: 1, tip_amount_crc: 3_000 + 250 * ((i * 7 + j * 3 + k) % 11), tip_amount_usd: (i + j) % 4 })),
      })
    }
  }
  return out
}
function conPropinas(base: { fetch: typeof fetch; enVuelo: () => number }) {
  return {
    enVuelo: base.enVuelo,
    fetch: (async (entrada, init) => {
      const u = new URL(entrada instanceof Request ? entrada.url : String(entrada))
      st.pedidos.push(u.pathname.replace('/rest/v1/', ''))
      if (st.caida) return new Response(JSON.stringify({ message: 'caída' }), { status: 500, headers: { 'content-type': 'application/json' } })
      if (!u.pathname.endsWith('/tip_sessions')) return base.fetch(entrada, init)
      const filas = sesiones().filter(s => [...u.searchParams].every(([k, v]) => {
        const x = s[k], [, op, val] = /^(eq|gte|lte)\.(.*)$/.exec(v) ?? []
        return typeof x !== 'string' || !op || (op === 'eq' ? x === val : op === 'gte' ? x >= val : x <= val)
      })).reverse().slice(0, Number(u.searchParams.get('limit') ?? 1000))
      return new Response(JSON.stringify(filas), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch,
  }
}

const respirar = () => act(async () => { await new Promise(r => setTimeout(r, 0)) })
async function quieta() {
  let igual = 0, antes = ''
  for (let i = 0; i < 4000 && igual < 6; i++) {
    await respirar()
    const ahora = document.body.innerHTML
    const cargando = st.base!.enVuelo() > 0 || document.querySelector('.loading-mark, .vt2-cargando, [aria-busy="true"]') !== null || /Cargando datos…|Leyendo/.test(document.body.textContent!)
    igual = !cargando && ahora === antes ? igual + 1 : 0
    antes = ahora
  }
  expect(igual, 'la pantalla no terminó de cargar').toBeGreaterThanOrEqual(6)
}
/** Lo que dice la pantalla. Afuera: los filtros de antes, el encabezado y las comparaciones de ahora. */
const AFUERA = 'style, script, select, .vt-range-bar, .apos-bar, [data-bloque="periodo-de-arriba"], [data-comparacion], .vt2-nota, .est-aviso'
async function leer(ui: ReactElement, url = '', antes?: () => Promise<void> | void) {
  render(<MemoryRouter initialEntries={[`/ventas?tab=equipo&${url}`]}>{ui}</MemoryRouter>)
  await quieta()
  if (antes) { await antes(); await quieta() }
  const raiz = document.body
  const out = { cifras: aplanar(leerPantalla(raiz, AFUERA)), texto: raiz.textContent!.replace(/\s+/g, ' '), html: raiz.innerHTML, avisos: [...raiz.querySelectorAll('.est-aviso')].map(a => a.textContent!), bases: basesDe(raiz) }
  cleanup()
  return out
}
/** Cada comparación en pantalla: rótulo de la tarjeta · base → cambio y valor. */
function basesDe(raiz: Element) {
  return Object.fromEntries([...raiz.querySelectorAll('[data-comparacion] [data-base]')].map(b => {
    const tarjeta = b.closest('.vt-kpi, .apos-kpi')!
    return [`${tarjeta.querySelector('.vt-kpi-label, .apos-kpi-lbl')!.textContent!.split(' — ')[0]} · ${b.getAttribute('data-base')}`, { texto: b.textContent!, valor: b.querySelector('strong') ? partir(b.querySelector('strong')!.textContent!).cifras[0] : null }]
  }))
}
const fechasViejas = (desde: string, hasta: string) => () => {
  const [a, b] = document.querySelectorAll<HTMLInputElement>('input[type="date"]')
  fireEvent.change(a, { target: { value: desde } })
  fireEvent.change(b, { target: { value: hasta } })
}
const tocar = (n: string | RegExp) => { fireEvent.click(screen.getByRole('button', { name: n })) }

/** Todo lo que main tenía cargado (la historia entera, con hoy). */
let todo: { dias: DiasMap; pm: ProductMap }
const deRango = (desde: string, hasta: string): DiasMap => Object.fromEntries(Object.entries(todo.dias).filter(([f]) => f >= desde && f <= hasta))
/**
 * ICP de antes solo sabía de meses. Para un mes o un año se le da la historia entera hasta el último día del rango (sin hoy, que
 * ahora no entra); para otro rango, solo los días y los turnos de ese rango.
 */
async function icpViejo(desde: string, hasta: string, mes: string) {
  const con = st.base!.fetch
  st.base = { ...st.base!, fetch: (async (e, i) => {
    const r = await con(e, i)
    if (!String(e instanceof Request ? e.url : e).includes('/tip_sessions')) return r
    const filas = (await r.json() as { session_date: string }[]).filter(s => s.session_date >= desde && s.session_date <= hasta)
    return new Response(JSON.stringify(filas), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch }
  try { return await leer(<ICPVieja dias={deRango(desde, hasta)} pm={todo.pm} mes={mes} />) } finally { st.base = { ...st.base!, fetch: con } }
}
/** «Diciembre 2026» contra «16–22 nov»: el nombre del período va en el rótulo del ICP; la cifra es la misma. */
const sinNombre = (m: Map<string, string[]>, menos: RegExp = /^$/) =>
  new Map([...m].filter(([k]) => !menos.test(k)).map(([k, v]) => [k.replace(/^ICP Restaurante — [^›]*?(?= ›|$)/, 'ICP Restaurante'), v]))
// PR 9 · los dos textos de las lentes que nombraban el artículo del PoS por su número (677). La foto no los tiene: recién salen al leer.
const DE_LAS_LENTES = [
  { main: /^(Lo que cada uno comandó, línea por línea\. .* El PAX propio son las) unidades del artículo # que esa persona registró\.$/, ahora: '$1 personas que ese usuario cargó en el PoS.', lugar: 0, codigo: '677' },
  { main: /^(Quién corrió la mesa: el dueño es quien) registró el #(, y se lleva la factura entera, .*)$/, ahora: '$1 cargó las personas de la mesa$2', lugar: 0, codigo: '677' },
]
const usadas = new Set<unknown>()
const iguales = (a: Map<string, string[]>, b: Map<string, string[]>) => {
  expect(a.size).toBeGreaterThan(0)
  expect(comparar(a, b, { ...EQUIVALENCIAS, codigos: DE_LAS_LENTES }, usadas as Parameters<typeof comparar>[3])).toEqual([])
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(AHORA)
  st.base = conPropinas(baseFicticia(HOY))
  empleados = await getAllEmployees()
  const pos = await getDiasMapDesdePos(rangoPos('todo'))
  todo = { dias: pos.dias, pm: fusionarProductMap(await getProductMap(), pos.pm) }
  expect(empleados.length).toBeGreaterThan(3)
  expect(todo.dias[HOY]).toBeDefined()
}, 60_000)
afterAll(() => { vi.useRealTimers() })

describe('el mismo rango da las mismas cifras que main', () => {
  it.each(CASOS)('Cajas y canales · $caso (con la lente por línea)', async ({ url, desde, hasta }: Caso) => {
    const viejo = await leer(<CajerosVieja dias={todo.dias} />, '', async () => { fechasViejas(desde, hasta)(); await quieta(); tocar('Leer lente por línea') })
    const nuevo = await leer(<VentasCajeros />, url, () => tocar('Leer lente por línea'))
    expect(viejo.texto).toContain('Lente A')
    iguales(viejo.cifras, nuevo.cifras)
  }, 60_000)

  it.each(CASOS)('Por línea · $caso', async ({ url, desde, hasta }: Caso) => {
    const viejo = await leer(<LineasVieja />, '', async () => { fechasViejas(desde, hasta)(); await quieta(); tocar('Leer') })
    const nuevo = await leer(<VentasSaloneroLineas />, url)
    expect(viejo.texto).toContain('Lente B')
    iguales(viejo.cifras, nuevo.cifras)
  }, 60_000)

  it.each(CASOS)('ICP · $caso', async ({ url, desde, hasta, mes, entero }: Caso) => {
    const viejo = await icpViejo(entero ? '2025-10-01' : desde, hasta, mes)
    const nuevo = await leer(<VentasICP />, url)
    expect(viejo.texto).toMatch(/ICP Restaurante — .*?[1-9]\d*\.\d%/)
    // La tendencia se compara aparte. Con un solo mes de datos, la de antes tampoco pintaba las tarjetas por salonero, que repiten
    // el ICP de la tabla: ahí se comprueba contra la tabla.
    const afuera = entero ? /^Tendencia mensual$/ : /^(Tendencia mensual|# — (Excelente|Bueno|A mejorar))$/
    iguales(sinNombre(viejo.cifras, afuera), sinNombre(nuevo.cifras, afuera))
    const deTabla = [...nuevo.cifras].filter(([k, v]) => / · ICP$/.test(k) && !/RESTAURANTE/.test(k) && v[0].includes('%')).map(([, v]) => v[0]).sort()
    expect([...nuevo.cifras].filter(([k]) => /^# — /.test(k)).flatMap(([, v]) => v).sort()).toEqual(deTabla)
  }, 60_000)
})

it('los dos textos de las lentes se usaron (corre después de los casos)', () => {
  expect(DE_LAS_LENTES.filter(c => !usadas.has(c))).toEqual([])
})

describe('ICP · la tendencia sigue siendo de seis meses', () => {
  /** Las barras: mes y porcentaje del restaurante, y alto y mes de cada salonero. */
  const barras = (html: string) => {
    const caja = document.createElement('div')
    caja.innerHTML = html
    const kpi = [...caja.querySelectorAll('.vt-kpi')].find(k => k.textContent!.startsWith('Tendencia mensual'))!
    const chicas = [...caja.querySelectorAll<HTMLElement>('div')].filter(d => d.style.height === '32px' || d.dataset.barras === 'salonero')
    return {
      restaurante: [...kpi.querySelectorAll<HTMLElement>('div')].filter(d => d.style.height === '60px' || d.dataset.barras === 'restaurante').flatMap(g => [...g.children].map(c => c.textContent)),
      saloneros: Object.fromEntries(chicas.map(g => [g.previousElementSibling!.textContent!, [...g.children].map(c => `${[...c.querySelectorAll('div')].find(d => d.style.height.endsWith('%'))!.style.height} ${c.textContent}`)])),
    }
  }
  it('dice lo mismo que main, con cualquier período, y lo avisa', async () => {
    const viejo = barras((await leer(<ICPVieja dias={todo.dias} pm={todo.pm} mes="2026-11" />)).html)
    expect(viejo.restaurante).toHaveLength(6)
    expect(Object.keys(viejo.saloneros).length).toBeGreaterThan(2)
    for (const url of ['p=mes&d=2026-11-10', 'p=mes&d=2026-03-10', 'p=ayer']) {
      const nuevo = await leer(<VentasICP />, url)
      expect(barras(nuevo.html).restaurante, url).toEqual(viejo.restaurante)
      for (const [quien, b] of Object.entries(barras(nuevo.html).saloneros)) expect(b, `${url} ${quien}`).toEqual(viejo.saloneros[quien])
      expect(nuevo.texto).toContain('Los últimos seis meses, el actual hasta hoy. No cambia con el período de arriba.')
    }
  }, 60_000)
})

describe('la comparación de arriba', () => {
  const NOV = 'p=mes&d=2026-11-10'   // contra octubre 2026 y contra nov 2025, mismo día de semana (2 nov – 1 dic)
  it('Cajas y canales: cada base es la pantalla de main con esas fechas', async () => {
    const { bases } = await leer(<VentasCajeros />, NOV)
    expect(Object.keys(bases)).toHaveLength(6)
    const base = async (desde: string, hasta: string) => (await leer(<CajerosVieja dias={todo.dias} />, '', fechasViejas(desde, hasta))).cifras
    const [ant, anio] = [await base('2026-10-01', '2026-10-31'), await base('2025-11-02', '2025-12-01')]
    for (const [k, c] of [['anteriorEquivalente', ant], ['anioMismoDiaSemana', anio]] as const) {
      expect(bases[`Total cajeros · ${k}`].valor).toBe(c.get('Total cajeros')![0])
      expect(c.get('Delivery')).toContain(bases[`Delivery · ${k}`].valor)
      expect(bases[`Ticket prom. · ${k}`].valor).toBe(c.get('Ticket prom.')![0])
    }
    expect(bases['Total cajeros · anteriorEquivalente'].texto).toMatch(/^[▲▼] [+−][\d,]+ % vs mes anterior \(1–31 oct\): ₡/)
  }, 60_000)
  it('ICP: en puntos, contra el ICP de main de ese mes', async () => {
    const { bases, cifras } = await leer(<VentasICP />, `${NOV}&c=anterior`)
    expect(Object.keys(bases)).toEqual(['ICP Restaurante · anteriorEquivalente'])
    const oct = (await leer(<ICPVieja dias={todo.dias} pm={todo.pm} mes="2026-10" />)).cifras.get('ICP Restaurante — Octubre 2026')![0]
    expect(bases['ICP Restaurante · anteriorEquivalente'].valor).toBe(oct)
    const [ahora, antes] = [cifras.get('ICP Restaurante — Noviembre 2026')![0], oct].map(x => Number(x.replace(',', '.').replace('%', '')))
    const dice = bases['ICP Restaurante · anteriorEquivalente'].texto.match(/^([▲▼]) ([+−])([\d,]+) pts vs mes anterior \(1–31 oct\)/)!
    expect(dice.slice(1, 3)).toEqual(ahora > antes ? ['▲', '+'] : ['▼', '−'])
    expect(Math.abs(Number(dice[3].replace(',', '.')) - Math.abs(ahora - antes))).toBeLessThan(0.11)   // los dos están redondeados
    expect(cifras.has('ICP Restaurante — Noviembre 2026')).toBe(true)
  }, 60_000)
  it('Por línea: neta y facturas; si la base no existe, lo dice', async () => {
    const { bases } = await leer(<VentasSaloneroLineas />, `${NOV}&c=anterior`)
    const oct = (await leer(<LineasVieja />, '', async () => { fechasViejas('2026-10-01', '2026-10-31')(); await quieta(); tocar('Leer') })).cifras
    expect(bases['Neta del período · anteriorEquivalente'].valor).toBe(oct.get('Neta del período')![0])
    expect(bases['Facturas · anteriorEquivalente'].valor).toBe(oct.get('Facturas')![0])
    const sin = (await leer(<VentasSaloneroLineas />, 'p=mes&d=2025-11-10&c=anio')).bases
    expect(sin['Facturas · anioMismoDiaSemana'].texto).toMatch(/^sin comparación/)
  }, 60_000)
})

describe('lo que no se puede calcular se avisa; nunca un cero', () => {
  const PANTALLAS: [string, ReactElement][] = [['ICP', <VentasICP />], ['Cajas y canales', <VentasCajeros />], ['Por línea', <VentasSaloneroLineas />]]
  it.each(PANTALLAS)('%s · hoy, antes del PoS y un período sin ventas', async (_, ui) => {
    st.pedidos.length = 0
    const hoy = await leer(ui, 'p=hoy')
    expect(hoy.avisos).toEqual([expect.stringMatching(/^Hoy está en curso\. .*«En vivo»/)])
    expect(st.pedidos.filter(p => /pos_|tip_/.test(p))).toEqual([])
    const viejo = await leer(ui, 'p=rango&desde=2023-05-01&hasta=2023-05-31')
    expect(viejo.avisos).toEqual([expect.stringMatching(/^No hay facturas de esas fechas\./)])
    const vacio = await leer(ui, 'p=mes&d=2025-03-10')
    expect(vacio.avisos).toHaveLength(1)
    expect(vacio.avisos[0]).toMatch(/^(No hay ventas de saloneros|Sin ventas de caja|No hay facturas cerradas) en el período\./)
    for (const p of [hoy, viejo, vacio]) expect(p.texto).not.toMatch(/₡|\d ?%/)
  }, 60_000)
  it.each(PANTALLAS)('%s · un rango que empieza antes del PoS lo dice', async (_, ui) => {
    expect((await leer(ui, 'p=rango&desde=2023-12-01&hasta=2026-12-10')).avisos).toContain('El período está incompleto. El PoS tiene ventas desde el 5 ene 2024: lo de antes no está sumado.')
  }, 60_000)
  it.each(PANTALLAS)('%s · si no se pudo leer, lo dice y se puede reintentar', async (_, ui) => {
    limpiarCacheLineas()
    st.caida = true
    try {
      const p = await leer(ui, 'p=mes&d=2026-11-10', async () => { expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy(); st.caida = false; tocar('Reintentar') })
      expect(p.avisos.join()).not.toContain('No se pudo leer')
      expect(p.texto).toMatch(/₡/)
    } finally { st.caida = false }
  }, 60_000)
  it('ICP sin turnos de propina cerrados: «—» y aviso, no 0 %; con algunos, dice cuántos días faltan', async () => {
    try {
      st.propinas = 'ninguna'
      const p = await leer(<VentasICP />, 'p=mes&d=2026-11-10')
      expect(p.avisos).toEqual(['No hay turnos de propina cerrados en el período. El ICP no se puede calcular; las ventas sí se ven.'])
      expect(p.cifras.get('ICP Restaurante — Noviembre 2026')).toEqual(['—'])
      expect(p.texto).not.toContain('0.0%')
      st.propinas = 'salteadas'
      expect((await leer(<VentasICP />, 'p=mes&d=2026-11-10')).avisos).toEqual([
        expect.stringMatching(/^Faltan propinas\. En 10 de 30 días con ventas/),
        expect.stringMatching(/^Faltan propinas en la comparación\. En 10 de 31 días con ventas de mes anterior \(1–31 oct\) .* En 10 de 30 días con ventas de año pasado/),
      ])
    } finally { st.propinas = 'todas' }
  }, 60_000)
})

it.each<[string, ReactElement, boolean]>([
  ['ICP', <VentasICP />, false], ['Cajas y canales, con la lente', <VentasCajeros />, true], ['Por línea', <VentasSaloneroLineas />, false],
])('%s · el local es el de arriba: ventas, propinas y lentes se piden de ese local', async (_, ui, lente) => {
  limpiarCacheLineas()
  const con = st.base!.fetch, urls: string[] = []
  st.base = { ...st.base!, fetch: ((e, i) => {
    // Nosara no tiene ventas en la base ficticia: se le prestan las de Santa Teresa, para llegar a leer todo.
    const url = e instanceof Request ? e.url : String(e), cuerpo = String(i?.body ?? '')
    urls.push(`${url} ${cuerpo}`)
    const aca = (x: string) => x.replaceAll('nosara', 'santa-teresa')
    return con(aca(url), { ...i, ...(i?.body ? { body: aca(cuerpo) } : {}) })
  }) as typeof fetch }
  try {
    const p = await leer(ui, 'p=mes&d=2026-11-10&local=nosara', lente ? () => tocar('Leer lente por línea') : undefined)
    expect(p.texto).toMatch(/₡/)
  } finally { st.base = { ...st.base!, fetch: con } }
  const deLocal = urls.filter(u => /pos_ventas_tickets_rango|pos_ndf_tickets|tip_sessions/.test(u))
  expect(deLocal.length).toBeGreaterThan(1)
  expect(deLocal.filter(u => !u.includes('nosara'))).toEqual([])
}, 60_000)

it('«Cambiar período» abre el cajón de arriba, y las tres cambian juntas; ninguna tiene filtro propio', async () => {
  render(<MemoryRouter initialEntries={['/ventas?tab=equipo&v=icp&p=mes&d=2026-11-10']}><VentasModule /></MemoryRouter>)
  await quieta()
  for (const n of ['Cajas y canales', 'Por línea']) { tocar(n); await quieta() }
  const dicen = () => [...document.querySelectorAll('[data-bloque="periodo-de-arriba"] strong')].map(e => e.textContent)
  expect(dicen()).toEqual(['1–30 nov', '1–30 nov', '1–30 nov'])
  expect(document.querySelectorAll('.vt-seccion-cuerpo input[type="date"], .vt-seccion-cuerpo select')).toHaveLength(0)
  fireEvent.click(screen.getAllByRole('button', { name: 'Cambiar período' })[1])
  const cajon = screen.getByRole('dialog', { name: 'Período' })
  fireEvent.click(within(cajon).getByRole('button', { name: 'Quincena' }))
  fireEvent.click(within(cajon).getByRole('button', { name: 'Listo' }))
  await quieta()
  expect(dicen()).toEqual(['16–30 nov', '16–30 nov', '16–30 nov'])
  cleanup()
}, 60_000)

it.each(['owner', 'manager', 'contador'])('%s ve las tres, como en main', async role => {
  st.role = role
  render(<MemoryRouter initialEntries={['/ventas?tab=equipo']}><VentasModule /></MemoryRouter>)
  try {
    await quieta()
    for (const n of ['ICP', 'Cajas y canales', 'Por línea']) expect(screen.getByRole('button', { name: n })).toBeTruthy()
  } finally { cleanup(); st.role = 'owner' }
}, 60_000)

describe('sin período elegido', () => {
  const dicen = () => [document.querySelector('.vt-periodo .vt-rango-txt strong')!.textContent, ...[...document.querySelectorAll('[data-bloque="periodo-de-arriba"] strong')].map(e => e.textContent)]
  const abrir = async (url: string) => {
    render(<MemoryRouter initialEntries={[url]}><VentasModule /></MemoryRouter>)
    await quieta()
    for (const n of ['Cajas y canales', 'Por línea']) { tocar(n); await quieta() }
  }
  it('«Equipo» y sus tres secciones abren en el mismo: el mes en curso, hasta ayer', async () => {
    await abrir('/ventas?tab=equipo&v=icp')
    expect(dicen()).toEqual(Array(4).fill('1–16 dic · hasta ayer'))
    // La ficha también: es de la misma pantalla.
    fireEvent.click(document.querySelector('table[aria-label="Equipo"] tbody button')!)
    expect(screen.getByRole('dialog').textContent).toContain('1–16 dic')
    cleanup()
  }, 60_000)
  it('cambiar solo la comparación no fija el período en la dirección: sigue abriendo en «Mes»', async () => {
    let url = ''
    const Mira = () => { const l = useLocation(); useEffect(() => { url = l.search }); return null }
    render(<MemoryRouter initialEntries={['/ventas?tab=equipo&v=cajas']}><VentasModule /><Mira /></MemoryRouter>)
    await quieta()
    tocar('Cambiar período')
    const cajon = within(screen.getByRole('dialog', { name: 'Período' }))
    fireEvent.click(cajon.getByRole('button', { name: /^Año pasado, mismas fechas/ }))
    fireEvent.click(cajon.getByRole('button', { name: 'Listo' }))
    await quieta()
    expect(url).toBe('?tab=equipo&v=cajas&c=anioFechas')
    expect(document.querySelector('[data-bloque="periodo-de-arriba"] strong')!.textContent).toBe('1–16 dic · hasta ayer')
    expect([...document.querySelectorAll('[data-pantalla="cajeros"] .vt-kpi [data-base]')].map(b => b.getAttribute('data-base'))).toEqual(Array(3).fill('anioMismasFechas'))
    cleanup()
  }, 60_000)
  it('el día 1 no hay días cerrados del mes: se ve el mes anterior entero, como en «Tiempos», y ningún cero', async () => {
    vi.setSystemTime(new Date('2026-12-02T02:40:00Z'))   // 1-dic, 20:40 en Costa Rica
    try {
      render(<MemoryRouter initialEntries={['/ventas?tab=tiempos']}><VentasModule /></MemoryRouter>)
      await quieta()
      const tiempos = document.querySelector('.vt-periodo .vt-rango-txt strong')!.textContent
      cleanup()
      expect(tiempos).toBe('1–30 nov')
      await abrir('/ventas?tab=equipo&v=icp')
      expect(dicen()).toEqual(Array(4).fill(tiempos))
      expect(document.querySelector('[data-pantalla="cajeros"] .vt-kpi-val')!.textContent).toMatch(/^₡[1-9]/)
      cleanup()
    } finally { vi.setSystemTime(AHORA) }
  }, 60_000)
})
