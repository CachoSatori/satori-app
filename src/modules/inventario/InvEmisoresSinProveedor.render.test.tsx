// @vitest-environment happy-dom
// Inventario → Cruce → «Emisores sin proveedor» (mig 231, solo el dueño): la lista, «Es <proveedor>» cuando la base
// sugiere uno, «Vincular a…» (solo proveedores activos sin cédula), «Crear proveedor con los datos de la factura» y
// «No es proveedor…» con nota obligatoria; vacía no se dibuja; el error se dice. Y que InvCruceFe la muestre SOLO al
// owner. Datos ficticios.
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Supplier } from '../../shared/types/database'

const H = vi.hoisted(() => ({ lista: null as unknown, marcados: null as unknown, llamadas: [] as string[] }))
vi.mock('../../shared/api/feCruce', () => ({
  getEmisoresSinDestino: vi.fn(async () => H.lista),
  vincularEmisor: vi.fn(async (c: string, s: string) => { H.llamadas.push(`vincular:${c}:${s}`); return { ok: true, data: null } }),
  altaProveedorDesdeFe: vi.fn(async (c: string) => { H.llamadas.push(`alta:${c}`); return { ok: true, data: {} } }),
  marcarNoEsProveedor: vi.fn(async (c: string, n: string) => { H.llamadas.push(`no:${c}:${n}`); return { ok: true, data: {} } }),
  getEmisoresNoProveedor: vi.fn(async () => H.marcados),
  quitarNoEsProveedor: vi.fn(async (c: string, n: string) => { H.llamadas.push(`quitar:${c}:${n}`); return { ok: true, data: {} } }),
}))
import InvEmisoresSinProveedor from './InvEmisoresSinProveedor'

const sup = (id: string, name: string, over: Partial<Supplier> = {}) => ({ id, name, is_active: true, cedula: null, ...over }) as Supplier
const SUPS = [sup('s2', 'Proveedor ficticio Dos'), sup('s9', 'Proveedor ficticio con cédula', { cedula: '310100023199' }),
              sup('s8', 'Proveedor ficticio inactivo', { is_active: false })]
const LISTA = [
  { cedula: '310100023102', nombre: 'Distribuidora ficticia', razon_social: 'Razón social ficticia Dos', n_fe: 3, ultima: null,
    sugerencia: 'mismo_nombre', sugerido_supplier_id: 's2' },
  { cedula: '310100023104', nombre: 'Emisor ficticio Cuatro', razon_social: null, n_fe: 2, ultima: null, sugerencia: 'alta', sugerido_supplier_id: null },
]

const MARCADOS = [{ cedula: '310100023107', nombre: 'Alquiler ficticio', nota: 'Es un alquiler ficticio', en: null }]
beforeEach(() => { H.lista = { ok: true, data: LISTA }; H.marcados = { ok: true, data: [] }; H.llamadas = []; window.confirm = vi.fn(() => true) })
afterEach(cleanup)

