// @vitest-environment happy-dom
// Mig 240 (decisión del dueño, 8-dic) · sección «Visitas» en la ficha del socio (Club → Miembros → ficha, owner y
// manager). La base manda (club_socio_visitas: roles, local del manager, orden y página; batería
// scripts/sql/240_pruebas.sql). Acá: la pantalla muestra las visitas en el orden que llegan (la más nueva arriba), en
// hora CR, con local y factura; «Ver más» pide la página siguiente; un error de red no rompe la ficha; y el historial de
// créditos vacío nunca dice «Sin movimientos» a secas. Datos ficticios.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react'
import type { ClubMiembro, ClubMovimiento, ClubRol, VisitaSocio } from '../../shared/api/club'
import { textoFacturas, textoSinMovimientos } from './visitasSocioTexto'

const rol = vi.hoisted(() => ({ v: 'owner' }))
const api = vi.hoisted(() => ({
  getMiembros: vi.fn(), getSaldos: vi.fn(), getNegocios: vi.fn(), getRoles: vi.fn(), getMovimientos: vi.fn(),
  getContacto: vi.fn(), codigoMiembro: vi.fn(), getLocalesClub: vi.fn(), getMisLocales: vi.fn(), tokenPortal: vi.fn(),
  getSociosPorConfirmar: vi.fn(), getSolicitudesSocio: vi.fn(), getPendientesAprobacion: vi.fn(), getVisitasSocio: vi.fn(),
}))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: rol.v, full_name: 'Prueba' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/club', async orig => ({ ...(await orig<typeof import('../../shared/api/club')>()), ...api }))

import Miembros from './Miembros'

const socio: ClubMiembro = {
  id: 'm1', tipo: 'socio', nombre: 'Socia Prueba', negocio_id: null, estado: 'activo', origen: 'caja',
  created_at: '2026-10-01T12:00:00Z', location_id: 'local-a',
}
const rolSocio: ClubRol = { miembro_id: 'm1', rol: 'socio', estado: 'activo', desde: '2026-10-01T12:00:00Z', alta_por: 'caja' }
// 03:30 UTC del 11-ene = 21:30 del 10-ene en Costa Rica
const vis = (n: number, x: Partial<VisitaSocio> = {}): VisitaSocio => ({
  id: `v${n}`, registrada_en: `2026-01-${String(10 + n).padStart(2, '0')}T03:30:00Z`, fecha: `2026-01-${String(9 + n).padStart(2, '0')}`,
  location_id: 'local-a', local: 'Local Ficticio A', facturas: [`F-${n}`], ...x,
})
const mov: ClubMovimiento = {
  id: 'mv1', tipo: 'ajuste', personas: 6, creditos: 1, factura_pos: null, fecha_visita: '2026-01-05T18:00:00Z', nota: null, origen: 'app',
} as ClubMovimiento

function preparar({ movs = [] as ClubMovimiento[], visitas = [] as VisitaSocio[] } = {}) {
  api.getMiembros.mockResolvedValue([socio]); api.getSaldos.mockResolvedValue([]); api.getNegocios.mockResolvedValue([])
  api.getRoles.mockResolvedValue([rolSocio]); api.getMovimientos.mockResolvedValue(movs)
  api.getContacto.mockResolvedValue({ miembro_id: 'm1', telefono: null, email: null, optin_whatsapp: false, optin_email: false })
  api.codigoMiembro.mockResolvedValue('ABCDEFGHJ'); api.getLocalesClub.mockResolvedValue([])
  api.getSociosPorConfirmar.mockResolvedValue([]); api.getSolicitudesSocio.mockResolvedValue([]); api.getPendientesAprobacion.mockResolvedValue([])
  api.getVisitasSocio.mockResolvedValue(visitas)
}
const tarjetaVisitas = async () => (await screen.findByText('Visitas')).parentElement as HTMLElement
const filas = () => screen.queryAllByTestId('visita').map(e => e.textContent ?? '')

beforeEach(() => {
  cleanup()
  for (const f of Object.values(api)) f.mockReset()
  rol.v = 'owner'
  api.getMisLocales.mockResolvedValue(['local-a'])
})

describe('reglas puras', () => {
  it('historial de créditos vacío: dice «de créditos» y, si hay visitas, que están abajo', () => {
    expect(textoSinMovimientos(null)).toBe('Sin movimientos de créditos.')
    expect(textoSinMovimientos(0)).toBe('Sin movimientos de créditos.')
    expect(textoSinMovimientos(3)).toMatch(/^Sin movimientos de créditos\. .*«Visitas»/)
  })
  it('facturas: una, varias (pedido dividido) o ninguna', () => {
    expect(textoFacturas(['F-1'])).toBe('fact. F-1')
    expect(textoFacturas(['F-1', 'F-2'])).toBe('fact. F-1, F-2')
    expect(textoFacturas([])).toBe('sin factura')
  })
})

