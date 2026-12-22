// @vitest-environment happy-dom
// Mig 284 · aviso de descuentos del PoS sin registrar en Caja (decisión del dueño 18-dic, D1).
// Muerde: cuenta y lista los sin registrar; registrar uno lo manda con ESE ticket y, al recargar, deja de aparecer;
// el aviso no lee ni escribe nada de la caja ni del cierre (solo las funciones de la 284).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'

const api = vi.hoisted(() => ({ getDescuentosCruce: vi.fn(), registrarDescuentoEmpleado: vi.fn(), anotarDescuentoClub: vi.fn(), leerQrEmpleado: vi.fn(),
  buscarSocioCaja: vi.fn(), asignarFacturaSocio: vi.fn() }))
const club = vi.hoisted(() => ({ buscar: vi.fn() }))
vi.mock('../../shared/api/club', async orig => ({ ...(await orig<typeof import('../../shared/api/club')>()), ...club }))
const from = vi.hoisted(() => vi.fn())
vi.mock('../../shared/api/supabase', () => ({ supabase: { from, rpc: vi.fn() } }))
vi.mock('../../shared/api/descuentos', async orig => ({ ...(await orig<typeof import('../../shared/api/descuentos')>()), ...api }))
vi.mock('../../shared/api/admin', () => ({ getAllEmployees: vi.fn().mockResolvedValue([
  { id: 'e1', full_name: 'Empleado Ficticio', role: 'cocina', profile_id: null, is_active: true, location_id: 'loc', pos_name: null, created_at: '', updated_at: '' },
  { id: 'e2', full_name: 'Empleado Otro Local', role: 'cocina', profile_id: null, is_active: true, location_id: 'otro', pos_name: null, created_at: '', updated_at: '' },
]) }))

import AvisoDescuentos from './AvisoDescuentos'
import type { DescuentoPos } from '../../shared/api/descuentos'

const f = (x: Partial<DescuentoPos>): DescuentoPos => ({
  ticket_id: 't', numero_factura: '1', jornada: '2026-12-18', hora: '2026-12-18T19:05:00Z', turno: 'manana', area: 'S', mesa: '9',
  total_crc: 9000, descuento_crc: 3000, pct: 30, banda: '30', tipo_probable: 'Empleado', registrado: false, registro: null,
  registro_id: null, registro_exacto: null, ...x,
})

