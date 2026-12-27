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

it('día sin cerrar con una diferencia anotada: «Guardar» gris, dice que cierre el día y no muestra un monto', async () => {
  H.previa.mockImplementation(async () => cerrado({ caso: 'dia_abierto', electronico: 35000, vigente: 35000, ajustes: -5000, correcciones: 1, ajustes_detalle: [{ id: 'c', estado: 'anotado', monto: -5000 }] }))
  await abrir(); await screen.findByRole('button', { name: /Guardar cambios/ })
  poner(0, 30000)
  expect((await screen.findByTestId('falta-correccion')).textContent).toContain('Cerrá primero el día y corregí ahí.')
  expect(guardar().disabled).toBe(true)
  expect(document.body.textContent).not.toMatch(/En Caja, el pago/)
  expect(H.corregir).not.toHaveBeenCalled()
})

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

describe('ajuste pendiente y descuadre previo', () => {
  it('con la transferencia pendiente: dice lo pagado de verdad, no ofrece «Lo devolvieron» y no guarda', async () => {
    H.previa.mockImplementation(async () => cerrado({ vigente: 45000, ajustes: 5000, correcciones: 1, ajustes_pendientes: 1, monto_pendiente: 5000 }))
    await abrir(); const caja = await screen.findByTestId('correccion-cerrada')
    poner(0, 32000)
    expect(digitos(caja.querySelector('p')!.textContent)).toBe('₡40000₡5000')
    expect(screen.queryAllByRole('radio')).toHaveLength(0)
    expect(screen.getByTestId('falta-correccion').textContent).toContain('aprobala o rechazala primero')
    expect(guardar().disabled).toBe(true)
  })
  it('lo pagado ya era distinto: no dice «no hay diferencia»', async () => {
    H.previa.mockImplementation(async () => cerrado({ vigente: 39000 }))
    await abrir(); const caja = await screen.findByTestId('correccion-cerrada')
    expect(caja.textContent).toContain('esta corrección no lo cambia')
    expect(caja.textContent).not.toContain('No hay diferencia')
  })
})

describe('respuesta perdida', () => {
  it.each(['Cancelar', '✕'])('al salir con «%s» suelta la copia: «Ver» muestra lo que quedó en la base', async boton => {
    H.corregir.mockRejectedValueOnce(new ErrorCorreccion(INCIERTO, { incierto: true }))
    await abrir(); await screen.findByTestId('correccion-cerrada')
    fireEvent.change(screen.getByRole('textbox', { name: /Motivo/ }), { target: { value: 'x' } })
    fireEvent.click(guardar()); await screen.findByTestId('error-edicion')
    H.entradas = [ent('a', 35000, 32500), ent('b', 10000, 32500)]   // sí había quedado guardado
    fireEvent.click(screen.getByRole('button', { name: boton }))
    expect(onSaved).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Ver' }))
    await waitFor(() => expect(document.body.textContent).toMatch(/32\.500/))
  })
})

it('después de una respuesta perdida, si los turnos nuevos llegan con el detalle ya abierto, el pozo también se corrige', async () => {
  H.corregir.mockRejectedValueOnce(new ErrorCorreccion(INCIERTO, { incierto: true }))
  const vista = (s: TipSession) => <TipHistory sessions={[s]} employees={EMPS} rolePoints={PUNTOS} isManager onSaved={onSaved} />
  const r = render(vista(SES))
  fireEvent.click(screen.getByRole('button', { name: 'Ver' }))
  const editar = await screen.findByRole('button', { name: /Editar/ }); await waitFor(() => expect((editar as HTMLButtonElement).disabled).toBe(false)); fireEvent.click(editar)
  fireEvent.change(await screen.findByRole('textbox', { name: /Motivo/ }), { target: { value: 'x' } })
  fireEvent.click(guardar()); await screen.findByTestId('error-edicion')
  H.entradas = [ent('a', 35000, 32500), ent('b', 10000, 32500)]
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' })); fireEvent.click(screen.getByRole('button', { name: 'Ver' }))
  await waitFor(() => expect(document.body.textContent).toMatch(/32\.500/))
  r.rerender(vista({ ...SES, pool_total_crc: 65000 } as TipSession))
  await waitFor(() => expect(document.body.textContent).toMatch(/Pool total: ₡65\.000/))
})

it('después de un choque con otro aparato, al volver a abrir se ve lo que hay ahora', async () => {
  H.corregir.mockRejectedValueOnce(new ErrorCorreccion('cambiaron en otro aparato', { cambio: true }))
  await abrir(); await screen.findByTestId('correccion-cerrada')
  fireEvent.change(screen.getByRole('textbox', { name: /Motivo/ }), { target: { value: 'x' } })
  fireEvent.click(guardar()); await screen.findByTestId('error-edicion')
  H.entradas = [ent('a', 32000, 31000), ent('b', 10000, 31000)]
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' })); fireEvent.click(screen.getByRole('button', { name: 'Ver' }))
  await waitFor(() => expect(document.body.textContent).toMatch(/31\.000/))
})
it('borrar la barra electrónica baja lo que corresponde: 44.000 pagados → 40.000, diferencia −4.000', async () => {
  const ses = { ...SES, pool_barra_electronico_crc: 4000, pool_total_crc: 64000 } as unknown as TipSession
  H.previa.mockImplementation(async () => previaDe(ses, ENTRADAS, { caso: 'dia_cerrado', pagos: 1, pago: { id: 'p', monto: 44000, dia: '2026-12-20' }, vigente: 44000 }))
  await abrir(); const caja = await screen.findByTestId('correccion-cerrada')
  fireEvent.change(screen.getByTitle(/^Barra electrónico/), { target: { value: '' } })
  expect(digitos(caja.querySelector('p')!.textContent)).toBe('₡44000₡40000−₡4000')
})

