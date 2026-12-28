// @vitest-environment happy-dom
// Mig 224 (hallazgo 291): «Productos» → ficha → «Pasar a otro artículo y desactivar» y el historial con «Deshacer».
// Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { CostoProducto, ProductoCat } from '../../shared/fe/costos'
import type { Reasignacion, VistaReasignar } from '../../shared/fe/reasignar'

const H = vi.hoisted(() => ({ hist: [] as unknown[] }))
const api = vi.hoisted(() => ({
  getDetalleProducto: vi.fn(async () => ({ ok: true, data: { asociaciones: [], compras: [], comprasPorRegla: new Map(), nombreProveedor: new Map() } })),
  crearProducto: vi.fn(),
  resolverLinea: vi.fn(),
  getFacturasPorAsociar: vi.fn(),
  getReasignaciones: vi.fn(async () => ({ ok: true, data: H.hist })),
  verReasignar: vi.fn(async () => ({ ok: true, data: { reglas: 2, movimientos: 5, fotosQuedan: 0, referenciaOrigen: 1000, referenciaDestino: 1050, lejosX3: false,
    contenidoOrigen: null, contenidoDestino: null, contenidoDistinto: false } as VistaReasignar })),
  reasignarProducto: vi.fn(async () => ({ ok: true, data: { resultado: 'reasignado', id: 'g1', a_confirmar: 0 } as Record<string, unknown> })),
  deshacerReasignacion: vi.fn(async () => ({ ok: true, data: { resultado: 'deshecho' } })),
}))
vi.mock('../../shared/api/fichaProducto', async () => (await import('./ficha.testutil')).lecturasFalsas())
vi.mock('../../shared/api/invCompartidos', () => ({ compartidosLeer: vi.fn(async () => ({ ok: true, data: [] })), compartirProducto: vi.fn() }))   // 304
vi.mock('../../shared/api/invCompras', () => api)

import { abrirSeccion } from './ficha.testutil'
import InvProductos from './InvProductos'

const costo = (id: string, nombre: string, o: Partial<CostoProducto> = {}): CostoProducto => ({
  id, location_id: 'local-a', nombre, unidad: 'ud', area: 'cocina', categoria: 'alimentos', cuenta_pl: 'alimentos', activo: true,
  costo_manual: null, ultimo: 1000, ultimo_fecha: '2026-11-20', ultimo_proveedor: 'Proveedor ficticio', promedio_90: 1000, compras_90: 2,
  cantidad_30d: 4, referencia: 1000, fuente: 'promedio_90', sin_precio: false, ...o,
})
const costos = [costo('pA', 'Alga ficticia COD-12'), costo('pB', 'Alga ficticia'), costo('pC', 'Alga en botella', { unidad: 'botella' }),
  costo('pI', 'Alga vieja', { activo: false }), costo('pL', 'Alga del otro local', { location_id: 'local-b' })]
const prods: ProductoCat[] = costos.map(c => ({ id: c.id, location_id: c.location_id, nombre: c.nombre, unidad: c.unidad, area: c.area, categoria: c.categoria, cuenta_pl: c.cuenta_pl }))
const onHecho = vi.fn()
const montar = (rol = 'owner') =>
  render(<InvProductos costos={costos} productos={prods} cuentas={[]} rol={rol} local={() => ''} onHecho={onHecho} />)
const abrir = async (nombre: string) => {
  fireEvent.click(within(screen.getByText(nombre).closest('tr') as HTMLElement).getByText('Abrir'))
  abrirSeccion('cambiar')
}
const fila = (o: Partial<Reasignacion> = {}): Reasignacion => ({
  id: 'g1', origen_id: 'pA', destino_id: 'pB', en: '2026-12-03T16:00:00Z', rol: 'owner', vigente: true, deshecho_en: null, reglas: 2, nota: null, ...o,
})

beforeEach(() => { H.hist = []; window.confirm = vi.fn(() => true) })
afterEach(() => vi.clearAllMocks())

