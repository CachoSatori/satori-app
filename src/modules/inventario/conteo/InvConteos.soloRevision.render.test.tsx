// @vitest-environment happy-dom
// Decisión del dueño (14-dic): Inventario → «🗂 Ver conteos» fuera de pausa. InvConteos con `soloRevision` muestra SOLO
// la revisión (con «Descargar para el contador») a owner, manager y contador; Contar, Lugares, Aparatos, Áreas y Stock
// anterior no aparecen (siguen en pausa). El contador lee: sin «Aprobar» ni «Pedir reconteo». El personal no la ve.
// Datos e ids ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const H = vi.hoisted(() => ({
  misLocales: vi.fn(), conteoCatalogo: vi.fn(), conteoEnviar: vi.fn(),
  conteoAprobar: vi.fn(), conteoConfirmarFuera: vi.fn(), conteoPedirReconteo: vi.fn(), conteoRevision: vi.fn(),
  envioAprobadoPrevio: vi.fn(), fechasConEnvios: vi.fn(), lineasDeEnvio: vi.fn(), lugaresLeer: vi.fn(), misEmpleados: vi.fn(),
  movimientosFlujo: vi.fn(), productosPorId: vi.fn(), stockLeer: vi.fn(), ubicarPendientes: vi.fn(),
}))
const H_CONSUMO = vi.hoisted(() => vi.fn())
// 307: por defecto, una base sin el cierre del jefe (nada cambia en estas pruebas)
vi.mock('../../../shared/api/invCierre', () => ({ cierreEstado: async () => ({ ok: false, falta: true, error: '' }), cierreReabrir: vi.fn(), cierreCorreo: vi.fn() }))
vi.mock('../../../shared/api/invCompartidos', () => ({ compartidosLeer: vi.fn(async () => ({ ok: true, data: [] })), compartirProducto: vi.fn() }))   // 304
vi.mock('../../../shared/api/invConteo', () => H)
vi.mock('../../../shared/api/invConteoExport', () => ({ conteosExportLeer: vi.fn() }))
vi.mock('../../../shared/api/invConsumo', () => ({ consumoLeer: H_CONSUMO }))   // 291: la vista «Consumo» (su prueba: ConsumoArea.render)
const H_SIN = vi.hoisted(() => vi.fn())
vi.mock('../../../shared/api/invSinContar', () => ({ sinContarLeer: H_SIN }))   // «Se compra y no se cuenta» (su prueba: SinContar.render)
import InvConteos from './InvConteos'

const ok = <T,>(data: T) => ({ ok: true, data })
const ENVIO = {
  id: 'e1', lugar_id: 'L1', lugar: 'Estante A', tipo: 'completo', estado: 'vigente', enviado_en: '2026-12-07T14:00:00Z',
  recibido_en: '2026-12-07T14:00:01Z', conto: 'Ana F.', empleado_id: 'emp-ana', origen: 'sesion',
  sesion: { id: 'u-ana', nombre: 'Ana Ficticia' }, aparato: null, aprobado_por: null, aprobado_en: null, lineas: 1, fuera_banda: 0,
  a_confirmar: 0, reconteo: null,
}
const OTRAS = ['Contar', 'Lugares', 'Aparatos', 'Áreas', 'Stock anterior']

