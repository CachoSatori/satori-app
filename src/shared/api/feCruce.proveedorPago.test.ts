// Dueño 12-dic: getConciliacion corrige cada recepción con el proveedor del pago (nombre y cédula de `suppliers`) sobre lo
// que leyó la IA en la foto. Si `suppliers` no se puede leer, el cruce se muestra igual, como vino. Datos ficticios.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const H = vi.hoisted(() => ({
  rpc: { data: null as unknown, error: null as unknown },
  sups: { data: null as unknown, error: null as unknown },
  ids: [] as string[][],
}))
vi.mock('./supabase', () => ({
  supabase: {
    rpc: vi.fn(async () => H.rpc),
    from: vi.fn((tabla: string) => ({
      select: (cols: string) => ({
        in: async (col: string, ids: string[]) => {
          expect([tabla, cols, col]).toEqual(['suppliers', 'id, name, cedula', 'id'])
          H.ids.push(ids)
          return H.sups
        },
      }),
    })),
  },
}))
import { getConciliacion } from './feCruce'

const base = {
  hoy: '2026-12-12', rol: 'owner', avisos_locales: ['*'], comprobantes: [],
  recepciones: [
    { document_id: 'd1', indice: 0, supplier_id: 'sup-1', proveedor: 'Proveedor de prueva 1', cedula: '3101000907', estado: 'falta_fe', dias: 1, dias_limite: 15 },
    { document_id: 'd2', indice: 0, supplier_id: null, proveedor: 'Leído sin proveedor', cedula: '3101000555', estado: 'falta_fe' },
    { document_id: 'd3', indice: 0, supplier_id: 'sup-1', proveedor: 'Otra lectura', cedula: null, estado: 'falta_fe' },
  ],
}
beforeEach(() => { H.rpc = { data: base, error: null }; H.sups = { data: [{ id: 'sup-1', name: 'Proveedor de prueba 1', cedula: '3101000901' }], error: null }; H.ids = [] })

describe('getConciliacion · el proveedor del pago manda', () => {
  it('pide solo los proveedores de los pagos (una vez cada uno) y les pone su nombre y su cédula', async () => {
    const r = await getConciliacion(null, 120)
    expect(H.ids).toEqual([['sup-1']])
    if (!r.ok) throw new Error(r.error)
    expect(r.data.recepciones.map(x => [x.proveedor, x.cedula, x.cedula_leida_distinta])).toEqual([
      ['Proveedor de prueba 1', '3101000901', true],
      ['Leído sin proveedor', '3101000555', false],
      ['Proveedor de prueba 1', '3101000901', false],
    ])
  })
  it('si `suppliers` falla, el cruce se muestra como vino (no se inventa nada)', async () => {
    H.sups = { data: null, error: { code: '42501', message: 'x' } }
    const r = await getConciliacion(null, 120)
    if (!r.ok) throw new Error(r.error)
    expect(r.data.recepciones[0]).toMatchObject({ proveedor: 'Proveedor de prueva 1', cedula: '3101000907', cedula_leida_distinta: false })
  })
  it('si la base falla, el error de siempre y no se pide nada más', async () => {
    H.rpc = { data: null, error: { code: '42501', message: 'x' } }
    const r = await getConciliacion(null, 120)
    expect(r.ok).toBe(false)
    expect(H.ids).toEqual([])
  })
})

describe('getConciliacion · base con la 260 (#537: cedula_foto aparte)', () => {
  it('marca la cédula leída distinta con cedula_foto, con o sin la lista de proveedores', async () => {
    H.rpc = { data: { ...base, recepciones: [{ document_id: 'd1', indice: 0, supplier_id: 'sup-1', proveedor: 'Proveedor de prueva 1',
      cedula: '3101000901', cedula_foto: '3101000907', estado: 'falta_fe' }] }, error: null }
    let r = await getConciliacion(null, 120)
    if (!r.ok) throw new Error(r.error)
    expect(r.data.recepciones[0]).toMatchObject({ proveedor: 'Proveedor de prueba 1', cedula: '3101000901', cedula_leida_distinta: true })
    H.sups = { data: null, error: { code: '42501', message: 'x' } }
    r = await getConciliacion(null, 120)
    if (!r.ok) throw new Error(r.error)
    expect(r.data.recepciones[0]).toMatchObject({ proveedor: 'Proveedor de prueva 1', cedula: '3101000901', cedula_leida_distinta: true })
  })
})