describe('AvisoDescuentos', () => {
  beforeEach(() => {
    Object.values(api).forEach(m => m.mockReset())
    from.mockReset()
  })

  it('sin descuentos no muestra nada', async () => {
    api.getDescuentosCruce.mockResolvedValue([])
    const { container } = render(<AvisoDescuentos local="loc" />)
    await waitFor(() => expect(api.getDescuentosCruce).toHaveBeenCalled())
    expect(container.textContent).toBe('')
  })

  it('cuenta los sin registrar (no los registrados ni «otro»), dice que no cambia el cierre y lista mesa, hora, % y tipo', async () => {
    api.getDescuentosCruce.mockResolvedValue([f({ ticket_id: 'a' }), f({ ticket_id: 'b', banda: '10', pct: 10, descuento_crc: 1000, tipo_probable: 'Tarjeta de referente', mesa: '5' }),
      f({ ticket_id: 'c', registrado: true }), f({ ticket_id: 'd', banda: 'otro', pct: 4 })])
    render(<AvisoDescuentos local="loc" />)
    expect(await screen.findByText(/Hay 2 descuentos del PoS sin registrar/)).toBeTruthy()
    expect(screen.getByText(/no frena el cierre ni cambia sus números/)).toBeTruthy()
    fireEvent.click(screen.getByText('Ver y registrar'))
    expect(screen.getByText('13:05 · Área S · Mesa 9 · 30 % · Empleado · ₡3.000')).toBeTruthy()
    expect(screen.getByText('13:05 · Área S · Mesa 5 · 10 % · Tarjeta de referente · ₡1.000')).toBeTruthy()
    expect(screen.getByText(/Otros descuentos \(1\)/)).toBeTruthy()
  })

  it('30 % sin QR: elige de la lista (solo su local), nota obligatoria, registra ESE ticket y al recargar deja de aparecer', async () => {
    api.getDescuentosCruce.mockResolvedValueOnce([f({ ticket_id: 'a' })]).mockResolvedValueOnce([f({ ticket_id: 'a', registrado: true, registro: 'empleado' })])
    api.registrarDescuentoEmpleado.mockResolvedValue({ id: 'u1', nombre: 'Empleado Ficticio', repetido: false })
    render(<AvisoDescuentos local="loc" />)
    fireEvent.click(await screen.findByText('Ver y registrar'))
    fireEvent.click(screen.getByText('Registrar'))
    fireEvent.click(screen.getByText('Sin QR: elegir de la lista'))
    await screen.findByText('Empleado Ficticio')
    expect(screen.queryByText('Empleado Otro Local')).toBeNull()
    fireEvent.change(screen.getByLabelText('Empleado'), { target: { value: 'e1' } })
    const boton = screen.getByText('Registrar descuento de empleado') as HTMLButtonElement
    expect(boton.disabled).toBe(true)   // sin nota no
    expect(screen.queryByText('Escribí al menos 5 letras.')).toBeNull()   // vacío: sin aviso
    fireEvent.change(screen.getByPlaceholderText('Ej.: se le apagó el celular'), { target: { value: 'Se' } })
    expect(boton.disabled).toBe(true)
    expect(screen.getByText('Escribí al menos 5 letras.')).toBeTruthy()   // menores (#584): el botón no queda gris sin explicar por qué
    fireEvent.change(screen.getByPlaceholderText('Ej.: se le apagó el celular'), { target: { value: 'Se le apagó el celular' } })
    expect(boton.disabled).toBe(false)
    expect(screen.queryByText('Escribí al menos 5 letras.')).toBeNull()
    fireEvent.click(boton)
    await waitFor(() => expect(api.registrarDescuentoEmpleado).toHaveBeenCalled())
    expect(api.registrarDescuentoEmpleado.mock.calls[0][0]).toMatchObject({ local: 'loc', ticket: 'a', empleado: 'e1', nota: 'Se le apagó el celular' })
    expect(await screen.findByText(/todos registrados/)).toBeTruthy()
    expect(screen.queryByText(/sin registrar/)).toBeNull()
  })

  const de15 = () => f({ ticket_id: 'a', banda: '15', pct: 15, descuento_crc: 1500, tipo_probable: 'Local Club' })
  async function abrir15() {
    render(<AvisoDescuentos local="loc" />)
    fireEvent.click(await screen.findByText('Ver y registrar'))
    fireEvent.click(screen.getByText('Registrar'))
  }

  it('306 · 15 % sin socio: se busca por nombre ahí mismo y se asigna ESA factura; el alta pendiente queda activa', async () => {
    api.getDescuentosCruce.mockResolvedValueOnce([de15()]).mockResolvedValueOnce([{ ...de15(), registrado: true, registro: 'club_socio' }])
    api.buscarSocioCaja.mockResolvedValue([{ id: 's1', nombre: 'Socia Ficticia', ultimos4: '0001', primera_vez: true }])
    api.asignarFacturaSocio.mockResolvedValue({ visita_id: 'v', socio: 'Socia Ficticia', repetida: false, primera_vez: true })
    await abrir15()
    const buscar = screen.getByText('Buscar') as HTMLButtonElement
    fireEvent.change(screen.getByLabelText('Buscar socio'), { target: { value: 'so' } })
    expect(buscar.disabled).toBe(true)   // menos de 3 letras
    fireEvent.change(screen.getByLabelText('Buscar socio'), { target: { value: 'soc' } })
    fireEvent.click(buscar)
    fireEvent.click(await screen.findByText('Socia Ficticia · ···· 0001'))
    expect(screen.getByText('Queda como su visita de ese día. Primera vez: con esto queda activo.')).toBeTruthy()
    fireEvent.click(screen.getByText('Asignar'))
    expect(await screen.findByText(/Asignado a Socia Ficticia: quedó activo/)).toBeTruthy()
    expect(api.asignarFacturaSocio.mock.calls[0].slice(0, 3)).toEqual(['loc', 'a', 's1'])
    expect(api.anotarDescuentoClub).not.toHaveBeenCalled()
    expect(club.buscar).not.toHaveBeenCalled()
  })

  it('306 · corte de red: el reintento usa la misma operación; un rechazo de la base, otra', async () => {
    api.getDescuentosCruce.mockResolvedValue([de15()])
    api.buscarSocioCaja.mockResolvedValue([{ id: 's1', nombre: 'Socia Ficticia', ultimos4: '0001', primera_vez: false }])
    api.asignarFacturaSocio.mockRejectedValueOnce(new Error('Failed to fetch')).mockRejectedValueOnce(new Error('Ese pedido ya está registrado en el Club')).mockRejectedValueOnce(new Error('x'))
    await abrir15()
    fireEvent.change(screen.getByLabelText('Buscar socio'), { target: { value: 'soc' } })
    fireEvent.click(screen.getByText('Buscar'))
    fireEvent.click(await screen.findByText(/Socia Ficticia/))
    const op = (i: number) => api.asignarFacturaSocio.mock.calls[i][3]
    for (const t of [/Sin conexión/, /ya está registrado/, /^x$/]) { fireEvent.click(screen.getByText('Asignar')); await screen.findByText(t) }
    expect(op(1)).toBe(op(0)); expect(op(2)).not.toBe(op(1))
  })

  it('306 · el invitado que pagó tarde: el socio ya usó su beneficio y se anota a su nombre, sin otra visita', async () => {
    api.getDescuentosCruce.mockResolvedValue([f({ ticket_id: 'a', banda: '15', pct: 15 })])
    api.buscarSocioCaja.mockResolvedValue([{ id: 's1', nombre: 'Socia Ficticia', ultimos4: '0001', primera_vez: false }])
    api.asignarFacturaSocio.mockRejectedValueOnce(new Error('Ya usó su beneficio de la cena ese día: esta factura no se le puede asignar. Avisale al manager'))
    api.anotarDescuentoClub.mockResolvedValue({ id: 'u1' })
    render(<AvisoDescuentos local="loc" />)
    fireEvent.click(await screen.findByText('Ver y registrar'))
    fireEvent.click(screen.getByText('Registrar'))
    fireEvent.change(screen.getByLabelText('Buscar socio'), { target: { value: 'Socia' } })
    fireEvent.click(screen.getByText('Buscar'))
    fireEvent.click(await screen.findByText(/Socia Ficticia/))
    expect(screen.queryByText(/misma mesa/)).toBeNull()   // no se ofrece de entrada
    fireEvent.click(screen.getByText('Asignar'))
    expect(await screen.findByText(/el manager la revisa en Excepciones/)).toBeTruthy()
    expect(screen.queryByText('Queda como su visita de ese día.')).toBeNull()
    fireEvent.click(await screen.findByText('Es de su misma mesa: anotar a su nombre'))
    await waitFor(() => expect(api.anotarDescuentoClub).toHaveBeenCalledWith('loc', 'a', 's1', expect.any(String), 'Misma mesa que la visita del socio'))
    expect(api.asignarFacturaSocio).toHaveBeenCalledTimes(1)
  })

  it('306 · otro rechazo (pagada con créditos) no ofrece anotarla', async () => {
    api.getDescuentosCruce.mockResolvedValue([f({ ticket_id: 'a', banda: '15', pct: 15 })])
    api.buscarSocioCaja.mockResolvedValue([{ id: 's1', nombre: 'Socia Ficticia', ultimos4: '0001', primera_vez: false }])
    api.asignarFacturaSocio.mockRejectedValueOnce(new Error('Esa cuenta se pagó con créditos: no lleva descuento. Avisale al manager'))
    render(<AvisoDescuentos local="loc" />)
    fireEvent.click(await screen.findByText('Ver y registrar'))
    fireEvent.click(screen.getByText('Registrar'))
    fireEvent.change(screen.getByLabelText('Buscar socio'), { target: { value: 'Socia' } })
    fireEvent.click(screen.getByText('Buscar'))
    fireEvent.click(await screen.findByText(/Socia Ficticia/))
    fireEvent.click(screen.getByText('Asignar'))
    expect(await screen.findByText(/se pagó con créditos/)).toBeTruthy()
    expect(screen.queryByText(/misma mesa/)).toBeNull()
  })

  it('10 %: sigue buscando al referente y lo anota (sin visita de socio)', async () => {
    api.getDescuentosCruce.mockResolvedValue([f({ ticket_id: 'b', banda: '10', pct: 10 })])
    club.buscar.mockResolvedValue([{ id: 'r1', nombre: 'Referente Ficticio', negocio: 'Hotel Ficticio', tipo: 'referente', estado: 'activo', personas: 0, creditos: 0 }])
    api.anotarDescuentoClub.mockResolvedValue({ id: 'u', repetido: false })
    await abrir15()
    fireEvent.change(screen.getByLabelText('Buscar referente'), { target: { value: 'ref' } })
    fireEvent.click(screen.getByText('Buscar'))
    fireEvent.click(await screen.findByText('Referente Ficticio · Hotel Ficticio'))
    expect(screen.getByText(/No suma personas ni créditos/)).toBeTruthy()
    fireEvent.click(screen.getByText('Anotar'))
    await waitFor(() => expect(api.anotarDescuentoClub.mock.calls[0].slice(0, 3)).toEqual(['loc', 'b', 'r1']))
    expect(api.asignarFacturaSocio).not.toHaveBeenCalled()
  })

  it('no toca tablas de la caja ni del cierre: nada de supabase.from', async () => {
    api.getDescuentosCruce.mockResolvedValue([f({ ticket_id: 'a' })])
    render(<AvisoDescuentos local="loc" />)
    await screen.findByText(/Hay 1 descuento/)
    expect(from).not.toHaveBeenCalled()
  })
})

describe('el aviso queda afuera del cierre (D1: no cambia su lógica ni sus números)', () => {
  it('ni el cierre ni los sagrados importan nada de descuentos', () => {
    for (const f of ['src/modules/cash/CashCierre.tsx', 'src/modules/cash/cashUtils.ts', 'src/modules/cash/cierrePozo.ts', 'src/modules/cash/pozo.ts',
                     'src/modules/cash/CashTurno.tsx']) {
      expect(readFileSync(f, 'utf8')).not.toMatch(/descuentos|AvisoDescuentos|pos_descuento/i)
    }
  })
  it('el aviso no importa la API de caja', () => {
    const src = readFileSync('src/modules/cash/AvisoDescuentos.tsx', 'utf8')
    expect(src).not.toMatch(/shared\/api\/cash|cashUtils|cierre(Pozo|Stats)|from\('cash_/)
  })
})
