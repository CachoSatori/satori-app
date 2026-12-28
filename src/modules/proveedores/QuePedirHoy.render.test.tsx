// @vitest-environment happy-dom
// «Qué pedir hoy», lo primero de Proveedores (28-dic): owner, contador y manager; el cajero no lo ve ni se pide nada. Ficticio.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'

const H = vi.hoisted(() => ({ rol: 'owner', locales: [{ id: 'b-local', nombre: 'Local B' }, { id: 'santa-teresa', nombre: 'Local principal' }], falla: false, stock: true }))
const M = vi.hoisted(() => ({ misLocales: vi.fn(), stockLeer: vi.fn(), pedidosLista: vi.fn(), pedidoLeer: vi.fn() }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/invConteo', () => M)
vi.mock('../../shared/api/invQuePedir', () => ({ ...M, pedidoDiasGuardar: vi.fn() }))
vi.mock('../../shared/api/proveedoresModulo', () => ({ leerProveedores: async () => [{ id: 's9', name: 'Otro ficticio', is_active: true, aliases: null }], leerPagosProveedores: async () => [], leerCreditos: async () => [],
  leerAplicaciones: async () => [], leerMisLocales: async () => ['santa-teresa'], leerBitacoraProveedor: async () => [], leerFechasTurnos: async () => [] }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: H.rol, full_name: 'X' } }) }))
import ProveedoresModule from './ProveedoresModule'
import { pedidoBase, productoBase } from '../inventario/conteo/quePedir.testutil'
import { parsearLista, parsearPedido } from '../inventario/conteo/quePedirLogica'

const Donde = () => <output data-testid="url">{useLocation().search}</output>
const pintar = (url = '/proveedores') => render(<MemoryRouter initialEntries={[url]}><ProveedoresModule /><Donde /></MemoryRouter>)
const url = () => new URLSearchParams(screen.getByTestId('url').textContent ?? '')
beforeEach(() => {
  H.rol = 'owner'; H.falla = false; H.stock = true; localStorage.clear()
  M.misLocales.mockImplementation(async () => H.falla ? { ok: false, error: 'Sin señal.' } : { ok: true, data: H.locales })
  M.pedidosLista.mockImplementation(async () => ({ ok: true, data: parsearLista({ hoy: '2026-12-14', semanas: 13, proveedores: [
    { supplier_id: 's1', nombre: 'Prov uno', activado: true, dias: [1], demora: 1, pide: '2026-12-14', llega: '2026-12-15', productos: 1, facturas: 9, propuesta: [1], por_dia: [] }] }) }))
  M.pedidoLeer.mockImplementation(async () => ({ ok: true, data: parsearPedido(pedidoBase([productoBase()])) }))
  M.stockLeer.mockImplementation(async (_l: string, area: string) => !H.stock && area === 'cocina' ? { ok: false, error: 'x' }
    : { ok: true, data: { productos: area === 'cocina' ? [{ producto_id: 'p-a', conteo: 4000, ancla: '2026-12-07', compartido: false }] : [] } })
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('Qué pedir hoy en Proveedores', () => {
  it.each(['owner', 'contador', 'manager'])('%s: va antes que la lista de proveedores, en el local principal', async rol => {
    H.rol = rol; pintar()
    const titular = await screen.findByText('Hoy toca pedir a 1 proveedor.'), otro = await screen.findByText('Otro ficticio')
    expect(titular.compareDocumentPosition(otro) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(M.pedidosLista).toHaveBeenCalledWith('santa-teresa')
  })
  it('el cajero no lo ve y no se pide ninguna de sus lecturas, tampoco con la dirección a mano', async () => {
    H.rol = 'cajero'; pintar('/proveedores?pedir=s1&local=santa-teresa')
    expect(await screen.findByText('Otro ficticio')).toBeTruthy()
    await new Promise(r => setTimeout(r, 50))
    expect(document.querySelector('[data-bloque="que-pedir-hoy"]')).toBeNull(); expect(screen.queryByText('Todos los proveedores')).toBeNull()
    for (const f of Object.values(M)) expect(f).not.toHaveBeenCalled()
  })
  it('el Inicio llega al local que corresponde; cambiarlo relee', async () => {
    pintar('/proveedores?local=b-local'); await screen.findByText('Hoy toca pedir a 1 proveedor.')
    expect(M.pedidosLista).toHaveBeenCalledWith('b-local')
    fireEvent.change(screen.getByLabelText(/Local/), { target: { value: 'santa-teresa' } })
    await waitFor(() => expect(M.pedidosLista).toHaveBeenLastCalledWith('santa-teresa')); expect(url().get('local')).toBe('santa-teresa')
  })
  it('abrir un pedido lo deja en la dirección y saca la lista; «← Proveedores» vuelve. El conteo sale con fecha', async () => {
    pintar(); fireEvent.click(await screen.findByRole('button', { name: /Prov uno/ }))
    expect((await screen.findByTestId('qp-conteo')).textContent).toContain('Último conteo: 4 kg, hace 7 días (lunes 7)')
    expect(url().get('pedir')).toBe('s1'); expect(screen.queryByText('Otro ficticio')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '← Proveedores' }))
    expect(await screen.findByText('Otro ficticio')).toBeTruthy(); expect(url().get('pedir')).toBeNull()
  })
  it('si una de las dos áreas del conteo no se leyó, no se muestra a medias', async () => {
    H.stock = false; pintar('/proveedores?pedir=s1')
    expect(await screen.findByText(/No se pudo leer el último conteo/)).toBeTruthy(); expect(screen.queryByTestId('qp-conteo')).toBeNull()
  })
  it('si no se pueden leer los locales lo dice, y la lista de proveedores anda igual', async () => {
    H.falla = true; pintar()
    expect(await screen.findByText(/No se pudo leer a quién toca pedirle hoy/)).toBeTruthy(); expect(await screen.findByText('Otro ficticio')).toBeTruthy()
  })
})
