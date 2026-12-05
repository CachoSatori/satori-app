// @vitest-environment happy-dom
// (13-nov, decisiones del dueño) Asistente «Agregar»: varios documentos en una foto, duplicados y lectura fallida.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { CashSession, Supplier } from '../../shared/types/database'
import type { DocExtract } from '../../shared/api/documents'

const CLAVE = '5'.repeat(50)
const doc = (over: Partial<DocExtract> = {}): Partial<DocExtract> => ({
  tipo: 'factura', proveedor: 'Proveedor de prueba 2', numero_documento: '1001', moneda: 'CRC', fecha: '2026-11-12',
  total: 50000, confianza: 0.9, items: [], clave_fe: null, ...over,
})
const m = vi.hoisted(() => ({
  createSpy: vi.fn(async (x: Record<string, unknown>) => ({ ...x, id: 'mov-1', _pending: false })),
  uploadSpy: vi.fn<(...a: unknown[]) => Promise<{ path: string; sha: string }>>(async () => ({ path: 'docs/f.jpg', sha: 'sha-foto' })),
  leer: vi.fn(),
  createDocSpy: vi.fn<(...a: unknown[]) => Promise<{ id: string }>>(async () => ({ id: 'doc1' })),
  dupFoto: vi.fn(async (): Promise<unknown> => null),
  dupClave: vi.fn(async (): Promise<unknown> => null),
  parecida: vi.fn(async (): Promise<unknown> => null),
  docPorMov: vi.fn(async (): Promise<unknown> => null),
}))
vi.mock('../../shared/api/cash', () => ({ createCashMovement: m.createSpy, upsertSupplier: vi.fn() }))
vi.mock('../../shared/api/documents', async (orig) => {
  const actual = await orig<typeof import('../../shared/api/documents')>()
  return { ...actual, uploadImage: m.uploadSpy, extractImageDetalle: m.leer, createDocumentRow: m.createDocSpy,
           sha256File: async () => 'sha-foto', findDuplicate: m.dupFoto, findDuplicateClave: m.dupClave, findFacturaParecida: m.parecida, getDocByMovement: m.docPorMov }
})
vi.mock('../../shared/utils/imageNormalize', () => ({ normalizeInvoiceImage: async () => ({ blob: new Blob(['x']), filename: 'f.jpg' }) }))
vi.mock('../../shared/api/finance', () => ({ getFinanceAccounts: vi.fn(async () => []) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))

import AgregarAsistente from './AgregarAsistente'

const sup: Supplier = { id: 'p1', name: 'Proveedor de prueba 2', category: null, contact: null, moneda: 'CRC', ciclo_pago: 'Semanal',
  metodo_pago: 'Efectivo', cuenta_iban: '', aliases: null, is_active: true, email: null, whatsapp: null, notificar_pago: 'no',
  created_at: '2026-06-29T00:00:00Z', updated_at: '2026-06-29T00:00:00Z' }
const session = { id: 's1', shift_type: 'AM' } as unknown as CashSession
let onError: ReturnType<typeof vi.fn<(msg: string) => void>>

function abrirYSacarFoto() {
  onError = vi.fn<(msg: string) => void>()
  render(<AgregarAsistente openSession={session} suppliers={[sup]} role="cajero" createdBy="u1" tc={600}
    onCreated={vi.fn()} onClose={vi.fn()} onError={onError} />)
  const input = document.querySelector('input[type="file"]') as HTMLInputElement
  fireEvent.change(input, { target: { files: [new File(['d'], 'f.jpg', { type: 'image/jpeg' })] } })
}
// (13-nov, caso B) El aviso tiene que estar DENTRO del modal (no en onError → banner detrás del overlay).
async function avisoEnModal(texto: string | RegExp) {
  const el = await screen.findByText(typeof texto === 'string' ? `⚠ ${texto}` : texto)
  expect(el.closest('[role="alert"]')).not.toBeNull()
  expect(el.closest('.cd-modal')).not.toBeNull()
  return el.textContent ?? ''
}
const confirmarBtn = () => screen.getByRole('button', { name: /Confirmar y registrar/ }) as HTMLButtonElement

beforeEach(() => {
  for (const f of Object.values(m)) f.mockClear()
  m.leer.mockResolvedValue({ documentos: [doc()], fallo: false })
  m.dupFoto.mockResolvedValue(null); m.dupClave.mockResolvedValue(null); m.parecida.mockResolvedValue(null)
  m.createDocSpy.mockReset(); m.createDocSpy.mockImplementation(async () => ({ id: 'doc1' }))
})

describe('asistente «Agregar» — fotos (13-nov)', () => {
  it('un documento → igual que hoy: precarga, sin avisos; al confirmar, un solo documento enlazado', async () => {
    abrirYSacarFoto()
    await waitFor(() => expect((screen.getByLabelText('Proveedor') as HTMLInputElement).value).toBe('Proveedor de prueba 2'))
    expect(screen.queryByText(/documentos: el primero/)).toBeNull()
    fireEvent.click(confirmarBtn())
    await waitFor(() => expect(m.createDocSpy).toHaveBeenCalledTimes(1))
    expect(m.createDocSpy.mock.calls[0]).toEqual(['docs/f.jpg', 'sha-foto', expect.objectContaining({ numero_documento: '1001' }), 'u1', 'mov-1', 'procesado'])
  })

  it('(#149) varios documentos → se cargan uno por uno (cada uno su movimiento y su documento enlazado); nada a la Bandeja', async () => {
    m.leer.mockResolvedValue({ documentos: [doc(), doc({ numero_documento: '2002', total: 1000 }), doc({ numero_documento: '3003', total: 2000 })], fallo: false })
    abrirYSacarFoto()
    await screen.findByText('Esta foto tiene 3 facturas: las vas a cargar una por una. Factura 1 de 3.')
    fireEvent.click(confirmarBtn())
    await screen.findByText('Factura 2 de 3.')
    fireEvent.click(confirmarBtn())
    await screen.findByText('Factura 3 de 3.')
    fireEvent.click(confirmarBtn())
    await waitFor(() => expect(m.createDocSpy).toHaveBeenCalledTimes(3))
    for (const c of m.createDocSpy.mock.calls) expect(c[5]).toBe('procesado')   // ninguno «nuevo»
    expect(m.createDocSpy.mock.calls.map(c => (c[2] as unknown as DocExtract).numero_documento)).toEqual(['1001', '2002', '3003'])
    expect(m.createSpy).toHaveBeenCalledTimes(3)
  })

  it('misma foto ya cargada → BLOQUEA: no sube, no lee, no abre el formulario', async () => {
    m.dupFoto.mockResolvedValue({ id: 'x', created_at: '2026-11-12T23:32:00Z' })
    abrirYSacarFoto()
    await avisoEnModal(/Esta foto ya fue cargada \(el 12-nov 17:32\)/)
    expect(m.uploadSpy).not.toHaveBeenCalled()
    expect(m.leer).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: /Confirmar y registrar/ })).toBeNull()
  })

  it('misma clave FE (otra foto) → BLOQUEA: no abre el formulario ni crea nada', async () => {
    m.leer.mockResolvedValue({ documentos: [doc({ clave_fe: CLAVE }), doc({ numero_documento: '2002' })], fallo: false })
    m.dupClave.mockResolvedValue({ id: 'x', created_at: '2026-11-11T20:00:00Z' })
    abrirYSacarFoto()
    await avisoEnModal(/misma clave FE\) ya fue cargada/)
    expect(screen.queryByRole('button', { name: /Confirmar y registrar/ })).toBeNull()
    expect(m.createDocSpy).not.toHaveBeenCalled()
    expect(m.createSpy).not.toHaveBeenCalled()
  })

  it('mismo proveedor + número + total → aviso; «Confirmar» bloqueado hasta tocar «Es otra»', async () => {
    m.parecida.mockResolvedValue({ id: 'x', created_at: '2026-11-10T20:00:00Z' })
    abrirYSacarFoto()
    await screen.findByText(/Ya hay una factura de este proveedor con el número 1001/)
    expect(confirmarBtn().disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Es otra' }))
    await waitFor(() => expect(confirmarBtn().disabled).toBe(false))
    fireEvent.click(confirmarBtn())
    await waitFor(() => expect(m.createSpy).toHaveBeenCalledTimes(1))
  })

  it('lectura fallida → aviso «falló la lectura»; sin documentos (lectura bien) → «no encontró una factura»; la foto se enlaza igual', async () => {
    m.leer.mockResolvedValue({ documentos: [], fallo: true })
    abrirYSacarFoto()
    await screen.findByText(/No se pudo leer la factura \(falló la lectura\)/)
    document.body.innerHTML = ''
    m.leer.mockResolvedValue({ documentos: [], fallo: false })
    abrirYSacarFoto()
    await screen.findByText(/La IA no encontró una factura en la foto/)
  })
})

