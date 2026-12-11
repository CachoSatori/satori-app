// @vitest-environment happy-dom
// «Ubicar productos» (mig 251): lista simple con tres botones, «Faltan N», deshacer, sin ubicar con «Estoy en…»,
// buscar y mover. La base decide permisos y áreas (acá se simula su respuesta). Datos e ids ficticios.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { parsearPendientes } from '../../../shared/api/invConteo'

const H = vi.hoisted(() => ({ ubicarPendientes: vi.fn(), ubicar: vi.fn(), ubicarDeshacer: vi.fn(), ubicarBuscar: vi.fn() }))
vi.mock('../../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../../shared/api/invConteo', async orig => ({ ...(await orig<typeof import('../../../shared/api/invConteo')>()), ...H }))
import { InvUbicar } from './InvUbicar'

const LUGARES = [{ id: 'L1', nombre: 'Estante ficticio', orden: 1 }, { id: 'L2', nombre: 'Heladera ficticia', orden: 2 }]
const PEND = (puede = true) => ({
  puede,
  lugares: LUGARES,
  porConfirmar: [
    { productoId: 'p1', nombre: 'Ron ficticio', unidad: 'botella', lugarId: 'L1', fuente: 'planilla', nombreOrigen: null,
      yaEn: [{ id: 'L2', nombre: 'Heladera ficticia', area: 'barra' }] },
    { productoId: 'p2', nombre: 'Limón ficticio', unidad: 'ud', lugarId: 'L2', fuente: 'sugerencia', nombreOrigen: 'Limones planilla', yaEn: [] },
  ],
  sinUbicar: [{ productoId: 'p3', nombre: 'Vermut ficticio', unidad: 'botella' }],
})
const ok = <T,>(data: T) => ({ ok: true as const, data })
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('InvUbicar · por confirmar', () => {
  it('«Faltan N», un producto por fila con su lugar; «✓ Va acá» asigna EXACTAMENTE ese lugar y pasa al siguiente', async () => {
    H.ubicarPendientes.mockResolvedValue(ok(PEND()))
    H.ubicar.mockResolvedValue(ok({ accion: 'A1', productoId: 'p1', lugares: [
      { id: 'L1', nombre: 'Estante ficticio', area: 'barra' }, { id: 'L2', nombre: 'Heladera ficticia', area: 'barra' }] }))
    const u = userEvent.setup()
    render(<InvUbicar local="loc" area="barra" />)
    expect(await screen.findByText('Faltan 2')).toBeTruthy()
    expect(screen.getByText(/en la planilla: «Limones planilla»/)).toBeTruthy()
    // «también está en» en cada fila: solo donde hay otro lugar
    expect(screen.getAllByText(/^También está en:/).map(x => x.textContent)).toEqual(['También está en: Heladera ficticia'])
    await u.click(screen.getByRole('button', { name: 'Va acá: Ron ficticio' }))
    expect(H.ubicar).toHaveBeenCalledWith({ local: 'loc', area: 'barra', producto: 'p1', accion: 'aca', de: 'L1', a: 'L1' })
    expect(await screen.findByText('Faltan 1')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Va acá: Ron ficticio' })).toBeNull()
    expect(screen.getByRole('status').textContent).toMatch(/«Ron ficticio» va en Estante ficticio\. También está en: Heladera ficticia\./)
  })

  it('«Otro lugar» pide el lugar y mueve de la sugerencia al elegido; «✗» lo saca del área', async () => {
    H.ubicarPendientes.mockResolvedValue(ok(PEND()))
    H.ubicar.mockResolvedValue(ok({ accion: 'A2', productoId: 'p2', lugares: [] }))
    const u = userEvent.setup()
    render(<InvUbicar local="loc" area="barra" />)
    await u.click(await screen.findByRole('button', { name: 'Otro lugar: Limón ficticio' }))
    const sel = screen.getByRole('combobox', { name: 'Otro lugar para Limón ficticio' })
    expect(within(sel).queryByRole('option', { name: 'Heladera ficticia' })).toBeNull()   // el sugerido no se ofrece
    await u.selectOptions(sel, 'L1')
    expect(H.ubicar).toHaveBeenLastCalledWith({ local: 'loc', area: 'barra', producto: 'p2', accion: 'otro', de: 'L2', a: 'L1' })
    await u.click(await screen.findByRole('button', { name: 'No se guarda en Barra: Ron ficticio' }))
    expect(H.ubicar).toHaveBeenLastCalledWith({ local: 'loc', area: 'barra', producto: 'p1', accion: 'fuera', de: 'L1', a: null })
    expect(await screen.findByText('No falta nada por confirmar.')).toBeTruthy()
  })

  it('«Deshacer» llama a la base con el último toque y vuelve a leer la lista (queda como estaba)', async () => {
    H.ubicarPendientes.mockResolvedValue(ok(PEND()))
    H.ubicar.mockResolvedValue(ok({ accion: 'A9', productoId: 'p1', lugares: [] }))
    H.ubicarDeshacer.mockResolvedValue(ok({ accion: 'A9', productoId: 'p1', lugares: [] }))
    const u = userEvent.setup()
    render(<InvUbicar local="loc" area="barra" />)
    await u.click(await screen.findByRole('button', { name: 'Va acá: Ron ficticio' }))
    expect(await screen.findByText('Faltan 1')).toBeTruthy()
    await u.click(screen.getByRole('button', { name: 'Deshacer' }))
    expect(H.ubicarDeshacer).toHaveBeenCalledWith('A9')
    expect(await screen.findByText('Faltan 2')).toBeTruthy()
    expect(H.ubicarPendientes).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('button', { name: 'Deshacer' })).toBeNull()
  })

  it('si la base rechaza (área del producto, 247) se muestra su motivo y la fila NO se va', async () => {
    H.ubicarPendientes.mockResolvedValue(ok(PEND()))
    H.ubicar.mockResolvedValue({ ok: false, code: '22023', error: 'El producto «Ron ficticio» es de cocina: no va en un lugar de barra.' })
    const u = userEvent.setup()
    render(<InvUbicar local="loc" area="barra" />)
    await u.click(await screen.findByRole('button', { name: 'Va acá: Ron ficticio' }))
    expect(await screen.findByText(/es de cocina: no va en un lugar de barra/)).toBeTruthy()
    expect(screen.getByText('Faltan 2')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Deshacer' })).toBeNull()
  })

  it('EL JEFE DE BARRA NO VE COCINA: con el «no podés» de la base no hay ni lista ni botones', async () => {
    H.ubicarPendientes.mockResolvedValue({ ok: false, code: '42501', error: 'No podés ubicar los productos de cocina en este local.' })
    render(<InvUbicar local="loc" area="cocina" />)
    expect(await screen.findByText(/No podés ubicar los productos de cocina/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Va acá/ })).toBeNull()
    expect(H.ubicar).not.toHaveBeenCalled()
  })
})

