// @vitest-environment happy-dom
// Un turno cerrado se muestra y se corrige con los puestos y puntos con que se cerró, no con los de hoy. Todo ficticio.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { Employee, RoleTipPoints, TipSession } from '../../shared/types/database'
import type { PedidoCorreccion } from '../../shared/api/propinaCorreccion'

const H = vi.hoisted(() => ({ entradas: [] as unknown[], ses: {} as unknown, corregir: vi.fn() }))
vi.mock('../../shared/api/tips', () => ({ getTipEntriesBySession: vi.fn(async () => H.entradas), getAttendanceHistory: vi.fn(async () => []) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/propinaCorreccion', async orig => ({ ...await orig<object>(), corregirTurno: H.corregir,
  leerPrevia: vi.fn(async () => (await import('./previaFalsa.testutil')).previaDe(H.ses, H.entradas)) }))
import TipHistory from './TipHistory'
import TipQuincenal from './TipQuincenal'
import TipStats from './TipStats'

// Pozo 100.000 · Ana y Beto saloneros (8 h × 10), Eli barback (8 h × 4), Caro barman (8 h × 1) → 200 puntos, ₡500 cada uno; 8.000 de barra, por horas
const ent = (id: string, points: number, payout: number, crc = 0) => ({ id: `t-${id}`, session_id: 's1', employee_id: id, hours_worked: 8, tip_amount_crc: crc, tip_amount_usd: 0, points, payout_crc: payout, covered_role: null })
const ENTRADAS = [ent('a', 80, 40000, 20000), ent('b', 80, 40000), ent('e', 32, 20000), ent('c', 8, 8000)]
const SES = { id: 's1', session_date: '2026-11-20', shift_type: 'PM', status: 'closed', exchange_rate: 500, pool_efectivo_crc: 80000, pool_efectivo_usd: 0,
  pool_barra_crc: 8000, pool_barra_electronico_crc: 0, pool_total_crc: 108000 } as unknown as TipSession
const emp = (id: string, full_name: string, role: string) => ({ id, full_name, role, is_active: true }) as unknown as Employee
// Hoy a Eli lo pasaron a salonero.
const EMPS = [emp('a', 'Ana Prueba', 'salonero'), emp('b', 'Beto Prueba', 'salonero'), emp('c', 'Caro Prueba', 'barman'), emp('e', 'Eli Prueba', 'salonero'), emp('i', 'Ivo Prueba', 'cocina')]
const PUNTOS = [['salonero', 10], ['barman', 1], ['barback', 4], ['cocina', 5]].map(([role, points]) => ({ role, points })) as unknown as RoleTipPoints[]
const pedido = () => H.corregir.mock.calls[0][0] as PedidoCorreccion
const guardar = () => screen.getByRole('button', { name: /Guardar cambios/ }) as HTMLButtonElement
const fila = (id: string) => screen.getByTestId(`cambio-${id}`).textContent!
const cuadro = (nombre: string) => within(screen.getByText(nombre, { selector: 'div[style*="700"]' }).parentElement!.parentElement!.parentElement!)

async function ver(emps = EMPS, puntos = PUNTOS) {
  render(<TipHistory sessions={[H.ses as TipSession]} employees={emps} rolePoints={puntos} isManager />)
  fireEvent.click(screen.getByRole('button', { name: 'Ver' }))
  return await screen.findByRole('button', { name: /Editar/ }) as HTMLButtonElement
}
async function editar(emps = EMPS, puntos = PUNTOS) {
  const b = await ver(emps, puntos); await waitFor(() => expect(b.disabled).toBe(false)); fireEvent.click(b)
  await screen.findByTestId('cambios-por-persona')
}
beforeEach(() => { vi.clearAllMocks(); H.entradas = ENTRADAS; H.ses = SES
  H.corregir.mockResolvedValue({ caso: 'sin_pago', diferencia: 0, eleccion: null, movimiento_id: null, repetido: false }) })
afterEach(() => { cleanup() })

