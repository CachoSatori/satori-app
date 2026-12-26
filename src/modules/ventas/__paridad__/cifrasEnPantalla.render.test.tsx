// @vitest-environment happy-dom
//
// CIFRAS EN PANTALLA (rediseño de usabilidad de Ventas, dic-2026). Para cada vista y período de una base ficticia lee TODA la
// pantalla con las secciones abiertas y compara cada cifra CON SU RÓTULO contra la foto de `main` de antes del rediseño
// (`cifras-main.json`, sobre 2596eb41): cuántas veces está, con qué signo, flecha y color, y al lado de qué texto.
//   · Lo que un PR mueva de lugar no la rompe.
//   · Una cifra que cambie, falte, sobre, se repita o quede con el rótulo de otra, sí. «debajo» por «arriba», también.
//   · Un rótulo que cambia de palabras se declara en `equivalencias.testutil.ts`, a la vista de quien revisa.
// Aparte: la raya «tocaba» y los colores de la meta, y la tarjeta «Hoy, en vivo», que tiene que decir lo de «En vivo».
// Afuera: la barra de período (solo fechas).
//
// La foto NO se rehace para que un cambio pase. Se tomó corriendo ESTOS archivos sobre `main`; solo si el dueño aprueba que una
// cifra cambie, y sobre el `main` que la traiga:
//   ACTUALIZAR_CIFRAS=1 npx vitest run src/modules/ventas/__paridad__/cifrasEnPantalla.render.test.tsx
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { useEffect } from 'react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { pantallaDe } from '../barraVentas.testutil'
import { baseFicticia } from './baseFicticia.fixture'
import { aplanar, leerPantalla, partir, type Pantalla } from './loQueSeLee.testutil'
import { juntar, leerComoTabla, unirGrupos, type FilaArmada } from './comoTabla.testutil'
import { comparar, EQUIVALENCIAS, type Codigo, type Equivalencias, type Renombre, type Reparto } from './equivalencias.testutil'

// Jueves 17-dic-2026, 20:40 en Costa Rica: en UTC ya es viernes 18 (reloj de noche, R34).
const AHORA = new Date('2026-12-18T02:40:00Z')
const HOY = '2026-12-17'

const st = vi.hoisted(() => ({ role: 'owner', base: null as null | { fetch: typeof fetch; enVuelo: () => number } }))
vi.mock('../../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u-1', role: st.role } }) }))
vi.mock('../../../shared/api/supabase', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabase: createClient('http://base-ficticia.test', 'clave-falsa', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (...a) => st.base!.fetch(...a) },
    }),
  }
})

import VentasModule from '../VentasModule'

const FOTO = resolve(process.cwd(), 'src/modules/ventas/__paridad__/cifras-main.json')
const ACTUALIZAR = process.env.ACTUALIZAR_CIFRAS === '1'
/** Cada caso: lo que se leyó, o el nombre del caso que dio exactamente lo mismo. */
const foto: Record<string, Pantalla | string> = existsSync(FOTO) ? JSON.parse(readFileSync(FOTO, 'utf8')) as Record<string, Pantalla | string> : {}
const deLaFoto = (clave: string): Pantalla | undefined => { const f = foto[clave]; return typeof f === 'string' ? foto[f] as Pantalla : f }

const respirar = () => act(async () => { await new Promise(r => setTimeout(r, 0)) })
/** Espera a que no quede ninguna lectura en curso ni nada por pintar (tope explícito: 4000 vueltas). */
async function quieta() {
  let igual = 0, antes = ''
  for (let i = 0; i < 4000 && igual < 6; i++) {
    await respirar()
    const ahora = document.body.innerHTML
    const cargando = st.base!.enVuelo() > 0 || document.querySelector('.loading-mark, .vt2-cargando, [aria-busy="true"]') !== null
    igual = !cargando && ahora === antes ? igual + 1 : 0
    antes = ahora
  }
  expect(igual, 'la pantalla no terminó de cargar').toBeGreaterThanOrEqual(6)
}
/** Un botón, por su texto y la lista donde está: el mismo producto puede estar en dos listas. */
const nombreDe = (b: Element) => `${b.closest('[aria-label]:not(button)')?.getAttribute('aria-label') ?? ''}|${b.textContent ?? ''}`
/** Abre los desplegables y todo botón «cerrado» de lo que se mira (fichas, filas que se expanden). */
async function abrirTodo(raiz: string) {
  const vistos = new Set<string>()
  for (let vuelta = 0; vuelta < 6; vuelta++) {
    const cerrados = [...document.querySelectorAll<HTMLDetailsElement>(`${raiz} details:not([open])`)]
    const botones = [...document.querySelectorAll<HTMLButtonElement>(`${raiz} button[aria-expanded="false"]:not([aria-haspopup])`)]
      .filter(b => !vistos.has(nombreDe(b)))
    if (cerrados.length === 0 && botones.length === 0) return
    for (const d of cerrados) { d.open = true; fireEvent(d, new Event('toggle')) }
    for (const b of botones) { vistos.add(nombreDe(b)); fireEvent.click(b) }
    await quieta()
  }
}

const AFUERA = 'style, script, select, [aria-label="Período y comparación"], [data-bloque="hoy"], [data-bloque="periodo-de-arriba"], [data-comparacion], ' +
  // PR 9 · lo que «Productos» recibió de «Mix» e «Ing. Menú»: cifras que en main no estaban acá. Se comprueban aparte (abajo).
  '[data-bloque="ticket-item"], .vt-de-seccion, [data-bloque="popularidad-bebida"]'
/**
 * Dónde se lee cada vista. Desde el PR 3 una pestaña tiene su pantalla y, debajo, secciones: `v=…` abre la suya. La foto es
 * de una vista por vez, así que se lee solo esa; la prueba «con todas sus secciones» mira la pestaña entera.
 */
