// @vitest-environment happy-dom
// «Hoy: 5 recetas» en la tablet con 125 por revisar (111 escritas y 14 sin escribir), contra la base de mentira de la 292.
// Las mismas pruebas para Barra (que no tiene estaciones: queda como estaba) y para la estación Cocina.
// Todo ficticio. La fecha queda fija de noche en Costa Rica (23:30 = 05:30 UTC del día siguiente).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import RecetasRevisar from './RecetasRevisar'
import { RESPUESTA_292 } from './fixture292.testutil'
import { servidor292, tablet, yaEligio } from './servidor292.testutil'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const nombre = (i: number) => `Receta ${String(i).padStart(3, '0')}`
/** `venta`: la que más vende es la ÚLTIMA por nombre: el orden alfabético y el de venta son opuestos. */
function mundo(venta: boolean, n = 125, sinEscribir = 14) {
  const c = structuredClone(RESPUESTA_292) as unknown as { fichas: Record<string, unknown>[]; resumen: Record<string, unknown> }
  const base = c.fichas[1]
  c.resumen.falta_pct = venta ? 100 : 0
  c.fichas = Array.from({ length: n }, (_, i) => {
    const escrita = i >= sinEscribir
    return { ...structuredClone(base), id: ID(1000 + i), nombre: nombre(i), venta_pct: venta && escrita ? (i - sinEscribir) / 100 : venta ? 9 : 0,
      ...(escrita ? {} : { tipo: 'preparacion', estado: 'sin_escribir', fuente_version: null, lineas: [], rinde: null }) }
  })
  return c
}
const AREAS = ['barra', 'cocina'] as const
let area: typeof AREAS[number] = 'barra'
const pantalla = (t: ReturnType<typeof tablet>) => {
  if (area === 'cocina') yaEligio(t.fuente)
  render(<RecetasRevisar fuente={t.fuente} area={area} onSalir={() => {}} />)
}
let u: ReturnType<typeof userEvent.setup>
beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-29T05:30:00Z') })
  u = userEvent.setup()
})
afterEach(() => { cleanup(); vi.useRealTimers() })

const montar = async (crudo: unknown) => {
  const S = servidor292(crudo); const t = tablet(S)
  pantalla(t)
  await screen.findByTestId('rj-lista')
  return { S, t }
}
const nombres = () => screen.queryAllByTestId('rj-fila').map(b => b.querySelector('.rj-fila-nombre')!.textContent)
const enviar = async (S: ReturnType<typeof servidor292>) => {
  const n = S.enviados.length
  await u.click(screen.getByTestId('rj-enviar'))
  await waitFor(() => expect(S.enviados).toHaveLength(n + 1))
}

describe.each(AREAS)('con 125 por revisar · %s', a => {
  beforeEach(() => { area = a })
  it('se ven cinco, las de más venta, con los minutos; las que siguen a un toque y las no escritas aparte', async () => {
    await montar(mundo(true))
    expect(nombres()).toEqual([124, 123, 122, 121, 120].map(nombre))
    expect(screen.getByTestId('rj-hoy').textContent).toMatch(/Hoy: 5 recetas\. Unos 4 minutos\./)
    expect(screen.getAllByTestId('rj-fila')[0].textContent).toMatch(/destraba el 1,1 % de la venta/)
    expect(within(screen.getByTestId('rj-aparte')).queryAllByTestId('rj-fila')).toHaveLength(0)
    expect(screen.getByTestId('rj-aparte').textContent).toMatch(/14 recetas todavía no están escritas/)
    await u.click(screen.getByRole('button', { name: 'Ver las 106 que siguen' }))
    const todas = nombres()
    expect(todas).toHaveLength(125)
    expect(todas.slice(111)).toEqual(Array.from({ length: 14 }, (_, i) => nombre(i)))   // al final, aunque destraben más
    await u.click(screen.getByTestId('rj-solo-hoy'))
    expect(nombres()).toHaveLength(5)
  })
  it('al enviar la quinta dice «Listo por hoy» y ofrece cinco más; no abre sola una sexta', async () => {
    const { S } = await montar(mundo(true))
    await u.click(screen.getAllByTestId('rj-fila')[0])
    for (let i = 0; i < 4; i++) { await enviar(S); await screen.findByText(`Enviada al dueño. Sigue: ${nombre(123 - i)}.`) }
    await enviar(S)
    expect((await screen.findByTestId('rj-hoy')).textContent).toMatch(/Listo por hoy.*Las 5 recetas de hoy ya las tiene el dueño/)
    expect(nombres()).toEqual([])
    await u.click(screen.getByRole('button', { name: 'Seguir con 5 más' }))
    expect(nombres()).toEqual([119, 118, 117, 116, 115].map(nombre))
    expect(screen.getByTestId('rj-hoy').textContent).toMatch(/Hoy: 10 recetas\. Ya mandaste 5\. Unos 4 minutos más\./)
  })
  it('al salir y volver el mismo día siguen siendo las mismas; al otro día arma cinco nuevas', async () => {
    const { S, t } = await montar(mundo(true))
    await u.click(screen.getAllByTestId('rj-fila')[0]); await enviar(S)
    await screen.findByText(/Sigue:/)
    cleanup()
    pantalla(t)
    await screen.findByTestId('rj-lista')
    expect(nombres()).toEqual([123, 122, 121, 120].map(nombre))
    cleanup(); vi.setSystemTime(new Date('2026-12-29T06:30:00Z'))   // 00:30 del 29 en Costa Rica
    pantalla(t)
    await screen.findByTestId('rj-lista')
    expect(nombres()).toEqual([123, 122, 121, 120, 119].map(nombre))
  })
  it('sin prioridad cargada, ningún texto habla de porcentaje (ni «0 %»)', async () => {
    await montar(mundo(false))
    expect(nombres()).toHaveLength(5)
    await u.click(screen.getByTestId('rj-ver-aparte'))
    expect(document.body.textContent).not.toMatch(/%|venta|vende/)
    expect(screen.getByTestId('rj-avance').textContent).toBe('Revisaste 0 de 125 · 0 de 111 platos completos, con todo lo que llevan')
    await u.click(screen.getByTestId('rj-toda'))
    expect(document.body.textContent).not.toMatch(/%|venta|vende/)
  })
  it('con prioridad, el avance se dice en platos, sin un porcentaje que parezca exacto, y nunca hay plata', async () => {
    await montar(mundo(true))
    expect(screen.getByTestId('rj-avance').textContent).toBe('Revisaste 0 de 125 · 0 de 111 platos completos, con todo lo que llevan')
    expect(document.body.textContent).not.toMatch(/₡|colones|1665|6500|99999/)
  })
})
it.each(AREAS)('solo quedan las que no están escritas: lo dice y las deja ver · %s', async a => {
  area = a
  await montar(mundo(true, 3, 3))
  expect(screen.getByTestId('rj-hoy').textContent).toMatch(/Quedan las que no están escritas/)
  await u.click(screen.getByTestId('rj-ver-aparte'))
  expect(nombres()).toHaveLength(3)
})