describe('InvProductos · pasar a otro artículo (mig 224)', () => {
  it('owner: el selector ofrece solo activos del mismo local y unidad; la vista dice qué pasa; «Fusionar y desactivar» llama a la base', async () => {
    montar('owner')
    await abrir('Alga ficticia COD-12')
    fireEvent.click(screen.getByText('Fusionar con otro artículo…'))
    const sel = screen.getByLabelText('Artículo de destino') as HTMLSelectElement
    expect([...sel.options].map(o => o.value)).toEqual(['', 'pB'])
    fireEvent.change(sel, { target: { value: 'pB' } })
    await waitFor(() => expect(api.verReasignar).toHaveBeenCalledWith('pA', 'pB'))
    const vista = await screen.findByText(/Se pasan 2 asociaciones y 5 compras/)
    expect(vista.textContent).toContain('«Alga ficticia COD-12» queda inactivo (no se borra)')
    expect(api.reasignarProducto).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Nota de la reasignación'), { target: { value: 'duplicado' } })
    fireEvent.click(screen.getByText('Fusionar y desactivar'))
    await waitFor(() => expect(api.reasignarProducto).toHaveBeenCalledWith('pA', 'pB', 'duplicado', false))
    expect(window.confirm).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(onHecho).toHaveBeenCalled())
    expect(screen.getByRole('status').textContent).toContain('se fusionó con «Alga ficticia» y quedó inactivo')
  })

  it('si el dueño cancela la confirmación, no se pasa nada', async () => {
    window.confirm = vi.fn(() => false)
    montar('contador')
    await abrir('Alga ficticia COD-12')
    fireEvent.click(screen.getByText('Fusionar con otro artículo…'))
    fireEvent.change(screen.getByLabelText('Artículo de destino'), { target: { value: 'pB' } })
    fireEvent.click(await screen.findByText('Fusionar y desactivar'))
    expect(api.reasignarProducto).not.toHaveBeenCalled()
  })

  it('costos que se alejan ×3: la vista lo avisa', async () => {
    api.verReasignar.mockResolvedValueOnce({ ok: true, data: { reglas: 1, movimientos: 1, fotosQuedan: 0, referenciaOrigen: 100, referenciaDestino: 1000, lejosX3: true,
      contenidoOrigen: null, contenidoDestino: null, contenidoDistinto: false } })
    montar('owner')
    await abrir('Alga ficticia COD-12')
    fireEvent.click(screen.getByText('Fusionar con otro artículo…'))
    fireEvent.change(screen.getByLabelText('Artículo de destino'), { target: { value: 'pB' } })
    expect((await screen.findByText(/se alejan más de 3 veces/)).textContent).toContain('¿Seguro que es el mismo artículo?')
  })

  it('aplicado fuera de banda ×3 (324): el aviso final lo dice', async () => {
    api.reasignarProducto.mockResolvedValueOnce({ ok: true, data: { resultado: 'reasignado', id: 'g1', a_confirmar: 1, lejos_x3: true } })
    montar('owner')
    await abrir('Alga ficticia COD-12')
    fireEvent.click(screen.getByText('Fusionar con otro artículo…'))
    fireEvent.change(screen.getByLabelText('Artículo de destino'), { target: { value: 'pB' } })
    fireEvent.click(await screen.findByText('Fusionar y desactivar'))
    await waitFor(() => expect(onHecho).toHaveBeenCalled())
    const t = screen.getByRole('status').textContent ?? ''
    expect(t).toContain('se alejaban más de 3 veces')
    expect(t).toContain('1 compra(s) quedaron «a confirmar»')
  })

  it('el error de la base se muestra y no se da por hecho', async () => {
    api.reasignarProducto.mockResolvedValueOnce({ ok: false, error: 'Este artículo ya se pasó a otro: deshacé eso primero' } as never)
    montar('owner')
    await abrir('Alga ficticia COD-12')
    fireEvent.click(screen.getByText('Fusionar con otro artículo…'))
    fireEvent.change(screen.getByLabelText('Artículo de destino'), { target: { value: 'pB' } })
    fireEvent.click(await screen.findByText('Fusionar y desactivar'))
    expect(await screen.findByText('Este artículo ya se pasó a otro: deshacé eso primero')).toBeTruthy()
    expect(onHecho).not.toHaveBeenCalled()
  })

  it.each(['manager', 'cajero'])('%s: no ve «Pasar a otro artículo» ni «Deshacer»', async rol => {
    H.hist = [fila()]
    montar(rol)
    await abrir('Alga ficticia COD-12')
    expect(screen.queryByText('Fusionar con otro artículo…')).toBeNull()
    expect(await screen.findByText(/Pasó a «Alga ficticia»/)).toBeTruthy()
    expect(screen.queryByText('Deshacer')).toBeNull()
  })

  it('un artículo inactivo no ofrece pasarse (ya está fuera)', async () => {
    montar('owner')
    fireEvent.click(screen.getByRole('switch', { name: /^Ver inactivos/ }))   // 27-dic: van detrás del interruptor
    await abrir('Alga vieja (inactivo)')
    expect(screen.queryByText('Fusionar con otro artículo…')).toBeNull()
  })
})