const lugarDe = (consulta: string) => (consulta.includes('&v=') ? '.vt-seccion-cuerpo' : '.vt-content [data-pantalla]')
const tocar = async (b: Element) => { fireEvent.click(b); await quieta() }
const GRUPOS = '[aria-label="Columnas de la tabla"] button'
const LISTA_EQUIPO = 'ol[aria-label="Equipo"]'
/** «Equipo» en la compu: la tabla va en cuatro grupos de columnas; se pasa por todos y se junta. */
async function gruposDeEquipo(raiz: Element): Promise<Pantalla> {
  const vistas: Pantalla[] = []
  for (const g of [...raiz.querySelectorAll(GRUPOS)]) {
    await tocar(g)
    const caja = raiz.querySelector('table[aria-label="Equipo"]')!.parentElement!
    vistas.push(leerPantalla(caja, AFUERA))
  }
  return unirGrupos(vistas, 2)
}
/**
 * «Equipo» en el celular: una lista y, al tocar, la ficha de cada persona y la del equipo. Se arma la tabla de antes: el puesto,
 * el nombre y los días salen del renglón; las 20 cifras, de la ficha, cada una con el rótulo que tiene ahí. Lo que la ficha ya
 * tenía (12 semanas, productos) no va: la foto no la abría.
 */
async function fichasDeEquipo(raiz: Element): Promise<Pantalla> {
  const columnas: string[] = []
  const filas: FilaArmada[] = []
  for (const li of [...raiz.querySelectorAll(`${LISTA_EQUIPO} > li`)]) {
    const [n, nombre, abajo, valor] = ['.n', '.t b', '.t small', '.v b'].map(s => li.querySelector(s))
    const boton = li.querySelector('button')
    if (!boton) { filas.push({ celdas: [[n!], [nombre!, abajo!], [valor!], [li.querySelectorAll('.v small')[1]]] }); continue }
    await tocar(boton)
    const hoja = document.querySelector('[role="dialog"]')!
    expect(hoja.getAttribute('aria-label')!.toUpperCase()).toBe(nombre!.textContent!.toUpperCase())
    const suyas = new Map([...hoja.querySelectorAll('.vt-ficha-grupo .est-cifra')].map(c =>
      [c.querySelector('.est-etq')!.textContent!, [...c.querySelectorAll('.est-cifra-val, .est-cifra-nota')] as Node[]]))
    // El renglón dice lo mismo que la ficha.
    expect(suyas.get(li.querySelector('.v small')!.textContent!)?.[0].textContent ?? '—').toBe(valor!.textContent)
    if (abajo) {
      expect(hoja.querySelector('.vt-ficha > .est-nota')!.textContent!.endsWith(abajo.textContent!)).toBe(true)
      if (columnas.length === 0) columnas.push(...suyas.keys())
      expect([...suyas.keys()]).toEqual(columnas)
      filas.push({ celdas: [[n!], [nombre!, abajo], ...columnas.map(c => suyas.get(c)!)] })
    } else {
      expect([...suyas.keys()].filter(c => !columnas.includes(c))).toEqual([])
      filas.push({ colspanPrimera: 2, celdas: [[nombre!], ...columnas.map(c => suyas.get(c) ?? null)] })
    }
    await tocar([...hoja.querySelectorAll('button')].at(-1)!)
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  }
  return leerComoTabla('Equipo', ['#', 'Salonero', ...columnas], filas)
}
const LISTA = 'ul.vt-lista'
/** Las tablas de «En vivo» no tenían nombre: en la foto se llaman como sus columnas, en este orden. */
const TABLAS_EN_VIVO = [
  ['Mesa', 'Salonero', 'Canal', 'PAX', 'Abierta', 'Pedido ₡ (con IVA y serv.)', 'Prom/pax'],
  ['Turno', 'Venta neta', '% del día', 'Tickets', 'Ticket prom.', 'PAX', 'Prom/PAX'],
  ['Mesero', 'Ventas', '% del turno', 'Órdenes', 'Ticket prom.', 'PAX', 'Prom/PAX'],
  ['#', 'Salonero', 'PAX', 'Ventas', 'Prom/PAX', 'Ticket/ítem', 'Beb/PAX', 'Ratio C/B', 'vs general'],
]
/**
 * Las listas del celular (`ListaDatos`), cada una como la tabla de antes: la fila es el nombre del renglón y cada valor lleva el
 * rótulo que tiene al lado. Los renglones de adentro (familias, productos) son filas de la misma tabla. Lo que se adelanta en
 * corto tiene que estar adentro, igual, y no se cuenta dos veces.
 */