describe('qué se manda', () => {
  it('la cobertura, y la barra electrónica borrada va en 0', async () => {
    const ses = { ...SES, pool_barra_electronico_crc: 4000, pool_barra_crc: 0, pool_total_crc: 64000 } as unknown as TipSession
    const emps = [...EMPS, { id: 'c', full_name: 'Caro Barra', role: 'barman', is_active: true }] as unknown as Employee[]
    H.previa.mockImplementation(async () => previaDe(ses, [ent('a', 30000, 30000), { ...ent('b', 10000, 15000), covered_role: 'runner', points: 40 }, { ...ent('c', 0, 19000), points: 40 }]))
    render(<TipHistory sessions={[ses]} employees={emps} rolePoints={[...PUNTOS, { role: 'runner', points: 5 }, { role: 'barman', points: 5 }] as unknown as RoleTipPoints[]} isManager />)
    fireEvent.click(screen.getByRole('button', { name: 'Ver' }))
    const editar = await screen.findByRole('button', { name: /Editar/ }); await waitFor(() => expect((editar as HTMLButtonElement).disabled).toBe(false)); fireEvent.click(editar)
    const barra = await screen.findByTitle(/^Barra electrónico/)
    fireEvent.change(barra, { target: { value: '' } })
    fireEvent.click(guardar())
    await waitFor(() => expect(H.corregir).toHaveBeenCalled())
    expect(Object.fromEntries(pedido().personas.map(p => [p.employee_id, p.covered_role]))).toEqual({ a: null, b: 'runner', c: null })
    expect(pedido().pozos.pool_barra_electronico_crc).toBe(0)
    expect(pedido().pozos.pool_total_crc).toBe(60000)   // 20.000 + 30.000 + 10.000: sin la barra
  })
  it('usa el tipo de cambio que tiene la base, no el de la pantalla', async () => {
    H.previa.mockImplementation(async () => { const p = previaDe(SES, ENTRADAS); return { ...p, turno: { ...p.turno, exchange_rate: 600 } } })
    await abrir(); await waitFor(() => expect(electronico(0)).toBeTruthy())
    fireEvent.change(screen.getAllByText('Electrónico $')[0].parentElement!.querySelector('input')!, { target: { value: '10' } })
    fireEvent.click(guardar())
    await waitFor(() => expect(H.corregir).toHaveBeenCalled())
    expect(pedido().pozos.pool_total_crc).toBe(66000)   // 60.000 + US$10 × 600
  })
  it('al reabrir, el motivo, la elección y el id son nuevos', async () => {
    await abrir(); await screen.findByTestId('correccion-cerrada')
    poner(0, 35000)
    fireEvent.change(screen.getByRole('textbox', { name: /Motivo/ }), { target: { value: 'motivo viejo' } })
    fireEvent.click(screen.getByLabelText('Se paga hoy en efectivo'))
    fireEvent.click(guardar()); await waitFor(() => expect(H.corregir).toHaveBeenCalledTimes(1))
    await screen.findByTestId('correccion-guardada')
    fireEvent.click(screen.getByRole('button', { name: 'Ver' }))
    const editar = await screen.findByRole('button', { name: /Editar/ }); await waitFor(() => expect((editar as HTMLButtonElement).disabled).toBe(false)); fireEvent.click(editar)
    await screen.findByTestId('correccion-cerrada')
    expect((screen.getByRole('textbox', { name: /Motivo/ }) as HTMLTextAreaElement).value).toBe('')
    poner(0, 36000)
    expect((screen.getAllByRole('radio') as HTMLInputElement[]).some(r => r.checked)).toBe(false)
    fireEvent.change(screen.getByRole('textbox', { name: /Motivo/ }), { target: { value: 'otro' } })
    fireEvent.click(screen.getByLabelText('Se paga hoy en efectivo')); fireEvent.click(guardar())
    await waitFor(() => expect(H.corregir).toHaveBeenCalledTimes(2))
    expect(pedido(1).id).not.toBe(pedido(0).id)
  })
})

describe('abrir', () => {
  it('si abre otro turno mientras lee el primero, no le mete la edición del primero', async () => {
    let soltar: (p: Previa) => void = () => {}
    H.previa.mockImplementation(() => new Promise<Previa>(r => { soltar = r }))
    const OTRO = { ...SES, id: 's2', session_date: '2026-12-21' } as unknown as TipSession
    render(<TipHistory sessions={[SES, OTRO]} employees={EMPS} rolePoints={PUNTOS} isManager />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Ver' })[0])
    const editar = await screen.findByRole('button', { name: /Editar/ }); await waitFor(() => expect((editar as HTMLButtonElement).disabled).toBe(false)); fireEvent.click(editar)
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Ver' })[1])
    soltar(cerrado())
    await waitFor(() => expect(screen.getByRole('button', { name: '✏ Editar' })).toBeTruthy())
    expect(screen.queryByRole('button', { name: /Guardar cambios/ })).toBeNull()
  })
  it('se edita lo que la base tiene AHORA, no la copia de la pantalla; sacar a alguien va en «quitar»', async () => {
    H.previa.mockImplementation(async () => previaDe({ ...SES, pool_total_crc: 61000 }, [ent('a', 31000, 30500), ent('b', 10000, 30500)], { huella: 'h9' }))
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
