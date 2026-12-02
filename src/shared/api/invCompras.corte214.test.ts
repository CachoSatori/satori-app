// Mig 214, ronda 2 (verificador de #429): «Por factura» trae SOLO facturas emitidas (o llegadas, sin fecha) desde el
// corte FE, leído de la base con `fe_corte_historico()`. Antes entraba una factura vieja si compartía una llave con una
// nueva. Cliente de Supabase falso: devuelve TODO (no aplica filtros) para probar también el filtro del cliente. Datos ficticios.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const H = vi.hoisted(() => ({ ors: [] as string[], corte: { data: '2026-11-01 06:00:00+00' as unknown, error: null as unknown } }))
const DATOS: Record<string, unknown[]> = {
  inv_linea_producto: [], fe_linea_cuenta: [], fe_emisor_servicio: [],
  fe_comprobantes_pl: [
    { id: 'n1', location_id: 'local-a', clave: 'c-n1', tipo: 'factura', fecha_emision: '2026-11-20T16:00:00+00:00', emisor_cedula: '310100000901', moneda: 'CRC', tipo_cambio: 1 },
    { id: 'v1', location_id: 'local-a', clave: 'c-v1', tipo: 'factura', fecha_emision: '2026-10-20T16:00:00+00:00', emisor_cedula: '310100000901', moneda: 'CRC', tipo_cambio: 1 },
    { id: 's1', location_id: 'local-a', clave: 'c-s1', tipo: 'factura', fecha_emision: null, emisor_cedula: '310100000901', moneda: 'CRC', tipo_cambio: 1 },
    { id: 's2', location_id: 'local-a', clave: 'c-s2', tipo: 'factura', fecha_emision: null, emisor_cedula: '310100000901', moneda: 'CRC', tipo_cambio: 1 },
  ],
  fe_comprobantes: [
    { id: 'n1', recibido_en: '2026-11-20T17:00:00+00:00' }, { id: 'v1', recibido_en: '2026-10-20T17:00:00+00:00' },
    { id: 's1', recibido_en: '2026-10-25T17:00:00+00:00' }, { id: 's2', recibido_en: '2026-11-03T17:00:00+00:00' },
  ],
  fe_lineas: ['n1', 'v1', 's1', 's2'].map(id => ({ comprobante_id: id, numero_linea: 1, cabys: null, codigo_comercial: 'ABC', detalle: 'Prueba',
    cantidad: 1, unidad: 'Kg', unidad_comercial: null, precio_unitario: 1, monto_total: 1, descuento: null, subtotal: 1, impuesto_tarifa: 0,
    impuesto_monto: 0, total_linea: 1 })),
}
function consulta(tabla: string) {
  const q: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'order', 'in']) q[m] = () => q
  q.or = (f: string) => { H.ors.push(f); return q }
  q.range = (a: number, b: number) => Promise.resolve({ data: (DATOS[tabla] ?? []).slice(a, b + 1), error: null })
  q.then = (r: (v: unknown) => unknown) => Promise.resolve({ data: DATOS[tabla] ?? [], error: null }).then(r)
  return q
}
vi.mock('./supabase', () => ({ supabase: { from: (t: string) => consulta(t), rpc: async (fn: string) => (fn === 'fe_corte_historico' ? H.corte : { data: null, error: { code: '404' } }) } }))
import { getFacturasPorAsociar } from './invCompras'

const pend = [{ location_id: 'local-a', proveedor: '310100000901', llave: 'c|ABC|kg' }]
beforeEach(() => { H.ors = []; H.corte = { data: '2026-11-01 06:00:00+00', error: null } })

describe('mig 214 ronda 2 — «Por factura» desde el corte', () => {
  it('solo entran las emitidas desde el corte y, sin fecha de emisión, las llegadas desde el corte', async () => {
    const r = await getFacturasPorAsociar(pend)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.facturas.map(f => f.id).sort()).toEqual(['n1', 's2'])
  })
  it('la base filtra por el corte leído por RPC (no escrito en el código)', async () => {
    H.corte = { data: '2026-10-15 06:00:00+00', error: null }
    const r = await getFacturasPorAsociar(pend)
    expect(H.ors).toEqual(['fecha_emision.gte.2026-10-15T06:00:00.000Z,fecha_emision.is.null'])
    expect(r.ok && r.data.facturas.map(f => f.id).sort()).toEqual(['n1', 's1', 's2', 'v1'])
  })
  it('sin corte (RPC con error o vacío) no muestra nada viejo: error', async () => {
    H.corte = { data: null, error: { code: '42501' } }
    expect((await getFacturasPorAsociar(pend)).ok).toBe(false)
    H.corte = { data: null, error: null }
    expect((await getFacturasPorAsociar(pend)).ok).toBe(false)
  })
})
