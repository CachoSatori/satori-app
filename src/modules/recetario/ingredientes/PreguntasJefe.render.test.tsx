// @vitest-environment happy-dom
// «Preguntas de gerencia» (Recetario PR 8): sin señal no se pierde ni se da por enviada, doble toque no duplica, y nada de
// plata ni proveedor queda en el aparato. El cliente real, con un doble de supabase que contesta como la 298. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import '../../inventario/conteo/sinFrenoToques.testutil'

const S = vi.hoisted(() => ({
  senal: 'bien' as 'bien' | 'sin' | 'pierde', permiso: true,
  preguntas: [] as Record<string, unknown>[], respondidas: new Map<string, string>(), anuladas: new Set<string>(), llamadas: [] as { fn: string; a: Record<string, unknown> }[], base: (async () => {}) as (fn: string, a: Record<string, unknown>) => Promise<unknown>,
}))
vi.mock('../../../shared/api/supabase', () => ({ supabase: { rpc: (fn: string, a: Record<string, unknown>) => { const p = S.base(fn, a) as Promise<unknown>; return Object.assign(p, { abortSignal: () => p }) } } }))
S.base = async (fn: string, a: Record<string, unknown>) => {
  S.llamadas.push({ fn, a })
  if (S.senal === 'sin') throw new TypeError('Failed to fetch')
  if (!S.permiso) return { data: null, error: { code: '42501', message: `permission denied for function ${fn}` } }
  if (fn === 'inv_insumo_preguntas_jefe') return { error: null, data: a.p_empleado === null ? { local: 'L', area: a.p_area, jefes: [{ id: 'e1', nombre: 'Ana P.' }], preguntas: null }
    : { local: 'L', area: a.p_area, preguntas: S.preguntas.filter(q => !S.respondidas.has(String(q.id)) && !S.anuladas.has(String(q.id))),
      productos: [{ id: 'p1', nombre: 'Queso uno', unidad: 'g', costo: 777, proveedor: 'Proveedor ficticio' }, { id: 'p2', nombre: 'Queso dos', unidad: 'g' }, { id: 'p3', nombre: 'Arroz', unidad: 'g' }] } }
  const id = String(a.p_id); const r = JSON.stringify([a.p_productos, a.p_numero, a.p_no_se])
  if (S.anuladas.has(id)) return { error: null, data: { ok: false, motivo: 'anulada', id } }
  if (S.respondidas.has(id)) return { error: null, data: { ok: S.respondidas.get(id) === r, motivo: S.respondidas.get(id) === r ? null : 'ya_respondida', id } }
  S.respondidas.set(id, r)
  if (S.senal === 'pierde') throw new TypeError('Failed to fetch')
  return { error: null, data: { ok: true, id } }
}
import { jefePreguntas, jefeResponder } from '../../../shared/api/recetarioPreguntas'
import { borrarAparato, borrarLecturaSesion, pendientesDeUsuario, guardarRespuesta } from '../jefe/almacenJefe'
import PreguntasJefe from './PreguntasJefe'
import { contarPreguntas, type FuentePreguntas } from './preguntasLogica'

const FUENTE: FuentePreguntas = {
  modo: 'aparato', quien: 'tablet', local: 'L',
  leer: (area, e) => jefePreguntas({ credencial: 'c' }, area, e), responder: (area, e, id, r) => jefeResponder({ credencial: 'c' }, area, e, id, r),
}
const ING = { id: 'i1', nombre: 'Queso', unidad_base: 'g' }
const Q1 = { id: 'q1', tipo: 'con_que_producto', ingrediente: ING, producto: null, costo: 999 }
const Q2 = { id: 'q2', tipo: 'peso_litro', ingrediente: ING, producto: { id: 'p9', nombre: 'Salsa Z', unidad: 'botella', precio: 888 } }
const respuestas = () => S.llamadas.filter(l => l.fn === 'inv_insumo_pregunta_responder')
const boton = (n: string | RegExp) => screen.getByRole('button', { name: n })
const tocar = async (n: string | RegExp) => { await act(async () => { fireEvent.click(boton(n)) }) }
const teclear = async (t: string) => { for (const d of t) await tocar(d === ',' ? 'coma' : d) }
const montar = async () => { render(<PreguntasJefe fuente={FUENTE} area="cocina" onSalir={() => {}} />); await screen.findByTestId('pg-lista') }

beforeEach(() => { localStorage.clear(); Object.assign(S, { senal: 'bien', permiso: true, preguntas: [Q1, Q2], respondidas: new Map(), anuladas: new Set(), llamadas: [] }) })
afterEach(cleanup)

