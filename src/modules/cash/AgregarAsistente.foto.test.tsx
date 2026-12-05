// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { CashSession, Supplier } from '../../shared/types/database'
import type { DocExtract } from '../../shared/api/documents'

// F4.3 (foto/IA en el asistente) — con foto, la IA PRECARGA campos editables (RN-2) y al confirmar se
// crea el movimiento Y el documento enlazado por linked_movement_id. Test light: createCashMovement y el
// pipeline (normalize/upload/extract/createDocumentRow) mockeados; classifyMovement + pagoMatrix REALES.

const { createSpy, uploadSpy, extractSpy, createDocSpy, normalizeSpy } = vi.hoisted(() => ({
  createSpy: vi.fn(async (m: Record<string, unknown>) => ({ ...m, id: 'mov-1', _pending: false })),
  uploadSpy: vi.fn(async () => ({ path: 'docs/factura.jpg', sha: 'sha123' })),
  extractSpy: vi.fn(async (): Promise<Partial<DocExtract>[]> => [{
    tipo: 'factura', proveedor: 'Proveedor de prueba 2', moneda: 'CRC', fecha: '2026-06-20',
    total: 50000, items: [{ descripcion: 'pescado', cantidad: 2 }, { descripcion: 'camarón', cantidad: 1 }],
  }]),
  createDocSpy: vi.fn(async () => ({ id: 'doc1' })),
  normalizeSpy: vi.fn(async () => ({ blob: new Blob(['x']), filename: 'factura.jpg' })),
}))

