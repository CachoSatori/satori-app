// @vitest-environment happy-dom
// Fase 0 (decisión P4 del dueño, 27-nov; spec compras/stock/costos §11 y §12.2): lo que muestra un stock sin base real lleva
// la etiqueta «Provisorio · no usar para decidir». Queda el paso «Inventario» de la Bandeja. Datos ficticios.
import { describe, expect, it, vi, afterEach } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import type { Ingredient } from '../../shared/types/inventario'

vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/inventoryIngest', async orig => {
  const real = await orig<typeof import('../../shared/api/inventoryIngest')>()
  return { ...real, getSupplierItemMap: vi.fn(async () => []), learnSupplierMappings: vi.fn(async () => {}),
    findSupplierByName: vi.fn(async () => 'sup-1'),
    commitInventoryForDocument: vi.fn(async () => ({})) }
})

import InventoryStep from '../inbox/InventoryStep'
import type { DocumentRow } from '../../shared/api/documents'
import type { Supplier } from '../../shared/types/database'
import { PROVISORIO_TITULO, PROVISORIO_DETALLE } from '../../shared/AvisoProvisorio'

const ING = [{
  id: 'i1', name: 'Producto A', unit: 'kg', current_stock: 1, min_stock: 2, cost_per_unit: 100, supplier: 'Proveedor de prueba 1',
  category: 'secos', notes: '', updated_at: '2026-01-01', created_at: '2026-01-01',
}] as unknown as Ingredient[]

afterEach(() => { cleanup() })

function etiquetas() {
  const notas = screen.queryAllByRole('note', { name: PROVISORIO_TITULO })
  for (const n of notas) {
    expect(within(n).getByText(`⚠ ${PROVISORIO_TITULO}`)).toBeTruthy()
    expect(within(n).getByText(PROVISORIO_DETALLE)).toBeTruthy()
  }
  return notas
}

describe('Fase 0 · etiqueta «provisorio» (P4)', () => {
  it('textos exactos de la decisión', () => {
    expect(PROVISORIO_TITULO).toBe('Provisorio · no usar para decidir')
    expect(PROVISORIO_DETALLE).toBe('Los números de stock se rehacen desde cero con las facturas electrónicas y los conteos.')
  })

  it('📥 Bandeja → paso «Inventario»: etiqueta debajo de «El stock entra al confirmar…»; botón intacto', async () => {
    const doc = { id: 'doc-1', linked_movement_id: 'mov-1',
      raw_json: { tipo: 'factura', proveedor: 'Proveedor de prueba 1', clave_fe: null, fecha: '2026-11-20',
        items: [{ descripcion: 'Producto A', cantidad: 1, unidad: 'K', precio_unitario: 100, total: 100 }] } } as unknown as DocumentRow
    const sup = [{ id: 'sup-1', name: 'Proveedor de prueba 1', aliases: [] }] as unknown as Supplier[]
    render(<InventoryStep doc={doc} ingredients={ING} suppliers={sup} createdBy="u-1" onClose={vi.fn()} onDone={vi.fn()} />)
    const texto = await screen.findByText(/El stock entra al confirmar/)
    const notas = etiquetas()
    expect(notas).toHaveLength(1)
    expect(texto.nextElementSibling).toBe(notas[0])
    expect(await screen.findByRole('button', { name: /Ingresar a inventario/ })).toBeTruthy()
  })
})
