// @vitest-environment happy-dom
// Mig 284 · «Mi QR de descuento de empleado»: el QR propio y SOLO mis descuentos (sin quién los dio ni datos de otros).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'

const desc = vi.hoisted(() => ({ getMiQr: vi.fn(), getMisDescuentos: vi.fn(), renovarMiQr: vi.fn() }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/descuentos', async orig => ({ ...(await orig<typeof import('../../shared/api/descuentos')>()), ...desc }))
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn().mockResolvedValue('data:image/png;base64,AAAA') } }))

import MiQrDescuento, { MSG_SIN_FICHA } from './MiQrDescuento'

describe('MiQrDescuento', () => {
  beforeEach(() => { Object.values(desc).forEach(m => m.mockReset()) })

  it('muestra mi QR y mis descuentos del mes, pidiendo solo «los míos»', async () => {
    desc.getMiQr.mockResolvedValue({ empleado_id: 'e1', nombre: 'Empleado Ficticio', token: 'ab'.repeat(16) })
    desc.getMisDescuentos.mockResolvedValue([{ jornada: '2026-12-18', hora: '2026-12-18T19:05:00Z', pct: 30, descuento_crc: 3000 }])
    render(<MiQrDescuento />)
    expect(await screen.findByAltText('Mi QR de descuento de empleado')).toBeTruthy()
    expect(await screen.findByText('18/12 13:05 · 30 % · ₡3.000')).toBeTruthy()
    expect(screen.queryByText(/lo dio/)).toBeNull()
    expect(desc.getMisDescuentos).toHaveBeenCalledTimes(1)
  })

  it('sin ficha ligada: lo dice y no muestra QR', async () => {
    desc.getMiQr.mockResolvedValue(null)
    desc.getMisDescuentos.mockResolvedValue([])
    render(<MiQrDescuento />)
    expect(await screen.findByText(MSG_SIN_FICHA)).toBeTruthy()
    expect(screen.queryByAltText('Mi QR de descuento de empleado')).toBeNull()
  })
})
