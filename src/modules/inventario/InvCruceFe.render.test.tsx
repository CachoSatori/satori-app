// @vitest-environment happy-dom
// Inventario → 🔗 Cruce de compras (compras F2, mig 207): qué ve y qué puede hacer cada rol. Owner: todo, corrige la
// ficha y enciende los avisos del manager. Contador: decide, reclasifica, ficha solo para leer. Manager: decide en su
// local, no reclasifica, y los avisos le llegan solo si el owner los encendió. «Para revisar» nunca elige solo: la
// persona toca «Es esta recepción». Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ComprobanteCruce, Conciliacion, RecepcionCruce } from '../../shared/fe/cruce'
import type { RegistroSaldos } from '../../shared/api/feCruce'

const H = vi.hoisted(() => ({ conc: null as unknown, error: null as string | null, servicios: null as unknown, candidatos: { rol: 'owner', facturas: [] } as unknown,
  saldos: { detectados: [], en_caja: [] } as RegistroSaldos }))
// 211: proveedores de servicios (la tarjeta de arriba)
const srv = vi.hoisted(() => ({
  getServicios: vi.fn(async () => ({ ok: true, data: H.servicios })),
  getCuentasActivas: vi.fn(async () => ({ ok: true, data: [{ id: 'servicios', nombre: 'Servicios' }, { id: 'mantenimiento', nombre: 'Mantenimiento' }] })),
  confirmarServicio: vi.fn(async () => ({ ok: true, data: { resultado: 'confirmado', facturas: 7, lineas: 7 } })),
  deshacerServicio: vi.fn(async () => ({ ok: true, data: { resultado: 'deshecho' } })),
  // 211 ronda 2: «¿Es este el pago?»
  getPagoCandidatos: vi.fn(async () => ({ ok: true, data: H.candidatos })),
  decidirPagoCandidato: vi.fn(async () => ({ ok: true, data: { resultado: 'unido' } })),
  deshacerPagoCandidato: vi.fn(async () => ({ ok: true, data: { resultado: 'deshecho' } })),
}))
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
  // 212
  getSaldosRegistro: vi.fn(async () => ({ ok: true, data: H.saldos })),   // 225
  abrirSaldo: vi.fn(async () => ({ ok: true, data: { resultado: 'abierto' } })),
  cerrarSaldo: vi.fn(async () => ({ ok: true, data: { resultado: 'cerrado' } })),
  reabrirSaldo: vi.fn(async () => ({ ok: true, data: { resultado: 'reabierto' } })),
  confirmarSaldo: vi.fn(async () => ({ ok: true, data: { resultado: 'confirmado' } })),
  decidirNota: vi.fn(async () => ({ ok: true, data: { resultado: 'ok' } })),
  deshacerNota: vi.fn(async () => ({ ok: true, data: { resultado: 'deshecho' } })),
}))
vi.mock('../../shared/api/feCruce', () => api)
vi.mock('../../shared/api/feServicios', () => srv)
vi.mock('../../shared/api/cash', () => ({ getSuppliers: vi.fn(async () => [{ id: 'sup-1', name: 'Proveedor de prueba 1', is_active: true }]) }))
vi.mock('../../shared/api/locales', () => ({ getLocalesCorreo: vi.fn(async () => [{ id: 'local-a', name: 'Local A' }, { id: 'local-b', name: 'Local B' }]) }))

import InvCruceFe from './InvCruceFe'
import { SaldosAFavor } from './InvNotasFe'
import type { SaldoDetectado, SaldoEnCaja } from '../../shared/api/feCruce'

