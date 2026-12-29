// @vitest-environment happy-dom
// 267 · Incidente del 14-dic: reabrir un lugar con un parcial ya enviado abría la lista VACÍA (solo leía el borrador del
// aparato) y un «Seguir después» mandaba solo lo nuevo (y la base, «vale el último», borraba el resto). Ahora la lista muestra lo ya enviado hoy y el envío lo lleva.
// Y el «+ Sumar» (pedido del dueño, 14-dic): lo tecleado se suma a lo ya contado. Datos e ids ficticios.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import './sinFrenoToques.testutil'
import { ConteoFlujo, type FuenteConteo } from './ConteoFlujo'
import { almacenMemoria, type ItemCola, type ResultadoEnvio } from './colaConteo'
import { parsearCatalogo } from './conteoLogica'

const lugarCon = (envio: unknown) => ({
  local: 'local-ficticio', area: 'barra', hoy: '2026-12-14', fecha_conteo: '2026-12-14', abierta: true,
  empleados: [{ id: 'e1', nombre: 'Ana P.' }],
  lugares: [{
    id: 'L1', nombre: 'Heladera ficticia', orden: 1, envio,
    productos: [
      { id: 'p1', nombre: 'Ron ficticio', unidad: 'botella', orden: 1 },
      { id: 'p2', nombre: 'Vino ficticio', unidad: 'botella', orden: 2 },
      { id: 'p3', nombre: 'Jugo ficticio', unidad: 'botella', orden: 3 },
    ],
  }],
})
// lo que mandó el «Seguir después» de las 13:38 (ficticio): Ron 12 y Vino 7 ½
const PARCIAL = { tipo: 'parcial', aprobado: false, reconteo: false, reconteo_motivo: null, lineas: [
  { producto_id: 'p1', cantidad: 12, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: false },
  { producto_id: 'p2', cantidad: 7.5, cerradas: 7, fraccion: 0.5, gramos_confirmado: false, fuera_confirmado: false },
] }

let enviados: ItemCola[]
const respuesta: ResultadoEnvio = { tipo: 'ok', repetido: false, tipo_guardado: 'parcial' }
function fuente(envio: unknown): FuenteConteo {
  let n = 0
  return {
    modo: 'aparato', local: 'local-ficticio', areas: ['barra'], almacen: almacenMemoria(), cadaMs: 0,
    catalogo: async () => ({ ok: true, data: parsearCatalogo(lugarCon(envio))! }),
    vezPasada: async () => ({ ok: true, data: { fuera: false, fecha: null, cantidad: null } }),
    enviar: async i => { enviados.push(i); return respuesta },
    nuevoId: () => `00000000-0000-4000-8267-00000000000${++n}`,
    ahora: () => new Date('2026-12-14T19:42:00Z'),
  }
}
async function entrar(u: ReturnType<typeof userEvent.setup>) {
  await u.click(await screen.findByRole('button', { name: 'Ana P.' }))
  await u.click(screen.getByRole('button', { name: /Heladera ficticia/ })); await screen.findByTestId('pantalla-lugar')
}
async function teclear(u: ReturnType<typeof userEvent.setup>, n: string) {
  for (const d of n) await u.click(screen.getByRole('button', { name: d }))
}
const lineas = () => Object.fromEntries(enviados[0].envio.lineas.map(l => [l.producto_id, l]))

beforeEach(() => { enviados = []; localStorage.clear() })
afterEach(() => cleanup())

