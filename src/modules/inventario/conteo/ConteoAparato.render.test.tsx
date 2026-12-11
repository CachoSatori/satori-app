// @vitest-environment happy-dom
// Inventario C2 · habilitar de nuevo el aparato: lo trabado por credencial sale solo (mismo id) y la credencial vieja
// solo se pisa si la nueva quedó guardada. Datos e ids ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const H = vi.hoisted(() => ({
  aparatoActivar: vi.fn(), aparatoCatalogo: vi.fn(), aparatoEnviar: vi.fn(), aparatoVezPasada: vi.fn(),
}))
vi.mock('../../../shared/api/invConteo', () => H)
// la escritura de la credencial nueva puede fallar (storage lleno o privado): se simula en el módulo del aparato
const G = vi.hoisted(() => ({ fallaGuardar: false }))
vi.mock('./almacenAparato', async orig => {
  const m = await orig<typeof import('./almacenAparato')>()
  return { ...m, guardarCredencial: (c: Parameters<typeof m.guardarCredencial>[0]) => (G.fallaGuardar ? false : m.guardarCredencial(c)) }
})
import ConteoAparato from './ConteoAparato'
import { CLAVE_COLA, TEXTO_POR_CREDENCIAL, type ItemCola } from './colaConteo'

const VIEJA = { credencial: 'v'.repeat(64), local: 'local-ficticio', areas: ['barra'], nombre: 'Tablet', vence_en: '2027-01-01' }
const TRABADO: ItemCola = {
  id: '00000000-0000-4000-8000-0000000000c1', modo: 'aparato', local: 'local-ficticio', area: 'barra', fecha_catalogo: '2026-12-07',
  creado_en: 'x', intentos: 1, estado: 'rechazado', por_credencial: true, motivo: TEXTO_POR_CREDENCIAL,
  envio: { id: '00000000-0000-4000-8000-0000000000c1', lugar_id: 'L1', empleado_id: 'e1', tipo: 'completo', enviado_en: '2026-12-07T13:00:00Z',
    lineas: [{ producto_id: 'p1', cantidad: 3, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: false }] },
}
const CAT = { ok: true, data: { local: 'local-ficticio', area: 'barra', hoy: '2026-12-07', fecha_conteo: '2026-12-07', abierta: true,
  empleados: [{ id: 'e1', nombre: 'Ana P.' }], lugares: [{ id: 'L1', nombre: 'Estante', orden: 1, envio: null, productos: [] }] } }

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem(CLAVE_COLA, JSON.stringify([TRABADO]))
  H.aparatoActivar.mockResolvedValue({ ok: true, data: { credencial: 'n'.repeat(64), local: 'local-ficticio', areas: ['barra'], nombre: 'Tablet', vence_en: '2027-06-01' } })
  H.aparatoCatalogo.mockResolvedValue(CAT)
  H.aparatoEnviar.mockResolvedValue({ tipo: 'ok', repetido: false, tipo_guardado: 'completo' })
})
afterEach(() => { cleanup(); G.fallaGuardar = false; vi.clearAllMocks() })

describe('ConteoAparato · habilitar de nuevo', () => {
  it('lo rechazado por credencial vuelve a pendiente y sale solo, con el MISMO id', async () => {
    const u = userEvent.setup()
    render(<ConteoAparato />)
    await u.type(screen.getByLabelText('Código'), 'K7PQ3MZX')
    await u.click(screen.getByRole('button', { name: 'Habilitar' }))
    await waitFor(() => expect(H.aparatoEnviar).toHaveBeenCalledTimes(1))
    expect(H.aparatoEnviar).toHaveBeenCalledWith('n'.repeat(64), expect.objectContaining({ id: TRABADO.id }))
    await waitFor(() => expect(JSON.parse(localStorage.getItem(CLAVE_COLA) ?? '[]')).toEqual([]))
  })

  it('si la credencial nueva no se puede guardar, la vieja queda y nada se reactiva', async () => {
    localStorage.setItem('inv.aparato.credencial.v1', JSON.stringify(VIEJA))
    H.aparatoCatalogo.mockResolvedValue({ ok: false, code: '42501', error: 'Este aparato no está habilitado: avisá al gerente.' })
    G.fallaGuardar = true
    const u = userEvent.setup()
    render(<ConteoAparato />)
    await u.click(await screen.findByRole('button', { name: 'Tengo un código nuevo' }))
    await u.type(screen.getByLabelText('Código'), 'K7PQ3MZX')
    await u.click(screen.getByRole('button', { name: 'Habilitar' }))
    expect(await screen.findByText(/no deja guardar la habilitación/)).toBeTruthy()
    expect(JSON.parse(localStorage.getItem('inv.aparato.credencial.v1')!).credencial).toBe(VIEJA.credencial)
    expect(JSON.parse(localStorage.getItem(CLAVE_COLA)!)[0].estado).toBe('rechazado')
    expect(H.aparatoEnviar).not.toHaveBeenCalled()
  })
})

