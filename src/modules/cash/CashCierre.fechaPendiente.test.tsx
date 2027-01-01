// @vitest-environment happy-dom
//
// Incidente 27/28-nov: a las 00:30 CR del 28 el Cierre del día arranca en el día pendiente (27), no en el calendario;
// elegir o sellar el 28 con el 27 pendiente pide confirmar; el aviso de turno abierto lleva a cerrarlo. Solo fecha,
// presentación y navegación: el payload del Mediodía es el de siempre (se mira solo `session_date`). Datos ficticios.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { CashSession } from '../../shared/types/database'
import { conRelojCR } from '../../test/relojCR.testutil'

const api = vi.hoisted(() => ({
  saveCierreParcial: vi.fn(async (payload: Record<string, unknown>) => ({ saved: payload })),
  getCierresDia:     vi.fn(async () => [] as unknown[]),
}))
vi.mock('../../shared/api/cash', () => ({
  ...api,
  getAllCashMovements: vi.fn(async () => []),
  getCashSessions:     vi.fn(async () => []),
  createDayMovement:   vi.fn(async () => ({})),
  sendCierreEmail:     vi.fn(async () => {}),
}))
vi.mock('../../shared/api/exchangeRate', () => ({ getCurrentRate: vi.fn(async () => 600) }))
vi.mock('../../shared/api/tips', () => ({ getTipPayoutsSince: vi.fn(async () => []) }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'manager', full_name: 'Encargado Prueba' } }) }))
// El hook de cambios de pago, mínimo: deja ver el `alResolver` de la PRIMERA vuelta (una función vieja que relee).
const reemplazos = vi.hoisted(() => ({ primero: null as null | (() => void) }))
vi.mock('./useReemplazosAparato', () => ({
  useMovimientosSinReemplazados: (m: unknown[], o?: { alResolver?: () => void }) => {
    if (!reemplazos.primero && o?.alResolver) reemplazos.primero = o.alResolver
    return { cuenta: m, abiertos: [], estados: {} }
  },
}))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => vi.fn(async () => ({ ok: true })) }))

import CashCierre from './CashCierre'

const turno28: CashSession = { id: 's28', session_date: '2026-11-28', status: 'open', cajero_name: 'Caja Prueba' } as CashSession
const fechaInput = () => screen.getByLabelText('Fecha del cierre') as HTMLInputElement
const cargado = () => screen.findByLabelText('Fecha del cierre')
const montos = () => Array.from(document.querySelectorAll<HTMLInputElement>('.cierre-monto input'))
const sellarMediodia = async () => {
  const btn = await screen.findByText(/Confirmar cierre mediodía/)
  fireEvent.change(montos()[0], { target: { value: '120000' } })
  fireEvent.click(btn)
}

beforeEach(() => { vi.clearAllMocks(); reemplazos.primero = null; api.getCierresDia.mockReset(); api.getCierresDia.mockResolvedValue([]) })