beforeEach(() => {
  H.misLocales.mockResolvedValue(ok([{ id: 'local-ficticio', nombre: 'Local Ficticio' }]))
  H.lugaresLeer.mockResolvedValue(ok([{ id: 'L1', nombre: 'Estante A', orden: 1,
    productos: [{ id: 'p1', nombre: 'Ron ficticio', unidad: 'botella', orden: 1 }] }]))
  H.fechasConEnvios.mockResolvedValue(ok([]))
  H.conteoRevision.mockResolvedValue(ok([ENVIO]))
  H.misEmpleados.mockResolvedValue(ok([]))
  H.lineasDeEnvio.mockResolvedValue(ok([{ producto_id: 'p1', cantidad: 4, gramos_confirmado: false, fuera_banda: false, fuera_confirmado: false }]))
  H.envioAprobadoPrevio.mockResolvedValue(ok(null))
  H.movimientosFlujo.mockResolvedValue(ok([]))
  H.productosPorId.mockResolvedValue(ok([]))
  H.ubicarPendientes.mockResolvedValue({ ok: false, error: 'no se usa' })
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

const stockAnterior = () => <div data-testid="stock-anterior">viejo</div>

describe('InvConteos · soloRevision («🗂 Ver conteos» fuera de pausa)', () => {
  it.each(['owner', 'manager', 'contador'])('%s: ve la revisión y «Descargar para el contador»; nada más de Stock y conteos', async rol => {
    render(<InvConteos rol={rol} usuario="u-otro" soloRevision stockAnterior={stockAnterior} />)
    expect(await screen.findByTestId('inv-revision-conteos')).toBeTruthy()
    expect(await screen.findByText('Descargar para el contador')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Descargar Excel (.xlsx)' })).toBeTruthy()
    for (const o of OTRAS) expect(screen.queryByRole('button', { name: o })).toBeNull()
    expect(screen.queryByTestId('stock-anterior')).toBeNull()
  })

  it('el CONTADOR: en el detalle no hay «Aprobar»; sí «Pedir reconteo» (307)', async () => {
    const u = userEvent.setup()
    render(<InvConteos rol="contador" usuario="u-cont" soloRevision />)
    await u.click(await screen.findByRole('button', { name: 'Estante A' }))
    await screen.findByTestId('fila-p1')
    expect(screen.queryByRole('button', { name: 'Aprobar' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Pedir reconteo' })).toBeTruthy()
  })

  it('el manager (no contó) sí tiene «Aprobar» y «Pedir reconteo», como antes', async () => {
    const u = userEvent.setup()
    render(<InvConteos rol="manager" usuario="u-otro" soloRevision />)
    await u.click(await screen.findByRole('button', { name: 'Estante A' }))
    await screen.findByTestId('fila-p1')
    expect(screen.getByRole('button', { name: 'Aprobar' })).toBeTruthy()
  })

  it.each(['cajero', 'salonero', 'barman', 'cocina'])('%s: no ve «Ver conteos» ni la descarga', async rol => {
    render(<InvConteos rol={rol} usuario="u-x" soloRevision />)
    expect(await screen.findByText('«Ver conteos» es para owner, manager y contador.')).toBeTruthy()
    expect(screen.queryByTestId('inv-revision-conteos')).toBeNull()
    expect(screen.queryByText('Descargar para el contador')).toBeNull()
    expect(H.conteoRevision).not.toHaveBeenCalled()
  })

  it('sin soloRevision (la pestaña en pausa) Lugares, Aparatos, Áreas, Ver conteos y Stock anterior; «Contar» no (28-dic: se cuenta en la tablet)', async () => {
    render(<InvConteos rol="owner" usuario="u-otro" stockAnterior={stockAnterior} />)
    expect(await screen.findByRole('button', { name: 'Lugares' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Contar' })).toBeNull()
    for (const o of ['Aparatos', 'Áreas']) expect(screen.getByRole('button', { name: o })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Ver conteos' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Stock anterior' })).toBeTruthy()
  })

  it('un envío viejo con sesión sin mandar también sale desde «Stock y conteos»; «Ver conteos» no lo toca', async () => {
    const clave = 'inv.conteo.cola.sesion.v1:u-otro'
    localStorage.setItem(clave, JSON.stringify([{ id: 'x1', modo: 'sesion', local: 'local-ficticio', area: 'barra', fecha_catalogo: '2026-12-28', creado_en: 'x', intentos: 0,
      estado: 'pendiente', envio: { id: 'x1', lugar_id: 'L1', empleado_id: 'e', tipo: 'parcial', enviado_en: 'x', lineas: [] } }]))
    H.conteoEnviar.mockResolvedValue({ tipo: 'ok', repetido: false, tipo_guardado: 'parcial' })
    render(<InvConteos rol="owner" usuario="u-otro" soloRevision />)
    await screen.findByTestId('inv-revision-conteos')
    expect(H.conteoEnviar).not.toHaveBeenCalled()
    cleanup(); render(<InvConteos rol="owner" usuario="u-otro" />)
    expect(await screen.findByTestId('cola-sesion')).toBeTruthy()
    expect(H.conteoEnviar).toHaveBeenCalledOnce()
    localStorage.removeItem(clave)
  })

  // «Se compra y no se cuenta» va en «Consumo» y manda a donde esa persona puede arreglarlo
  it.each([['owner', false, true, true], ['manager', false, true, false], ['contador', false, false, true], ['owner', true, false, true], ['manager', true, false, false]] as const)(
    '%s (soloRevision=%s): ubicar=%s, líneas y costos=%s', async (rol, solo, ubicar, costos) => {
      H_CONSUMO.mockResolvedValue({ ok: false, error: 'x' }); H.ubicarPendientes.mockResolvedValue({ ok: false, error: 'x' });
      H_SIN.mockResolvedValue(ok({ compras: [{ producto_id: 'p1', cantidad: 1, costo_crc: 5, estado: 'vigente', fecha: null, recibido_en: new Date().toISOString() }],
        productos: [{ id: 'p1', nombre: 'Ron ficticio', unidad: 'botella', area: 'barra', activo: true, inventariable: true }], lugares: [], ubicaciones: [], ultimo: { barra: null, cocina: null }, contados: [] }))
      const u = userEvent.setup(); const irACostos = vi.fn()
      render(<InvConteos rol={rol} usuario="u-otro" soloRevision={solo} irACostos={irACostos} />)
      if (!solo) await u.click(await screen.findByRole('button', { name: 'Ver conteos' }))
      await screen.findByTestId('inv-revision-conteos')
      expect(H_SIN).not.toHaveBeenCalled()   // solo se lee al abrir «Consumo»
      await u.click(screen.getByRole('button', { name: 'Consumo' }))
      await u.click(await screen.findByRole('button', { name: 'Ver la lista' }))
      expect(!!screen.queryByRole('button', { name: 'Ubicar productos' })).toBe(ubicar)
      expect(!!screen.queryByRole('button', { name: 'Líneas y costos' })).toBe(costos)
      if (costos) { await u.click(screen.getByRole('button', { name: 'Líneas y costos' })); expect(irACostos).toHaveBeenCalledOnce() }
      if (ubicar) { await u.click(screen.getByRole('button', { name: 'Ubicar productos' })); expect(screen.queryByTestId('sin-contar')).toBeNull() }
    })
})
