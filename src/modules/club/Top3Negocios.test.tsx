// @vitest-environment happy-dom
// Mig 283 (Regla A, decisión del dueño 18-dic) · Reportes → Negocios → «Top 3 del mes» (solo owner): el top 3 con su
// encargado; el owner registra qué se entregó y cuándo (nada automático) o anula con nota. Sin encargado no se registra.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { FilaTop3 } from '../../shared/api/club'

const api = vi.hoisted(() => ({ getTop3Negocios: vi.fn(), registrarBeneficioNegocio: vi.fn(), anularBeneficioNegocio: vi.fn(), getAvisoEncargado: vi.fn() }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/club', async orig => ({ ...(await orig<typeof import('../../shared/api/club')>()), ...api }))
import Top3Negocios from './Top3Negocios'

const fila = (x: Partial<FilaTop3>): FilaTop3 => ({ puesto: 1, negocio_id: 'n1', nombre: 'Tienda Ficticia', tipo: 'tienda', personas: 30, tarjetas: 12, encargado: { id: 'x1', nombre: 'Ana Ficticia' }, beneficio: null, ...x })

beforeEach(() => { for (const f of Object.values(api)) f.mockReset() })

describe('Top3Negocios', () => {
  it('lista el top 3 con su encargado; registrar manda negocio, mes, texto y fecha', async () => {
    api.getTop3Negocios.mockResolvedValue([fila({}), fila({ puesto: 2, negocio_id: 'n2', nombre: 'Hotel Ficticio', encargado: null })])
    api.registrarBeneficioNegocio.mockResolvedValue(1)
    render(<Top3Negocios mes="2026-11" local={null} />)
    expect(await screen.findByText('1.º Tienda Ficticia')).toBeTruthy()
    expect(screen.getByText(/sin encargado/)).toBeTruthy()
    expect(screen.getAllByText('Registrar beneficio entregado')).toHaveLength(1)   // el sin encargado no se puede registrar
    fireEvent.click(screen.getByText('Registrar beneficio entregado'))
    fireEvent.change(screen.getByPlaceholderText('Ej.: cena para dos'), { target: { value: 'Cena para dos' } })
    fireEvent.change(screen.getByDisplayValue(/^\d{4}-\d{2}-\d{2}$/), { target: { value: '2026-12-05' } })
    fireEvent.click(screen.getByText('Registrar entrega'))
    await waitFor(() => expect(api.registrarBeneficioNegocio).toHaveBeenCalledWith('n1', '2026-11-01', 'Cena para dos', '2026-12-05'))
  })

  it('con beneficio: muestra qué, a quién y cuándo; anular pide la nota', async () => {
    api.getTop3Negocios.mockResolvedValue([fila({ beneficio: { id: 7, beneficio: 'Cena para dos', entregado_en: '2026-12-05', a: 'Ana Ficticia', registrado_en: '2026-12-05T18:00:00Z' } })])
    api.anularBeneficioNegocio.mockResolvedValue(null)
    vi.stubGlobal('prompt', vi.fn(() => 'se cargó mal'))
    render(<Top3Negocios mes="2026-11" local={null} />)
    expect(await screen.findByText('Cena para dos')).toBeTruthy()
    fireEvent.click(screen.getByText('Anular'))
    await waitFor(() => expect(api.anularBeneficioNegocio).toHaveBeenCalledWith(7, 'se cargó mal'))
    vi.unstubAllGlobals()
  })
})
