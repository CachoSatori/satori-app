// @vitest-environment happy-dom
// Mig 304 · Catálogo → ficha: «Se cuenta en Barra y en Cocina». Solo owner; apagado con el motivo. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { CostoProducto } from '../../shared/fe/costos'

const K = vi.hoisted(() => ({ compartidosLeer: vi.fn(), compartirProducto: vi.fn() }))
vi.mock('../../shared/api/invFrecuencia', () => ({ frecuenciasLeer: vi.fn(async () => ({ ok: true, data: null })), frecuenciaFijar: vi.fn() }))   // 332
vi.mock('../../shared/api/invCompartidos', () => K)
vi.mock('../../shared/api/invCompras', () => ({
  getDetalleProducto: vi.fn(async () => ({ ok: true, data: { asociaciones: [], compras: [], comprasPorRegla: new Map(), nombreProveedor: new Map() } })),
  getReasignaciones: vi.fn(async () => ({ ok: true, data: [] })), crearProducto: vi.fn(), resolverLinea: vi.fn(), verReasignar: vi.fn(), reasignarProducto: vi.fn(),
  deshacerReasignacion: vi.fn(), getEditable: vi.fn(), editarProducto: vi.fn(), guardarContenido: vi.fn(),
}))
import InvProductos from './InvProductos'

const costo = (area: string): CostoProducto => ({
  id: 'fr', location_id: 'local-a', nombre: 'Fruta ficticia', unidad: 'kg', area, categoria: 'alimentos', cuenta_pl: 'alimentos', activo: true,
  costo_manual: null, ultimo: 1000, ultimo_fecha: '2026-11-20', ultimo_proveedor: 'Proveedor ficticio', promedio_90: 1000, compras_90: 2,
  cantidad_30d: 4, referencia: 1000, fuente: 'promedio_90', sin_precio: false,
})
const marcado = (areas: ('barra' | 'cocina')[]) => ({ ok: true, data: [{ productoId: 'fr', nombre: 'Fruta ficticia', marcado: true, juntosDesde: null, juntosHasta: null,
  lugares: areas.map(a => ({ id: a, nombre: `Lugar ${a}`, area: a })) }] })
async function abrir(rol = 'owner', area = 'general') {
  render(<InvProductos costos={[costo(area)]} productos={[]} cuentas={[]} rol={rol} local={() => ''} onHecho={vi.fn()} />)
  fireEvent.click(within(screen.getByText('Fruta ficticia').closest('tr') as HTMLElement).getByText('Abrir'))
  await screen.findByText('Líneas de proveedor asociadas a este producto')
}
const sw = () => screen.getByRole('switch', { name: 'Se cuenta en Barra y en Cocina' }) as HTMLInputElement
beforeEach(() => { K.compartidosLeer.mockResolvedValue({ ok: true, data: [] }); K.compartirProducto.mockResolvedValue({ ok: true, data: true }) })
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('InvProductos · se cuenta en Barra y en Cocina', () => {
  it('owner, producto general: explica qué pasa, marca y relee', async () => {
    await abrir()
    await waitFor(() => expect(sw().disabled).toBe(false))
    expect(screen.getByText(/Cada área cuenta lo suyo.*«Compartidos»/)).toBeTruthy()
    fireEvent.click(sw())
    await waitFor(() => expect(K.compartirProducto).toHaveBeenCalledWith('local-a', 'fr', true))
    expect((await screen.findByRole('status')).textContent).toMatch(/se puede contar en Barra y en Cocina\. Falta ponerlo en un lugar de cada área/)
    expect(K.compartidosLeer).toHaveBeenCalledTimes(2)
  })
  it.each(['manager', 'contador', 'cajero'])('%s: no ve el interruptor ni lee la marca', async rol => {
    await abrir(rol)
    expect(screen.queryByRole('switch')).toBeNull()
    expect(K.compartidosLeer).not.toHaveBeenCalled()
  })
  it('de Cocina: apagado, con el motivo', async () => {
    await abrir('owner', 'cocina')
    expect(await screen.findByText(/su área tiene que ser «General»/)).toBeTruthy()
    expect(sw().disabled).toBe(true)
  })
  it('marcado y en las dos áreas: no se quita, y dice en qué lugares está; en una sola, sí', async () => {
    K.compartidosLeer.mockResolvedValue(marcado(['barra', 'cocina']))
    await abrir()
    expect(await screen.findByText(/hoy se cuenta en las dos áreas \(Lugar barra \(Barra\), Lugar cocina \(Cocina\)\)/)).toBeTruthy()
    expect([sw().checked, sw().disabled]).toEqual([true, true])
    cleanup()
    K.compartidosLeer.mockResolvedValue(marcado(['barra']))
    await abrir()
    await waitFor(() => expect([sw().checked, sw().disabled]).toEqual([true, false]))
    fireEvent.click(sw())
    await waitFor(() => expect(K.compartirProducto).toHaveBeenCalledWith('local-a', 'fr', false))
  })
  it('si no se pudo leer la marca queda apagado y lo dice; si la base no deja, muestra su motivo', async () => {
    K.compartidosLeer.mockResolvedValue({ ok: false, error: 'No se pudo leer' })
    await abrir()
    expect(await screen.findByText('No se pudo leer')).toBeTruthy()
    expect(sw().disabled).toBe(true)
    cleanup()
    K.compartidosLeer.mockResolvedValue({ ok: true, data: [] })
    K.compartirProducto.mockResolvedValue({ ok: false, error: 'Solo el owner decide.' })
    await abrir()
    await waitFor(() => expect(sw().disabled).toBe(false))
    fireEvent.click(sw())
    expect(await screen.findByText('Solo el owner decide.')).toBeTruthy()
    expect(sw().checked).toBe(false)
  })
})
