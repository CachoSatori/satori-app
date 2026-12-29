// @vitest-environment happy-dom
// Recetario → «Costos» en pantalla, con la respuesta real de la función sobre datos ficticios (respuesta309.testutil.ts).
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { parsearCostos } from './costosLogica'
import { RESPUESTA_309 as R } from './respuesta309.testutil'

const H = vi.hoisted(() => ({ locales: ['santa-teresa'] as string[] | null, leer: vi.fn(), cerrar: vi.fn(), reabrir: vi.fn() }))
vi.mock('../../../shared/api/recetarioPublicar', () => ({ misLocales: async () => H.locales }))
vi.mock('../../../shared/api/recetarioCostos', () => ({ leerCostos: (...a: unknown[]) => H.leer(...a), cerrarDuda: (...a: unknown[]) => H.cerrar(...a), reabrirDuda: (...a: unknown[]) => H.reabrir(...a) }))
import CostosVista from './CostosVista'

const id = (cod: string) => R.lista.filas.find(f => f.codigo === cod)!.receta_id
const DETALLE: Record<string, unknown> = { [id('F01')]: R.f01, [id('G01')]: R.g01, [id('F06M')]: R.f06, [id('F14')]: R.f14, [id('H01')]: R.h01 }
beforeEach(() => {
  H.locales = ['santa-teresa']; H.leer.mockReset(); H.cerrar.mockReset(); H.reabrir.mockReset()
  H.leer.mockImplementation(async (_l: string, r?: string) => ({ ok: true, dato: parsearCostos(r ? DETALLE[r] : R.lista) }))
})
afterEach(cleanup)
const abrir = async (cod: string) => { fireEvent.click(await screen.findByTestId(`costo-${cod}`)); return screen.findByTestId('costo-detalle') }
const filas = () => within(screen.getByTestId('costos-lista')).getAllByTestId(/^costo-/).map(b => b.getAttribute('data-testid')!.slice(6))

