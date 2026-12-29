// @vitest-environment happy-dom
// Mig 332 · Catálogo: columna «Se cuenta», filtro y cambio de a uno o en lote. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { CostoProducto } from '../../../shared/fe/costos'
import { parsearFijado, parsearFrecuencias } from './frecuenciaLogica'

const K = vi.hoisted(() => ({ frecuenciasLeer: vi.fn(), frecuenciaFijar: vi.fn() }))
vi.mock('../../../shared/api/invFrecuencia', () => K)
vi.mock('../../../shared/api/invCompartidos', () => ({ compartidosLeer: vi.fn(), compartirProducto: vi.fn() }))
vi.mock('../../../shared/api/invCompras', () => ({
  getDetalleProducto: vi.fn(), getReasignaciones: vi.fn(), crearProducto: vi.fn(), resolverLinea: vi.fn(), verReasignar: vi.fn(), reasignarProducto: vi.fn(),
  deshacerReasignacion: vi.fn(), getEditable: vi.fn(), editarProducto: vi.fn(), guardarContenido: vi.fn(),
}))
import InvProductos from '../InvProductos'

const costo = (id: string, nombre: string, o: Partial<CostoProducto> = {}): CostoProducto => ({
  id, location_id: 'local-a', nombre, unidad: 'kg', area: 'cocina', categoria: 'alimentos', cuenta_pl: 'alimentos', activo: true,
  costo_manual: null, ultimo: 1000, ultimo_fecha: '2026-11-20', ultimo_proveedor: 'Proveedor ficticio', promedio_90: 1000, compras_90: 2,
  cantidad_30d: 4, referencia: 1000, fuente: 'promedio_90', sin_precio: false, ...o,
})
const lista = [costo('ar', 'Arroz ficticio'), costo('hi', 'Hierba ficticia'), costo('sa', 'Salsa ficticia'), costo('vi', 'Viejo ficticio', { activo: false }), costo('ot', 'Otro local', { location_id: 'local-b' })]
const d = (frecuencia: string, desde: string) => ({ frecuencia, desde, motivo: 'vida corta', en: '2026-12-30T05:30:00Z', por: 'Persona ficticia' })
const leido = (puede: boolean) => (local: string) => Promise.resolve({ ok: true, data: parsearFrecuencias({ puede_cambiar: puede, productos: local === 'local-a'
  ? [{ producto_id: 'hi', ahora: null, proxima: d('nunca', '2027-01-01') }, { producto_id: 'sa', ahora: d('mensual', '2026-12-28'), proxima: null }] : [] }) })
const montar = (l = lista, rol = 'contador') => render(<InvProductos costos={l} productos={[]} cuentas={[]} rol={rol} local={() => ''} onHecho={vi.fn()} />)
const fila = (id: string) => document.querySelector(`[data-fila-producto="${id}"]`) as HTMLElement
const ids = () => [...document.querySelectorAll('[data-fila-producto]')].map(x => x.getAttribute('data-fila-producto'))
const boton = (n: string) => screen.getByRole('button', { name: n }) as HTMLButtonElement

