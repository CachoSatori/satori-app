// @vitest-environment happy-dom
// (13-nov, decisiones del dueño) «➕ Agregar foto» de Caja/Proveedores: normaliza, bloquea duplicados, (5-dic) si la lectura
// falla NO crea el documento: error + «Reintentar» / «Cargar a mano»; y, con varias facturas en la foto, enlaza solo una y avisa (#149).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { CashMovement } from '../../shared/types/database'

const CLAVE = '5'.repeat(50)
const m = vi.hoisted(() => ({
  normalize: vi.fn(async () => ({ blob: new Blob(['n']), filename: 'n.jpg' })),
  upload: vi.fn<(...a: unknown[]) => Promise<{ path: string; sha: string }>>(async () => ({ path: 'docs/n.jpg', sha: 'sha-n' })),
  leer: vi.fn(),
  crear: vi.fn<(...a: unknown[]) => Promise<{ id: string }>>(async () => ({ id: 'doc-nuevo' })),
  dupFoto: vi.fn(async (): Promise<unknown> => null),
  dupClave: vi.fn(async (): Promise<unknown> => null),
  parecida: vi.fn(async (): Promise<unknown> => null),
}))
vi.mock('../../shared/api/documents', async (orig) => {
  const actual = await orig<typeof import('../../shared/api/documents')>()
  return { ...actual, uploadImage: m.upload, extractImageDetalle: m.leer, createDocumentRow: m.crear, sha256File: async () => 'sha-n',
           findDuplicate: m.dupFoto, findDuplicateClave: m.dupClave, findFacturaParecida: m.parecida, listLinkedDocs: vi.fn(async () => []) }
})
vi.mock('../../shared/utils/imageNormalize', () => ({ normalizeInvoiceImage: m.normalize }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/cash', () => ({ updateSupplier: vi.fn(), deactivateSupplier: vi.fn(), sendPagoProveedorEmail: vi.fn() }))
vi.mock('../../shared/FacturaVerify', () => ({ default: () => <span>📷 factura</span> }))

import { PagoFoto } from './CashProveedores'

const mov = { id: 'mov-9' } as CashMovement
let onAdded: ReturnType<typeof vi.fn<(doc: unknown) => void>>
function subir() {
  onAdded = vi.fn<(doc: unknown) => void>()
  const r = render(<PagoFoto movement={mov} doc={null} createdBy="u1" onAdded={onAdded} onRefresh={vi.fn()} />)
  fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [new File(['d'], 'f.jpg', { type: 'image/jpeg' })] } })
  return r
}
beforeEach(() => {
  for (const f of Object.values(m)) f.mockClear()
  m.leer.mockResolvedValue({ documentos: [{ tipo: 'factura', numero_documento: '1', total: 10, items: [] }], fallo: false })
  m.dupFoto.mockResolvedValue(null); m.dupClave.mockResolvedValue(null); m.parecida.mockResolvedValue(null)
  m.crear.mockReset(); m.crear.mockImplementation(async () => ({ id: 'doc-nuevo' }))
})

