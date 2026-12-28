// @vitest-environment happy-dom
// Inventario → 🔗 Cruce de compras (compras F2, mig 207): qué ve y qué puede hacer cada rol. Owner: todo, corrige la
// ficha y enciende los avisos del manager. Contador: decide, reclasifica, ficha solo para leer. Manager: decide en su
// local, no reclasifica, y los avisos le llegan solo si el owner los encendió. «Para revisar» nunca elige solo: la
// persona toca «Es esta recepción». Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { ComprobanteCruce, Conciliacion, RecepcionCruce } from '../../shared/fe/cruce'

const H = vi.hoisted(() => ({ conc: null as unknown, error: null as string | null, servicios: null as unknown, candidatos: { rol: 'owner', facturas: [] } as unknown,
  saldos: [] as unknown[], gemelas: [] as unknown[], metodo: 'manual' }))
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
const X = vi.hoisted(() => ({ exactas: new Map() as Map<string, unknown> | null, app: new Set<string>(), soltadas: new Map<string, unknown>(), errorUnir: null as string | null }))   // 300
const api = vi.hoisted(() => ({
  getCruceAlDia: vi.fn(async () => (H.error ? { ok: false, error: H.error }
    : { ok: true, data: { conc: H.conc, exactas: X.exactas, app: X.app, soltadas: X.soltadas, errorUnir: X.errorUnir } })),
  getPagosConFacturas: vi.fn(async (movs: string[]) => new Map(movs.map(m => [m, { crc: 8000, usd: null, comprobantes: [m.replace('mu', 'u')] }]))),
  getPagosSinUnir: vi.fn(async (): Promise<unknown> => []),   // 308
  deshacerPagoGrupo: vi.fn(async () => ({ ok: true, data: { resultado: 'deshecho' } })),
  getExactasLocales: vi.fn(async () => ({ ok: true, data: [{ location_id: 'local-a', exactas_solas: false }] })),
  setExactasSolas: vi.fn(async () => ({ ok: true, data: null })),
  resolverCruce: vi.fn(async () => ({ ok: true, data: { resultado: 'elegida', metodo: H.metodo } })),
  // 226: gemelas (D-G21-1)
  getGemelas: vi.fn(async () => ({ ok: true, data: H.gemelas })),
  cruzarGemelas: vi.fn(async () => ({ ok: true, data: { resultado: 'elegidas' } })),
  deshacerCruce: vi.fn(async () => ({ ok: true, data: {} })),
  reclasificar: vi.fn(async () => ({ ok: true, data: {} })),
  getConfigCompras: vi.fn(async () => ({ ok: true, data: [] })),
  getVinculosEmisor: vi.fn(async () => ({ ok: true, data: [] })),
  getAvisosLocales: vi.fn(async () => ({ ok: true, data: [] })),
  guardarConfigCompras: vi.fn(async () => ({ ok: true, data: null })),
  vincularEmisor: vi.fn(async () => ({ ok: true, data: null })),
  setAvisosManager: vi.fn(async () => ({ ok: true, data: null })),
  // 212
  getSaldosAFavor: vi.fn(async () => ({ ok: true, data: H.saldos })),
  decidirNota: vi.fn(async () => ({ ok: true, data: { resultado: 'ok' } })),
  deshacerNota: vi.fn(async () => ({ ok: true, data: { resultado: 'deshecho' } })),
  // 231: emisores sin proveedor (solo el owner la pide)
  getEmisoresSinDestino: vi.fn(async () => ({ ok: true, data: [{ cedula: '310100023104', nombre: 'Emisor ficticio 231', razon_social: null,
    n_fe: 2, ultima: null, sugerencia: 'alta', sugerido_supplier_id: null }] })),
  altaProveedorDesdeFe: vi.fn(async () => ({ ok: true, data: {} })),
  marcarNoEsProveedor: vi.fn(async () => ({ ok: true, data: {} })),
  getEmisoresNoProveedor: vi.fn(async () => ({ ok: true, data: [] })),
  quitarNoEsProveedor: vi.fn(async () => ({ ok: true, data: {} })),
}))
vi.mock('../../shared/api/feCruce', () => api)
vi.mock('../../shared/api/feServicios', () => srv)
const cc = vi.hoisted(() => ({ getSaldosProveedores: vi.fn(), getEstadoDeCuenta: vi.fn(),
  getServicios: vi.fn(async (...args: unknown[]) => { void args; return { ok: true, data: { corte: null, hoy: null, marcados: [], sin_cuenta: [], por_banco_sin_marca: [] } } }) }))
vi.mock('../../shared/api/cuentaCorriente', () => cc)
vi.mock('../../shared/api/cash', () => ({ getSuppliers: vi.fn(async () => [{ id: 'sup-1', name: 'Proveedor de prueba 1', is_active: true }]) }))
vi.mock('../../shared/api/locales', () => ({ getLocalesCorreo: vi.fn(async () => [{ id: 'local-a', name: 'Local A' }, { id: 'local-b', name: 'Local B' }]) }))
// 288: después de «Deshacer», ¿quedó en «Facturas sueltas»?
const sueltas = vi.hoisted(() => ({ getEstadoSuelta: vi.fn(async (...args: unknown[]) => { void args; return ({ ok: true, data: { suelta: true, caso: 'sin_foto', pospuesta_hasta: null } }) as unknown } ) }))
vi.mock('../../shared/api/feSueltas', () => sueltas)
// 308: proveedores que se pagan sin factura física (null = no se pudo leer)
const marcas = vi.hoisted(() => ({ m: new Map() as Map<string, number> | null }))
vi.mock('../proveedores/sinFacturaFisica', () => ({ leerMarcasSinPapel: vi.fn(async () => marcas.m) }))

import InvCruceFe from './InvCruceFe'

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
  estado: 'falta_fe_vencida', dias: 20, dias_limite: 15, historicas_posibles: 0, historica: null, clave_ignorada: false, clave_parecida: null, exacta_de: null, proveedor_leido: null, cedula_base: o.cedula ?? null, cedula_leida_distinta: false, ...o,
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
beforeEach(() => { H.gemelas = []; H.metodo = 'manual'; H.saldos = []; H.conc = conc(); H.error = null; H.servicios = { rol: 'owner', emisores: [emisor()] }; H.candidatos = { rol: 'owner', facturas: [], unidos: [] }; window.confirm = vi.fn(() => true); window.prompt = vi.fn(() => 'servicio sin entrega física') })
afterEach(() => vi.clearAllMocks())

