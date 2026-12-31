// @vitest-environment happy-dom
// Regla del 10 % · la pantalla. La cuenta y los permisos se prueban en la base (scripts/sql/351_pruebas.sql).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReglaServicio, Reparto, Tramo, VistaServicio } from './diez'

const A = vi.hoisted(() => ({ regla: null as unknown, vista: null as unknown, llamadas: [] as [string, unknown[]][], sigue: {} as Record<string, unknown[]>, soltar: null as null | (() => void)[] }))
vi.mock('../../shared/api/personalServicio', () => {
  const f = (n: string, d: 'regla' | 'vista') => async (...a: unknown[]) => { A.llamadas.push([n, a]); const r = A.sigue[n]?.shift() ?? { ok: true, dato: A[d] }; if (A.soltar && n !== 'leerRegla') await new Promise<void>(s => A.soltar!.push(s)); return r }
  return { leerRegla: f('leerRegla', 'regla'), guardarRegla: f('guardarRegla', 'regla'), guardarParticipan: f('guardarParticipan', 'regla'), verReparto: f('verReparto', 'vista') }
})
import Diez from './Diez'

const persona = (ficha: string, nombre: string, participa: boolean | null) => ({ ficha, nombre, rol: 'salonero', activa: true, participa, desde: participa === null ? null : '2026-12-01', tramos: participa === null ? [] : [{ desde: '2026-12-01', participa }] })
const regla = (x: Partial<ReglaServicio> = {}): ReglaServicio => ({ local: 'uno', hoy: '2026-12-31', puede_cambiar: true, version: 5, regla_desde: '2026-12-01', personas: [persona('a', 'ANA', true), persona('b', 'BETO', true), persona('c', 'CARO', null)], cambios: [{ en: '2026-12-02T05:30:00Z', por: 'Dueño', desde: '2026-12-01', nombre: 'ANA', participa: true }], ...x })
const pr = (ficha: string, nombre: string, total: number, participa = 'si') => ({ ficha, nombre, participa, minutos: 360, minutos_participa: 360, exacto: total, total, dias: [] })
const reparto = (x: Partial<Reparto> = {}, c: Partial<Reparto['control']> = {}): Reparto => ({ desde: '2026-12-01', hasta: '2026-12-15', personas: [pr('a', 'ANA', 54000), pr('b', 'BETO', 36000)] as Reparto['personas'], dias: [], sin_repartir: [], falta_venta: [], sin_definir: [], sin_horas: [],
  control: { pos: 90000, repartible: 90000, sin_repartir: 0, a_repartir: 90000, repartido: 90000, facturas_sin_dato: 0, facturas_anuladas: 0, cuadra: true, ...c }, ...x })
const vista = (x: Partial<VistaServicio> = {}): VistaServicio => ({ fuente: 'propinas', ahora: reparto(), nuevo: reparto(), aparte: { cocina: { minutos: 0, dias: 0 }, sin_ficha: [], turnos_abiertos: 0 }, ...x })
const pedido = (n: string) => A.llamadas.filter(x => x[0] === n).map(x => x[1])
const de = (n: string) => within(screen.getByRole('group', { name: `¿${n} participa?` }))
const ver = async () => { fireEvent.click(await screen.findByText('Ver cómo queda')) }
beforeEach(() => { A.regla = regla(); A.vista = vista(); A.llamadas = []; A.sigue = {}; A.soltar = null })
afterEach(cleanup)

