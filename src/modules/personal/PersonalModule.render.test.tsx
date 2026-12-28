// @vitest-environment happy-dom
// Personal · la pantalla según lo que manda la base: el dueño ve y confirma; el encargado no tiene ni la sección ni el botón. Los permisos de
// verdad se prueban con el JWT de cada rol en scripts/sql/327_pruebas.sql.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { FichaPersona, Lista } from './tipos'

const A = vi.hoisted(() => ({ lista: null as unknown, ficha: null as unknown, llamadas: [] as [string, unknown[]][], sigue: {} as Record<string, unknown[]> }))
vi.mock('../../shared/api/horarios', () => ({ localesDeHorarios: async () => [{ id: 'uno', nombre: 'Local Uno' }] }))
vi.mock('../../shared/api/personal', () => {
  const f = (n: string) => async (...a: unknown[]) => { A.llamadas.push([n, a]); return A.sigue[n]?.shift() ?? { ok: true, dato: A.ficha } }
  return { leerLista: async () => ({ ok: true, dato: A.lista }), leerFicha: f('leerFicha'), ...Object.fromEntries(['crearFicha', 'guardarDatos', 'guardarContrato', 'guardarTarifa', 'guardarBanco', 'confirmarBanco', 'marcarCasilla', 'darBaja', 'reactivar', 'juntar', 'leerMinimos', 'guardarMinimo'].map(n => [n, f(n)])) }
})
import PersonalModule from './PersonalModule'

const lista = (x: Partial<Lista> = {}): Lista => ({
  local: 'uno', acceso: 'todo', hoy: '2026-12-28', personas: [
    { ficha: 'f1', empleado: 'e1', nombre: 'ANA', rol: 'cocina', roles: ['cocina', 'cajero'], activa: true, ingreso: '2026-01-10', salida: null, faltan: ['tarifa', 'banco'] },
    { ficha: null, empleado: 'e2', nombre: 'BETO', rol: 'salonero', roles: ['salonero'], activa: true, ingreso: null, salida: null, faltan: ['ficha'] },
    { ficha: 'f3', empleado: 'e3', nombre: 'CARO', rol: 'barman', roles: ['barman'], activa: false, ingreso: '2025-01-01', salida: '2026-05-01', faltan: [] }], ...x,
})
const base = { id: 'f1', local: 'uno', version: 3, hoy: '2026-12-28', nombre: 'ANA', rol: 'cocina', empleados: [{ id: 'e1', nombre: 'ANA', rol: 'cocina', activo: true, principal: true }], puestos: [], telefono: '8000-0001', emergencia_nombre: null, emergencia_telefono: null,
  minimo: { por_mes: 240000, decreto: 'Decreto ficticio', desde: '2026-01-01' }, tarifas: [{ n: 1, por_hora: 1100, fijo: null, desde: '2026-01-10', puesto: null, rige: true, por: 'X', en: '2026-01-10T12:00:00Z' }] }
const DUENO: FichaPersona = { ...base, acceso: 'todo', faltan: ['banco_confirmar'], contratos: [{ ingreso: '2026-01-10', salida: null, salida_motivo: null, relacion: 'planilla', aviso_seguro_en: null, aviso_caja_en: null }], es_mia: false, nombre_completo: 'Ana Ficticia', documento: '1-0000-0001', documento_vence: null, nacimiento: null, documento_visto_en: null,
  banco: [{ id: 'b1', banco: 'Banco Ficticio', cuenta: '0000000001', titular: 'Ana Ficticia', estado: 'por_confirmar', por: 'Conta', en: '2026-12-20T05:30:00Z' }], sumables: [], cambios: [] }
const ENCARGADO: FichaPersona = { ...base, acceso: 'encargado', faltan: ['emergencia'], contratos: [{ ingreso: '2026-01-10', salida: null }] }

const abrir = (en = '/empleados') => render(<MemoryRouter initialEntries={[en]}><PersonalModule /></MemoryRouter>)
const pedido = (n: string) => A.llamadas.filter(x => x[0] === n).map(x => x[1])
beforeEach(() => { A.lista = lista(); A.ficha = DUENO; A.llamadas = []; A.sigue = {} })
afterEach(cleanup)

