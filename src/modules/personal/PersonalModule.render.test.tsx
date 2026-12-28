// @vitest-environment happy-dom
// Personal · la pantalla según lo que manda la base: el dueño ve y confirma; el encargado no tiene ni la sección ni el botón. Los permisos de
// verdad se prueban con el JWT de cada rol en scripts/sql/327_pruebas.sql.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { FichaPersona, Lista } from './tipos'

const A = vi.hoisted(() => ({ lista: null as unknown, ficha: null as unknown, llamadas: [] as [string, unknown[]][], sigue: {} as Record<string, unknown[]>, pausa: false, soltar: [] as (() => void)[] }))
vi.mock('../../shared/api/horarios', () => ({ localesDeHorarios: async () => [{ id: 'uno', nombre: 'Local Uno' }] }))
vi.mock('../../shared/api/personal', () => {
  const f = (n: string) => async (...a: unknown[]) => { A.llamadas.push([n, a]); if (A.pausa) await new Promise<void>(r => A.soltar.push(r)); return A.sigue[n]?.shift() ?? { ok: true, dato: A.ficha } }
  return { leerLista: async () => ({ ok: true, dato: A.lista }), leerFicha: f('leerFicha'), ...Object.fromEntries(['crearFicha', 'guardarDatos', 'guardarContrato', 'guardarTarifa', 'guardarBanco', 'confirmarBanco', 'marcarCasilla', 'darBaja', 'pedirBaja', 'corregirBaja', 'resolverBaja', 'reactivar', 'juntar', 'leerMinimos', 'guardarMinimo'].map(n => [n, f(n)])) }
})
import PersonalModule from './PersonalModule'

const lista = (x: Partial<Lista> = {}): Lista => ({
  local: 'uno', acceso: 'todo', hoy: '2026-12-28', personas: [
    { ficha: 'f1', es_mia: false, empleado: 'e1', nombre: 'ANA', rol: 'cocina', roles: ['cocina', 'cajero'], activa: true, acceso_app: null, ingreso: '2026-01-10', salida: null, faltan: ['tarifa', 'banco'], baja: { id: 'p1', estado: 'pedida', salida: '2027-01-15' } },
    { ficha: null, es_mia: false, empleado: 'e2', nombre: 'BETO', rol: 'salonero', roles: ['salonero'], activa: true, acceso_app: null, ingreso: null, salida: null, faltan: ['ficha'], baja: null },
    { ficha: 'f3', es_mia: false, empleado: 'e3', nombre: 'CARO', rol: 'barman', roles: ['barman'], activa: false, acceso_app: 'no', ingreso: '2025-01-01', salida: '2026-05-01', faltan: [], baja: null }], ...x,
})
const base = { es_mia: false, id: 'f1', local: 'uno', version: 3, hoy: '2026-12-28', nombre: 'ANA', rol: 'cocina', empleados: [{ id: 'e1', nombre: 'ANA', rol: 'cocina', activo: true, principal: true }], puestos: [], telefono: '8000-0001', emergencia_nombre: null, emergencia_telefono: null,
  baja: null, minimo: { por_mes: 240000, decreto: 'Decreto ficticio', desde: '2026-01-01' }, tarifas: [{ n: 1, por_hora: 1100, fijo: null, desde: '2026-01-10', puesto: null, rige: true, por: 'X', en: '2026-01-10T12:00:00Z' }] }
const DUENO: FichaPersona = { ...base, acceso: 'todo', faltan: ['banco_confirmar'], contratos: [{ ingreso: '2026-01-10', salida: null, salida_motivo: null, relacion: 'planilla', aviso_seguro_en: null, aviso_caja_en: null }], nombre_completo: 'Ana Ficticia', documento: '1-0000-0001', documento_vence: null, nacimiento: null, documento_visto_en: null,
  banco: [{ id: 'b1', banco: 'Banco Ficticio', cuenta: '0000000001', titular: 'Ana Ficticia', estado: 'por_confirmar', la_cargue: false, por: 'Conta', en: '2026-12-20T05:30:00Z' }], sumables: [], cambios: [] }
const ENCARGADO: FichaPersona = { ...base, acceso: 'encargado', faltan: ['emergencia'], contratos: [{ ingreso: '2026-01-10', salida: null }] }