describe('267 · reabrir un lugar con un parcial enviado (caso del 14-dic)', () => {
  it('sin borrador en el aparato, la lista muestra lo ya enviado hoy', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente(PARCIAL)} />)
    await entrar(u)
    expect(screen.getByTestId('valor-p1').textContent).toContain('12')
    expect(screen.getByTestId('valor-p2').textContent).toContain('7 ½')
    expect(screen.getByTestId('valor-p3').textContent).toContain('—')
  })

  it('corregir UN producto y «Guardar»: viaja SOLO la corrección (A1); la base conserva lo demás (fusiona, 267)', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente(PARCIAL)} />)
    await entrar(u)
    await u.click(screen.getByTestId('prod-p2'))
    await u.click(screen.getByRole('button', { name: 'borrar' }))
    await u.click(screen.getByRole('button', { name: '¼' }))   // era 7 ½: queda ¼ (botella abierta sola)
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    await u.click(screen.getByTestId('guardar-seguir'))
    await waitFor(() => expect(enviados).toHaveLength(1))
    const l = lineas()
    expect(Object.keys(l)).toEqual(['p2'])
    expect(l.p2.cantidad).toBe(0.25)
  })

  it('el borrador del aparato (formato nuevo: tecleado acá, sin guardar) gana sobre lo enviado', async () => {
    localStorage.setItem('inv.conteo.borrador:aparato:local-ficticio:L1:2026-12-14', JSON.stringify({ empleado_id: 'e1', v: 2,
      valores: { p1: { cantidad: 20, cerradas: null, fraccion: null, gramos_confirmado: false, fuera: false, fuera_confirmado: false } },
      actualizado: '2026-12-14T19:40:00Z' }))
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente(PARCIAL)} />)
    await entrar(u)
    expect(screen.getByTestId('valor-p1').textContent).toContain('20')
    expect(screen.getByTestId('valor-p2').textContent).toContain('7 ½')
  })
})

describe('«+ Sumar»: lo tecleado se suma a lo ya contado', () => {
  it('sobre lo ENVIADO, con fracción: 12 + 3 ½ = 15 ½ (se ve antes de «Listo») y viaja el total', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente(PARCIAL)} />)
    await entrar(u)
    await u.click(screen.getByTestId('sumar-p1'))
    await teclear(u, '3')
    await u.click(screen.getByRole('button', { name: '½' }))
    expect(screen.getByTestId('suma-vista').textContent).toMatch(/12\s*\+\s*3 ½\s*=\s*15 ½/)
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    expect(screen.getByTestId('valor-p1').textContent).toContain('15 ½')
    await u.click(screen.getByTestId('guardar-seguir'))
    await waitFor(() => expect(enviados).toHaveLength(1))
    expect(lineas().p1).toMatchObject({ cantidad: 15.5, cerradas: 15, fraccion: 0.5 })
    expect(lineas().p2).toBeUndefined()        // A1: lo que vino de la base y no se tocó no viaja
  })

  it('fracción + fracción: 7 ½ + ¾ = 8 ¼', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente(PARCIAL)} />)
    await entrar(u)
    await u.click(screen.getByTestId('sumar-p2'))
    await u.click(screen.getByRole('button', { name: '¾' }))
    expect(screen.getByTestId('suma-vista').textContent).toMatch(/=\s*8 ¼/)
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    expect(screen.getByTestId('valor-p2').textContent).toContain('8 ¼')
  })

  it('sobre el borrador (sin envío): 5 + 2 = 7; sin número todavía no hay «+»', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente(null)} />)
    await entrar(u)
    expect(screen.queryByTestId('sumar-p1')).toBeNull()
    await teclear(u, '5')
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    await u.click(screen.getByTestId('sumar-p1'))
    await teclear(u, '2')
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    expect(screen.getByTestId('valor-p1').textContent).toContain('7')
  })

  it('tocar el producto (no el «+») sigue REEMPLAZANDO, como siempre', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente(PARCIAL)} />)
    await entrar(u)
    await u.click(screen.getByTestId('prod-p1'))
    expect(screen.queryByTestId('suma-vista')).toBeNull()
    await u.click(screen.getByRole('button', { name: 'borrar' }))
    await u.click(screen.getByRole('button', { name: 'borrar' }))
    await teclear(u, '3')
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    expect(screen.getByTestId('valor-p1').textContent).toMatch(/^3\b/)
  })

  it('lugar APROBADO con reconteo pedido: no aparece el «+» (se cuenta de cero) ni se cargan sus líneas', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente({ ...PARCIAL, tipo: 'completo', aprobado: true, reconteo: true, reconteo_motivo: 'ficticio' })} />)
    await entrar(u)
    expect(screen.getByTestId('valor-p1').textContent).toContain('—')
    await teclear(u, '4')
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    expect(screen.getByTestId('valor-p1').textContent).toContain('4')
    expect(screen.queryByTestId('sumar-p1')).toBeNull()
  })
})
