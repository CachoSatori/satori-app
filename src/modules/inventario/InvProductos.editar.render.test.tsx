// @vitest-environment happy-dom
// Mig 229 (ítem 42): «Productos» → ficha → «Editar artículo…» (owner y contador) y «Fusionar con otro artículo…» con el
// gancho de I17 (si la base dice que algo frena, no se ofrece fusionar). Por rol. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { CostoProducto, ProductoCat } from '../../shared/fe/costos'
import type { VistaReasignar } from '../../shared/fe/reasignar'

const H = vi.hoisted(() => ({ freno: null as string | null }))
const api = vi.hoisted(() => ({
  getDetalleProducto: vi.fn(async () => ({ ok: true, data: { asociaciones: [], compras: [], comprasPorRegla: new Map(), nombreProveedor: new Map() } })),
  crearProducto: vi.fn(),
  resolverLinea: vi.fn(),
  getFacturasPorAsociar: vi.fn(),
  getReasignaciones: vi.fn(async () => ({ ok: true, data: [] })),
  verReasignar: vi.fn(async () => ({ ok: true, data: { reglas: 2, movimientos: 5, fotosQuedan: 0, referenciaOrigen: 1000, referenciaDestino: 1050,
    lejosX3: false, contenidoOrigen: null, contenidoDestino: null, contenidoDistinto: false, freno: H.freno } as VistaReasignar })),
  reasignarProducto: vi.fn(async () => ({ ok: true, data: { resultado: 'reasignado', id: 'g1', a_confirmar: 0 } as Record<string, unknown> })),
  deshacerReasignacion: vi.fn(),
  getEditable: vi.fn(async () => ({ ok: true, data: { nombre: 'Alga ficticia COD-12', area: 'cocina', categoria: 'alimentos', inventariable: true } })),
  editarProducto: vi.fn(async () => ({ ok: true, data: { resultado: 'editado' } })),
}))
vi.mock('../../shared/api/invFrecuencia', () => ({ frecuenciasLeer: vi.fn(async () => ({ ok: true, data: null })), frecuenciaFijar: vi.fn() }))   // 332
vi.mock('../../shared/api/invCompartidos', () => ({ compartidosLeer: vi.fn(async () => ({ ok: true, data: [] })), compartirProducto: vi.fn() }))   // 304
vi.mock('../../shared/api/invCompras', () => api)

import InvProductos from './InvProductos'

const costo = (id: string, nombre: string, o: Partial<CostoProducto> = {}): CostoProducto => ({
  id, location_id: 'local-a', nombre, unidad: 'ud', area: 'cocina', categoria: 'alimentos', cuenta_pl: 'alimentos', activo: true,
  costo_manual: null, ultimo: 1000, ultimo_fecha: '2026-11-20', ultimo_proveedor: 'Proveedor ficticio', promedio_90: 1000, compras_90: 2,
  cantidad_30d: 4, referencia: 1000, fuente: 'promedio_90', sin_precio: false, ...o,
})
const costos = [costo('pA', 'Alga ficticia COD-12'), costo('pB', 'Alga ficticia'), costo('pL', 'Nori ficticio', { location_id: 'local-b' })]
const prods: ProductoCat[] = costos.map(c => ({ id: c.id, location_id: c.location_id, nombre: c.nombre, unidad: c.unidad, area: c.area, categoria: c.categoria, cuenta_pl: c.cuenta_pl }))
const onHecho = vi.fn()
const montar = (rol = 'owner') =>
  render(<InvProductos costos={costos} productos={prods} cuentas={[]} rol={rol} local={() => ''} onHecho={onHecho} />)
const abrir = async (nombre: string) => {
  fireEvent.click(within(screen.getByText(nombre).closest('tr') as HTMLElement).getByText('Abrir'))
  await screen.findByText('Líneas de proveedor asociadas a este producto')
}

beforeEach(() => { H.freno = null; window.confirm = vi.fn(() => true) })
afterEach(() => vi.clearAllMocks())