const listasComoTablas = (raiz: Element) => listasDe(raiz, raiz)
function listasDe(raiz: Element, donde: Element): Pantalla[] {
  return [...donde.querySelectorAll(LISTA)].filter(l => !l.parentElement!.closest(`${LISTA}, [data-bloque="popularidad-bebida"]`)).map(lista => {
    const propia = lista.getAttribute('data-columna') ?? ''
    const columnas = [propia]
    const filas: { nombre: Node[]; datos: Map<string, Node[]> }[] = []
    for (const li of lista.querySelectorAll('li:not(.apos-detalle-productos li)')) {
      const cara = li.firstElementChild!
      expect(cara.matches('div, [aria-expanded="true"]'), `renglón sin abrir: ${cara.textContent}`).toBe(true)
      const uno = (sel: string) => [...cara.querySelectorAll(sel)]
      const datos = new Map<string, Node[]>([[uno('.rotulo')[0]?.textContent ?? ' 2', [...uno('.v > b'), ...uno('.pie')]]])
      if (uno('.n').length > 0) datos.set('#', uno('.n'))
      if (uno('.cambio').length > 0) datos.set(' 3', uno('.cambio'))
      for (const d of li.querySelectorAll(':scope > .vt-lista-mas > dl > div')) {
        if (d.querySelector('.vt-de-seccion')) continue   // PR 9: el % de su sección, que en main no estaba
        const k = d.querySelector('dt')!.textContent!
        expect(datos.has(k), `«${k}» dos veces en ${cara.textContent}`).toBe(false)
        datos.set(k, [d.querySelector('dd')!])
      }
      const adentro = [...datos.values()].flat().flatMap(n => partir(n.textContent!).cifras)
      for (const c of uno('.corto').flatMap(e => partir(e.textContent!).cifras)) expect(adentro, `en corto: ${cara.textContent}`).toContain(c)
      for (const k of datos.keys()) if (!columnas.includes(k)) columnas.push(k)
      // «Mesa 7» en la lista es «7» en la columna «Mesa».
      const nombre = uno('.t > b')[0].textContent!
      const limpio = propia && nombre.startsWith(`${propia} `) && /^\d+$/.test(nombre.slice(propia.length + 1)) ? [document.createTextNode(nombre.slice(propia.length + 1))] : uno('.t > b')
      filas.push({ nombre: [...limpio, ...uno('.sub')], datos })
    }
    const deEnVivo = TABLAS_EN_VIVO.find(t => raiz.querySelector('[data-bloque="ahora"]') && t.length === columnas.length && t.every(c => columnas.includes(c)))
    if (deEnVivo) return leerComoTabla(deEnVivo.map(c => partir(c).plantilla).join(' / '), deEnVivo, filas.map(f => ({ celdas: deEnVivo.map(c => (c === propia ? f.nombre : f.datos.get(c) ?? null)) })))
    const p = leerComoTabla(lista.getAttribute('aria-label')!, columnas.map(c => (/^ \d$/.test(c) ? '' : c)),
      filas.map(f => ({ celdas: [f.nombre, ...columnas.slice(1).map(c => f.datos.get(c) ?? null)] })))
    // Sin encabezado, la tabla de antes no tenía columnas: «columna 2», «columna 3».
    if (columnas.slice(1).every(c => /^ \d$/.test(c)) && !columnas[0]) p.tablas[0].columnas = []
    return p
  })
}
/** Las tarjetas con productos de «Regalías», que en el celular van adentro de su renglón: se leen sueltas, como antes. */
function tarjetasDeRenglon(raiz: Element): Pantalla[] {
  const caja = document.createElement('div')
  for (const t of raiz.querySelectorAll(`${LISTA} [data-tarjeta]`)) caja.append(t.cloneNode(true))
  return caja.childElementCount > 0 ? [leerPantalla(caja, AFUERA)] : []
}
/** «Por turno» de «Tiempos»: dos tarjetas y el total, como la tabla «Turno» de antes. */
function turnosComoTabla(raiz: Element): Pantalla[] {
  const tarjetas = [...raiz.querySelectorAll('.vt-turno')]
  if (tarjetas.length === 0) return []
  const rotulo = (t: Element, d: string, ...sin: string[]) => {
    const c = t.querySelector(`[data-dato="${d}"]`)!.parentElement!.cloneNode(true) as Element
    c.querySelectorAll(['[data-dato]', ...sin].join(', ')).forEach(e => e.remove())
    return c.textContent!.replace(/\s+/g, ' ').trim()
  }
  const columnas = ['Turno', rotulo(tarjetas[0], 'neta'), `% ${rotulo(tarjetas[0], 'pct')}`, rotulo(tarjetas[0], 'vpp')]
  const total = raiz.querySelector('[data-fila="total-turno"]')!
  return [leerComoTabla('Turno', columnas, [
    ...tarjetas.map(t => ({ celdas: [[document.createTextNode(t.querySelector('[data-dato="turno"]')!.textContent!)], ...['neta', 'pct', 'vpp'].map(d => [t.querySelector(`[data-dato="${d}"]`)!])] })),
    { celdas: [[total.firstChild!], [total.querySelector('b')!], [total.querySelector('[data-dato="pct"]')!], null] },
  ])]
}
/** El titular de «Día de semana» repite el promedio más alto de su tabla: se comprueba y no se cuenta de nuevo. */
const TITULAR_DIA = '[data-seccion="dia-semana"] .vt-seccion-cab small'
function revisarTitularDia(raiz: Element) {
  const t = raiz.querySelector(TITULAR_DIA)
  const dicho = t?.textContent!.match(/^El mejor: (\S+) · (.+) por día$/)
  if (!dicho) { if (t) expect(partir(t.textContent!).cifras).toEqual([]); return }
  const fila = [...raiz.querySelectorAll('table[aria-label="Día de semana"] [data-dow]')].find(f => f.querySelector('td')!.firstChild!.textContent!.toLowerCase() === dicho[1])!
  expect(fila.querySelectorAll('td')[1].textContent).toBe(dicho[2])
  const promedios = [...raiz.querySelectorAll('table[aria-label="Día de semana"] [data-dow]')].map(f => Number(f.querySelectorAll('td')[1].textContent!.replace(/\D/g, '')))
  expect(Number(dicho[2].replace(/\D/g, '')), 'el titular es el promedio más alto').toBe(Math.max(...promedios))
}

/**
 * «En vivo»: tres titulares repiten cifras que están adentro de la sección (o en «Ahora»). Se comprueba que digan lo mismo, cada
 * una con su nombre, y no se cuentan de nuevo. «Saloneros» muestra una de sus tres vistas por vez: se pasa por las tres.
 */
