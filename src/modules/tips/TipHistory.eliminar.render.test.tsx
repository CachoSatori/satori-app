// @vitest-environment happy-dom
// «🗑 Eliminar»: la base dice si se puede (mig 325); con motivo, y nunca «eliminado» sin saberlo. Todo ficticio.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Employee, RoleTipPoints, TipSession } from '../../shared/types/database'

const H = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('../../shared/api/tips', () => ({ getTipEntriesBySession: vi.fn(async () => [{ id: 't', session_id: 's1', employee_id: 'a', hours_worked: 8, tip_amount_crc: 0, tip_amount_usd: 0, points: 80, payout_crc: 40000, covered_role: null }]) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: { rpc: (f: string, a: unknown) => ({ abortSignal: () => H.rpc(f, a) }) } }))
import TipHistory from './TipHistory'

const SES = { id: 's1', session_date: '2026-11-20', shift_type: 'PM', status: 'closed', exchange_rate: 500, pool_efectivo_crc: 40000, pool_efectivo_usd: 0, pool_barra_crc: 0, pool_barra_electronico_crc: 0, pool_total_crc: 40000 } as unknown as TipSession
const EMPS = [{ id: 'a', full_name: 'Ana Prueba', role: 'salonero', is_active: true }] as unknown as Employee[]
const PUNTOS = [{ role: 'salonero', points: 10 }] as unknown as RoleTipPoints[]
const saved = vi.fn(async () => {})
const bien = (data: unknown) => ({ data, error: null, status: 200 })
const mal = (code: string, message: string, status = 400) => ({ data: null, error: { code, message }, status })
const nombres = () => H.rpc.mock.calls.map(c => c[0])
const boton = (n: RegExp | string) => screen.getByRole('button', { name: n }) as HTMLButtonElement

async function tocar(isManager = true) {
  render(<TipHistory sessions={[SES]} employees={EMPS} rolePoints={PUNTOS} isManager={isManager} onSaved={saved} />)
  fireEvent.click(boton('Ver'))
  await screen.findByRole('button', { name: /Copiar/ })
  if (!isManager) return
  await waitFor(() => expect(boton(/🗑 Eliminar/).disabled).toBe(false))
  fireEvent.click(boton(/🗑 Eliminar/))
}
const escribir = (t: string) => fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: t } })
beforeEach(() => { vi.clearAllMocks(); H.rpc.mockImplementation(async (f: string) => bien(f === 'propina_eliminar_previa' ? { freno: null } : { estado: 'listo', repetido: false })) })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('Eliminar un turno cerrado', () => {
  it('se puede: pide motivo, lo manda, lo dice y vuelve a leer los turnos', async () => {
    await tocar()
    expect((await screen.findByText(/¿Eliminar el turno 2026-11-20/)).parentElement!.textContent).toContain('Queda registrado quién lo eliminó')
    expect(boton('Eliminar turno').disabled).toBe(true)
    escribir('   '); expect(boton('Eliminar turno').disabled).toBe(true)
    escribir(' se cargó dos veces '); fireEvent.click(boton('Eliminar turno'))
    expect((await screen.findByTestId('correccion-guardada')).textContent).toContain('eliminado. Quedó registrado')
    expect(H.rpc.mock.calls[1]).toEqual(['propina_turno_eliminar', { p_id: expect.stringMatching(/^[0-9a-f-]{36}$/), p_session: 's1', p_motivo: 'se cargó dos veces' }])
    expect(saved).toHaveBeenCalledTimes(1)
  })
  it('pagado o con la caja cerrada: dice por qué, sin motivo ni botón para eliminar', async () => {
    H.rpc.mockResolvedValue(bien({ freno: 'Este turno ya está pagado en Caja: no se elimina, se corrige con «✏ Editar».' }))
    await tocar()
    expect((await screen.findByTestId('eliminar-freno')).textContent).toContain('ya está pagado')
    expect(screen.queryByRole('button', { name: 'Eliminar turno' })).toBeNull(); expect(screen.queryByLabelText('Motivo')).toBeNull()
    fireEvent.click(boton('Volver'))
    expect(boton(/Editar/).disabled).toBe(false); expect(nombres()).toEqual(['propina_eliminar_previa'])
  })
  it('lo pagaron mientras se escribía: la base lo frena y se ve el motivo', async () => {
    await tocar(); await screen.findByLabelText('Motivo'); escribir('x')
    H.rpc.mockResolvedValue(mal('PC013', 'Este turno ya está pagado en Caja.'))
    fireEvent.click(boton('Eliminar turno'))
    expect((await screen.findByTestId('eliminar-freno')).textContent).toContain('ya está pagado')
    expect(screen.queryByRole('button', { name: 'Eliminar turno' })).toBeNull(); expect(saved).not.toHaveBeenCalled()
  })
  it('sin respuesta: no dice que se eliminó; reintentar manda el MISMO pedido, y al salir se vuelve a leer', async () => {
    await tocar(); await screen.findByLabelText('Motivo'); escribir('x')
    H.rpc.mockRejectedValue(new TypeError('Failed to fetch'))
    fireEvent.click(boton('Eliminar turno'))
    expect((await screen.findByTestId('eliminar-error')).textContent).toContain('no sabemos si se eliminó')
    fireEvent.click(boton('Eliminar turno')); await waitFor(() => expect(H.rpc).toHaveBeenCalledTimes(3))
    expect(H.rpc.mock.calls[2][1]).toEqual(H.rpc.mock.calls[1][1])
    await waitFor(() => expect(boton('No eliminar').disabled).toBe(false)); fireEvent.click(boton('No eliminar'))
    expect(saved).toHaveBeenCalledTimes(1); expect(screen.queryByTestId('correccion-guardada')).toBeNull()
  })
  it('si no se pudo revisar, no ofrece eliminar: reintenta', async () => {
    H.rpc.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await tocar()
    expect((await screen.findByTestId('eliminar-error')).textContent).toContain('No se pudo leer')
    expect(screen.queryByRole('button', { name: 'Eliminar turno' })).toBeNull()
    fireEvent.click(boton('Reintentar')); expect(await screen.findByLabelText('Motivo')).toBeTruthy()
  })
  it('sin señal: no lo intenta', async () => {
    await tocar(); await screen.findByLabelText('Motivo'); escribir('x'); vi.stubGlobal('navigator', { onLine: false })
    fireEvent.click(boton('Eliminar turno'))
    expect((await screen.findByTestId('eliminar-error')).textContent).toContain('Sin señal no se puede eliminar'); expect(nombres()).toEqual(['propina_eliminar_previa'])
  })
  it('el cajero no ve el botón', async () => { await tocar(false); expect(screen.queryByRole('button', { name: /Eliminar/ })).toBeNull() })
})
