// @vitest-environment happy-dom
// Inventario C2 · «Lugares»: el jefe de Barra no configura Cocina (la base responde 42501 y la pantalla no deja
// crear ni ordenar), y el orden se guarda como el de la lista. Datos e ids ficticios.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const H = vi.hoisted(() => ({
  lugaresLeer: vi.fn(), lugarGuardar: vi.fn(), lugarBaja: vi.fn(), lugarProductos: vi.fn(), lugarCatalogo: vi.fn(),
  ubicarPendientes: vi.fn(async () => ({ ok: true, data: { puede: true, lugares: [], porConfirmar: [], sinUbicar: [] } })),
  ubicar: vi.fn(), ubicarDeshacer: vi.fn(),
}))
vi.mock('../../../shared/api/invCompartidos', () => ({ compartidosLeer: vi.fn(async () => ({ ok: true, data: [] })), compartirProducto: vi.fn() }))   // 304
vi.mock('../../../shared/api/invConteo', () => H)
import { InvLugares } from './InvLugares'

const BARRA = [{ id: 'L1', nombre: 'Estante A', orden: 1, productos: [
  { id: 'p1', nombre: 'Ron ficticio', unidad: 'botella', orden: 1 }, { id: 'p2', nombre: 'Gin ficticio', unidad: 'botella', orden: 2 }] }]

afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('InvLugares', () => {
  it('EL JEFE DE BARRA NO CONFIGURA COCINA: ve el «no podés» de la base y ningún botón para crear', async () => {
    H.lugaresLeer.mockImplementation(async (_l: string, area: string) => area === 'barra'
      ? { ok: true, data: BARRA }
      : { ok: false, code: '42501', error: 'No podés configurar los lugares de cocina en este local.' })
    const u = userEvent.setup()
    render(<InvLugares local="local-ficticio" rol="barman" />)
    await u.click(screen.getByRole('tab', { name: 'Lugares y orden' }))
    expect(await screen.findByRole('button', { name: 'Estante A' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Crear' })).toBeTruthy()
    await u.click(screen.getByRole('tab', { name: 'Cocina' }))
    expect(await screen.findByText(/No podés configurar los lugares de cocina/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Crear' })).toBeNull()
    expect(screen.queryByText('Estante A')).toBeNull()
    expect(H.lugarGuardar).not.toHaveBeenCalled()
  })

  it('EL JEFE DE BARRA SUMA UN PRODUCTO NUEVO (mig 247): ve los de su área que no están en ningún lugar, no los de la otra área', async () => {
    H.lugaresLeer.mockResolvedValue({ ok: true, data: BARRA })
    H.lugarProductos.mockResolvedValue({ ok: true, data: 3 })
    H.lugarCatalogo.mockResolvedValue({ ok: true, data: [
      { id: 'p1', nombre: 'Ron ficticio', unidad: 'botella', area: 'barra', lugares: [{ id: 'L1', nombre: 'Estante A', area: 'barra' }] },
      { id: 'p3', nombre: 'Vermut ficticio', unidad: 'botella', area: 'barra', lugares: [] },
      { id: 'p4', nombre: 'Limón ficticio', unidad: 'ud', area: 'general', lugares: [{ id: 'LC', nombre: 'Cámara', area: 'cocina' }] },
      { id: 'p5', nombre: 'Hielo ficticio', unidad: 'ud', area: 'general', lugares: [{ id: 'L2', nombre: 'Heladera', area: 'barra' }] },
    ] })
    const u = userEvent.setup()
    render(<InvLugares local="local-ficticio" rol="barman" />)
    await u.click(screen.getByRole('tab', { name: 'Lugares y orden' }))
    await u.click(await screen.findByRole('button', { name: 'Estante A' }))
    expect(H.lugarCatalogo).toHaveBeenCalledWith('local-ficticio', 'barra')
    expect(await screen.findByRole('button', { name: /\+ Vermut ficticio/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /\+ Hielo ficticio.*ya en Heladera/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Limón ficticio/ })).toBeNull()       // se cuenta en Cocina
    expect(screen.queryByRole('button', { name: /\+ Ron ficticio/ })).toBeNull()      // ya está en este lugar
    await u.click(screen.getByRole('button', { name: /\+ Vermut ficticio/ }))
    await u.click(screen.getByRole('button', { name: 'Guardar lista y orden' }))
    await waitFor(() => expect(H.lugarProductos).toHaveBeenCalledWith('L1', ['p1', 'p2', 'p3']))
  })

  it('el orden de la estantería se guarda tal cual la lista (▲ ▼)', async () => {
    H.lugaresLeer.mockResolvedValue({ ok: true, data: BARRA })
    H.lugarProductos.mockResolvedValue({ ok: true, data: 2 })
    H.lugarCatalogo.mockResolvedValue({ ok: true, data: [] })
    const u = userEvent.setup()
    render(<InvLugares local="local-ficticio" rol="manager" />)
    await u.click(screen.getByRole('tab', { name: 'Lugares y orden' }))
    await u.click(await screen.findByRole('button', { name: 'Estante A' }))
    await u.click(screen.getByRole('button', { name: 'Bajar Ron ficticio' }))
    await u.click(screen.getByRole('button', { name: 'Guardar lista y orden' }))
    await waitFor(() => expect(H.lugarProductos).toHaveBeenCalledWith('L1', ['p2', 'p1']))
  })

  it('contador: solo lectura (sin crear, sin ordenar)', async () => {
    H.lugaresLeer.mockResolvedValue({ ok: true, data: BARRA })
    render(<InvLugares local="local-ficticio" rol="contador" />)
    expect(await screen.findByRole('button', { name: 'Estante A' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Crear' })).toBeNull()
    expect(screen.queryByText('Renombrar')).toBeNull()
    expect(H.lugarCatalogo).not.toHaveBeenCalled()
    // arranca en «Lugares y orden»; «Ubicar productos» se ve (sin botones: lo decide la base con «puede»)
    expect(screen.getByRole('tab', { name: 'Lugares y orden' }).getAttribute('aria-selected')).toBe('true')
    expect(H.ubicarPendientes).not.toHaveBeenCalled()
    await userEvent.setup().click(screen.getByRole('tab', { name: 'Ubicar productos' }))
    await waitFor(() => expect(H.ubicarPendientes).toHaveBeenCalledWith('local-ficticio', 'barra'))
  })

  it('arranca en «Ubicar productos» para el jefe (lo que más usa)', async () => {
    H.lugaresLeer.mockResolvedValue({ ok: true, data: BARRA })
    render(<InvLugares local="local-ficticio" rol="barman" />)
    expect(screen.getByRole('tab', { name: 'Ubicar productos' }).getAttribute('aria-selected')).toBe('true')
    await waitFor(() => expect(H.ubicarPendientes).toHaveBeenCalledWith('local-ficticio', 'barra'))
  })
})
