// @vitest-environment happy-dom
// ¼ ½ ¾ («Botella abierta») solo en envases: un producto en gramos o kilos no los ofrece, y un conteo guardado sin enviar que
// ya traía una fracción no se pierde ni cambia solo. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import './sinFrenoToques.testutil'
import { ConteoFlujo, type FuenteConteo } from './ConteoFlujo'
import { almacenMemoria, type ItemCola } from './colaConteo'
import { guardarBorrador } from './almacenAparato'
import { admiteFraccion, parsearCatalogo, sumarValores, VACIO, type ValorLinea } from './conteoLogica'

const CRUDO = {
  local: 'local-ficticio', area: 'cocina', hoy: '2026-12-07', fecha_conteo: '2026-12-07', abierta: true,
  empleados: [{ id: 'e1', nombre: 'Ana P.' }],
  lugares: [{ id: 'L1', nombre: 'Estante', orden: 1, envio: null, productos: [
    { id: 'g', nombre: 'Harina ficticia', unidad: 'g', orden: 1, unidad_base: 'g', contenido_base: 1 },
    { id: 'kg', nombre: 'Fruta ficticia', unidad: 'kg', orden: 2 },
    { id: 'bot', nombre: 'Ron ficticio', unidad: 'botella', orden: 3, unidad_base: 'ml', contenido_base: 750 },
    { id: 'env', nombre: 'Salsa ficticia', unidad: 'ud', orden: 4, unidad_base: 'ml', contenido_base: 500 },
  ] }],
}
let enviados: ItemCola[]
const fuente = (): FuenteConteo => ({
  modo: 'aparato', local: 'local-ficticio', areas: ['cocina'], almacen: almacenMemoria(), cadaMs: 0,
  catalogo: async () => ({ ok: true, data: parsearCatalogo(CRUDO)! }),
  vezPasada: async () => ({ ok: true, data: { fuera: false, fecha: null, cantidad: null } }),
  enviar: async i => { enviados.push(i); return { tipo: 'ok', repetido: false, tipo_guardado: 'parcial' } },
  nuevoId: () => '00000000-0000-4000-8000-000000000001', ahora: () => new Date('2026-12-07T13:00:00Z'),
})
const abrirLugar = async (u: ReturnType<typeof userEvent.setup>) => {
  render(<ConteoFlujo fuente={fuente()} />)
  await u.click(await screen.findByRole('button', { name: 'Ana P.' }))
  await u.click(screen.getByRole('button', { name: /Estante/ })); await screen.findByTestId('pantalla-lugar')
}
const boton = (name: string) => screen.queryByRole('button', { name })

beforeEach(() => { enviados = []; localStorage.clear() })
afterEach(cleanup)

describe('fracciones según cómo se cuenta el producto', () => {
  it.each([['g', false], ['kg', false], ['bot', true], ['env', true]])('%s: ofrece ¼ ½ ¾ = %s', async (id, hay) => {
    const u = userEvent.setup()
    await abrirLugar(u)
    await u.click(screen.getByTestId(`prod-${id}`))
    for (const f of ['¼', '½', '¾']) expect(boton(f) !== null).toBe(hay)
  })

  it('unidades de la base: envases sí; peso, orden y unidad suelta no; «ud» sin contenido cargado, como hasta ahora', () => {
    for (const unidad of ['botella', 'paquete', 'litro', 'galon', 'cubeta', 'ud', ' Botella ']) expect(admiteFraccion({ unidad })).toBe(true)
    for (const unidad of ['g', 'kg', 'ml', 'orden', ' G ']) expect(admiteFraccion({ unidad })).toBe(false)
    for (const unidad of ['', 'bandeja', 'media botella']) expect(admiteFraccion({ unidad })).toBe(false)   // desconocida: no se ofrece
    expect(admiteFraccion({ unidad: 'ud', unidad_base: 'ud', contenido_base: 1 })).toBe(false)
    expect(admiteFraccion({ unidad: 'ud', unidad_base: 'ud', contenido_base: 24 })).toBe(true)
    expect(admiteFraccion({ unidad: 'ud', unidad_base: 'g', contenido_base: 255 })).toBe(true)
  })

  it('un «3 ½» guardado sin enviar en un producto en kg: se ve, abrirlo no lo cambia y sale con la misma cantidad', async () => {
    const viejo: ValorLinea = { ...VACIO, cantidad: 3.5, cerradas: 3, fraccion: 0.5 }
    guardarBorrador('aparato', 'local-ficticio', 'L1', '2026-12-07', { empleado_id: 'e1', valores: { kg: viejo }, actualizado: '2026-12-07T12:00:00Z', v: 2 })
    const u = userEvent.setup()
    await abrirLugar(u)
    expect(screen.getByTestId('valor-kg').textContent).toContain('3 ½')
    await u.click(screen.getByTestId('prod-kg'))
    expect(screen.getByTestId('tecleado').textContent).toBe('3,5')
    expect(screen.getByTestId('valor-kg').textContent).toContain('3 ½')
    await u.click(screen.getByTestId('guardar-seguir'))
    expect(enviados[0].envio.lineas).toEqual([expect.objectContaining({ producto_id: 'kg', cantidad: 3.5, cerradas: 3, fraccion: 0.5 })])
  })

  it('…y se corrige con el teclado', async () => {
    guardarBorrador('aparato', 'local-ficticio', 'L1', '2026-12-07', { empleado_id: 'e1',
      valores: { kg: { ...VACIO, cantidad: 3.5, cerradas: 3, fraccion: 0.5 } }, actualizado: '2026-12-07T12:00:00Z', v: 2 })
    const u = userEvent.setup()
    await abrirLugar(u)
    await u.click(screen.getByTestId('prod-kg'))
    await u.click(screen.getByRole('button', { name: 'borrar' }))
    await u.click(screen.getByRole('button', { name: 'borrar' }))
    await u.click(screen.getByRole('button', { name: 'Listo ›' }))
    expect(screen.getByTestId('valor-kg').textContent).toMatch(/^3 kg/)
  })

  it.each([['kg', 'kg', '3,5 kg', null], ['botella', 'bot', '3 ½ botella', 0.5]])('«+ Sumar» en la pantalla usa la unidad del producto: %s', async (_n, id, visto, fraccion) => {
    const u = userEvent.setup()
    await abrirLugar(u)
    await u.click(screen.getByTestId(`prod-${id}`))
    await u.click(boton('2')!); await u.click(boton('Listo ›')!)
    await u.click(screen.getByTestId(`sumar-${id}`))
    for (const t of ['1', 'coma', '5']) await u.click(boton(t)!)
    expect(screen.getByTestId('suma-vista').textContent).toContain(fraccion ? '3 ½' : '= 3,5')
    await u.click(boton('Listo ›')!)
    expect(screen.getByTestId(`valor-${id}`).textContent).toContain(visto)
    await u.click(screen.getByTestId('guardar-seguir'))
    if (boton('Todavía no terminé: guardar a medias')) await u.click(boton('Todavía no terminé: guardar a medias')!)
    expect(enviados[0].envio.lineas).toEqual([expect.objectContaining({ producto_id: id, cantidad: 3.5, fraccion })])
  })

  it('«+ Sumar» en peso da el total como número; en botella, como hoy', () => {
    const a = { ...VACIO, cantidad: 2 }, b = { ...VACIO, cantidad: 1.5 }
    expect(sumarValores(a, b, false)).toMatchObject({ cantidad: 3.5, cerradas: null, fraccion: null })
    expect(sumarValores(a, b)).toMatchObject({ cantidad: 3.5, cerradas: 3, fraccion: 0.5 })
  })
})