beforeEach(() => {
  K.frecuenciasLeer.mockImplementation(leido(true))
  K.frecuenciaFijar.mockImplementation((_l: string, ps: string[]) => Promise.resolve({ ok: true, data: parsearFijado({ cambiados: ps.length, ya_estaban: 0, desde: [{ fecha: '2027-01-01', productos: ps.length }] }) }))
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('Productos · «Se cuenta»', () => {
  it('muestra la última decisión; al tocarla, desde cuándo, quién, cuándo (hora de Costa Rica) y por qué', async () => {
    montar()
    await screen.findByRole('columnheader', { name: 'Se cuenta' })
    expect(within(fila('ar')).getByText('Semanal')).toBeTruthy()
    expect(within(fila('hi')).getByText('No se cuenta')).toBeTruthy()
    expect(fila('hi').querySelector('summary')?.textContent).toBe('No se cuenta desde 1-ene')   // sin abrir, ya dice que todavía no rige
    expect(fila('hi').textContent).toContain('Desde el viernes 1 de enero; hasta entonces, semanal.')
    expect(fila('hi').textContent).toContain('Persona ficticia, el martes 29 de diciembre: vida corta')   // 05:30 UTC del 30 = 23:30 del 29
    expect(fila('sa').textContent).toContain('Desde el lunes 28 de diciembre.')
    expect(fila('vi').querySelector('[data-se-cuenta], input')).toBeNull()
  })
  it('el filtro deja los de esa frecuencia, sin los inactivos', async () => {
    montar()
    fireEvent.change(await screen.findByLabelText('Filtrar por cada cuánto se cuenta'), { target: { value: 'semanal' } })
    expect(ids()).toEqual(['ar', 'ot'])
    fireEvent.change(screen.getByLabelText('Filtrar por cada cuánto se cuenta'), { target: { value: 'nunca' } })
    expect(ids()).toEqual(['hi'])
  })
  it('en lote: los activos de la lista, un pedido por local, con motivo; dice desde cuándo y relee', async () => {
    montar()
    await screen.findByText('Elegir los 4 de la lista')
    fireEvent.click(boton('Elegir los 4 de la lista'))
    expect(screen.getByText('4 productos elegidos')).toBeTruthy()
    fireEvent.click(screen.getByLabelText(/^Mensual/))
    expect(boton('Guardar').disabled).toBe(true)   // falta el motivo
    fireEvent.change(screen.getByLabelText('Motivo del cambio'), { target: { value: ' secos ' } })
    fireEvent.click(boton('Guardar'))
    expect((await screen.findByRole('status')).textContent).toBe('Listo, quedó anotado: 4 productos en «Mensual», desde el viernes 1 de enero. Todavía hay que contar todo: la tablet lo sigue pidiendo.')
    expect(K.frecuenciaFijar.mock.calls).toEqual([['local-a', ['ar', 'hi', 'sa'], 'mensual', 'secos'], ['local-b', ['ot'], 'mensual', 'secos']])
    await waitFor(() => expect(K.frecuenciasLeer).toHaveBeenCalledTimes(4))
    expect(screen.queryByText(/elegidos?$/)).toBeNull()
  })
  it('de a uno; si la base no deja, muestra su motivo y no pierde lo elegido', async () => {
    K.frecuenciaFijar.mockResolvedValue({ ok: false, error: 'El producto está inactivo.' })
    montar()
    fireEvent.click(await screen.findByLabelText('Elegir Arroz ficticio'))
    fireEvent.click(screen.getByLabelText(/^No se cuenta/))
    fireEvent.change(screen.getByLabelText('Motivo del cambio'), { target: { value: 'vida corta' } })
    fireEvent.click(boton('Guardar'))
    expect((await screen.findByRole('alert')).textContent).toBe('El producto está inactivo.')
    expect(K.frecuenciaFijar).toHaveBeenCalledWith('local-a', ['ar'], 'nunca', 'vida corta')
    expect(screen.getByText('1 producto elegido')).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
  })
  it.each([['contador', true], ['manager', false]])('%s, sin elegir nada: ya se lee que todavía hay que contar todo', async (rol, puede) => {
    K.frecuenciasLeer.mockImplementation(leido(puede))
    montar(lista, rol)
    expect((await screen.findByRole('note')).textContent).toMatch(/^Todavía hay que contar todo: la tablet lo sigue pidiendo\..*El stock y el consumo sí usan «Se cuenta»/)
  })
  it('al elegir, avisa del conteo sin señal que llega después; no promete que lo contado no cambia', async () => {
    montar()
    fireEvent.click(await screen.findByLabelText('Elegir Arroz ficticio'))
    const t = screen.getByRole('group', { name: 'Cada cuánto se cuentan los elegidos' }).textContent
    expect(t).toMatch(/tablet sin señal ya había contado ese\s+día y lo manda después, ese conteo vale con la frecuencia de antes y la nueva empieza en la fecha siguiente/)
    expect(t).not.toContain('lo ya contado no cambia')
  })
  it('el encargado la ve y no la cambia', async () => {
    K.frecuenciasLeer.mockImplementation(leido(false))
    montar(lista, 'manager')
    await screen.findByRole('columnheader', { name: 'Se cuenta' })
    expect(document.querySelectorAll('[data-fila-producto] input')).toHaveLength(0)
    expect(document.querySelector('[data-bloque="se-cuenta"]')).toBeNull()
  })
  it('sin la 332 en la base, el catálogo queda como estaba; si falla la lectura, lo dice y no muestra «Semanal»', async () => {
    K.frecuenciasLeer.mockResolvedValue({ ok: true, data: null })
    montar()
    await waitFor(() => expect(K.frecuenciasLeer).toHaveBeenCalled())
    expect(screen.queryByText('Se cuenta')).toBeNull()
    expect(document.querySelector('.tips-error')).toBeNull()
    cleanup()
    K.frecuenciasLeer.mockResolvedValue({ ok: false, error: 'Sin señal' })
    montar()
    expect(await screen.findByText('Sin señal')).toBeTruthy()
    expect(screen.queryByText('Semanal')).toBeNull()
    K.frecuenciasLeer.mockImplementation(leido(true))
    fireEvent.click(boton('Reintentar'))
    expect((await screen.findAllByText('Semanal')).length).toBeGreaterThan(0)
  })
})