describe('InvCruceFe', () => {
  it('288: «Deshacer» en el Cruce dice si la factura volvió a «Facturas sueltas» y olvida el número del Inicio', async () => {
    localStorage.setItem('satori-fe-sueltas-resumen:usuario-x', JSON.stringify({ en: Date.now(), datos: { total: 0 } }))
    localStorage.setItem('otra-cosa', '1')
    render(<InvCruceFe rol="owner" />)
    const tarjeta = (await screen.findAllByText(/Proveedor de prueba 4 · fact 1\b/))[0].closest('[data-comprobante]') as HTMLElement
    fireEvent.click(within(tarjeta).getByRole('button', { name: 'Deshacer' }))
    await waitFor(() => expect(api.deshacerCruce).toHaveBeenCalledWith('c1'))
    expect(await screen.findByText('Listo: volvió al cruce automático. Volvió a «🧾 Facturas sueltas» (Sin foto, 3 días o más).')).toBeTruthy()
    expect(sueltas.getEstadoSuelta).toHaveBeenCalledWith('c1')
    expect(localStorage.getItem('satori-fe-sueltas-resumen:usuario-x')).toBeNull()
    expect(localStorage.getItem('otra-cosa')).toBe('1')
  })
  it('288: si no queda suelta, o no se puede saber, el aviso de siempre (el deshacer no se pierde)', async () => {
    sueltas.getEstadoSuelta.mockResolvedValueOnce({ ok: true, data: { suelta: false, caso: null, pospuesta_hasta: null } })
    render(<InvCruceFe rol="owner" />)
    let tarjeta = (await screen.findAllByText(/Proveedor de prueba 4 · fact 1\b/))[0].closest('[data-comprobante]') as HTMLElement
    fireEvent.click(within(tarjeta).getByRole('button', { name: 'Deshacer' }))
    expect(await screen.findByText('Listo: volvió al cruce automático.')).toBeTruthy()
    sueltas.getEstadoSuelta.mockResolvedValueOnce({ ok: false, error: 'No tenés permiso' })
    tarjeta = (await screen.findAllByText(/Proveedor de prueba 4 · fact 1\b/))[0].closest('[data-comprobante]') as HTMLElement
    fireEvent.click(within(tarjeta).getByRole('button', { name: 'Deshacer' }))
    await waitFor(() => expect(api.deshacerCruce).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('Listo: volvió al cruce automático.')).toBeTruthy()
  })
  it('recepción sin FE: muestra el nombre que trae (el del proveedor del pago) y marca, sin ruido, la cédula leída distinta', async () => {
    H.conc = conc({ recepciones: [rec({ document_id: 'dx', estado: 'falta_fe', dias: 1, proveedor: 'Proveedor de prueba 1', cedula_leida_distinta: true }),
                                  rec({ document_id: 'dy', estado: 'falta_fe', dias: 2, proveedor: 'Proveedor de prueba 2' })] })
    render(<InvCruceFe rol="owner" />)
    await screen.findByText('Recepciones de la Bandeja sin factura electrónica')
    const marcas = document.querySelectorAll('[data-cedula-leida-distinta]')
    expect(marcas).toHaveLength(1)
    expect(marcas[0].closest('td')?.textContent).toMatch(/^Proveedor de prueba 1La foto leyó otra cédula: revisar$/)
  })
  it('owner: números, avisos, «Para decidir» con las recepciones posibles; elegir llama a la base con esa recepción', async () => {
    render(<InvCruceFe rol="owner" />)
    await screen.findAllByText(/Proveedor de prueba 4 · fact 8/)
    const tarjeta = document.querySelector('div[data-comprobante="c8"]') as HTMLElement
    expect(within(tarjeta).getByText(/2 recepciones posibles/)).toBeTruthy()
    const avisos = document.querySelector('[data-bloque="avisos"]') as HTMLElement
    expect(within(avisos).getByText(/Falta la FE/)).toBeTruthy()
    expect(within(avisos).queryByText(/fact 12/)).toBeNull()   // 27-dic: la que no tiene foto sale una sola vez, en su bloque
    fireEvent.click(within(tarjeta).getAllByRole('button', { name: 'Es esta recepción' })[1])
    await waitFor(() => expect(api.resolverCruce).toHaveBeenCalledWith('c8', 'elegir', 'd8b', 0))
    expect(await screen.findByText('Listo: quedó cruzada a mano.')).toBeTruthy()
    expect(api.getCruceAlDia).toHaveBeenCalledTimes(2)   // vuelve a leer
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
  it('273: la cruzada por el monto del pago dice «por monto del pago» en la tabla; la que cruzó por la foto, no; la candidata por el pago, también', async () => {
    H.conc = conc({ comprobantes: [
      fe({ id: 'c30', consecutivo: '00000000000000000030', estado: 'conciliada', metodo: 'cedula_total_fecha', document_id: 'd30', indice: 0, monto_fuente: 'pago' }),
      fe({ id: 'c31', consecutivo: '00000000000000000031', estado: 'conciliada', metodo: 'cedula_total_fecha', document_id: 'd31', indice: 0, monto_fuente: 'foto' }),
      fe({ id: 'c32', consecutivo: '00000000000000000032', estado: 'conciliada', metodo: 'cedula_total_fecha', document_id: 'd32', indice: 0, monto_fuente: 'pago', revisar_foto: true }),
      fe({ id: 'c8', estado: 'para_revisar', motivo: '2 recepciones posibles (o una que calza con otra factura): elegí cuál', candidatos: [
        { document_id: 'd8a', indice: 0, total: 8000, fecha: '2026-11-25', diferencia: 0, exacta: false, clave_parecida: false, por_pago: true },
        { document_id: 'd8b', indice: 0, total: 8000, fecha: '2026-11-26', diferencia: 0, exacta: false, clave_parecida: false }] }),
    ] })
    render(<InvCruceFe rol="owner" />)
    await screen.findAllByText(/fact 30/)
    const f30 = document.querySelector('tr[data-comprobante="c30"]') as HTMLElement
    const f31 = document.querySelector('tr[data-comprobante="c31"]') as HTMLElement
    expect(f30.textContent).toMatch(/· por monto del pago/)
    expect(f31.textContent).not.toMatch(/por monto del pago/)
    // ronda 2: la foto trae un total legible que no calza → «por monto del pago · revisar foto»; la que no, sin «revisar foto»
    const f32 = document.querySelector('tr[data-comprobante="c32"]') as HTMLElement
    expect(f32.textContent).toMatch(/· por monto del pago · revisar foto/)
    expect(f30.textContent).not.toMatch(/revisar foto/)
    const t8 = document.querySelector('div[data-comprobante="c8"]') as HTMLElement
    expect(within(t8).getAllByText(/· por monto del pago/)).toHaveLength(1)
  })
  // PASE-226 §9 (dueño 5-dic, opción b): lo nuevo de PANTALLA solo con el interruptor solo-owner prendido.
  const exactaC20 = () => conc({ comprobantes: [
    fe({ id: 'c20', consecutivo: '00000000000000000020', estado: 'exacta_por_confirmar', metodo: 'exacta', document_id: 'd20', indice: 0,
         candidatos: [{ document_id: 'd20', indice: 0, total: 8000, fecha: '2026-11-25', diferencia: 0, exacta: true, clave_parecida: false }] }),
  ] })
  it('226 (interruptor prendido, owner): el toque sobre la exacta dice que quedó «exacta» (lo decide la base)', async () => {
    H.metodo = 'exacta'
    H.conc = exactaC20()
    render(<InvCruceFe rol="owner" verNuevo226 />)
    await screen.findAllByText(/fact 20/)
    fireEvent.click(within(document.querySelector('div[data-comprobante="c20"]') as HTMLElement).getByRole('button', { name: 'Es esta recepción' }))
    expect(await screen.findByText('Listo: quedó cruzada (exacta, con tu toque).')).toBeTruthy()
  })
  it.each([
    ['owner', false], ['contador', false], ['manager', false],
    // el prop solo no alcanza: fuera del owner, el interruptor no existe
    ['contador', true], ['manager', true],
  ] as const)('226 (interruptor apagado) %s (prop %s): el toque sobre la exacta dice lo de hoy, «a mano»', async (rol, prop) => {
    H.metodo = 'exacta'
    H.conc = exactaC20()
    render(<InvCruceFe rol={rol} verNuevo226={prop} />)
    await screen.findAllByText(/fact 20/)
    fireEvent.click(within(document.querySelector('div[data-comprobante="c20"]') as HTMLElement).getByRole('button', { name: 'Es esta recepción' }))
    expect(await screen.findByText('Listo: quedó cruzada a mano.')).toBeTruthy()
    expect(screen.queryByText(/exacta, con tu toque/)).toBeNull()
  })
  const cargarGemelas = () => {
    const cand = (d: string, exacta: boolean) => ({ document_id: d, indice: 0, total: 3000, fecha: '2026-11-20', diferencia: 0, exacta, clave_parecida: false })
    H.conc = conc({ comprobantes: [
      fe({ id: 'ga', consecutivo: '00000000000000000031', fecha_emision: '2026-11-20', total: 3000, esperado: 3000, estado: 'para_revisar',
           motivo: '2 recepciones posibles (o una que calza con otra factura): elegí cuál', candidatos: [cand('pga', true), cand('pgb', false)] }),
      fe({ id: 'gb', consecutivo: '00000000000000000032', fecha_emision: '2026-11-25', total: 3000, esperado: 3000, estado: 'para_revisar',
           motivo: '2 recepciones posibles (o una que calza con otra factura): elegí cuál', candidatos: [cand('pgb', true), cand('pga', false)] }),
    ] })
    H.gemelas = [{ a: 'ga', documento_a: 'pga', indice_a: 0, b: 'gb', documento_b: 'pgb', indice_b: 0 }]
  }
  it.each([
    ['owner', false], ['contador', false], ['manager', false], ['contador', true], ['manager', true],
  ] as const)('226 (interruptor apagado) %s (prop %s): sin «Pedido repetido»; las dos recepciones con «Es esta recepción», como hoy', async (rol, prop) => {
    cargarGemelas()
    render(<InvCruceFe rol={rol} verNuevo226={prop} />)
    await screen.findAllByText(/fact 31/)
    const ta = document.querySelector('div[data-comprobante="ga"]') as HTMLElement
    const tb = document.querySelector('div[data-comprobante="gb"]') as HTMLElement
    expect(document.querySelector('[data-gemelas]')).toBeNull()
    expect(screen.queryByText(/Pedido repetido/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Cruzar las dos' })).toBeNull()
    expect(screen.queryByText(/va con «Cruzar las dos»/)).toBeNull()
    expect(within(ta).getAllByRole('button', { name: 'Es esta recepción' })).toHaveLength(2)
    expect(within(tb).getAllByRole('button', { name: 'Es esta recepción' })).toHaveLength(2)
    expect(api.getGemelas).not.toHaveBeenCalled()
  })
  it('226 (D-G21-1, interruptor prendido, owner): gemelas → «Pedido repetido» y «Cruzar las dos» en las dos tarjetas; su recepción exacta no se elige sola', async () => {
    cargarGemelas()
    render(<InvCruceFe rol="owner" verNuevo226 />)
    await screen.findAllByText(/fact 31/)
    const ta = document.querySelector('div[data-comprobante="ga"]') as HTMLElement
    const tb = document.querySelector('div[data-comprobante="gb"]') as HTMLElement
    expect(within(ta).getByText(/Pedido repetido: es igual a Proveedor de prueba 4 · fact 32 del 2026-11-25/)).toBeTruthy()
    expect(within(tb).getByText(/Pedido repetido: es igual a Proveedor de prueba 4 · fact 31/)).toBeTruthy()
    // la exacta propia va con «Cruzar las dos» (sin botón suelto); la otra recepción sí se puede elegir a mano
    expect(within(ta).getAllByRole('button', { name: 'Es esta recepción' })).toHaveLength(1)
    expect(within(ta).getByText(/va con «Cruzar las dos»/)).toBeTruthy()
    fireEvent.click(within(ta).getByRole('button', { name: 'Cruzar las dos' }))
    expect(vi.mocked(window.confirm).mock.calls.at(-1)?.[0]).toMatch(/se cruzan las dos juntas o ninguna/)
    await waitFor(() => expect(api.cruzarGemelas).toHaveBeenCalledWith(H.gemelas[0]))
    expect(await screen.findByText('Listo: las dos quedaron cruzadas (pedido repetido).')).toBeTruthy()
    expect(api.resolverCruce).not.toHaveBeenCalled()
  })
  it('226: sin la lista de gemelas (error), la pantalla sigue sin el bloque', async () => {
    api.getGemelas.mockImplementationOnce(async () => ({ ok: false, error: 'x' }) as never)
    render(<InvCruceFe rol="owner" verNuevo226 />)
    await screen.findAllByText(/fact 8/)
    expect(document.querySelector('[data-gemelas]')).toBeNull()
  })
  it.each(['owner', 'contador', 'manager'])('226 (I10, para todos, interruptor apagado) %s: «Elegir una recepción sin FE…» no ofrece las de otro emisor ni de otra moneda; la sin cédula sí', async rol => {
    H.conc = conc({ recepciones: [
      rec({ document_id: 'd13' }),
      rec({ document_id: 'dOtro', cedula: '310100000999', proveedor: 'Proveedor de prueba 9' }),
      rec({ document_id: 'dUsd', cedula: '310100000904', moneda: 'USD', proveedor: 'Proveedor de prueba USD' }),
      rec({ document_id: 'dMismo', cedula: '310100000904', proveedor: 'Proveedor de prueba 4b' }),
    ] })
    render(<InvCruceFe rol={rol} />)
    fireEvent.click(await screen.findByRole('button', { name: /^Resolver Pr/ }))
    const sel = await screen.findByLabelText(/Elegir recepción para Proveedor de prueba 4 · fact 12/)
    const valores = within(sel as HTMLElement).getAllByRole('option').map(o => (o as HTMLOptionElement).value).filter(Boolean)
    expect(valores).toEqual(['d13|0', 'dMismo|0'])
  })
  it.each(['owner', 'contador', 'manager'])('226 (I10, para todos, interruptor apagado) %s: el rechazo de la base se ve tal cual', async rol => {
    H.conc = exactaC20()
    api.resolverCruce.mockImplementationOnce(async () => ({ ok: false, error: 'Esa recepción es de otro proveedor (otra cédula): no se une a esta factura' }) as never)
    render(<InvCruceFe rol={rol} />)
    await screen.findAllByText(/fact 20/)
    fireEvent.click(within(document.querySelector('div[data-comprobante="c20"]') as HTMLElement).getByRole('button', { name: 'Es esta recepción' }))
    expect(await screen.findByText(/Esa recepción es de otro proveedor \(otra cédula\)/)).toBeTruthy()
  })
  it('descartar pide nota: vacía → no llama; con nota → «descartar» con la nota', async () => {
    window.prompt = vi.fn(() => '   ')
    render(<InvCruceFe rol="manager" />)
    await screen.findAllByText(/fact 12/)
    const t = document.querySelector('div[data-comprobante="c11"]') as HTMLElement
    fireEvent.click(within(t).getByRole('button', { name: /^Resolver/ }))
    fireEvent.click(within(t).getByRole('button', { name: 'Descartar…' }))
    expect(await screen.findByText('Para descartar hace falta una nota.')).toBeTruthy()
    expect(api.resolverCruce).not.toHaveBeenCalled()
    window.prompt = vi.fn(() => 'servicio sin entrega física')
    fireEvent.click(within(t).getByRole('button', { name: 'Descartar…' }))
    await waitFor(() => expect(api.resolverCruce).toHaveBeenCalledWith('c11', 'descartar', null, 0, 'servicio sin entrega física'))
  })
  it('FE sin recepción y sin candidatas: se puede elegir una recepción sin FE del mismo local', async () => {
    render(<InvCruceFe rol="contador" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Resolver Proveedor de prueba 4 · fact 12' }))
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
  it('231 · «Emisores sin proveedor»: el owner la ve (y la pide); contador y manager no', async () => {
    H.conc = conc({})
    render(<InvCruceFe rol="owner" />)
    expect(await screen.findByText('Emisores sin proveedor (1)')).toBeTruthy()
    cleanup()
    api.getEmisoresSinDestino.mockClear()
    for (const rol of ['contador', 'manager']) {
      H.conc = conc({ rol })
      render(<InvCruceFe rol={rol} />)
      await screen.findAllByText(/fact 1\b/)
      expect(screen.queryByText(/Emisores sin proveedor/)).toBeNull()
      cleanup()
    }
    expect(api.getEmisoresSinDestino).not.toHaveBeenCalled()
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
  // Hallazgo 372 de Grok (G-026), decisión del dueño 6-dic: el saldo de la 216 cuenta mal (approved_at nulo → -infinity).
  // Ni la tarjeta «Saldos a favor» ni el aviso «Pagada con NC posterior» vuelven a la pantalla hasta la cuenta corriente.
  const SALDO_FICTICIO = { factura_id: 'f2', location_id: 'local-a', emisor_nombre: 'Proveedor de prueba 4', consecutivo: '2', clave_fin: '0000000002',
                           moneda: 'CRC', saldo: 4000, nota_id: 'n2', nota_clave_fin: '0000000102' }
  const conNcPosterior = (o: Partial<Conciliacion> = {}) => conc({ comprobantes: [
    fe({ id: 'c11', consecutivo: '00000000000000000012', estado: 'fe_sin_recepcion', total: 1500, esperado: 1500 }),
    fe({ id: 'c30', consecutivo: '00000000000000000030', estado: 'conciliada', metodo: 'clave', document_id: 'd30', indice: 0,
         pagada_con_nc_posterior: true, saldo_a_favor: 4000, esperado: 6000 }),
  ], ...o })
  it('hallazgo 372 · ni la tarjeta «Saldos a favor» ni el aviso «Pagada con NC posterior» se dibujan, para ningún rol', async () => {
    H.saldos = [SALDO_FICTICIO]
    for (const rol of ['owner', 'contador', 'manager']) {
      // el manager con los avisos encendidos en su local: antes le llegaba el aviso
      H.conc = conNcPosterior({ rol, avisos_locales: rol === 'manager' ? ['local-a'] : ['*'] })
      const { unmount, container } = render(<InvCruceFe rol={rol} />)
      const avisos = await waitFor(() => { const b = container.querySelector('[data-bloque="avisos"]') as HTMLElement; expect(b, rol).toBeTruthy(); return b })
      expect(within(avisos).getByText(/Falta la FE/), rol).toBeTruthy()   // el bloque sigue, sin el aviso retirado
      expect(within(container).queryByText(/NC posterior/), rol).toBeNull()
      expect(container.querySelector('[data-bloque="saldos-a-favor"]'), rol).toBeNull()
      expect(within(container).queryByText('Saldos a favor'), rol).toBeNull()
      expect(within(container).queryByText(/te debe/), rol).toBeNull()
      expect(within(container).queryByRole('button', { name: 'Ya lo descontaron' }), rol).toBeNull()
      unmount()
    }
    // ni se pide a la base: el número de la 216 no llega a la pantalla por ningún lado
    expect(api.getSaldosAFavor).not.toHaveBeenCalled()
  })
  it('hallazgo 372 · si lo único era la NC posterior, no queda un bloque «Avisos» vacío', async () => {
    H.conc = conc({ comprobantes: [fe({ id: 'c30', estado: 'conciliada', metodo: 'clave', document_id: 'd30', indice: 0, pagada_con_nc_posterior: true })],
                    recepciones: [] })
    const { container } = render(<InvCruceFe rol="owner" />)
    expect(await screen.findByText('Conciliadas')).toBeTruthy()
    expect(container.querySelector('[data-bloque="avisos"]')).toBeNull()
    expect(screen.queryByText(/NC posterior/)).toBeNull()
  })
  it('cuenta corriente PR 2 · en el lugar de la tarjeta vieja: owner y contador ven la entrada; manager y cajero no', async () => {
    for (const [rol, ve] of [['owner', true], ['contador', true], ['manager', false], ['cajero', false]] as const) {
      H.conc = conNcPosterior({ rol, avisos_locales: rol === 'owner' || rol === 'contador' ? ['*'] : ['local-a'] })
      const { unmount, container } = render(<InvCruceFe rol={rol} />)
      await within(container).findByText('Conciliadas')
      // la línea vieja «se están rehaciendo» ya no está para nadie
      expect(container.querySelector('[data-bloque="saldos-rehaciendo"]'), rol).toBeNull()
      const entrada = container.querySelector('[data-entrada="cuenta-corriente"]')
      if (ve) expect(entrada?.textContent, rol).toContain('Proveedores que nos deben')
      else {
        expect(entrada, rol).toBeNull()
        expect(within(container).queryByText(/nos deben|saldos a favor/i), rol).toBeNull()
      }
      unmount()
    }
    // cerrada no lee la base (el cruce no paga la cuenta en cada carga)
    expect(cc.getSaldosProveedores).not.toHaveBeenCalled()
  })

  describe('300 · las exactas se unen solas', () => {
    afterEach(() => { X.exactas = new Map(); X.app = new Set(); X.soltadas = new Map(); X.errorUnir = null })
    it('dice que la unió la app; «No era este pago» la separa con aviso previo', async () => {
      H.conc = conc({ comprobantes: [fe({ id: 'g1', estado: 'espera_recepcion', pago_via: 'grupo', pago_movimiento: 'm1', pago_estado: 'pendiente' }),
                                     fe({ id: 'g2', consecutivo: '00000000000000000005', estado: 'espera_recepcion', pago_via: 'grupo', pago_movimiento: 'm2', pago_estado: 'pendiente' })] })
      X.app = new Set(['m1'])
      render(<InvCruceFe rol="manager" />)
      expect(await screen.findByText('pendiente · la unió la app')).toBeTruthy()
      expect(screen.getByText('en grupo (pendiente)')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'No era este pago' }))   // uno solo: el de la app
      await waitFor(() => expect(api.deshacerPagoGrupo).toHaveBeenCalledWith('m1', expect.any(String)))
    })
    it('«Pagos por revisar»: el repetido ya pagado y el que soltó la app', async () => {
      H.conc = conc({ comprobantes: [fe({ id: 'g1', estado: 'espera_recepcion', pago_via: 'grupo', pago_movimiento: 'm1' })] })
      X.exactas = new Map([['m2', { movimiento: 'm2', comprobante: 'g1', moneda: 'CRC', monto: 5000, esperado: 5000, dias: 0, fecha_pago: '2026-12-09', fecha_fe: null, tipo: 'ya_unida', n_pagos: 2,
                                    otro: { fecha: '2026-12-08', monto: 5000, moneda: 'CRC', pagado: true } }]])
      X.soltadas = new Map([['m3', { movimiento: 'm3', comprobante: 'g1', motivo: 'pago_cambio', moneda: 'CRC', monto: 1, esperado: 1, pagado: true }]])
      render(<InvCruceFe rol="contador" />)
      const b = (await screen.findByText('Pagos por revisar')).closest('[data-bloque]')!
      expect(b.textContent).toContain('Ya hay otro pago (₡5.000, del 8/12, ya pagado) unido')
      expect(b.textContent).toContain('le cambiaron el proveedor o el local')
    })
    it('si la app no pudo unir, lo dice', async () => {
      X.errorUnir = 'sin respuesta'
      render(<InvCruceFe rol="contador" />)
      expect(await screen.findByText(/no pudo unir sola los pagos con su factura \(sin respuesta\)/)).toBeTruthy()
    })
    it('interruptor por local: sin fila = prendido; solo el owner lo ve', async () => {
      const { unmount } = render(<InvCruceFe rol="owner" />)
      expect((await screen.findByLabelText('Unir solos los pagos exactos de Local A') as HTMLInputElement).checked).toBe(false)
      const b = screen.getByLabelText('Unir solos los pagos exactos de Local B') as HTMLInputElement
      expect(b.checked).toBe(true)
      fireEvent.click(b)
      await waitFor(() => expect(api.setExactasSolas).toHaveBeenCalledWith('local-b', false))
      unmount()
      render(<InvCruceFe rol="contador" />)
      await screen.findByText('Facturas electrónicas')
      expect(screen.queryByLabelText(/Unir solos/)).toBeNull()
    })
  })

  // 27-dic: con la forma de prod (solo cantidades): 93 «FE sin recepción», 48 con su pago unido y 45 sin foto ni pago; y 47 en
  // espera sin foto ni pago, 23 con más de 14 días, entre ellas las cinco del 3-dic que motivaron el cambio
  describe('sin foto: se pregunta solo por lo que tampoco tiene pago', () => {
    const forma = () => [
      ...Array.from({ length: 48 }, (_, i) => fe({ id: `u${i}`, consecutivo: `${1000 + i}`, estado: 'fe_sin_recepcion', emisor_cedula: '900000001', emisor_nombre: 'Verdulería ficticia',
        pago_via: 'grupo', pago_movimiento: `mu${i}`, pago_estado: i % 3 ? 'aprobado' : 'pendiente' })),
      ...Array.from({ length: 24 }, (_, i) => fe({ id: `f${i}`, consecutivo: `${2000 + i}`, estado: 'fe_sin_recepcion', emisor_cedula: '900000002', emisor_nombre: 'Ferretería ficticia',
        supplier_id: 'sup-fer', fecha_emision: `2026-11-${String(3 + i).padStart(2, '0')}` })),   // de 31 a 54 días
      // en espera: 5 del 3-dic (24 días), 18 de 15 días, 24 de 14 o menos, y 6 que ya tienen su pago (no cuentan)
      ...Array.from({ length: 24 }, (_, i) => fe({ id: `n${i}`, consecutivo: `${5000 + i}`, fecha_emision: `2026-12-${13 + i % 14}` })),
      ...Array.from({ length: 18 }, (_, i) => fe({ id: `q${i}`, consecutivo: `${6000 + i}`, fecha_emision: '2026-12-12' })),
      ...Array.from({ length: 5 }, (_, i) => fe({ id: `v${i}`, consecutivo: `${3000 + i}`, emisor_cedula: '900000001', emisor_nombre: 'Verdulería ficticia', fecha_emision: '2026-12-03' })),
      ...Array.from({ length: 6 }, (_, i) => fe({ id: `p${i}`, consecutivo: `${7000 + i}`, fecha_emision: '2026-12-02', pago_via: 'grupo', pago_movimiento: `mp${i}`, pago_estado: 'pendiente' })),
      ...Array.from({ length: 21 }, (_, i) => fe({ id: `o${i}`, consecutivo: `${4000 + i}`, estado: 'fe_sin_recepcion', emisor_cedula: `90000001${i % 7}`, emisor_nombre: `Otro ficticio ${i % 7}` })),
    ]
    const bloque = () => document.querySelector('[data-bloque="sin-foto-ni-pago"]') as HTMLElement
    const kpi = (t: string) => screen.getByText(t, { selector: '.vt-kpi-label' }).parentElement?.querySelector('.vt-kpi-val')?.textContent
    afterEach(() => { X.exactas = new Map(); marcas.m = new Map() })

    it.each(['owner', 'contador', 'manager'])('%s: 93 pasa a 45, cada una una sola vez; las otras 48 se encuentran como «Con pago unido»', async rol => {
      H.conc = conc({ hoy: '2026-12-27', rol, avisos_locales: rol === 'manager' ? [] : ['*'], comprobantes: forma(), recepciones: [] })
      render(<InvCruceFe rol={rol} />)
      await screen.findByText(/45 facturas sin foto ni pago hace más de 30 días/)   // el título dice el plazo
      expect(kpi('Sin foto ni pago, vencidas')).toBe('45')
      const ids = [...document.querySelectorAll('div[data-comprobante]')].map(x => x.getAttribute('data-comprobante'))
      expect(ids).toHaveLength(45)
      expect(new Set(ids).size).toBe(45)
      expect(ids.some(i => i?.startsWith('u'))).toBe(false)
      expect(document.querySelector('[data-bloque="avisos"]')).toBeNull()
      expect(screen.queryByText('Para decidir')).toBeNull()
      // la lista larga de un proveedor no tapa a los demás: va última
      expect([...bloque().querySelectorAll('[data-emisor]')].at(-1)?.getAttribute('data-emisor')).toBe('900000002')
      // va antes que todo lo demás de la pantalla
      expect(bloque().compareDocumentPosition(screen.getByText('Facturas electrónicas')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Ver con pago unido' }))
      const filas = [...document.querySelectorAll('tr[data-comprobante]')]
      expect(filas).toHaveLength(48)
      expect(filas.every(f => f.textContent?.includes('Con pago unido · sin foto'))).toBe(true)
      expect(document.querySelector('[data-pago-distinto]')).toBeNull()   // los 48 pagos dan el monto
      // el filtro «FE sin recepción» deja solo las que faltan
      fireEvent.change(screen.getByLabelText('Filtrar por estado'), { target: { value: 'fe_sin_recepcion' } })
      expect(document.querySelectorAll('tr[data-comprobante]')).toHaveLength(45)
    })
    it.each(['contador', 'manager'])('%s: las que siguen en espera se cuentan y se ven, la más vieja primero: las cinco del 3-dic no se pierden', async rol => {
      H.conc = conc({ hoy: '2026-12-27', rol, comprobantes: forma(), recepciones: [] })
      render(<InvCruceFe rol={rol} />)
      const renglon = await waitFor(() => { const e = bloque()?.querySelector('[data-renglon="en-espera"]'); expect(e).toBeTruthy(); return e as HTMLElement })
      expect(renglon.textContent).toContain('Todavía en plazo, sin foto ni pago: 47 · 23 con más de 14 días')
      fireEvent.click(within(renglon).getByRole('button', { name: 'Ver las 47' }))
      const filas = [...renglon.querySelectorAll('[data-comprobante]')]
      expect(filas).toHaveLength(47)
      expect(filas.slice(0, 5).map(f => f.getAttribute('data-comprobante'))).toEqual(['v0', 'v1', 'v2', 'v3', 'v4'])
      expect(filas[0].textContent).toMatch(/Verdulería ficticia.*2026-12-03.*24 días/)
      expect(renglon.style.color).toBe('')   // no son una alarma
    })
    it('si no hay ninguna vencida, las que están en espera se dicen igual, sin el cartel rojo', async () => {
      H.conc = conc({ hoy: '2026-12-27', comprobantes: [fe({ id: 'v0', fecha_emision: '2026-12-03' })], recepciones: [] })
      render(<InvCruceFe rol="contador" />)
      expect(await screen.findByText(/sin foto ni pago: 1/)).toBeTruthy()
      expect(bloque().textContent).not.toContain('¿llegó el producto?')
      expect(bloque().style.border).not.toContain('laca')
    })
    it.each([true, false])('celular=%s: en el celular el bloque va antes que los números; en la compu, después', async celular => {
      const antes = window.matchMedia
      window.matchMedia = vi.fn(() => ({ matches: celular, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as never
      render(<InvCruceFe rol="contador" />)
      const kpis = (await screen.findByText('Conciliadas')).closest('.vt-kpi-grid') as HTMLElement
      expect(!!(bloque().compareDocumentPosition(kpis) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(celular)
      window.matchMedia = antes
    })
    it('«Ver con pago unido» dice si el pago no da el monto, o que no pudo compararlo', async () => {
      const u = [fe({ id: 'u1', estado: 'fe_sin_recepcion', pago_via: 'grupo', pago_movimiento: 'mu1', pago_estado: 'aprobado', esperado: 9000 })]
      H.conc = conc({ comprobantes: u, recepciones: [] })
      const { unmount } = render(<InvCruceFe rol="contador" />)
      expect(await screen.findByText('⚠ el pago es de ₡8.000 y la factura es de ₡9.000')).toBeTruthy()
      expect(api.getPagosConFacturas).toHaveBeenCalledWith(['mu1'])
      unmount()
      api.getPagosConFacturas.mockResolvedValueOnce(null as never)
      render(<InvCruceFe rol="contador" />)
      expect(await screen.findByText('no se pudo comparar con el monto del pago')).toBeTruthy()
    })
    describe('proveedor marcado «se paga sin factura física» (308)', () => {
      const renglon = () => document.querySelector('[data-sin-papel="sup-fer"]') as HTMLElement
      const montar = async (rol: string, dias: number, pagos: unknown) => {
        marcas.m = new Map([['sup-fer', dias]]); api.getPagosSinUnir.mockResolvedValue(pagos)
        H.conc = conc({ hoy: '2026-12-27', rol, comprobantes: forma(), recepciones: [] })
        render(<MemoryRouter><InvCruceFe rol={rol} /></MemoryRouter>)
        await screen.findByText(/21 facturas sin foto ni pago hace más de 30 días: ¿llegó el producto\?/)
        await waitFor(() => expect(renglon().textContent).not.toContain('Leyendo'))
      }
      const pago = (fecha: string, o = {}) => ({ supplier_id: 'sup-fer', location_id: 'local-a', fecha, estado: 'aprobado', moneda: 'CRC', monto: 100000, ...o })
      afterEach(() => { api.getPagosSinUnir.mockResolvedValue([]) })
      // de 31 a 54 días: con 30 pasaron todas; con 45, diez; con 60, ninguna
      it.each([['owner', 30, 24], ['contador', 45, 10], ['manager', 60, 0]] as const)('%s, plazo %i: 45 baja a 21 y las 24 quedan en UN renglón, con cantidad y total, arriba de las otras; pasaron %i', async (rol, dias, vencidas) => {
        await montar(rol, dias, [])
        expect(kpi('Sin foto ni pago, vencidas')).toBe('21'); expect(bloque().textContent).not.toContain('Ferretería')
        expect(document.querySelectorAll('[data-sin-papel]')).toHaveLength(1)
        expect(renglon().textContent).toContain('Ferretería ficticia · 24 facturas sin pago unido · ₡192.000')
        expect(renglon().dataset.tono).toBe(vencidas ? 'rojo' : 'gris')
        expect(renglon().textContent).toContain(vencidas ? `${vencidas} pasaron el plazo de ${dias} días. Vencido ₡${vencidas * 8}.000 · pagos sin unir ₡0. ⚠ No hay ningún pago desde entonces.` : 'Todavía en plazo (60 días).')
        expect(renglon().compareDocumentPosition(bloque()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        fireEvent.click(within(renglon()).getByRole('button', { name: 'Ver las de Ferretería ficticia' }))
        expect(renglon().querySelectorAll('[data-comprobante]')).toHaveLength(24)
        // solo se ven: ni ahí ni en la lista de abajo hay cómo sacarlas sin un pago
        expect(within(renglon()).getAllByRole('button').map(b => b.textContent)).toEqual(['Ocultar'])
        fireEvent.change(screen.getByLabelText('Filtrar por estado'), { target: { value: '__sin_papel' } })
        const filas = [...document.querySelectorAll<HTMLElement>('tr[data-comprobante]')]
        expect(filas).toHaveLength(24)
        for (const f of filas) expect(within(f).queryByRole('button', { name: /Opciones|Descartar|Resolver/ })).toBeNull()
        expect(filas.filter(f => f.textContent?.includes('sin pago unido, pasado su plazo'))).toHaveLength(vencidas)
        fireEvent.change(screen.getByLabelText('Filtrar por estado'), { target: { value: 'fe_sin_recepcion' } })
        expect(document.querySelectorAll('tr[data-comprobante]')).toHaveLength(21)
      })
      it('con pagos sin unir posteriores a todas: ámbar, dice cuántos y nunca que estén pagadas', async () => {
        await montar('contador', 30, [pago('2026-12-01'), pago('2026-12-15'), pago('2026-12-20', { estado: 'pendiente' })])
        expect(renglon().dataset.tono).toBe('ambar')
        expect(renglon().querySelector('[data-sumas]')!.textContent).toBe('Vencido ₡192.000 · pagos sin unir ₡200.000. ')
        expect(renglon().textContent).toContain('Hay 2 pagos sin unir a sus facturas.'); expect(renglon().textContent).toContain('La app no sabe cuáles cubren')
        expect(renglon().textContent).not.toMatch(/pagadas|ningún pago|alcanzan/)
        expect(screen.getByRole('link', { name: 'Caja → Pendientes' }).getAttribute('href')).toBe('/caja?vista=pendientes')
        expect(api.getPagosSinUnir).toHaveBeenCalledWith(expect.arrayContaining(['sup-fer']), '2026-11-03', expect.any(Set))
      })
      it('pagos chicos no bajan el rojo: dice las dos sumas y que no alcanzan', async () => {
        await montar('contador', 30, [pago('2026-12-01', { monto: 1 }), pago('2026-12-15', { monto: 3647 })])   // 1,9 % de lo vencido
        expect(renglon().dataset.tono).toBe('rojo')
        expect(renglon().textContent).toContain('Vencido ₡192.000 · pagos sin unir ₡3.648. ⚠ No alcanzan para todo lo vencido. Hay 2 pagos sin unir')
      })
      it('un pago de ₡80 contra facturas de ₡150 y ₡80: rojo, las dos sumas y ningún conteo (cubre una de las dos)', async () => {
        marcas.m = new Map([['sup-fer', 30]]); api.getPagosSinUnir.mockResolvedValue([pago('2026-12-01', { monto: 80 })])
        H.conc = conc({ hoy: '2026-12-27', recepciones: [], comprobantes: [['a', 3, 150], ['b', 4, 80]].map(([id, d, esperado]) =>
          fe({ id: `${id}`, estado: 'fe_sin_recepcion', supplier_id: 'sup-fer', fecha_emision: `2026-11-0${d}`, esperado: Number(esperado) })) })
        render(<MemoryRouter><InvCruceFe rol="contador" /></MemoryRouter>)
        await waitFor(() => expect(renglon()?.dataset.tono).toBe('rojo'))
        expect(renglon().textContent).toContain('Vencido ₡230 · pagos sin unir ₡80. ⚠ No alcanzan para todo lo vencido. Hay 1 pago sin unir a sus facturas.')
        expect(renglon().textContent).not.toMatch(/ninguna|\d+ de las/)
      })
      it('si alguna es posterior al último pago, sigue en rojo', async () => {
        await montar('contador', 30, [pago('2026-11-10')])
        expect(renglon().dataset.tono).toBe('rojo')
        expect(renglon().textContent).toContain('No alcanzan para todo lo vencido. Hay 1 pago sin unir a sus facturas.')
      })
      it('si los pagos del proveedor no se leyeron: rojo y lo dice, sin afirmar que no hubo', async () => {
        await montar('contador', 30, null)
        expect(renglon().dataset.tono).toBe('rojo'); expect(renglon().textContent).toContain('No se pudieron leer los pagos a este proveedor')
        expect(renglon().textContent).not.toContain('ningún pago')
      })
      it('si la marca no se pudo leer: no se esconde ninguna y lo dice', async () => {
        marcas.m = null
        H.conc = conc({ hoy: '2026-12-27', comprobantes: forma(), recepciones: [] })
        render(<InvCruceFe rol="contador" />)
        expect(await screen.findByText(/No se pudo leer qué proveedores se pagan sin factura física/)).toBeTruthy()
        expect(screen.getByText(/45 facturas sin foto ni pago/)).toBeTruthy(); expect(renglon()).toBeNull()
      })
      it('sin ninguna marca, la pantalla queda como estaba y no se piden pagos', async () => {
        api.getPagosSinUnir.mockClear(); H.conc = conc({ hoy: '2026-12-27', comprobantes: forma(), recepciones: [] })
        render(<InvCruceFe rol="contador" />)
        await screen.findByText(/45 facturas sin foto ni pago/)
        expect([document.querySelector('[data-bloque="sin-papel"]'), document.querySelector('[data-bloque="marcas-sin-leer"]')]).toEqual([null, null])
        expect(api.getPagosSinUnir).not.toHaveBeenCalled()
      })
    })
    it('si los pagos no se pudieron leer: no se esconde ninguna y lo dice', async () => {
      X.exactas = null
      H.conc = conc({ comprobantes: forma(), recepciones: [] })
      render(<InvCruceFe rol="contador" />)
      expect(await screen.findByText(/No se pudieron leer los pagos unidos/)).toBeTruthy()
      expect(bloque().querySelectorAll('div[data-comprobante]')).toHaveLength(93)
      expect(kpi('Sin foto, vencidas')).toBe('93')
      expect(bloque().textContent).toContain('Todavía en plazo, sin foto: 53')   // tampoco se apartan acá
      expect(screen.queryByRole('button', { name: 'Ver con pago unido' })).toBeNull()
    })
    it('un pago rechazado no saca a la factura de lo pendiente, y se ve por qué', async () => {
      H.conc = conc({ comprobantes: [fe({ id: 'r1', estado: 'fe_sin_recepcion', pago_via: 'grupo', pago_movimiento: 'mr', pago_estado: 'rechazado' })], recepciones: [] })
      render(<InvCruceFe rol="contador" />)
      await screen.findByText(/1 factura sin foto ni pago hace más de 30 días/)
      expect(bloque().textContent).toContain('pago unido: rechazado')
    })
    it('a una con pago unido se le puede seguir poniendo la foto o descartarla, desde la lista', async () => {
      H.conc = conc({ comprobantes: [fe({ id: 'u1', estado: 'fe_sin_recepcion', pago_via: 'grupo', pago_movimiento: 'm1', pago_estado: 'aprobado' })] })
      render(<InvCruceFe rol="contador" />)
      fireEvent.click(await screen.findByRole('button', { name: /^Opciones/ }))
      fireEvent.change(screen.getByLabelText(/^Elegir recepción para/), { target: { value: 'd13|0' } })
      await waitFor(() => expect(api.resolverCruce).toHaveBeenCalledWith('u1', 'elegir', 'd13', 0))
      expect(screen.getByRole('button', { name: 'Descartar…' })).toBeTruthy()
    })
  })
})
