// @vitest-environment happy-dom
// Tabla de secuencias al azar (semilla fija): lo que se manda es SIEMPRE lo último que se vio de cada producto. No repite la
// cuenta de la app: lee la pantalla (el teclado o la fila) y la compara con lo que llega a la base. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import './sinFrenoToques.testutil'
import { ConteoFlujo, type FuenteConteo } from './ConteoFlujo'
import { almacenMemoria } from './colaConteo'
import { parsearCatalogo } from './conteoLogica'

const PRODUCTOS = [
  { id: 'bot', nombre: 'Ron ficticio', unidad: 'botella', orden: 1, unidad_base: 'ml', contenido_base: 750 },
  { id: 'env', nombre: 'Salsa ficticia', unidad: 'ud', orden: 2 },
  { id: 'kg', nombre: 'Fruta ficticia', unidad: 'kg', orden: 3 },
  { id: 'g', nombre: 'Harina ficticia', unidad: 'g', orden: 4 },
]
type Visto = number | 'no está' | null
let base: Map<string, Visto>
let envios: { lineas: Record<string, Visto> }[]
/** Lo que la base ya contestó que es muy distinto (producto:número) y lo que salió sin confirmar igual. */
let dichos: Set<string>, colados: string[]
let demora: () => number | null      // ms de «la vez pasada»; null: no contesta nunca
const fuente = (): FuenteConteo => ({
  modo: 'aparato', local: 'local-ficticio', areas: ['cocina'], almacen: almacenMemoria(), cadaMs: 0,
  catalogo: async () => ({ ok: true, data: parsearCatalogo({
    local: 'local-ficticio', area: 'cocina', hoy: '2026-12-07', fecha_conteo: '2026-12-07', abierta: true, acepta_no_esta: true, empleados: [{ id: 'e1', nombre: 'Ana P.' }],
    lugares: [{ id: 'L1', nombre: 'Estante', orden: 1, productos: PRODUCTOS, envio: base.size === 0 ? null : { tipo: 'parcial', aprobado: false,
      lineas: [...base].filter(([, c]) => typeof c === 'number').map(([producto_id, cantidad]) => ({ producto_id, cantidad })),
      no_esta: [...base].filter(([, c]) => c === 'no está').map(([id]) => id) } }],
  })! }),
  esperaVezMs: 15,
  vezPasada: async (_l, p, v) => {
    const ms = demora()
    if (ms === null) return new Promise(() => {})
    if (ms > 0) await new Promise(ok => setTimeout(ok, ms))
    if (v >= 50 && v < 200) { dichos.add(`${p}:${v}`); return { ok: true, data: { fuera: true, fecha: null, cantidad: 7 } } }
    return { ok: true, data: { fuera: false, fecha: null, cantidad: null } }
  },
  enviar: async i => {
    const lineas: Record<string, Visto> = Object.fromEntries([...i.envio.lineas.map(l => [l.producto_id, l.cantidad]), ...(i.envio.no_esta ?? []).map(id => [id, 'no está'])])
    envios.push({ lineas })
    for (const l of i.envio.lineas) if (!l.fuera_confirmado && dichos.has(`${l.producto_id}:${l.cantidad}`)) colados.push(`${l.producto_id}:${l.cantidad}`)
    for (const [k, v] of Object.entries(lineas)) base.set(k, v)
    return { tipo: 'ok', repetido: false, tipo_guardado: 'parcial' }
  },
  nuevoId: () => crypto.randomUUID(), ahora: () => new Date('2026-12-07T13:00:00Z'),
})