const TITULARES_EN_VIVO = ['mesas', 'turnos', 'ritmo'].map(s => `[data-seccion="${s}"] .vt-seccion-cab small`).join(', ')
const SALONEROS = '[data-vista-saloneros]'
async function leerEnVivo(raiz: Element): Promise<Pantalla> {
  const que = (s: string) => raiz.querySelector(`[data-seccion="${s}"] .vt-seccion-cab small`)!.textContent!
  const abierto = raiz.querySelector('[data-hoy="abierto"]')!
  expect(partir(que('mesas')).cifras).toEqual([partir(abierto.querySelector('.est-cifra-nota')!.textContent!).cifras[0], partir(abierto.querySelector('.est-cifra-val')!.textContent!).cifras[0]])
  const cuerpo = raiz.querySelector('[data-seccion="turnos"] .vt-seccion-cuerpo')!
  const turnos = [...cuerpo.querySelectorAll('tbody tr, ul.vt-lista > li')].slice(0, -1)
    .map(f => `${(f.querySelector('td, .t > b')!.textContent!).split(' · ')[0]} ${f.querySelector('td:nth-child(2), .v > b')!.textContent}`)
  expect(que('turnos')).toBe(turnos.join(' · '))
  const alto = raiz.querySelector('[data-seccion="ritmo"] svg')!.getAttribute('aria-label')!
  expect(que('ritmo')).toBe(`La hora más fuerte: ${alto.match(/a las (\S+)/)![1]}`)
  const vistas: Pantalla[] = []
  for (const b of [...raiz.querySelectorAll('[aria-label="Qué ver de los saloneros"] button')]) {
    await tocar(b)
    await abrirTodo(SALONEROS)
    const v = raiz.querySelector(SALONEROS)!
    vistas.push(...listasDe(raiz, v), leerPantalla(v, `${AFUERA}, ${LISTA}`))
  }
  expect(vistas.length).toBeGreaterThanOrEqual(3)
  const resto = [...raiz.querySelectorAll(LISTA)].filter(l => !l.closest(SALONEROS)).flatMap(l => listasDe(raiz, l.parentElement!))
  return juntar(leerPantalla(raiz, `${AFUERA}, ${LISTA}, ${SALONEROS}, ${TITULARES_EN_VIVO}, .vt-local, [aria-label="Jornada"]`), ...resto, ...vistas)
}

/** Una vista ya abierta, con lo que se ve al tocar puesto en su lugar. */
async function leerVista(raiz: Element): Promise<Pantalla> {
  if (raiz.querySelector('[data-bloque="ahora"]')) return leerEnVivo(raiz)
  revisarTitularDia(raiz)
  const sueltos = [...listasComoTablas(raiz), ...tarjetasDeRenglon(raiz), ...turnosComoTabla(raiz)]
  if (sueltos.length > 0 || raiz.querySelector(TITULAR_DIA)) {
    return juntar(leerPantalla(raiz, `${AFUERA}, ${LISTA}, .vt-turno, [data-fila="total-turno"], ${TITULAR_DIA}`), ...sueltos)
  }
  if (raiz.querySelector(GRUPOS)) {
    const equipo = await gruposDeEquipo(raiz)
    return juntar(leerPantalla(raiz, `${AFUERA}, table[aria-label="Equipo"]`), equipo)
  }
  if (raiz.querySelector(LISTA_EQUIPO)) {
    const equipo = await fichasDeEquipo(raiz)
    return juntar(leerPantalla(raiz, `${AFUERA}, ${LISTA_EQUIPO}`), equipo)
  }
  return leerPantalla(raiz, AFUERA)
}

/** Lee la pantalla ya montada y abierta. `revisar` mira algo más antes de desmontarla. */
/**
 * En main «Equipo» sin período abría en «Ayer»; desde el 25-dic (decisión del dueño), en «Mes». La foto sin período se compara con
 * «Ayer» puesto a mano; lo que abre ahora se compara con la foto del mes (abajo).
 */
const comoEnMain = (consulta: string) => (/^tab=equipo(?!.*&v=)(?!.*p=)/.test(consulta) ? `${consulta}&p=ayer` : consulta)
async function leer(role: string, consulta: string, revisar?: () => void): Promise<Pantalla> {
  st.role = role
  render(<MemoryRouter initialEntries={[`/ventas?${consulta}`]}><VentasModule /></MemoryRouter>)
  await quieta()
  const lugar = lugarDe(consulta)
  await abrirTodo(lugar)
  expect(document.querySelectorAll(lugar), 'una sola vista a la vez').toHaveLength(1)
  const p = await leerVista(document.querySelector(lugar)!)
  revisar?.()
  cleanup()
  return p
}

/** «Tocaba»: la raya va donde cae la meta a la fecha dentro de la meta del mes, y cada color dice lo que dice el texto. */
function revisarMeta() {
  const m = document.querySelector('[data-bloque="meta-mes"]')
  if (!m?.querySelector('[data-meta="ritmo"]')) return
  const plata = (t: string) => Number(partir(t).cifras[0].replace(/\D/g, ''))
  const el = (sel: string) => m.querySelector<HTMLElement>(sel)!
  const metaMes = plata(el('[data-meta="vendido"] .est-cifra-nota').textContent!)
  const tocaba = plata(el('[data-meta="falta"]').textContent!)
  expect(parseFloat(el('.vt-barra-meta em').style.left)).toBeCloseTo((tocaba / metaMes) * 100, 2)
  expect(parseFloat(el('.vt-barra-meta span').style.width)).toBeCloseTo(Math.min(100, (plata(el('[data-meta="vendido"] .est-cifra-val').textContent!) / metaMes) * 100), 2)
  const proyeccion = plata(el('[data-meta="proyeccion"] .est-cifra-val').textContent!)
  const nota = el('[data-meta="proyeccion"] .est-cifra-nota')
  const llega = proyeccion >= metaMes
  expect(nota.textContent).toMatch(llega ? /arriba$/ : /debajo$/)
  expect(nota.querySelector('[data-tono]')!.getAttribute('data-tono')).toBe(llega ? 'musgo' : 'laca')
  const ritmo = Number(partir(el('[data-meta="ritmo"] .est-cifra-val').textContent!).cifras[0].replace('%', ''))
  if (ritmo !== 100) expect(el('[data-meta="ritmo"] .est-cifra-val [data-tono]').getAttribute('data-tono')).toBe(ritmo > 100 ? 'musgo' : 'laca')
}
function leerHoy(): Record<string, string> {
  const h = document.querySelector('[data-bloque="hoy"], [data-bloque="periodo-de-arriba"], [data-comparacion]')
  if (!h) return {}
  const de = (sel: string) => partir(h.querySelector(sel)!.textContent!)
  const cmp = h.querySelector('[data-hoy="comparacion"] strong')!
  const c = partir(cmp.textContent!)
  return {
    cobrado: de('[data-hoy="cobrado"] .est-cifra-val').cifras[0], abierto: de('[data-hoy="abierto"] .est-cifra-val').cifras[0],
    mesas: de('[data-hoy="abierto"] .est-cifra-nota').cifras.join(' · '),
    cambio: `${c.plantilla.replace('#', '')}${c.cifras[0]} ${cmp.getAttribute('data-tono') === 'musgo' ? '(bien)' : '(mal)'}`,
  }
}