describe('Costos', () => {
  it('sin la cobertura en la respuesta no dice 0 %', async () => {
    H.leer.mockResolvedValue({ ok: true, dato: parsearCostos({ ...R.lista, cobertura: undefined }) }); render(<CostosVista />)
    const c = (await screen.findByTestId('cobertura')).textContent; expect(c).toContain('Sin comprobar'); expect(c).not.toContain('0 % de la venta')
  })
  it('manda el local de la dirección, y el que se elige se avisa', async () => {
    H.locales = ['santa-teresa', 'nosara']; const onLocal = vi.fn(); render(<CostosVista localInicial="nosara" onLocal={onLocal} />)
    await screen.findByTestId('cobertura'); expect(H.leer).toHaveBeenLastCalledWith('nosara')
    fireEvent.click(screen.getByRole('button', { name: 'Santa Teresa' })); expect(onLocal).toHaveBeenCalledWith('santa-teresa'); await screen.findByTestId('cobertura')
  })
  it('la fila completa trae costo, % y margen; la incompleta «al menos» y nada más', async () => {
    render(<CostosVista />)
    const f01 = (await screen.findByTestId('costo-F01')).textContent!
    for (const t of ['₡6.500', '₡1.875', '29 %', '₡4.625', '▲ subió 7 %']) expect(f01).toContain(t)
    const g01 = screen.getByTestId('costo-G01').textContent!
    expect(g01).toContain('al menos ₡800')
    expect(g01).toContain('incompleto (falta 1)')

    expect(g01).toMatch(/% costo—margen—/)
    expect(screen.getByTestId('cobertura').textContent).toContain('de la venta tiene el costo completo')
    expect(screen.getByTestId('costo-F04').textContent).toContain('estimado')
  })
  it('el detalle dice qué subió, a cuántos platos toca, y «Verlos» los lista', async () => {
    render(<CostosVista />)
    const d = await abrir('F01')
    expect(d.textContent).toContain('▲ Subió 7 % en 30 días (+₡120 por plato)')
    expect(d.textContent).toContain('pasó de ₡7.000 por paquete a ₡8.000 por paquete (+₡120 por plato). Esa suba toca 9 platos.')
    fireEvent.click(within(d).getByText('Verlos'))
    expect(filas().sort()).toEqual(['F01', 'F06M', 'F08', 'F09', 'F14', 'G01', 'H01', 'H08', 'H13'])
    fireEvent.click(screen.getByText('Ver todos'))
    expect(filas()).toHaveLength(12)
  })
  it('si algo bajó, se dice: +₡300 por plato = +₡500 − ₡200', async () => {
    render(<CostosVista />)
    const t = (await abrir('F14')).textContent!
    expect(t).toContain('Subió 7 % en 30 días (+₡300 por plato)')
    expect(t).toContain('(+₡500 por plato)')
    expect(t).toContain('sin rinde escrito: se toma como una porción')
    expect(t).toContain('Y bajó «Ingrediente Ficticio IB 309» (−₡200 por plato).')
  })
  it('«Subieron» dice cuántos no se pueden comparar; sin ninguno para comparar, no dice «nada subió»', async () => {
    render(<CostosVista />)
    fireEvent.click(await screen.findByText('Subieron 4'))
    expect(screen.getByTestId('sin-comparar').textContent).toContain('5 de 12 no se pueden comparar')
    cleanup()
    const soloMalas = { ...R.lista, filas: R.lista.filas.filter(f => f.estado === 'incompleto') }
    H.leer.mockResolvedValue({ ok: true, dato: parsearCostos(soloMalas) })
    render(<CostosVista />)
    fireEvent.click(await screen.findByText('Subieron 0'))
    expect(screen.getByText(/Todavía no se puede saber si algo subió/)).toBeTruthy()
    expect(screen.queryByText(/nada subió/)).toBeNull()
  })
  it('un plato completo que no se puede comparar dice de qué no se sabe el costo; y qué deja incompleto un plato está escrito', async () => {
    const lista = { ...R.lista, filas: R.lista.filas.map(f => (f.codigo === 'F01' ? { ...f, subio: false, costo_antes: null, sin_antes: ['Ingrediente Z'] } : f)) }
    H.leer.mockImplementation(async (_l: string, r?: string) => ({ ok: true, dato: parsearCostos(r ? DETALLE[r] : lista) }))
    render(<CostosVista />)
    expect(within(await abrir('F01')).getByTestId('sin-antes').textContent).toContain('no se sabe cuánto costaba hace 30 días «Ingrediente Z»')
    expect(screen.getByTestId('cobertura').textContent).toContain('No está completo un plato con una duda del jefe')
  })
  it('una preparación se abre y muestra lo suyo, y la de adentro también', async () => {
    render(<CostosVista />)
    const d = await abrir('F01')
    // en el celular `.cos-nombre` ocupa toda la fila: en una línea del detalle empujaría la cantidad y el costo abajo
    await within(d).findByText('Ingrediente Ficticio I1 309')
    expect(d.querySelector('.cos-linea .cos-nombre')).toBeNull()
    fireEvent.click(within(d).getByText('↳ Ficha Ficticia P 309'))
    fireEvent.click(within(d).getByText('↳ Ficha Ficticia Q 309'))
    expect(d.textContent).toContain('su tanda cuesta ₡1.600 y rinde 500 g')
    expect(within(d).getByText('Ingrediente Ficticio I5 309')).toBeTruthy()
  })
  it('el incompleto dice qué falta; media porción de una ficha que rinde 8 lo explica', async () => {
    render(<CostosVista />)
    expect(within(await abrir('G01')).getByTestId('que-falta').textContent).toContain('falta decir con qué producto se hace «Ingrediente Ficticio I9 309»')
    await abrir('F06M')
    await waitFor(() => expect(screen.getByTestId('costo-detalle').textContent).toMatch(/0,5 porción · la ficha rinde 8 porci/))
  })
  it('las listas: incompletos y sin ligar', async () => {
    render(<CostosVista />)
    fireEvent.click(await screen.findByText('Incompletos 5'))
    expect(filas().sort()).toEqual(['G01', 'G06', 'H01', 'H08', 'H13'])
    fireEvent.click(screen.getByText('Fichas sin ligar 1'))
    expect(screen.getByTestId('costos-lista').textContent).toContain('₡35')
  })
  describe('una duda se cierra', () => {
    let cerrada = false
    beforeEach(() => {
      cerrada = false
      H.leer.mockImplementation(async (_l: string, r?: string) => ({ ok: true, dato: parsearCostos(cerrada ? (r ? R.h01_cerrada : R.lista_cerrada) : r ? DETALLE[r] : R.lista) }))
      H.cerrar.mockImplementation(async () => { cerrada = true; return { ok: true, dato: { resultado: 'cerrada', respuesta: 'no_lleva', por: 'Ficticio CO', en: '2026-12-23' } } })
      H.reabrir.mockImplementation(async () => { cerrada = false; return { ok: true, dato: true } })
    })
    it('«No lleva»: dos toques, una llamada; queda completo, abierto en «Incompletos», con quién la cerró, y se reabre', async () => {
      render(<CostosVista />)
      fireEvent.click(await screen.findByText('Incompletos 5'))
      const d = await abrir('H01'), b = within(d).getByText('No lleva')
      expect(within(d).getByText('Ya se agregó')).toBeTruthy()
      fireEvent.click(b); fireEvent.click(b)
      const x = parsearCostos(R.h01)!.filas[0].faltan[0]
      const cerradas = await screen.findByTestId('dudas-cerradas')
      expect(H.cerrar.mock.calls).toEqual([['p309a', x.id, x.clave, 'no_lleva']])
      expect(cerradas.textContent).toContain('No sé: «Ingrediente X» → «No lleva», Ficticio CO, 23-dic')
      expect(screen.queryByTestId('que-falta')).toBeNull()
      expect(screen.getByText('Incompletos 4')).toBeTruthy()
      expect(screen.getByTestId('costo-H01').textContent).not.toContain('incompleto')
      await waitFor(() => expect((within(cerradas).getByText('Reabrir') as HTMLButtonElement).disabled).toBe(false))
      fireEvent.click(within(cerradas).getByText('Reabrir'))
      expect(await screen.findByTestId('que-falta')).toBeTruthy()
      expect(H.reabrir).toHaveBeenCalledWith('p309a', R.h01_cerrada.fichas[0].cerradas[0].cierre)
    })
    it('si otro la cerró antes, lo dice y no se pisa; si no llega la respuesta, lo dice y vuelve a leer', async () => {
      H.cerrar.mockImplementationOnce(async () => { cerrada = true; return { ok: true, dato: { resultado: 'ya_contestada', respuesta: 'no_lleva', por: 'Ficticio OW', en: '2026-12-23' } } })
      render(<CostosVista />)
      fireEvent.click(within(await abrir('H01')).getByText('Ya se agregó'))
      expect((await screen.findByRole('alert')).textContent).toContain('Otra persona ya la había cerrado: «No lleva», Ficticio OW, 23-dic')
      cleanup(); cerrada = false
      H.cerrar.mockResolvedValueOnce({ ok: false, error: 'No llegó la respuesta', red: true })
      render(<CostosVista />)
      const d = await abrir('H01'), antes = H.leer.mock.calls.length
      fireEvent.click(within(d).getByText('No lleva'))
      expect((await screen.findByRole('alert')).textContent).toContain('No llegó la respuesta')
      await waitFor(() => expect(H.leer.mock.calls.length).toBe(antes + 2))
      expect(screen.getByTestId('que-falta')).toBeTruthy()
    })
    it('el manager la ve y no tiene botones', async () => {
      H.leer.mockImplementation(async (_l: string, r?: string) => ({ ok: true, dato: parsearCostos({ ...(r ? R.h08_manager : R.lista), cierra_dudas: false }) }))
      render(<CostosVista />)
      const d = await abrir('H08')
      expect(within(d).getByTestId('que-falta').textContent).toContain('Las dudas las cierran el dueño o el contador.')
      expect(within(d).queryByText('No lleva')).toBeNull()
    })
  })
  it('si falla, lo dice y deja reintentar; sin local asignado, también', async () => {
    H.leer.mockResolvedValueOnce({ ok: false, error: 'Sin señal: probá de nuevo cuando vuelva.', red: true })
    render(<CostosVista />)
    fireEvent.click(await screen.findByText('Reintentar'))
    expect(await screen.findByTestId('costo-F01')).toBeTruthy()
    cleanup(); H.locales = []
    render(<CostosVista />)
    expect(await screen.findByText(/no tiene un local asignado/)).toBeTruthy()
  })
  it('CSS: nada de alinear por línea de base ni columnas «auto» (Safari corta los montos, #644)', () => {
    const css = fs.readFileSync(path.join(__dirname, 'costos.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).not.toMatch(/baseline/)
    for (const m of css.matchAll(/grid-template-columns:([^;]+);/g)) expect(m[1]).not.toMatch(/\bauto\b|max-content|(?<!, )1fr/)
  })
})
