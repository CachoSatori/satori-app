// @vitest-environment happy-dom
// Mig 279 (18-dic) · Club → Negocios → ficha del negocio: contacto, link para su equipo (WhatsApp al contacto, copiar,
// regenerar con confirmación), su equipo con alta y origen, y personas traídas por mes. Owner y manager (el cajero no
// llega a Negocios: ClubModule.cajero.test). El texto del WhatsApp lo lee el contacto del negocio: «usted».
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { FichaNegocio as Ficha } from '../../shared/api/club'
import { linkEquipoWhatsApp, textoLinkEquipoWhatsApp } from './altaWhatsApp'
import { configurarClubUrl, urlEquipoNegocio } from './qrFormato'
import { CONFIRMA_REGENERAR, SIN_TELEFONO_NEGOCIO } from './FichaNegocio'

const api = vi.hoisted(() => ({
  getNegocios: vi.fn(), getMiembros: vi.fn(), getFichaNegocio: vi.fn(), guardarContactoNegocio: vi.fn(), linkNegocio: vi.fn(),
}))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/club', async orig => ({ ...(await orig<typeof import('../../shared/api/club')>()), ...api }))

import Negocios from './Negocios'

const TUTEO_VOSEO = /(^|[^\p{L}])(tu|tus|te|ti|vos|sos|tenés|podés|mostrá|mostralo|guardá|guardalo|abrí|usá|reenviáselo)(?=$|[^\p{L}])/iu
const TOK = '0123456789abcdef0123456789abcdef'
const ficha = (x: Partial<Ficha> = {}): Ficha => ({
  id: 'n1', nombre: 'Hotel Ficticio', tipo: 'hotel', activo: true, location_id: 'local-a',
  contacto_nombre: 'Encargada Ficticia', contacto_telefono: '+50680000000', tiene_link: true, link_creado_en: '2026-12-01T12:00:00Z',
  equipo: [
    { id: 'm1', nombre: 'Empleada Uno', tipo: 'referente', estado: 'activo', origen: 'link_negocio', alta: '2026-12-10T15:00:00Z' },
    { id: 'm2', nombre: 'Empleado Dos', tipo: 'referente', estado: 'baja', origen: 'app', alta: '2026-11-02T15:00:00Z' },
  ],
  meses: [{ mes: '2026-12', personas: 7, tarjetas: 3 }, { mes: '2026-11', personas: 4, tarjetas: 2 }],
  ...x,
})

let abrir: ReturnType<typeof vi.fn>
const ventana = { opener: {} as unknown, location: { href: '' }, close: vi.fn() }
beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset()
  configurarClubUrl('https://club.ejemplo.test')
  api.getNegocios.mockResolvedValue([{ id: 'n1', nombre: 'Hotel Ficticio', tipo: 'hotel', activo: true, created_at: '' }])
  api.getMiembros.mockResolvedValue([])
  api.getFichaNegocio.mockResolvedValue(ficha())
  api.linkNegocio.mockResolvedValue(TOK)
  api.guardarContactoNegocio.mockResolvedValue(null)
  ventana.location.href = ''
  abrir = vi.fn(() => ventana)
  vi.stubGlobal('open', abrir)
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

async function abrirFicha() {
  render(<Negocios />)
  fireEvent.click(await screen.findByText('Hotel Ficticio'))
  await screen.findByText('Link para su equipo')
}

describe('texto y link (puros)', () => {
  it('wa.me al contacto con el link del equipo; texto en «usted» con el negocio', () => {
    const url = urlEquipoNegocio(TOK)
    expect(url).toBe(`https://club.ejemplo.test/e/${TOK}`)
    const href = linkEquipoWhatsApp('8000-0000', 'Ana María Prueba', 'Hotel Ficticio', url)!
    expect(href.startsWith('https://wa.me/50680000000?text=')).toBe(true)
    const texto = decodeURIComponent(href.split('?text=')[1])
    expect(texto).toBe(textoLinkEquipoWhatsApp('Ana María Prueba', 'Hotel Ficticio', url))
    expect(texto.startsWith('Hola, Ana.')).toBe(true)
    expect(texto).toContain('Hotel Ficticio')
    expect(texto).toContain(url)
    expect(TUTEO_VOSEO.test(texto), texto).toBe(false)
    expect(linkEquipoWhatsApp(null, null, 'X', url)).toBeNull()
    expect(textoLinkEquipoWhatsApp(null, 'X', url).startsWith('Hola. ')).toBe(true)
  })
})