describe('quién participa', () => {
  it('el dueño cambia a dos y guarda: van solo esos, con la fecha y la versión que leyó', async () => {
    render(<Diez local="uno" />); await screen.findByText('Falta definir a una persona.')
    fireEvent.click(de('BETO').getByText('No')); fireEvent.click(de('CARO').getByText('Sí')); fireEvent.click(de('ANA').getByText('No')); fireEvent.click(screen.getByLabelText('Quitar el cambio de ANA'))
    fireEvent.change(screen.getByLabelText('Desde cuándo'), { target: { value: '2027-01-01' } }); fireEvent.click(screen.getByText('Guardar 2 cambios'))
    await screen.findByText('Quedó guardado.')
    expect(pedido('guardarParticipan')).toEqual([['uno', 5, '2027-01-01', [{ ficha: 'b', participa: false }, { ficha: 'c', participa: true }]]])
    expect(screen.queryByText(/^Guardar/)).toBeNull()
  })
  it('el mismo «Sí» con una fecha anterior se puede guardar', async () => {
    const b = { ...persona('b', 'BETO', true), desde: '2026-12-16', tramos: [{ desde: '2026-12-16', participa: true }] }
    A.regla = regla({ personas: [b] }); render(<Diez local="uno" />); expect(await screen.findByText('Sí desde el 16 dic 2026')).toBeTruthy()
    fireEvent.click(de('BETO').getByText('Sí')); fireEvent.change(screen.getByLabelText('Desde cuándo'), { target: { value: '2026-12-01' } }); expect(screen.getByText('Sin guardar: Sí desde el 1 dic 2026')).toBeTruthy()
    fireEvent.click(screen.getByText('Guardar 1 cambio')); await screen.findByText('Quedó guardado.'); expect(pedido('guardarParticipan')).toEqual([['uno', 5, '2026-12-01', [{ ficha: 'b', participa: true }]]])
  })
  it('«No desde el 1» antes de un «Sí desde el 16»: se ven los dos tramos, antes y después de guardar', async () => {
    const con = (...tramos: Tramo[]) => regla({ personas: [{ ...persona('b', 'BETO', true), desde: '2026-12-16', tramos }] }), s = { desde: '2026-12-16', participa: true }
    A.regla = con(s); render(<Diez local="uno" />); await screen.findByText('Sí desde el 16 dic 2026'); A.regla = con({ desde: '2026-12-01', participa: false }, s)
    fireEvent.click(de('BETO').getByText('No')); fireEvent.change(screen.getByLabelText('Desde cuándo'), { target: { value: '2026-12-01' } }); expect(screen.getByText('Sin guardar: No desde el 1 dic 2026 · Sí desde el 16 dic 2026')).toBeTruthy()
    fireEvent.click(screen.getByText('Guardar 1 cambio')); await screen.findByText('Quedó guardado.'); expect(screen.getByText('No desde el 1 dic 2026 · Sí desde el 16 dic 2026')).toBeTruthy()
  })
  it('un «No» futuro se anula con «Sí» en la misma fecha', async () => {
    A.regla = regla({ personas: [{ ...persona('a', 'ANA', true), tramos: [{ desde: '2026-12-01', participa: true }, { desde: '2027-01-16', participa: false }] }] }); render(<Diez local="uno" />); await screen.findByText('Sí desde el 1 dic 2026 · No desde el 16 ene 2027')
    fireEvent.click(de('ANA').getByText('Sí')); fireEvent.change(screen.getByLabelText('Desde cuándo'), { target: { value: '2027-01-16' } }); expect(screen.getByText('Sin guardar: Sí desde el 1 dic 2026')).toBeTruthy()
  })
  it('avisa arriba que no cambia ningún pago', async () => { render(<Diez local="uno" />); expect(await screen.findByText('Todavía no cambia ningún pago.')).toBeTruthy() })
  it('la regla se adelanta con confirmación, y no se atrasa', async () => {
    render(<Diez local="uno" />); fireEvent.click(await screen.findByText('Adelantar la fecha')); const f = screen.getByLabelText('Rige desde'), b = () => screen.getByRole('button', { name: 'Adelantar' }) as HTMLButtonElement
    fireEvent.change(f, { target: { value: '2026-12-10' } }); expect(b().disabled).toBe(true); expect(screen.getByText(/la regla no se puede atrasar/)).toBeTruthy()
    fireEvent.change(f, { target: { value: '2026-11-16' } }); fireEvent.click(b()); expect(pedido('guardarRegla')).toHaveLength(0)
    fireEvent.click(screen.getByText('Sí, desde ese día')); await screen.findByText('La regla quedó guardada.'); expect(pedido('guardarRegla')).toEqual([['uno', 5, '2026-11-16']])
  })
  it('una fecha que ya pasó lo dice antes de guardar', async () => {
    render(<Diez local="uno" />); await screen.findByText('Quién participa'); fireEvent.click(de('BETO').getByText('No'))
    expect(screen.getByText(/Cambia también la cuenta de los días que ya pasaron, desde el 16 dic 2026/)).toBeTruthy()
  })
  it('dos toques mandan un solo pedido', async () => {
    render(<Diez local="uno" />); await screen.findByText('Quién participa'); fireEvent.click(de('BETO').getByText('No')); A.soltar = []
    const b = screen.getByText('Guardar 1 cambio'); act(() => { b.click(); b.click() }); expect(pedido('guardarParticipan')).toHaveLength(1)
  })
  it('si otra persona cambió la regla: avisa, vuelve a leer y no pierde lo elegido', async () => {
    A.sigue.guardarParticipan = [{ ok: false, red: false, error: 'Otra persona cambió la regla: volvé a abrirla.', detalle: 'cambio' }]
    render(<Diez local="uno" />); await screen.findByText('Quién participa'); A.regla = regla({ version: 9 })
    fireEvent.click(de('BETO').getByText('No')); fireEvent.click(screen.getByText('Guardar 1 cambio')); await screen.findByText(/Otra persona cambió la regla/)
    await waitFor(() => expect(pedido('leerRegla')).toHaveLength(2)); fireEvent.click(await screen.findByText('Guardar 1 cambio'))
    await waitFor(() => expect(pedido('guardarParticipan').at(-1)![1]).toBe(9))
  })
  it('el contador ve todo y no tiene con qué cambiarlo', async () => {
    A.regla = regla({ puede_cambiar: false, regla_desde: null }); render(<Diez local="uno" />)
    expect(await screen.findByText('Todavía no rige: la pone el dueño.')).toBeTruthy()
    expect(screen.queryByRole('group', { name: /participa/ })).toBeNull(); expect(screen.queryByText('Poner la regla')).toBeNull(); expect(screen.getByText('Ver cómo queda')).toBeTruthy()
  })
  it('sin regla, el dueño la pone con su fecha', async () => {
    A.regla = regla({ regla_desde: null }); render(<Diez local="uno" />)
    fireEvent.change(await screen.findByLabelText('Rige desde'), { target: { value: '2027-01-01' } }); fireEvent.click(screen.getByText('Poner la regla'))
    expect(screen.getByText(/Después se puede adelantar, pero no atrasar/)).toBeTruthy(); expect(pedido('guardarRegla')).toHaveLength(0); fireEvent.click(screen.getByText('Sí, desde ese día'))
    await screen.findByText('La regla quedó guardada.'); expect(pedido('guardarRegla')).toEqual([['uno', 5, '2027-01-01']])
  })
  it('el historial dice quién, qué y la fecha de Costa Rica', async () => {
    render(<Diez local="uno" />); expect(await screen.findByText('ANA: participa desde el 1 dic 2026')).toBeTruthy(); expect(screen.getByText('Dueño, 1 dic 2026')).toBeTruthy()   // 23:30 del 1
  })
})

