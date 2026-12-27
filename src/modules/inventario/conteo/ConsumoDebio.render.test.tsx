// @vitest-environment happy-dom
// Recetario PR 10 · «Consumo» con lo que debió gastarse, con la respuesta real de la 322 (siembra ficticia de su batería).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const H = vi.hoisted(() => { const f = vi.fn(); return { consumoLeer: f, consumoProductoLeer: f } })
const A = vi.hoisted(() => ({ angosto: false }))
vi.mock('../../../shared/api/invConsumo', () => H)
vi.mock('../useAngosto', () => ({ useAngosto: () => A.angosto }))
import { ConsumoArea } from './ConsumoArea'
import { parsearConsumo } from './consumoLogica'
import { BARRA_322, COCINA_322 } from './respuesta322.testutil'

const plano = (e: HTMLElement) => (e.textContent ?? '').replace(/\s/g, ' ')
beforeEach(() => { A.angosto = false; H.consumoProductoLeer.mockResolvedValue({ ok: true, data: parsearConsumo(BARRA_322) }) })
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('Consumo · debió gastarse', () => {
  it('parcial arriba, el total con «al menos» y «hasta», y las columnas con asterisco', async () => {
    render(<ConsumoArea local="l" area="barra" />)
    const c = await screen.findByTestId('consumo-comparacion')
    expect(plano(c)).toMatch(/En los 3 productos que se pueden comparar: se gastó ₡ 196 100 · debió gastarse al menos ₡ 169 920 · diferencia hasta \+₡ 26 180 · 2 para mirar · 4 con ficha y sin poder comparar/)
    expect(screen.getByText('PARCIAL: las fichas cubren el 91 % de la bebida vendida.')).toBeTruthy()
    expect(screen.getByTestId('consumo-cobertura').textContent).toMatch(/fichas de bebida: 91 % de la venta.*hay ventas cargadas en 3 de los 7 días/)
    expect(screen.getByRole('columnheader', { name: 'Diferencia*' })).toBeTruthy()
    expect(screen.getByTestId('consumo-asterisco')).toBeTruthy()
    expect(plano(screen.getByTestId('consumo-al-pie'))).toMatch(/ninguna ficha dice cuánto lleva: 1 producto · ₡ 3 000.*No es una diferencia/)
  })
  it('la fila: debió, diferencia y colones; la más grande primero; sin ficha, «—»', async () => {
    render(<ConsumoArea local="l" area="barra" />)
    const x = within(await screen.findByTestId('consumo-id14'))
    expect([x.getByTestId('consumo-se-gasto').textContent, x.getByTestId('consumo-debio').textContent, x.getByTestId('consumo-diferencia').textContent, plano(x.getByTestId('consumo-diferencia-crc'))]).toEqual(['7,5', '5,973', '+1,53', '+₡ 27 480'])
    expect(screen.getAllByTestId(/^consumo-id\d+$/)[0].dataset.testid).toBe('consumo-id14')
    const w = within(screen.getByTestId('consumo-id20'))
    expect([w.getByTestId('consumo-debio').textContent, w.getByTestId('consumo-diferencia').textContent, w.getByTestId('consumo-marca').textContent]).toEqual(['—', '—', 'ninguna ficha dice cuánto lleva'])
  })
  it('con todo ligado no dice parcial ni pone asteriscos; los que salen de varios productos, en su renglón', async () => {
    H.consumoProductoLeer.mockResolvedValue({ ok: true, data: parsearConsumo(COCINA_322) })
    render(<ConsumoArea local="l" area="cocina" />)
    const c = await screen.findByTestId('consumo-comparacion')
    expect(plano(c)).not.toMatch(/al menos|hasta/)
    expect(plano(c)).toMatch(/«Ingrediente Ficticio I3 322» sale de 2 productos: se gastó 8 940 g · debió gastarse 8 600 g · diferencia \+340 \(\+₡ 2 624\) · ○ dentro de lo medible/)
    expect(screen.queryByText(/las fichas cubren/)).toBeNull()
    expect(screen.getByRole('columnheader', { name: 'Diferencia' })).toBeTruthy()
  })
  it('un toque en el producto abre los cuatro bloques', async () => {
    render(<ConsumoArea local="l" area="barra" />)
    await userEvent.click(within(await screen.findByTestId('consumo-id14')).getByRole('button', { name: /Producto Ficticio X/ }))
    const d = plano(await screen.findByTestId('detalle-id14'))
    expect(H.consumoProductoLeer).toHaveBeenLastCalledWith('l', 'barra', '2026-11-02', '2026-11-09', 'id14')
    expect(d).toMatch(/debió gastarse al menos 5,973 · diferencia hasta \+1,53.*puede errar hasta 0,5 botella/)
    expect(d).toMatch(/1 · Conteos.*Había.*Depósito 322 8 · Frente 322 4,5.*Quedó.*2 · Compras.*a confirmar: no está sumada.*3 · Lo vendido.*VENTA FICTICIA TB × 30 \+ 2 de cortesía = 1,92.*4 · Sin ligar1 código vendido sin ficha podría llevarlo \(3 vendidos\)/)
  })
  it('en el celular, tarjetas con «al menos» y «hasta»', async () => {
    A.angosto = true
    render(<ConsumoArea local="l" area="barra" />)
    expect(plano(await screen.findByTestId('consumo-id14'))).toMatch(/Debió gastarse, al menos5,973Diferencia, hasta\+1,53 \+₡ 27 480/)
  })
  it('sin la 322 en la base se ve como antes, y lo dice', async () => {
    H.consumoProductoLeer.mockResolvedValue({ ok: true, data: parsearConsumo({ ...BARRA_322, teorico: undefined }) })
    render(<ConsumoArea local="l" area="barra" />)
    expect((await screen.findByTestId('consumo-totales')).textContent).toMatch(/debió gastarse — \(todavía no está en la base\)/)
    expect(screen.queryByTestId('consumo-comparacion')).toBeNull()
    expect(screen.queryByRole('columnheader', { name: /Diferencia/ })).toBeNull()
  })
})
