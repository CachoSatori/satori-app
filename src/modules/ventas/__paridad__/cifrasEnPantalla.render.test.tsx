// @vitest-environment happy-dom
//
// CIFRAS EN PANTALLA (rediseño de usabilidad de Ventas, dic-2026). Para cada vista y período de una base ficticia junta
// TODOS los montos, porcentajes y cantidades que se pintan con las secciones abiertas, y los compara con la foto tomada
// en `main` ANTES del rediseño (`cifras-main.json`, sobre 2596eb41). Tiene que dar el mismo conjunto:
//   · lo que un PR mueva de lugar no la rompe;
//   · una cifra que cambie o que falte, sí;
//   · una cifra nueva también, salvo la tarjeta «Hoy, en vivo», que se mira aparte: sus cifras tienen que estar, iguales,
//     en la pestaña «En vivo».
// Afuera de la comparación: la barra de período (solo fechas) y las fechas y horas en general (no son cifras del negocio).
//
// La foto NO se rehace para que un cambio pase. Solo si el dueño aprueba que una cifra cambie:
//   ACTUALIZAR_CIFRAS=1 npx vitest run src/modules/ventas/__paridad__/cifrasEnPantalla.render.test.tsx
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { baseFicticia } from './baseFicticia.fixture'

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
const foto: Record<string, string[]> = existsSync(FOTO) ? JSON.parse(readFileSync(FOTO, 'utf8')) as Record<string, string[]> : {}

/** Lo que no son cifras del negocio: fechas, horas y años sueltos. Se saca antes de buscar números. */
const MES = '(?:ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)[a-z]*'
const FECHAS = [
  /\d{4}-\d{2}(?:-\d{2})?/g,
  new RegExp(`\\d{1,2}(?: ?[–-] ?\\d{1,2}| al \\d{1,2})?(?: de)? ${MES}\\b(?:(?: de)? 20\\d\\d)?`, 'gi'),
  new RegExp(`${MES} 20\\d\\d`, 'gi'),
  /\d{1,2}:\d{2}/g,
  /\b20\d\d\b/g,
]

/** Montos, porcentajes y cantidades de un texto, con una sola forma de escribirlos. */
export function cifrasDe(texto: string): string[] {
  let t = texto.replace(/[\u00a0\u202f]/g, ' ')
  for (const f of FECHAS) t = t.replace(f, ' · ')
  const out = new Set<string>()
  const sacar = (re: RegExp, forma: (m: RegExpMatchArray) => string) => {
    for (const m of t.matchAll(re)) out.add(forma(m))
    t = t.replace(re, ' · ')
  }
  const signo = (s: string | undefined) => (s === '−' || s === '-' ? '−' : '')
  sacar(/([−-])?₡ ?([−-])?(\d{1,3}(?:[. ]\d{3})+|\d+)(?:,(\d+))?/g, m => `${signo(m[1] ?? m[2])}₡${m[3].replace(/\D/g, '').replace(/\B(?=(\d{3})+$)/g, '.')}${m[4] ? `,${m[4]}` : ''}`)
  sacar(/([−-])?(\d+(?:[.,]\d+)?) ?%/g, m => `${signo(m[1])}${m[2].replace('.', ',')}%`)
  sacar(/([−-])?(\d+(?:[.,]\d+)*)/g, m => `${signo(m[1])}${m[2]}`)
  return [...out].sort()
}

/** El texto de un pedazo de pantalla: los nodos de texto de un mismo elemento, pegados; entre elementos, un corte. */
function textoDe(raiz: Element, afuera = ''): string {
  const partes: string[] = []
  const andar = (e: Element) => {
    if (e.matches(`style, script, select, [aria-label="Período y comparación"]${afuera}`)) return
    let corrido = ''
    for (const n of e.childNodes) {
      if (n.nodeType === 3) corrido += n.textContent ?? ''
      else if (n.nodeType === 1) { partes.push(corrido); corrido = ''; andar(n as Element) }
    }
    partes.push(corrido)
    if (e instanceof HTMLInputElement && e.type === 'text') partes.push(e.value)
  }
  andar(raiz)
  return partes.filter(p => p.trim()).join(' | ')
}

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

const tocar = async (b: Element) => { fireEvent.click(b); await quieta() }
/**
 * Lo que «Equipo» muestra al tocar (PR 5 del rediseño): en la compu, los cuatro grupos de columnas; en el celular, la ficha
 * de cada persona y la del equipo. De la ficha no se cuenta lo que ya tenía antes (12 semanas, productos): la foto no la abría.
 */
async function alTocarEquipo(raiz: string): Promise<string> {
  const partes: string[] = []
  for (const g of [...document.querySelectorAll(`${raiz} [aria-label="Columnas de la tabla"] button`)]) {
    await tocar(g)
    partes.push(textoDe(document.querySelector(`${raiz} table[aria-label="Equipo"]`)!))
  }
  for (const b of [...document.querySelectorAll(`${raiz} ol[aria-label="Equipo"] button`)]) {
    await tocar(b)
    const hoja = document.querySelector('[role="dialog"]')!
    partes.push(textoDe(hoja, ', [data-bloque="ficha-de-siempre"]'))
    await tocar([...hoja.querySelectorAll('button')].at(-1)!)
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  }
  return partes.join(' | ')
}

interface Leido { cifras: string[]; hoy: string[] | null }
/**
 * Dónde se lee cada vista. Desde el PR 3 del rediseño una pestaña tiene su pantalla y, debajo, secciones: `v=…` abre la suya.
 * La foto es de una vista por vez, así que se lee solo esa; la última prueba mira la pestaña entera.
 */