const PERIODOS = [
  'p=ayer', 'p=semana', 'p=quincena', 'p=mesALaFecha', 'p=mes&d=2026-11-10', 'p=anioALaFecha', 'p=temporada',
  'p=rango&desde=2026-11-20&hasta=2026-12-10', 'p=mesALaFecha&c=anioFechas',
]
const CON_BARRA = ['resumen', 'productos', 'equipo', 'tiempos', 'regalias']
const SIN_BARRA = [
  'tab=envivo',
  'tab=equipo&v=competencias', 'tab=ajustes', 'tab=ajustes&v=catalogo', 'tab=ajustes&v=internas',
]
const CASOS: [string, string][] = [
  ...CON_BARRA.flatMap(v => PERIODOS.map(p => ['owner', `tab=${v}&${p}`] as [string, string])),
  ...CON_BARRA.map(v => ['owner', `tab=${v}`] as [string, string]),
  ...SIN_BARRA.map(q => ['owner', q] as [string, string]),
  ...['manager', 'contador'].flatMap(r => [...CON_BARRA.map(v => `tab=${v}`), 'tab=envivo', 'tab=equipo&v=competencias'].map(q => [r, q] as [string, string])),
]

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(AHORA)
  st.base = baseFicticia(HOY)
  pantallaDe(1280)
})
afterAll(() => {
  vi.useRealTimers()
  if (!ACTUALIZAR) return
  const vistos = new Map<string, string>()
  const filas = Object.keys(foto).sort().map(k => {
    const x = JSON.stringify(foto[k]), igual = vistos.get(x)
    if (!igual) vistos.set(x, k)
    return `${JSON.stringify(k)}: ${igual ? JSON.stringify(igual) : x.replace(/\],\[/g, '],\n[').replace(/,"tablas":/, ',\n"tablas":')}`
  })
  writeFileSync(FOTO, `{\n${filas.join(',\n')}\n}\n`)
})

