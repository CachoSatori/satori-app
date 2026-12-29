// @vitest-environment happy-dom
// Mig 337 · «Consumo» y «Stock» con la regla: lo medido, «Se gasta al comprar» y «No tocaba» no se mezclan; nada de eso marca parcial;
// un «no se cuenta» nunca muestra 0. Datos e ids ficticios.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const H = vi.hoisted(() => ({ consumoLeer: vi.fn(), stockLeer: vi.fn() }))
vi.mock('../../../shared/api/invConsumo', () => ({ consumoLeer: H.consumoLeer }))
vi.mock('../../../shared/api/invLlegadas', () => ({ sincronizarLlegadas: async () => ({ ok: true, data: { cambios: 0 } }) }))
vi.mock('../../../shared/api/invConteo', () => ({
  stockLeer: H.stockLeer, misEmpleados: async () => ({ ok: true, data: [] }), fechasConEnvios: async () => ({ ok: true, data: [] }), lugaresLeer: async () => ({ ok: true, data: [] }), conteoRevision: async () => ({ ok: true, data: [] }),
  conteoAprobar: vi.fn(), conteoConfirmarFuera: vi.fn(), conteoPedirReconteo: vi.fn(), envioAprobadoPrevio: vi.fn(), lineasDeEnvio: vi.fn(), movimientosFlujo: vi.fn(), productosPorId: vi.fn(),
}))
vi.mock('../../../shared/api/invCierre', () => ({ cierreEstado: async () => ({ ok: false, falta: true, error: '' }) }))
vi.mock('../../../shared/api/invCompartidos', () => ({ compartidosLeer: vi.fn() }))
vi.mock('../../../shared/api/invConteoExport', () => ({ conteosExportLeer: vi.fn() }))
vi.mock('../../../shared/api/invSinContar', () => ({ sinContarLeer: vi.fn() }))
import { ConsumoArea } from './ConsumoArea'
import { InvRevisionConteos } from './InvRevisionConteos'
import { parsearConsumo } from './consumoLogica'
import { parsearStock } from './revisionLogica'

