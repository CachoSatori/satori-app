// @vitest-environment happy-dom
// Inventario C3 · «Ver conteos»: el encargado que contó no ve «Aprobar» habilitado (I16; el owner sí, 295), un parcial lo aprueba solo el owner (301), el manager de
// otro local ve el 42501 de la base, el stock negativo sale en rojo y «esperado» nunca es 0. Datos e ids ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const H = vi.hoisted(() => ({
  conteoAprobar: vi.fn(), conteoConfirmarFuera: vi.fn(), conteoPedirReconteo: vi.fn(), conteoRevision: vi.fn(), envioAprobadoPrevio: vi.fn(), fechasConEnvios: vi.fn(),
  lineasDeEnvio: vi.fn(), lugaresLeer: vi.fn(), misEmpleados: vi.fn(), movimientosFlujo: vi.fn(), productosPorId: vi.fn(),
  stockLeer: vi.fn(),
}))
const H_CONSUMO = vi.hoisted(() => vi.fn())
// 307: por defecto, una base sin el cierre del jefe (nada cambia en estas pruebas)
vi.mock('../../../shared/api/invCierre', () => ({ cierreEstado: async () => ({ ok: false, falta: true, error: '' }), cierreReabrir: vi.fn(), cierreCorreo: vi.fn() }))
vi.mock('../../../shared/api/invCompartidos', () => ({ compartidosLeer: vi.fn(async () => ({ ok: true, data: [] })), compartirProducto: vi.fn() }))   // 304
vi.mock('../../../shared/api/invConteo', () => H)
vi.mock('../../../shared/api/recetarioVinculos', () => ({ leerCandidatos: vi.fn(), ligarVenta: vi.fn() }))
vi.mock('../../../shared/api/invFuera', () => { const no = async () => ({ ok: false, falta: true, error: '' }); return { fueraCosto: no, fueraAparato: (_c: string, local: string, areas: string[]) => ({ modo: 'aparato', local, areas, leer: no, anotar: no, anular: no, comidaNueva: no }) } })   // base sin la 326: no se ofrece nada
vi.mock('../../../shared/api/invConteoExport', () => ({ conteosExportLeer: vi.fn() }))
vi.mock('../../../shared/api/invConsumo', () => ({ consumoLeer: H_CONSUMO, consumoProductoLeer: H_CONSUMO }))   // 291: la vista «Consumo» (su prueba: ConsumoArea.render)
vi.mock('../../../shared/api/invSinContar', () => ({ sinContarLeer: async () => ({ ok: false, error: 'sin datos' }) }))   // su prueba: SinContar.render
import { InvRevisionConteos } from './InvRevisionConteos'
import { parsearConsumo } from './consumoLogica'
import { MOTIVO_DEJAR, MOTIVO_TODOS_SALEN, MOTIVO_I16, MOTIVO_I16_CONFIRMAR, MOTIVO_PARCIAL, MOTIVO_SIN_NUMEROS, motivoAConfirmar } from './revisionLogica'

const CFG = [{ id: 'L1', nombre: 'Estante A', orden: 1, productos: [
  { id: 'p1', nombre: 'Ron ficticio', unidad: 'botella', orden: 1 }, { id: 'p2', nombre: 'Gin ficticio', unidad: 'botella', orden: 2 }] }]
const ENVIO = {
  id: 'e1', lugar_id: 'L1', lugar: 'Estante A', tipo: 'completo', estado: 'vigente', enviado_en: '2026-12-07T14:00:00Z',
  recibido_en: '2026-12-07T14:00:01Z', conto: 'Ana F.', empleado_id: 'emp-ana', origen: 'sesion',
  sesion: { id: 'u-ana', nombre: 'Ana Ficticia' }, aparato: null, aprobado_por: null, aprobado_en: null, lineas: 2, fuera_banda: 1, a_confirmar: 0,
  reconteo: null,
}
const ok = <T,>(data: T) => ({ ok: true, data })