describe('InvProductos · editar artículo (mig 229)', () => {
  it.each(['owner', 'contador'])('%s: renombra; manda SOLO lo que cambió y relee', async rol => {
    montar(rol)
    await abrir('Alga ficticia COD-12')
    fireEvent.click(screen.getByText('Editar artículo…'))
    const nombre = await screen.findByLabelText('Nombre del artículo')
    const guardar = screen.getByText('Guardar') as HTMLButtonElement
    expect(guardar.disabled).toBe(true)                       // sin cambios, apagado
    fireEvent.change(nombre, { target: { value: '  Alga   nori  ' } })
    fireEvent.change(screen.getByLabelText('Nota de la edición'), { target: { value: 'saco el código del proveedor' } })
    fireEvent.click(guardar)
    await waitFor(() => expect(api.editarProducto).toHaveBeenCalledWith('pA',
      { nombre: 'Alga nori', area: null, categoria: null, inventariable: null }, 'saco el código del proveedor'))
    await waitFor(() => expect(onHecho).toHaveBeenCalled())
    expect(screen.getByRole('status').textContent).toContain('«Alga nori» quedó guardado')
  })

  it('recategoriza (área, categoría, inventariable) sin tocar el nombre', async () => {
    montar()
    await abrir('Alga ficticia COD-12')
    fireEvent.click(screen.getByText('Editar artículo…'))
    fireEvent.change(await screen.findByLabelText('Área del artículo'), { target: { value: 'sushi' } })
    fireEvent.change(screen.getByLabelText('Categoría del artículo'), { target: { value: 'insumos' } })
    fireEvent.click(screen.getByLabelText('Se cuenta en el inventario'))
    fireEvent.click(screen.getByText('Guardar'))
    await waitFor(() => expect(api.editarProducto).toHaveBeenCalledWith('pA',
      { nombre: null, area: 'sushi', categoria: 'insumos', inventariable: false }, ''))
  })

  it('el nombre de otro artículo del MISMO local avisa y apaga «Guardar» (el de otro local, no)', async () => {
    montar()
    await abrir('Alga ficticia COD-12')
    fireEvent.click(screen.getByText('Editar artículo…'))
    const nombre = await screen.findByLabelText('Nombre del artículo')
    fireEvent.change(nombre, { target: { value: 'ALGA FICTICIA' } })
    expect(document.querySelector('[data-bloque="error-edicion"]')?.textContent).toContain('Ya hay un producto con ese nombre')
    expect((screen.getByText('Guardar') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(nombre, { target: { value: 'Nori ficticio' } })
    expect(document.querySelector('[data-bloque="error-edicion"]')).toBeNull()
    expect((screen.getByText('Guardar') as HTMLButtonElement).disabled).toBe(false)
  })

  it('si la base no deja, lo dice en la tarjeta y no relee', async () => {
    api.editarProducto.mockResolvedValueOnce({ ok: false, error: 'Ya hay un producto con ese nombre en este local' } as never)
    montar()
    await abrir('Alga ficticia COD-12')
    fireEvent.click(screen.getByText('Editar artículo…'))
    fireEvent.change(await screen.findByLabelText('Nombre del artículo'), { target: { value: 'Alga otra' } })
    fireEvent.click(screen.getByText('Guardar'))
    expect(await screen.findByText('Ya hay un producto con ese nombre en este local')).toBeTruthy()
    expect(onHecho).not.toHaveBeenCalled()
  })

  it.each(['manager', 'cajero'])('%s: no ve «Editar artículo…» ni «Fusionar con otro artículo…»', async rol => {
    montar(rol)
    await abrir('Alga ficticia COD-12')
    expect(screen.queryByText('Editar artículo…')).toBeNull()
    expect(screen.queryByText('Fusionar con otro artículo…')).toBeNull()
    expect(api.getEditable).not.toHaveBeenCalled()
  })
})

describe('InvProductos · fusionar con el gancho de I17 (mig 229)', () => {
  it('sin freno: la vista ofrece «Fusionar y desactivar» y llama a la MISMA función de la 224', async () => {
    montar()
    await abrir('Alga ficticia COD-12')
    fireEvent.click(screen.getByText('Fusionar con otro artículo…'))
    fireEvent.change(screen.getByLabelText('Artículo de destino'), { target: { value: 'pB' } })
    fireEvent.click(await screen.findByText('Fusionar y desactivar'))
    await waitFor(() => expect(api.reasignarProducto).toHaveBeenCalledWith('pA', 'pB', '', false))
  })

  it('con freno (conteos o salidas vivas, PR 18): lo dice y NO ofrece fusionar', async () => {
    H.freno = 'tiene conteos o salidas vivas'
    montar()
    await abrir('Alga ficticia COD-12')
    fireEvent.click(screen.getByText('Fusionar con otro artículo…'))
    fireEvent.change(screen.getByLabelText('Artículo de destino'), { target: { value: 'pB' } })
    expect((await screen.findByText(/No se puede fusionar/)).textContent).toContain('tiene conteos o salidas vivas')
    expect(screen.queryByText('Fusionar y desactivar')).toBeNull()
    expect(api.reasignarProducto).not.toHaveBeenCalled()
  })
})
