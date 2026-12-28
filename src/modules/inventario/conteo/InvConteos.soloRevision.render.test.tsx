// @vitest-environment happy-dom
// Inventario → «🗂 Ver conteos»: la revisión (con «Descargar para el contador») para owner, manager y contador, y al pie el
// enlace a tablets, lugares, áreas y jefes (decisión del dueño, 28-dic): owner «Tablets y jefes», manager «Tablets y lugares»,
// contador nada. «Contar» no aparece acá. El personal no la ve. Datos e ids ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const H = vi.hoisted(() => ({
  misLocales: vi.fn(), conteoMisAreas: vi.fn(), conteoCatalogo: vi.fn(), conteoEnviar: vi.fn(), conteoVezPasada: vi.fn(),
  conteoAprobar: vi.fn(), conteoConfirmarFuera: vi.fn(), conteoPedirReconteo: vi.fn(), conteoRevision: vi.fn(),
  envioAprobadoPrevio: vi.fn(), fechasConEnvios: vi.fn(), lineasDeEnvio: vi.fn(), lugaresLeer: vi.fn(), misEmpleados: vi.fn(),
  movimientosFlujo: vi.fn(), productosPorId: vi.fn(), stockLeer: vi.fn(), ubicarPendientes: vi.fn(),
  aparatosLeer: vi.fn(), areasLeer: vi.fn(), jefesDelLocal: vi.fn(), jefeMarcar: vi.fn(), aparatoCodigo: vi.fn(), aparatoRevocar: vi.fn(),
  areaConfigurar: vi.fn(),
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
const OTRAS = ['Contar', 'Lugares', 'Tablets', 'Áreas', 'Jefes', 'Stock anterior']
const ENLACES = ['Tablets y jefes', 'Tablets y lugares']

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
  H.aparatosLeer.mockResolvedValue(ok([])); H.areasLeer.mockResolvedValue(ok([{ area: 'barra', arranque: '2026-12-01', activo: true }]))
  H.ubicarPendientes.mockResolvedValue({ ok: false, error: 'no se usa' })
  H.jefesDelLocal.mockResolvedValue(ok([{ id: 'e1', nombre: 'Ana Ficticia', areas: ['barra'] }, { id: 'e2', nombre: 'Beto Ficticio', areas: [] }]))
  H.jefeMarcar.mockResolvedValue(ok(true))
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('InvConteos · «🗂 Ver conteos»', () => {
  it.each(['owner', 'manager', 'contador'])('%s: ve la revisión y «Descargar para el contador»; ninguna barra', async rol => {
    render(<InvConteos rol={rol} usuario="u-otro" />)
    expect(await screen.findByTestId('inv-revision-conteos')).toBeTruthy()
    expect(await screen.findByText('Descargar para el contador')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Descargar Excel (.xlsx)' })).toBeTruthy()
    for (const o of OTRAS) expect(screen.queryByRole('button', { name: o })).toBeNull()
    expect(H.conteoMisAreas).not.toHaveBeenCalled()   // no se arma «Contar»
  })

  it('el CONTADOR: en el detalle no hay «Aprobar»; sí «Pedir reconteo» (307)', async () => {
    const u = userEvent.setup()
    render(<InvConteos rol="contador" usuario="u-cont" />)
    await u.click(await screen.findByRole('button', { name: 'Estante A' }))
    await screen.findByTestId('fila-p1')
    expect(screen.queryByRole('button', { name: 'Aprobar' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Pedir reconteo' })).toBeTruthy()
  })

  it('el manager (no contó) sí tiene «Aprobar» y «Pedir reconteo», como antes', async () => {
    const u = userEvent.setup()
    render(<InvConteos rol="manager" usuario="u-otro" />)
    await u.click(await screen.findByRole('button', { name: 'Estante A' }))
    await screen.findByTestId('fila-p1')
    expect(screen.getByRole('button', { name: 'Aprobar' })).toBeTruthy()
  })

  it.each(['cajero', 'salonero', 'barman', 'cocina'])('%s: no ve «Ver conteos» ni la descarga', async rol => {
    render(<InvConteos rol={rol} usuario="u-x" />)
    expect(await screen.findByText('«Ver conteos» es para owner, manager y contador.')).toBeTruthy()
    expect(screen.queryByTestId('inv-revision-conteos')).toBeNull()
    expect(screen.queryByText('Descargar para el contador')).toBeNull()
    expect(H.conteoRevision).not.toHaveBeenCalled()
  })

  // «Se compra y no se cuenta» va en «Consumo» y manda a donde esa persona puede arreglarlo
  it.each([['owner', true, true, true], ['owner', false, false, true], ['manager', false, false, false], ['contador', false, false, true]] as const)(
    '%s (conContar=%s): ubicar=%s, líneas y costos=%s', async (rol, contar, ubicar, costos) => {
      H_CONSUMO.mockResolvedValue({ ok: false, error: 'x' }); H.ubicarPendientes.mockResolvedValue({ ok: false, error: 'x' }); H.conteoMisAreas.mockResolvedValue(ok([]))
      H_SIN.mockResolvedValue(ok({ compras: [{ producto_id: 'p1', cantidad: 1, costo_crc: 5, estado: 'vigente', fecha: null, recibido_en: new Date().toISOString() }],
        productos: [{ id: 'p1', nombre: 'Ron ficticio', unidad: 'botella', area: 'barra', activo: true, inventariable: true }], lugares: [], ubicaciones: [], ultimo: { barra: null, cocina: null }, contados: [] }))
      const u = userEvent.setup(); const irACostos = vi.fn()
      render(<InvConteos rol={rol} usuario="u-otro" conContar={contar} irACostos={irACostos} />)
      if (contar) await u.click(await screen.findByRole('button', { name: 'Ver conteos' }))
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

describe('InvConteos · el enlace al pie (28-dic)', () => {
  const subs = () => screen.getAllByRole('button').filter(b => b.classList.contains('cnt-subtab')).map(b => b.textContent)
  it.each([
    ['owner', 'Tablets y jefes', ['Tablets', 'Lugares', 'Áreas', 'Jefes']],
    ['manager', 'Tablets y lugares', ['Tablets', 'Lugares', 'Áreas']],
  ] as const)('%s: dice «%s» y abre %s', async (rol, enlace, adentro) => {
    const u = userEvent.setup()
    render(<InvConteos rol={rol} usuario="u" />)
    await screen.findByTestId('inv-revision-conteos')
    for (const e of ENLACES) expect(!!screen.queryByRole('button', { name: e })).toBe(e === enlace)
    // al pie: después de la revisión
    expect(screen.getByTestId('inv-revision-conteos').compareDocumentPosition(screen.getByRole('button', { name: enlace })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await u.click(screen.getByRole('button', { name: enlace }))
    expect(subs()).toEqual(adentro)
    expect(await screen.findByText('Habilitar un aparato')).toBeTruthy()
    expect(screen.queryByTestId('inv-revision-conteos')).toBeNull()
    await u.click(screen.getByRole('button', { name: 'Áreas' }))
    expect(await screen.findByTestId('area-barra')).toBeTruthy()
    await u.click(screen.getByRole('button', { name: 'Lugares' }))
    expect(await screen.findByRole('tab', { name: 'Lugares y orden' })).toBeTruthy()
    await u.click(screen.getByRole('button', { name: '‹ Volver a los conteos' }))
    expect(await screen.findByTestId('inv-revision-conteos')).toBeTruthy()
  })
  it.each(['contador', 'cajero', 'salonero', 'barman', 'cocina'])('%s: no ve el enlace', async rol => {
    render(<InvConteos rol={rol} usuario="u" />)
    await (rol === 'contador' ? screen.findByTestId('inv-revision-conteos') : screen.findByText('«Ver conteos» es para owner, manager y contador.'))
    for (const e of ENLACES) expect(screen.queryByRole('button', { name: e })).toBeNull()
  })
  it('owner → «Jefes»: quién es hoy, marcar y desmarcar guarda en ese local', async () => {
    const u = userEvent.setup()
    render(<InvConteos rol="owner" usuario="u" />)
    await u.click(await screen.findByRole('button', { name: 'Tablets y jefes' }))
    await u.click(screen.getByRole('button', { name: 'Jefes' }))
    expect((await screen.findByTestId('jefes-barra')).textContent).toBe('Barra: Ana Ficticia')
    expect(screen.getByTestId('jefes-cocina').textContent).toBe('Cocina: sin jefe')
    expect(H.jefesDelLocal).toHaveBeenCalledWith('local-ficticio')
    await u.click(screen.getByRole('checkbox', { name: 'Beto Ficticio: jefe de Cocina' }))
    expect(H.jefeMarcar).toHaveBeenLastCalledWith('e2', 'local-ficticio', 'cocina', true)
    expect(screen.getByTestId('jefes-cocina').textContent).toBe('Cocina: Beto Ficticio')
    await u.click(screen.getByRole('checkbox', { name: 'Ana Ficticia: jefe de Barra' }))
    expect(H.jefeMarcar).toHaveBeenLastCalledWith('e1', 'local-ficticio', 'barra', false)
    expect(screen.getByTestId('jefes-barra').textContent).toBe('Barra: sin jefe')
  })
  it('si la base rechaza la marca, lo dice y la casilla queda como estaba', async () => {
    H.jefeMarcar.mockResolvedValue({ ok: false, error: 'Solo el owner marca jefes de área.' }); const u = userEvent.setup()
    render(<InvConteos rol="owner" usuario="u" />)
    await u.click(await screen.findByRole('button', { name: 'Tablets y jefes' })); await u.click(screen.getByRole('button', { name: 'Jefes' }))
    const c = await screen.findByRole('checkbox', { name: 'Beto Ficticio: jefe de Barra' }) as HTMLInputElement
    await u.click(c)
    expect(await screen.findByText('Solo el owner marca jefes de área.')).toBeTruthy()
    expect(c.checked).toBe(false)
  })
})