describe('corregir', () => {
  it('guardar sin tocar nada manda exactamente lo guardado, aunque a Eli le cambiaron el puesto', async () => {
    await editar()
    expect(screen.getByTestId('puntos-del-cierre').textContent).toContain('puntos y puestos de ese turno')
    expect(screen.getByTestId('cambios-por-persona').textContent).toContain('No cambia la propina de nadie.')
    fireEvent.click(guardar())
    await waitFor(() => expect(H.corregir).toHaveBeenCalled())
    const p = Object.fromEntries(pedido().personas.map(x => [x.employee_id, [x.hours_worked, x.points, x.payout_crc, x.covered_role]]))
    expect(p).toEqual({ a: [8, 80, 40000, null], b: [8, 80, 40000, null], e: [8, 32, 20000, null], c: [8, 8, 8000, null] })
    expect(pedido().pozos.pool_total_crc).toBe(108000)
  })
  it('corregir las horas de Beto: Eli conserva sus 4 puntos y su barra, y se ve antes → después', async () => {
    await editar()
    fireEvent.change(cuadro('Beto Prueba').getByDisplayValue('8'), { target: { value: '4' } })
    // 100.000 / (80+40+32+8 = 160) = 625
    expect(fila('a')).toBe('Ana PruebaLe cambia y no lo tocaste₡40.000₡50.000+₡10.000')
    expect(fila('b')).toBe('Beto Prueba₡40.000₡25.000−₡15.000')
    expect(fila('e')).toBe('Eli PruebaLe cambia y no lo tocaste₡20.000₡24.000+₡4.000')
    expect(screen.getByTestId('cambios-por-persona').textContent).toContain('También le cambia a 3 personas que no tocaste')
    fireEvent.click(guardar())
    await waitFor(() => expect(H.corregir).toHaveBeenCalled())
    expect(pedido().personas.find(x => x.employee_id === 'e')).toMatchObject({ points: 32, payout_crc: 24000 })
  })
  it('Eli dice el puesto de ese día y el de hoy', async () => {
    await editar()
    expect(cuadro('Eli Prueba').getByText(/Barback · hoy Salonero/)).toBeTruthy()
    expect(cuadro('Eli Prueba').getByRole('option', { name: 'Ese día (Barback)' })).toBeTruthy()
  })
  it('agregar a Ivo, de un puesto que nadie tuvo: avisa que entra con los puntos de hoy', async () => {
    await editar()
    fireEvent.click(cuadro('Ivo Prueba').getByRole('checkbox'))
    fireEvent.change(cuadro('Ivo Prueba').getAllByRole('spinbutton')[0], { target: { value: '8' } })
    // El de hoy se sugiere, pero no entra callado.
    expect(guardar().disabled).toBe(true)
    expect(cuadro('Ivo Prueba').getByText(/Puesto por confirmar · hoy Cocina/)).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: 'Cocina (su puesto de hoy)' }))
    expect(screen.getByTestId('aviso-puntos-hoy').textContent).toContain('Ivo Prueba: no quedó guardado que alguien estuviera como Cocina')
    expect(fila('i')).toContain('No estaba')
    expect(guardar().disabled).toBe(false)
  })
  it('al lado de «Guardar»: cuántas personas cambian y la mayor diferencia; tocarlo lleva a la tabla', async () => {
    await editar()
    expect(screen.getByTestId('resumen-cambios').textContent).toBe('No cambia la propina de nadie.')
    fireEvent.change(cuadro('Beto Prueba').getByDisplayValue('8'), { target: { value: '4' } })
    const r = screen.getByTestId('resumen-cambios')
    expect(r.textContent).toBe('Les cambia a 4 personas. La mayor diferencia: Beto Prueba, −₡15.000. Ver a cada uno')
    expect(r.parentElement).toBe(guardar().parentElement)
    const ir = vi.fn(); Element.prototype.scrollIntoView = ir
    fireEvent.click(r)
    expect(ir.mock.contexts[0]).toBe(screen.getByTestId('cambios-por-persona'))
  })
  it('cargar barra con Cocina y Barman valiendo lo mismo, hoy cruzados: no guarda hasta confirmar, y paga a quien se dijo', async () => {
    H.ses = { ...SES, pool_efectivo_crc: 60000, pool_barra_crc: 0, pool_total_crc: 60000 }
    H.entradas = [ent('a', 80, 30000), ent('c', 40, 15000), ent('i', 40, 15000)]   // ese día: Caro en barra, Ivo en cocina
    const hoy = [emp('a', 'Ana Prueba', 'salonero'), emp('c', 'Caro Prueba', 'cocina'), emp('i', 'Ivo Prueba', 'barman')]
    await editar(hoy, [['salonero', 10], ['barman', 5], ['cocina', 5]].map(([role, points]) => ({ role, points })) as unknown as RoleTipPoints[])
    expect(screen.queryByTestId('puestos-por-confirmar')).toBeNull(); expect(guardar().disabled).toBe(false)
    fireEvent.change(screen.getByTitle(/^Barra efectivo/), { target: { value: '8000' } })
    const caja = within(screen.getByTestId('puestos-por-confirmar'))
    const radios = caja.getAllByRole('radio') as HTMLInputElement[]
    expect(radios.map(r => r.parentElement!.textContent)).toEqual(['Cocina (su puesto de hoy)', 'Barman', 'Barman (su puesto de hoy)', 'Cocina'])
    expect(radios.some(r => r.checked)).toBe(false)
    expect(screen.getByTestId('falta-reparto').textContent).toContain('Falta confirmar el puesto de Caro Prueba y Ivo Prueba')
    expect(guardar().disabled).toBe(true)
    fireEvent.click(radios[1]); expect(guardar().disabled).toBe(true)
    fireEvent.click(caja.getAllByRole('radio')[3])
    expect(guardar().disabled).toBe(false)
    // La fila dice lo que se confirmó, no el puesto de hoy.
    expect(cuadro('Ivo Prueba').getByText(/^Cocina · hoy Barman/)).toBeTruthy()
    expect(cuadro('Ivo Prueba').getByRole('option', { name: 'Ese día (Cocina)' })).toBeTruthy()
    fireEvent.click(guardar()); await waitFor(() => expect(H.corregir).toHaveBeenCalled())
    expect(Object.fromEntries(pedido().personas.map(p => [p.employee_id, [p.payout_crc, p.covered_role]]))).toEqual({ a: [30000, null], c: [23000, null], i: [15000, null] })
    expect(pedido().personas.map(p => [p.employee_id, p.rol, p.rol_confirmado])).toEqual(expect.arrayContaining([['a', 'salonero', false], ['c', 'barman', true], ['i', 'cocina', true]]))
  })
  it('barra y cocina recién abiertas no muestran «Electrónico»; salón sí', async () => {
    H.ses = { ...SES, pool_efectivo_crc: 72000, pool_barra_crc: 8000, pool_total_crc: 80000 }
    H.entradas = [ent('a', 80, 40000), ent('c', 40, 28000), ent('i', 24, 12000)]
    await editar([emp('a', 'Ana Prueba', 'salonero'), emp('c', 'Caro Prueba', 'barman'), emp('i', 'Ivo Prueba', 'cocina')],
      [['salonero', 10], ['barman', 5], ['cocina', 3]].map(([role, points]) => ({ role, points })) as unknown as RoleTipPoints[])
    expect(cuadro('Ana Prueba').getAllByRole('spinbutton')).toHaveLength(3)
    expect(cuadro('Caro Prueba').getAllByRole('spinbutton')).toHaveLength(1)
    expect(cuadro('Ivo Prueba').getAllByRole('spinbutton')).toHaveLength(1)
  })
  it('si alguien de barra ya trae un monto propio: se ve, no guarda, y al borrarlo sí', async () => {
    H.ses = { ...SES, pool_efectivo_crc: 72000, pool_barra_crc: 8000, pool_total_crc: 80000 }
    H.entradas = [ent('a', 80, 48000), ent('c', 40, 32000, 9000)]
    await editar([emp('a', 'Ana Prueba', 'salonero'), emp('c', 'Caro Prueba', 'barman')], [['salonero', 10], ['barman', 5]].map(([role, points]) => ({ role, points })) as unknown as RoleTipPoints[])
    expect(screen.getByTestId('falta-reparto').textContent).toContain('Caro Prueba (Barman) tiene propina propia')
    expect(guardar().disabled).toBe(true)
    fireEvent.click(guardar()); expect(H.corregir).not.toHaveBeenCalled()
    fireEvent.change(cuadro('Caro Prueba').getByDisplayValue('9000'), { target: { value: '' } })
    expect(guardar().disabled).toBe(false)
  })
  it('quitar la cobertura de quien hoy tiene otro puesto: no guarda hasta decir el suyo de ese día', async () => {
    // Ivo es de Cocina y cubrió Runner; hoy es Barman. 72.000 + 8.000 de barra.
    H.ses = { ...SES, pool_efectivo_crc: 72000, pool_barra_crc: 8000, pool_total_crc: 80000 }
    H.entradas = [ent('a', 80, 40000), ent('c', 40, 28000), { ...ent('i', 24, 12000), covered_role: 'runner' }]
    await editar([emp('a', 'Ana Prueba', 'salonero'), emp('c', 'Caro Prueba', 'barman'), emp('i', 'Ivo Prueba', 'barman')],
      [['salonero', 10], ['barman', 5], ['cocina', 5], ['runner', 3]].map(([role, points]) => ({ role, points })) as unknown as RoleTipPoints[])
    expect(cuadro('Ivo Prueba').getByText(/Cubrió otro puesto · hoy Barman/)).toBeTruthy()
    fireEvent.change(cuadro('Ivo Prueba').getByRole('combobox'), { target: { value: '' } })
    expect(screen.getByTestId('falta-reparto').textContent).toContain('Falta confirmar el puesto de Ivo Prueba')
    expect(guardar().disabled).toBe(true)
    fireEvent.click(screen.getByRole('radio', { name: 'Cocina' }))
    expect(cuadro('Ivo Prueba').getByText(/^Cocina · hoy Barman/)).toBeTruthy()
    fireEvent.click(guardar()); await waitFor(() => expect(H.corregir).toHaveBeenCalled())
    expect(Object.fromEntries(pedido().personas.map(p => [p.employee_id, [p.points, p.payout_crc, p.covered_role]]))).toEqual({ a: [80, 36000, null], c: [40, 26000, null], i: [40, 18000, null] })
    expect(pedido().personas.find(p => p.employee_id === 'i')).toMatchObject({ rol: 'cocina', rol_confirmado: true })
  })
  it('Ana pasó de salón a barra y ese día tuvo propina propia: se corrige, y se manda su puesto de ese día', async () => {
    await editar(EMPS.map(e => e.id === 'a' ? emp('a', 'Ana Prueba', 'barman') : e))
    fireEvent.change(cuadro('Beto Prueba').getByDisplayValue('8'), { target: { value: '4' } })
    expect(screen.queryByTestId('falta-reparto')).toBeNull(); expect(guardar().disabled).toBe(false)
    fireEvent.click(guardar()); await waitFor(() => expect(H.corregir).toHaveBeenCalled())
    expect(pedido().personas.find(x => x.employee_id === 'a')).toMatchObject({ rol: 'salonero', rol_confirmado: false, points: 80, payout_crc: 50000 })
    expect(pedido().pozos.pool_total_crc).toBe(108000)
  })
  it('con el puesto guardado por la base (mig 325) no se pregunta nada, aunque Cocina y Barman valgan lo mismo', async () => {
    H.ses = { ...SES, pool_efectivo_crc: 60000, pool_barra_crc: 0, pool_total_crc: 60000 }
    const con = (e: ReturnType<typeof ent>, rol_cierre: string, pts_rol_cierre: number) => ({ ...e, rol_cierre, pts_rol_cierre })
    H.entradas = [con(ent('a', 80, 30000), 'salonero', 10), con(ent('c', 40, 15000), 'barman', 5), con(ent('i', 40, 15000), 'cocina', 5)]
    const hoy = [emp('a', 'Ana Prueba', 'salonero'), emp('c', 'Caro Prueba', 'cocina'), emp('i', 'Ivo Prueba', 'barman')]
    await editar(hoy, [['salonero', 10], ['barman', 5], ['cocina', 5]].map(([role, points]) => ({ role, points })) as unknown as RoleTipPoints[])
    fireEvent.change(screen.getByTitle(/^Barra efectivo/), { target: { value: '8000' } })
    expect(screen.queryByTestId('puestos-por-confirmar')).toBeNull()
    expect(cuadro('Caro Prueba').getByText(/Barman · hoy Cocina/)).toBeTruthy()
    fireEvent.click(guardar()); await waitFor(() => expect(H.corregir).toHaveBeenCalled())
    expect(Object.fromEntries(pedido().personas.map(p => [p.employee_id, [p.payout_crc, p.rol]]))).toEqual({ a: [30000, 'salonero'], c: [23000, 'barman'], i: [15000, 'cocina'] })
  })
})