const usadas = new Set<Renombre | Reparto | Codigo>()
describe('Ventas · cada cifra con su rótulo = main antes del rediseño', () => {
  it.each(CASOS)('%s · %s', async (role, consulta) => {
    const clave = `${role} · ${consulta}`
    const hoy: Record<string, string> = {}
    const p = await leer(role, comoEnMain(consulta), () => { if (!ACTUALIZAR) { revisarMeta(); Object.assign(hoy, leerHoy()) } })
    if (ACTUALIZAR) { foto[clave] = p; return }
    const antes = deLaFoto(clave)
    expect(antes, 'esta vista no está en la foto').toBeDefined()
    expect(comparar(aplanar(antes!), aplanar(p), EQUIVALENCIAS, usadas)).toEqual([])
    if (!consulta.startsWith('tab=resumen')) return
    // «Hoy, en vivo» dice, rótulo por rótulo, lo que la pestaña «En vivo» decía en main.
    const vivo = aplanar(deLaFoto(`${role} · tab=envivo`)!)
    const [semana, abierto] = [vivo.get('Mismo día, semana pasada · hasta las 20:40')!, vivo.get('Abierto ≈')!]
    expect(hoy).toEqual({
      cobrado: vivo.get('Cobrado')![0], abierto: abierto[0],
      mesas: `${vivo.get('# mesas abiertas')![0]} · ${vivo.get('# pax sentados · todavía sin cobrar: entran solo en «Abierto ≈»')![0]}`,
      cambio: `▲ ${semana.find(v => v.includes('%'))}`,
    })
  }, 60_000)

  // En el celular hay otra pantalla (lista y ficha): tiene que decir lo mismo que la tabla de siempre.
  describe('a 390 px', () => {
    beforeAll(() => pantallaDe(390))
    afterAll(() => pantallaDe(1280))
    it.each(CASOS.filter(([, q]) => /^tab=(equipo|productos|tiempos|regalias|envivo)(?!.*&v=)/.test(q)))('%s · %s', async (role, consulta) => {
      if (ACTUALIZAR) return
      const p = await leer(role, comoEnMain(consulta))
      expect(comparar(aplanar(deLaFoto(`${role} · ${consulta}`)!), aplanar(p), EQUIVALENCIAS)).toEqual([])
    }, 60_000)
  })

  it('«Equipo» sin período elegido es el mes en curso, igual que la foto de «Mes»', async () => {
    if (!ACTUALIZAR) expect(comparar(aplanar(deLaFoto('owner · tab=equipo&p=mesALaFecha')!), aplanar(await leer('owner', 'tab=equipo')), EQUIVALENCIAS)).toEqual([])
  }, 60_000)

  // PR 9 · «Mix» e «Ing. Menú» se retiraron. Lo que «Productos» recibió de ellas, contra lo que decían en main: la foto de «Mix» es
  // del mes con hoy (1 al 17), así que se lee «Productos» al día siguiente, con esos mismos días.
  describe('lo que vino de «Mix»', () => {
    beforeAll(() => { vi.setSystemTime(new Date('2026-12-19T02:40:00Z')) })
    afterAll(() => { vi.setSystemTime(AHORA) })
    it('ticket por ítem, unidades y % de su sección', async () => {
      if (ACTUALIZAR) return
      const mix = aplanar(deLaFoto('owner · tab=productos&v=mix')!)
      let visto: Record<string, string> = {}
      const partes: Record<string, number> = {}
      await leer('owner', 'tab=productos&p=mesALaFecha', () => {
        const de = (dt: string) => [...document.querySelectorAll('[data-bloque="ticket-item"] dt')].find(e => e.textContent === dt)!.nextElementSibling!.querySelector('strong')!.textContent!
        visto = { ticket: de('Ticket por ítem'), unidades: de('Unidades'), neta: document.querySelector('[data-testid="productos-neta"]')!.textContent! }
        for (const e of document.querySelectorAll('tr[data-producto] td:nth-child(2) .vt-de-seccion')) {
          const [, n, seccion] = /^([\d,]+) % de (.+)$/.exec(e.textContent!)!
          partes[seccion] = (partes[seccion] ?? 0) + Number(n.replace(',', '.'))
        }
      })
      expect(visto).toEqual({ ticket: mix.get('Ticket / ítem')![0], unidades: mix.get('Unidades')![0], neta: mix.get('Total Mix')![0] })
      expect(Object.keys(partes)).toEqual(['Comida', 'Bebida'])
      for (const x of Object.values(partes)) expect(Math.abs(x - 100)).toBeLessThan(2)     // cada renglón redondea a un decimal
    }, 60_000)
  })

  // PR 8 · ICP, Cajas y canales y Por línea pasaron al período de arriba, que llega hasta ayer. En la foto miraban «el mes, con hoy»
  // (1 al 17): se leen desde el día siguiente, cuando «Mes» son esos mismos días de la misma base.
  describe('las que ahora usan el período de arriba, con los mismos días que en la foto', () => {
    beforeAll(() => { vi.setSystemTime(new Date('2026-12-19T02:40:00Z')) })
    afterAll(() => { vi.setSystemTime(AHORA) })
    const contraLaFoto = async (v: string) => comparar(aplanar(deLaFoto(`owner · tab=equipo&v=${v}`)!), aplanar(await leer('owner', `tab=equipo&v=${v}&p=mesALaFecha`)), EQUIVALENCIAS, usadas)
    it('Cajas y canales: igual, salvo los botones «7 días» y «15 días», que eran del filtro propio', async () => {
      if (!ACTUALIZAR) expect(await contraLaFoto('cajas')).toEqual(['«# días» dice 17 | 2 | 2 | 2 | 2 | 3 | 3 | 3 y en main era 15 | 17 | 2 | 2 | 2 | 2 | 3 | 3 | 3 | 7'])
    }, 60_000)
    it('ICP: igual, salvo que sin turnos de propina ya no dice 0 %', async () => {
      if (ACTUALIZAR) return
      const tabla = '«# / Salonero / Ventas / Propina electrónica / ICP / Nivel / Turnos / Horas / Cobrado del reparto / Cobrado/turno / Cobrado/hora / Prom/PAX» · RESTAURANTE'
      const dif = (await contraLaFoto('icp')).sort()
      expect(dif.filter(d => !d.includes(tabla))).toEqual([
        'falta: «ICP Restaurante — Diciembre 2026 › # propina electrónica / # vendido por saloneros» → ₡0 · ₡2.885.500',
        'sobra: «ICP Restaurante — Diciembre 2026 › sin datos de propina electrónica / # vendido por saloneros» → ₡2.885.500',
        '«ICP Restaurante — Diciembre 2026» dice — y en main era 0,0%',
      ].sort())
      expect(dif.filter(d => d.includes(tabla)).map(d => d.replace(/^.*» dice /, '')).sort()).toEqual(['— y en main era 0,0%', '— y en main era ₡0', '— y en main era ₡0'])
    }, 60_000)
    it('Por línea: la foto es de antes de tocar «Leer»; ahora lee sola (sus cifras: `unPeriodo.paridad`)', async () => {
      if (ACTUALIZAR) return
      expect((await contraLaFoto('lineas')).filter(d => !d.startsWith('sobra: '))).toEqual([])
    }, 60_000)
  })

  // Con TODAS las secciones abiertas a la vez, la pestaña dice exactamente lo de sus vistas de antes, una por una.
  it.each([
    ['productos', ['tab=productos']],
    ['equipo', ['tab=equipo', 'tab=equipo&v=lineas', 'tab=equipo&v=icp', 'tab=equipo&v=cajas', 'tab=equipo&v=competencias']],
    ['ajustes', ['tab=ajustes', 'tab=ajustes&v=catalogo', 'tab=ajustes&v=internas']],
  ])('owner · «%s» con todas sus secciones abiertas = sus vistas', async (tab, vistas) => {
    if (ACTUALIZAR) return
    st.role = 'owner'
    render(<MemoryRouter initialEntries={[`/ventas?${comoEnMain(`tab=${tab}`)}`]}><VentasModule /></MemoryRouter>)
    await quieta()
    for (const b of document.querySelectorAll<HTMLButtonElement>('.vt-seccion-cab button[aria-expanded="false"]')) { fireEvent.click(b); await quieta() }
    const pantallas = [...document.querySelectorAll('.vt-content [data-pantalla]')]
    expect(pantallas).toHaveLength(vistas.length)
    await abrirTodo('.vt-content')
    // Lo que hay fuera de las vistas son solo los titulares: sin eso, no queda ninguna cifra suelta.
    expect(aplanar(leerPantalla(document.querySelector('.vt-content')!, `${AFUERA}, [data-pantalla], .vt-seccion-cab`)).size).toBe(0)
    const leidas = new Map<string, Pantalla>()
    for (const consulta of vistas) {
      const v = consulta.includes('&v=') ? new URLSearchParams(consulta).get('v')! : null
      const id = v === null ? pantallas.map(e => e.getAttribute('data-pantalla')).find(x => x === (tab === 'ajustes' ? 'metas' : tab))! : VISTA_DE[v]
      const p = await leerVista(document.querySelector(`.vt-content [data-pantalla="${id}"]`)!)
      // Las tres del PR 8 no están en la foto con este período: tienen que decir lo mismo que abiertas solas.
      if (DEL_PR_8.test(consulta)) leidas.set(consulta, p)
      else expect(comparar(aplanar(deLaFoto(`owner · ${consulta}`)!), aplanar(p), EQUIVALENCIAS), consulta).toEqual([])
    }
    cleanup()
    for (const [consulta, p] of leidas) expect(aplanar(p), consulta).toEqual(aplanar(await leer('owner', `${consulta}&p=ayer`)))
  }, 120_000)
})
const DEL_PR_8 = /v=(lineas|icp|cajas)$/
const VISTA_DE: Record<string, string> = { lineas: 'salolineas', icp: 'icp', cajas: 'cajeros', competencias: 'competencias', catalogo: 'config', internas: 'internas' }