describe('Miembros → ficha → «Visitas»', () => {
  it('con visitas y sin créditos: lista en el orden de la base (la más nueva arriba), hora CR, local y factura; el historial dice «de créditos»', async () => {
    preparar({ visitas: [vis(3), vis(2, { local: 'Local Ficticio B', location_id: 'local-b', facturas: [] }), vis(1)] })
    render(<Miembros abrirId="m1" />)
    await waitFor(() => expect(filas()).toHaveLength(3))
    expect(api.getVisitasSocio).toHaveBeenCalledWith('m1')
    const f = filas()
    expect(f[0]).toContain('F-3'); expect(f[1]).toContain('Local Ficticio B'); expect(f[2]).toContain('F-1')
    expect(f[1]).toContain('sin factura')
    expect(f[0]).toMatch(/12.ene/); expect(f[0]).toMatch(/09:30 p/)   // 03:30 UTC del 13-ene = 21:30 del 12-ene en CR
    expect(f[0]).not.toMatch(/13.ene/)
    expect(await screen.findByText(/Sin movimientos de créditos\. Las visitas del socio están abajo/)).toBeTruthy()
    expect(screen.queryByText('Sin movimientos.')).toBeNull()
    expect(screen.getByText('Historial de créditos')).toBeTruthy()
    expect(screen.queryByText('Ver más')).toBeNull()      // menos de una página
    // sin montos: la tarjeta de visitas no muestra colones
    expect((await tarjetaVisitas()).textContent).not.toMatch(/₡/)
  })

  it('sin visitas y sin créditos: «Sin visitas registradas.» y «Sin movimientos de créditos.»', async () => {
    preparar()
    render(<Miembros abrirId="m1" />)
    expect(await screen.findByText('Sin visitas registradas.')).toBeTruthy()
    expect(await screen.findByText('Sin movimientos de créditos.')).toBeTruthy()
    expect(screen.queryByText('Sin movimientos.')).toBeNull()
  })

  it('con créditos y con visitas: las dos secciones, cada una con lo suyo', async () => {
    preparar({ movs: [mov], visitas: [vis(1)] })
    render(<Miembros abrirId="m1" />)
    await waitFor(() => expect(filas()).toHaveLength(1))
    expect(screen.getByText('Historial de créditos')).toBeTruthy()
    expect(screen.queryByText(/Sin movimientos/)).toBeNull()
    expect(within(await tarjetaVisitas()).getByText('fact. F-1')).toBeTruthy()
  })

  it('con créditos y sin visitas: historial con su fila y «Sin visitas registradas.»', async () => {
    preparar({ movs: [mov] })
    render(<Miembros abrirId="m1" />)
    expect(await screen.findByText('Sin visitas registradas.')).toBeTruthy()
    expect(screen.queryByText(/Sin movimientos/)).toBeNull()
  })

  it('«Ver más»: con una página llena pide la siguiente desde la última visita y la suma abajo', async () => {
    const p1 = Array.from({ length: 20 }, (_, i) => vis(20 - i, { registrada_en: `2026-02-${String(21 - i).padStart(2, '0')}T15:00:00Z`, id: `a${i}` }))
    preparar({ visitas: p1 })
    api.getVisitasSocio.mockResolvedValueOnce(p1).mockResolvedValueOnce([vis(0, { id: 'b0', facturas: ['F-VIEJA'] })])
    render(<Miembros abrirId="m1" />)
    await waitFor(() => expect(filas()).toHaveLength(20))
    fireEvent.click(screen.getByText('Ver más'))
    await waitFor(() => expect(filas()).toHaveLength(21))
    expect(api.getVisitasSocio).toHaveBeenLastCalledWith('m1', p1[19].registrada_en, p1[19].id)   // cursor compuesto, string tal cual
    expect(filas()[20]).toContain('F-VIEJA')
    expect(screen.queryByText('Ver más')).toBeNull()       // la segunda página vino corta
  })

  it('error de red: aviso en la tarjeta, el resto de la ficha sigue; «Reintentar» vuelve a pedir', async () => {
    preparar({ movs: [mov] })
    api.getVisitasSocio.mockReset()
    api.getVisitasSocio.mockRejectedValueOnce(new Error('Failed to fetch')).mockResolvedValueOnce([vis(1)])
    render(<Miembros abrirId="m1" />)
    expect(await screen.findByText(/No se pudieron cargar las visitas/)).toBeTruthy()
    expect(screen.getByText('Historial de créditos')).toBeTruthy()
    expect(screen.getByText('Editar')).toBeTruthy()
    fireEvent.click(screen.getByText('Reintentar'))
    await waitFor(() => expect(filas()).toHaveLength(1))
    expect(screen.queryByText(/No se pudieron cargar las visitas/)).toBeNull()
  })

  it('manager: la ficha también trae la sección (la base filtra por su local)', async () => {
    rol.v = 'manager'
    preparar({ visitas: [vis(1)] })
    render(<Miembros abrirId="m1" />)
    await waitFor(() => expect(filas()).toHaveLength(1))
    expect(api.getVisitasSocio).toHaveBeenCalledWith('m1')
  })

  it('ficha de otro local (manager): el error de la base se muestra en la tarjeta, sin visitas', async () => {
    rol.v = 'manager'
    preparar()
    api.getVisitasSocio.mockReset()
    api.getVisitasSocio.mockRejectedValue({ code: '42501', message: 'Ficha de otro local' })   // el texto de la base (176)
    render(<Miembros abrirId="m1" />)
    expect(await screen.findByText(/No se pudieron cargar las visitas/)).toBeTruthy()
    expect(screen.getByText(/la atiende el manager de ese local o el owner/)).toBeTruthy()   // traducido, no crudo
    expect(filas()).toHaveLength(0)
  })
})