describe('contestar', () => {
  it('con qué lo hacen: 2 toques; el número, sus cifras y «Listo»; abre sola la que sigue', async () => {
    await montar()
    await tocar(/Queso uno/); await tocar('Listo')
    await screen.findByText('Enviada a gerencia. ¡Gracias!')
    expect(respuestas()[0].a).toEqual({ p_credencial: 'c', p_area: 'cocina', p_empleado: 'e1', p_id: 'q1', p_productos: ['p1'], p_numero: null, p_no_se: false, p_local: null })
    expect(screen.getByRole('heading', { name: '¿Cuánto pesa 1 litro de «Salsa Z»?' })).toBeTruthy()
    await teclear('1030'); await tocar('Listo ›')
    await screen.findByText(/No quedan preguntas/)
    expect(respuestas()[1].a).toMatchObject({ p_id: 'q2', p_numero: 1030, p_productos: null, p_no_se: false })
  })
  it('un número raro pregunta antes de mandar', async () => {
    S.preguntas = [Q2]; await montar()
    await teclear('103'); await tocar('Listo ›')
    expect(respuestas()).toHaveLength(0)
    await tocar('Sí, son 103 g'); expect(respuestas()).toHaveLength(1)
  })
  it('doble toque en «No sé»: una sola respuesta', async () => {
    S.preguntas = [Q1]; await montar()
    const b = boton('No sé')
    await act(async () => { fireEvent.click(b); fireEvent.click(b) })
    expect(respuestas()).toHaveLength(1)
  })
})

describe('sin señal', () => {
  it('queda guardada y «sin enviar»; no la da por enviada; al volver sale sola, una vez, con lo mismo', async () => {
    S.preguntas = [Q1]; await montar()
    S.senal = 'sin'
    await tocar(/Queso dos/); await tocar('Listo')
    await screen.findByText(/Sin señal: quedó guardada, sin enviar/)
    expect(screen.queryByText(/Enviada a gerencia/)).toBeNull()
    expect(screen.getByTestId('pg-sin-enviar').textContent).toContain('Queso dos')
    cleanup()
    expect(await contarPreguntas(FUENTE, 'cocina')).toEqual({ ok: true, data: 1 })   // sigue contando
    S.senal = 'bien'
    expect(await contarPreguntas(FUENTE, 'cocina')).toEqual({ ok: true, data: 0 })
    expect(S.respondidas.get('q1')).toBe(JSON.stringify([['p2'], null, false]))
    const n = respuestas().length
    await contarPreguntas(FUENTE, 'cocina'); expect(respuestas()).toHaveLength(n)
  })
  it('se perdió la respuesta de la base: queda sin enviar, el reintento es el mismo y no choca', async () => {
    S.preguntas = [Q1]; await montar()
    S.senal = 'pierde'; await tocar(/Queso uno/); await tocar('Listo')
    await screen.findByText(/quedó guardada, sin enviar/)
    S.senal = 'bien'; await tocar('Enviar ahora')
    await waitFor(() => expect(screen.queryByTestId('pg-sin-enviar')).toBeNull())
    expect(screen.queryByTestId('pg-cerrada')).toBeNull()
  })
  it('abre con las últimas preguntas leídas', async () => {
    await montar(); cleanup(); S.senal = 'sin'
    await montar()
    expect(screen.getByText(/son las últimas preguntas leídas/)).toBeTruthy()
    expect(screen.getByRole('heading', { name: '¿Con qué hacen «Queso»?' })).toBeTruthy()
  })
  it('mientras tanto la contestó otro o la retiraron: lo dice, no desaparece en silencio', async () => {
    S.preguntas = [Q1]; await montar(); S.senal = 'sin'
    await tocar(/Queso uno/); await tocar('Listo'); await screen.findByTestId('pg-sin-enviar'); cleanup()
    S.senal = 'bien'; S.respondidas.set('q1', 'otra cosa')
    await contarPreguntas(FUENTE, 'cocina')
    await montar()
    expect(screen.getByTestId('pg-cerrada').textContent).toMatch(/Ya la había contestado otra persona/)
    await tocar('Entendido'); await waitFor(() => expect(screen.queryByTestId('pg-cerrada')).toBeNull())
  })
})

describe('lo que queda en el aparato', () => {
  it('ni costo, ni precio, ni proveedor: no llegan a la pantalla ni a lo guardado', async () => {
    await montar()
    const todo = document.body.textContent + Object.keys(localStorage).map(k => localStorage.getItem(k)).join('')
    expect(todo).toContain('Queso uno')
    for (const x of ['777', '888', '999', 'Proveedor ficticio', 'costo', 'precio']) expect(todo).not.toContain(x)
  })
  it('sin permiso en la base (la tablet, hoy): cuenta 0', async () => {
    S.permiso = false
    expect(await contarPreguntas(FUENTE, 'cocina')).toEqual({ ok: true, data: 0 })
  })
  it('al revocar se borra y se nombra lo que no se envió; si la sesión vence, lo sin enviar queda', () => {
    const r = { v: 1 as const, id: 'q1', empleado: null, noSe: true, pregunta: '¿Con qué hacen «Queso»?', dice: 'No sé', porSenal: true, error: null, cerrada: false }
    guardarRespuesta({ modo: 'aparato', quien: 'tablet', local: 'L', area: 'cocina' }, r)
    guardarRespuesta({ modo: 'sesion', quien: 'u1', local: 'L', area: 'cocina' }, r)
    expect(borrarAparato()).toEqual(['la respuesta a «¿Con qué hacen «Queso»?»'])
    expect(borrarAparato()).toEqual([])
    borrarLecturaSesion()
    expect(pendientesDeUsuario('u1')).toHaveLength(1)
  })
})