it('ninguna equivalencia está de más (corre después de todos los casos)', () => {
  if (ACTUALIZAR) return
  expect([...EQUIVALENCIAS.renombres, ...EQUIVALENCIAS.repartos, ...EQUIVALENCIAS.codigos].filter(e => !usadas.has(e))).toEqual([])
})

it('«En vivo» abre en el local que trae la dirección', async () => {
  if (ACTUALIZAR) return
  st.role = 'owner'
  let url = ''
  const Mira = () => { const l = useLocation(); useEffect(() => { url = l.pathname + l.search }); return null }
  render(<MemoryRouter initialEntries={['/ventas?tab=envivo&local=nosara']}><VentasModule /><Mira /></MemoryRouter>)
  await quieta()
  expect(document.querySelector<HTMLSelectElement>('select[aria-label="Local"]')!.selectedOptions[0].textContent).toBe('Nosara')
  // Y el que se elige ahí queda en la dirección, como en las demás pestañas.
  fireEvent.change(document.querySelector('select[aria-label="Local"]')!, { target: { value: 'santa-teresa' } })
  await quieta()
  expect(url).toBe('/ventas?tab=envivo&local=santa-teresa')
  expect(document.querySelector('[data-hoy="cobrado"] .est-cifra-val')!.textContent).toMatch(/^₡/)
})

it.each(CON_BARRA)('%s abierta de un día para el otro: al volver a la pantalla, el período es el del día nuevo', async v => {
  if (ACTUALIZAR) return
  st.role = 'owner'
  const fechas = () => document.querySelector('.vt-rango-txt strong')!.textContent
  const ver = (estado: string) => { Object.defineProperty(document, 'visibilityState', { configurable: true, value: estado }); document.dispatchEvent(new Event('visibilitychange')) }
  render(<MemoryRouter initialEntries={[`/ventas?tab=${v}&p=ayer`]}><VentasModule /></MemoryRouter>)
  await quieta()
  expect(fechas()).toBe('Mié 16 dic')
  try {
    act(() => ver('hidden'))
    vi.setSystemTime(new Date('2026-12-18T18:00:00Z'))   // mediodía del 18
    act(() => ver('visible'))
    await quieta()
    expect(fechas()).toBe('Jue 17 dic')
  } finally { vi.setSystemTime(AHORA) }
}, 60_000)