describe('ficha del negocio', () => {
  it('tocar el negocio abre la ficha: contacto, equipo con alta y origen, personas por mes', async () => {
    await abrirFicha()
    expect(api.getFichaNegocio).toHaveBeenCalledWith('n1')
    expect((screen.getByDisplayValue('Encargada Ficticia'))).toBeTruthy()
    expect(screen.getByText(/Se inscribió con el link/)).toBeTruthy()
    expect(screen.getByText(/Alta desde la app/)).toBeTruthy()
    expect(screen.getByText('Empleado Dos')).toBeTruthy()
    expect(screen.getByText(/Últimos 12 meses/).textContent).toContain('11')
    const fila = screen.getByText('dic 2026').closest('tr')!
    expect([...fila.querySelectorAll('td')].map(td => td.textContent)).toEqual(['dic 2026', '7', '3'])
    // el token no se pide al abrir: recién al tocar (queda en la auditoría)
    expect(api.linkNegocio).not.toHaveBeenCalled()
  })

  it('«Enviar link…» abre WhatsApp al teléfono del contacto con el link del equipo', async () => {
    await abrirFicha()
    fireEvent.click(screen.getByText(/Enviar link a sus empleados por WhatsApp \(\+506 8000 0000\)/))
    await waitFor(() => expect(ventana.location.href.startsWith('https://wa.me/50680000000?text=')).toBe(true))
    expect(api.linkNegocio).toHaveBeenCalledWith('n1', false)
    expect(decodeURIComponent(ventana.location.href.split('?text=')[1])).toBe(
      textoLinkEquipoWhatsApp('Encargada Ficticia', 'Hotel Ficticio', `https://club.ejemplo.test/e/${TOK}`))
    expect(ventana.opener).toBeNull()
  })

  it('sin teléfono de contacto: «Enviar…» apagado con la explicación', async () => {
    api.getFichaNegocio.mockResolvedValue(ficha({ contacto_telefono: null }))
    await abrirFicha()
    expect((screen.getByText('Enviar link a sus empleados por WhatsApp').closest('button') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText(SIN_TELEFONO_NEGOCIO)).toBeTruthy()
  })

  it('«Regenerar link» pide confirmación; sin confirmar no hace nada; confirmado pide uno nuevo', async () => {
    const conf = vi.fn(() => false)
    vi.stubGlobal('confirm', conf)
    await abrirFicha()
    fireEvent.click(screen.getByText('Regenerar link'))
    expect(conf).toHaveBeenCalledWith(CONFIRMA_REGENERAR)
    expect(api.linkNegocio).not.toHaveBeenCalled()
    conf.mockReturnValue(true)
    fireEvent.click(screen.getByText('Regenerar link'))
    await waitFor(() => expect(api.linkNegocio).toHaveBeenCalledWith('n1', true))
    expect(await screen.findByDisplayValue(`https://club.ejemplo.test/e/${TOK}`)).toBeTruthy()
  })

  it('guardar contacto manda nombre y teléfono tal cual (la base normaliza)', async () => {
    await abrirFicha()
    fireEvent.change(screen.getByDisplayValue('+50680000000'), { target: { value: '8000 0011' } })
    fireEvent.click(screen.getByText('Guardar contacto'))
    await waitFor(() => expect(api.guardarContactoNegocio).toHaveBeenCalledWith('n1', 'Encargada Ficticia', '8000 0011'))
  })

  it('negocio inactivo: el link no se usa (botones apagados y aviso)', async () => {
    api.getFichaNegocio.mockResolvedValue(ficha({ activo: false }))
    await abrirFicha()
    expect(screen.getByText(/El negocio está inactivo: su link no sirve/)).toBeTruthy()
    expect((screen.getByText('Copiar link').closest('button') as HTMLButtonElement).disabled).toBe(true)
  })
})