// (13-nov, verificación independiente del PR #149) Fallas DESPUÉS de registrar el pago: un solo aviso, y si el enlace
// falló nunca se manda a la Bandeja (el documento entraría como «nuevo» y el pago se podría hacer dos veces).
describe('asistente «Agregar» — avisos después del pago (13-nov, verificación)', () => {
  const tresDocs = () => m.leer.mockResolvedValue({ documentos: [doc(), doc({ numero_documento: '2002', total: 1000 }), doc({ numero_documento: '3003', total: 2000 })], fallo: false })

  it('(#149) falla el enlace de la factura 1 de 3 → sigue con la 2 y la 3; al final «listo» con el aviso de la 1, una vez', async () => {
    tresDocs()
    m.createDocSpy.mockImplementation(async (...a: unknown[]) => { if (a[4] === 'mov-1' && m.createSpy.mock.calls.length === 1) throw new Error('red'); return { id: 'doc1' } })
    abrirYSacarFoto()
    await screen.findByText(/Esta foto tiene 3 facturas/)
    fireEvent.click(confirmarBtn())
    await screen.findByText('Factura 2 de 3.')
    fireEvent.click(confirmarBtn())
    await screen.findByText('Factura 3 de 3.')
    fireEvent.click(confirmarBtn())
    const msg = (await avisoEnModal('Se registraron 3 de 3 facturas de la foto. Factura 1: El pago se registró, pero la factura no se enlazó: tocá «Reintentar enlace»; si sigue fallando, avisá al encargado. No la subas a la Bandeja: se pagaría dos veces.')).slice(2)
    expect(screen.getAllByRole('alert').filter(a => /El pago se registró/.test(a.textContent ?? ''))).toHaveLength(1)   // UN solo aviso
    expect(msg).not.toMatch(/sub[ií] la foto a la Bandeja/)
    expect(screen.queryByRole('button', { name: /Confirmar y registrar/ })).toBeNull()   // «listo»
    expect(m.createSpy).toHaveBeenCalledTimes(3)
  })

  it('falla solo el enlace (sin extras) → el aviso de «se pagaría dos veces», una vez', async () => {
    m.createDocSpy.mockRejectedValue(new Error('red'))
    abrirYSacarFoto()
    await waitFor(() => expect((screen.getByLabelText('Proveedor') as HTMLInputElement).value).toBe('Proveedor de prueba 2'))
    fireEvent.click(confirmarBtn())
    await avisoEnModal('El pago se registró, pero la factura no se enlazó: tocá «Reintentar enlace»; si sigue fallando, avisá al encargado. No la subas a la Bandeja: se pagaría dos veces.')
    expect(screen.queryByRole('button', { name: /Confirmar y registrar/ })).toBeNull()   // «listo»: no se puede pagar dos veces
    expect(onError).not.toHaveBeenCalled()
  })

  // (ronda 2, hallazgo 217) El aviso ya no manda a Revisión de inventario (en pausa, sin acceso del cajero): «Reintentar enlace».
  it('«Reintentar enlace» después del pago: enlaza la MISMA foto al MISMO movimiento, sin otro pago; el aviso se va', async () => {
    m.createDocSpy.mockRejectedValueOnce(new Error('red'))
    abrirYSacarFoto()
    await waitFor(() => expect((screen.getByLabelText('Proveedor') as HTMLInputElement).value).toBe('Proveedor de prueba 2'))
    fireEvent.click(confirmarBtn())
    await avisoEnModal('El pago se registró, pero la factura no se enlazó: tocá «Reintentar enlace»; si sigue fallando, avisá al encargado. No la subas a la Bandeja: se pagaría dos veces.')
    expect(document.body.textContent).not.toMatch(/Revisión de inventario/)
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar enlace' }))
    expect((await screen.findByTestId('nota-enlace')).textContent).toBe('✓ Factura enlazada al pago.')
    expect(m.createDocSpy).toHaveBeenCalledTimes(2)
    expect(m.createDocSpy.mock.calls[1].slice(0, 2)).toEqual(m.createDocSpy.mock.calls[0].slice(0, 2))
    expect(m.createDocSpy.mock.calls[1].slice(4)).toEqual(['mov-1', 'procesado'])
    expect(m.createSpy).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('aviso-asistente')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Reintentar enlace' })).toBeNull()
  })

  it('«Reintentar enlace» cuando el documento ya había entrado (falló solo la respuesta) → no crea otro', async () => {
    m.createDocSpy.mockRejectedValueOnce(new Error('red'))
    abrirYSacarFoto()
    await waitFor(() => expect((screen.getByLabelText('Proveedor') as HTMLInputElement).value).toBe('Proveedor de prueba 2'))
    fireEvent.click(confirmarBtn())
    m.docPorMov.mockResolvedValueOnce({ id: 'doc-ya' })
    fireEvent.click(await screen.findByRole('button', { name: 'Reintentar enlace' }))
    await screen.findByText('✓ Factura enlazada al pago.')
    expect(m.docPorMov).toHaveBeenCalledWith('mov-1')
    expect(m.createDocSpy).toHaveBeenCalledTimes(1)
  })

  it('«Reintentar enlace» que vuelve a fallar → el aviso queda, dice avisar al encargado y se puede reintentar', async () => {
    m.createDocSpy.mockRejectedValue(new Error('red'))
    abrirYSacarFoto()
    await waitFor(() => expect((screen.getByLabelText('Proveedor') as HTMLInputElement).value).toBe('Proveedor de prueba 2'))
    fireEvent.click(confirmarBtn())
    fireEvent.click(await screen.findByRole('button', { name: 'Reintentar enlace' }))
    expect((await screen.findByTestId('nota-enlace')).textContent).toBe('No se pudo enlazar todavía (1). Reintentá con señal o avisá al encargado.')
    await avisoEnModal('El pago se registró, pero la factura no se enlazó: tocá «Reintentar enlace»; si sigue fallando, avisá al encargado. No la subas a la Bandeja: se pagaría dos veces.')
    expect(screen.getByRole('button', { name: 'Reintentar enlace' })).toBeTruthy()
    expect(m.createSpy).toHaveBeenCalledTimes(1)
  })

  it('no se pudo verificar si la foto ya está cargada → aviso de conexión; no sube, no abre el formulario, no crea nada', async () => {
    m.dupFoto.mockRejectedValue(new Error('No se pudo verificar si la factura ya está cargada. Revisá la conexión y reintentá.'))
    abrirYSacarFoto()
    await avisoEnModal('No se pudo verificar si la factura ya está cargada. Revisá la conexión y reintentá.')
    expect(m.uploadSpy).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: /Confirmar y registrar/ })).toBeNull()
    expect(m.createSpy).not.toHaveBeenCalled()
    expect(m.createDocSpy).not.toHaveBeenCalled()
  })
})
