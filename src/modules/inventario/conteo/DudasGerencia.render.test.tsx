// @vitest-environment happy-dom
// 314 · «Ver conteos» → dudas: qué se preguntó, qué contestó el jefe y qué quedó sin contestar. Solo lectura, sin plata. Datos ficticios.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
const H = vi.hoisted(() => ({ leer: vi.fn() }))
vi.mock('../../../shared/api/invDudas', () => ({ dudasLeer: H.leer }))
import { DudasGerencia } from './DudasGerencia'
import { parsearDudasGerencia } from './dudasLogica'

const base = { unidad: 'botella', lugar: null, fecha_a: '2026-12-21', entro: 0, compra_antes: null, para_motivo: null, causa: null, cantidad: null, otro_producto: null, contesto: null, contestada_en: null, resuelta_como: null, ahora: null, antes_dijo: 0, vista: true, estado: 'abierta' }
const DUDAS = [
  { ...base, id: 'd1', clase: 'subio', nombre: 'Cerveza B', habia: 43, quedo: 65, serie: [['2026-12-07', 44], ['2026-12-21', 43]], costo: 999, proveedor: 'Ficticio SA', causa: 'llego', contesto: 'Jefa Ficticia', contestada_en: '2026-12-28T19:52:00Z', estado: 'contestada' },
  { ...base, id: 'd2', clase: 'lugar_sin_numero', nombre: 'Sake A', lugar: 'Heladera', habia: 4, quedo: null, serie: null },
  { ...base, id: 'd3', clase: 'subio', nombre: 'Salsa de la casa', unidad: 'g', habia: 335, quedo: 605, serie: [['2026-12-21', 335]], para_motivo: 'nunca_comprado', vista: false },
  { ...base, id: 'd4', clase: 'subio', nombre: 'Tequila E', habia: 5.5, quedo: 6.5, serie: [['2026-12-21', 5.5]], compra_antes: { cantidad: 4, fecha: '2026-12-04' }, estado: 'resuelta', resuelta_como: 'reconteo', ahora: 5.5 },
]
const ver = (cerrado = false) => render(<DudasGerencia local="l" area="barra" fecha="2026-12-28" version={1} cerrado={cerrado} />)
afterEach(() => { cleanup(); H.leer.mockReset() })

describe('dudas en «Ver conteos»', () => {
  it('lista con la serie, las compras y la respuesta; sin un solo botón ni un colón', async () => {
    H.leer.mockResolvedValue({ ok: true, data: parsearDudasGerencia({ aplica: true, dudas: DUDAS }) })
    ver()
    const c = await screen.findByTestId('dudas-gerencia')
    expect(c.textContent).toContain('Dudas del conteo · 4 (sin contestar 1 · contestadas 1)')
    expect(screen.getByTestId('duda-g-d1').textContent).toBe('Cerveza B · subió · de 43 a 65 botellasConteos: 44 · 43 · 65 · Compras del período: ningunaJefe: «Llegó mercadería» · Jefa Ficticia · lun 28, 13:52')
    expect(screen.getByTestId('duda-g-d2').textContent).toBe('Sake A · sin número en Heladera · antes 4 botellasSin contestar.')
    expect(screen.getByTestId('duda-g-d3').textContent).toMatch(/Nunca se compró con este nombre/)
    expect(screen.getByTestId('duda-g-d4').textContent).toMatch(/Compra de antes: 4 el vie 4.*Se recontó: de 6,5 a 5,5\./)
    expect(c.querySelectorAll('button')).toHaveLength(0)
    expect(c.textContent).not.toMatch(/₡|999|Ficticio SA/)
  })
  it('lo que contestó antes de que la duda cambiara se lee; con el conteo cerrado, lo que no le salió al jefe ya no le va a salir', async () => {
    H.leer.mockResolvedValue({ ok: true, data: parsearDudasGerencia({ aplica: true, dudas: [
      { ...DUDAS[0], id: 'd5', causa: null, contesto: null, contestada_en: null, estado: 'abierta', para_motivo: 'mismo_dia', previa: { causa: 'llego', cantidad: null, otro_producto: null, contesto: 'Jefa Ficticia', en: '2026-12-28T19:52:00Z' } },
      { ...DUDAS[1], id: 'd6', vista: false }] }) })
    ver(true); expect((await screen.findByTestId('duda-g-d5')).textContent).toContain('Antes de que cambiara, el jefe había contestado: «Llegó mercadería» · Jefa Ficticia · lun 28, 13:52')
    expect(screen.getByTestId('duda-g-d6').textContent).toMatch(/No se le preguntó al jefe/)
  })
  it('sin dudas, o con una base sin la 314: nada; si falla, se dice', async () => {
    H.leer.mockResolvedValue({ ok: false, falta: true, error: 'x' }); const v = ver()
    await vi.waitFor(() => expect(H.leer).toHaveBeenCalled()); expect(v.container.textContent).toBe(''); cleanup()
    H.leer.mockResolvedValue({ ok: false, error: 'Sin señal.' }); ver()
    expect(await screen.findByText(/No se pudieron leer las dudas del conteo/)).toBeTruthy()
  })
})
