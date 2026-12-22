// @vitest-environment happy-dom
//
// E15a (22-dic): «Confirmar» de a una. El 21-dic unas 12 confirmaciones en 12 s salieron juntas: 8 fallaron por tiempo.
// Pantalla real (CashPendientes) con la base simulada: cada confirmación queda en vuelo hasta que la prueba la suelta.
// Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { CashMovement } from '../../shared/types/database'
import type { ComprobanteCruce, Conciliacion } from '../../shared/fe/cruce'

type R = { ok: true; data: unknown } | { ok: false; error: string }
const H = vi.hoisted(() => ({
  unidas: new Set<string>(), enVuelo: 0, maximo: 0, orden: [] as string[], soltar: new Map<string, (r: unknown) => void>(),
  lecturaFalla: false, lecturaEnEspera: null as Promise<void> | null, enVueloAlLeer: [] as number[], leer: (() => null) as () => unknown,
}))
const cruce = vi.hoisted(() => ({
  getCruceAlDia: vi.fn(async () => {
    H.enVueloAlLeer.push(H.enVuelo)
    const d = H.leer()
    if (H.lecturaEnEspera) await H.lecturaEnEspera
    return H.lecturaFalla ? { ok: false, error: 'x' } : { ok: true, data: d }
  }),
  confirmarPagoExacto: vi.fn((id: string) => new Promise(res => {
    H.enVuelo++; H.maximo = Math.max(H.maximo, H.enVuelo); H.orden.push(id)
    H.soltar.set(id, r => { H.enVuelo--; if ((r as { ok: boolean }).ok) H.unidas.add(id); res(r) })
  })),
  confirmarPagoGrupo: vi.fn(), deshacerPagoGrupo: vi.fn(),
}))
vi.mock('../../shared/api/cash', () => ({ updateMovementStatus: vi.fn(), updateCashMovement: vi.fn(), sendPagoProveedorEmail: vi.fn() }))
vi.mock('../../shared/api/feCruce', () => cruce)
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => vi.fn(async () => ({ ok: true })) }))

import CashPendientes from './CashPendientes'
import { olvidarFilaConfirmar, TOPE_MS } from './filaConfirmar'

const IDS = ['m1', 'm2', 'm3', 'm4', 'm5']
const movs = IDS.map((id, i) => ({
  id, session_id: null, status: 'pendiente', amount_crc: 1000 * (i + 1), amount_usd: 0, created_at: '2026-11-25T18:00:00Z',
  description: `Pago ${id}`, subcategory: '', shift: null, supplier_name: 'Proveedor de prueba', employee_name: null,
  supplier_id: 'sup-1', location_id: 'local-a',
} as unknown as CashMovement))
const fe = (id: string, i: number) => ({
  id: `c-${id}`, tipo: 'factura', location_id: 'local-a', location_original: 'local-a', clase: 'normal', supplier_id: 'sup-1', fecha_emision: '2026-11-25',
  moneda: 'CRC', total: 1000 * (i + 1), esperado: 1000 * (i + 1), margen: 1, estado: 'espera_recepcion', notas: [], candidatos: [],
  pago_movimiento: H.unidas.has(id) ? id : null, pago_via: H.unidas.has(id) ? 'grupo' : null, servicio: false, saldo_a_favor: 0,
} as unknown as ComprobanteCruce)
H.leer = () => ({
  conc: { hoy: '2026-11-28', rol: 'owner', avisos_locales: [], cruce_exacta_auto: false, comprobantes: IDS.map(fe), recepciones: [] } as unknown as Conciliacion,
  exactas: new Map(IDS.filter(id => !H.unidas.has(id)).map(id => [id, { movimiento: id, comprobante: `c-${id}`, moneda: 'CRC', monto: 1, esperado: 1,
    dias: 0, fecha_pago: '2026-11-25', fecha_fe: '2026-11-25', tipo: 'exacta', n_pagos: 1 }])),
  app: new Set(), soltadas: new Map(), errorUnir: null,
})

const pintar = () => render(<CashPendientes movements={movs} sessions={[]} suppliers={[]} credits={[]} applications={[]} onRefresh={vi.fn()} rol="owner" />)
const fila = (id: string) => screen.getByText(`Pago ${id}`).closest('tr')!
const boton = (id: string) => fila(id).querySelector<HTMLButtonElement>('[data-sugerencia-grupo] button')!
const tocar = (...ids: string[]) => ids.forEach(id => fireEvent.click(boton(id)))
const soltar = async (id: string, r: R = { ok: true, data: {} }) => {
  await waitFor(() => expect(H.soltar.has(id)).toBe(true))
  await act(async () => { H.soltar.get(id)!(r); H.soltar.delete(id) })
}
const abierta = () => waitFor(() => expect(boton('m1').textContent).toBe('Confirmar'))
const lecturas = () => cruce.getCruceAlDia.mock.calls.length

beforeEach(() => {
  olvidarFilaConfirmar()
  H.unidas.clear(); H.enVuelo = 0; H.maximo = 0; H.orden = []; H.soltar.clear(); H.lecturaFalla = false; H.lecturaEnEspera = null; H.enVueloAlLeer = []
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks() })

