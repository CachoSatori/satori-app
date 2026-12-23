// @vitest-environment happy-dom
// Recetario → «Fichas» en pantalla, por rol. Datos ficticios. La lectura (getFichas) se reemplaza por fichas armadas con
// la misma lógica que usa la app.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { armarFichas, type Entrada } from './fichasLogica'

const H = vi.hoisted(() => ({ entrada: null as unknown as Entrada }))
vi.mock('../../../shared/api/recetarioFichas', () => ({
  puedeVerOrigen: (rol: string) => rol === 'owner' || rol === 'contador',
  getFichas: async (rol: string) => ({ ok: true, dato: armarFichas({ ...H.entrada, importacion: rol === 'manager' ? null : H.entrada.importacion }) }),
}))

import FichasVista from './FichasVista'

H.entrada = {
  recetas: [
    { id: 'a', nombre: 'Plato A', area: 'cocina', tipo: 'plato', activa: true, id_origen: 'drive-ficticio-a', categoria: null },
    { id: 'p', nombre: 'Preparación P', area: 'cocina', tipo: 'preparacion', activa: true, id_origen: 'ref:cocina:p', categoria: null },
    { id: 't', nombre: 'Trago T', area: 'barra', tipo: 'plato', activa: true, id_origen: 'drive-ficticio-t', categoria: null },
  ],
  versiones: [
    { id: 'v-a', receta_id: 'a', location_id: null, numero: null, estado: 'borrador', vigente_desde: null, rinde_cantidad: 1, rinde_unidad: 'porcion',
      porcion_texto: null, pasos: [{ texto: 'Primer paso' }], alergenos: null, actualizado_en: '2026-12-11T12:00:00Z' },
    { id: 'v-t', receta_id: 't', location_id: null, numero: null, estado: 'borrador', vigente_desde: null, rinde_cantidad: 1, rinde_unidad: 'porcion',
      porcion_texto: null, pasos: [], alergenos: null, actualizado_en: '2026-12-11T12:00:00Z' },
  ],
  lineas: [
    { version_id: 'v-a', orden: 0, insumo_id: 'i1', subreceta_id: null, cantidad: 120, unidad: 'g', nota: null },
    { version_id: 'v-a', orden: 2, insumo_id: null, subreceta_id: 'p', cantidad: 40, unidad: 'g', nota: null },
    { version_id: 'v-t', orden: 0, insumo_id: 'i2', subreceta_id: null, cantidad: 30, unidad: 'ml', nota: null },
  ],
  insumos: [{ id: 'i1', nombre: 'Ingrediente uno', unidad_base: 'g' }, { id: 'i2', nombre: 'Ingrediente dos', unidad_base: 'ml' }],
  importacion: [
    { receta_id: 'a', referida: false, estado: 'por_completar', resultado: 'creada', corrida_id: 3, actualizado_en: '2026-12-11T12:00:00Z',
      version_id: 'v-a', carpeta: 'incompletas', estado_fuente: 'Incompleta',
      lineas_origen: [{ orden: 0, texto: 'uno', valida: true }, { orden: 1, texto: '2 cdas colmadas', cantidad: 2, unidad: null, valida: false },
                      { orden: 2, texto: 'salsa', valida: true }],
      dudas: [{ tipo: 'unidad_desconocida', linea: 1, detalle: 'unidad vacía' }] },
    { receta_id: 't', referida: false, estado: 'por_completar', resultado: 'creada', corrida_id: 3, actualizado_en: '2026-12-11T12:00:00Z',
      version_id: 'v-t', carpeta: 'incompletas', estado_fuente: 'Incompleta', lineas_origen: [{ orden: 0, texto: 'dos', valida: true }], dudas: [] },
  ],
}

afterEach(cleanup)

