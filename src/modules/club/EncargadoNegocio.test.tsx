// @vitest-environment happy-dom
// Mig 283 (decisiones del dueño, 18-dic) · Ficha del negocio → «Encargado» y «Meta del equipo»: buscar un miembro y
// elegirlo (cambiar pide confirmación), quitar, avance hacia la meta, equipo por nombre de pila, invitaciones y el
// aviso por WhatsApp al encargado (wa.me con el texto en «usted»; nada se envía solo).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { FichaEncargado, AvisoEncargado } from '../../shared/api/club'
import { textoAvisoEncargado, linkAvisoEncargado, CONFIRMA_CAMBIAR, CONFIRMA_QUITAR } from './encargadoTexto'

const api = vi.hoisted(() => ({
  getFichaEncargado: vi.fn(), buscarCandidatosEncargado: vi.fn(), asignarEncargado: vi.fn(), quitarEncargado: vi.fn(), getAvisoEncargado: vi.fn(),
}))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/club', async orig => ({ ...(await orig<typeof import('../../shared/api/club')>()), ...api }))
import EncargadoNegocio from './EncargadoNegocio'

const TUTEO_VOSEO = /(^|[^\p{L}])(tu|tus|te|ti|vos|sos|tenés|podés|mostrá|mostralo|guardá|guardalo|abrí|usá|tocá|vengan\s+vos)(?=$|[^\p{L}])/iu
const base = (x: Partial<FichaEncargado> = {}): FichaEncargado => ({
  mes: '2026-12', meta: 10, vence_dias: 60, tarjetas: 4, puesto: 2, encargado: null, historial: [], equipo: [], invitaciones: [], beneficios: [], ...x,
})
const enc = { id: 'x1', nombre: 'Ana Ficticia', tipo: 'concierge_pm' as const, desde: '2026-12-01T12:00:00Z', con_whatsapp: true, negocio_propio: 'Grupo Ficticio', roles: ['concierge_pm', 'socio'] }
const aviso: AvisoEncargado = { motivo: 'meta', nombre: 'Ana Ficticia', whatsapp: '+50680000000', negocio: 'Tienda Ficticia', mes: '2026-12', puesto: null, tarjetas: 10, meta: 10, vence_en: '2027-02-15T18:00:00Z' }
const ventana = { opener: {} as unknown, location: { href: '' }, close: vi.fn() }

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset()
  ventana.location.href = ''
  vi.stubGlobal('open', vi.fn(() => ventana))
})
afterEach(() => { vi.unstubAllGlobals() })

describe('textos del aviso (puros)', () => {
  it('meta y top 3: «usted», con el negocio, el mes y el vencimiento; wa.me al encargado', () => {
    const t1 = textoAvisoEncargado(aviso)
    expect(t1.startsWith('Hola, Ana.')).toBe(true)
    expect(t1).toContain('Tienda Ficticia'); expect(t1).toContain('diciembre'); expect(t1).toContain('15/02/2027')
    const t2 = textoAvisoEncargado({ ...aviso, motivo: 'top3', puesto: 2 })
    expect(t2).toContain('puesto 2')
    for (const t of [t1, t2]) expect(TUTEO_VOSEO.test(t), t).toBe(false)
    // ronda 2 de la 283: la invitación se usa solo con el código /k/ del portal; el texto no puede mandar a mostrar el QR
    expect(t1).toContain('código para la caja'); expect(t1).not.toMatch(/\bQR\b/)
    expect(CONFIRMA_CAMBIAR('Bruno', 'Ana')).toContain('código'); expect(CONFIRMA_CAMBIAR('Bruno', 'Ana')).not.toMatch(/\bQR\b/)
    expect(linkAvisoEncargado(aviso)!.startsWith('https://wa.me/50680000000?text=')).toBe(true)
    expect(linkAvisoEncargado({ ...aviso, whatsapp: '' })).toBeNull()
  })
})