describe.each(AREAS)('por plato · %s', a => {
  beforeEach(() => { area = a })
  const sub = (n: number, publicada = false) => ({ orden: 0, subreceta_id: ID(1000 + n), subreceta: nombre(n), sub_publicada: publicada, cantidad: 10, unidad: 'g' })
  /** 0 = salsa de todos (30 %), 1 = masa del 5; platos 5 (12 %, lleva 1), 6 y 7 (9 %, llevan 0). */
  function conPlatos() {
    const c = mundo(true, 8, 0)
    const pone = (i: number, x: object) => Object.assign(c.fichas[i], x)
    pone(0, { tipo: 'preparacion', venta_pct: 30 }); pone(1, { tipo: 'preparacion', venta_pct: 12 })
    for (const i of [2, 3, 4]) pone(i, { venta_pct: 0 })
    pone(5, { venta_pct: 12, lineas: [sub(1)] }); pone(6, { venta_pct: 9, lineas: [sub(0)] }); pone(7, { venta_pct: 9, lineas: [sub(0)] })
    return c
  }
  it('primero lo que lleva el que más vende y después él; al mandar los dos, un plato completo', async () => {
    const { S } = await montar(conPlatos())
    expect(nombres()).toEqual([1, 5, 0, 6, 7].map(nombre))
    expect(screen.getByTestId('rj-hoy').textContent).toMatch(/Van por plato y por lo que se vende/)
    await u.click(screen.getAllByTestId('rj-fila')[0])
    await enviar(S); await screen.findByText(`Enviada al dueño. Sigue: ${nombre(5)}.`)
    await enviar(S); await screen.findByText(`Enviada al dueño. Sigue: ${nombre(0)}.`)
    await u.click(screen.getByRole('button', { name: '‹ Recetas' }))
    await waitFor(() => expect(screen.getByTestId('rj-avance').textContent).toBe('Revisaste 2 de 8 · 1 de 6 platos completos, con todo lo que llevan'))
  })
  it('si entre las de hoy hay una que no se vende, no dice que van por venta', async () => {
    const c = conPlatos()
    for (const i of [0, 6, 7]) c.fichas[i].venta_pct = 0
    await montar(c)
    expect(nombres().slice(0, 2)).toEqual([1, 5].map(nombre))
    expect(screen.getByTestId('rj-hoy').textContent).not.toMatch(/por lo que se vende/)
  })
  it('la prioridad llega después: sin empezar, se ordena; empezada, no se mueve y no dice que va por venta', async () => {
    const sin = () => { const c = conPlatos(); c.fichas.forEach(f => { f.venta_pct = 0 }); return c }
    const { t } = await montar(sin())
    expect(nombres()).toEqual([0, 1, 2, 3, 4].map(nombre))
    expect(screen.getByTestId('rj-hoy').textContent).not.toMatch(/por lo que se vende/)
    const guardada = { ...localStorage }
    cleanup()
    await montar(conPlatos())
    expect(nombres()).toEqual([1, 5, 0, 6, 7].map(nombre))
    // otra tablet, que alcanzó a mandar tres antes de que llegara
    cleanup(); localStorage.clear(); for (const [k, v] of Object.entries(guardada)) localStorage.setItem(k, v as string)
    const S = servidor292(conPlatos()); for (const i of [2, 3, 4]) S.poner(ID(1000 + i), 'enviada')
    pantalla(tablet(S))
    await screen.findByTestId('rj-lista')
    expect(nombres()).toEqual([1, 0].map(nombre))   // las dos se venden, pero no se eligieron por eso
    expect(screen.getByTestId('rj-hoy').textContent).not.toMatch(/por lo que se vende/)
    expect(t.lecturas).toBeGreaterThan(0)
  })
})
