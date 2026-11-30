// @vitest-environment happy-dom
// Inventario → 🔗 Cruce de compras (compras F2, mig 207): qué ve y qué puede hacer cada rol. Owner: todo, corrige la
// ficha y enciende los avisos del manager. Contador: decide, reclasifica, ficha solo para leer. Manager: decide en su
// local, no reclasifica, y los avisos le llegan solo si el owner los encendió. «Para revisar» nunca elige solo: la
// persona toca «Es esta recepción». Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ComprobanteCruce, Conciliacion, RecepcionCruce } from '../../shared/fe/cruce'

const H = vi.hoisted(() => ({ conc: null as unknown, error: null as string | null }))
const api = vi.hoisted(() => ({
  getConciliacion: vi.fn(async () => (H.error ? { ok: false, error: H.error } : { ok: true, data: H.conc })),
  resolverCruce: vi.fn(async () => ({ ok: true, data: { resultado: 'elegida' } })),
  deshacerCruce: vi.fn(async () => ({ ok: true, data: {} })),
  reclasificar: vi.fn(async () => ({ ok: true, data: {} })),
  getConfigCompras: vi.fn(async () => ({ ok: true, data: [] })),
  getVinculosEmisor: vi.fn(async () => ({ ok: true, data: [] })),
  getAvisosLocales: vi.fn(async () => ({ ok: true, data: [] })),
  guardarConfigCompras: vi.fn(async () => ({ ok: true, data: null })),
  vincularEmisor: vi.fn(async () => ({ ok: true, data: null })),
  setAvisosManager: vi.fn(async () => ({ ok: true, data: null })),
}))
vi.mock('../../shared/api/feCruce', () => api)
vi.mock('../../shared/api/cash', () => ({ getSuppliers: vi.fn(async () => [{ id: 'sup-1', name: 'Proveedor de prueba 1', is_active: true }]) }))
vi.mock('../../shared/api/locales', () => ({ getLocalesCorreo: vi.fn(async () => [{ id: 'local-a', name: 'Local A' }, { id: 'local-b', name: 'Local B' }]) }))

import InvCruceFe from './InvCruceFe'

const fe = (o: Partial<ComprobanteCruce> & { id: string }): ComprobanteCruce => ({
  clave_fin: null, consecutivo: '00000000000000000008', tipo: 'factura', location_id: 'local-a', location_original: 'local-a', clase: 'normal',
  emisor_cedula: '310100000904', emisor_nombre: 'Proveedor de prueba 4', supplier_id: null, fecha_emision: '2026-11-25', moneda: 'CRC',
  total: 8000, esperado: 8000, margen: 100, estado: 'espera_recepcion', motivo: null, metodo: null, document_id: null, indice: null,
  total_recepcion: null, diferencia: null, hacienda: null, notas: [], factura_id: null, vence: null, candidatos: [], pago_movimiento: null,
  pago_estado: null, pago_via: null, pagada_con_nc_posterior: false, ...o,
})
const rec = (o: Partial<RecepcionCruce> & { document_id: string }): RecepcionCruce => ({
  indice: 0, movimiento: null, location_id: 'local-a', supplier_id: 'sup-1', proveedor: 'Proveedor de prueba 1', cedula: null,
  numero: null, clave_fin: null, fecha: '2026-11-20', total: 1300, moneda: 'CRC', pago_estado: null, comprobante_id: null,
  estado: 'falta_fe_vencida', dias: 20, dias_limite: 15, ...o,
})
const conc = (o: Partial<Conciliacion> = {}): Conciliacion => ({
  hoy: '2026-11-28', rol: 'owner', avisos_locales: ['*'],
  comprobantes: [
    fe({ id: 'c8', estado: 'para_revisar', motivo: '2 recepciones posibles (o una que calza con otra factura): elegí cuál', candidatos: [
      { document_id: 'd8a', indice: 0, total: 8000, fecha: '2026-11-25', diferencia: 0 },
      { document_id: 'd8b', indice: 0, total: 8000, fecha: '2026-11-26', diferencia: 0 }] }),
    fe({ id: 'c11', consecutivo: '00000000000000000012', estado: 'fe_sin_recepcion', total: 1500, esperado: 1500 }),
    fe({ id: 'c1', consecutivo: '00000000000000000001', estado: 'conciliada', metodo: 'manual', document_id: 'd1', indice: 0 }),
  ],
  recepciones: [rec({ document_id: 'd13' })],
  ...o,
})

beforeEach(() => { H.conc = conc(); H.error = null; window.confirm = vi.fn(() => true); window.prompt = vi.fn(() => 'servicio sin entrega física') })
afterEach(() => vi.clearAllMocks())