describe('Cierre del día a las 00:30 CR del 28-nov', () => {
  conRelojCR({ iso: '2026-11-28T06:30:00Z', hoy: '2026-11-28' })

  it('con el 27 sin completo → abre en el 27 y el Mediodía se sella con el 27, sin aviso', async () => {
    render(<CashCierre onRefresh={vi.fn()} diaPendiente="2026-11-27" />)
    await cargado()
    expect(fechaInput().value).toBe('2026-11-27')
    await sellarMediodia()
    await waitFor(() => expect(api.saveCierreParcial).toHaveBeenCalledTimes(1))
    expect(api.saveCierreParcial.mock.calls[0][0]).toMatchObject({ session_date: '2026-11-27', tipo: 'parcial_mediodia' })
    expect(screen.queryByTestId('aviso-fecha-pendiente')).toBeNull()
  })

  it('con todo cerrado → hoy (28), sin aviso', async () => {
    render(<CashCierre onRefresh={vi.fn()} diaPendiente={null} />)
    await cargado()
    expect(fechaInput().value).toBe('2026-11-28')
    await sellarMediodia()
    await waitFor(() => expect(api.saveCierreParcial).toHaveBeenCalledTimes(1))
    expect(api.saveCierreParcial.mock.calls[0][0]).toMatchObject({ session_date: '2026-11-28' })
  })

  it('(#390 I1/I2) mientras carga el pendiente: «Cargando…», sin fecha ni sellado; al saberlo abre directo en el 27', async () => {
    const { rerender } = render(<CashCierre onRefresh={vi.fn()} estadoPendiente="cargando" />)
    expect(screen.getByText('Cargando…')).toBeTruthy()
    expect(screen.queryByLabelText('Fecha del cierre')).toBeNull()
    expect(screen.queryByText(/Confirmar cierre mediodía/)).toBeNull()
    expect(api.getCierresDia).not.toHaveBeenCalled()   // ni siquiera lee el día de «hoy»: no hay salto
    rerender(<CashCierre onRefresh={vi.fn()} estadoPendiente="listo" diaPendiente="2026-11-27" />)
    expect(((await cargado()) as HTMLInputElement).value).toBe('2026-11-27')
    expect(api.getCierresDia).not.toHaveBeenCalledWith('2026-11-28')
  })

  it('(#390 I2) cierres ilegibles (offline): mensaje claro, nada que sellar, «Reintentar» recarga', async () => {
    const onRefresh = vi.fn()
    render(<CashCierre onRefresh={onRefresh} estadoPendiente="error" diaPendiente={null} />)
    expect(screen.getByRole('alert').textContent).toContain('No se pudieron leer los cierres del local')
    expect(screen.queryByLabelText('Fecha del cierre')).toBeNull()
    expect(screen.queryByText(/Confirmar cierre/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(onRefresh).toHaveBeenCalledTimes(1)
  })

  it('(#390 I1) la lectura vieja que llega tarde (28) no pisa la del día elegido (27)', async () => {
    const parcial27 = {
      id: 'c27', session_date: '2026-11-27', manager: 'Encargado Prueba', tipo: 'parcial_mediodia',
      vm_crc: 0, vm_usd: 0, propinas_m_crc: 0, otros_m_crc: 0, ef_real_m_crc: 0,
      vn_crc: 0, vn_usd: 0, propinas_n_crc: 0, otros_n_crc: 0, ef_real_n_crc: 0,
      sep_diaria_crc: 0, sep_diaria_usd: 0, sep_registradora_crc: 0, sep_registradora_usd: 0,
      remanente_crc: 0, remanente_usd: 0, diferencia_crc: 0, ajuste_tipo: '', ajuste_motivo: '',
      notas: '', tipo_cambio: 600, created_at: '2026-11-27T20:00:00Z', updated_at: '2026-11-27T20:00:00Z',
    }
    let soltar27: (v: unknown[]) => void = () => {}
    let lecturas27 = 0
    api.getCierresDia.mockImplementation(((f?: string) => {
      if (f !== '2026-11-27') return Promise.resolve([])
      // La 1.ª lectura del 27 queda en vuelo; la 2.ª (más nueva) trae el Mediodía sellado.
      return ++lecturas27 === 1 ? new Promise<unknown[]>(r => { soltar27 = r }) : Promise.resolve([parcial27])
    }) as never)
    render(<CashCierre onRefresh={vi.fn()} diaPendiente={null} />)   // todo cerrado → abre en hoy (28)
    await cargado()
    fireEvent.change(fechaInput(), { target: { value: '2026-11-27' } })   // más viejo: sin aviso
    await waitFor(() => expect(lecturas27).toBe(1))
    // Una función de una vuelta vieja (armada con la fecha 28) relee: tiene que leer el día en pantalla (27).
    reemplazos.primero?.()
    await waitFor(() => expect(document.querySelector('[data-fase="mediodia"]')?.className).toContain('ok'))
    expect(lecturas27).toBe(2)
    soltar27([])   // llega tarde la lectura VIEJA del 27 (sin Mediodía): se descarta
    await new Promise(r => setTimeout(r, 30))
    expect(fechaInput().value).toBe('2026-11-27')
    expect(document.querySelector('[data-fase="mediodia"]')?.className).toContain('ok')
    expect(screen.queryByText(/Confirmar cierre mediodía/)).toBeNull()
  })

  it('(pedido del dueño) la fecha de trabajo se avisa al módulo y, al remontar (refresco), sigue en esa fecha', async () => {
    const fechas: string[] = []
    const { unmount } = render(<CashCierre onRefresh={vi.fn()} diaPendiente="2026-11-27" onFechaCambia={f => fechas.push(f)} />)
    await cargado()
    expect(fechas.at(-1)).toBe('2026-11-27')
    fireEvent.change(fechaInput(), { target: { value: '2026-11-28' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Sí, es el 28-nov' }))
    expect(fechas.at(-1)).toBe('2026-11-28')
    unmount()   // el spinner de Caja desmonta la pestaña al refrescar
    render(<CashCierre onRefresh={vi.fn()} diaPendiente="2026-11-27" fechaInicial={fechas.at(-1)} />)
    expect(((await cargado()) as HTMLInputElement).value).toBe('2026-11-28')
  })

  it('(pedido del dueño) un «Sí» ya dado en la sesión no se vuelve a pedir tras el remontado; «Sí» se anota', async () => {
    const anotar = vi.fn()
    const { unmount } = render(<CashCierre onRefresh={vi.fn()} fechaInicial="2026-11-28" diaPendiente="2026-11-27" onConfirmarFecha={anotar} />)
    await cargado()
    await sellarMediodia()
    fireEvent.click(await screen.findByRole('button', { name: 'Sí, es el 28-nov' }))
    expect(anotar).toHaveBeenCalledWith('2026-11-27', '2026-11-28')
    await waitFor(() => expect(api.saveCierreParcial).toHaveBeenCalledTimes(1))
    unmount(); api.saveCierreParcial.mockClear()
    render(<CashCierre onRefresh={vi.fn()} fechaInicial="2026-11-28" diaPendiente="2026-11-27" confirmadas={['2026-11-27>2026-11-28']} />)
    await cargado()
    await sellarMediodia()
    await waitFor(() => expect(api.saveCierreParcial).toHaveBeenCalledTimes(1))
    expect(api.saveCierreParcial.mock.calls[0][0]).toMatchObject({ session_date: '2026-11-28' })
    expect(screen.queryByTestId('aviso-fecha-pendiente')).toBeNull()
  })

  it('elegir el 28 con el 27 pendiente → aviso grande; «Volver al 27-nov» vuelve al 27', async () => {
    render(<CashCierre onRefresh={vi.fn()} diaPendiente="2026-11-27" />)
    await cargado()
    fireEvent.change(fechaInput(), { target: { value: '2026-11-28' } })
    const aviso = await screen.findByTestId('aviso-fecha-pendiente')
    expect(aviso.textContent).toContain('Vas a cerrar el 28-nov, pero el 27-nov todavía no está cerrado. ¿Seguro?')
    fireEvent.click(screen.getByRole('button', { name: 'Volver al 27-nov' }))
    expect(((await cargado()) as HTMLInputElement).value).toBe('2026-11-27')
    expect(screen.queryByTestId('aviso-fecha-pendiente')).toBeNull()
  })

  it('«Sí, es el 28-nov» deja el 28 y ya no vuelve a preguntar al sellar', async () => {
    render(<CashCierre onRefresh={vi.fn()} diaPendiente="2026-11-27" />)
    await cargado()
    fireEvent.change(fechaInput(), { target: { value: '2026-11-28' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Sí, es el 28-nov' }))
    expect(fechaInput().value).toBe('2026-11-28')
    await sellarMediodia()
    await waitFor(() => expect(api.saveCierreParcial).toHaveBeenCalledTimes(1))
    expect(api.saveCierreParcial.mock.calls[0][0]).toMatchObject({ session_date: '2026-11-28' })
  })

  it('sellar el 28 (llegó por la alerta) con el 27 pendiente → aviso ANTES de sellar; «Volver» no sella', async () => {
    render(<CashCierre onRefresh={vi.fn()} fechaInicial="2026-11-28" diaPendiente="2026-11-27" />)
    await cargado()
    expect(fechaInput().value).toBe('2026-11-28')
    await sellarMediodia()
    expect(await screen.findByTestId('aviso-fecha-pendiente')).toBeTruthy()
    expect(api.saveCierreParcial).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Volver al 27-nov' }))
    expect(((await cargado()) as HTMLInputElement).value).toBe('2026-11-27')
    expect(api.saveCierreParcial).not.toHaveBeenCalled()
  })

  it('sellar el 28 y confirmar «Sí» → sella el 28 (la confirmación sigue con lo pedido)', async () => {
    render(<CashCierre onRefresh={vi.fn()} fechaInicial="2026-11-28" diaPendiente="2026-11-27" />)
    await cargado()
    await sellarMediodia()
    fireEvent.click(await screen.findByRole('button', { name: 'Sí, es el 28-nov' }))
    await waitFor(() => expect(api.saveCierreParcial).toHaveBeenCalledTimes(1))
    expect(api.saveCierreParcial.mock.calls[0][0]).toMatchObject({ session_date: '2026-11-28' })
  })

  it('turno abierto: el aviso dice de qué día es y «Cerrar el turno ahora» navega (no cierra nada)', async () => {
    const irACerrar = vi.fn()
    render(<CashCierre onRefresh={vi.fn()} openSession={turno28} diaPendiente="2026-11-27" onIrACerrarTurno={irACerrar} />)
    await cargado()
    const banner = await screen.findByText(/turno de caja abierto/)
    expect(banner.textContent).toContain('del 28-nov')
    expect(banner.textContent).toMatch(/ese turno es del 28-nov.*cierre del 27-nov/)
    fireEvent.click(screen.getByRole('button', { name: /Cerrar el turno ahora/ }))
    expect(irACerrar).toHaveBeenCalledTimes(1)
    expect(api.saveCierreParcial).not.toHaveBeenCalled()
  })

  it('(#730) el 27 quedó SIN caja y está abierta la del 28: no manda a cerrarla; el botón va a Caja Diaria', async () => {
    const irACerrar = vi.fn(), irACaja = vi.fn()
    render(<CashCierre onRefresh={vi.fn()} openSession={turno28} diaPendiente="2026-11-27" ayerSinCaja="2026-11-27" onIrACerrarTurno={irACerrar} onIrACajaDiaria={irACaja} />)
    await cargado()
    expect(screen.getByTestId('cierre-ayer-sin-caja').textContent).toContain('No cierres la caja del 28-nov para esto')
    expect(screen.queryByRole('button', { name: /Cerrar el turno ahora/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Ir a Caja Diaria/ }))
    expect(irACaja).toHaveBeenCalledTimes(1)
    expect(irACerrar).not.toHaveBeenCalled()
  })

  it('(#730) si la abierta es de un día ANTERIOR, sigue mandando a cerrarla', async () => {
    const turno26 = { ...turno28, id: 's26', session_date: '2026-11-26' } as CashSession
    render(<CashCierre onRefresh={vi.fn()} openSession={turno26} diaPendiente="2026-11-27" ayerSinCaja="2026-11-27" onIrACerrarTurno={vi.fn()} />)
    await cargado()
    expect(screen.queryByTestId('cierre-ayer-sin-caja')).toBeNull()
    expect(screen.getByRole('button', { name: /Cerrar el turno ahora/ })).toBeTruthy()
  })

  it('(#390 r5) tocar un campo o un botón del Cierre avisa «trabajo» (renueva la marca de la fecha)', async () => {
    const onTrabajo = vi.fn()
    render(<CashCierre onRefresh={vi.fn()} diaPendiente={null} onTrabajo={onTrabajo} />)
    await screen.findByText(/Confirmar cierre mediodía/)
    fireEvent.input(montos()[0], { target: { value: '5' } })
    expect(onTrabajo).toHaveBeenCalled()
  })
})
