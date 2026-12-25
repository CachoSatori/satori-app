// @vitest-environment happy-dom
// Historial → «✏ Editar» con la caja de ese día cerrada (mig 318): qué ve el encargado y qué se manda. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Employee, RoleTipPoints, TipSession } from '../../shared/types/database'
import type { PedidoCorreccion, Previa } from '../../shared/api/propinaCorreccion'

const H = vi.hoisted(() => ({ entradas: [] as unknown[], previa: vi.fn(), corregir: vi.fn() }))
vi.mock('../../shared/api/tips', () => ({ getTipEntriesBySession: vi.fn(async () => H.entradas) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/propinaCorreccion', async orig => ({ ...await orig<object>(), leerPrevia: H.previa, corregirTurno: H.corregir }))
import { ErrorCorreccion, INCIERTO } from '../../shared/api/propinaCorreccion'
import { previaDe } from './previaFalsa.testutil'
import TipHistory from './TipHistory'

const ent = (id: string, crc: number, payout: number) => ({ id: `t-${id}`, session_id: 's1', employee_id: id, hours_worked: 8, tip_amount_crc: crc, tip_amount_usd: 0, points: 80, payout_crc: payout, covered_role: null })
// Dos saloneros iguales: electrónico 30.000 + 10.000 = 40.000 · efectivo 20.000 · pozo 60.000 (30.000 cada uno)
const ENTRADAS = [ent('a', 30000, 30000), ent('b', 10000, 30000)]
const SES = { id: 's1', session_date: '2026-12-20', shift_type: 'PM', status: 'closed', exchange_rate: 500, pool_efectivo_crc: 20000, pool_efectivo_usd: 0,
  pool_barra_crc: 0, pool_barra_electronico_crc: 0, pool_total_crc: 60000 } as unknown as TipSession
const EMPS = [{ id: 'a', full_name: 'Ana Sala', role: 'salonero', is_active: true }, { id: 'b', full_name: 'Beto Sala', role: 'salonero', is_active: true }] as unknown as Employee[]
const PUNTOS = [{ role: 'salonero', points: 10 }] as unknown as RoleTipPoints[]
const cerrado = (c: Partial<Previa> = {}) => previaDe(SES, ENTRADAS, { caso: 'dia_cerrado', pagos: 1, pago: { id: 'p', monto: 40000, dia: '2026-12-20' }, vigente: 40000, ...c })
const onSaved = vi.fn(async () => {})

const digitos = (t: string | null | undefined) => (t ?? '').replace(/[^\d₡+−]/g, '')
const guardar = () => screen.getByRole('button', { name: /Guardar cambios|Guardando/ }) as HTMLButtonElement
const electronico = (i: number) => screen.getAllByText('Electrónico ₡')[i].parentElement!.querySelector('input')!
const poner = (i: number, v: number) => fireEvent.change(electronico(i), { target: { value: String(v) } })
const pedido = (i = 0) => H.corregir.mock.calls[i][0] as PedidoCorreccion
async function abrir(manager = true) {
  render(<TipHistory sessions={[SES]} employees={EMPS} rolePoints={PUNTOS} isManager={manager} onSaved={onSaved} />)
  fireEvent.click(screen.getByRole('button', { name: 'Ver' }))
  if (!manager) return
  const editar = await screen.findByRole('button', { name: /Editar/ })
  await waitFor(() => expect((editar as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(editar)
}
beforeEach(() => {
  vi.clearAllMocks(); H.entradas = ENTRADAS
  H.previa.mockImplementation(async () => cerrado())
  H.corregir.mockImplementation(async (p: PedidoCorreccion) => ({ caso: 'dia_cerrado', diferencia: 5000, eleccion: p.eleccion, movimiento_id: 'm', repetido: false }))
})
afterEach(() => { cleanup() })

describe('día cerrado', () => {
  it('sube 5.000: muestra pagado, corresponde y diferencia; ninguna opción marcada; pide motivo y elección', async () => {
    await abrir(); await screen.findByTestId('correccion-cerrada')
    poner(0, 35000)
    const caja = screen.getByTestId('correccion-cerrada')
    expect(caja.textContent).toContain('La caja de ese día ya cerró.')
    expect(digitos(caja.querySelector('p')!.textContent)).toBe('₡40000₡45000+₡5000')
    const radios = screen.getAllByRole('radio') as HTMLInputElement[]
    expect(radios).toHaveLength(3)
    expect(radios.some(r => r.checked)).toBe(false)
    expect(guardar().disabled).toBe(true)
    expect(screen.getByTestId('falta-correccion').textContent).toContain('motivo')
    fireEvent.change(screen.getByRole('textbox', { name: /Motivo/ }), { target: { value: ' faltó una tarjeta ' } })
    expect(guardar().disabled).toBe(true)
    fireEvent.click(screen.getByLabelText('Se paga hoy en efectivo'))
    expect(screen.getByTestId('correccion-en-caja').textContent).toContain('El pago viejo no se toca')
    expect(guardar().disabled).toBe(false)
    fireEvent.click(guardar())
    await waitFor(() => expect(H.corregir).toHaveBeenCalledTimes(1))
    // pozo = 20.000 + 35.000 + 10.000 = 65.000 → 32.500 cada uno (mismas horas y puntos)
    expect(pedido()).toMatchObject({ sesion: 's1', huella: 'h1', eleccion: 'efectivo_hoy', motivo: 'faltó una tarjeta', confirmaMonto: false, quitar: [],
      pozos: { pool_efectivo_crc: 20000, pool_total_crc: 65000 }, personas: [{ employee_id: 'a', tip_amount_crc: 35000, payout_crc: 32500 }, { employee_id: 'b', tip_amount_crc: 10000, payout_crc: 32500 }] })
    expect((await screen.findByTestId('correccion-guardada')).textContent).toContain('la salida de')
    expect(onSaved).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('correccion-cerrada')).toBeNull()
  })
  it('si pasa de subir a bajar, la elección vieja se cae', async () => {
    await abrir(); await screen.findByTestId('correccion-cerrada')
    poner(0, 35000); fireEvent.click(screen.getByLabelText('Se paga hoy en efectivo'))
    poner(0, 25000)
    const radios = screen.getAllByRole('radio') as HTMLInputElement[]
    expect(radios.map(r => r.parentElement!.textContent)).toEqual(['Lo devolvieron en efectivo', 'No se recupera'])
    expect(radios.some(r => r.checked)).toBe(false)
  })
  it('un número de ocho cifras: pide confirmar el monto', async () => {
    await abrir(); await screen.findByTestId('correccion-cerrada')
    poner(0, 35000000)
    fireEvent.change(screen.getByRole('textbox', { name: /Motivo/ }), { target: { value: 'x' } })
    fireEvent.click(screen.getByLabelText('Se paga hoy en efectivo'))
    expect(guardar().disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: /el electrónico correcto es/ }))
    expect(guardar().disabled).toBe(false)
    fireEvent.click(guardar())
    await waitFor(() => expect(pedido().confirmaMonto).toBe(true))
  })
  it('sin respuesta: lo dice, y volver a tocar manda EL MISMO pedido', async () => {
    H.corregir.mockRejectedValueOnce(new ErrorCorreccion(INCIERTO, { incierto: true }))
    await abrir(); await screen.findByTestId('correccion-cerrada')
    fireEvent.change(screen.getByRole('textbox', { name: /Motivo/ }), { target: { value: 'x' } })
    fireEvent.click(guardar())
    expect((await screen.findByTestId('error-edicion')).textContent).toBe(INCIERTO)
    fireEvent.click(guardar())
    await waitFor(() => expect(H.corregir).toHaveBeenCalledTimes(2))
    expect(pedido(1)).toEqual(pedido(0))
    expect(pedido().id).toMatch(/^[0-9a-f-]{36}$/)
  })
  it('doble toque: un solo pedido en vuelo', async () => {
    H.corregir.mockImplementation(() => new Promise(() => {}))
    await abrir(); await screen.findByTestId('correccion-cerrada')
    fireEvent.change(screen.getByRole('textbox', { name: /Motivo/ }), { target: { value: 'x' } })
    fireEvent.click(guardar()); fireEvent.click(guardar())
    expect(H.corregir).toHaveBeenCalledTimes(1)
    expect(guardar().disabled).toBe(true)
  })
  it('si la recarga falla después de guardar, no dice que falló la corrección', async () => {
    onSaved.mockRejectedValueOnce(new Error('sin red'))
    await abrir(); await screen.findByTestId('correccion-cerrada')
    fireEvent.change(screen.getByRole('textbox', { name: /Motivo/ }), { target: { value: 'x' } })
    fireEvent.click(guardar())
    expect(await screen.findByTestId('correccion-guardada')).toBeTruthy()
    expect(screen.queryByTestId('error-edicion')).toBeNull()
  })
})

describe('abrir', () => {
  it('se edita lo que la base tiene AHORA, no la copia de la pantalla; sacar a alguien va en «quitar»', async () => {
    H.previa.mockImplementation(async () => previaDe(SES, [ent('a', 31000, 30500), ent('b', 10000, 30500)], { huella: 'h9' }))
    await abrir()
    await waitFor(() => expect(electronico(0).value).toBe('31000'))
    expect(screen.queryByTestId('correccion-cerrada')).toBeNull()   // sin pago en Caja: ni motivo ni elección
    fireEvent.click(screen.getAllByRole('checkbox')[1])
    fireEvent.click(guardar())
    await waitFor(() => expect(H.corregir).toHaveBeenCalled())
    expect(pedido()).toMatchObject({ huella: 'h9', quitar: ['b'], motivo: null, eleccion: null })
    expect(pedido().personas).toHaveLength(1)
  })
  it('sin señal o con un error al leer: no entra a editar y lo dice', async () => {
    H.previa.mockRejectedValueOnce(new ErrorCorreccion('Sin señal no se puede corregir'))
    await abrir()
    expect((await screen.findByTestId('error-edicion')).textContent).toContain('Sin señal')
    expect(screen.queryByRole('button', { name: /Guardar cambios/ })).toBeNull()
  })
  it('una persona que esta vista no puede nombrar: no se edita', async () => {
    H.previa.mockImplementation(async () => previaDe(SES, [...ENTRADAS, ent('z', 0, 0)]))
    await abrir()
    expect((await screen.findByTestId('error-edicion')).textContent).toContain('personas inactivas')
  })
  it('el cajero no tiene «Editar»', async () => {
    await abrir(false)
    expect(screen.queryByRole('button', { name: /Editar/ })).toBeNull()
  })
})