describe('la comparación muerde (puro)', () => {
  const main = { a: ['5', '₡10'], b: ['₡20'], 'Proyección › # debajo': ['₡3'] }
  const con = (o: Record<string, string[]>) => new Map(Object.entries(o))
  const eq = { renombres: [{ main: /^b$/, ahora: 'B nueva' }], repartos: [] }
  it('igual, o con un rótulo declarado: nada que decir', () => {
    expect(comparar(con(main), con({ a: ['5', '₡10'], 'B nueva': ['₡20'], 'Proyección › # debajo': ['₡3'] }), eq)).toEqual([])
  })
  it.each([
    ['trueque de rótulos', { a: ['5', '₡20'], 'B nueva': ['₡10'], 'Proyección › # debajo': ['₡3'] }],
    ['una repetida', { a: ['5', '₡10', '₡10'], 'B nueva': ['₡20'], 'Proyección › # debajo': ['₡3'] }],
    ['una que falta', { a: ['5'], 'B nueva': ['₡20'], 'Proyección › # debajo': ['₡3'] }],
    ['la dirección', { a: ['5', '₡10'], 'B nueva': ['₡20'], 'Proyección › # arriba': ['₡3'] }],
    ['un rótulo sin declarar', { a: ['5', '₡10'], c: ['₡20'], 'Proyección › # debajo': ['₡3'] }],
  ])('%s', (_, ahora) => {
    expect(comparar(con(main), con(ahora), eq)).not.toEqual([])
  })

  // Las equivalencias tampoco pueden tapar un trueque.
  const dos = con({ Ritmo: ['50%'], Avance: ['38%'] }), trocadas = con({ Ritmo: ['38%'], Avance: ['50%'] })
  const lugares = { main: { r: /^Ritmo$/, a: /^Avance$/ }, ahora: { r: /^Ritmo$/, a: /^Avance$/ } }
  it.each<[string, Map<string, string[]>, Equivalencias, RegExp]>([
    ['dos renombres cruzados', trocadas, { renombres: [{ main: /^Ritmo$/, ahora: 'Avance' }, { main: /^Avance$/, ahora: 'Ritmo' }], repartos: [] }, /ya existía en main/],
    ['un renombre que junta dos rótulos', con({ Cifra: ['38%', '50%'] }), { renombres: [{ main: /.*/, ahora: 'Cifra' }], repartos: [] }, /quedan juntos/],
    ['un trueque con rótulos nuevos que nombran al otro', con({ 'Avance de hoy': ['50%'], 'El ritmo': ['38%'] }), { renombres: [{ main: /^Ritmo$/, ahora: 'Avance de hoy' }, { main: /^Avance$/, ahora: 'El ritmo' }], repartos: [] }, /trae el nombre de «Avance»[^]*trae el nombre de «Ritmo»/],
    ['lo mismo en un reparto', con({ 'Avance de hoy': ['50%'], Avance: ['38%'] }), { renombres: [], repartos: [{ main: { r: /^Ritmo$/ }, ahora: { r: /^Avance de hoy$/ }, pares: [[['r', 0], ['r', 0]]] }] }, /trae el nombre de «Avance»/],
    ['un reparto cruzado', trocadas, { renombres: [], repartos: [{ ...lugares, pares: [[['r', 0], ['a', 0]], [['a', 0], ['r', 0]]] }] }, /reparto cruzado/],
  ])('%s no pasa', (_, ahora, e, motivo) => {
    expect(comparar(dos, ahora, e).join('\n')).toMatch(motivo)
  })
  it('una cifra repetida puede salir si la que queda es la suya y es igual; si no es igual, no', () => {
    const rep = { main: { r: /^Ritmo$/, x: /^Repite #$/ }, ahora: { r: /^Ritmo$/ }, pares: [[['r', 0], ['r', 0]], [['r', 0], ['x', 0]]] } satisfies Reparto
    const con2 = (x: string, suya = '50%') => comparar(con({ Ritmo: [suya], 'Repite #': [x] }), con({ Ritmo: [suya] }), { renombres: [], repartos: [rep] })
    expect(con2('50%')).toEqual([])
    // Dos vacíos son iguales sin ser la misma cifra: así se podía esconder una que se perdió.
    for (const vacia of ['—', '₡0', '0', '0,0%']) expect(con2(vacia, vacia).join(), vacia).toMatch(/sale por repetida una cifra vacía/)
    expect(con2('₡10', '₡10')).toEqual([])
    expect(con2('38%').join()).toMatch(/dice 50% y en main «Repite #» era 38%/)
  })
  it('dos cifras cambiadas de lugar en la misma frase tampoco', () => {
    const f = { main: { f: /^# de #$/ }, ahora: { f: /^# de #$/ } }
    expect(comparar(con({ '# de #': ['3 · 5'] }), con({ '# de #': ['5 · 3'] }), { renombres: [], repartos: [{ ...f, pares: [[['f', 0], ['f', 1]], [['f', 1], ['f', 0]]] }] }).join())
      .toMatch(/reparto cruzado/)
  })
  describe('un código interno que sale de un texto', () => {
    const sin = (de: Record<string, string[]>, ahora: Record<string, string[]>, c: Partial<Codigo> = {}) =>
      comparar(con(de), con(ahora), { renombres: [], repartos: [], codigos: [{ main: /^(Nota) \(D#\)(.*)$/, ahora: '$1$2', lugar: 0, codigo: '4', ...c }] }).join('\n')
    it('solo pierde ese número; los demás siguen, en su orden', () => {
      expect(sin({ 'Nota (D#): # de #': ['4 · 20 · 10'] }, { 'Nota: # de #': ['20 · 10'] })).toBe('')
      expect(sin({ 'Nota (D#)': ['llega con la 4'] }, {}, { lugar: 'todo', codigo: 'llega con la 4' })).toBe('')
      expect(sin({ 'Nota (D#)': ['4'], a: ['1'] }, { a: ['1'] })).toBe('')
    })
    it.each<[string, Record<string, string[]>, Record<string, string[]>, Partial<Codigo>, RegExp]>([
      ['era una cifra y no el código', { 'Nota (D#): #': ['7 · 20'] }, { 'Nota: #': ['20'] }, {}, /es 7, no 4/],
      ['cambia otra cifra del texto', { 'Nota (D#): #': ['4 · 20'] }, { 'Nota: #': ['30'] }, {}, /dice 30 y en main era 20/],
      ['se lleva dos números', { 'Nota (D#): #': ['4 · 20'] }, {}, { main: /^Nota \(D#\): #$/, ahora: 'Nota' }, /perder un solo número/],
      ['el renglón entero traía otra cosa', { 'Nota (D#)': ['llega con la 4 · 20'] }, {}, { lugar: 'todo', codigo: 'llega con la 4' }, /es llega con la 4 · 20, no/],
      ['pasa a un rótulo que ya existía', { 'Nota (D#): #': ['4 · 20'], 'Nota: #': ['9'] }, { 'Nota: #': ['20', '9'] }, {}, /ya existía en main/],
    ])('%s: no pasa', (_, de, ahora, c, motivo) => { expect(sin(de, ahora, c)).toMatch(motivo) })
  })
  it('anota cuáles se usaron, para que no quede ninguna de más', () => {
    const [si, no] = [{ main: /^Ritmo$/, ahora: 'Marcha' }, { main: /^No existe$/, ahora: 'X' }]
    const vistas = new Set<Renombre | Reparto>()
    expect(comparar(dos, con({ Marcha: ['50%'], Avance: ['38%'] }), { renombres: [si, no], repartos: [] }, vistas)).toEqual([])
    expect([vistas.has(si), vistas.has(no)]).toEqual([true, false])
  })
})
