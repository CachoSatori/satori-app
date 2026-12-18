// @vitest-environment happy-dom
// Mig 279 (ronda 2, el dueño) · El alta de un referente NUEVO desde Miembros pide lo mismo que el link del negocio:
// WhatsApp, mayor de 18 y aviso obligatorios, cumpleaños opcional con permiso; va por club_referente_alta. Editar un
// referente y dar de alta otros tipos sigue por guardarMiembro, sin esos campos.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { ClubMiembro } from '../../shared/api/club'

const api = vi.hoisted(() => ({ altaReferente: vi.fn(), guardarMiembro: vi.fn(), getContacto: vi.fn(), getEdadSocio: vi.fn() }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'manager', full_name: 'Prueba' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/club', async orig => ({ ...(await orig<typeof import('../../shared/api/club')>()), ...api }))

import { FormMiembro, MSG_CUMPLE_FALTA_REF } from './Miembros'

const neg = [{ id: 'n1', nombre: 'Hotel Ficticio', tipo: 'hotel' as const, activo: true, created_at: '' }]
const MAYOR = 'Es mayor de 18 años (preguntale)'
const AVISO = /Le conté el aviso de privacidad/
const guardar = () => screen.getByText('Guardar').closest('button') as HTMLButtonElement
function montar(inicial: ClubMiembro | null = null, tipo: 'referente' | 'equipo' = 'referente') {
  const onGuardado = vi.fn(async () => {})
  render(<FormMiembro inicial={inicial} tipoPorDefecto={tipo} negocios={neg} saldoPersonas={0}
    onNegocioCreado={() => {}} onCancelar={() => {}} onGuardado={onGuardado} />)
  return onGuardado
}
function llenarBase() {
  fireEvent.change(screen.getByPlaceholderText('Nombre y apellido'), { target: { value: 'Empleada Prueba' } })
  fireEvent.change(screen.getByLabelText('Negocio'), { target: { value: 'n1' } })
  fireEvent.change(screen.getByPlaceholderText('8888 8888 o +1…'), { target: { value: '80000021' } })
}

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset()
  api.altaReferente.mockResolvedValue({ miembro_id: 'nuevo' })
  api.guardarMiembro.mockResolvedValue('x')
  api.getContacto.mockResolvedValue({ miembro_id: 'm1', telefono: null, email: null, optin_whatsapp: false, optin_email: false })
})

describe('alta de referente desde la app = el link', () => {
  it('pide mayor de 18, aviso y cumpleaños; sin mayor o sin aviso no se puede guardar', () => {
    montar(); llenarBase()
    expect(screen.getByText(MAYOR)).toBeTruthy()
    expect(screen.getByText('Cumpleaños (opcional)')).toBeTruthy()
    expect(guardar().disabled).toBe(true)
    fireEvent.click(screen.getByText(MAYOR))
    expect(guardar().disabled).toBe(true)
    fireEvent.click(screen.getByText(AVISO))
    expect(guardar().disabled).toBe(false)
  })

  it('ronda 3: con todo lo demás completo, sin «mayor de 18» no se puede guardar (y al marcarlo, sí)', () => {
    montar(); llenarBase()
    fireEvent.click(screen.getByText(AVISO))
    expect(guardar().disabled).toBe(true)
    fireEvent.click(screen.getByText(MAYOR))
    expect(guardar().disabled).toBe(false)
  })

  it('guarda por altaReferente con todos los datos (cumpleaños con permiso) y no por guardarMiembro', async () => {
    const onGuardado = montar(); llenarBase()
    fireEvent.click(screen.getByText(MAYOR)); fireEvent.click(screen.getByText(AVISO))
    fireEvent.change(screen.getByLabelText('Día del cumpleaños'), { target: { value: '14' } })
    fireEvent.change(screen.getByLabelText('Mes del cumpleaños'), { target: { value: '3' } })
    fireEvent.click(screen.getByText(/Dio permiso para usar su cumpleaños/))
    fireEvent.click(guardar())
    await waitFor(() => expect(api.altaReferente).toHaveBeenCalledWith({ nombre: 'Empleada Prueba', negocio_id: 'n1', telefono: '80000021',
      email: '', optin_whatsapp: false, optin_email: false, mayor_edad: true, acepto_aviso: true, cumple: { dia: 14, mes: 3 } }))
    expect(api.guardarMiembro).not.toHaveBeenCalled()
    expect(onGuardado).toHaveBeenCalledWith('nuevo')
  })

  it('cumpleaños sin permiso: no se puede guardar', () => {
    montar(); llenarBase()
    fireEvent.click(screen.getByText(MAYOR)); fireEvent.click(screen.getByText(AVISO))
    fireEvent.change(screen.getByLabelText('Día del cumpleaños'), { target: { value: '14' } })
    fireEvent.change(screen.getByLabelText('Mes del cumpleaños'), { target: { value: '3' } })
    expect(guardar().disabled).toBe(true)
    expect(MSG_CUMPLE_FALTA_REF).toContain('marcá el permiso')
  })

  it('el error de la base (WhatsApp que ya está) se muestra tal cual', async () => {
    api.altaReferente.mockRejectedValue(new Error('Ese WhatsApp ya está en el Club (Ana): buscalo en Miembros; no se creó otra ficha'))
    montar(); llenarBase()
    fireEvent.click(screen.getByText(MAYOR)); fireEvent.click(screen.getByText(AVISO))
    fireEvent.click(guardar())
    expect(await screen.findByText(/Ese WhatsApp ya está en el Club \(Ana\)/)).toBeTruthy()
  })

  it('otro tipo (equipo) y la edición de un referente existente: sin esos campos, por guardarMiembro', async () => {
    montar(null, 'equipo')
    expect(screen.queryByText(MAYOR)).toBeNull()
    fireEvent.change(screen.getByPlaceholderText('Nombre y apellido'), { target: { value: 'Persona Equipo' } })
    fireEvent.click(guardar())
    await waitFor(() => expect(api.guardarMiembro).toHaveBeenCalled())
    expect(api.altaReferente).not.toHaveBeenCalled()
  })

  it('editar un referente viejo (sin edad ni aviso) sigue igual', async () => {
    montar({ id: 'm1', tipo: 'referente', nombre: 'Referente Viejo', negocio_id: null, estado: 'activo', origen: 'app', created_at: '' })
    await waitFor(() => expect(api.getContacto).toHaveBeenCalled())
    expect(screen.queryByText(MAYOR)).toBeNull()
    fireEvent.click(guardar())
    await waitFor(() => expect(api.guardarMiembro).toHaveBeenCalled())
    expect(api.altaReferente).not.toHaveBeenCalled()
  })
})