describe('Caja/Proveedores — «➕ Agregar foto» (13-nov)', () => {
  it('normaliza la foto como la Bandeja y la enlaza al pago', async () => {
    subir()
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith({ id: 'doc-nuevo' }))
    expect(m.normalize).toHaveBeenCalled()
    expect(m.upload.mock.calls[0][1]).toBe('n.jpg')   // sube la normalizada, no el archivo original
    expect(m.crear.mock.calls[0].slice(3)).toEqual(['u1', 'mov-9', 'procesado'])
  })

  // (5-dic) Nunca un documento vacío en silencio: si la lectura falla (o no ve factura) no se crea nada todavía.
  it('lectura fallida → NO crea el documento: muestra el error y ofrece «Reintentar» y «Cargar a mano»', async () => {
    m.leer.mockResolvedValue({ documentos: [], fallo: true })
    subir()
    const err = await screen.findByRole('alert')
    expect(err.textContent).toMatch(/No se pudo leer la factura \(falló la lectura\)\. No se guardó nada todavía/)
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Cargar a mano' })).toBeTruthy()
    expect(m.crear).not.toHaveBeenCalled()
    expect(onAdded).not.toHaveBeenCalled()
  })

  it('la IA no ve factura → tampoco crea nada; el texto lo dice distinto', async () => {
    m.leer.mockResolvedValue({ documentos: [], fallo: false })
    subir()
    expect((await screen.findByRole('alert')).textContent).toMatch(/La IA no encontró una factura en la foto\. No se guardó nada todavía/)
    expect(m.crear).not.toHaveBeenCalled()
  })

  it('«Reintentar» vuelve a leer la MISMA foto (sin subirla otra vez) y, si lee, la enlaza', async () => {
    m.leer.mockResolvedValueOnce({ documentos: [], fallo: true })
    subir()
    fireEvent.click(await screen.findByRole('button', { name: 'Reintentar' }))
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith({ id: 'doc-nuevo' }))
    expect(m.upload).toHaveBeenCalledTimes(1)
    expect(m.leer).toHaveBeenCalledTimes(2)
    expect(m.leer.mock.calls[1][0]).toBe('docs/n.jpg')
    expect(m.crear).toHaveBeenCalledTimes(1)
    expect(m.crear.mock.calls[0][2]).toMatchObject({ numero_documento: '1' })
    expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull()
  })

  it('«Reintentar» que vuelve a fallar → sigue sin crear nada y sigue ofreciendo las dos', async () => {
    m.leer.mockResolvedValue({ documentos: [], fallo: true })
    subir()
    fireEvent.click(await screen.findByRole('button', { name: 'Reintentar' }))
    await waitFor(() => expect(m.leer).toHaveBeenCalledTimes(2))
    expect(await screen.findByRole('button', { name: 'Cargar a mano' })).toBeTruthy()
    // (ronda 2) el error sigue a la vista después del segundo intento (no se vacía)
    expect((await screen.findByRole('alert')).textContent).toMatch(/No se pudo leer la factura \(falló la lectura\)\. No se guardó nada todavía/)
    expect(m.crear).not.toHaveBeenCalled()
  })

  it('«Cargar a mano» enlaza la foto SIN lectura (a propósito) y avisa que no pasa sola a Inventario', async () => {
    m.leer.mockResolvedValue({ documentos: [], fallo: true })
    const { rerender } = subir()
    fireEvent.click(await screen.findByRole('button', { name: 'Cargar a mano' }))
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith({ id: 'doc-nuevo' }))
    expect(m.crear).toHaveBeenCalledTimes(1)
    expect(m.crear.mock.calls[0][2]).toBeNull()
    expect(m.crear.mock.calls[0].slice(3)).toEqual(['u1', 'mov-9', 'procesado'])
    rerender(<PagoFoto movement={mov} doc={{ id: 'doc-nuevo' } as never} createdBy="u1" onAdded={onAdded} onRefresh={vi.fn()} />)
    expect(document.body.textContent).toMatch(/La foto quedó guardada sin lectura: los productos no pasan solos a Inventario\./)
  })

  it('(5-dic) clave FE que no coincide con lo leído → enlaza igual y avisa «Revisar clave»', async () => {
    const claveOk = '506' + '200626' + '003101000000' + '00100001010000000123' + '1' + '00000001'
    m.leer.mockResolvedValue({ documentos: [{ tipo: 'factura', numero_documento: '00100001010000000999', clave_fe: claveOk,
      proveedor_cedula: '3101000000', fecha: '2026-06-20', total: 10, items: [] }], fallo: false })
    const { rerender } = subir()
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith({ id: 'doc-nuevo' }))
    rerender(<PagoFoto movement={mov} doc={{ id: 'doc-nuevo' } as never} createdBy="u1" onAdded={onAdded} onRefresh={vi.fn()} />)
    expect(document.body.textContent).toMatch('Revisar clave: el consecutivo de la clave no coincide con el número leído.')
  })

  it('misma foto o misma clave FE → BLOQUEA: no enlaza nada', async () => {
    m.dupFoto.mockResolvedValue({ id: 'x', created_at: '2026-11-12T23:32:00Z' })
    subir()
    await screen.findByText(/Esta foto ya fue cargada/)
    expect(m.crear).not.toHaveBeenCalled()
    document.body.innerHTML = ''
    m.dupFoto.mockResolvedValue(null)
    m.leer.mockResolvedValue({ documentos: [{ tipo: 'factura', clave_fe: CLAVE, items: [] }], fallo: false })
    m.dupClave.mockResolvedValue({ id: 'y', created_at: '2026-11-11T20:00:00Z' })
    subir()
    await screen.findByText(/misma clave FE\) ya fue cargada/)
    expect(m.crear).not.toHaveBeenCalled()
    expect(onAdded).not.toHaveBeenCalled()
  })

  // (#149) Agrega UNA foto a UN pago: si trae varias, enlaza solo la del pago y avisa; nada a la Bandeja.
  it('varios documentos → enlaza solo uno (el de total más parecido, o el primero) y avisa; ninguno «nuevo»', async () => {
    m.leer.mockResolvedValue({ documentos: [{ tipo: 'factura', numero_documento: '1', items: [] }, { tipo: 'factura', numero_documento: '2', items: [] }], fallo: false })
    const { rerender } = subir()
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith({ id: 'doc-nuevo' }))
    expect(m.crear).toHaveBeenCalledTimes(1)
    expect(m.crear.mock.calls[0][2]).toMatchObject({ numero_documento: '1' })   // sin totales → el primero
    expect(m.crear.mock.calls[0].slice(3)).toEqual(['u1', 'mov-9', 'procesado'])
    rerender(<PagoFoto movement={mov} doc={{ id: 'doc-nuevo' } as never} createdBy="u1" onAdded={onAdded} onRefresh={vi.fn()} />)
    expect(document.body.textContent).toMatch('La foto tiene 2 facturas: solo se enlazó una; cargá las otras con ➕ Agregar factura.')
    expect(document.body.textContent).not.toMatch(/Bandeja/)
  })

  it('no se pudo verificar si la foto ya está cargada → aviso de conexión; no sube ni enlaza', async () => {
    m.dupFoto.mockRejectedValue(new Error('No se pudo verificar si la factura ya está cargada. Revisá la conexión y reintentá.'))
    subir()
    await screen.findByText('No se pudo verificar si la factura ya está cargada. Revisá la conexión y reintentá.')
    expect(m.upload).not.toHaveBeenCalled()
    expect(m.crear).not.toHaveBeenCalled()
    expect(onAdded).not.toHaveBeenCalled()
  })
})