const fe = (o: Partial<ComprobanteCruce> & { id: string }): ComprobanteCruce => ({
  clave_fin: null, consecutivo: '00000000000000000008', tipo: 'factura', location_id: 'local-a', location_original: 'local-a', clase: 'normal',
  emisor_cedula: '310100000904', emisor_nombre: 'Proveedor de prueba 4', supplier_id: null, fecha_emision: '2026-11-25', moneda: 'CRC',
  total: 8000, esperado: 8000, margen: 100, estado: 'espera_recepcion', motivo: null, metodo: null, document_id: null, indice: null,
  total_recepcion: null, diferencia: null, hacienda: null, notas: [], factura_id: null, vence: null, candidatos: [], pago_movimiento: null,
  pago_estado: null, pago_via: null, pagada_con_nc_posterior: false, servicio: false, 
  nc_efecto: null, nc_vinculo: null, nc_origen: null, factura_ref: null, saldo_a_favor: 0, ...o,
})
const rec = (o: Partial<RecepcionCruce> & { document_id: string }): RecepcionCruce => ({
  indice: 0, movimiento: null, location_id: 'local-a', supplier_id: 'sup-1', proveedor: 'Proveedor de prueba 1', cedula: null,
  numero: null, clave_fin: null, fecha: '2026-11-20', total: 1300, moneda: 'CRC', pago_estado: null, comprobante_id: null,
  estado: 'falta_fe_vencida', dias: 20, dias_limite: 15, historicas_posibles: 0, historica: null, clave_ignorada: false, clave_parecida: null, exacta_de: null, ...o,
})
const conc = (o: Partial<Conciliacion> = {}): Conciliacion => ({
  hoy: '2026-11-28', rol: 'owner', avisos_locales: ['*'], cruce_exacta_auto: false,
  comprobantes: [
    fe({ id: 'c8', estado: 'para_revisar', motivo: '2 recepciones posibles (o una que calza con otra factura): elegí cuál', candidatos: [
      { document_id: 'd8a', indice: 0, total: 8000, fecha: '2026-11-25', diferencia: 0, exacta: false, clave_parecida: false },
      { document_id: 'd8b', indice: 0, total: 8000, fecha: '2026-11-26', diferencia: 0, exacta: false, clave_parecida: false }] }),
    fe({ id: 'c11', consecutivo: '00000000000000000012', estado: 'fe_sin_recepcion', total: 1500, esperado: 1500 }),
    fe({ id: 'c1', consecutivo: '00000000000000000001', estado: 'conciliada', metodo: 'manual', document_id: 'd1', indice: 0 }),
  ],
  recepciones: [rec({ document_id: 'd13' })],
  ...o,
})

