// @vitest-environment happy-dom
// Mig 304 en pantalla: Consumo, Stock, detalle de un lugar, «Lugares» y «Ubicar productos» con un producto que se cuenta en
// Barra y en Cocina. Datos e ids ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const H = vi.hoisted(() => ({
  conteoAprobar: vi.fn(), conteoConfirmarFuera: vi.fn(), conteoPedirReconteo: vi.fn(), conteoRevision: vi.fn(), envioAprobadoPrevio: vi.fn(), fechasConEnvios: vi.fn(),
  lineasDeEnvio: vi.fn(), lugaresLeer: vi.fn(), misEmpleados: vi.fn(), movimientosFlujo: vi.fn(), productosPorId: vi.fn(), stockLeer: vi.fn(),
  lugarGuardar: vi.fn(), lugarBaja: vi.fn(), lugarProductos: vi.fn(), lugarCatalogo: vi.fn(),
  ubicarPendientes: vi.fn(), ubicar: vi.fn(), ubicarDeshacer: vi.fn(), ubicarBuscar: vi.fn(),
}))
const K = vi.hoisted(() => ({ compartidosLeer: vi.fn(), compartirProducto: vi.fn() }))
const CONSUMO = vi.hoisted(() => vi.fn())
// 307: por defecto, una base sin el cierre del jefe (nada cambia en estas pruebas)
vi.mock('../../../shared/api/invCierre', () => ({ cierreEstado: async () => ({ ok: false, falta: true, error: '' }), cierreReabrir: vi.fn(), cierreCorreo: vi.fn() }))
vi.mock('../../../shared/api/invConteo', () => H)
vi.mock('../../../shared/api/recetarioVinculos', () => ({ leerCandidatos: vi.fn(), ligarVenta: vi.fn() }))
vi.mock('../../../shared/api/invFuera', () => { const no = async () => ({ ok: false, falta: true, error: '' }); return { fueraCosto: no, fueraAparato: (_c: string, local: string, areas: string[]) => ({ modo: 'aparato', local, areas, leer: no, anotar: no, anular: no, comidaNueva: no }) } })   // base sin la 326: no se ofrece nada
vi.mock('../../../shared/api/invConteoExport', () => ({ conteosExportLeer: vi.fn() }))
vi.mock('../../../shared/api/invConsumo', () => ({ consumoLeer: CONSUMO, consumoProductoLeer: CONSUMO }))
vi.mock('../../../shared/api/invSinContar', () => ({ sinContarLeer: async () => ({ ok: false, error: 'sin datos' }) }))   // su prueba: SinContar.render
vi.mock('../../../shared/api/invCompartidos', () => K)
import { ConsumoArea } from './ConsumoArea'
import { InvLugares } from './InvLugares'
import { InvRevisionConteos } from './InvRevisionConteos'
import { InvUbicar } from './InvUbicar'
import { parsearConsumo } from './consumoLogica'
import { parsearStock } from './revisionLogica'

const ok = <T,>(data: T) => ({ ok: true as const, data })
const NO = { ok: false as const, code: '42501', error: 'sin acceso' }
const B = { id: 'LB', nombre: 'Heladera', area: 'barra' as const }
const C = { id: 'LC', nombre: 'Cámara', area: 'cocina' as const }
const fr = { productoId: 'fr', nombre: 'Fruta ficticia', marcado: true, lugares: [B, C], juntosDesde: '2026-01-01', juntosHasta: null }
const prod = (id: string, nombre: string, lugares: unknown[]) => ({ id, nombre, unidad: 'kg', area: 'general', lugares })

