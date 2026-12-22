// @vitest-environment happy-dom
// (5-dic) Bandeja · lectura de la foto con el error a la vista (como Caja en #458). Render real de InboxModule:
//  · si la lectura FALLA o la IA no ve factura, NO se crea un documento vacío en silencio: se ve el motivo y se ofrece
//    «Reintentar» (misma foto, sin subirla otra vez) y «Cargar a mano»;
//  · «Reintentar» que vuelve a fallar conserva el error (no crea nada); si lee, entra como siempre.
// Datos y rutas ficticios.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const m = vi.hoisted(() => ({
  normalize: vi.fn(async () => ({ blob: new Blob(['n']), filename: 'n.jpg' })),
  upload: vi.fn<(...a: unknown[]) => Promise<{ path: string; sha: string }>>(async () => ({ path: 'docs/ficticia.jpg', sha: 'sha-f' })),
  leer: vi.fn(),
  crear: vi.fn<(...a: unknown[]) => Promise<{ id: string }>>(async () => ({ id: 'doc-nuevo' })),
  listInbox: vi.fn(async () => []),
}))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/documents', async (orig) => {
  const actual = await orig<typeof import('../../shared/api/documents')>()
  return { ...actual, listInbox: m.listInbox, uploadImage: m.upload, extractImageDetalle: m.leer, createDocumentRow: m.crear,
           sha256File: async () => 'sha-f', signedUrl: async () => null, findDuplicate: async () => null,
           findDuplicateClave: async () => null, findFacturaParecida: async () => null }
})
vi.mock('../../shared/utils/imageNormalize', () => ({ normalizeInvoiceImage: m.normalize }))
vi.mock('../../shared/api/movimientosLivianos', () => ({ getMovimientosPendientes: async () => [] }))
vi.mock('../../shared/api/cash', () => ({
  getSuppliers: async () => [], updateMovementStatus: vi.fn(), upsertSupplier: vi.fn(),
  getOpenCashSession: async () => null, createCashMovement: vi.fn(),
}))
vi.mock('../../shared/api/finance', () => ({ getFinanceAccounts: async () => [] }))
vi.mock('../../shared/api/exchangeRate', () => ({ getCurrentRate: async () => 600 }))
vi.mock('../../shared/api/inventoryIngest', () => ({ listDocsNeedingInventory: async () => [] }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'cajero' } }) }))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => async () => ({ ok: true }) }))

import InboxModule from './InboxModule'

const FALLA = { documentos: [], fallo: true }
const SIN_FACTURA = { documentos: [], fallo: false }
const LEIDA = { documentos: [{ tipo: 'factura', proveedor: 'Proveedor Ficticio', clave_fe: null, total: 1000, items: [], confianza: 0.9 }], fallo: false }

async function subirFoto() {
  render(<MemoryRouter><InboxModule /></MemoryRouter>)
  await screen.findByText('SACAR FOTO DE LA FACTURA')
  fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement,
    { target: { files: [new File(['d'], 'f.jpg', { type: 'image/jpeg' })] } })
}
const boton = (n: string) => screen.getByRole('button', { name: n }) as HTMLButtonElement

beforeEach(() => { for (const f of Object.values(m)) f.mockClear(); m.leer.mockReset() })
afterEach(() => cleanup())

describe('Bandeja · la lectura que falla se ve', () => {
  it('falla la lectura → error visible, nada se guarda, «Reintentar» y «Cargar a mano»', async () => {
    m.leer.mockResolvedValue(FALLA)
    await subirFoto()
    const aviso = await screen.findByTestId('sin-lectura')
    expect(aviso.textContent).toContain('No se pudo leer la factura (falló la lectura). No se guardó nada todavía')
    expect(m.crear).not.toHaveBeenCalled()
    expect(boton('Reintentar')).toBeTruthy()
    expect(boton('Cargar a mano')).toBeTruthy()
    expect(screen.queryByText(/modo manual/)).toBeNull()
  })

  it('la IA no ve factura → otro motivo, tampoco se guarda nada', async () => {
    m.leer.mockResolvedValue(SIN_FACTURA)
    await subirFoto()
    expect((await screen.findByTestId('sin-lectura')).textContent).toContain('La IA no encontró una factura en la foto')
    expect(m.crear).not.toHaveBeenCalled()
  })

  it('«Reintentar» que vuelve a fallar conserva el error (y no crea nada ni vuelve a subir la foto)', async () => {
    m.leer.mockResolvedValue(FALLA)
    await subirFoto()
    await screen.findByTestId('sin-lectura')
    fireEvent.click(boton('Reintentar'))
    await waitFor(() => expect(m.leer).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.getByTestId('sin-lectura').textContent).toContain('(intento 2)'))
    expect(screen.getByTestId('sin-lectura').textContent).toContain('falló la lectura')
    expect(m.leer.mock.calls[1][0]).toBe('docs/ficticia.jpg')
    expect(m.upload).toHaveBeenCalledTimes(1)
    expect(m.crear).not.toHaveBeenCalled()
  })

  it('«Reintentar» que lee → entra a la Bandeja con la lectura y el error se va', async () => {
    m.leer.mockResolvedValueOnce(FALLA).mockResolvedValueOnce(LEIDA)
    await subirFoto()
    await screen.findByTestId('sin-lectura')
    fireEvent.click(boton('Reintentar'))
    await waitFor(() => expect(m.crear).toHaveBeenCalledTimes(1))
    expect(m.crear.mock.calls[0].slice(0, 2)).toEqual(['docs/ficticia.jpg', 'sha-f'])
    expect((m.crear.mock.calls[0][2] as { proveedor: string }).proveedor).toBe('Proveedor Ficticio')
    await waitFor(() => expect(screen.queryByTestId('sin-lectura')).toBeNull())
    expect(screen.getByText(/1 documento\(s\) detectado\(s\)/)).toBeTruthy()
  })

  it('«Cargar a mano» → entra vacía (sin lectura) y lo dice', async () => {
    m.leer.mockResolvedValue(FALLA)
    await subirFoto()
    await screen.findByTestId('sin-lectura')
    fireEvent.click(boton('Cargar a mano'))
    await waitFor(() => expect(m.crear).toHaveBeenCalledWith('docs/ficticia.jpg', 'sha-f', null, 'u1'))
    await waitFor(() => expect(screen.queryByTestId('sin-lectura')).toBeNull())
    expect(screen.getByText(/Cargado en modo manual/)).toBeTruthy()
  })

  it('lectura buena → entra como siempre, sin aviso de error', async () => {
    m.leer.mockResolvedValue(LEIDA)
    await subirFoto()
    await waitFor(() => expect(m.crear).toHaveBeenCalledTimes(1))
    expect(screen.queryByTestId('sin-lectura')).toBeNull()
  })
})