describe('solo lectura', () => {
  it.each([
    ['anterior a la app', { session_date: '2026-03-10' }, ENTRADAS, 'Este turno es anterior a la app y no se puede volver a repartir.'],
    ['no da lo que se pagó', {}, [ent('a', 80, 41000, 20000), ...ENTRADAS.slice(1)], 'Con los puntos guardados de este turno no da lo que se pagó.'],
    ['se cerró sin puntos', { pool_barra_crc: 0, pool_total_crc: 100000 }, ENTRADAS.map(e => ({ ...e, points: 0, payout_crc: 0 })), 'Este turno se cerró sin puntos'],
    ['el pozo no es la suma de sus partes', { pool_efectivo_crc: 70000 }, ENTRADAS, 'El pozo guardado de este turno no es la suma'],
  ])('%s: «✏ Editar» y «🗑 Eliminar» grises, y el motivo a la vista', async (_, ses, entradas, texto) => {
    H.ses = { ...SES, ...ses }; H.entradas = entradas
    const b = await ver()
    expect((await screen.findByTestId('turno-solo-lectura')).textContent).toContain(texto)
    expect(b.disabled).toBe(true)
    const e = screen.getByRole('button', { name: /Eliminar/ }) as HTMLButtonElement
    expect(e.disabled).toBe(true); fireEvent.click(e); expect(screen.queryByTestId('eliminar-turno')).toBeNull()
  })
  it('un turno que sí se puede corregir también se puede eliminar', async () => {
    await ver(); const e = screen.getByRole('button', { name: /Eliminar/ }) as HTMLButtonElement
    await waitFor(() => expect(e.disabled).toBe(false)); fireEvent.click(e); expect(await screen.findByTestId('eliminar-turno')).toBeTruthy()
  })
  it('si en la base ya no se puede reproducir, al tocar «✏ Editar» no entra y lo dice', async () => {
    const b = await ver(); await waitFor(() => expect(b.disabled).toBe(false))
    H.entradas = [ent('a', 80, 41000, 20000), ...ENTRADAS.slice(1)]
    fireEvent.click(b)
    expect((await screen.findByTestId('error-edicion')).textContent).toContain('no da lo que se pagó')
    expect(screen.queryByRole('button', { name: /Guardar cambios/ })).toBeNull()
  })
})