describe('InvUbicar · contador (solo lectura)', () => {
  it('con «puede» = false ve por confirmar, sin ubicar y buscar con «también está en», SIN un solo botón de cambio', async () => {
    H.ubicarPendientes.mockResolvedValue(ok(PEND(false)))
    H.ubicarBuscar.mockResolvedValue(ok([
      { id: 'p5', nombre: 'Hielo ficticio', unidad: 'ud', area: 'general', lugares: [{ id: 'L1', nombre: 'Estante ficticio', area: 'barra' }] },
      { id: 'p6', nombre: 'Hierbabuena ficticia', unidad: 'ud', area: 'general', lugares: [{ id: 'LC', nombre: 'Cámara', area: 'cocina' }] },
    ]))
    const u = userEvent.setup()
    render(<InvUbicar local="loc" area="barra" />)
    expect(await screen.findByText('Faltan 2')).toBeTruthy()
    expect(screen.getByTestId('ubi-solo-lectura')).toBeTruthy()
    expect(screen.getByText('Ron ficticio')).toBeTruthy()
    expect(screen.getByText('También está en: Heladera ficticia')).toBeTruthy()
    const sinCambios = () => screen.queryAllByRole('button').filter(b => !/^(Por confirmar|Sin ubicar|Buscar producto)/.test(b.textContent ?? ''))
    expect(sinCambios()).toEqual([])
    await u.click(screen.getByRole('tab', { name: 'Sin ubicar · 1' }))
    expect(screen.getByText('Vermut ficticio')).toBeTruthy()
    expect(screen.queryByRole('combobox', { name: /Estoy en/ })).toBeNull()
    expect(sinCambios()).toEqual([])
    await u.click(screen.getByRole('tab', { name: 'Buscar producto' }))
    await u.type(screen.getByLabelText('Buscar producto'), 'hie')
    expect(await screen.findByText('Está en: Estante ficticio')).toBeTruthy()
    expect(screen.getByText(/También está en: Cámara \(Cocina\)/)).toBeTruthy()
    expect(sinCambios()).toEqual([])
    expect(H.ubicarBuscar).toHaveBeenCalledWith('loc', 'barra')
    expect(H.ubicar).not.toHaveBeenCalled()
  })
})