beforeEach(() => {
  H.lugaresLeer.mockResolvedValue(ok(CFG))
  H.fechasConEnvios.mockResolvedValue(ok([]))
  H.misEmpleados.mockResolvedValue(ok([]))
  H.lineasDeEnvio.mockImplementation(async (id: string) => ok(id === 'e1'
    ? [{ producto_id: 'p1', cantidad: 4, gramos_confirmado: false, fuera_banda: true, fuera_confirmado: true },
       { producto_id: 'p2', cantidad: 0, gramos_confirmado: false, fuera_banda: false, fuera_confirmado: false }]
    : [{ producto_id: 'p1', cantidad: 6, gramos_confirmado: false, fuera_banda: false, fuera_confirmado: false }]))
  H.envioAprobadoPrevio.mockResolvedValue(ok({ id: 'e0', fecha: '2026-12-01' }))
  H.movimientosFlujo.mockResolvedValue(ok([{ producto_id: 'p1', cantidad: 2, tipo: 'compra', estado: 'vigente', fecha: '2026-12-02', recibido_en: null }]))
  H.productosPorId.mockResolvedValue(ok([]))
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

async function abrirLugar(rol: string, usuario: string, envio = ENVIO) {
  H.conteoRevision.mockResolvedValue(ok([envio]))
  const u = userEvent.setup()
  render(<InvRevisionConteos local="local-ficticio" rol={rol} usuario={usuario} />)
  await u.click(await screen.findByRole('button', { name: 'Estante A' }))
  await screen.findByTestId('fila-p1')
  return u
}

describe('InvRevisionConteos', () => {
  it('EL ENCARGADO QUE CONTÓ NO VE «APROBAR» HABILITADO (I16) y lo dice en claro', async () => {
    await abrirLugar('manager', 'u-ana')
    expect((screen.getByRole('button', { name: 'Aprobar' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByTestId('motivo-no-aprobar').textContent).toBe(MOTIVO_I16)
  })

  it('I16 también si contó con su nombre en el aparato (su ficha de empleado)', async () => {
    H.misEmpleados.mockResolvedValue(ok(['emp-ana']))
    await abrirLugar('manager', 'u-otro', { ...ENVIO, origen: 'aparato', sesion: null,
      aparato: { nombre: 'Tablet', habilitado_por: 'u-x', habilitado_por_nombre: 'Jefe Ficticio', habilitado_en: '2026-12-01T12:00:00Z' } } as never)
    await waitFor(() => expect((screen.getByRole('button', { name: 'Aprobar' }) as HTMLButtonElement).disabled).toBe(true))
    expect(screen.getAllByText(/lo habilitó Jefe Ficticio/).length).toBeGreaterThan(0)
  })

  it('295 · EL OWNER APRUEBA EL CONTEO QUE MANDÓ CON SU SESIÓN', async () => {
    H.conteoAprobar.mockResolvedValue(ok({ area_anclada: false }))
    const u = await abrirLugar('owner', 'u-ana')
    const b = screen.getByRole('button', { name: 'Aprobar' }) as HTMLButtonElement
    expect(b.disabled).toBe(false)
    expect(screen.queryByTestId('motivo-no-aprobar')).toBeNull()
    await u.click(b)
    expect(H.conteoAprobar).toHaveBeenCalledWith('e1')
  })

  it('otro encargado aprueba; si la base igual dice I16, se ve el mensaje claro, no el error crudo', async () => {
    H.conteoAprobar.mockResolvedValue({ ok: false, code: '42501', error: MOTIVO_I16 })
    const u = await abrirLugar('manager', 'u-otro')
    const b = screen.getByRole('button', { name: 'Aprobar' }) as HTMLButtonElement
    expect(b.disabled).toBe(false)
    await u.click(b)
    expect(H.conteoAprobar).toHaveBeenCalledWith('e1')
    expect(await screen.findByText(MOTIVO_I16)).toBeTruthy()
    expect(screen.queryByText(/\(I16\)$/)).toBeNull()
  })

  it('301 · EL OWNER APRUEBA A MEDIAS SOLO DESPUÉS DE CONFIRMAR, y la pregunta dice cuántos quedan sin número', async () => {
    H.lineasDeEnvio.mockResolvedValue(ok([{ producto_id: 'p1', cantidad: 0, gramos_confirmado: false, fuera_banda: false, fuera_confirmado: false }]))
    H.conteoAprobar.mockResolvedValue(ok({ aprobado: true, area_anclada: false }))
    const u = await abrirLugar('owner', 'u-owner', { ...ENVIO, tipo: 'parcial', lineas: 1 })
    await u.click(screen.getByRole('button', { name: 'Aprobar a medias' }))
    expect(H.conteoAprobar).not.toHaveBeenCalled()
    expect(screen.getByTestId('confirmar-a-medias').textContent).toContain('Se contó 1 de 2. El otro queda sin número.')
    await u.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(screen.queryByTestId('confirmar-a-medias')).toBeNull()
    expect(H.conteoAprobar).not.toHaveBeenCalled()
    await u.click(screen.getByRole('button', { name: 'Aprobar a medias' }))
    await u.click(screen.getByRole('button', { name: 'Sí, aprobar lo contado' }))
    expect(H.conteoAprobar).toHaveBeenCalledWith('e1')
    expect(await screen.findByText(/^Aprobado a medias: Estante A/)).toBeTruthy()
  })

  it('301 · aprobado a medias se ve distinto de «✓ Contado y aprobado», en la lista y en el resumen', async () => {
    H.conteoRevision.mockResolvedValue(ok([{ ...ENVIO, tipo: 'parcial', aprobado_en: '2026-12-07T20:00:00Z', aprobado_por: { id: 'u', nombre: 'Owner F.' } }]))
    render(<InvRevisionConteos local="local-ficticio" rol="manager" usuario="u-otro" />)
    expect((await screen.findByTestId('estado-L1')).textContent).toBe('◐ Aprobado a medias')
    expect(screen.getByTestId('resumen-estados').textContent).toContain('0 aprobados · 1 aprobados a medias')
  })

  describe('302 · «Dicen que no está acá»', () => {
    const no = (producto_id: string, nombre: string, antes: number | null, enLugar = true) =>
      ({ producto_id, nombre, quien: 'Ana F.', en: '2026-12-07T14:00:00Z', antes, otrosLugares: 0, enLugar, estado: 'propuesto' })
    const CON = (...ns: ReturnType<typeof no>[]) => ({ ...ENVIO, lineas: 1, no_esta: ns,
      cambios: [{ producto_id: 'p2', antes: 5, ahora: null, quien: 'Ana F.' }] }) as never
    const caja = (p: string) => within(screen.getByTestId(`no-esta-${p}`)).getByRole('checkbox') as HTMLInputElement
    beforeEach(() => H.lineasDeEnvio.mockResolvedValue(ok([])))

    it('lo que otra persona contó viene SIN marcar; dejarlo queda a medias: pide confirmación con cuántos y el próximo paso', async () => {
      H.conteoAprobar.mockResolvedValue(ok({ aprobado: true, area_anclada: false, tipo: 'parcial', sacados: 1, sinLugar: ['Ron ficticio'], siguen: [] }))
      const u = await abrirLugar('owner', 'u-owner', CON(no('p1', 'Ron ficticio', null), no('p2', 'Gin ficticio', 5)))
      expect([caja('p1').checked, caja('p2').checked]).toEqual([true, false])
      expect(screen.getByTestId('no-esta-p2').textContent).toMatch(/antes habían contado 5/)
      expect(screen.getByTestId('cambio-respuesta').textContent).toBe('⚑ Ana F. cambió 5 por «No está acá»')
      await u.click(screen.getByRole('button', { name: 'Aprobar a medias' }))
      expect(H.conteoAprobar).not.toHaveBeenCalled()
      expect(screen.getByTestId('confirmar-a-medias').textContent).toMatch(/1 sale del lugar\. El otro queda sin número\..*Para completarlo: tocá «Pedir reconteo»/)
      await u.click(screen.getByRole('button', { name: 'Sí, aprobar lo contado' }))
      expect(H.conteoAprobar).toHaveBeenCalledWith('e1', ['p1'])
      expect(await screen.findByText(/Salió 1 producto de Estante A\. Sin ningún lugar: Ron ficticio\..*Sin ubicar/)).toBeTruthy()
    })
    it('el MANAGER no puede dejar productos en el lugar (dice qué hacer); si salen todos, aprueba de una', async () => {
      H.conteoAprobar.mockResolvedValue(ok({ aprobado: true, area_anclada: false, tipo: 'completo', sacados: 1, siguen: ['Gin ficticio'] }))
      const u = await abrirLugar('manager', 'u-otro', CON(no('p1', 'Ron ficticio', null), no('p2', 'Gin ficticio', 5)))
      expect((screen.getByRole('button', { name: 'Aprobar a medias' }) as HTMLButtonElement).disabled).toBe(true)
      expect(screen.getByTestId('motivo-no-aprobar').textContent).toBe(MOTIVO_DEJAR)
      await u.click(caja('p2'))
      await u.click(screen.getByRole('button', { name: 'Aprobar' }))
      expect(H.conteoAprobar).toHaveBeenCalledWith('e1', ['p1', 'p2'])
      expect(await screen.findByText(/No salieron, porque después los volvieron a poner o a contar ahí: Gin ficticio/)).toBeTruthy()
    })
    it('lo que el jefe ya sacó no se decide; un parcial con 0 números no se aprueba', async () => {
      await abrirLugar('owner', 'u-owner', { ...CON(no('p1', 'Ron ficticio', null, false)) as object, tipo: 'parcial', lineas: 0 } as never)
      expect(within(screen.getByTestId('no-esta-p1')).queryByRole('checkbox')).toBeNull()
      expect(screen.getByTestId('no-esta-p1').textContent).toContain('salió del lugar')
      expect((screen.getByRole('button', { name: 'Aprobar a medias' }) as HTMLButtonElement).disabled).toBe(true)
      expect(screen.getByTestId('motivo-no-aprobar').textContent).toBe(MOTIVO_SIN_NUMEROS)
    })
    it('ronda 3: completo donde todo «no está»: el manager lo aprueba si salen todos; si deja uno, dice por qué no', async () => {
      H.conteoAprobar.mockResolvedValue(ok({ aprobado: true, area_anclada: false, tipo: 'completo', sacados: 2, sinLugar: [], siguen: [] }))
      const u = await abrirLugar('manager', 'u-otro', { ...CON(no('p1', 'Ron ficticio', null), no('p2', 'Gin ficticio', 5)) as object, lineas: 0 } as never)
      expect(screen.getByTestId('motivo-no-aprobar').textContent).toBe(MOTIVO_TODOS_SALEN)    // p2 viene sin marcar (alguien lo contó)
      await u.click(caja('p2'))
      const b = screen.getByRole('button', { name: 'Aprobar' }) as HTMLButtonElement
      expect(b.disabled).toBe(false)
      await u.click(b)
      expect(H.conteoAprobar).toHaveBeenCalledWith('e1', ['p1', 'p2'])
      expect(await screen.findByText(/Salieron 2 productos de Estante A/)).toBeTruthy()
    })
  })

  it('301 · UN PARCIAL NO LO APRUEBA EL MANAGER', async () => {
    const u = await abrirLugar('manager', 'u-otro', { ...ENVIO, tipo: 'parcial' })
    const b = screen.getByRole('button', { name: 'Aprobar a medias' }) as HTMLButtonElement
    expect(b.disabled).toBe(true)
    await u.click(b)
    expect(H.conteoAprobar).not.toHaveBeenCalled()
    expect(screen.getByTestId('motivo-no-aprobar').textContent).toBe(MOTIVO_PARCIAL)
  })

  it('contador: lee el detalle y no tiene «Aprobar»', async () => {
    await abrirLugar('contador', 'u-cont')
    expect(screen.queryByRole('button', { name: 'Aprobar' })).toBeNull()
  })

  describe('322 · «Esperado»', () => {
    afterEach(() => { H_CONSUMO.mockReset() })
    const con = (parcial: boolean, ...gs: [string, number][]) => ({ ok: true, data: parsearConsumo({
      desde: '2026-12-01', hasta: '2026-12-07', teorico: { rubro: 'bebida', parcial, cobertura: { pct: parcial ? 0.4 : 1 } },
      grupos: gs.map(([id, esperado]) => ({ id, tipo: 'producto', productos: [id], estado: 'sin_dato', parcial, margen: 0.25, esperado })) }) })
    const celdaDe = (p: string) => within(screen.getByTestId(`fila-${p}`)).getByTestId('esperado').textContent
    it('se ve antes de aprobar, y lo que se aleja más que el margen se marca', async () => {
      H_CONSUMO.mockResolvedValue(con(false, ['p1', 6], ['p2', 0.2]))
      await abrirLugar('owner', 'u-owner')
      expect(await screen.findByTestId('nota-esperado')).toBeTruthy()
      expect([celdaDe('p1'), celdaDe('p2')]).toEqual(['6', '0,2'])
      expect(screen.getAllByTestId('marca-esperado').map(x => x.textContent)).toEqual(['⚑ hay menos de lo esperado: conviene recontar antes de aprobar'])
      expect(H_CONSUMO).toHaveBeenCalledWith('local-ficticio', 'barra', null, expect.stringMatching(/^\d{4}-\d\d-\d\d$/))
    })
    it('con fichas sin ligar es un techo: dice «hasta» y que haya menos NO se marca; bajo cero, «falta una compra»', async () => {
      H_CONSUMO.mockResolvedValue(con(true, ['p1', 6], ['p2', -1]))
      await abrirLugar('owner', 'u-owner')
      await screen.findByTestId('nota-esperado')
      expect([celdaDe('p1'), celdaDe('p2')]).toEqual(['hasta 6', 'falta una compra'])
      expect(screen.getAllByTestId('marca-esperado').map(x => x.textContent)).toEqual(['⚑ falta una compra: se vendió más de lo que había'])
    })
  })

  it('«ESPERADO» NUNCA ES 0; consumo y marcas se ven; ya no queda el «Pedir reconteo (próximamente)» por fila', async () => {
    await abrirLugar('owner', 'u-owner')
    for (const id of ['p1', 'p2']) {
      const fila = screen.getByTestId(`fila-${id}`)
      expect(within(fila).getByTestId('esperado').textContent).toBe('—')
    }
    // p1: 6 la vez pasada + 2 compras − 4 contado = 4; p2 sin vez pasada → «—», no 0
    expect(within(screen.getByTestId('fila-p1')).getByTestId('consumo').textContent).toBe('4')
    expect(within(screen.getByTestId('fila-p2')).getByTestId('consumo').textContent).toBe('—')
    expect(screen.getByText('⚑ confirmó un valor fuera de banda')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /próximamente/ })).toBeNull()
  })

  describe('254 · «Pedir reconteo»', () => {
    const APROBADO = { ...ENVIO, aprobado_en: '2026-12-07T15:00:00Z', aprobado_por: { id: 'u-m', nombre: 'Mana F.' } } as never
    it('el manager pide reconteo de un lugar APROBADO con motivo: sin motivo no deja; llama con el motivo limpio y recarga', async () => {
      H.conteoPedirReconteo.mockResolvedValue(ok({ repetido: false, motivo: 'faltó la heladera', aprobado: true }))
      const u = await abrirLugar('manager', 'u-otro', APROBADO)
      await u.click(screen.getByRole('button', { name: 'Pedir reconteo' }))
      const confirmar = screen.getByRole('button', { name: 'Confirmar reconteo' }) as HTMLButtonElement
      expect(confirmar.disabled).toBe(true)
      await u.type(screen.getByLabelText(/Motivo del reconteo/), 'ab')
      expect(confirmar.disabled).toBe(true)
      await u.clear(screen.getByLabelText(/Motivo del reconteo/))
      await u.type(screen.getByLabelText(/Motivo del reconteo/), '  faltó la heladera  ')
      expect(confirmar.disabled).toBe(false)
      const llamadasAntes = H.conteoRevision.mock.calls.length
      await u.click(confirmar)
      expect(H.conteoPedirReconteo).toHaveBeenCalledWith('e1', 'faltó la heladera')
      expect(await screen.findByText(/Reconteo pedido: Estante A/)).toBeTruthy()
      await waitFor(() => expect(H.conteoRevision.mock.calls.length).toBeGreaterThan(llamadasAntes))
    })

    it('307: el contador pide reconteo, y nada más (ni «Aprobar» ni «Confirmar»); quien no es gerencia, ni eso', async () => {
      const u = await abrirLugar('contador', 'u-c', APROBADO)
      await u.click(screen.getByRole('button', { name: 'Pedir reconteo' }))
      await u.type(screen.getByLabelText(/Motivo del reconteo/), 'mirar de nuevo')
      await u.click(screen.getByRole('button', { name: 'Confirmar reconteo' }))
      expect(H.conteoPedirReconteo).toHaveBeenCalledWith('e1', 'mirar de nuevo')
      expect(screen.queryByRole('button', { name: /Aprobar/ })).toBeNull()
      cleanup()
      await abrirLugar('barman', 'u-b', APROBADO)
      expect(screen.queryByRole('button', { name: 'Pedir reconteo' })).toBeNull()
    })

    it('con reconteo pedido: la lista lo marca, el detalle dice quién y por qué, no se ofrece otra vez y «Aprobar» queda apagado', async () => {
      const rc = { motivo: 'faltó la heladera', en: '2026-12-07T16:00:00Z', por: { id: 'u-m', nombre: 'Mana F.' } }
      H.conteoRevision.mockResolvedValue(ok([{ ...ENVIO, reconteo: rc }]))
      const u = userEvent.setup()
      render(<InvRevisionConteos local="local-ficticio" rol="owner" usuario="u-owner" />)
      expect(await screen.findByTestId('reconteo-L1')).toBeTruthy()
      await u.click(screen.getByRole('button', { name: 'Estante A' }))
      await screen.findByTestId('fila-p1')
      expect(screen.getByTestId('reconteo-pedido').textContent).toMatch(/faltó la heladera[\s\S]*Lo pidió Mana F\./)
      expect(screen.queryByRole('button', { name: 'Pedir reconteo' })).toBeNull()
      expect((screen.getByRole('button', { name: 'Aprobar' }) as HTMLButtonElement).disabled).toBe(true)
      expect(screen.getByTestId('motivo-no-aprobar').textContent).toMatch(/reconteo/)
    })

    it('un error de la base al pedir reconteo se muestra en texto claro (el de la API) y el formulario queda abierto', async () => {
      H.conteoPedirReconteo.mockResolvedValue({ ok: false, code: 'P0001', error: 'Esa fecha de conteo ya cerró (se puede contar hasta el día siguiente): el reconteo no podría entrar.' })
      const u = await abrirLugar('owner', 'u-owner', APROBADO)
      await u.click(screen.getByRole('button', { name: 'Pedir reconteo' }))
      await u.type(screen.getByLabelText(/Motivo del reconteo/), 'faltó la heladera')
      await u.click(screen.getByRole('button', { name: 'Confirmar reconteo' }))
      expect(await screen.findByText(/ya cerró/)).toBeTruthy()
      expect(screen.getByTestId('form-reconteo')).toBeTruthy()
    })
  })

  describe('247 · «a confirmar»', () => {
    const SIN_CONF = { ...ENVIO, fuera_banda: 1, a_confirmar: 1 }
    beforeEach(() => {
      H.lineasDeEnvio.mockImplementation(async (id: string) => ok(id === 'e1'
        ? [{ producto_id: 'p1', cantidad: 40, gramos_confirmado: false, fuera_banda: true, fuera_confirmado: false },
           { producto_id: 'p2', cantidad: 0, gramos_confirmado: false, fuera_banda: false, fuera_confirmado: false }]
        : [{ producto_id: 'p1', cantidad: 6, gramos_confirmado: false, fuera_banda: false, fuera_confirmado: false }]))
    })

    it('CON LÍNEAS A CONFIRMAR, «APROBAR» QUEDA APAGADO y dice por qué; la lista avisa cuántas', async () => {
      const u = await abrirLugar('manager', 'u-otro', SIN_CONF)
      const b = screen.getByRole('button', { name: 'Aprobar' }) as HTMLButtonElement
      expect(b.disabled).toBe(true)
      await u.click(b)
      expect(H.conteoAprobar).not.toHaveBeenCalled()
      expect(screen.getByTestId('motivo-no-aprobar').textContent).toBe(motivoAConfirmar(1))
      await u.click(screen.getByRole('button', { name: '← Lugares' }))
      expect((await screen.findByTestId('a-confirmar-L1')).textContent).toMatch(/1 a confirmar/)
    })

    it('cada línea a confirmar trae «Confirmar»: llama a inv_conteo_confirmar_fuera con ESE producto y recarga', async () => {
      H.conteoConfirmarFuera.mockResolvedValue(ok({ confirmadas: 1, pendientes: 0 }))
      const u = await abrirLugar('manager', 'u-otro', SIN_CONF)
      expect(within(screen.getByTestId('fila-p2')).queryByRole('button', { name: 'Confirmar' })).toBeNull()
      const c = within(screen.getByTestId('fila-p1')).getByRole('button', { name: 'Confirmar' }) as HTMLButtonElement
      expect(c.disabled).toBe(false)
      H.conteoRevision.mockResolvedValue(ok([{ ...SIN_CONF, a_confirmar: 0 }]))
      await u.click(c)
      expect(H.conteoConfirmarFuera).toHaveBeenCalledWith('e1', ['p1'])
      expect(await screen.findByText('Confirmado: Ron ficticio. Ya se puede aprobar.')).toBeTruthy()
      await waitFor(() => expect((screen.getByRole('button', { name: 'Aprobar' }) as HTMLButtonElement).disabled).toBe(false))
    })

    it('QUIEN CONTÓ NO CONFIRMA (I16): «Confirmar» apagado con el motivo; el contador ni lo ve', async () => {
      await abrirLugar('manager', 'u-ana', SIN_CONF)
      const c = within(screen.getByTestId('fila-p1')).getByRole('button', { name: 'Confirmar' }) as HTMLButtonElement
      expect(c.disabled).toBe(true)
      expect(screen.getByTestId('motivo-no-confirmar').textContent).toBe(MOTIVO_I16_CONFIRMAR)
      cleanup()
      await abrirLugar('contador', 'u-cont', SIN_CONF)
      expect(screen.queryByRole('button', { name: 'Confirmar' })).toBeNull()
    })

    it('un error de la base al confirmar se muestra en texto claro (el que trae la API), nunca crudo', async () => {
      H.conteoConfirmarFuera.mockResolvedValue({ ok: false, code: '42501', error: MOTIVO_I16_CONFIRMAR })
      const u = await abrirLugar('owner', 'u-owner', SIN_CONF)
      await u.click(within(screen.getByTestId('fila-p1')).getByRole('button', { name: 'Confirmar' }))
      expect(await screen.findByText(MOTIVO_I16_CONFIRMAR)).toBeTruthy()
      expect(screen.queryByText(/\(I16\)$/)).toBeNull()
    })
  })

  it('estados del lugar: aprobado / sin aprobar / parcial / sin contar', async () => {
    H.lugaresLeer.mockResolvedValue(ok([...CFG, { id: 'L2', nombre: 'Heladera', orden: 2, productos: [] }]))
    H.conteoRevision.mockResolvedValue(ok([{ ...ENVIO, aprobado_en: '2026-12-07T20:00:00Z', aprobado_por: { id: 'u', nombre: 'Owner F.' } }]))
    render(<InvRevisionConteos local="local-ficticio" rol="owner" usuario="u-owner" />)
    expect((await screen.findByTestId('estado-L1')).textContent).toBe('✓ Contado y aprobado')
    expect(screen.getByTestId('estado-L2').textContent).toBe('Sin contar')
  })

  it('EL MANAGER DE OTRO LOCAL recibe 42501 y la pantalla lo muestra (conteos y stock)', async () => {
    H.conteoRevision.mockResolvedValue({ ok: false, code: '42501', error: 'Sin acceso a los conteos de este local.' })
    H.stockLeer.mockResolvedValue({ ok: false, code: '42501', error: 'Sin acceso al stock de este local.' })
    const u = userEvent.setup()
    render(<InvRevisionConteos local="otro-local" rol="manager" usuario="u-m" />)
    expect(await screen.findByText('Sin acceso a los conteos de este local.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Estante A' })).toBeNull()
    await u.click(screen.getByRole('button', { name: 'Stock' }))
    expect(await screen.findByText('Sin acceso al stock de este local.')).toBeTruthy()
  })

  it('STOCK NEGATIVO EN ROJO; sin total y compras a confirmar se ven', async () => {
    H.conteoRevision.mockResolvedValue(ok([]))
    H.stockLeer.mockResolvedValue(ok({ local: 'x', area: 'barra', fecha: '2026-12-10', ultima_ancla: '2026-12-07', productos: [
      { producto_id: 'a', nombre: 'Ron ficticio', unidad: 'botella', ancla: '2026-12-07', conteo: 1, flujos: -3, stock: -2, negativo: true, sin_total: false, sin_regla: 0, compras_a_confirmar: 0 },
      { producto_id: 'b', nombre: 'Gin ficticio', unidad: 'botella', ancla: null, conteo: null, flujos: 0, stock: null, negativo: false, sin_total: true, sin_regla: 0, compras_a_confirmar: 2 },
      { producto_id: 'c', nombre: 'Vodka ficticio', unidad: 'botella', ancla: '2026-12-07', conteo: 3, flujos: 1, stock: 4, negativo: false, sin_total: false, sin_regla: 0, compras_a_confirmar: 0 },
    ] }))
    const u = userEvent.setup()
    render(<InvRevisionConteos local="local-ficticio" rol="contador" usuario="u-c" />)
    await u.click(screen.getByRole('button', { name: 'Stock' }))
    const neg = await screen.findByTestId('stock-a')
    expect(neg.className).toContain('rev-negativo')
    expect(within(neg).getByTestId('stock-valor').className).toContain('rev-rojo')
    expect(within(neg).getByTestId('stock-valor').textContent).toBe('-2')
    const pos = screen.getByTestId('stock-c')
    expect(pos.className).not.toContain('rev-negativo')
    expect(within(pos).getByTestId('stock-valor').className).not.toContain('rev-rojo')
    const sin = screen.getByTestId('stock-b')
    expect(within(sin).getByTestId('stock-valor').textContent).toBe('—')
    expect(within(sin).getByText('sin total')).toBeTruthy()
    expect(within(sin).getByText('2 compras a confirmar')).toBeTruthy()
  })

  describe('287 · la confirmación de unidad se lee según el producto', () => {
    it('botella (por paquete) con «Sí, son N»: «¿paquetes? confirmó N»; nunca «¿son gramos?»', async () => {
      H.lineasDeEnvio.mockImplementation(async () => ok([
        { producto_id: 'p1', cantidad: 6000, gramos_confirmado: true, fuera_banda: false, fuera_confirmado: false },
        { producto_id: 'p2', cantidad: 3, gramos_confirmado: false, fuera_banda: false, fuera_confirmado: false }]))
      await abrirLugar('manager', 'u-otro')
      expect(screen.getByTestId('marca-unidad-p1').textContent).toBe('¿paquetes? confirmó 6000')
      expect(screen.getByTestId('fila-p1').textContent).not.toContain('¿son gramos?')
      expect(screen.queryByTestId('marca-unidad-p2')).toBeNull()
    })
    it('producto en g confirmado: sigue «¿son gramos? confirmó que sí»', async () => {
      H.lugaresLeer.mockResolvedValue(ok([{ ...CFG[0], productos: [{ id: 'p1', nombre: 'Harina ficticia', unidad: 'g', orden: 1 }] }]))
      H.lineasDeEnvio.mockImplementation(async () => ok([{ producto_id: 'p1', cantidad: 3, gramos_confirmado: true, fuera_banda: false, fuera_confirmado: false }]))
      await abrirLugar('manager', 'u-otro')
      expect(screen.getByTestId('marca-unidad-p1').textContent).toBe('¿son gramos? confirmó que sí')
    })
  })

  it('291: «Consumo» está al lado de Conteos y Stock y pide el consumo del área elegida (período por defecto)', async () => {
    H.conteoRevision.mockResolvedValue(ok([]))
    H_CONSUMO.mockResolvedValue({ ok: false, error: 'No tenés acceso al consumo de este local.', code: '42501' })
    const u = userEvent.setup()
    render(<InvRevisionConteos local="local-ficticio" rol="contador" usuario="u-c" />)
    await u.click(screen.getByRole('tab', { name: 'Cocina' }))
    await u.click(screen.getByRole('button', { name: 'Consumo' }))
    expect(await screen.findByText('No tenés acceso al consumo de este local.')).toBeTruthy()
    expect(H_CONSUMO).toHaveBeenCalledWith('local-ficticio', 'cocina', null, null)
  })
})