describe('Recetario → Fichas', () => {
  for (const rol of ['owner', 'contador']) {
    it(`${rol}: conteos, estado por ficha y las líneas que no entraron`, async () => {
      render(<FichasVista rol={rol} />)
      expect((await screen.findByTestId('cnt-total')).textContent).toBe('3')
      expect(screen.getByTestId('cnt-borrador').textContent).toBe('2')
      expect(screen.getByTestId('cnt-sin-escribir').textContent).toBe('1')
      expect(screen.getByTestId('cnt-afuera').textContent).toBe('1')
      const a = screen.getByTestId('ficha-a')
      expect(within(a).getByTestId('ficha-estado').textContent).toContain('falta 1 línea')
      expect(within(screen.getByTestId('ficha-t')).getByTestId('ficha-estado').textContent).toContain('entraron todas')
      fireEvent.click(a)
      const det = screen.getByTestId('ficha-detalle')
      expect(det.textContent).toContain('Ingrediente uno')
      expect(det.textContent).toContain('Preparación P · sin escribir')
      expect(within(det).getByTestId('ficha-afuera').textContent).toContain('«2 cdas colmadas»')
      expect(within(det).getByTestId('ficha-origen').textContent).toContain('carpeta «Incompletas»')
      expect(det.textContent).not.toMatch(/₡|costo|precio/i)
    })
  }

  it('manager: ve fichas y líneas del borrador; lo que no entró, no (y nunca «entraron todas»)', async () => {
    render(<FichasVista rol="manager" />)
    expect((await screen.findByTestId('cnt-total')).textContent).toBe('3')
    expect(screen.queryByTestId('cnt-afuera')).toBeNull()
    expect(screen.getByTestId('cnt-afuera-oculto')).toBeTruthy()
    expect(screen.getByTestId('fichas-lista').textContent).not.toContain('entraron todas')
    fireEvent.click(screen.getByTestId('ficha-a'))
    expect(screen.getByTestId('ficha-detalle').textContent).toContain('Ingrediente uno')
    expect(screen.queryByTestId('ficha-afuera')).toBeNull()
    expect(screen.queryByRole('button', { name: /Con líneas afuera/ })).toBeNull()
  })

  it('alérgenos: publicada sin confirmar lo dice en la lista y adentro; confirmada, no; sin leer, falta confirmar', async () => {
    const base = H.entrada
    const f = { nombre: 'x', activa: true, enTexto: [], publicada: true, contiene: [], preparaciones: 0, dudas: false }
    H.entrada = { ...base,
      versiones: base.versiones.map(v => ({ ...v, estado: 'publicada', numero: 1, vigente_desde: '2026-12-20T12:00:00Z', alergenos: [] })),
      alergenos: new Map([['a', { ...f, confirmada: false, faltan: 1 }], ['t', { ...f, confirmada: true, faltan: 0 }]]) }
    render(<FichasVista rol="owner" />)
    await screen.findByTestId('cnt-total')
    expect(within(screen.getByTestId('ficha-a')).getByTestId('ficha-alergenos-falta').textContent).toContain('falta confirmar')
    expect(within(screen.getByTestId('ficha-t')).queryByTestId('ficha-alergenos-falta')).toBeNull()
    fireEvent.click(screen.getByTestId('ficha-a'))
    expect(screen.getByTestId('ficha-alergenos').textContent).toBe('Alérgenos: falta confirmar (1 ingrediente sin confirmar)')
    fireEvent.click(screen.getByTestId('ficha-t'))
    expect(screen.getByTestId('ficha-alergenos').textContent).toContain('ninguno de los 14')
    cleanup()
    H.entrada = { ...H.entrada, alergenos: null }
    render(<FichasVista rol="owner" />)
    await screen.findByTestId('cnt-total')
    expect(screen.getAllByTestId('ficha-alergenos-falta')).toHaveLength(2)
    H.entrada = base
  })

  it('filtros: «Sin escribir» deja solo la preparación; «Barra», solo el trago', async () => {
    render(<FichasVista rol="owner" />)
    await screen.findByTestId('cnt-total')
    fireEvent.click(screen.getByRole('button', { name: /^Sin escribir/ }))
    expect(screen.getByTestId('fichas-lista').textContent).toContain('Preparación P')
    expect(screen.getByTestId('fichas-lista').textContent).not.toContain('Plato A')
    fireEvent.click(screen.getByRole('button', { name: /^Todas 3/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Barra' }))
    expect(screen.getByTestId('fichas-lista').textContent).toContain('Trago T')
    expect(screen.getByTestId('fichas-lista').textContent).not.toContain('Plato A')
  })
})