describe('el puesto que se muestra es el de ese turno', () => {
  it('Historial', async () => {
    await ver()
    expect((await screen.findByText('Eli Prueba', { selector: 'div' })).parentElement!.textContent).toContain('Barback · 🍸 barra ₡4.000 · serv ₡16.000')
    expect(screen.queryByTestId('modal-puesto-hoy')).toBeNull()
  })
  it('Historial, si no se puede deducir: el de hoy, y lo dice', async () => {
    H.ses = { ...SES, session_date: '2026-03-10' }
    await ver()
    expect((await screen.findByText('Eli Prueba', { selector: 'div' })).parentElement!.textContent).toContain('Salonero')
    expect(screen.getByTestId('modal-puesto-hoy').textContent).toContain('se muestra el de hoy')
  })
  it('Estadísticas: lo que cobró Eli suma en barback', async () => {
    render(<TipStats sessions={[SES]} calcCache={{}} employees={EMPS} rolePoints={PUNTOS} />)
    expect((await screen.findByText('18.5%')).parentElement!.textContent).toMatch(/Barback.*₡20\.000/)   // 20.000 / 108.000
  })
  it('Quincenal: la columna «Rol» del CSV', async () => {
    let csv: Blob | undefined
    vi.spyOn(URL, 'createObjectURL').mockImplementation(b => { csv = b as Blob; return 'blob:x' })
    render(<TipQuincenal sessions={[SES]} calcCache={{}} employees={EMPS} rolePoints={PUNTOS} />)
    await screen.findByText('Eli Prueba')
    fireEvent.click(screen.getByRole('button', { name: /CSV planilla/ }))
    expect(await csv!.text()).toContain('"Eli Prueba","barback"')
  })
})
