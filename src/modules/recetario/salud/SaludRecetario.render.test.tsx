// @vitest-environment happy-dom
// Recetario PR 7 · «Salud» en pantalla: grupos por la venta que destraban, sin los vacíos, sin enlaces a vistas que no
// existen y con el error dicho. Datos ficticios.
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { GRUPOS_LLENOS, saludCruda } from './saludFicticia.testutil'
import { parsearSalud } from './saludLogica'

const H = vi.hoisted(() => ({ orden: vi.fn(), salud: vi.fn(), contenido: vi.fn(), locales: vi.fn() }))
vi.mock('../../../shared/api/invConteo', () => ({ misLocales: () => H.locales() }))
vi.mock('../../../shared/api/invCompras', () => ({ guardarContenido: (...a: unknown[]) => H.contenido(...a) }))
vi.mock('../../../shared/api/recetarioVinculos', () => ({ leerSalud: (l: string) => H.salud(l) }))
vi.mock('../venta/LigarVenta', () => ({ default: ({ local, empezarEn }: { local: string; empezarEn: string }) => <div data-testid="ligar-venta">{local}:{empezarEn}</div> }))
vi.mock('./ordenTablet', () => ({ guardarOrden: (...a: unknown[]) => H.orden(...a) }))
import SaludRecetario from './SaludRecetario'

const ok = (g = {}, m = {}) => ({ ok: true, dato: parsearSalud(saludCruda(g, m)) })
async function abrir(vistas = ['salud', 'venta', 'publicar'], rol = 'owner') {
  const onIr = vi.fn()
  const r = render(<SaludRecetario vista="salud" rol={rol} usuario="u" vistas={vistas} onIr={onIr} />)
  await act(async () => {})
  return { onIr, ...r }
}
beforeEach(() => {
  for (const f of [H.orden, H.salud, H.contenido, H.locales]) f.mockReset()
  H.orden.mockResolvedValue(true)
  H.locales.mockResolvedValue({ ok: true, data: [{ id: 'local-ficticio', nombre: 'Local' }] })
})
afterEach(cleanup)