const lugarDe = (consulta: string) => (consulta.includes('&v=') ? '.vt-seccion-cuerpo' : '.vt-content [data-pantalla]')
async function leer(role: string, consulta: string): Promise<Leido> {
  st.role = role
  render(<MemoryRouter initialEntries={[`/ventas?${consulta}`]}><VentasModule /></MemoryRouter>)
  await quieta()
  const lugar = lugarDe(consulta)
  await abrirTodo(lugar)
  expect(document.querySelectorAll(lugar), 'una sola vista a la vez').toHaveLength(1)
  const contenido = document.querySelector(lugar)!
  const tarjetaHoy = contenido.querySelector('[data-bloque="hoy"]')
  const hoy = tarjetaHoy ? cifrasDe(textoDe(tarjetaHoy)) : null
  const cifras = cifrasDe(`${textoDe(contenido, ', [data-bloque="hoy"]')} | ${await alTocarEquipo(lugar)}`)
  cleanup()
  return { cifras, hoy }
}

const PERIODOS = [
  'p=ayer', 'p=semana', 'p=quincena', 'p=mesALaFecha', 'p=mes&d=2026-11-10', 'p=anioALaFecha', 'p=temporada',
  'p=rango&desde=2026-11-20&hasta=2026-12-10', 'p=mesALaFecha&c=anioFechas',
]
const CON_BARRA = ['resumen', 'productos', 'equipo', 'tiempos', 'regalias']
const SIN_BARRA = [
  'tab=envivo', 'tab=productos&v=mix', 'tab=productos&v=menu', 'tab=equipo&v=lineas', 'tab=equipo&v=icp', 'tab=equipo&v=cajas',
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
  ;(window as unknown as { happyDOM: { setViewport: (v: object) => void } }).happyDOM.setViewport({ width: 1280, height: 900 })
  st.base = baseFicticia(HOY)
})
afterAll(() => {
  vi.useRealTimers()
  if (!ACTUALIZAR) return
  const filas = Object.keys(foto).sort().map(k => `${JSON.stringify(k)}: ${JSON.stringify(foto[k])}`)
  writeFileSync(FOTO, `{\n${filas.join(',\n')}\n}\n`)
})

describe('Ventas · cifras en pantalla = las de main antes del rediseño', () => {
  it.each(CASOS)('%s · %s', async (role, consulta) => {
    const clave = `${role} · ${consulta}`
    const { cifras, hoy } = await leer(role, consulta)
    if (ACTUALIZAR) { foto[clave] = cifras; return }
    expect(foto[clave], 'esta vista no está en la foto').toBeDefined()
    expect({ faltan: foto[clave].filter(c => !cifras.includes(c)), sobran: cifras.filter(c => !foto[clave].includes(c)) })
      .toEqual({ faltan: [], sobran: [] })
    if (hoy) {
      const sinSigno = (c: string) => c.replace('−', '')
      const enVivo = foto[`${role} · tab=envivo`].map(sinSigno)
      expect(hoy.map(sinSigno).filter(c => !enVivo.includes(c)), 'cifras de «Hoy» que no están en «En vivo»').toEqual([])
    }
  }, 60_000)

  // Con TODAS las secciones abiertas a la vez, la pestaña pinta exactamente la suma de sus vistas de antes.
  it.each([
    ['productos', ['tab=productos', 'tab=productos&v=mix', 'tab=productos&v=menu']],
    ['equipo', ['tab=equipo', 'tab=equipo&v=lineas', 'tab=equipo&v=icp', 'tab=equipo&v=cajas', 'tab=equipo&v=competencias']],
    ['ajustes', ['tab=ajustes', 'tab=ajustes&v=catalogo', 'tab=ajustes&v=internas']],
  ])('owner · «%s» con todas sus secciones abiertas = la suma de sus vistas', async (tab, vistas) => {
    st.role = 'owner'
    render(<MemoryRouter initialEntries={[`/ventas?tab=${tab}`]}><VentasModule /></MemoryRouter>)
    await quieta()
    for (const b of document.querySelectorAll<HTMLButtonElement>('.vt-seccion-cab button[aria-expanded="false"]')) { fireEvent.click(b); await quieta() }
    expect(document.querySelectorAll('.vt-content [data-pantalla]')).toHaveLength(vistas.length)
    await abrirTodo('.vt-content')
    const cifras = cifrasDe(`${textoDe(document.querySelector('.vt-content')!, ', .vt-seccion-cab')} | ${await alTocarEquipo('.vt-content')}`)
    const suma = [...new Set(vistas.flatMap(v => foto[`owner · ${v}`]))].sort()
    expect(cifras).toEqual(suma)
  }, 120_000)

  // En el celular «Equipo», «Productos», «Tiempos» y «Regalías» usan listas: tienen que llegar a las mismas cifras que las tablas.
  describe('a 390 px', () => {
    const ancho = (width: number) => (window as unknown as { happyDOM: { setViewport: (v: object) => void } }).happyDOM.setViewport({ width, height: 844 })
    beforeAll(() => ancho(390))
    afterAll(() => ancho(1280))
    it.each(CASOS.filter(([, q]) => /^tab=(equipo|productos|tiempos|regalias)(?!.*&v=)/.test(q)))('%s · %s', async (role, consulta) => {
      const { cifras } = await leer(role, consulta)
      const antes = foto[`${role} · ${consulta}`]
      expect({ faltan: antes.filter(c => !cifras.includes(c)), sobran: cifras.filter(c => !antes.includes(c)) }).toEqual({ faltan: [], sobran: [] })
    }, 60_000)
  })
})