describe('EncargadoNegocio', () => {
  it('sin encargado: busca y elige (sin confirmación); muestra tipo, negocio y roles de cada candidato', async () => {
    api.getFichaEncargado.mockResolvedValue(base())
    api.buscarCandidatosEncargado.mockResolvedValue([{ id: 'x1', nombre: 'Ana Ficticia', tipo: 'concierge_pm', negocio: 'Grupo Ficticio', roles: ['concierge_pm', 'socio'], encargado_de: ['Hotel Ficticio'] }])
    api.asignarEncargado.mockResolvedValue({ encargado: 'x1', anterior: null })
    render(<EncargadoNegocio negocio="n1" nombreNegocio="Tienda Ficticia" />)
    expect(await screen.findByText(/Sin encargado/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Buscar miembro para encargado'), { target: { value: 'ana' } })
    fireEvent.click(screen.getByText('Buscar'))
    expect(await screen.findByText(/Grupo Ficticio · concierge, socio · ya es encargado de Hotel Ficticio/)).toBeTruthy()
    fireEvent.click(screen.getByText('Elegir'))
    await waitFor(() => expect(api.asignarEncargado).toHaveBeenCalledWith('n1', 'x1'))
  })

  it('sin resultados: indica darlo de alta en Miembros', async () => {
    api.getFichaEncargado.mockResolvedValue(base())
    api.buscarCandidatosEncargado.mockResolvedValue([])
    render(<EncargadoNegocio negocio="n1" nombreNegocio="Tienda Ficticia" />)
    fireEvent.change(await screen.findByLabelText('Buscar miembro para encargado'), { target: { value: 'nadie' } })
    fireEvent.click(screen.getByText('Buscar'))
    expect(await screen.findByText(/Dalo de alta en Miembros → Nuevo/)).toBeTruthy()
  })

  it('con encargado: cambiar pide confirmación; quitar también; sin confirmar no hace nada', async () => {
    api.getFichaEncargado.mockResolvedValue(base({ encargado: enc }))
    api.buscarCandidatosEncargado.mockResolvedValue([{ id: 'y1', nombre: 'Bruno Ficticio', tipo: 'referente', negocio: null, roles: ['referente'], encargado_de: [] }])
    const conf = vi.fn(() => false); vi.stubGlobal('confirm', conf)
    render(<EncargadoNegocio negocio="n1" nombreNegocio="Tienda Ficticia" />)
    expect(await screen.findByText(/socio del Local Club/)).toBeTruthy()
    fireEvent.click(screen.getByText('Cambiar'))
    fireEvent.change(screen.getByLabelText('Buscar miembro para encargado'), { target: { value: 'bruno' } })
    fireEvent.click(screen.getByText('Buscar'))
    fireEvent.click(await screen.findByText('Elegir'))
    expect(conf).toHaveBeenCalledWith(CONFIRMA_CAMBIAR('Bruno Ficticio', 'Ana Ficticia'))
    expect(api.asignarEncargado).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Quitar'))
    expect(conf).toHaveBeenCalledWith(CONFIRMA_QUITAR('Ana Ficticia'))
    expect(api.quitarEncargado).not.toHaveBeenCalled()
  })

  it('meta cumplida: avance, equipo por nombre de pila, invitación y «Avisar» abre wa.me', async () => {
    api.getFichaEncargado.mockResolvedValue(base({
      encargado: enc, tarjetas: 10, equipo: [{ nombre: 'Carla', tarjetas: 6 }, { nombre: 'Diego', tarjetas: 4 }],
      invitaciones: [{ id: 'i1', mes: '2026-12', tarjetas: 10, meta: 10, ganada_en: '2026-12-17T18:00:00Z', vence_en: '2027-02-15T18:00:00Z', estado: 'disponible', uso: null }],
    }))
    api.getAvisoEncargado.mockResolvedValue(aviso)
    render(<EncargadoNegocio negocio="n1" nombreNegocio="Tienda Ficticia" />)
    expect(await screen.findByText('10 de 10')).toBeTruthy()
    expect(screen.getByText('Carla')).toBeTruthy()
    expect(screen.getByText('Disponible')).toBeTruthy()
    fireEvent.click(screen.getByText('Avisar al encargado: llegaron a la meta'))
    await waitFor(() => expect(ventana.location.href).toBe(linkAvisoEncargado(aviso)))
    expect(api.getAvisoEncargado).toHaveBeenCalledWith('n1', 'meta', '2026-12-01')
    expect(screen.getByText('Avisar al encargado: top 3')).toBeTruthy()
  })
})
