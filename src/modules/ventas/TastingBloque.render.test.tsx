// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../../shared/api/supabase', () => ({ supabase: { rpc } }))
import TastingBloque from './TastingBloque'

const DATOS = {
  hay: true, mesas: 9, tasting: 19, menus: 9.5, personas: 25, neta_cts: 2900000, neta_tasting_cts: 1900000,
  incluidos: [['691', 'SAKE TASTING x2', 4], ['680', 'CAVA TASTING x2', 0]],
  revisar: [{ jornada: '2027-12-31', factura: 'Z1', mesa: '7', canal: 'salon', tasting: 2, pax: 0, personas: 2, motivos: ['sin_pax_con_carta'] }],
}
const ver = () => render(<TastingBloque local="santa-teresa" desde="2027-12-31" hasta="2027-12-31" />)
afterEach(() => { cleanup(); rpc.mockReset() })

describe('«Tasting» en Productos', () => {
  it('menús, personas, venta neta, lo incluido y la mesa a revisar', async () => {
    rpc.mockResolvedValue({ data: DATOS, error: null })
    const { container } = ver()
    await screen.findByRole('heading', { name: 'Tasting' })
    const cifra = (k: string) => container.querySelector(`[data-cifra="${k}"] .vt-kpi-value`)?.textContent
    expect([cifra('menus'), cifra('personas')]).toEqual(['9,5', '25'])
    expect(cifra('neta')).toMatch(/^₡29\D?000$/)
    expect(screen.getByTestId('tasting-incluido').textContent).toContain('SAKE TASTING x2: 4 · CAVA TASTING x2: 0')
    expect(container.querySelector('[data-factura="Z1"]')?.textContent).toContain('Pax a revisar')
  })

  it.each([
    ['no hubo tasting', { data: { hay: false }, error: null }],
    ['la base todavía no tiene la 352', { data: null, error: { code: 'PGRST202', message: 'x' } }],
  ])('%s: no se muestra nada', async (_, r) => {
    rpc.mockResolvedValue(r)
    const { container } = ver()
    await waitFor(() => expect(rpc).toHaveBeenCalled())
    await Promise.resolve()
    expect(container.textContent).toBe('')
  })

  it('un error se dice, no se muestra vacío', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'No autorizado' } })
    ver()
    expect((await screen.findByRole('alert')).textContent).toContain('No autorizado')
  })
})