describe('InvProductos · contenido distinto (D-291-4, hallazgo 322)', () => {
  const distinta = { reglas: 1, movimientos: 2, fotosQuedan: 0, referenciaOrigen: 1000, referenciaDestino: 1000, lejosX3: false,
    contenidoOrigen: { base: 'ml', contenido: 750 }, contenidoDestino: { base: 'ml', contenido: 1000 }, contenidoDistinto: true }
  const elegir = async () => {
    api.verReasignar.mockResolvedValueOnce({ ok: true, data: distinta })
    montar('owner')
    await abrir('Alga ficticia COD-12')
    fireEvent.click(screen.getByText('Fusionar con otro artículo…'))
    fireEvent.change(screen.getByLabelText('Artículo de destino'), { target: { value: 'pB' } })
    return screen.findByText(/el contenido es distinto/)
  }
  it('la vista muestra los dos contenidos y la nota pasa a obligatoria', async () => {
    expect((await elegir()).textContent).toContain('«Alga ficticia COD-12» trae 750 ml y «Alga ficticia» trae 1000 ml')
    expect(screen.getByText(/Por qué se pasa igual \(obligatorio\)/)).toBeTruthy()
  })
  it('«Fusionar y desactivar» no llama a la base: pide un segundo toque con nota', async () => {
    await elegir()
    fireEvent.click(screen.getByText('Fusionar y desactivar'))
    const bloque = document.querySelector('[data-bloque="confirmar-contenido"]') as HTMLElement
    expect(bloque.textContent).toContain('trae 750 ml')
    expect(bloque.textContent).toContain('trae 1000 ml')
    expect(api.reasignarProducto).not.toHaveBeenCalled()
    expect(window.confirm).not.toHaveBeenCalled()
    const si = within(bloque).getByText('Sí, fusionar igual') as HTMLButtonElement
    expect(si.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Nota de la reasignación'), { target: { value: 'ok' } })
    expect(si.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Nota de la reasignación'), { target: { value: 'cambió la botella' } })
    expect(si.disabled).toBe(false)
    fireEvent.click(si)
    await waitFor(() => expect(api.reasignarProducto).toHaveBeenCalledWith('pA', 'pB', 'cambió la botella', true))
    expect(window.confirm).toHaveBeenCalledTimes(1)
  })
  it('«No» vuelve atrás sin llamar a la base', async () => {
    await elegir()
    fireEvent.click(screen.getByText('Fusionar y desactivar'))
    fireEvent.click(within(document.querySelector('[data-bloque="confirmar-contenido"]') as HTMLElement).getByText('No'))
    expect(document.querySelector('[data-bloque="confirmar-contenido"]')).toBeNull()
    expect(screen.getByText('Fusionar y desactivar')).toBeTruthy()
    expect(api.reasignarProducto).not.toHaveBeenCalled()
  })
})

describe('InvProductos · historial y deshacer (mig 224)', () => {
  it('origen y destino ven el paso; «Deshacer» pide el porqué y llama a la base', async () => {
    H.hist = [fila()]
    montar('owner')
    await abrir('Alga ficticia')
    expect((await screen.findByText(/Recibió de «Alga ficticia COD-12»/)).textContent).toContain('2 asociaciones')
    const boton = screen.getByText('Deshacer') as HTMLButtonElement
    expect(boton.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Por qué se deshace g1'), { target: { value: 'no era el mismo' } })
    expect(boton.disabled).toBe(false)
    fireEvent.click(boton)
    await waitFor(() => expect(api.deshacerReasignacion).toHaveBeenCalledWith('g1', 'no era el mismo'))
    await waitFor(() => expect(onHecho).toHaveBeenCalled())
  })

  it('R10: las fechas del historial son de Costa Rica (23:30 CR del 3-dic = 05:30 UTC del 4-dic)', async () => {
    H.hist = [fila({ en: '2026-12-04T05:30:00Z', vigente: false, deshecho_en: '2026-12-05T05:45:00Z' })]
    montar('owner')
    await abrir('Alga ficticia COD-12')
    const t = (await screen.findByText(/Pasó a «Alga ficticia»/)).closest('[data-reasignacion]')?.textContent ?? ''
    expect(t).toContain('· 2026-12-03 ·')
    expect(t).toContain('deshecho 2026-12-04')
    expect(t).not.toContain('2026-12-05')
  })

  it('una ya deshecha se marca y no ofrece «Deshacer»', async () => {
    H.hist = [fila({ vigente: false, deshecho_en: '2026-12-03T18:00:00Z' })]
    montar('owner')
    await abrir('Alga ficticia COD-12')
    expect((await screen.findByText(/deshecho 2026-12-03/)).textContent).toBeTruthy()
    expect(screen.queryByText('Deshacer')).toBeNull()
  })
})
