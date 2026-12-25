// @vitest-environment happy-dom
// 316 · «Ver conteos» → «Merma»: por producto y motivo, en cantidades; quién anotó, solo al abrir. Solo lectura, sin plata. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
const H = vi.hoisted(() => ({ leer: vi.fn() }))
vi.mock('../../../shared/api/invMermas', () => ({ mermasLeer: H.leer }))
import { MermaGerencia } from './MermaGerencia'
import { parsearMermasGerencia } from './mermaLogica'
const b = { unidad_hoy: 'g', unidad: 'g', motivo: 'se_vencio', nota: null, momento: '2026-12-09T16:12:00Z', recibida_en: '2026-12-09T16:12:08Z', quien: 'Nombre Ficticio', aparato: 'Tablet C', costo: 999 }
const DATOS = parsearMermasGerencia([{ ...b, id: '1', producto_id: 'p', nombre: 'Pescado A', cantidad: 900 }, { ...b, id: '2', producto_id: 'p', nombre: 'Pescado A', cantidad: 300, motivo: 'se_cayo', momento: '2026-12-08T16:00:00Z', recibida_en: '2026-12-09T14:00:00Z' },
  { ...b, id: '3', producto_id: 'a', nombre: 'Aguacate', cantidad: 6, unidad: 'ud', unidad_hoy: 'ud', anulada_en: '2026-12-09T17:00:00Z', anulada_motivo: 'cantidad', anulo: 'Jefa Ficticia' }])
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-10T05:30:00Z')) })   // 9-dic, 23:30 en Costa Rica
afterEach(() => { cleanup(); H.leer.mockReset(); vi.useRealTimers() })

describe('merma en «Ver conteos»', () => {
  it('la última semana, por producto, con sus motivos', async () => {
    H.leer.mockResolvedValue({ ok: true, data: DATOS }); render(<MermaGerencia local="l" area="cocina" />)
    expect((await screen.findByTestId('merma-resumen')).textContent).toBe('Cocina · del jue 3-dic al mié 9-dic · 2 anotaciones · 1 producto · Anuladas: 1')
    expect(H.leer).toHaveBeenCalledWith('l', 'cocina', '2026-12-03', '2026-12-09')
    const t = screen.getByText('Pescado A').closest('details')!
    expect(t.querySelector('summary')!.textContent).toBe('Pescado A1\u00a0200 gse venció o se puso feo 900 g · se cayó o se rompió 300 g'); expect(t.querySelector('summary')!.textContent).not.toMatch(/Nombre/)
    expect(screen.getByTestId('merma-g-2').textContent).toContain('llegó el mié 9-dic a las 08:00'); expect(screen.getByTestId('merma-g-1').textContent).not.toContain('llegó')
    expect(screen.getByTestId('merma-g-3').textContent).toContain('Anuló Jefa Ficticia'); expect(document.body.textContent).not.toMatch(/₡|999|costo/)
    expect(screen.queryByRole('button')).toBeNull()                 // solo lectura
  })
  it('vacío, error y cambio de fechas', async () => {
    H.leer.mockResolvedValueOnce({ ok: false, error: 'Sin acceso a los conteos de este local.' }).mockResolvedValue({ ok: true, data: [] }); render(<MermaGerencia local="l" area="barra" />)
    expect(await screen.findByText('Sin acceso a los conteos de este local.')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2026-12-01' } }); expect(await screen.findByText('No se anotó merma en estas fechas.')).toBeTruthy()
    await waitFor(() => expect(H.leer).toHaveBeenLastCalledWith('l', 'barra', '2026-12-01', '2026-12-09'))
  })
})