vi.mock('../../shared/api/cash', () => ({ createCashMovement: createSpy }))
// Pipeline mockeado, pero `cuadra` REAL (importActual) para ejercitar el cruce ítems↔total del cartel.
vi.mock('../../shared/api/documents', async (orig) => {
  const actual = await orig<typeof import('../../shared/api/documents')>()
  // (13-nov) el asistente lee con extractImageDetalle y revisa duplicados: sin duplicados ni fallas en estas pruebas
  return { ...actual, uploadImage: uploadSpy, extractImage: extractSpy, createDocumentRow: createDocSpy,
           extractImageDetalle: async (p: string) => ({ documentos: await (extractSpy as unknown as (x: string) => Promise<DocExtract[]>)(p), fallo: false }),
           sha256File: async () => 'sha-foto', findDuplicate: async () => null, findDuplicateClave: async () => null,
           findFacturaParecida: async () => null }
})
vi.mock('../../shared/utils/imageNormalize', () => ({ normalizeInvoiceImage: normalizeSpy }))
vi.mock('../../shared/api/finance', () => ({ getFinanceAccounts: vi.fn(async () => []) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))

import AgregarAsistente from './AgregarAsistente'

const mkSupplier = (name: string): Supplier => ({
  id: name, name, category: null, contact: null, moneda: 'CRC', ciclo_pago: 'Semanal',
  metodo_pago: 'Efectivo', cuenta_iban: '', aliases: null, is_active: true,
  email: null, whatsapp: null, notificar_pago: 'no',
  created_at: '2026-06-29T00:00:00Z', updated_at: '2026-06-29T00:00:00Z',
})

const session = { id: 's1', shift_type: 'AM' } as unknown as CashSession
const suppliers: Supplier[] = [mkSupplier('Proveedor de prueba 2')]

function renderAsistente() {
  render(
    <AgregarAsistente openSession={session} suppliers={suppliers} role="cajero" createdBy="u1" tc={600}
      onCreated={vi.fn()} onClose={vi.fn()} onError={vi.fn()} />,
  )
  // Flujo guiado: estos tests ejercitan el FORM (precarga/lectura) → entran por "Carga manual";
  // la foto usa el mismo input, siempre montado. El flujo guiado se prueba en su propio archivo.
  fireEvent.click(screen.getByRole('button', { name: /Carga manual/ }))
}
const fileInput = () => document.querySelector('input[type="file"]') as HTMLInputElement
const takePhoto = () => fireEvent.change(fileInput(), { target: { files: [new File(['d'], 'factura.jpg', { type: 'image/jpeg' })] } })
const confirmar = () => fireEvent.click(screen.getByRole('button', { name: /Confirmar y registrar/ }))

beforeEach(() => { createSpy.mockClear(); uploadSpy.mockClear(); extractSpy.mockClear(); createDocSpy.mockClear(); normalizeSpy.mockClear() })

describe('AgregarAsistente — foto/IA', () => {
  it('precarga los campos desde lo extraído por la IA (editables)', async () => {
    renderAsistente()
    takePhoto()
    await waitFor(() => expect(extractSpy).toHaveBeenCalled())
    await waitFor(() => expect((screen.getByLabelText('Proveedor') as HTMLInputElement).value).toBe('Proveedor de prueba 2'))
    expect((screen.getByLabelText('Monto colones') as HTMLInputElement).value).toBe('50000')
    expect((screen.getByLabelText('Fecha de factura') as HTMLInputElement).value).toBe('2026-06-20')
    // El pipeline corrió en orden: normalize → upload → extract.
    expect(normalizeSpy).toHaveBeenCalled()
    expect(uploadSpy).toHaveBeenCalled()
  })

  it('al confirmar crea el movimiento (mercadería) Y el documento enlazado por linked_movement_id', async () => {
    renderAsistente()
    takePhoto()
    await waitFor(() => expect((screen.getByLabelText('Proveedor') as HTMLInputElement).value).toBe('Proveedor de prueba 2'))
    confirmar()

    await waitFor(() => expect(createDocSpy).toHaveBeenCalledTimes(1))
    // Movimiento: proveedor reconocido → mercadería, con el monto leído.
    expect(createSpy).toHaveBeenCalledTimes(1)
    expect(createSpy.mock.calls[0][0]).toMatchObject({
      movement_type: 'egreso_mercaderia', classification: 'mercaderia', amount_crc: 50000,
    })
    // Documento: createDocumentRow(path, sha, extraído, createdBy, linked_movement_id = mov.id, 'procesado')
    const args = createDocSpy.mock.calls[0] as unknown[]
    expect(args[0]).toBe('docs/factura.jpg')   // path
    expect(args[1]).toBe('sha123')             // sha
    expect(args[3]).toBe('u1')                 // createdBy
    expect(args[4]).toBe('mov-1')              // linked_movement_id = id del movimiento recién creado
    expect(args[5]).toBe('procesado')
  })

  it('RN-2: lo precargado es editable — al confirmar manda el valor EDITADO, no el del OCR', async () => {
    renderAsistente()
    takePhoto()
    await waitFor(() => expect((screen.getByLabelText('Monto colones') as HTMLInputElement).value).toBe('50000'))
    // El humano corrige el monto.
    fireEvent.change(screen.getByLabelText('Monto colones'), { target: { value: '99000' } })
    confirmar()
    await waitFor(() => expect(createSpy).toHaveBeenCalled())
    expect(createSpy.mock.calls[0][0]).toMatchObject({ amount_crc: 99000 })
  })

  it('camino MANUAL (sin foto) sigue igual: crea el movimiento y NO crea documento', async () => {
    renderAsistente()
    fireEvent.change(screen.getByLabelText('Descripción'), { target: { value: 'pago de electricidad' } })
    fireEvent.change(screen.getByLabelText('Monto colones'), { target: { value: '25000' } })
    confirmar()
    await waitFor(() => expect(createSpy).toHaveBeenCalled())
    expect(createSpy.mock.calls[0][0]).toMatchObject({ classification: 'operativa' })
    expect(createDocSpy).not.toHaveBeenCalled()
    expect(uploadSpy).not.toHaveBeenCalled()
  })
})

describe('AgregarAsistente — cartel de calidad de lectura (confianza / cuadre)', () => {
  beforeEach(() => extractSpy.mockClear())

  it('alta confianza + ítems que cuadran → muestra % y "cuadran", sin aviso', async () => {
    extractSpy.mockResolvedValueOnce([{ tipo: 'factura', proveedor: 'Proveedor de prueba 2', moneda: 'CRC', fecha: '2026-06-20', total: 50000, confianza: 0.95, items: [{ descripcion: 'pescado', total: 50000 }] }])
    renderAsistente()
    takePhoto()
    await waitFor(() => expect(screen.getByText(/confianza 95%/)).toBeTruthy())
    expect(screen.getByText(/los ítems cuadran con el total/)).toBeTruthy()
    expect(screen.queryByText(/revisá bien los campos y los ítems/)).toBeNull()   // sin aviso de baja confianza
  })

  it('confianza baja (<0.5) → aviso prominente y NO bloquea el confirmar', async () => {
    extractSpy.mockResolvedValueOnce([{ tipo: 'factura', proveedor: 'Proveedor X', moneda: 'CRC', total: 10000, confianza: 0.3, items: [{ descripcion: 'algo', total: 10000 }] }])
    renderAsistente()
    takePhoto()
    await waitFor(() => expect(screen.getByText(/revisá bien los campos y los ítems/)).toBeTruthy())
    expect(screen.getByText(/confianza 30%/)).toBeTruthy()
    // No bloquea: confirmar sigue funcionando.
    confirmar()
    await waitFor(() => expect(createSpy).toHaveBeenCalled())
  })

  it('requiere_revision=true → aviso prominente aunque la confianza sea alta, y dice «Requiere revisión» (no «Confianza baja»)', async () => {
    extractSpy.mockResolvedValueOnce([{ tipo: 'factura', proveedor: 'Y', moneda: 'CRC', total: 5000, confianza: 0.9, requiere_revision: true, items: [{ descripcion: 'a', total: 5000 }] }])
    renderAsistente()
    takePhoto()
    const aviso = await screen.findByTestId('aviso-lectura')
    expect(aviso.textContent).toMatch(/^⚠ Requiere revisión — /)
    expect(aviso.textContent).not.toMatch(/Confianza baja/)
  })

  it('confianza baja sin requiere_revision → dice «Confianza baja»', async () => {
    extractSpy.mockResolvedValueOnce([{ tipo: 'factura', proveedor: 'Y', moneda: 'CRC', total: 5000, confianza: 0.3, items: [{ descripcion: 'a', total: 5000 }] }])
    renderAsistente()
    takePhoto()
    const aviso = await screen.findByTestId('aviso-lectura')
    expect(aviso.textContent).toMatch(/^⚠ Confianza baja — /)
  })

  it('confianza alta sin requiere_revision → sin aviso de lectura', async () => {
    extractSpy.mockResolvedValueOnce([{ tipo: 'factura', proveedor: 'Y', moneda: 'CRC', total: 5000, confianza: 0.9, items: [{ descripcion: 'a', total: 5000 }] }])
    renderAsistente()
    takePhoto()
    await screen.findByText(/Factura leída/)
    expect(screen.queryByTestId('aviso-lectura')).toBeNull()
  })

  // (5-dic) Clave FE leída que no coincide con lo leído → «Revisar clave», sin bloquear el registro.
  const CLAVE_OK = '506' + '200626' + '003101000000' + '00100001010000000123' + '1' + '00000001'
  it('clave FE coherente → sin «Revisar clave»', async () => {
    extractSpy.mockResolvedValueOnce([{ tipo: 'factura', proveedor: 'Y', proveedor_cedula: '3-101-000000', numero_documento: '00100001010000000123', clave_fe: CLAVE_OK, moneda: 'CRC', fecha: '2026-06-20', total: 5000, confianza: 0.9, items: [] }])
    renderAsistente()
    takePhoto()
    await screen.findByText(/Factura leída/)
    expect(screen.queryByTestId('revisar-clave')).toBeNull()
  })

  it('clave FE con cédula distinta → «Revisar clave» y se puede registrar igual', async () => {
    extractSpy.mockResolvedValueOnce([{ tipo: 'factura', proveedor: 'Y', proveedor_cedula: '3-101-999999', numero_documento: '00100001010000000123', clave_fe: CLAVE_OK, moneda: 'CRC', fecha: '2026-06-20', total: 5000, confianza: 0.9, items: [] }])
    renderAsistente()
    takePhoto()
    const aviso = await screen.findByTestId('revisar-clave')
    expect(aviso.textContent).toMatch(/Revisar clave: la cédula de la clave no coincide con la cédula leída\./)
    confirmar()
    await waitFor(() => expect(createSpy).toHaveBeenCalled())
  })

  // (ronda 2) Clave y fecha impresa distintas: UN solo aviso (el de fecha); si la cajera cambia la fecha, lo dice «Revisar clave».
  it('clave ≠ fecha impresa → solo el aviso de fecha; al cambiar la fecha, «Revisar clave: la fecha…»', async () => {
    extractSpy.mockResolvedValueOnce([{ tipo: 'factura', proveedor: 'Y', proveedor_cedula: '3101000000', numero_documento: '00100001010000000123',
      clave_fe: CLAVE_OK, moneda: 'CRC', fecha: '2026-06-20', fecha_leida: '2026-06-18', fecha_origen: 'clave',
      aviso_fecha: 'La clave dice 20 de junio y la factura dice 18 de junio: revisá la fecha.', total: 5000, confianza: 0.9, items: [] }])
    renderAsistente()
    takePhoto()
    await screen.findByText(/La clave dice 20 de junio y la factura dice 18 de junio/)
    expect(screen.queryByTestId('revisar-clave')).toBeNull()
    const fecha = document.querySelector('input[type="date"]') as HTMLInputElement
    fireEvent.change(fecha, { target: { value: '2026-06-19' } })
    expect((await screen.findByTestId('revisar-clave')).textContent).toMatch(/Revisar clave: la fecha de la clave no coincide con la fecha leída\./)
    expect(screen.queryByText(/La clave dice 20 de junio/)).toBeNull()
  })

  it('los ítems no suman el total (cuadra=false) → muestra el aviso de cuadre', async () => {
    extractSpy.mockResolvedValueOnce([{ tipo: 'factura', proveedor: 'Z', moneda: 'CRC', total: 100000, confianza: 0.9, items: [{ descripcion: 'a', total: 1000 }] }])
    renderAsistente()
    takePhoto()
    await waitFor(() => expect(screen.getByText(/no suman el total/)).toBeTruthy())
  })

  it('sin foto (camino manual) → el cartel de lectura NO aparece', () => {
    renderAsistente()
    expect(screen.queryByText(/Factura leída/)).toBeNull()
  })
})
