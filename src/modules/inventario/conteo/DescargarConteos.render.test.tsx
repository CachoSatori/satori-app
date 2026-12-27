// @vitest-environment happy-dom
// «Ver conteos» → «Descargar para el contador»: el contador ve los botones, el personal no; por defecto no se pide el
// historial importado; el CSV sale con su nombre. Datos e ids ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const H = vi.hoisted(() => ({
  conteoAprobar: vi.fn(), conteoConfirmarFuera: vi.fn(), conteoPedirReconteo: vi.fn(), conteoRevision: vi.fn(), envioAprobadoPrevio: vi.fn(),
  fechasConEnvios: vi.fn(), lineasDeEnvio: vi.fn(), lugaresLeer: vi.fn(), misEmpleados: vi.fn(), movimientosFlujo: vi.fn(),
  productosPorId: vi.fn(), stockLeer: vi.fn(),
}))
const X = vi.hoisted(() => ({ conteosExportLeer: vi.fn() }))
const H_CONSUMO = vi.hoisted(() => vi.fn())
// 307: por defecto, una base sin el cierre del jefe (nada cambia en estas pruebas)
vi.mock('../../../shared/api/invCierre', () => ({ cierreEstado: async () => ({ ok: false, falta: true, error: '' }), cierreReabrir: vi.fn(), cierreCorreo: vi.fn() }))
vi.mock('../../../shared/api/invCompartidos', () => ({ compartidosLeer: vi.fn(async () => ({ ok: true, data: [] })), compartirProducto: vi.fn() }))   // 304
vi.mock('../../../shared/api/invConteo', () => H)
vi.mock('../../../shared/api/recetarioVinculos', () => ({ leerCandidatos: vi.fn(), ligarVenta: vi.fn() }))
vi.mock('../../../shared/api/invFuera', () => { const no = async () => ({ ok: false, falta: true, error: '' }); return { fueraCosto: no, fueraAparato: (_c: string, local: string, areas: string[]) => ({ modo: 'aparato', local, areas, leer: no, anotar: no, anular: no, comidaNueva: no }) } })   // base sin la 326: no se ofrece nada
vi.mock('../../../shared/api/invConteoExport', () => X)
vi.mock('../../../shared/api/invConsumo', () => ({ consumoLeer: H_CONSUMO, consumoProductoLeer: H_CONSUMO }))   // 291: la vista «Consumo» (su prueba: ConsumoArea.render)
vi.mock('../../../shared/api/invSinContar', () => ({ sinContarLeer: async () => ({ ok: false, error: 'sin datos' }) }))   // su prueba: SinContar.render
import { InvRevisionConteos } from './InvRevisionConteos'
import { DescargarConteos } from './DescargarConteos'
import { subsDeRol } from './conteoLogica'

const ok = <T,>(data: T) => ({ ok: true, data })
beforeEach(() => {
  H.lugaresLeer.mockResolvedValue(ok([{ id: 'L1', nombre: 'Estante A', orden: 1, productos: [] }]))
  H.fechasConEnvios.mockResolvedValue(ok([]))
  H.conteoRevision.mockResolvedValue(ok([]))
  H.misEmpleados.mockResolvedValue(ok([]))
  X.conteosExportLeer.mockResolvedValue(ok({
    envios: [{ id: 'e1', area: 'barra', fecha: '2026-12-14', lugar: 'Estante A', lugarOrden: 1, tipo: 'completo', estado: 'vigente',
      origen: 'app', conto: 'Ana F.', desde: 'sesión', aprobadoPor: null, aprobadoEn: null, reconteo: false }],
    lineas: [{ envio_id: 'e1', producto_id: 'p1', cantidad: 2, cerradas: 2, fraccion: 0 }],
    productos: [{ id: 'p1', nombre: 'Ron ficticio', unidad: 'botella', unidad_base: 'ml', contenido_base: 750 }],
  }))
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('Descargar conteos', () => {
  it('el CONTADOR ve «Descargar Excel (.xlsx)» y «Descargar CSV» en «Ver conteos»', async () => {
    render(<InvRevisionConteos local="local-ficticio" rol="contador" usuario="u-cont" />)
    expect(await screen.findByRole('button', { name: 'Descargar Excel (.xlsx)' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Descargar CSV' })).toBeTruthy()
  })
  it('el personal no ve los botones (ni la pestaña «Ver conteos»)', () => {
    for (const rol of ['cajero', 'salonero', 'barman', 'cocina']) {
      const { container, unmount } = render(<DescargarConteos local="l" area="barra" fecha="2026-12-14" rol={rol} />)
      expect(container.querySelector('[data-testid="descargar-conteos"]')).toBeNull()
      expect(subsDeRol(rol)).not.toContain('revision')
      unmount()
    }
  })
  it('CSV de este conteo: sin historial por defecto y con el nombre «Conteo-Barra-<fecha>.csv»', async () => {
    const crear = vi.fn(() => 'blob:ficticio')
    Object.assign(URL, { createObjectURL: crear, revokeObjectURL: vi.fn() })
    const u = userEvent.setup()
    render(<DescargarConteos local="local-ficticio" area="barra" fecha="2026-12-14" rol="contador" />)
    await u.click(screen.getByRole('button', { name: 'Descargar CSV' }))
    await waitFor(() => expect(screen.getByText(/Listo: Conteo-Barra-2026-12-14\.csv \(1 filas\)/)).toBeTruthy())
    expect(X.conteosExportLeer).toHaveBeenCalledWith({ local: 'local-ficticio', desde: '2026-12-14', hasta: '2026-12-14', area: 'barra', incluirHistorial: false })
    expect(crear).toHaveBeenCalledTimes(1)
  })
  it('con «Incluir historial importado» lo pide a la lectura', async () => {
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() })
    const u = userEvent.setup()
    render(<DescargarConteos local="local-ficticio" area="cocina" fecha="2026-12-14" rol="manager" />)
    await u.click(screen.getByRole('checkbox', { name: /Incluir historial importado/ }))
    await u.click(screen.getByRole('button', { name: 'Descargar CSV' }))
    await waitFor(() => expect(X.conteosExportLeer).toHaveBeenCalledWith(expect.objectContaining({ incluirHistorial: true, area: 'cocina' })))
  })
})
