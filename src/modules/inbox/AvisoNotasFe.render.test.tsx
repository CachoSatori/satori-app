// @vitest-environment happy-dom
// 212 (D10): el aviso de la Bandeja. Solo dice; no cambia el monto. Datos ficticios.
import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import AvisoNotasFe from './AvisoNotasFe'

const H = vi.hoisted(() => ({ res: { ok: true, data: null } as unknown }))
const api = vi.hoisted(() => ({ getAvisoNotas: vi.fn(async () => H.res) }))
vi.mock('../../shared/api/feCruce', () => api)
afterEach(() => vi.clearAllMocks())
const CLAVE = '5'.repeat(50)

describe('AvisoNotasFe', () => {
  it('factura con NC: «Esta factura tiene una nota de crédito. Total a pagar: ₡…»', async () => {
    H.res = { ok: true, data: { moneda: 'CRC', total: 30000, esperado: 20000, notas_credito: 1, notas_debito: 0, anulada: false } }
    render(<AvisoNotasFe clave={CLAVE} />)
    expect(await screen.findByText(/Esta factura tiene una nota de crédito\. Total a pagar: ₡20\.000/)).toBeTruthy()
    expect(api.getAvisoNotas).toHaveBeenCalledWith(CLAVE)
  })
  it('sin notas, con error de la base o sin clave de 50 dígitos: no dibuja nada (y sin clave ni pregunta)', async () => {
    H.res = { ok: true, data: null }
    const { container, unmount } = render(<AvisoNotasFe clave={CLAVE} />)
    await waitFor(() => expect(api.getAvisoNotas).toHaveBeenCalled())
    expect(container.textContent).toBe('')
    unmount()
    H.res = { ok: false, error: 'No se pudo leer si la factura tiene notas.' }
    const r2 = render(<AvisoNotasFe clave={CLAVE} />)
    await waitFor(() => expect(api.getAvisoNotas).toHaveBeenCalledTimes(2))
    expect(r2.container.textContent).toBe('')
    r2.unmount()
    render(<AvisoNotasFe clave="12345" />)
    expect(api.getAvisoNotas).toHaveBeenCalledTimes(2)
  })
})
