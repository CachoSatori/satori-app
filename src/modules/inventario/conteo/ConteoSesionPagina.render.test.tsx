// @vitest-environment happy-dom
// /conteo con sesión (decisión del dueño, 28-dic): ya no se cuenta; dice que es en la tablet. Lo que un aparato tenía sin enviar
// de cuando se contaba así sale o se muestra, nunca se borra solo; y no toca nada de la tablet. Datos e ids ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

const P = vi.hoisted(() => ({ profile: null as { id: string; role: string } | null }))
vi.mock('../../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: P.profile }) }))
const H = vi.hoisted(() => ({ conteoCatalogo: vi.fn(), conteoEnviar: vi.fn() }))
vi.mock('../../../shared/api/invConteo', () => H)
import ConteoSesionPagina from './ConteoSesionPagina'
import { CLAVE_COLA, type ItemCola } from './colaConteo'
import { guardarBorrador, guardarCatalogo, leerBorrador } from './almacenAparato'
import { VACIO, type CatalogoConteo } from './conteoLogica'

const CLAVE = 'inv.conteo.cola.sesion.v1:u-1'   // escrita a mano: es la que ya tienen los aparatos
const ID = '00000000-0000-4000-8000-0000000000a1'
const LUGAR = { id: 'L1', nombre: 'Estante ficticio', orden: 1, envio: null, productos: [{ id: 'p1', nombre: 'Ron ficticio', unidad: 'botella', orden: 1 }] }
const CAT = { local: 'local-f', area: 'barra', hoy: '2026-12-28', fecha_conteo: '2026-12-28', abierta: true, empleados: [{ id: 'e1', nombre: 'Ana F.' }], lugares: [LUGAR] } as unknown as CatalogoConteo
const item = (x: Partial<ItemCola> = {}): ItemCola => ({
  id: ID, modo: 'sesion', local: 'local-f', area: 'barra', fecha_catalogo: '2026-12-28', creado_en: 'x', intentos: 0, estado: 'pendiente',
  envio: { id: ID, lugar_id: 'L1', empleado_id: 'e1', tipo: 'parcial', enviado_en: '2026-12-28T13:00:00Z',
    lineas: [{ producto_id: 'p1', cantidad: 7, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: false }] }, ...x,
})
const poner = (clave: string, items: ItemCola[]) => localStorage.setItem(clave, JSON.stringify(items))
const cola = (clave = CLAVE): ItemCola[] => JSON.parse(localStorage.getItem(clave) ?? '[]')
const abrir = (role = 'owner', id = 'u-1') => { P.profile = { id, role }; return render(<MemoryRouter><ConteoSesionPagina /></MemoryRouter>) }

beforeEach(() => {
  localStorage.clear(); guardarCatalogo('sesion', CAT)
  H.conteoEnviar.mockResolvedValue({ tipo: 'ok', repetido: false, tipo_guardado: 'parcial' })
  H.conteoCatalogo.mockResolvedValue({ ok: true, data: CAT })
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('/conteo con sesión: no se cuenta', () => {
  it.each(['owner', 'manager', 'contador', 'cajero', 'salonero', 'barman', 'barback', 'runner', 'cocina'])('%s: el aviso, sin nada para contar', rol => {
    abrir(rol)
    expect(screen.getByText('El conteo se hace en la tablet')).toBeTruthy()
    for (const b of ['Contar', 'Barra', 'Cocina']) expect(screen.queryByRole('button', { name: b })).toBeNull()
    expect(screen.queryByTestId('cola-sesion')).toBeNull()
    expect(H.conteoCatalogo).not.toHaveBeenCalled()
    expect(H.conteoEnviar).not.toHaveBeenCalled()
    const link = screen.queryByRole('link', { name: 'Ver conteos →' })
    if (['owner', 'manager', 'contador'].includes(rol)) expect(link?.getAttribute('href')).toBe('/inventario?vista=dashboard')
    else { expect(link).toBeNull(); expect(screen.getByRole('link', { name: 'Ir al Inicio →' })).toBeTruthy() }
  })
})

describe('lo que quedó sin enviar con sesión', () => {
  it('sale solo al abrir, con el MISMO id y su local, y recién ahí deja la cola', async () => {
    poner(CLAVE, [item()])
    abrir('barman')
    expect(await screen.findByText('Salió un envío que había quedado guardado.')).toBeTruthy()
    expect(H.conteoEnviar).toHaveBeenCalledOnce()
    expect(H.conteoEnviar.mock.calls[0][0]).toBe('local-f')
    expect(H.conteoEnviar.mock.calls[0][1]).toMatchObject({ id: ID, lugar_id: 'L1', lineas: [{ producto_id: 'p1', cantidad: 7 }] })
    expect(cola()).toEqual([])
  })
  it('sin señal queda guardado y sale al volver', async () => {
    H.conteoEnviar.mockResolvedValue({ tipo: 'red' })
    poner(CLAVE, [item()])
    abrir()
    expect(await screen.findByText('Un conteo tuyo espera señal en este aparato.')).toBeTruthy()
    await waitFor(() => expect(cola()[0]).toMatchObject({ id: ID, estado: 'pendiente', intentos: 1 }))
    H.conteoEnviar.mockResolvedValue({ tipo: 'ok', repetido: false, tipo_guardado: 'parcial' })
    window.dispatchEvent(new Event('online'))
    await waitFor(() => expect(cola()).toEqual([]))
  })
  it('rechazado: se ve con sus números y el motivo; no se borra hasta confirmar «Descartar»', async () => {
    H.conteoEnviar.mockResolvedValue({ tipo: 'rechazo', motivo: 'Esa fecha ya cerró.' })
    poner(CLAVE, [item()])
    abrir()
    const u = userEvent.setup()
    expect(await screen.findByText(/Esa fecha ya cerró/)).toBeTruthy()
    expect(screen.getByText('7 botella')).toBeTruthy()
    await u.click(screen.getByRole('button', { name: 'Descartar este envío' }))
    expect(cola()).toHaveLength(1)
    await u.click(screen.getByRole('button', { name: 'Sí, descartar' }))
    expect(cola()).toEqual([])
  })
  it('números muy distintos: «Sí, están bien» reenvía el mismo id confirmado', async () => {
    poner(CLAVE, [item({ estado: 'confirmar', a_confirmar: [{ producto_id: 'p1', cantidad: 7, fecha: '2026-12-21', vez_pasada: 1 }] })])
    abrir()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sí, están bien' }))
    await waitFor(() => expect(cola()).toEqual([]))
    expect(H.conteoEnviar.mock.calls[0][1]).toMatchObject({ id: ID, lineas: [{ fuera_confirmado: true }] })
  })
  it('si la base tenía algo más nuevo, lo dice y el aviso sigue al volver a abrir hasta «Entendido»', async () => {
    H.conteoEnviar.mockResolvedValue({ tipo: 'ok', repetido: false, tipo_guardado: 'parcial', descartadas: [{ producto_id: 'p1', nombre: 'Ron ficticio' }] })
    poner(CLAVE, [item()])
    abrir()
    expect(await screen.findByText(/había un dato más nuevo/)).toBeTruthy()
    cleanup(); abrir()
    expect(screen.getByText(/había un dato más nuevo/)).toBeTruthy()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Entendido' }))
    expect(screen.queryByText(/había un dato más nuevo/)).toBeNull()
  })
  it('lo tecleado que nunca se guardó se muestra y no se borra solo', async () => {
    guardarBorrador('sesion', 'local-f', 'L1', '2026-12-28', { empleado_id: 'e1', valores: { p1: { ...VACIO, cantidad: 5 } }, actualizado: 'x', v: 2 })
    abrir('cocina')
    const caja = screen.getByTestId('cola-sesion')
    expect(within(caja).getByText('Ron ficticio:', { exact: false }).textContent).toContain('5 botella')
    expect(H.conteoEnviar).not.toHaveBeenCalled()
    expect(leerBorrador('sesion', 'local-f', 'L1', '2026-12-28')).not.toBeNull()
    const u = userEvent.setup()
    await u.click(screen.getByRole('button', { name: 'Descartar estos números' }))
    await u.click(screen.getByRole('button', { name: 'Sí, descartar' }))
    expect(leerBorrador('sesion', 'local-f', 'L1', '2026-12-28')).toBeNull()
  })
  it('la cola de otra persona en el mismo aparato no se manda ni se toca', async () => {
    poner(CLAVE, [item()])
    abrir('owner', 'u-2')
    await new Promise(r => setTimeout(r, 0))
    expect(H.conteoEnviar).not.toHaveBeenCalled()
    expect(cola()).toHaveLength(1)
  })
  it('TABLET intacta: su cola y sus borradores no se muestran, no se mandan ni se borran', async () => {
    poner(CLAVE_COLA, [item({ modo: 'aparato' })])
    guardarBorrador('aparato', 'local-f', 'L1', '2026-12-28', { empleado_id: 'e1', valores: { p1: { ...VACIO, cantidad: 9 } }, actualizado: 'x', v: 2 })
    const antes = JSON.stringify(Object.entries(localStorage).sort())
    abrir()
    await new Promise(r => setTimeout(r, 0))
    expect(screen.queryByTestId('cola-sesion')).toBeNull()
    expect(H.conteoEnviar).not.toHaveBeenCalled()
    expect(cola(CLAVE_COLA)).toHaveLength(1)
    expect(leerBorrador('aparato', 'local-f', 'L1', '2026-12-28')?.valores.p1.cantidad).toBe(9)
    expect(JSON.stringify(Object.entries(localStorage).sort())).toBe(antes)
  })
})