// ── Leer la pantalla ──
const leer = (t: string): Visto | undefined => {
  if (/^No está acá/.test(t)) return 'no está'
  if (/^—/.test(t)) return null
  const m = /^(\d+(?:,\d*)?)? ?([¼½¾])?/.exec(t)!
  if (m[1] === '0,' ) return undefined                                       // la coma sola no es un número
  return Math.round(((m[1] ? Number(m[1].replace(',', '.')) : 0) + (m[2] ? { '¼': 0.25, '½': 0.5, '¾': 0.75 }[m[2]]! : 0)) * 1000) / 1000
}
const fila = (id: string) => leer(screen.getByTestId(`valor-${id}`).textContent!)!
function enTeclado(): { id: string; texto: string } | null {
  const activo = document.querySelector('.cnt-producto.activo')
  const caja = screen.queryByTestId('tecleado')
  if (!activo || !caja) return null
  const suma = screen.queryByTestId('suma-vista')?.querySelector('strong')
  return { id: activo.getAttribute('data-testid')!.slice(5), texto: (suma ?? caja).textContent!.trim() }
}

// ── La secuencia ──
const azar = (semilla: number) => () => {            // mulberry32
  semilla = (semilla + 0x6d2b79f5) | 0
  let t = Math.imul(semilla ^ (semilla >>> 15), 1 | semilla)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const tocar = async (e: Element | null | undefined) => {
  if (!e || (e as HTMLButtonElement).disabled) return false
  await act(async () => { fireEvent.click(e); await new Promise(ok => setTimeout(ok, 0)) })   // también lo que espera a la base
  return true
}
const porNombre = (re: RegExp) => screen.queryAllByRole('button', { name: re })[0]
const enElLugar = () => screen.queryByTestId('pantalla-lugar') !== null

async function secuencia(semilla: number, largo: number) {
  const r = azar(semilla), uno = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]
  base = new Map(); envios = []; dichos = new Set(); colados = []; localStorage.clear()
  const red = azar(semilla + 77_777); demora = () => { const x = red(); return x < 0.5 ? 0 : x < 0.95 ? Math.floor(red() * 6) : null }
  for (const p of PRODUCTOS) if (r() < 0.5) base.set(p.id, uno([0, 9, 12, 60, 100]))
  render(<ConteoFlujo fuente={fuente()} />)
  await act(async () => {})
  await tocar(porNombre(/^Ana P/)); await tocar(porNombre(/^Estante/))
  const pasos: string[] = []
  const visto: Record<string, Visto> = Object.fromEntries(PRODUCTOS.map(p => [p.id, fila(p.id)]))
  let filas = { ...visto }, tecladoAntes = enTeclado()
  const falla = (que: string) => `semilla ${semilla}: ${que}\n  ${pasos.join(' · ')}`
  /** Anota lo último que se vio: lo que cambió en una fila y, encima, lo que cambió en el teclado. */
  const mirar = () => {
    for (const p of PRODUCTOS) { const v = fila(p.id); if (v !== filas[p.id]) visto[p.id] = v; filas = { ...filas, [p.id]: v } }
    const t = enTeclado()
    if (t && (t.id !== tecladoAntes?.id || t.texto !== tecladoAntes.texto)) {
      const v = leer(t.texto)
      if (v !== undefined && !(v === null && filas[t.id] === 'no está')) visto[t.id] = v
    }
    tecladoAntes = t
  }
  const responder = async () => {
    for (let i = 0; i < 4 && screen.queryByRole('dialog'); i++) {
      const b = uno(screen.getByRole('dialog').querySelectorAll('button').length ? [...screen.getByRole('dialog').querySelectorAll('button')] : [])
      pasos.push(`[${b.textContent!.trim()}]`); await tocar(b); mirar()
    }
  }
  const guardar = async () => {
    const antes = envios.length
    let esperas = 0
    pasos.push('Guardar')
    for (let i = 0; i < 30 && (enElLugar() || screen.queryByTestId('pantalla-responder')); i++) {
      if (screen.queryByRole('dialog')) { await responder(); continue }
      if (i % 3 === 2) {                                                     // quedó un «Revisar»: volver al lugar y «Listo» hace la pregunta
        await tocar(porNombre(/^Volver al lugar/)); await tocar(porNombre(/^Listo/))
        if (enElLugar()) mirar()                                               // «Guardar» pudo terminar mientras tanto: ya no hay filas para leer
        continue
      }
      if (!(await tocar(screen.queryByTestId('guardar-a-medias') ?? screen.queryByTestId('guardar-seguir')))) {
        await act(async () => { await new Promise(ok => setTimeout(ok, 4)) }); i--; if (++esperas > 100) break      // «Revisando…»: espera a la base
      }
      if (enElLugar()) mirar()
    }
    await act(async () => {})
    expect(porNombre(/^Estante/), falla('no se pudo guardar')).toBeTruthy()
    expect(colados, falla('salió sin confirmar un número que la base ya había dicho que era muy distinto')).toEqual([])
    for (const e of envios.slice(antes)) for (const [id, v] of Object.entries(e.lineas)) expect(v, falla(`se mandó ${id}`)).toBe(visto[id])
    for (const p of PRODUCTOS) if (visto[p.id] !== null) expect(base.get(p.id), falla(`la base quedó sin lo que se vio de ${p.id}`)).toBe(visto[p.id])
    dichos.clear()                                                           // al volver a entrar se consulta de nuevo (y puede no contestar)
    await tocar(porNombre(/^Estante/))
    filas = Object.fromEntries(PRODUCTOS.map(p => [p.id, fila(p.id)])); Object.assign(visto, filas); tecladoAntes = enTeclado()
  }
  for (let k = 0; k < largo; k++) {
    const p = uno(PRODUCTOS).id
    const [nombre, boton] = uno<[string, () => Element | null | undefined]>([
      ...['1', '2', '5', '9', '0', 'coma', 'borrar'].map((d): [string, () => Element | undefined] => [d, () => porNombre(new RegExp(`^${d}$`))]),
      ['3', () => porNombre(/^3$/)], ['½', () => porNombre(/^½$/)], ['¼', () => porNombre(/^¼$/)],
      [`fila ${p}`, () => screen.queryByTestId(`prod-${p}`)], [`fila ${p}`, () => screen.queryByTestId(`prod-${p}`)],
      [`+Sumar ${p}`, () => screen.queryByTestId(`sumar-${p}`)], [`+Sumar ${p}`, () => screen.queryByTestId(`sumar-${p}`)],
      [`No hay ${p}`, () => screen.queryByTestId(`no-hay-${p}`)], [`No está ${p}`, () => screen.queryByTestId(`no-esta-${p}`)],
      ['No hay', () => screen.queryByTestId('teclado') && porNombre(/^No hay \(0\)$/)], ['Dejar vacío', () => porNombre(/^Dejar vacío$/)],
      ['Listo', () => porNombre(/^Listo/)], ['Listo', () => porNombre(/^Listo/)], ['Guardar', () => null],
    ])
    if (nombre === 'Guardar') { await guardar(); continue }
    const previas = { ...filas }
    if (!(await tocar(boton()))) continue
    pasos.push(nombre); mirar(); await responder()
    if (nombre === 'coma') expect(filas, falla('la coma cambió un número')).toEqual(previas)
    // la fila y el teclado dicen lo mismo (la coma sola todavía no es un número)
    const t = enTeclado(), v = t && leer(t.texto)
    if (t && v !== undefined && !(v === null && fila(t.id) === 'no está')) expect(fila(t.id), falla(`la fila de ${t.id} y el teclado no coinciden`)).toBe(v)
  }
  await guardar()
  cleanup()
  return pasos.length
}

beforeEach(() => localStorage.clear())
afterEach(cleanup)

describe('210 secuencias al azar: se manda lo último que se vio', () => {
  it.each(Array.from({ length: 15 }, (_, i) => i))('tanda %i', async tanda => {
    let pasos = 0
    for (let i = 0; i < 14; i++) pasos += await secuencia(tanda * 1000 + i, 18)
    expect(pasos).toBeGreaterThan(120)
  }, 60_000)
})