describe('InvCruceFe', () => {
  it('owner: números, avisos, «Para decidir» con las recepciones posibles; elegir llama a la base con esa recepción', async () => {
    render(<InvCruceFe rol="owner" />)
    await screen.findAllByText(/Proveedor de prueba 4 · fact 8/)
    const tarjeta = document.querySelector('div[data-comprobante="c8"]') as HTMLElement
    expect(within(tarjeta).getByText(/2 recepciones posibles/)).toBeTruthy()
    const avisos = document.querySelector('[data-bloque="avisos"]') as HTMLElement
    expect(within(avisos).getByText(/FE sin recepción/)).toBeTruthy()
    expect(within(avisos).getByText(/Falta la FE/)).toBeTruthy()
    fireEvent.click(within(tarjeta).getAllByRole('button', { name: 'Es esta recepción' })[1])
    await waitFor(() => expect(api.resolverCruce).toHaveBeenCalledWith('c8', 'elegir', 'd8b', 0))
    expect(await screen.findByText('Listo: quedó cruzada a mano.')).toBeTruthy()
    expect(api.getConciliacion).toHaveBeenCalledTimes(2)   // vuelve a leer
  })
  it('descartar pide nota: vacía → no llama; con nota → «descartar» con la nota', async () => {
    window.prompt = vi.fn(() => '   ')
    render(<InvCruceFe rol="manager" />)
    await screen.findAllByText(/fact 12/)
    const t = document.querySelector('div[data-comprobante="c11"]') as HTMLElement
    fireEvent.click(within(t).getByRole('button', { name: 'Descartar…' }))
    expect(await screen.findByText('Para descartar hace falta una nota.')).toBeTruthy()
    expect(api.resolverCruce).not.toHaveBeenCalled()
    window.prompt = vi.fn(() => 'servicio sin entrega física')
    fireEvent.click(within(t).getByRole('button', { name: 'Descartar…' }))
    await waitFor(() => expect(api.resolverCruce).toHaveBeenCalledWith('c11', 'descartar', null, 0, 'servicio sin entrega física'))
  })
  it('FE sin recepción y sin candidatas: se puede elegir una recepción sin FE del mismo local', async () => {
    render(<InvCruceFe rol="contador" />)
    const sel = await screen.findByLabelText(/Elegir recepción para Proveedor de prueba 4 · fact 12/)
    fireEvent.change(sel, { target: { value: 'd13|0' } })
    await waitFor(() => expect(api.resolverCruce).toHaveBeenCalledWith('c11', 'elegir', 'd13', 0))
  })
  it('owner y contador reclasifican («Personal» sale del P&L, con confirmación); el manager no ve el selector', async () => {
    const { unmount } = render(<InvCruceFe rol="contador" />)
    const sel = await screen.findByLabelText('Reclasificar Proveedor de prueba 4 · fact 1')
    fireEvent.change(sel, { target: { value: 'personal' } })
    await waitFor(() => expect(api.reclasificar).toHaveBeenCalledWith('c1', 'personal', null))
    expect(vi.mocked(window.confirm).mock.calls.at(-1)?.[0]).toMatch(/Sale del P&L y del cruce\. No se borra/)
    fireEvent.change(sel, { target: { value: 'otro_local|local-b' } })
    await waitFor(() => expect(api.reclasificar).toHaveBeenCalledWith('c1', 'otro_local', 'local-b'))
    unmount()
    H.conc = conc({ rol: 'manager', avisos_locales: [] })
    render(<InvCruceFe rol="manager" />)
    await screen.findAllByText(/fact 1\b/)
    expect(screen.queryByLabelText(/^Reclasificar/)).toBeNull()
  })
  it('manager con avisos apagados (§12.1): no ve «Avisos», ve la nota; ni la ficha editable ni «Avisos al manager»', async () => {
    H.conc = conc({ rol: 'manager', avisos_locales: [] })
    render(<InvCruceFe rol="manager" />)
    expect(await screen.findByText(/Los avisos de compras están apagados para el manager/)).toBeTruthy()
    expect(document.querySelector('[data-bloque="avisos"]')).toBeNull()
    expect(screen.queryByText('Avisos al manager')).toBeNull()
    expect(screen.queryByLabelText(/^Proveedor de /)).toBeNull()
    // igual puede decidir lo de su local
    expect(screen.getAllByRole('button', { name: 'Es esta recepción' })).toHaveLength(2)
  })
  it('manager con avisos encendidos en su local: ve los avisos de su local', async () => {
    H.conc = conc({ rol: 'manager', avisos_locales: ['local-a'] })
    render(<InvCruceFe rol="manager" />)
    await screen.findAllByText(/fact 12/)
    expect(document.querySelector('[data-bloque="avisos"]')).not.toBeNull()
  })
  it('owner: vincula el emisor con el proveedor sugerido y enciende los avisos del manager por local', async () => {
    H.conc = conc({ comprobantes: [fe({ id: 'k1', estado: 'conciliada', metodo: 'clave', document_id: 'dk', indice: 0 })],
                    recepciones: [rec({ document_id: 'dk', estado: 'conciliada', comprobante_id: 'k1', supplier_id: 'sup-1', fecha: '2026-11-25' })] })
    render(<InvCruceFe rol="owner" />)
    const vinc = await screen.findByLabelText('Proveedor de Proveedor de prueba 4')
    expect(within(vinc).getByText('✓ Proveedor de prueba 1 (sugerido)')).toBeTruthy()
    fireEvent.change(vinc, { target: { value: 'sup-1' } })
    await waitFor(() => expect(api.vincularEmisor).toHaveBeenCalledWith('310100000904', 'sup-1'))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Local B' }))
    await waitFor(() => expect(api.setAvisosManager).toHaveBeenCalledWith('local-b', true))
  })
  it('error de la base (42501): lo dice, sin inventar números', async () => {
    H.error = 'No tenés permiso para esto (o ese local no es tuyo).'
    render(<InvCruceFe rol="cajero" />)
    expect(await screen.findByText('No tenés permiso para esto (o ese local no es tuyo).')).toBeTruthy()
    expect(screen.queryByText('Conciliadas')).toBeNull()
  })
})