describe('Caja → Pendientes · «Confirmar» en fila', () => {
  it('5 toques seguidos: nunca más de una llamada en vuelo, cada botón dice su estado y UNA sola relectura al final', async () => {
    pintar(); await abierta()
    tocar(...IDS)
    await waitFor(() => expect(H.orden).toEqual(['m1']))
    expect(IDS.map(id => boton(id).textContent)).toEqual(['Confirmando…', 'En espera…', 'En espera…', 'En espera…', 'En espera…'])
    fireEvent.click(boton('m1')); fireEvent.click(boton('m3'))   // tocar de nuevo no suma otra
    await soltar('m1')
    await waitFor(() => expect(boton('m2').textContent).toBe('Confirmando…'))
    expect(boton('m1').textContent).toBe('✓ Confirmada')
    expect(boton('m1').disabled).toBe(true)
    expect(lecturas()).toBe(1)
    for (const id of IDS.slice(1)) await soltar(id)
    await waitFor(() => expect(document.querySelectorAll('[data-sugerencia-grupo]')).toHaveLength(0))
    expect(screen.getAllByText(/✓ Cubre 1 factura/)).toHaveLength(5)
    expect(H.orden).toEqual(IDS)
    expect(H.maximo).toBe(1)
    expect(lecturas()).toBe(2)               // la de abrir y la del final
    expect(H.enVueloAlLeer).toEqual([0, 0])
  })

  it('una falla: las demás siguen, esa muestra su error y se puede reintentar', async () => {
    pintar(); await abierta()
    tocar('m1', 'm2', 'm3')
    await soltar('m1')
    await soltar('m2', { ok: false, error: 'Error ficticio de la base' })
    await soltar('m3')
    await waitFor(() => expect(fila('m3').textContent).toContain('✓ Cubre 1 factura'))
    expect(fila('m2').textContent).toContain('Error ficticio de la base')
    expect(boton('m2').textContent).toBe('Reintentar')
    expect(lecturas()).toBe(2)
    tocar('m2')
    expect(fila('m2').textContent).not.toContain('Error ficticio')
    await soltar('m2')
    await waitFor(() => expect(fila('m2').textContent).toContain('✓ Cubre 1 factura'))
    expect(lecturas()).toBe(3)
  })

  it('salir con la fila a medias: lo tocado se termina, y al volver se ve en qué va, sin repetir', async () => {
    const { unmount } = pintar(); await abierta()
    tocar('m1', 'm2', 'm3')
    await waitFor(() => expect(H.orden).toEqual(['m1']))
    unmount()
    await soltar('m1')
    await waitFor(() => expect(H.orden).toEqual(['m1', 'm2']))
    expect(lecturas()).toBe(1)
    pintar()
    await waitFor(() => expect(boton('m2').textContent).toBe('Confirmando…'))
    expect(boton('m3').textContent).toBe('En espera…')
    await soltar('m2'); await soltar('m3')
    await waitFor(() => expect(screen.getAllByText(/✓ Cubre 1 factura/)).toHaveLength(3))
    expect(H.orden).toEqual(['m1', 'm2', 'm3'])
    expect(H.maximo).toBe(1)
    expect(lecturas()).toBe(3)               // abrir, volver a abrir y la del final
  })

  it('si la relectura falla, los renglones quedan y la confirmada no se vuelve a ofrecer', async () => {
    pintar(); await abierta()
    H.lecturaFalla = true
    tocar('m1'); await soltar('m1')
    await waitFor(() => expect(lecturas()).toBe(2))
    await act(async () => {})
    expect(boton('m1').textContent).toBe('✓ Confirmada')
    expect(boton('m2').textContent).toBe('Confirmar')
  })

  it('lo que se toca durante la relectura espera a que termine', async () => {
    pintar(); await abierta()
    let seguir = () => {}
    H.lecturaEnEspera = new Promise<void>(r => { seguir = r })
    tocar('m1'); await soltar('m1')
    await waitFor(() => expect(lecturas()).toBe(2))
    tocar('m2')
    await act(async () => {})
    expect(boton('m2').textContent).toBe('En espera…')
    expect(H.orden).toEqual(['m1'])
    H.lecturaEnEspera = null
    await act(async () => { seguir() })
    await soltar('m2')
    await waitFor(() => expect(fila('m2').textContent).toContain('✓ Cubre 1 factura'))
  })

  it('una llamada colgada no tranca la fila', async () => {
    pintar(); await abierta()
    vi.useFakeTimers()
    tocar('m1', 'm2')
    await act(async () => { await vi.advanceTimersByTimeAsync(TOPE_MS + 1) })
    expect(fila('m1').textContent).toContain('No hubo respuesta')
    expect(H.orden).toEqual(['m1', 'm2'])
  })

  it('cambia el usuario: lo que esperaba no se manda', async () => {
    pintar(); await abierta()
    tocar('m1', 'm2')
    await waitFor(() => expect(H.orden).toEqual(['m1']))
    act(() => olvidarFilaConfirmar())
    await soltar('m1')
    await act(async () => {})
    expect(H.orden).toEqual(['m1'])
    expect(boton('m2').textContent).toBe('Confirmar')
  })
})