beforeEach(() => {
  K.compartidosLeer.mockResolvedValue(ok([fr]))
  H.ubicarPendientes.mockResolvedValue(ok({ puede: true, lugares: [{ id: 'LB', nombre: 'Heladera', orden: 1 }], porConfirmar: [], sinUbicar: [] }))
  H.misEmpleados.mockResolvedValue(ok([])); H.fechasConEnvios.mockResolvedValue(ok([])); H.productosPorId.mockResolvedValue(ok([]))
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('Consumo', () => {
  const fila = (p: Record<string, unknown>) => ({ producto_id: 'fr', nombre: 'Fruta ficticia', unidad: 'kg', habia: 10, entro: 5, quedo: 8, se_gasto: 7, colones: 700, costo: 100, motivo: 'ok', compartido: true, otras_areas: ['cocina'], ...p })
  const resp = (p: Record<string, unknown>) => parsearConsumo({ area: 'barra', desde: '2026-12-07', hasta: '2026-12-14', dias: 7, se_gasto_crc: 0, cobertura: { productos: 1, con_consumo: 1 },
    compartidos: { productos: 1, con_consumo: 1, negativos: 0, sin_costo: 0, se_gasto_crc: 700 }, fechas: [{ fecha: '2026-12-14', lugares: 1, sirven: 1 }, { fecha: '2026-12-07', lugares: 1, sirven: 1 }],
    productos: [fila({})], ...p })
  it('si lo único con colones es un compartido, el área es «—» (nunca «₡ 0») y la plata sale una vez en «Compartidos»', async () => {
    CONSUMO.mockResolvedValue(ok(resp({})))
    render(<ConsumoArea local="l" area="barra" />)
    expect((await screen.findByTestId('consumo-totales')).textContent).toMatch(/^Se gastó — ·/)
    expect(screen.getAllByTestId('consumo-compartidos')).toHaveLength(1)
    expect(screen.getByTestId('consumo-compartidos').textContent).toMatch(/se gastó ₡ 700.*fuera del total de Barra · 1 de 1 con consumo/)
    expect(screen.getByTestId('consumo-cobertura').textContent).toMatch(/incluye 1 compartido, que no suma/)
    expect(screen.getByTestId('consumo-fr').textContent).toMatch(/compartido con Cocina: el número es de las dos y no suma/)
    expect(CONSUMO).toHaveBeenCalledTimes(1)      // sin nada que falte en Cocina, no se mira la otra área
  })
  it('el negativo y el sin costo de un compartido se cuentan en su línea, no en la del área; sin gasto es «—»', async () => {
    CONSUMO.mockResolvedValue(ok(resp({ cobertura: { productos: 1, con_consumo: 1, negativos: 1, sin_costo: 0 }, compartidos: { productos: 1, con_consumo: 1, negativos: 1, sin_costo: 0, se_gasto_crc: null } })))
    render(<ConsumoArea local="l" area="barra" />)
    expect((await screen.findByTestId('consumo-totales')).textContent).not.toMatch(/negativo/)
    expect(screen.getByTestId('consumo-compartidos').textContent).toMatch(/se gastó — .*1 negativo sin sumar/)
  })
  it('gasto propio y compartido a la vez: el total del área es SOLO lo propio, nunca la suma', async () => {
    CONSUMO.mockResolvedValue(ok(resp({ se_gasto_crc: 500, cobertura: { productos: 2, con_consumo: 2 }, productos: [fila({}), fila({ producto_id: 'ro', nombre: 'Ron ficticio', se_gasto: 5, colones: 500, compartido: false, otras_areas: [] })] })))
    render(<ConsumoArea local="l" area="barra" />)
    expect((await screen.findByTestId('consumo-totales')).textContent).toMatch(/^Se gastó ₡ 500 ·/)
    expect(screen.getByTestId('consumo-compartidos').textContent).toMatch(/se gastó ₡ 700 /)
    expect(document.body.textContent).not.toMatch(/1.?200/)
  })
  it('compartido sin costo: «—» y «1 sin costo» en su línea, no en la del área', async () => {
    CONSUMO.mockResolvedValue(ok(resp({ cobertura: { productos: 1, con_consumo: 1, negativos: 0, sin_costo: 1 }, compartidos: { productos: 1, con_consumo: 1, negativos: 0, sin_costo: 1, se_gasto_crc: null }, productos: [fila({ colones: null, costo: null })] })))
    render(<ConsumoArea local="l" area="barra" />)
    expect((await screen.findByTestId('consumo-totales')).textContent).not.toMatch(/sin costo/)
    expect(screen.getByTestId('consumo-compartidos').textContent).toMatch(/se gastó — .*1 sin costo \(no suman\)/)
  })
  it('área nueva: el motivo dice que todavía no se contaba ahí; no va en «Sin contar» ni culpa a las fechas', async () => {
    CONSUMO.mockResolvedValue(ok(resp({ productos: [fila({ habia: null, se_gasto: null, colones: null, motivo: 'falta_a', faltan_desde: [{ lugar: 'Cámara', estado: 'todavia_no', area: 'cocina' }] })] })))
    render(<ConsumoArea local="l" area="barra" />)
    expect((await screen.findByTestId('consumo-motivo')).textContent).toBe('sin dato el Lunes 7 de diciembre: todavía no se contaba en «Cámara» (Cocina)')
    expect(screen.getByTestId('consumo-se-gasto').textContent).toBe('—')
    expect(screen.queryByTestId('consumo-falta-contar-desde')).toBeNull()
    expect(CONSUMO).toHaveBeenCalledTimes(1)
  })
  it('sin compartidos no aparece ninguna línea nueva', async () => {
    CONSUMO.mockResolvedValue(ok(resp({ se_gasto_crc: 700, compartidos: { productos: 0, se_gasto_crc: null }, productos: [fila({ compartido: false, otras_areas: [] })] })))
    render(<ConsumoArea local="l" area="barra" />)
    expect((await screen.findByTestId('consumo-totales')).textContent).toMatch(/^Se gastó ₡ 700/)
    expect(screen.queryByTestId('consumo-compartidos')).toBeNull()
    expect(document.body.textContent).not.toMatch(/ompartido/)
  })
  it('si Cocina contó en otra fecha, lo dice con las fechas; el lugar que falta lleva su área', async () => {
    const barra = resp({ cobertura: { productos: 1, con_consumo: 0, parcial: true }, productos: [fila({ quedo: null, se_gasto: null, colones: null, motivo: 'falta_b', faltan_hasta: [{ lugar: 'Cámara', estado: 'sin_contar', area: 'cocina' }] })] })
    CONSUMO.mockImplementation(async (_l: string, a: string) => ok(a === 'barra' ? barra : { ...barra, fechas: [{ fecha: '2026-12-13', lugares: 1, sirven: 1 }, { fecha: '2026-12-07', lugares: 1, sirven: 1 }] }))
    render(<ConsumoArea local="l" area="barra" />)
    expect((await screen.findByTestId('consumo-otras-fechas')).textContent).toMatch(/Barra contó el Lunes 14 de diciembre; Cocina no contó ese día \(su conteo más cercano es el Domingo 13 de diciembre\)/)
    expect(screen.getByTestId('consumo-falta-contar-hasta').textContent).toMatch(/Cocina: «Cámara» \(1\)$/)
    expect(screen.getByTestId('consumo-motivo').textContent).toMatch(/«Cámara» \(Cocina\) no se contó/)
  })
})

describe('Ver conteos', () => {
  const envio = { id: 'e1', lugar_id: 'LB', lugar: 'Heladera', tipo: 'completo', estado: 'vigente', enviado_en: '2026-12-14T14:00:00Z', recibido_en: '2026-12-14T14:00:00Z', conto: 'Ana F.', empleado_id: 'x',
    origen: 'sesion', sesion: null, aparato: null, aprobado_por: null, aprobado_en: null, lineas: 1, fuera_banda: 0, a_confirmar: 0, reconteo: null }
  const lin = (cantidad: number) => [{ producto_id: 'fr', cantidad, gramos_confirmado: false, fuera_banda: false, fuera_confirmado: false }]
  async function abrir() {
    H.lugaresLeer.mockResolvedValue(ok([{ id: 'LB', nombre: 'Heladera', orden: 1, productos: [{ id: 'fr', nombre: 'Fruta ficticia', unidad: 'kg', orden: 1 }] }]))
    H.conteoRevision.mockResolvedValue(ok([envio]))
    H.envioAprobadoPrevio.mockResolvedValue(ok({ id: 'e0', fecha: '2026-01-05' }))
    H.lineasDeEnvio.mockImplementation(async (id: string) => ok(lin(id === 'e1' ? 3 : 5)))
    H.movimientosFlujo.mockResolvedValue(ok([{ producto_id: 'fr', cantidad: 20, tipo: 'compra', estado: 'vigente', fecha: '2026-01-06', recibido_en: null }]))
    render(<InvRevisionConteos local="l" rol="owner" usuario="u" />)
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Heladera' }))
  }
  it('detalle: el consumo de un compartido es «—» con el motivo; el que no lo es, da su número', async () => {
    await abrir()
    const c = within(await screen.findByTestId('fila-fr')).getByTestId('consumo')
    expect(c.textContent).toBe('— · compartido con Cocina: se ve en «Consumo»')
    cleanup()
    K.compartidosLeer.mockResolvedValue(ok([]))
    await abrir()
    expect(within(await screen.findByTestId('fila-fr')).getByTestId('consumo').textContent).toBe('22')
  })
  it('detalle: cuenta la fecha del conteo anterior (5 de enero): si dejó de estar en las dos ese día, «—»; si fue el día antes, da su número', async () => {
    K.compartidosLeer.mockResolvedValue(ok([{ ...fr, juntosHasta: '2026-01-05' }]))
    await abrir()
    expect(within(await screen.findByTestId('fila-fr')).getByTestId('consumo').textContent).toMatch(/^— · compartido/)
    cleanup()
    K.compartidosLeer.mockResolvedValue(ok([{ ...fr, juntosHasta: '2026-01-04' }]))
    await abrir()
    expect(within(await screen.findByTestId('fila-fr')).getByTestId('consumo').textContent).toBe('22')
  })
  it('si no se sabe cuáles son compartidos, no muestra ninguna cuenta', async () => {
    K.compartidosLeer.mockResolvedValue({ ok: false, error: 'No se pudo leer qué productos se cuentan en Barra y en Cocina.' })
    await abrir()
    expect(await screen.findByText(/No se pudo leer qué productos se cuentan/)).toBeTruthy()
    expect(screen.queryByTestId('fila-fr')).toBeNull()
  })
  it('stock: «Compartido» con lo contado acá y sin número; no dice «sin regla»', async () => {
    H.lugaresLeer.mockResolvedValue(ok([])); H.conteoRevision.mockResolvedValue(ok([]))
    H.stockLeer.mockResolvedValue(ok(parsearStock({ ultima_ancla: '2026-12-14', productos: [{ producto_id: 'fr', nombre: 'Fruta ficticia', unidad: 'kg', ancla: '2026-12-14', conteo: 4, flujos: 20, stock: null, compartido: true, contado_aca: 4 }] })))
    render(<InvRevisionConteos local="l" rol="contador" usuario="u" />)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Stock' }))
    const f = within(await screen.findByTestId('stock-fr'))
    expect(f.getByText('Compartido')).toBeTruthy()
    expect(f.getByTestId('stock-contado-aca').textContent).toBe('contado acá: 4')
    expect(f.getByTestId('stock-valor').textContent).toBe('—')
    expect(f.queryByText('sin regla')).toBeNull()
    expect(screen.getByTestId('stock-compartidos')).toBeTruthy()
  })
})

describe('Lugares y orden', () => {
  async function editor(rol = 'manager', cat = [prod('fr', 'Fruta ficticia', [C]), prod('li', 'Limón ficticio', [C])], productos: unknown[] = []) {
    H.lugaresLeer.mockResolvedValue(ok([{ id: 'LB', nombre: 'Heladera', orden: 1, productos }]))
    H.lugarCatalogo.mockResolvedValue(ok(cat)); H.lugarProductos.mockResolvedValue(ok(1))
    const u = userEvent.setup()
    render(<InvLugares local="l" rol={rol} />)
    await u.click(screen.getByRole('tab', { name: 'Lugares y orden' }))
    await u.click(await screen.findByRole('button', { name: 'Heladera' }))
    return u
  }
  it('el marcado que está en Cocina se puede elegir y dice «también está en»; el no marcado, no, y al buscarlo dice por qué', async () => {
    const u = await editor()
    const b = await screen.findByRole('button', { name: /\+ Fruta ficticia.*también está en Cámara \(Cocina\)/ })
    expect(screen.queryByText(/Limón ficticio/)).toBeNull()
    await u.type(screen.getByLabelText('Agregar producto'), 'limón')
    expect(screen.getByTestId('en-la-otra-li').textContent).toMatch(/está en Cámara \(Cocina\)\. Se cuenta en una sola área, salvo que el dueño lo marque/)
    expect(screen.queryByRole('button', { name: /Limón/ })).toBeNull()
    await u.clear(screen.getByLabelText('Agregar producto'))
    await u.click(await screen.findByRole('button', { name: /\+ Fruta ficticia/ }))
    expect(b).toBeTruthy()
    await u.click(screen.getByRole('button', { name: 'Guardar lista y orden' }))
    await waitFor(() => expect(H.lugarProductos).toHaveBeenCalledWith('LB', ['fr']))
  })
  it('el jefe no lee la lista: no se ofrece, y dice dónde está y que lo ubica la gerencia', async () => {
    K.compartidosLeer.mockResolvedValue(NO)
    const u = await editor('barman')
    await u.type(await screen.findByLabelText('Agregar producto'), 'fruta')
    expect((await screen.findByTestId('en-la-otra-fr')).textContent).toMatch(/está en Cámara \(Cocina\)\. Si también va en Barra, lo ubica la gerencia/)
    expect(screen.queryByRole('button', { name: /Fruta/ })).toBeNull()
  })
  it('sacar un compartido avisa antes de guardar; sacar uno común, no', async () => {
    const u = await editor('manager', [prod('fr', 'Fruta ficticia', [B, C]), prod('ro', 'Ron ficticio', [B])],
      [{ id: 'fr', nombre: 'Fruta ficticia', unidad: 'kg', orden: 1 }, { id: 'ro', nombre: 'Ron ficticio', unidad: 'kg', orden: 2 }])
    await screen.findByText(/Nada para agregar/)
    await u.click(screen.getByRole('button', { name: 'Sacar Ron ficticio' }))
    expect(screen.queryByText(/cuenta como gastado/)).toBeNull()
    await u.click(screen.getByRole('button', { name: 'Sacar Fruta ficticia' }))
    expect(screen.getByText(/«Fruta ficticia»: .*lo que queda en Barra cuenta como gastado\. Primero contá o pasá lo que queda/)).toBeTruthy()
  })
  it('dar de baja el único lugar del área con un compartido también avisa', async () => {
    H.lugaresLeer.mockResolvedValue(ok([{ id: 'LB', nombre: 'Heladera', orden: 1, productos: [{ id: 'fr', nombre: 'Fruta ficticia', unidad: 'kg', orden: 1 }] }]))
    const u = userEvent.setup()
    render(<InvLugares local="l" rol="owner" />)
    await u.click(screen.getByRole('tab', { name: 'Lugares y orden' }))
    await u.click(await screen.findByRole('button', { name: 'Dar de baja' }))
    expect((await screen.findByTestId('baja-compartidos')).textContent).toMatch(/Fruta ficticia\. Lo que queda acá cuenta como gastado/)
  })
})

describe('Ubicar productos', () => {
  async function buscar(lugares: unknown[], area: 'barra' | 'cocina' = 'barra') {
    H.ubicarBuscar.mockResolvedValue(ok([prod('fr', 'Fruta ficticia', lugares)]))
    H.ubicar.mockResolvedValue(ok({ accion: 'A', productoId: 'fr', lugares: [] }))
    const u = userEvent.setup()
    render(<InvUbicar local="l" area={area} />)
    await u.click(await screen.findByRole('tab', { name: 'Buscar producto' }))
    await u.type(screen.getByLabelText('Buscar producto'), 'fruta')
    await screen.findByText('Fruta ficticia')
    return u
  }
  it('el marcado que está en Cocina se ubica en Barra y dice dónde más está', async () => {
    const u = await buscar([C])
    expect(screen.getByText(/No está en ningún lugar de Barra\. También está en: Cámara \(Cocina\)/)).toBeTruthy()
    await u.click(screen.getByRole('button', { name: 'Elegir lugares: Fruta ficticia' }))
    await u.click(screen.getByRole('checkbox', { name: 'Heladera · Fruta ficticia' }))
    await u.click(screen.getByRole('button', { name: 'Guardar lugares de Fruta ficticia' }))
    expect(H.ubicar).toHaveBeenCalledWith({ local: 'l', area: 'barra', producto: 'fr', accion: 'aca', de: null, a: 'LB' })
  })
  it('el no marcado sigue solo para leer', async () => {
    K.compartidosLeer.mockResolvedValue(ok([]))
    await buscar([C])
    expect(screen.getByText(/Se cuenta en Cocina: se cambia desde esa área/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Elegir lugares/ })).toBeNull()
  })
  it('el jefe (no lee la lista): sin botón que la base va a rechazar; dice dónde está y quién lo ubica', async () => {
    K.compartidosLeer.mockResolvedValue(NO)
    await buscar([C])
    expect(screen.getByText(/También está en: Cámara \(Cocina\)\. Si también va en Barra, lo ubica la gerencia/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Fruta ficticia/ })).toBeNull()
    expect(screen.queryByText('sin acceso')).toBeNull()
  })
  it('el jefe sí maneja en su área el que ya está en las dos', async () => {
    K.compartidosLeer.mockResolvedValue(NO)
    await buscar([B, C])
    expect(screen.getByRole('button', { name: 'Elegir lugares: Fruta ficticia' })).toBeTruthy()
  })
  it('si la gerencia no pudo leer la lista (sin señal), lo dice', async () => {
    K.compartidosLeer.mockResolvedValue({ ok: false, red: true, error: 'Sin señal: probá de nuevo en un rato.' })
    await buscar([C])
    expect(screen.getByText('Sin señal: probá de nuevo en un rato.')).toBeTruthy()
  })
  it('sacarlo del área pide confirmar; «Cancelar» no guarda nada', async () => {
    const u = await buscar([B, C])
    await u.click(screen.getByRole('button', { name: 'Sacar Fruta ficticia de Heladera' }))
    expect(H.ubicar).not.toHaveBeenCalled()
    expect(within(screen.getByTestId('confirmar-sacar')).getByText(/cuenta como gastado\. Primero contá o pasá/)).toBeTruthy()
    await u.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(H.ubicar).not.toHaveBeenCalled()
    await u.click(screen.getByRole('button', { name: 'Sacar Fruta ficticia de Heladera' }))
    await u.click(screen.getByRole('button', { name: 'Sacarlo igual' }))
    expect(H.ubicar).toHaveBeenCalledWith({ local: 'l', area: 'barra', producto: 'fr', accion: 'sacar', de: 'LB', a: null })
  })
  it('desmarcar todas las casillas también pide confirmar; uno que está solo en Barra sale sin preguntar', async () => {
    const u = await buscar([B, C])
    await u.click(screen.getByRole('button', { name: 'Elegir lugares: Fruta ficticia' }))
    await u.click(screen.getByRole('checkbox', { name: 'Heladera · Fruta ficticia' }))
    await u.click(screen.getByRole('button', { name: 'Guardar lugares de Fruta ficticia' }))
    expect(screen.getByTestId('confirmar-sacar')).toBeTruthy()
    expect(H.ubicar).not.toHaveBeenCalled()
    cleanup()
    const v = await buscar([B])
    await v.click(screen.getByRole('button', { name: 'Sacar Fruta ficticia de Heladera' }))
    expect(H.ubicar).toHaveBeenCalledTimes(1)
  })
  it('«✗ No se guarda en Barra» de uno agregado desde la tablet y que está en Cocina pide confirmar', async () => {
    H.ubicarPendientes.mockResolvedValue(ok({ puede: true, lugares: [{ id: 'LB', nombre: 'Heladera', orden: 1 }], sinUbicar: [],
      porConfirmar: [{ productoId: 'fr', nombre: 'Fruta ficticia', unidad: 'kg', lugarId: 'LB', fuente: 'aparato', nombreOrigen: null, yaEn: [C] }] }))
    H.ubicar.mockResolvedValue(ok({ accion: 'A', productoId: 'fr', lugares: [C] }))
    const u = userEvent.setup()
    render(<InvUbicar local="l" area="barra" />)
    await u.click(await screen.findByRole('button', { name: 'No se guarda en Barra: Fruta ficticia' }))
    expect(H.ubicar).not.toHaveBeenCalled()
    await u.click(screen.getByRole('button', { name: 'Sacarlo igual' }))
    expect(H.ubicar).toHaveBeenCalledWith(expect.objectContaining({ accion: 'fuera', producto: 'fr' }))
  })
})
