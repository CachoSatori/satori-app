// @vitest-environment happy-dom
// Mig 280 · «📝 Recetas · lo que falta» (owner): lista de respuestas, interruptor de Satori Conteo y «Actualizar preguntas
// y prioridad» (genera, lee la venta de 30 días, empareja por nombre y guarda SOLO fracciones). Datos ficticios.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const api = vi.hoisted(() => ({
  recetasRespuestas: vi.fn(), recetasActivar: vi.fn(), recetasGenerar: vi.fn(), recetasPrioridad: vi.fn(), recetasParaPareja: vi.fn(),
  getVentasProductos: vi.fn(), leerVinculos: vi.fn(),
}))
vi.mock('../../shared/api/recetarioVinculos', () => ({ leerVinculos: api.leerVinculos, leerVendidos: vi.fn() }))
vi.mock('../../shared/api/recetasEncuesta', () => ({ recetasRespuestas: api.recetasRespuestas, recetasActivar: api.recetasActivar, recetasGenerar: api.recetasGenerar, recetasPrioridad: api.recetasPrioridad, recetasParaPareja: api.recetasParaPareja }))
vi.mock('../../shared/api/posNdf', () => ({ getVentasProductos: api.getVentasProductos }))
import RecetasLoQueFalta from './RecetasLoQueFalta'

const DATOS = {
  activa: false, prioridadEn: null,
  resumen: { pendientes: 1, salteadas: 0, respondidas: 1, noSe: 0, anuladas: 0 },
  preguntas: [
    { id: 'q1', receta: 'Trago ficticio', area: 'barra', tipo: 'cantidad', texto: '¿Cuánto lleva?', contexto: 'Pepino', opciones: [],
      estado: 'respondida', ventaPct: 20,
      respuesta: { tipo: 'cantidad', cantidad: 2, unidad: 'ud', insumo: null, opcion: null, quien: 'Ana F.', aparato: 'Tablet', en: '2026-12-18T20:00:00Z', corregida: true, veces: 2 } },
    { id: 'q2', receta: 'Salsa ficticia', area: 'cocina', tipo: 'sin_ficha', texto: '¿Cómo es?', contexto: null, opciones: [],
      estado: 'pendiente', ventaPct: 0, respuesta: null },
  ],
}
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('RecetasLoQueFalta', () => {
  it('muestra las respondidas con quién, corregida y % de venta; filtra las abiertas', async () => {
    api.recetasRespuestas.mockResolvedValue({ ok: true, data: DATOS })
    const u = userEvent.setup()
    render(<RecetasLoQueFalta local="local-ficticio" nombreLocal="Local Ficticio" />)
    const tabla = await screen.findByTestId('recetas-tabla')
    expect(within(tabla).getByText('Trago ficticio')).toBeTruthy()
    expect(within(tabla).getByText('2 unidad')).toBeTruthy()
    expect(within(tabla).getByText('corregida (2 respuestas)')).toBeTruthy()
    expect(within(tabla).getByText('20 %')).toBeTruthy()
    expect(within(tabla).queryByText('Salsa ficticia')).toBeNull()
    await u.click(screen.getByRole('tab', { name: 'Sin responder' }))
    expect(within(screen.getByTestId('recetas-tabla')).getByText('Salsa ficticia')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/₡|precio|costo|monto/i)
  })

  it('interruptor: prende la lista en Satori Conteo del local', async () => {
    api.recetasRespuestas.mockResolvedValue({ ok: true, data: DATOS })
    api.recetasActivar.mockResolvedValue({ ok: true, data: true })
    const u = userEvent.setup()
    render(<RecetasLoQueFalta local="local-ficticio" nombreLocal="Local Ficticio" />)
    await u.click(await screen.findByRole('switch', { name: 'Mostrar en Satori Conteo de Local Ficticio' }))
    expect(api.recetasActivar).toHaveBeenCalledWith('local-ficticio', true)
  })

  it.each([
    ['sin nada ligado, por el nombre', [], [{ receta_id: 'r1', venta_pct: 1, codigos: 1 }]],
    ['con lo ligado, por la ficha ligada y no por el nombre',
      [{ id: 'v1', codigo: '1', destino: 'receta', recetaId: 'r2', desde: null }], [{ receta_id: 'r2', venta_pct: 1, codigos: 1 }]],
  ])('actualizar: genera, empareja la venta de 30 días y guarda solo fracciones por ficha (%s)', async (_n, codigos, guarda) => {
    api.leerVinculos.mockResolvedValue({ ok: true, dato: { local: 'local-ficticio', hoy: '2026-12-20', codigos, lotes: [] } })
    api.recetasRespuestas.mockResolvedValue({ ok: true, data: DATOS })
    api.recetasGenerar.mockResolvedValue({ ok: true, data: { nuevas: 2, abiertas: 5, anuladas: 0, total: 5 } })
    api.recetasParaPareja.mockResolvedValue({ ok: true, data: [{ id: 'r1', nombre: 'Trago ficticio azul', tipo: 'plato', activa: true }] })
    api.getVentasProductos.mockResolvedValue({
      productos: [{ codigo: '1', nombre: 'TRAGO FICTICIO AZUL', familia: 2, canal: 'salon', unidades: 1, montoCts: 25_000, facturas: 1, categoria: 'bebida', unidadesCero: 0 }],
      catalogo: [], netaCts: 100_000, meses: [], familias: [], sinLineas: { facturas: 0, cts: 0 },
    })
    api.recetasPrioridad.mockResolvedValue({ ok: true, data: 1 })
    const u = userEvent.setup()
    render(<RecetasLoQueFalta local="local-ficticio" nombreLocal="Local Ficticio" />)
    await u.click(await screen.findByRole('button', { name: 'Actualizar preguntas y prioridad' }))
    expect(await screen.findByText(/Listo: 5 preguntas abiertas/)).toBeTruthy()
    // la parte es sobre la venta con código (base de positivos), no la neta del período
    expect(api.recetasPrioridad).toHaveBeenCalledWith('local-ficticio', guarda)
    const [, desde, hasta] = api.getVentasProductos.mock.calls[0]
    expect((Date.parse(hasta) - Date.parse(desde)) / 86_400_000).toBe(29)
  })
})