describe('Salud', () => {
  it('muestra los escalones y los grupos por la venta que destraban; el que está en cero no se dibuja', async () => {
    H.salud.mockResolvedValue(ok(GRUPOS_LLENOS, { con_decision: 0.81, con_ficha_publicada: 0.61, con_costo_confiable: 0.46 }))
    await abrir()
    expect(screen.getByTestId('escalones').textContent).toBe('con decisión 81 % › con ficha publicada 61 % › con costo confiable 46 %')
    expect(screen.getAllByTestId(/^grupo-/).map(x => x.dataset.testid)).toEqual(
      ['grupo-con_el_jefe', 'grupo-ingredientes', 'grupo-sin_decidir', 'grupo-datos', 'grupo-aprovechamiento', 'grupo-cambio_de_nombre'])
    expect(document.body.textContent).not.toMatch(/₡|colones/)
  })
  it('«Ingredientes» sin su vista: se ve la lista acá y nunca navega; cuando la vista existe, la abre', async () => {
    H.salud.mockResolvedValue(ok(GRUPOS_LLENOS))
    const a = await abrir()
    fireEvent.click(screen.getByRole('button', { name: 'Ver: Ingredientes sin producto' }))
    expect(screen.getByText('Ingrediente Uno')).toBeTruthy()
    expect(a.onIr).not.toHaveBeenCalled()
    cleanup()
    const b = await abrir(['salud', 'venta', 'publicar', 'ingredientes'])
    fireEvent.click(screen.getByRole('button', { name: 'Abrir: Ingredientes sin producto' }))
    expect(b.onIr).toHaveBeenCalledWith('ingredientes')
  })
  it('«Seguir con lo que más destraba» abre lo primero que se puede trabajar, no lo que espera al jefe', async () => {
    H.salud.mockResolvedValue(ok({ sin_decidir: GRUPOS_LLENOS.sin_decidir, fichas_con_el_jefe: GRUPOS_LLENOS.fichas_con_el_jefe }))
    const { onIr } = await abrir()
    fireEvent.click(screen.getByRole('button', { name: /Seguir con lo que más destraba/ }))
    expect(onIr).toHaveBeenCalledWith('venta')
  })
  it('un código que cambió de nombre abre directo «Ya decididos»', async () => {
    H.salud.mockResolvedValue(ok(GRUPOS_LLENOS))
    const { onIr, rerender } = await abrir()
    fireEvent.click(screen.getByRole('button', { name: /Abrir: Códigos que cambiaron/ }))
    rerender(<SaludRecetario vista="venta" rol="owner" usuario="u" vistas={['venta']} onIr={onIr} />)
    expect(screen.getByTestId('ligar-venta').textContent).toBe('local-ficticio:decididos')
  })
  it('«¿Cuánto trae?»: un número ilegible no se guarda; dos toques guardan una vez', async () => {
    H.salud.mockResolvedValue(ok(GRUPOS_LLENOS))
    H.contenido.mockResolvedValue({ ok: true, dato: {} })
    await abrir()
    fireEvent.click(screen.getByRole('button', { name: /Ver: Datos que faltan/ }))
    fireEvent.click(screen.getByRole('button', { name: '¿Cuánto trae?' }))
    fireEvent.change(screen.getByLabelText('Cuánto trae'), { target: { value: '1.500' } })
    fireEvent.click(screen.getByRole('button', { name: 'Listo' }))
    expect(screen.getByRole('alert').textContent).toContain('sin punto de miles')
    expect(H.contenido).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Cuánto trae'), { target: { value: '750' } })
    const b = screen.getByRole('button', { name: 'Listo' })
    act(() => { b.click(); b.click() })
    await waitFor(() => expect(H.salud).toHaveBeenCalledTimes(2))
    expect(H.contenido.mock.calls).toEqual([['p1', 'ml', 750, 'manual']])
  })
  it('sin permiso o sin señal: lo dice y deja reintentar; sin local, también', async () => {
    H.salud.mockResolvedValue({ ok: false, error: 'Solo gerencia de ese local.' })
    await abrir()
    expect(screen.getByRole('alert').textContent).toContain('Solo gerencia de ese local.')
    cleanup()
    H.locales.mockResolvedValue({ ok: true, data: [] })
    await abrir()
    expect(screen.getByRole('alert').textContent).toContain('no tiene un local asignado')
  })
})

describe('Safari y la barra del celular (números del CSS)', () => {
  const css = fs.readFileSync(path.join(__dirname, 'salud.css'), 'utf8')
  const shell = fs.readFileSync(path.join(__dirname, '../../../shared/layout/AppShell.css'), 'utf8')
  const capa = (t: string, c: string) => Number(new RegExp(`\\${c} \\{[^}]*z-index:\\s*(\\d+)`).exec(t)?.[1])
  it('nada alineado por la línea de base; la hoja va encima de la barra y el pie, arriba de ella', () => {
    for (const f of ['salud.css', 'SaludRecetario.tsx', '../venta/LigarVenta.tsx', '../venta/HojaDecidir.tsx']) {
      expect(fs.readFileSync(path.join(__dirname, f), 'utf8'), f).not.toMatch(/baseline/)
    }
    expect(capa(css, '.lig-hoja-fondo')).toBeGreaterThan(capa(shell, '.shell-barra'))
    expect(css).toMatch(/\.shell-contenido \.lig-pie \{ bottom: calc\(var\(--shell-barra-alto\)/)
  })
})

describe('el orden de la tablet del jefe', () => {
  it('al abrir, el dueño lo guarda con los mismos días de la venta que se ve; si no se pudo, lo dice', async () => {
    H.salud.mockResolvedValue(ok(GRUPOS_LLENOS))
    await abrir()
    expect(H.orden.mock.calls).toEqual([['local-ficticio', '2026-11-23', '2026-12-22']])
    expect(screen.queryByTestId('sin-orden')).toBeNull()
    cleanup()
    H.orden.mockResolvedValue(false)
    await abrir()
    expect(screen.getByTestId('sin-orden').textContent).toMatch(/sigue el de antes/)
  })
  it.each(['contador', 'manager'])('%s no lo intenta: la base solo se lo acepta al dueño', async rol => {
    H.salud.mockResolvedValue(ok(GRUPOS_LLENOS))
    await abrir(undefined, rol)
    expect(H.orden).not.toHaveBeenCalled()
  })
})
