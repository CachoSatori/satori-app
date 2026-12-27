// @vitest-environment happy-dom
// Inventario · «Contar» con sesión (mig 256, M1 del verificador del #527): la pantalla ofrece SOLO las áreas que la base
// dice que la sesión cuenta en ese local (barman → Barra; cocina → Cocina; gerencia → las dos). Sin ninguna, lo avisa.
// Si no se puede leer (sin señal o base sin la 256), muestra las dos como antes: la base sigue frenando. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

const H = vi.hoisted(() => ({
  misLocales: vi.fn(), conteoMisAreas: vi.fn(), conteoCatalogo: vi.fn(), conteoEnviar: vi.fn(), conteoVezPasada: vi.fn(),
  lugaresLeer: vi.fn(), ubicarPendientes: vi.fn(),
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
import InvConteos from './InvConteos'

const ok = <T,>(data: T) => ({ ok: true, data })

beforeEach(() => {
  localStorage.clear()
  H.misLocales.mockResolvedValue(ok([{ id: 'local-ficticio', nombre: 'Local Ficticio' }]))
  H.conteoCatalogo.mockResolvedValue({ ok: false, error: 'no se usa en esta prueba' })
  H.lugaresLeer.mockResolvedValue(ok([]))
  H.ubicarPendientes.mockResolvedValue({ ok: false, error: 'no se usa' })
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('InvConteos · Contar (256)', () => {
  it('BARMAN: solo «Barra»; nunca el botón «Cocina» (la pide por local)', async () => {
    H.conteoMisAreas.mockResolvedValue(ok(['barra']))
    render(<InvConteos rol="barman" usuario="u-ficticio" />)
    // con una sola área entra directo: no hay que elegir
    expect(await screen.findByText(/no se usa en esta prueba/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Cocina' })).toBeNull()
    expect(screen.queryByText('¿Qué vas a contar?')).toBeNull()
    expect(H.conteoMisAreas).toHaveBeenCalledWith('local-ficticio')
    expect(H.conteoCatalogo).toHaveBeenCalledWith('local-ficticio', 'barra')
    expect(H.conteoCatalogo).not.toHaveBeenCalledWith('local-ficticio', 'cocina')
  })

  it('GERENCIA: las dos áreas para elegir', async () => {
    H.conteoMisAreas.mockResolvedValue(ok(['barra', 'cocina']))
    render(<InvConteos rol="manager" usuario="u-ficticio" />)
    expect(await screen.findByText('¿Qué vas a contar?')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Barra' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Cocina' })).toBeTruthy()
  })

  it('SIN ÁREAS (p. ej. salonero sin marca de jefe): lo avisa y no ofrece ninguna', async () => {
    H.conteoMisAreas.mockResolvedValue(ok([]))
    render(<InvConteos rol="salonero" usuario="u-ficticio" />)
    expect(await screen.findByText('No contás ninguna área en este local.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Barra' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Cocina' })).toBeNull()
  })

  it('si no se puede leer (sin señal o base vieja), las dos como antes (la base sigue frenando)', async () => {
    H.conteoMisAreas.mockResolvedValue({ ok: false, error: 'Sin señal: probá de nuevo en un rato.', red: true })
    render(<InvConteos rol="barman" usuario="u-ficticio" />)
    expect(await screen.findByText('¿Qué vas a contar?')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Cocina' })).toBeTruthy()
  })

  it('el CONTADOR no tiene «Contar»: ni siquiera pregunta las áreas', async () => {
    render(<InvConteos rol="contador" usuario="u-ficticio" />)
    expect(await screen.findByText('Local Ficticio')).toBeTruthy()
    expect(H.conteoMisAreas).not.toHaveBeenCalled()
  })
})