describe('la lista', () => {
  it('«Por completar» primero, con lo que falta en palabras; las bajas, aparte', async () => {
    abrir()
    expect(await screen.findByText('Falta: tarifa, cuenta del banco')).toBeTruthy()
    expect(screen.getByText('Falta: abrir la ficha')).toBeTruthy()
    expect(screen.getByText('De baja (1)')).toBeTruthy()
    expect(screen.getByText('Cocina y Cajero')).toBeTruthy()
  })
  it('tocar a quien no tiene ficha la abre sobre su fila: no crea otra persona', async () => {
    abrir(); fireEvent.click(await screen.findByText('BETO'))
    fireEvent.change(screen.getByLabelText('Trabaja desde'), { target: { value: '2026-02-01' } })
    fireEvent.click(screen.getByRole('button', { name: 'Abrir la ficha' }))
    await waitFor(() => expect(pedido('crearFicha')).toHaveLength(1))
    expect(pedido('crearFicha')[0][1]).toMatchObject({ empleado: 'e2', nombre: null, ingreso: '2026-02-01' })
  })
})

describe('el alta', () => {
  it('el encargado no tiene documento ni tarifa', async () => {
    A.lista = lista({ acceso: 'encargado' }); abrir()
    fireEvent.click(await screen.findByText('Agregar persona'))
    expect(screen.queryByLabelText(/Documento/)).toBeNull(); expect(screen.queryByLabelText(/Paga por hora/)).toBeNull()
    expect(screen.getByText('La tarifa y los documentos los define el dueño.')).toBeTruthy(); expect(screen.queryByText('Salarios mínimos')).toBeNull()
  })
  it('si es la misma persona, pregunta; «es otra» repite con el MISMO id de ficha', async () => {
    A.sigue.crearFicha = [{ ok: true, dato: { misma: { por: 'telefono', ficha: 'f1', nombre: 'ANA', activa: true } } }]
    abrir(); fireEvent.click(await screen.findByText('Agregar persona'))
    fireEvent.change(screen.getByLabelText('Cómo le dicen'), { target: { value: 'Dani' } }); fireEvent.change(screen.getByLabelText('Puesto principal'), { target: { value: 'runner' } })
    fireEvent.click(screen.getByRole('button', { name: 'Agregar' }))
    expect(await screen.findByText('¿Es ANA?')).toBeTruthy()
    fireEvent.click(screen.getByText('No, es otra persona'))
    await waitFor(() => expect(pedido('crearFicha')).toHaveLength(2))
    const [a, b] = pedido('crearFicha') as [string, { ficha: string }, boolean][]
    expect(b[1].ficha).toBe(a[1].ficha); expect([a[2], b[2]]).toEqual([false, true])
  })
  it('con el documento repetido no hay «es otra persona»; y avisa si el nombre ya está en la lista', async () => {
    A.sigue.crearFicha = [{ ok: true, dato: { misma: { por: 'documento', ficha: 'f3', nombre: 'CARO', activa: false } } }]
    abrir(); fireEvent.click(await screen.findByText('Agregar persona'))
    fireEvent.change(screen.getByLabelText('Cómo le dicen'), { target: { value: 'ana' } })
    expect(screen.getByText('Ya hay alguien que se llama ANA.')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Puesto principal'), { target: { value: 'runner' } }); fireEvent.click(screen.getByRole('button', { name: 'Agregar' }))
    expect(await screen.findByText('Sí: abrir para reactivarla')).toBeTruthy(); expect(screen.queryByText('No, es otra persona')).toBeNull()
  })
  it('sin señal lo escrito queda y al reintentar va el mismo id', async () => {
    A.sigue.crearFicha = [{ ok: false, red: true, error: 'Sin señal: probá de nuevo cuando vuelva.' }]
    abrir(); fireEvent.click(await screen.findByText('Agregar persona'))
    fireEvent.change(screen.getByLabelText('Cómo le dicen'), { target: { value: 'Dani' } }); fireEvent.change(screen.getByLabelText('Puesto principal'), { target: { value: 'runner' } })
    fireEvent.click(screen.getByRole('button', { name: 'Agregar' })); await screen.findByText(/Sin señal/)
    expect((screen.getByLabelText('Cómo le dicen') as HTMLInputElement).value).toBe('Dani')
    fireEvent.click(screen.getByRole('button', { name: 'Agregar' })); await waitFor(() => expect(pedido('crearFicha')).toHaveLength(2))
    const ids = pedido('crearFicha').map(x => (x[1] as { ficha: string }).ficha); expect(ids[0]).toBe(ids[1])
  })
})

describe('la ficha', () => {
  it('el dueño ve la cuenta por confirmar y confirma ESA', async () => {
    abrir('/empleados?ficha=f1'); fireEvent.click(await screen.findByText('La revisé: confirmar'))
    await waitFor(() => expect(pedido('confirmarBanco')).toEqual([['f1', 'uno', 'b1', true]]))
    expect(screen.getByText(/La cargó Conta el 19 dic 2026/)).toBeTruthy()   // 23:30 del 19 en Costa Rica
  })
  it('si la cuenta es la suya, no hay botón de confirmar', async () => {
    A.ficha = { ...DUENO, es_mia: true }; abrir('/empleados?ficha=f1')
    expect(await screen.findByText('Es tu cuenta: la tiene que confirmar otra persona.')).toBeTruthy(); expect(screen.queryByText('La revisé: confirmar')).toBeNull()
  })
  it('avisa que la tarifa queda por debajo del mínimo, y dice en qué jornada', async () => {
    abrir('/empleados?ficha=f1'); const s = within(await screen.findByLabelText('Tarifa'))
    expect(s.getByText('Queda por debajo del mínimo:').parentElement!.textContent).toMatch(/mixta \(7 h\).*de noche \(6 h\)/)
  })
  it('el encargado: contacto y tarifa para mirar; ni banco, ni documentos, ni relación, ni baja, ni cambiar la tarifa', async () => {
    A.ficha = ENCARGADO; abrir('/empleados?ficha=f1'); await screen.findByLabelText('Contacto')
    for (const x of ['Datos personales', 'Cuenta para pagarle', 'Una sola ficha']) expect(screen.queryByLabelText(x), x).toBeNull()
    expect(screen.queryByText('Relación')).toBeNull(); expect(screen.queryByText('Dar de baja')).toBeNull(); expect(screen.queryByText('Historial')).toBeNull()
    expect(within(screen.getByLabelText('Tarifa')).queryByRole('button')).toBeNull(); expect(screen.getByText('₡1.100 por hora')).toBeTruthy()
  })
  it('sin tarifa, el encargado lee «La define el dueño.» y nunca ₡0', async () => {
    A.ficha = { ...ENCARGADO, tarifas: [] }; abrir('/empleados?ficha=f1')
    expect(await screen.findByText('La define el dueño.')).toBeTruthy(); expect(document.body.textContent).not.toMatch(/₡0(?!\d)/)
  })
  it('cambiar la relación pide el motivo antes de mandar', async () => {
    abrir('/empleados?ficha=f1'); fireEvent.click(within(await screen.findByLabelText('Trabajo')).getByText('Cambiar'))
    fireEvent.change(screen.getByLabelText('Tipo de relación'), { target: { value: 'servicios' } }); expect(screen.getByText(/Cargas sociales: no\. Cobra con factura/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' })); expect(await screen.findByText('Escribí por qué cambia.')).toBeTruthy(); expect(pedido('guardarContrato')).toHaveLength(0)
  })
  it('si otra persona la cambió, lo dice y vuelve a leer', async () => {
    A.sigue.guardarDatos = [{ ok: false, red: false, error: 'Otra persona cambió esta ficha: volvé a abrirla.', detalle: 'cambio' }]
    abrir('/empleados?ficha=f1'); fireEvent.click(within(await screen.findByLabelText('Contacto')).getByText('Cambiar')); fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(await screen.findByText(/Otra persona cambió esta ficha/)).toBeTruthy(); expect(pedido('leerFicha')).toHaveLength(2)
  })
})