describe('InvUbicar · sin ubicar y buscar', () => {
  it('sin ubicar: «✓ Va acá» espera «Estoy en…» y asigna ese lugar', async () => {
    H.ubicarPendientes.mockResolvedValue(ok(PEND()))
    H.ubicar.mockResolvedValue(ok({ accion: 'A3', productoId: 'p3', lugares: [] }))
    const u = userEvent.setup()
    render(<InvUbicar local="loc" area="barra" />)
    await u.click(await screen.findByRole('tab', { name: 'Sin ubicar · 1' }))
    const si = screen.getByRole('button', { name: 'Va acá: Vermut ficticio' }) as HTMLButtonElement
    expect(si.disabled).toBe(true)
    await u.selectOptions(screen.getByRole('combobox', { name: /Estoy en/ }), 'L2')
    await u.click(si)
    expect(H.ubicar).toHaveBeenCalledWith({ local: 'loc', area: 'barra', producto: 'p3', accion: 'aca', de: null, a: 'L2' })
    expect(await screen.findByText('Todos los productos de Barra tienen lugar.')).toBeTruthy()
  })

  it('buscar: muestra dónde está; mover de un lugar a otro, sacar y sumar; lo de la otra área solo se lee', async () => {
    H.ubicarPendientes.mockResolvedValue(ok(PEND()))
    H.ubicar.mockResolvedValue(ok({ accion: 'A4', productoId: 'p5', lugares: [] }))
    H.ubicarBuscar.mockResolvedValue(ok([
      { id: 'p5', nombre: 'Hielo ficticio', unidad: 'ud', area: 'general', lugares: [{ id: 'L1', nombre: 'Estante ficticio', area: 'barra' }] },
      { id: 'p6', nombre: 'Hierbabuena ficticia', unidad: 'ud', area: 'general', lugares: [{ id: 'LC', nombre: 'Cámara', area: 'cocina' }] },
    ]))
    const u = userEvent.setup()
    render(<InvUbicar local="loc" area="barra" />)
    await u.click(await screen.findByRole('tab', { name: 'Buscar producto' }))
    await u.type(screen.getByLabelText('Buscar producto'), 'hie')
    expect(await screen.findByText('Está en: Estante ficticio')).toBeTruthy()
    expect(screen.getByText(/También está en: Cámara \(Cocina\)\. Se cuenta en Cocina/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Hierbabuena/ })).toBeNull()
    await u.click(screen.getByRole('button', { name: 'Mover Hielo ficticio de Estante ficticio' }))
    await u.selectOptions(screen.getByRole('combobox', { name: 'Mover Hielo ficticio a' }), 'L2')
    expect(H.ubicar).toHaveBeenLastCalledWith({ local: 'loc', area: 'barra', producto: 'p5', accion: 'otro', de: 'L1', a: 'L2' })
    await waitFor(() => expect(H.ubicarBuscar).toHaveBeenCalledTimes(2))   // vuelve a leer dónde está
    await u.type(screen.getByLabelText('Buscar producto'), 'hie')
    await u.click(await screen.findByRole('button', { name: 'Sacar Hielo ficticio de Estante ficticio' }))
    expect(H.ubicar).toHaveBeenLastCalledWith({ local: 'loc', area: 'barra', producto: 'p5', accion: 'sacar', de: 'L1', a: null })
  })
})

describe('parsearPendientes · ni costo ni stock', () => {
  it('lista blanca: lo que no es nombre, unidad o lugar se descarta', () => {
    const p = parsearPendientes({
      lugares: [{ id: 'L1', nombre: 'E', orden: 1, costo: 9 }],
      por_confirmar: [{ producto_id: 'p1', nombre: 'R', unidad: 'ud', lugar_id: 'L1', fuente: 'planilla', nombre_origen: null, costo_manual: 4321, stock: 7,
        ya_en: [{ id: 'L2', nombre: 'H', area: 'barra', costo: 4321 }, { id: 'X', nombre: 'Y', area: 'patio' }] }],
      sin_ubicar: [{ producto_id: 'p3', nombre: 'V', unidad: 'ud', proveedor: 'X' }], stock: 1,
    })
    expect(JSON.stringify(p)).not.toMatch(/4321|costo|stock|proveedor/)
    expect(p.porConfirmar[0]).toEqual({ productoId: 'p1', nombre: 'R', unidad: 'ud', lugarId: 'L1', fuente: 'planilla', nombreOrigen: null,
      yaEn: [{ id: 'L2', nombre: 'H', area: 'barra' }] })
    expect(p.puede).toBe(false)   // sin «puede: true» explícito de la base, no hay botones
    expect(parsearPendientes({ puede: 'true' }).puede).toBe(false)
    expect(parsearPendientes({ puede: true }).puede).toBe(true)
  })
})