const abrir = (en = '/empleados') => render(<MemoryRouter initialEntries={[en]}><PersonalModule /></MemoryRouter>)
const pedido = (n: string) => A.llamadas.filter(x => x[0] === n).map(x => x[1])
beforeEach(() => { A.lista = lista(); A.ficha = DUENO; A.llamadas = []; A.sigue = {}; A.pausa = false; A.soltar = [] })
afterEach(cleanup)

const llenar = (x: Record<string, string>) => { for (const [k, v] of Object.entries(x)) fireEvent.change(screen.getByLabelText(new RegExp(`^${k}`)), { target: { value: v } }) }

describe('la lista', () => {
  it('«Por completar» primero, con lo que falta en palabras; las bajas, aparte', async () => {
    abrir()
    expect(await screen.findByText('Falta: tarifa, cuenta del banco')).toBeTruthy()
    expect(screen.getByText('Falta: abrir la ficha')).toBeTruthy()
    expect(screen.getByText('De baja (1)')).toBeTruthy(); expect(screen.getAllByText('Baja pedida')).toHaveLength(1)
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
  it('la hora y el fijo van cada uno a su lugar', async () => {
    abrir(); fireEvent.click(await screen.findByText('Agregar persona')); llenar({ 'Cómo le dicen': 'Dani', 'Puesto principal': 'runner', 'Paga por hora, en colones': '1.500', 'Fijo por quincena, en colones': '200.000' })
    fireEvent.click(screen.getByRole('button', { name: 'Agregar' })); await waitFor(() => expect(pedido('crearFicha')).toHaveLength(1))
    expect(pedido('crearFicha')[0][1]).toMatchObject({ porHora: 1500, fijo: 200000 })
  })
  it('dos toques seguidos en «Agregar» mandan un solo pedido, y mientras tanto el botón queda apagado', async () => {
    abrir(); fireEvent.click(await screen.findByText('Agregar persona')); llenar({ 'Cómo le dicen': 'Dani', 'Puesto principal': 'runner' }); A.pausa = true
    const b = screen.getByRole('button', { name: 'Agregar' }); act(() => { b.click(); b.click() })
    expect(pedido('crearFicha')).toHaveLength(1); expect((screen.getByRole('button', { name: 'Guardando…' }) as HTMLButtonElement).disabled).toBe(true)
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
  it('«No vale» descarta: nunca confirma', async () => {
    abrir('/empleados?ficha=f1'); fireEvent.click(await screen.findByText('No vale'))
    await waitFor(() => expect(pedido('confirmarBanco')).toEqual([['f1', 'uno', 'b1', false]]))
  })
  it('quien la cargó no tiene el botón de confirmar, y la app le dice quién puede', async () => {
    A.ficha = { ...DUENO, banco: [{ ...DUENO.banco![0], la_cargue: true }] }; abrir('/empleados?ficha=f1')
    expect(await screen.findByText(/La cargaste vos: la tiene que confirmar otra persona/)).toBeTruthy(); expect(screen.queryByText('La revisé: confirmar')).toBeNull(); expect(screen.getByText('No vale')).toBeTruthy()
  })
  it('dos toques seguidos en confirmar mandan un solo pedido', async () => {
    A.pausa = true; abrir('/empleados?ficha=f1'); A.soltar.forEach(s => s()); A.soltar = []
    await waitFor(() => { A.soltar.forEach(s => s()); expect(screen.getByText('La revisé: confirmar')).toBeTruthy() }); A.soltar = []
    const b = screen.getByText('La revisé: confirmar'); act(() => { b.click(); b.click() })
    expect(pedido('confirmarBanco')).toHaveLength(1)
  })
  it('si la cuenta es la suya, no hay botón de confirmar', async () => {
    A.ficha = { ...DUENO, es_mia: true }; abrir('/empleados?ficha=f1')
    expect(await screen.findByText('Es tu cuenta: la tiene que confirmar otra persona.')).toBeTruthy(); expect(screen.queryByText('La revisé: confirmar')).toBeNull()
  })
  it('avisa que la tarifa queda por debajo del mínimo, y dice en qué jornada', async () => {
    abrir('/empleados?ficha=f1'); const s = within(await screen.findByLabelText('Tarifa'))
    expect(s.getByText('Queda por debajo del mínimo:').parentElement!.textContent).toMatch(/mixta \(7 h\).*de noche \(6 h\)/)
  })
  const cambiarTarifa = async (x: Record<string, string>) => { abrir('/empleados?ficha=f1'); fireEvent.click(within(await screen.findByLabelText('Tarifa')).getByText('Cambiar')); llenar(x); fireEvent.click(screen.getByRole('button', { name: 'Guardar' })) }
  it('la tarifa nueva va con su versión, cada monto en su lugar y desde el día elegido', async () => {
    await cambiarTarifa({ 'Paga por hora, en colones': '1.600', 'Fijo por quincena, en colones': '90.000', 'Rige desde': '2027-01-16' })
    await waitFor(() => expect(pedido('guardarTarifa')).toEqual([['f1', 'uno', 3, 1600, 90000, '2027-01-16', null]]))
  })
  it.each(['0', 'mil', '1,500.00'])('un monto «%s» no sale', async m => {
    await cambiarTarifa({ 'Paga por hora, en colones': m, 'Rige desde': '2027-01-16' })
    expect(await screen.findByText(/Revisá el monto/)).toBeTruthy(); expect(pedido('guardarTarifa')).toHaveLength(0)
  })
  it('una tarifa futura no se muestra como la de hoy', async () => {
    A.ficha = { ...DUENO, tarifas: [{ n: 2, por_hora: 9000, fijo: null, desde: '2027-02-01', puesto: null, rige: false, por: 'X', en: '2026-12-01T12:00:00Z' }, ...base.tarifas] }; abrir('/empleados?ficha=f1')
    const s = await screen.findByLabelText('Tarifa')
    expect(s.querySelector('.per-tarifa')!.textContent).toBe('₡1.100 por horaDesde el 10 ene 2026'); expect(within(s).getByText('Va a regir desde el 1 feb 2027')).toBeTruthy()
  })
  it('la baja lleva el último día elegido, no hoy', async () => {
    abrir('/empleados?ficha=f1'); fireEvent.click(await screen.findByText('Dar de baja')); llenar({ 'Último día': '2026-12-20', Motivo: 'temporada' })
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Dar de baja' })); await waitFor(() => expect(pedido('darBaja')).toEqual([['f1', 'uno', '2026-12-20', 'temporada']]))
  })
  const PEDIDA = { id: 'p1', estado: 'pedida' as const, salida: '2026-12-20', motivo: 'se va', mia: true, por: 'Encargado', confirmada_por: null, en: '2026-12-21T05:30:00Z', respuesta: null, resuelta_por: null, resuelta_en: null }
  it('el encargado pide la baja con el día y el motivo; no la da', async () => {
    A.ficha = ENCARGADO; abrir('/empleados?ficha=f1'); fireEvent.click(await screen.findByText('Pedir la baja')); llenar({ 'Último día': '2027-01-15', Motivo: 'se va' })
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Pedir la baja' })); await waitFor(() => expect(pedido('pedirBaja')).toEqual([['f1', 'uno', '2027-01-15', 'se va']])); expect(pedido('darBaja')).toHaveLength(0)
  })
  it('pedida: el encargado puede retirarla y nada más; si la pidió otro, ni eso', async () => {
    A.ficha = { ...ENCARGADO, baja: PEDIDA }; abrir('/empleados?ficha=f1'); fireEvent.click(await screen.findByText('Retirar el pedido'))
    await waitFor(() => expect(pedido('resolverBaja')).toEqual([['f1', 'uno', 'p1', 'retirar', null]]))
    for (const x of ['Confirmar la baja', 'Rechazar', 'Pedir la baja']) expect(screen.queryByText(x), x).toBeNull()
    cleanup(); A.ficha = { ...ENCARGADO, baja: { ...PEDIDA, mia: false } }; abrir('/empleados?ficha=f1'); await screen.findByText('Baja pedida'); for (const x of ['Retirar el pedido', 'Corregir']) expect(screen.queryByText(x), x).toBeNull()
  })
  it('el dueño la confirma, o la rechaza diciendo por qué', async () => {
    A.ficha = { ...DUENO, baja: { ...PEDIDA, mia: false } }; abrir('/empleados?ficha=f1'); expect(await screen.findByText('Encargado pidió la baja, con último día el 20 dic 2026.')).toBeTruthy()
    fireEvent.click(screen.getByText('Confirmar la baja')); await waitFor(() => expect(pedido('resolverBaja')).toEqual([['f1', 'uno', 'p1', 'confirmar', null]]))
    fireEvent.click(screen.getByText('Rechazar')); const h = within(screen.getByRole('dialog')); fireEvent.click(h.getByRole('button', { name: 'Rechazar' })); expect(await screen.findByText('Escribí por qué no.')).toBeTruthy()
    llenar({ 'Por qué no': 'falta gente' }); fireEvent.click(h.getByRole('button', { name: 'Rechazar' })); await waitFor(() => expect(pedido('resolverBaja')[1]).toEqual(['f1', 'uno', 'p1', 'rechazar', 'falta gente']))
  })
  const FIRME = { ...PEDIDA, estado: 'programada' as const, salida: '2027-01-15', mia: false, confirmada_por: 'Dueño' }
  it('confirmada con el día por delante: dice hasta cuándo; el dueño corrige o anula; nadie la cierra antes', async () => {
    A.ficha = { ...DUENO, baja: FIRME }; abrir('/empleados?ficha=f1'); expect((await screen.findByText('Baja confirmada, trabaja hasta el 15 ene 2027.')).parentElement!.textContent).toMatch(/La confirmó Dueño, la pidió Encargado/)
    expect(screen.queryByText(/ar de baja$/)).toBeNull(); fireEvent.click(screen.getByText('Corregir')); llenar({ 'Último día': '2027-01-20' }); fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(pedido('corregirBaja')).toEqual([['f1', 'uno', 'p1', '2027-01-20', 'se va']]))
    fireEvent.click(screen.getByText('Anular la baja')); await waitFor(() => expect(pedido('resolverBaja')).toEqual([['f1', 'uno', 'p1', 'retirar', null]]))
    cleanup(); A.ficha = { ...ENCARGADO, baja: FIRME }; abrir('/empleados?ficha=f1'); await screen.findByText('Baja confirmada, trabaja hasta el 15 ene 2027.')
    for (const x of ['Corregir', 'Anular la baja', 'Retirar el pedido', 'Pedir la baja', 'Dar de baja']) expect(screen.queryByText(x), x).toBeNull()
  })
  it('el mismo último día la puede cerrar el dueño, no el encargado; al día siguiente, los dos', async () => {
    A.ficha = { ...DUENO, baja: { ...FIRME, salida: '2026-12-28' } }; abrir('/empleados?ficha=f1'); expect(await screen.findByText('Ya terminó: dar de baja')).toBeTruthy(); cleanup()
    A.ficha = { ...ENCARGADO, baja: { ...FIRME, salida: '2026-12-28' } }; abrir('/empleados?ficha=f1'); await screen.findByText(/Baja confirmada, trabaja/); expect(screen.queryByText('Ya terminó: dar de baja')).toBeNull(); cleanup()
    A.ficha = { ...ENCARGADO, baja: { ...FIRME, salida: '2026-12-27' } }; abrir('/empleados?ficha=f1'); expect(await screen.findByText('Trabajó hasta ayer. Falta cerrar la baja.')).toBeTruthy(); fireEvent.click(screen.getByText('Dar de baja'))
    await waitFor(() => expect(pedido('resolverBaja')).toEqual([['f1', 'uno', 'p1', 'cerrar', null]]))
  })
  it('en la lista, la que venció va arriba y se cierra con un toque', async () => {
    const l = lista({ acceso: 'encargado' }); l.personas[0] = { ...l.personas[0], baja: { id: 'p9', estado: 'programada', salida: '2026-12-27' }, faltan: ['baja_vencida'] }; A.lista = l; abrir()
    expect(await screen.findByText('ANA trabajó hasta ayer.')).toBeTruthy(); const b = screen.getByRole('button', { name: 'Dar de baja: ANA' }); act(() => { b.click(); b.click() })
    await waitFor(() => expect(pedido('resolverBaja')).toEqual([['f1', 'uno', 'p9', 'cerrar', null]]))
  })
  it.each([['si', 'Todavía puede entrar a la app: ANA.', /No sabemos/], ['no_se', 'ANA quedó de baja.', /Todavía puede/], ['no', null, /No sabemos|Todavía puede/]] as const)('al cerrar desde la lista dice si todavía entra a la app (%s)', async (acceso, dice, noDice) => {
    const l = lista(); l.personas[0] = { ...l.personas[0], baja: { id: 'p9', estado: 'programada', salida: '2026-12-27' }, faltan: ['baja_vencida'] }; A.lista = l; abrir()
    const b = await screen.findByRole('button', { name: 'Dar de baja: ANA' }); const n = structuredClone(l); n.personas[0] = { ...n.personas[0], activa: false, salida: '2026-12-27', baja: null, faltan: [], acceso_app: acceso }; A.lista = n
    fireEvent.click(b); await waitFor(() => expect(screen.queryByText('ANA trabajó hasta ayer.')).toBeNull())
    if (dice) expect(screen.getByText(dice)).toBeTruthy(); expect(document.body.textContent).not.toMatch(noDice)
  })
  it('una fecha a más de 90 días no sale', async () => {
    A.ficha = ENCARGADO; abrir('/empleados?ficha=f1'); fireEvent.click(await screen.findByText('Pedir la baja')); llenar({ 'Último día': '2027-06-01', Motivo: 'se va' }); fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Pedir la baja' }))
    expect(await screen.findByText('El último día puede ser hasta 90 días para adelante.')).toBeTruthy(); expect(pedido('pedirBaja')).toHaveLength(0)
  })
  it('de una baja que no pidió, el encargado lee la fecha y nada más', async () => {
    const SOLO_FECHA = { id: 'p1', salida: '2027-01-15', mia: false }
    A.ficha = { ...ENCARGADO, baja: { ...SOLO_FECHA, estado: 'programada' } }; abrir('/empleados?ficha=f1')
    expect((await screen.findByText('Baja confirmada, trabaja hasta el 15 ene 2027.')).parentElement!.textContent).toBe('Baja confirmada, trabaja hasta el 15 ene 2027. Hasta ese día, inclusive, sigue activa en todo.'); cleanup()
    A.ficha = { ...ENCARGADO, baja: { ...SOLO_FECHA, estado: 'pedida' } }; abrir('/empleados?ficha=f1'); expect(await screen.findByText('Hay una baja pedida, con último día el 15 ene 2027.')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/undefined|null|«/)
  })
  it('en su propia ficha el encargado no puede pedir la baja', async () => {
    A.ficha = { ...ENCARGADO, es_mia: true }; abrir('/empleados?ficha=f1'); await screen.findByLabelText('Contacto'); expect(screen.queryByText('Pedir la baja')).toBeNull()
  })
  it('en la suya, nadie se reactiva ni frena la baja que le cargó otra persona; la propia, sí', async () => {
    A.ficha = { ...DUENO, es_mia: true, faltan: [], contratos: [{ ...DUENO.contratos[0], salida: '2026-12-20' }] }; abrir('/empleados?ficha=f1')
    expect(await screen.findByText('Es tu ficha: la reactiva otra persona.')).toBeTruthy(); expect(screen.queryByText('Volvió a trabajar')).toBeNull(); cleanup()
    const BOTONES = ['Confirmar la baja', 'Confirmar con otra fecha', 'Rechazar', 'Corregir', 'Anular la baja', 'Dar de baja', 'Ya terminó: dar de baja', 'Pedir mi baja', 'Pedir la baja']
    for (const baja of [FIRME, { ...FIRME, mia: true }, { ...FIRME, mia: true, salida: '2026-12-28' }, { ...FIRME, mia: true, salida: '2026-12-20' }, { ...PEDIDA, mia: false }, PEDIDA]) {
      A.ficha = { ...DUENO, es_mia: true, baja }; abrir('/empleados?ficha=f1'); await screen.findByLabelText('Contacto')
      for (const x of BOTONES) expect(screen.queryByText(x), `${x} · ${baja.estado} ${baja.salida}`).toBeNull()
      expect(!!screen.queryByText('Retirar el pedido')).toBe(baja === PEDIDA); cleanup()
    }
  })
  it('el dueño con ficha pide la suya, no se la da', async () => {
    A.ficha = { ...DUENO, es_mia: true }; abrir('/empleados?ficha=f1'); fireEvent.click(await screen.findByText('Pedir mi baja')); expect(screen.queryByText('Dar de baja')).toBeNull(); llenar({ 'Último día': '2027-01-15', Motivo: 'me voy' })
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Pedir la baja' })); await waitFor(() => expect(pedido('pedirBaja')).toEqual([['f1', 'uno', '2027-01-15', 'me voy']])); expect(pedido('darBaja')).toHaveLength(0)
  })
  it('en la lista, la suya vencida no trae botón, y otra fila suya no se abre', async () => {
    const l = lista(); l.personas[0] = { ...l.personas[0], es_mia: true, baja: { id: 'p9', estado: 'programada', salida: '2026-12-27' }, faltan: ['baja_vencida'] }; l.personas[1] = { ...l.personas[1], es_mia: true }; A.lista = l; abrir()
    expect((await screen.findByText('ANA trabajó hasta ayer.')).parentElement!.textContent).toMatch(/la cierre otra persona/); expect(screen.queryByText('Dar de baja: ANA')).toBeNull(); expect((screen.getByText('BETO').closest('button') as HTMLButtonElement).disabled).toBe(true)
  })
  it('de baja y con la cuenta activa: lo dice, y no ofrece cortarla desde acá', async () => {
    const DE_BAJA = { ...DUENO, faltan: [], contratos: [{ ...DUENO.contratos[0], salida: '2026-12-20', salida_motivo: 'se fue' }] }
    A.ficha = { ...DE_BAJA, acceso_app: 'si' }; abrir('/empleados?ficha=f1'); expect((await screen.findByText('Todavía puede entrar a la app.')).parentElement!.textContent).toMatch(/Se corta en Admin → Usuarios/); cleanup()
    A.ficha = { ...DE_BAJA, acceso_app: 'no' }; abrir('/empleados?ficha=f1'); await screen.findByText('De baja'); expect(screen.queryByText('Todavía puede entrar a la app.')).toBeNull(); expect(screen.queryByText(/No sabemos/)).toBeNull(); cleanup()
    A.ficha = { ...DE_BAJA, acceso_app: 'no_se' }; abrir('/empleados?ficha=f1'); expect(await screen.findByText('No sabemos si tiene usuario en la app: revisalo en Admin → Usuarios.')).toBeTruthy(); expect(screen.queryByText('Todavía puede entrar a la app.')).toBeNull()
  })
  it('rechazada: el encargado lee por qué y puede volver a pedirla', async () => {
    A.ficha = { ...ENCARGADO, baja: { ...PEDIDA, estado: 'rechazada', respuesta: 'falta gente', resuelta_por: 'Dueño' } }; abrir('/empleados?ficha=f1')
    expect((await screen.findByText('Dueño no confirmó la baja que pediste.')).parentElement!.textContent).toContain('«falta gente»'); expect(screen.getByText('Pedir la baja')).toBeTruthy()
  })
  it('dice si otra fila quedó inactiva, y si la activaron en Admin estando de baja', async () => {
    A.ficha = { ...ENCARGADO, empleados: [...base.empleados, { id: 'e9', nombre: 'ANA CAJA', rol: 'cajero', activo: false, principal: false }] }; abrir('/empleados?ficha=f1')
    expect(await screen.findByText('ANA CAJA (Cajero) sigue inactiva en Empleados.')).toBeTruthy(); cleanup()
    A.ficha = { ...ENCARGADO, faltan: ['reactivada'], contratos: [{ ingreso: '2026-01-10', salida: '2026-12-01' }] }; abrir('/empleados?ficha=f1')
    expect(await screen.findByText('En Empleados figura activa, pero acá está de baja.')).toBeTruthy(); expect(screen.getByText('Volvió a trabajar')).toBeTruthy()
  })
  it('un contacto de emergencia de una letra no sale', async () => {
    abrir('/empleados?ficha=f1'); fireEvent.click(within(await screen.findByLabelText('Contacto')).getByText('Cambiar')); llenar({ 'En una emergencia, llamar a': 'x' }); fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(await screen.findByText('Escribí el nombre del contacto de emergencia.')).toBeTruthy(); expect(pedido('guardarDatos')).toHaveLength(0)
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