const emisor = (o: Record<string, unknown> = {}) => ({
  location_id: 'local-a', cedula: '310100000905', emisor_nombre: 'Proveedor de agua de prueba', estado: 'por_confirmar', decision_id: null,
  pago: null, cuenta: null, facturas: 7, mixtas: 0, lineas: 7, posteriores_al_corte: 2, divisiones: ['69'], cuenta_sugerida: 'servicios',
  otro_local: [], ...o,
})
beforeEach(() => { H.saldos = { detectados: [], en_caja: [] }; H.conc = conc(); H.error = null; H.servicios = { rol: 'owner', emisores: [emisor()] }; H.candidatos = { rol: 'owner', facturas: [], unidos: [] }; window.confirm = vi.fn(() => true); window.prompt = vi.fn(() => 'servicio sin entrega física') })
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
  it('216: la «exacta» va primera en «Para decidir» con su recepción marcada; el toque la elige (no se cruza sola)', async () => {
    H.conc = conc({ comprobantes: [
      fe({ id: 'c20', consecutivo: '00000000000000000020', estado: 'exacta_por_confirmar', metodo: 'exacta', document_id: 'd20', indice: 0,
           motivo: 'misma plata (diferencia ≤ 1) y a 3 días o menos: confirmá con un toque',
           candidatos: [{ document_id: 'd20', indice: 0, total: 8000, fecha: '2026-11-25', diferencia: 0, exacta: true, clave_parecida: false }] }),
      fe({ id: 'c8', estado: 'para_revisar', motivo: '2 recepciones posibles (o una que calza con otra factura): elegí cuál', candidatos: [
        { document_id: 'd8a', indice: 0, total: 8000, fecha: '2026-11-25', diferencia: 0, exacta: false, clave_parecida: true }] }),
    ] })
    render(<InvCruceFe rol="owner" />)
    await screen.findAllByText(/fact 20/)
    const tarjetas = [...document.querySelectorAll('div[data-comprobante]')].map(e => e.getAttribute('data-comprobante'))
    expect(tarjetas.slice(0, 2)).toEqual(['c20', 'c8'])
    const t = document.querySelector('div[data-comprobante="c20"]') as HTMLElement
    expect(within(t).getByText(/Calza exacta · falta confirmar/)).toBeTruthy()
    expect(within(t).getByText(/· exacta/)).toBeTruthy()
    const t8 = document.querySelector('div[data-comprobante="c8"]') as HTMLElement
    expect(within(t8).getByText(/su clave se parece a la de esta factura/)).toBeTruthy()
    expect(api.resolverCruce).not.toHaveBeenCalled()
    fireEvent.click(within(t).getByRole('button', { name: 'Es esta recepción' }))
    await waitFor(() => expect(api.resolverCruce).toHaveBeenCalledWith('c20', 'elegir', 'd20', 0))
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
  it('211 · owner: «Proveedores de servicios por confirmar»; «Es de servicios» abre la hoja (dos listas) y confirma por banco con la cuenta', async () => {
    render(<InvCruceFe rol="owner" />)
    expect(await screen.findByText('Proveedores de servicios por confirmar (1)')).toBeTruthy()
    expect(screen.getByText(/7 facturas, todas de servicio · cuenta propuesta: Servicios/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Es de servicios' }))
    const pago = screen.getByLabelText('Cómo se paga Proveedor de agua de prueba') as HTMLSelectElement
    expect(pago.value).toBe('banco')
    expect(within(pago).getByText('Por Caja')).toBeTruthy()
    expect((screen.getByLabelText('Cuenta de Proveedor de agua de prueba') as HTMLSelectElement).value).toBe('servicios')
    expect(document.querySelector('[data-bloque="hoja-servicio"] input')).toBeNull()   // R35: sin cuadros de texto
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }))
    await waitFor(() => expect(srv.confirmarServicio).toHaveBeenCalledWith('local-a', '310100000905', true, 'banco', 'servicios'))
    expect(await screen.findByText('Listo: 7 factura(s) quedaron como servicio sin recepción.')).toBeTruthy()
  })
  it('211 · «No es de servicios» pregunta y guarda; el manager ve la lista SIN botones', async () => {
    const { unmount } = render(<InvCruceFe rol="contador" />)
    fireEvent.click(await screen.findByRole('button', { name: 'No es de servicios' }))
    expect(vi.mocked(window.confirm).mock.calls.at(-1)?.[0]).toMatch(/Sus facturas siguen esperando recepción, como cualquier compra/)
    await waitFor(() => expect(srv.confirmarServicio).toHaveBeenCalledWith('local-a', '310100000905', false))
    unmount()
    H.conc = conc({ rol: 'manager' })
    render(<InvCruceFe rol="manager" />)
    expect(await screen.findByText(/Lo confirma el dueño o el contador/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Es de servicios' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'No es de servicios' })).toBeNull()
  })
  it('211 · estados nuevos: servicio sin recepción (por banco, sin aviso) y fotos con FE histórica / anteriores al corte', async () => {
    H.conc = conc({
      comprobantes: [fe({ id: 's1', estado: 'servicio_sin_recepcion', pago_via: 'banco', servicio: true }),
                     fe({ id: 's2', consecutivo: '00000000000000000003', estado: 'servicio_por_confirmar', servicio: true })],
      recepciones: [rec({ document_id: 'h1', estado: 'fe_historica', historicas_posibles: 1,
                          historica: { id: 'x', emisor_nombre: 'Proveedor de prueba 9', fecha: '2026-10-28', consecutivo: '00000000000000000044', clave_fin: null, total: 7000, moneda: 'CRC' } }),
                    rec({ document_id: 'h2', estado: 'fe_historica', historicas_posibles: 2 }),
                    rec({ document_id: 'h3', estado: 'anterior_al_corte' })],
    })
    render(<InvCruceFe rol="owner" />)
    expect((await screen.findAllByText('Servicio · sin recepción')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('Servicio · por confirmar').length).toBeGreaterThan(0)
    expect(screen.getByText('por banco (fuera de Caja)')).toBeTruthy()
    expect(screen.getAllByText('Con FE histórica').length).toBe(2)
    expect(screen.getByText(/Proveedor de prueba 9 · 2026-10-28 · fact 44/)).toBeTruthy()
    expect(screen.getByText(/\(2 posibles\)/)).toBeTruthy()
    expect(screen.getByText('Anterior al corte')).toBeTruthy()
    expect(document.querySelector('[data-bloque="avisos"]')).toBeNull()   // ninguno de los estados nuevos es aviso
  })
  it('211 ronda 2 · «¿Es este el pago?»: el owner ve el egreso parecido; «Sí» lo une como pago por Caja, «No» lo descarta', async () => {
    H.servicios = { rol: 'owner', emisores: [emisor({ estado: 'confirmado', decision_id: 'dec-1', pago: 'banco', cuenta: 'servicios' })] }
    H.candidatos = { rol: 'owner', facturas: [{
      id: 'fs1', location_id: 'local-a', emisor_cedula: '310100000905', emisor_nombre: 'Proveedor de agua de prueba',
      consecutivo: '00000000000000000021', fecha_emision: '2026-11-20', moneda: 'CRC', total: 20000, esperado: 20000,
      candidatos: [{ movimiento: 'mov-1', fecha: '2026-11-24', monto: 20000, diferencia: 0, dias: 4, tipo: 'egreso_operativo', proveedor: null, descripcion: 'Pago de prueba' },
                   { movimiento: 'mov-2', fecha: '2026-11-19', monto: 20050, diferencia: 50, dias: -1, tipo: 'egreso_mercaderia', proveedor: 'Proveedor de prueba 3', descripcion: null }],
    }] }
    render(<InvCruceFe rol="owner" />)
    expect(await screen.findByText('¿Es este el pago? (1)')).toBeTruthy()
    const bloque = document.querySelector('[data-bloque="pagos-parecidos"]') as HTMLElement
    expect(within(bloque).getByText(/Proveedor de agua de prueba · fact 21/)).toBeTruthy()
    expect(within(bloque).getByText(/Egreso de Caja del 2026-11-24 \(4 días después de la factura\)/)).toBeTruthy()
    expect(within(bloque).getByText(/1 día antes de la factura/)).toBeTruthy()
    const fila1 = bloque.querySelector('[data-egreso="mov-1"]') as HTMLElement
    fireEvent.click(within(fila1).getByRole('button', { name: 'Sí, es este pago' }))
    expect(vi.mocked(window.confirm).mock.calls.at(-1)?.[0]).toMatch(/Queda unido como pago por Caja de esa factura/)
    await waitFor(() => expect(srv.decidirPagoCandidato).toHaveBeenCalledWith('fs1', 'mov-1', true))
    expect(await screen.findByText('Listo: quedó como pago por Caja de esa factura.')).toBeTruthy()
    const fila2 = document.querySelector('[data-egreso="mov-2"]') as HTMLElement
    window.confirm = vi.fn(() => false)
    fireEvent.click(within(fila2).getByRole('button', { name: 'No' }))
    expect(srv.decidirPagoCandidato).toHaveBeenCalledTimes(1)   // canceló: no llama
    window.confirm = vi.fn(() => true)
    fireEvent.click(within(fila2).getByRole('button', { name: 'No' }))
    expect(vi.mocked(window.confirm).mock.calls.at(-1)?.[0]).toMatch(/La factura sigue pagada por banco y este egreso no se vuelve a ofrecer/)
    await waitFor(() => expect(srv.decidirPagoCandidato).toHaveBeenCalledWith('fs1', 'mov-2', false))
  })
  it('211 ronda 2 · el manager ve «¿Es este el pago?» sin botones; sin candidatos no aparece el bloque', async () => {
    H.servicios = { rol: 'manager', emisores: [emisor({ estado: 'confirmado', decision_id: 'dec-1', pago: 'banco', cuenta: 'servicios' })] }
    H.candidatos = { rol: 'manager', facturas: [{ id: 'fs1', location_id: 'local-a', emisor_cedula: '310100000905', emisor_nombre: 'Proveedor de agua de prueba',
      consecutivo: null, fecha_emision: '2026-11-20', moneda: 'CRC', total: 20000, esperado: 20000,
      candidatos: [{ movimiento: 'mov-1', fecha: '2026-11-20', monto: 20000, diferencia: 0, dias: 0, tipo: 'egreso_operativo', proveedor: null, descripcion: null }] }] }
    H.conc = conc({ rol: 'manager' })
    const { unmount } = render(<InvCruceFe rol="manager" />)
    expect(await screen.findByText('¿Es este el pago? (1)')).toBeTruthy()
    expect(screen.getByText(/el mismo día de la factura/)).toBeTruthy()
    expect(screen.getByText(/Lo decide el dueño o el contador/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Sí, es este pago' })).toBeNull()
    unmount()
    H.candidatos = { rol: 'owner', facturas: [] }
    H.conc = conc()
    render(<InvCruceFe rol="owner" />)
    expect(await screen.findByText('Proveedores de servicios por confirmar (0)')).toBeTruthy()
    expect(document.querySelector('[data-bloque="pagos-parecidos"]')).toBeNull()
  })
  it('211 ronda 3 · confirmar por banco: el «Listo» dice cuántos egresos parecidos hay y la recarga los trae', async () => {
    const conCand = { rol: 'owner', unidos: [], facturas: [{ id: 'fs1', location_id: 'local-a', emisor_cedula: '310100000905', emisor_nombre: 'Proveedor de agua de prueba',
      consecutivo: null, fecha_emision: '2026-11-20', moneda: 'CRC', total: 20000, esperado: 20000, proveedor_emisor: null,
      candidatos: [{ movimiento: 'mov-1', fecha: '2026-11-24', monto: 20000, diferencia: 0, dias: 4, tipo: 'egreso_operativo', proveedor: null, proveedor_distinto: false, descripcion: null }] }] }
    srv.confirmarServicio.mockImplementationOnce(async () => { H.candidatos = conCand; return { ok: true, data: { resultado: 'confirmado', facturas: 7, lineas: 7 } } })
    render(<InvCruceFe rol="owner" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Es de servicios' }))
    expect(document.querySelector('[data-bloque="pagos-parecidos"]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }))
    expect(await screen.findByText(/Listo: 7 factura\(s\) quedaron como servicio sin recepción\. Hay 1 egreso de Caja parecido: mirá abajo/)).toBeTruthy()
    await waitFor(() => expect(srv.getPagoCandidatos).toHaveBeenCalledWith('local-a', '310100000905'))
    expect(await screen.findByText('¿Es este el pago? (1)')).toBeTruthy()   // la recarga después de confirmar los trae
  })
  it('211 ronda 3 · si no se pueden leer los egresos parecidos, se dice (al cargar y en el «Listo»)', async () => {
    srv.getPagoCandidatos.mockImplementation(async () => ({ ok: false, error: 'No se pudieron leer los egresos de Caja parecidos.' }) as never)
    render(<InvCruceFe rol="owner" />)
    expect((await screen.findByRole('alert')).textContent).toBe('No se pudieron leer los egresos de Caja parecidos.')
    fireEvent.click(screen.getByRole('button', { name: 'Es de servicios' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }))
    expect(await screen.findByText(/quedaron como servicio sin recepción\. No se pudieron leer los egresos de Caja parecidos\. Recargá/)).toBeTruthy()
    srv.getPagoCandidatos.mockImplementation(async () => ({ ok: true, data: H.candidatos }) as never)
  })
  it('211 ronda 3 · «Deshacer: no era este pago» sobre la factura unida por «Sí»: owner con confirmación y nota; el manager no lo ve', async () => {
    H.conc = conc({ comprobantes: [fe({ id: 'su1', estado: 'servicio_sin_recepcion', pago_via: 'grupo', pago_estado: 'aprobado', servicio: true }),
                                   fe({ id: 'su2', consecutivo: '00000000000000000005', estado: 'conciliada', pago_via: 'grupo', pago_estado: 'aprobado' })] })
    H.candidatos = { rol: 'owner', facturas: [], unidos: [{ id: 'su1', movimiento: 'mov-9', fecha: '2026-11-24', monto: 20000, en: null, rol: 'owner' }] }
    const { unmount } = render(<InvCruceFe rol="owner" />)
    const boton = await screen.findByRole('button', { name: 'Deshacer: no era este pago' })
    expect(screen.getAllByRole('button', { name: 'Deshacer: no era este pago' }).length).toBe(1)   // solo la unida por «Sí»
    window.prompt = vi.fn(() => '  ')
    fireEvent.click(boton)
    expect(srv.deshacerPagoCandidato).not.toHaveBeenCalled()
    expect(await screen.findByText('Para deshacer hace falta una nota.')).toBeTruthy()
    window.prompt = vi.fn(() => 'Era de otra cosa')
    fireEvent.click(boton)
    expect(vi.mocked(window.confirm).mock.calls.at(-1)?.[0]).toMatch(/La factura vuelve a «por banco» y el egreso vuelve a aparecer/)
    await waitFor(() => expect(srv.deshacerPagoCandidato).toHaveBeenCalledWith('su1', 'Era de otra cosa'))
    unmount()
    H.conc = conc({ rol: 'manager', comprobantes: (H.conc as Conciliacion).comprobantes })
    render(<InvCruceFe rol="manager" />)
    await screen.findAllByText(/en grupo/)
    expect(screen.queryByRole('button', { name: 'Deshacer: no era este pago' })).toBeNull()
  })
  it('211 ronda 3 · egreso de OTRO proveedor: se marca y el «Sí» pide una segunda confirmación', async () => {
    H.servicios = { rol: 'owner', emisores: [emisor({ estado: 'confirmado', decision_id: 'dec-1', pago: 'banco', cuenta: 'servicios' })] }
    H.candidatos = { rol: 'owner', unidos: [], facturas: [{ id: 'fs1', location_id: 'local-a', emisor_cedula: '310100000905', emisor_nombre: 'Proveedor de agua de prueba',
      consecutivo: null, fecha_emision: '2026-11-20', moneda: 'CRC', total: 20000, esperado: 20000, proveedor_emisor: 'Proveedor de prueba 1',
      candidatos: [{ movimiento: 'mov-1', fecha: '2026-11-24', monto: 20000, diferencia: 0, dias: 4, tipo: 'egreso_operativo', proveedor: 'Proveedor de prueba 2', proveedor_distinto: true, descripcion: null }] }] }
    render(<InvCruceFe rol="owner" />)
    expect((await screen.findByText(/⚠ otro proveedor \(no Proveedor de prueba 1\)/))).toBeTruthy()
    window.confirm = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false)
    fireEvent.click(screen.getByRole('button', { name: 'Sí, es este pago' }))
    expect(vi.mocked(window.confirm).mock.calls[0][0]).toMatch(/este egreso es de «Proveedor de prueba 2», no de «Proveedor de prueba 1»/)
    expect(vi.mocked(window.confirm).mock.calls[1][0]).toMatch(/¿Seguro\? El egreso es de otro proveedor/)
    expect(srv.decidirPagoCandidato).not.toHaveBeenCalled()
    window.confirm = vi.fn(() => true)
    fireEvent.click(screen.getByRole('button', { name: 'Sí, es este pago' }))
    expect(vi.mocked(window.confirm)).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(srv.decidirPagoCandidato).toHaveBeenCalledWith('fs1', 'mov-1', true))
  })
  it('error de la base (42501): lo dice, sin inventar números', async () => {
    H.error = 'No tenés permiso para esto (o ese local no es tuyo).'
    render(<InvCruceFe rol="cajero" />)
    expect(await screen.findByText('No tenés permiso para esto (o ese local no es tuyo).')).toBeTruthy()
    expect(screen.queryByText('Conciliadas')).toBeNull()
  })

  // ── 212: notas de crédito por referencia ──────────────────────────────────────────────────────────────────────
  const notasConc = () => conc({ comprobantes: [
    fe({ id: 'f2', consecutivo: '00000000000000000002', clave_fin: '0000000002', estado: 'conciliada', total: 30000, esperado: 20000,
         nc_efecto: 'devolucion', notas: [{ id: 'n2', tipo: 'nota_credito', total: 10000, efecto: 'devolucion', origen: 'auto', descontado: false, clave_fin: '0000000102' }] }),
    fe({ id: 'n2', tipo: 'nota_credito', clave_fin: '0000000102', estado: 'nota_credito', total: 10000, esperado: null, factura_id: 'f2',
         nc_vinculo: 'unida', nc_efecto: 'devolucion', nc_origen: 'auto',
         factura_ref: { id: 'f2', clave_fin: '0000000002', consecutivo: '00000000000000000002', emisor_nombre: 'Proveedor de prueba 4' } }),
    fe({ id: 'n7', tipo: 'nota_credito', clave_fin: '0000000108', estado: 'nota_sin_factura', total: 5000, esperado: null,
         nc_vinculo: 'sin_factura', motivo: 'nota sin su factura: pasaron 15 días o el número no es clave ni consecutivo' }),
    fe({ id: 'n3', tipo: 'nota_credito', clave_fin: '0000000104', estado: 'para_revisar', total: 12000, esperado: null, nc_vinculo: 'unida',
         nc_efecto: 'por_decidir', motivo: '¿Qué corrige? Lo decide el dueño o el contador',
         factura_ref: { id: 'f2', clave_fin: '0000000002', consecutivo: '00000000000000000002', emisor_nombre: 'Proveedor de prueba 4' } }),
  ], recepciones: [] })
  it('212 · la factura dice sus notas y el total a pagar; la nota, qué factura corrige', async () => {
    H.conc = notasConc()
    render(<InvCruceFe rol="owner" />)
    expect(await screen.findByText('Tiene 1 nota de crédito: devolución · ₡10.000 · Total a pagar ₡20.000')).toBeTruthy()
    expect(screen.getAllByText('Corrige la factura …0002 de Proveedor de prueba 4: devolución').length).toBeGreaterThan(0)
    expect(screen.getByRole('option', { name: 'Notas por resolver (2)' })).toBeTruthy()
  })
  it('212 · owner: «Notas por resolver»: unir a una factura del mismo emisor, «No tenemos esa factura» y «¿Qué corrige?», con nota obligatoria', async () => {
    H.conc = notasConc()
    render(<InvCruceFe rol="owner" />)
    const bloque = await waitFor(() => { const b = document.querySelector('[data-bloque="notas-por-resolver"]') as HTMLElement; expect(b).toBeTruthy(); return b })
    expect(within(bloque).getByText('Notas por resolver (2)')).toBeTruthy()
    const n7 = bloque.querySelector('[data-nota="n7"]') as HTMLElement
    fireEvent.change(within(n7).getByLabelText(/¿De qué factura es la nota/), { target: { value: 'f2' } })
    await waitFor(() => expect(api.decidirNota).toHaveBeenCalledWith('n7', 'unir', { factura: 'f2', texto: 'servicio sin entrega física' }))
    window.prompt = vi.fn(() => 'x')
    fireEvent.click(within(n7).getByRole('button', { name: 'No tenemos esa factura' }))
    expect(await screen.findByText('Hace falta una nota de al menos 3 letras.')).toBeTruthy()
    expect(api.decidirNota).toHaveBeenCalledTimes(1)
    window.prompt = vi.fn(() => 'El proveedor nunca la mandó')
    const n3 = bloque.querySelector('[data-nota="n3"]') as HTMLElement
    fireEvent.change(within(n3).getByLabelText(/¿Qué corrige la nota/), { target: { value: 'ajuste_precio' } })
    await waitFor(() => expect(api.decidirNota).toHaveBeenCalledWith('n3', 'efecto', { efecto: 'ajuste_precio', texto: 'El proveedor nunca la mandó' }))
    fireEvent.click(within(n3).getByRole('button', { name: 'Deshacer' }))
    await waitFor(() => expect(api.deshacerNota).toHaveBeenCalledWith('n3', 'El proveedor nunca la mandó'))
  })
  it('212 · manager: ve las notas por resolver SIN botones («Lo resuelve el dueño o el contador») ni «Deshacer»', async () => {
    H.conc = { ...notasConc(), rol: 'manager' }
    render(<InvCruceFe rol="manager" />)
    const bloque = await waitFor(() => { const b = document.querySelector('[data-bloque="notas-por-resolver"]') as HTMLElement; expect(b).toBeTruthy(); return b })
    expect(within(bloque).getAllByText('Lo resuelve el dueño o el contador.').length).toBe(2)
    expect(within(bloque).queryByRole('button')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Deshacer' })).toBeNull()
  })
  // ── 225 (ítem 40): registro de saldos a favor ──
  const det = (o: Partial<SaldoDetectado> = {}): SaldoDetectado => ({
    factura_id: 'f2', nota_id: 'n2', notas: ['n2'], location_id: 'local-a', emisor_nombre: 'Proveedor de prueba 4', consecutivo: '2',
    clave_fin: '0000000002', nota_clave_fin: '0000000102', moneda: 'CRC', monto: 4000, origen: 'nc_posterior', estado: 'por_abrir', ...o })
  const caja = (o: Partial<SaldoEnCaja> = {}): SaldoEnCaja => ({
    id: 'cr1', factura_id: 'f3', nota_id: 'n3', location_id: 'local-a', proveedor: 'Proveedor de prueba 5', origen: 'nc_posterior',
    monto: 3000, aplicado: 0, saldo: 3000, aplicaciones: 0, nota_clave_fin: '0000000103', factura_clave_fin: '0000000003',
    cerrado_motivo: null, cerrado_nota: null, revisar_motivo: null, ...o })
  it('225 · «te debe» → «Pasar a Caja» (confirma) y «Ya lo descontaron» marca CADA nota de la fila (307)', async () => {
    H.saldos = { detectados: [det(), det({ factura_id: 'f4', nota_id: 'n4b', notas: ['n4a', 'n4b'], origen: 'dif_pago', monto: 1000 })], en_caja: [] }
    render(<InvCruceFe rol="contador" />)
    expect(await screen.findAllByText(/te debe/)).toHaveLength(2)
    expect(screen.getByText('₡4.000')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: 'Pasar a Caja' })[0])
    await waitFor(() => expect(api.abrirSaldo).toHaveBeenCalledWith('n2', 'f2', null))
    // dif_pago: pide por qué (D-B2)
    fireEvent.click(screen.getAllByRole('button', { name: 'Pasar a Caja' })[1])
    await waitFor(() => expect(api.abrirSaldo).toHaveBeenCalledWith('n4b', 'f4', 'servicio sin entrega física'))
    fireEvent.click(screen.getAllByRole('button', { name: 'Ya lo descontaron' })[1])
    await waitFor(() => expect(api.decidirNota).toHaveBeenCalledTimes(2))
    expect(api.decidirNota).toHaveBeenCalledWith('n4a', 'efecto', { descontado: true, texto: 'servicio sin entrega física' })
    expect(api.decidirNota).toHaveBeenCalledWith('n4b', 'efecto', { descontado: true, texto: 'servicio sin entrega física' })
  })
  it('225 · «Pasar a Caja» cancelado no llama a la base; lo que no se puede abrir dice por qué y no tiene el botón', async () => {
    window.confirm = vi.fn(() => false)
    H.saldos = { detectados: [det(), det({ factura_id: 'f5', nota_id: 'n5', notas: ['n5'], estado: 'falta_decidir', monto: 500 })], en_caja: [] }
    render(<InvCruceFe rol="owner" />)
    expect(await screen.findAllByText(/te debe/)).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: 'Pasar a Caja' })).toHaveLength(1)
    expect(screen.getByText(/Primero decidí qué corrige la nota/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Pasar a Caja' }))
    expect(api.abrirSaldo).not.toHaveBeenCalled()
  })
  it('225 · «En Caja»: queda, ya lo descontaron, devolvió, deshacer solo sin aplicado, reabrir lo cerrado', async () => {
    H.saldos = { detectados: [], en_caja: [caja(), caja({ id: 'cr2', aplicado: 1000, saldo: 2000, aplicaciones: 1 }),
                                           caja({ id: 'cr3', saldo: 0, cerrado_motivo: 'descontado', cerrado_nota: 'lo rebajó' })] }
    const { container } = render(<InvCruceFe rol="owner" />)
    expect(await screen.findByText('En Caja')).toBeTruthy()
    const f1 = container.querySelector('[data-en-caja="cr1"]') as HTMLElement
    const f2 = container.querySelector('[data-en-caja="cr2"]') as HTMLElement
    const f3 = container.querySelector('[data-en-caja="cr3"]') as HTMLElement
    expect(within(f1).getByRole('button', { name: 'Deshacer' })).toBeTruthy()
    expect(within(f2).queryByRole('button', { name: 'Deshacer' })).toBeNull()       // ya se aplicó algo: no se deshace
    expect(f2.textContent).toContain('aplicado ₡1.000')
    expect(within(f3).queryByRole('button', { name: 'Ya lo descontaron' })).toBeNull()
    expect(f3.textContent).toContain('ya lo descontaron')
    fireEvent.click(within(f2).getByRole('button', { name: 'Ya lo descontaron' }))
    await waitFor(() => expect(api.cerrarSaldo).toHaveBeenCalledWith('cr2', 'descontado', 'servicio sin entrega física'))
    fireEvent.click(within(f1).getByRole('button', { name: 'Devolvió la plata' }))
    await waitFor(() => expect(api.cerrarSaldo).toHaveBeenCalledWith('cr1', 'devolvio', 'servicio sin entrega física'))
    fireEvent.click(within(f3).getByRole('button', { name: 'Reabrir' }))
    await waitFor(() => expect(api.reabrirSaldo).toHaveBeenCalledWith('cr3', 'servicio sin entrega física'))
  })
  it('225 ronda 3 (345) · un saldo «a revisar» lo dice y «Sigue valiendo» confirma con nota; uno normal no tiene el botón', async () => {
    H.saldos = { detectados: [], en_caja: [caja(), caja({ id: 'cr4', revisar_motivo: 'pago_borrado' }), caja({ id: 'cr5', revisar_motivo: 'pago_cambio' }),
                                           caja({ id: 'cr6', revisar_motivo: 'vinculo_cambio' })] }
    const { container } = render(<InvCruceFe rol="contador" />)
    expect(await screen.findByText('En Caja')).toBeTruthy()
    const f1 = container.querySelector('[data-en-caja="cr1"]') as HTMLElement
    const f4 = container.querySelector('[data-en-caja="cr4"]') as HTMLElement
    const f5 = container.querySelector('[data-en-caja="cr5"]') as HTMLElement
    expect(within(f1).queryByRole('button', { name: 'Sigue valiendo' })).toBeNull()
    expect(f1.querySelector('[data-revisar]')).toBeNull()
    expect(f4.textContent).toContain('el pago de la factura se borró')
    expect(f5.textContent).toContain('el pago de la factura cambió')
    expect((container.querySelector('[data-en-caja="cr6"]') as HTMLElement).textContent).toContain('cambió la nota, la factura o su pago en el cruce')
    expect(f4.textContent).toContain('No se aplica en Caja hasta confirmarlo')
    window.prompt = vi.fn(() => '  ')
    fireEvent.click(within(f4).getByRole('button', { name: 'Sigue valiendo' }))
    expect(api.confirmarSaldo).not.toHaveBeenCalled()
    window.prompt = vi.fn(() => 'el pago se cargó otra vez igual')
    fireEvent.click(within(f4).getByRole('button', { name: 'Sigue valiendo' }))
    await waitFor(() => expect(api.confirmarSaldo).toHaveBeenCalledWith('cr4', 'el pago se cargó otra vez igual'))
  })
  it('212 ronda 2 · 225 · el manager NO ve «Saldos a favor» ni los pide a la base (decisión del dueño, 1-dic)', async () => {
    H.saldos = { detectados: [det()], en_caja: [caja()] }
    api.getSaldosRegistro.mockClear()
    const { unmount } = render(<InvCruceFe rol="manager" />)
    expect(await screen.findByText('Conciliadas')).toBeTruthy()
    await waitFor(() => expect(api.getConciliacion).toHaveBeenCalled())
    expect(api.getSaldosRegistro).not.toHaveBeenCalled()
    expect(screen.queryByText('Saldos a favor')).toBeNull()
    expect(screen.queryByText(/te debe/)).toBeNull()
    unmount()
    // aunque le llegaran datos, la tarjeta no se dibuja para el manager (ni para el cajero)
    for (const rol of ['manager', 'cajero']) {
      const r = render(<SaldosAFavor registro={H.saldos} rol={rol} ocupado={false} correr={vi.fn()} setAviso={vi.fn()} />)
      expect(r.container.querySelector('[data-bloque="saldos-a-favor"]'), rol).toBeNull()
      r.unmount()
    }
    const r = render(<SaldosAFavor registro={H.saldos} rol="owner" ocupado={false} correr={vi.fn()} setAviso={vi.fn()} />)
    expect(r.container.querySelector('[data-bloque="saldos-a-favor"]')).not.toBeNull()
  })
})