describe('así queda para cada persona', () => {
  it('abre en la última quincena cerrada; ahora, nuevo, diferencia y el control contra el PoS', async () => {
    A.vista = vista({ nuevo: reparto({ personas: [pr('a', 'ANA', 90000), pr('b', 'BETO', 0, 'no')] as Reparto['personas'] }) }); render(<Diez local="uno" />)
    await screen.findByText('Quién participa'); fireEvent.click(de('BETO').getByText('No')); await ver()
    const f = within((await screen.findByText('BETO', { selector: 'th' })).closest('tr')!); expect(f.getAllByRole('cell').map(x => x.textContent)).toEqual(['₡36.000', '₡0', '−₡36.000'])
    expect(within(screen.getByText('ANA', { selector: 'th' }).closest('tr')!).getAllByRole('cell').map(x => x.textContent)).toEqual(['₡54.000', '₡90.000', '+₡36.000'])
    expect(screen.getByText('Repartido = 10 % del PoS: ₡90.000.')).toBeTruthy(); expect(screen.getByText('Horas estimadas de Propinas.')).toBeTruthy()
    expect(pedido('verReparto')).toEqual([['uno', '2026-12-01', '2026-12-15', { desde: '2026-12-01', participan: [{ ficha: 'a', participa: true }, { ficha: 'b', participa: false }] }]])
    expect(screen.getByText('Hay algo que empieza después de estos días.')).toBeTruthy(); expect(screen.getAllByRole('columnheader').map(x => x.textContent)).toEqual(['Persona', 'Guardado', 'Nuevo', 'Diferencia'])
  })
  it('dice lo que no entró: cocina, sin ficha, sin repartir, faltan ventas, sin definir, sin horas, turno abierto', async () => {
    A.vista = vista({ nuevo: reparto({ personas: [pr('a', 'ANA', 90000), { ...pr('c', 'CARO', 0, 'sin_definir'), dias: [{ dia: '2026-12-01', minutos: 60, participa: null, cuota: 0 }] }] as Reparto['personas'], sin_repartir: [{ dia: '2026-12-03', monto: 90000, motivo: 'sin_horas' }], falta_venta: ['2026-12-04'], sin_definir: ['CARO'], sin_horas: ['DANI'] }, { pos: 180000, sin_repartir: 90000 }), aparte: { cocina: { minutos: 480, dias: 1 }, sin_ficha: [{ nombre: 'EMA', minutos: 75 }], turnos_abiertos: 1 } })
    render(<Diez local="uno" />); await ver()
    for (const t of ['Cocina no está en esta cuenta: 8 h.', 'Sin ficha en este local: EMA (1 h 15 min).', 'Sin repartir: ₡90.000.', 'Faltan ventas del PoS.', 'Sin definir: CARO.', 'Participan y no tienen horas: DANI.', 'Hay un turno de Propinas sin cerrar.', 'Repartido + sin repartir = 10 % del PoS: ₡180.000.']) expect(await screen.findByText(t), t).toBeTruthy()
    expect(screen.getByText(/3 dic 2026: ₡90.000, no hay horas de nadie que participe/)).toBeTruthy()
  })
  it('sin definir solo algunos días no es «no cobran»', async () => {
    const d = (dia: string, participa: boolean | null) => ({ dia, minutos: 60, participa, cuota: 0 })
    A.vista = vista({ nuevo: reparto({ personas: [{ ...pr('b', 'BETO', 500, 'sin_definir'), dias: [d('2026-12-01', null), d('2026-12-08', true)] }] as Reparto['personas'], sin_definir: ['BETO'] }) }); render(<Diez local="uno" />); await ver()
    expect(await screen.findByText('Algunos días sin definir: BETO.')).toBeTruthy(); expect(screen.queryByText('Sin definir: BETO.')).toBeNull(); expect(screen.getByText('6 h, algunos días sin definir')).toBeTruthy()
  })
  it('si no se repartió nada, el control no va en verde', async () => {
    A.vista = vista({ nuevo: reparto({}, { repartido: 0, repartible: 0, sin_repartir: 90000 }) }); render(<Diez local="uno" />); await ver()
    expect((await screen.findByText('No se repartió nada.')).closest('.est-aviso')!.className).toContain('atencion'); expect(document.querySelector('.est-aviso.hecho')).toBeNull()
  })
  it('sin ficha: dice que a los demás les tocaría menos', async () => {
    A.vista = vista({ aparte: { cocina: { minutos: 0, dias: 0 }, sin_ficha: [{ nombre: 'EMA', minutos: 60 }], turnos_abiertos: 0 } }); render(<Diez local="uno" />); await ver()
    expect(await screen.findByText(/Si participan, a los demás les va a tocar menos/)).toBeTruthy()
  })
  it('si no cuadra, lo dice en rojo y no muestra el visto bueno', async () => {
    A.vista = vista({ nuevo: reparto({}, { cuadra: false, pos: 95000 }) }); render(<Diez local="uno" />); await ver()
    expect((await screen.findByRole('alert')).textContent).toMatch(/No cuadra con el PoS/); expect(screen.queryByText(/^Repartido = /)).toBeNull()
  })
  it('sin regla en esos días, «ahora» queda vacío: no es ₡0', async () => {
    A.vista = vista({ ahora: null }); render(<Diez local="uno" />); await ver()
    expect(within((await screen.findByText('ANA', { selector: 'th' })).closest('tr')!).getAllByRole('cell').map(x => x.textContent)).toEqual(['—', '₡54.000', '—'])
  })
  it('cambiar algo saca la vista vieja, y una cuenta que llega tarde no aparece', async () => {
    render(<Diez local="uno" />); await ver(); await screen.findByText('Horas estimadas de Propinas.')
    fireEvent.click(de('BETO').getByText('No')); expect(screen.queryByText('Horas estimadas de Propinas.')).toBeNull()
    A.soltar = []; await ver(); fireEvent.click(de('ANA').getByText('No')); await act(async () => { A.soltar!.forEach(s => s()) })
    expect(screen.queryByText('Horas estimadas de Propinas.')).toBeNull()
  })
  it('un período al revés no se pide', async () => {
    render(<Diez local="uno" />); fireEvent.change(await screen.findByLabelText('Hasta'), { target: { value: '2026-11-01' } }); await ver()
    expect(screen.getByText('El «hasta» no puede ser antes del «desde».')).toBeTruthy(); expect(pedido('verReparto')).toHaveLength(0)
  })
})
