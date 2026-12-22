// @vitest-environment happy-dom
// «Listo ›» sin haber tecleado nunca borra lo anotado; al entrar a un lugar el teclado muestra el número que ya tiene. Ficticio.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import './sinFrenoToques.testutil'
import { ConteoFlujo, type FuenteConteo } from './ConteoFlujo'
import { almacenMemoria, type ItemCola } from './colaConteo'
import { guardarBorrador, leerBorrador } from './almacenAparato'
import { NO_ESTA, parsearCatalogo, VACIO, type ValorLinea } from './conteoLogica'

const prod = (id: string, nombre: string, orden: number, unidad = 'botella') => ({ id, nombre, unidad, orden })
const CRUDO = {
  local: 'local-ficticio', area: 'barra', hoy: '2026-12-07', fecha_conteo: '2026-12-07', abierta: true, acepta_no_esta: true,
  empleados: [{ id: 'e1', nombre: 'Ana P.' }],
  lugares: [
    { id: 'L1', nombre: 'Estante', orden: 1, envio: null, productos: [prod('a', 'Ron ficticio', 1), prod('b', 'Vino ficticio', 2), prod('g', 'Azúcar ficticia', 3, 'g')] },
    { id: 'L2', nombre: 'Bodega', orden: 2, envio: null, productos: [prod('c', 'Agua ficticia', 1)] }],
}
let enviados: ItemCola[]
const fuente = (): FuenteConteo => ({
  modo: 'aparato', local: 'local-ficticio', areas: ['barra'], almacen: almacenMemoria(), cadaMs: 0,
  catalogo: async () => ({ ok: true, data: parsearCatalogo(CRUDO)! }),
  vezPasada: async () => ({ ok: true, data: { fuera: false, fecha: null, cantidad: null } }),
  enviar: async i => { enviados.push(i); return { tipo: 'ok', repetido: false, tipo_guardado: 'parcial' } },
  nuevoId: () => crypto.randomUUID(), ahora: () => new Date('2026-12-07T13:00:00Z'),
})
const n = (cantidad: number, extra: Partial<ValorLinea> = {}): ValorLinea => ({ ...VACIO, cantidad, ...extra })
const entrar = async (valores: Record<string, ValorLinea>) => {
  guardarBorrador('aparato', 'local-ficticio', 'L1', '2026-12-07', { empleado_id: 'e1', valores, actualizado: '2026-12-07T12:00:00Z', v: 2 })
  const u = userEvent.setup()
  render(<ConteoFlujo fuente={fuente()} />)
  await u.click(await screen.findByRole('button', { name: 'Ana P.' }))
  await u.click(screen.getByRole('button', { name: /^Estante/ }))
  return u
}
const boton = (name: string) => screen.getByRole('button', { name })
const pantalla = () => screen.getByTestId('tecleado').textContent
const valor = (id: string) => screen.getByTestId(`valor-${id}`).textContent
const activo = () => document.querySelector('.cnt-producto.activo')?.getAttribute('data-testid')
const guardado = () => leerBorrador('aparato', 'local-ficticio', 'L1', '2026-12-07')?.valores

beforeEach(() => { enviados = []; localStorage.clear() })
afterEach(cleanup)

describe('«Listo ›» sin teclear', () => {
  it('al entrar, el teclado muestra el número del primer producto; «Listo» lo deja igual y pasa al siguiente', async () => {
    const u = await entrar({ a: n(12) })
    expect(pantalla()).toBe('12')
    await u.click(boton('Listo ›'))
    expect(valor('a')).toMatch(/^12 /)
    expect(guardado()?.a).toEqual(n(12))
    expect(activo()).toBe('prod-b')
  })

  it('también con botella abierta, y con «no está en este lugar»', async () => {
    const u = await entrar({ a: n(3.5, { cerradas: 3, fraccion: 0.5 }), b: NO_ESTA })
    expect(pantalla()).toBe('3 ½')
    await u.click(boton('Listo ›'))
    expect(valor('a')).toMatch(/^3 ½/)
    await u.click(screen.getByTestId('prod-b'))
    await u.click(boton('Listo ›'))
    expect(valor('b')).toContain('No está acá')
  })

  it('volver de otro lugar: el primer producto sigue con su número', async () => {
    const u = await entrar({ a: n(12) })
    await u.click(boton('‹ Lugares'))
    await u.click(screen.getByRole('button', { name: /^Bodega/ }))
    expect(pantalla()).toBe('—')
    await u.click(boton('‹ Lugares'))
    await u.click(screen.getByRole('button', { name: /^Estante/ }))
    expect(pantalla()).toBe('12')
    await u.click(boton('Listo ›'))
    expect(valor('a')).toMatch(/^12 /)
  })

  it('desde el buscador: muestra el número y «Listo» no lo borra', async () => {
    const u = await entrar({ b: n(7) })
    await u.click(screen.getByRole('button', { name: /Buscar producto/ }))
    await u.type(screen.getByRole('searchbox'), 'vino')
    await u.click(screen.getByTestId('prod-b'))
    expect(pantalla()).toBe('7')
    await u.click(boton('Listo ›'))
    expect(valor('b')).toMatch(/^7 /)
  })

  it('con una pregunta sin responder, «Listo» la vuelve a hacer; «Corregir» sin teclear tampoco borra', async () => {
    const u = await entrar({ a: n(40, { fuera: true }), g: n(2) })
    await u.click(boton('Listo ›'))
    await u.click(boton('Corregir'))
    expect(pantalla()).toBe('—')
    await u.click(boton('Listo ›'))
    expect(screen.getByRole('dialog', { name: 'Muy distinto' })).toBeTruthy()
    expect(valor('a')).toMatch(/^40 /)
    await u.click(screen.getByTestId('prod-g'))
    await u.click(boton('Listo ›'))
    expect(screen.getByRole('dialog', { name: '¿Son gramos?' })).toBeTruthy()
  })
})

describe('borrar a propósito sigue igual', () => {
  it('⌫ hasta vaciar y «Listo»: queda sin número', async () => {
    const u = await entrar({ a: n(12), b: n(4) })
    await u.click(boton('borrar')); await u.click(boton('borrar'))
    await u.click(boton('Listo ›'))
    expect(valor('a')).toMatch(/^— /)
    expect(guardado()?.a?.cantidad ?? null).toBeNull()
  })
  it('«Dejar vacío»: queda sin número, y «Listo» después no lo trae de vuelta', async () => {
    const u = await entrar({ a: n(12), b: n(4) })
    await u.click(boton('Dejar vacío'))
    expect(valor('a')).toMatch(/^— /)
    await u.click(boton('Listo ›'))
    expect(valor('a')).toMatch(/^— /)
  })
})