const fecha = (f: string) => ({ fecha: f, lugares: 2, sirven: 2 })
const RESP = {
  local: 'l', area: 'cocina', desde: '2026-12-28', hasta: '2027-01-04', dias: 7,
  cobertura: { productos: 1, con_total_desde: 1, con_total_hasta: 1, con_consumo: 1, negativos: 0, sin_costo: 0, parcial: false }, se_gasto_crc: 36000,
  fechas: ['2027-01-04', '2027-01-01', '2026-12-28', '2026-12-01'].map(fecha),
  productos: [{ producto_id: 'at', nombre: 'Atún ficticio', unidad: 'kg', habia: 5, entro: 3, quedo: 4, se_gasto: 4, colones: 36000, costo: 9000, motivo: 'ok' }],
  se_gasta_al_comprar: { productos: 3, comprado_crc: 15000, cambio_crc: 2700, cambio_sin_dato: 0, compartidos: { productos: 1, comprado_crc: 800, cambio_crc: null }, detalle: [
    { producto_id: 'ce', nombre: 'Cebolla ficticia', unidad: 'kg', comprado: 6, comprado_crc: 12000, cambio: null, ajuste: null, llego_por_foto: 1, llego_sin_confirmar: 0 },
    { producto_id: 'pe', nombre: 'Perejil ficticio', unidad: 'kg', comprado: 1, comprado_crc: 3000, cambio: 'dejo', ajuste: 2, ajuste_crc: 2700 },
    { producto_id: 'fr', nombre: 'Fruta ficticia', unidad: 'kg', comprado: 1, comprado_crc: 800, cambio: null, compartido: true }] },
  no_tocaba: { productos: 1, comprado_crc: 4000, compartidos: { productos: 0, comprado_crc: null }, detalle: [
    { producto_id: 'sa', nombre: 'Salsa ficticia', unidad: 'l', habia: null, quedo: null, comprado: 2, comprado_crc: 4000, no_tocaba_desde: true, no_tocaba_hasta: true }] },
}
const abrir = (x: Record<string, unknown> = {}) => { H.consumoLeer.mockResolvedValue({ ok: true, data: parsearConsumo({ ...RESP, ...x }) }); render(<ConsumoArea local="l" area="cocina" />) }
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('Consumo con la regla', () => {
  it('«Se gastó (contado)» queda con lo medido; «Se gasta al comprar» va en su renglón, con lo que cambió aparte', async () => {
    abrir()
    expect((await screen.findByTestId('consumo-totales')).textContent).toMatch(/^Se gastó \(contado\) ₡ 36/)
    const g = screen.getByTestId('consumo-se-gasta')
    expect(g.textContent).toMatch(/^Se gasta al comprar ₡ 15.000 · 3 productos/)
    expect(g.textContent).toMatch(/Es compra, no conteo: no está sumado en «Se gastó»/)
    expect(within(g).getByTestId('consumo-cambio').textContent).toMatch(/^Aparte, \+₡ 2.700/)
    expect(within(g).getByTestId('consumo-se-gasta-compartidos').textContent).toMatch(/₡ 800 en 1 producto, fuera de este total/)
    expect(within(g).getByTestId('gasta-ce').textContent).toMatch(/compró 6 kg · llegada por la foto/)
    expect(within(g).getByTestId('gasta-pe').textContent).toMatch(/dejó de contarse en este período: el 28-dic había 2/)
    expect(within(screen.getByRole('table')).queryByText(/Cebolla|Salsa/)).toBeNull()
  })
  it('si no se sabe cuánta plata era lo que había, dice que pasa solo por el cambio de regla', async () => {
    abrir({ se_gasta_al_comprar: { ...RESP.se_gasta_al_comprar, cambio_sin_dato: 54 } })
    expect((await screen.findByTestId('consumo-cambio-sin-dato')).textContent).toMatch(/^54 productos cambiaron de regla en este período.*No es un error: pasa solo en el período del cambio/)
  })
  it('nada de eso es PARCIAL ni «Sin contar», y la cobertura habla de lo que tocaba', async () => {
    abrir()
    expect((await screen.findByTestId('consumo-cobertura')).textContent).toBe('Conteo: 1 de 1 productos que tocaba contar, con los dos conteos')
    expect(screen.queryByText(/PARCIAL/)).toBeNull()
    expect(screen.queryByTestId('consumo-falta-contar-hasta')).toBeNull()
  })
  it('«No tocaba» va plegado, dice que no falta nada y lleva al mes', async () => {
    abrir(); const u = userEvent.setup()
    const n = await screen.findByTestId('consumo-no-tocaba')
    expect(n.querySelector('details')?.open).toBe(false)
    expect(n.textContent).toMatch(/No tocaba contar 1 producto · se compraron ₡ 4.000/)
    expect(n.textContent).toMatch(/No falta nada/)
    await u.click(within(n).getByRole('button', { name: 'Ver el mes: del martes 1 de diciembre al viernes 1 de enero' }))
    expect(H.consumoLeer).toHaveBeenLastCalledWith('l', 'cocina', '2026-12-01', '2027-01-01')
  })
  it('sin dos días 1 contados no ofrece el mes: dice cuándo', async () => {
    abrir({ fechas: ['2027-01-04', '2027-01-01', '2026-12-28'].map(fecha) })
    const n = await screen.findByTestId('consumo-no-tocaba')
    expect(within(n).queryByRole('button')).toBeNull()
    expect(n.textContent).toMatch(/El próximo es el lunes 1 de febrero/)
  })
  it('sin reglas, la pantalla es la de siempre', async () => {
    abrir({ se_gasta_al_comprar: undefined, no_tocaba: undefined })
    expect((await screen.findByTestId('consumo-totales')).textContent).toMatch(/^Se gastó ₡ 36/)
    expect(screen.queryByTestId('consumo-se-gasta')).toBeNull()
    expect(screen.queryByTestId('consumo-no-tocaba')).toBeNull()
    expect(screen.getByTestId('consumo-cobertura').textContent).toBe('Conteo: 1 de 1 productos con los dos conteos')
  })
})

describe('Stock con la regla', () => {
  it('«no se cuenta» es «—» y lo explica; un mensual dice de cuándo es', async () => {
    H.stockLeer.mockResolvedValue({ ok: true, data: parsearStock({ local: 'l', area: 'barra', fecha: '2027-01-12', ultima_ancla: '2027-01-11', productos: [
      { producto_id: 'ce', nombre: 'Cebolla ficticia', unidad: 'kg', ancla: null, conteo: null, flujos: 0, stock: null, sin_total: true, frecuencia: 'nunca', no_se_cuenta: true },
      { producto_id: 'sa', nombre: 'Salsa ficticia', unidad: 'l', ancla: '2027-01-01', conteo: 6, flujos: 2, stock: 8, frecuencia: 'mensual' }] }) })
    const u = userEvent.setup()
    render(<InvRevisionConteos local="l" rol="owner" usuario="" />)
    await u.click(screen.getByRole('button', { name: 'Stock' }))
    const ce = within(await screen.findByTestId('stock-ce'))
    expect(ce.getByTestId('stock-valor').textContent).toBe('—')
    expect(ce.getByText('no se cuenta')).toBeTruthy()
    expect(screen.getByTestId('stock-ce').textContent).not.toMatch(/0/)
    expect(screen.getByTestId('stock-no-se-cuentan').textContent).toMatch(/\(1\).*No quiere decir que haya 0/)
    expect(within(screen.getByTestId('stock-sa')).getByTestId('stock-mensual').textContent).toBe('una vez al mes: contado el 1-ene')
    expect(screen.getByTestId('stock-mensuales').textContent).toMatch(/todavía no está restado/)
  })
})