describe('InvEmisoresSinProveedor', () => {
  it('lista los emisores con su cédula y lo que sugiere la base', async () => {
    render(<InvEmisoresSinProveedor suppliers={SUPS} />)
    expect(await screen.findByText('Emisores sin proveedor (2)')).toBeTruthy()
    expect(screen.getByText(/cédula 310100023102 · Razón social ficticia Dos/)).toBeTruthy()
    expect(screen.getByText('Mismo nombre que un proveedor sin cédula')).toBeTruthy()
    expect(screen.getByText('No se parece a ningún proveedor')).toBeTruthy()
  })
  it('«Es <proveedor>» vincula al sugerido; el alta solo aparece cuando no hay sugerido', async () => {
    const cambio = vi.fn()
    render(<InvEmisoresSinProveedor suppliers={SUPS} onCambio={cambio} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Es Proveedor ficticio Dos' }))
    await waitFor(() => expect(H.llamadas).toEqual(['vincular:310100023102:s2']))
    await waitFor(() => expect(cambio).toHaveBeenCalled())
    const altas = screen.getAllByRole('button', { name: 'Crear proveedor con los datos de la factura' })
    expect(altas).toHaveLength(1)
    fireEvent.click(altas[0])
    await waitFor(() => expect(H.llamadas).toContain('alta:310100023104'))
  })
  it('«Vincular a…» ofrece solo proveedores activos SIN cédula', async () => {
    render(<InvEmisoresSinProveedor suppliers={SUPS} />)
    const sel = await screen.findByRole('combobox', { name: 'Vincular Emisor ficticio Cuatro a un proveedor' })
    const opciones = Array.from(sel.querySelectorAll('option')).map(o => o.textContent)
    expect(opciones).toEqual(['Vincular a…', 'Proveedor ficticio Dos'])
    fireEvent.change(sel, { target: { value: 's2' } })
    await waitFor(() => expect(H.llamadas).toEqual(['vincular:310100023104:s2']))
  })
  it('«No es proveedor…» pide nota; sin nota no llama', async () => {
    render(<InvEmisoresSinProveedor suppliers={SUPS} />)
    const botones = await screen.findAllByRole('button', { name: 'No es proveedor…' })
    window.prompt = vi.fn(() => 'x')
    fireEvent.click(botones[1])
    expect(await screen.findByText('Para marcarlo hace falta una nota.')).toBeTruthy()
    expect(H.llamadas).toEqual([])
    window.prompt = vi.fn(() => 'Alquiler ficticio')
    fireEvent.click(botones[1])
    await waitFor(() => expect(H.llamadas).toEqual(['no:310100023104:Alquiler ficticio']))
  })
  it('«Deshacer» un «No es proveedor»: pide confirmación y nota; cancelar o sin nota no llama', async () => {
    H.marcados = { ok: true, data: MARCADOS }
    render(<InvEmisoresSinProveedor suppliers={SUPS} />)
    expect(await screen.findByText('Marcados «no es proveedor» (1)')).toBeTruthy()
    expect(screen.getByText('Es un alquiler ficticio')).toBeTruthy()
    const boton = screen.getByRole('button', { name: 'Deshacer' })
    window.confirm = vi.fn(() => false)
    fireEvent.click(boton)
    expect(H.llamadas).toEqual([])
    window.confirm = vi.fn(() => true)
    window.prompt = vi.fn(() => 'x')
    fireEvent.click(boton)
    expect(await screen.findByText('Para deshacer hace falta una nota.')).toBeTruthy()
    expect(H.llamadas).toEqual([])
    window.prompt = vi.fn(() => 'Me equivoqué')
    fireEvent.click(boton)
    await waitFor(() => expect(H.llamadas).toEqual(['quitar:310100023107:Me equivoqué']))
  })
  it('sin emisores pendientes pero con marcados: se ve solo la lista de marcados', async () => {
    H.lista = { ok: true, data: [] }
    H.marcados = { ok: true, data: MARCADOS }
    render(<InvEmisoresSinProveedor suppliers={SUPS} />)
    expect(await screen.findByText('Marcados «no es proveedor» (1)')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Crear proveedor/ })).toBeNull()
  })
  it('«a mano»: lo dice y no ofrece un sugerido', async () => {
    H.lista = { ok: true, data: [{ ...LISTA[0], cedula: '310100023140', sugerencia: 'a_mano', sugerido_supplier_id: null }] }
    render(<InvEmisoresSinProveedor suppliers={SUPS} />)
    expect(await screen.findByText(/Ya se decidió a mano antes/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Es / })).toBeNull()
  })
  it('vacía no se dibuja; el error se dice', async () => {
    H.lista = { ok: true, data: [] }
    const { container } = render(<InvEmisoresSinProveedor suppliers={SUPS} />)
    await waitFor(() => expect(container.innerHTML).toBe(''))
    cleanup()
    H.lista = { ok: false, error: 'No se pudo leer qué emisores faltan vincular.' }
    render(<InvEmisoresSinProveedor suppliers={SUPS} />)
    expect(await screen.findByRole('alert')).toBeTruthy()
  })
  it('InvCruceFe la dibuja SOLO para el owner', () => {
    const src = fs.readFileSync(path.resolve(__dirname, 'InvCruceFe.tsx'), 'utf8')
    expect(src).toMatch(/\{esOwner && <InvEmisoresSinProveedor /)
    expect(src.match(/<InvEmisoresSinProveedor /g)).toHaveLength(1)
  })
})
