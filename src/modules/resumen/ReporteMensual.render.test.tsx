// @vitest-environment happy-dom
//
// `/reporte-mensual` compara los mismos días: un mes a medias con ventas iguales a las del anterior da 0 %
// (antes sumaba el mes anterior entero y siempre parecía una caída).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.mock('../../shared/api/supabase', () => {
  const cadena = (): unknown => {
    const p: Record<string, unknown> = { then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], count: 0, error: null }).then(ok) }
    return new Proxy(p, { get: (o, k) => (k in o ? o[k as string] : () => cadena()) })
  }
  return { supabase: { from: () => cadena() } }
})
vi.mock('../../shared/api/tips', () => ({ getActiveEmployees: async () => [] }))

const DIA = {
  fileName: 'pos', uploadedAt: '2026-12-22',
  saloneros: { MESERO_FICTICIO: { pax: 4, total: 1000, com: 0, beb: 0, iCom: 0, iBeb: 0, iva: 0, serv: 0,
    promPax: 0, promPlato: 0, promBebida: 0, ratioCB: 0, ratioU: 0, bebPax: 0, prods: [] } },
}
let conVentas: string[] = []
vi.mock('../ventas/ventasFuente', async orig => ({
  ...(await orig<Record<string, unknown>>()),
  cargarHistEager: async () => ({}),
  ventasDelRango: async (desde: string, hasta: string) =>
    ({ dias: Object.fromEntries(conVentas.filter(f => f >= desde && f <= hasta).map(f => [f, DIA])), pm: {} }),
}))

import ReporteMensual from './ReporteMensual'

const mes = (ym: string, n: number) => Array.from({ length: n }, (_, i) => `${ym}-${String(i + 1).padStart(2, '0')}`)
const montar = () => render(<MemoryRouter><ReporteMensual /></MemoryRouter>)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-23T05:30:00Z'))   // 23:30 CR del 22-dic
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('ReporteMensual (/reporte-mensual) · mismos días', () => {
  it('mes a medias con días iguales: 0 %, y dice qué compara (también al compartir)', async () => {
    conVentas = [...mes('2026-11', 30), ...mes('2026-12', 22)]
    const share = vi.fn<(d: { text: string }) => Promise<void>>(async () => {})
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { share }))
    montar()
    const linea = await screen.findByText(/1 al 22 de diciembre contra 1 al 22 de noviembre/)
    expect(linea.textContent).toMatch(/\+0\.0%/)
    fireEvent.click(screen.getByText('↗ Compartir'))
    expect(share.mock.calls[0][0].text).toContain('1 al 22 de diciembre contra 1 al 22 de noviembre: +0.0%')
  })

  it('mes sin ventas todavía: no inventa una caída', async () => {
    conVentas = mes('2026-11', 30)
    montar()
    const linea = await screen.findByText(/todavía no hay ventas este mes/)
    expect(linea.parentElement!.textContent).not.toMatch(/%|₡/)
  })
})
