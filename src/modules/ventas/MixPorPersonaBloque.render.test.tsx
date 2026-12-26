// @vitest-environment happy-dom
//
// «Productos → Mix por persona» (A-001) en el DOM. Datos FICTICIOS. Lo que se prueba:
//   · N1 por clase con su base de comparación, N2 y N3 a la vista, y la base rotulada («sobre el X % de las mesas»).
//   · Mañana pone mediodía primero; las incluidas salen como «+ N incluidas».
//   · Cobertura baja (< 80 %): aviso y gris. Sin mesas: el bloque lo dice (local sin PoS).
//   · Noche: sin menú mediodía vendido la fila no sale (antes «0,00» y «−100 %»); con alguno real, sus unidades y «—».
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
const H = vi.hoisted(() => ({ mix: vi.fn() }))
vi.mock('../../shared/api/ventasMix', async orig => ({ ...(await orig<typeof import('../../shared/api/ventasMix')>()), getVentasMix: (...a: unknown[]) => H.mix(...a) }))

import { pantallaDe } from './barraVentas.testutil'
import MixPorPersonaBloque from './MixPorPersonaBloque'
import { calcularPeriodo } from './periodos'
import { parsearVentasMix } from '../../shared/api/ventasMix'

afterEach(() => { cleanup(); H.mix.mockReset() })

const grupo = (turno: string, tamano: string, principal: boolean, mesas: number, personas: number, u: Record<string, number>, i: Record<string, number> = {}) => ({
  turno, tamano, principal, mesas, personas, tapa: 0, roll: 0, nigiri_sashimi: 0, combo: 0, plato: 0, mediodia: 0, postre: 0,
  i_tapa: 0, i_roll: 0, i_nigiri_sashimi: 0, i_combo: 0, i_plato: 0, i_mediodia: 0, i_postre: 0, ...u, ...i,
})
const turno = (t: string, mesas: number, conPax: number, personas: number, conTapa: number) => ({
  turno: t, mesas, mesas_con_pax: conPax, personas, mesas_con_tapa: conTapa, sin_pax: mesas - conPax, sin_pax_sin_pedido: 1,
  fuera_duenos: 1, fuera_regalia: 0, fuera_menu: 0, inferidas: 0, u_tapa: 0, u_comida: 0, neta_tapa_cts: 0, neta_comida_cts: 0,
})
const RPC_CRUDO = { turnos: [turno('mañana', 20, 18, 40, 5), turno('noche', 60, 56, 120, 30)], saloneros: [], cuadre: {} }
const RPC = parsearVentasMix({
  turnos: [turno('mañana', 20, 18, 40, 5), turno('noche', 60, 56, 120, 30)],
  grupos: [
    grupo('mañana', '2', true, 18, 40, { mediodia: 30, tapa: 4 }),
    grupo('noche', '3-4', true, 56, 120, { tapa: 60, roll: 90, combo: 10 }, { i_tapa: 3 }),
  ],
  saloneros: [], cuadre: {},
})
const BASE = parsearVentasMix({
  turnos: [turno('noche', 60, 56, 120, 30)],
  grupos: [grupo('noche', '3-4', true, 56, 160, { tapa: 40 })],
  saloneros: [], cuadre: {},
})
const periodo = calcularPeriodo({ tipo: 'mes', ancla: '2026-11-19', dia: '2026-11-17' })

describe('«Mix por persona»', () => {
  it('N1 por clase sobre las mesas con personas, N2 y N3, y el cambio contra la base', async () => {
    H.mix.mockImplementation(async (_l: string, d: string) => (d === periodo.desde ? RPC : BASE))
    render(<MixPorPersonaBloque local="santa-teresa" periodo={periodo} bases={['anteriorEquivalente']} />)
    await screen.findByTestId('mix-bajada')
    expect(document.querySelector('[data-cifra="cobertura"]')!.textContent).toContain('92,5 %')       // 74 de 80
    expect(document.querySelector('[data-cifra="mesas-con-tapa"]')!.textContent).toContain('43,8 %')  // 35 de 80
    const tapa = document.querySelector('tr[data-clase="tapa"]')!
    expect(tapa.textContent).toContain('0,40')                 // 64 tapas ÷ 160 personas
    expect(tapa.textContent).toContain('+ 3 incluidas')
    expect(tapa.textContent).toContain('▲ +60,0 %')            // base: 40 ÷ 160 = 0,25
    expect(document.body.textContent).toContain('Sobre el 92,5 % de las mesas de salón')
    expect(H.mix).toHaveBeenCalledTimes(2)
  })
  it('en el celular, una lista: por persona a la vista; contra cada base y unidades, al tocar', async () => {
    pantallaDe(390)
    try {
      H.mix.mockImplementation(async (_l: string, d: string) => (d === periodo.desde ? RPC : BASE))
      render(<MixPorPersonaBloque local="santa-teresa" periodo={periodo} bases={['anteriorEquivalente']} />)
      const li = (await screen.findByRole('list', { name: 'Mix por persona' })).querySelector('li[data-clase="tapa"]')!
      expect(li.querySelector('.v')!.textContent).toBe('0,40Por persona')
      expect(li.querySelector('.t .corto')!.textContent).toBe('▲ +60,0 % anterior')
      fireEvent.click(li.querySelector('button')!)
      const datos = [...li.querySelectorAll('dl > div')].map(d => d.textContent)
      expect(datos[0]).toMatch(/^vs .+\(.+\)▲ \+60,0 %antes 0,25$/)
      expect(datos[1]).toBe('Unidades64+ 3 incluidas')
    } finally { cleanup(); pantallaDe(1024) }
  })
  it('mig 263: fila «Postres» con por persona, comparación y unidades', async () => {
    const conPostre = parsearVentasMix({ ...RPC_CRUDO, grupos: [grupo('noche', '3-4', true, 56, 120, { tapa: 60, postre: 12 }, { i_postre: 2 })] })
    const basePostre = parsearVentasMix({ ...RPC_CRUDO, grupos: [grupo('noche', '3-4', true, 56, 120, { postre: 6 })] })
    H.mix.mockImplementation(async (_l: string, d: string) => (d === periodo.desde ? conPostre : basePostre))
    render(<MixPorPersonaBloque local="santa-teresa" periodo={periodo} bases={['anteriorEquivalente']} />)
    await screen.findByTestId('mix-bajada')
    const fila = document.querySelector('tr[data-clase="postre"]')!
    expect(fila.children[0].textContent).toBe('Postres')
    expect(fila.textContent).toContain('0,10')               // 12 ÷ 120
    expect(fila.textContent).toContain('▲ +100,0 %')         // base 6 ÷ 120 = 0,05
    expect(fila.textContent).toContain('+ 2 incluidas')
    expect([...document.querySelectorAll('table[aria-label="Mix por tamaño de mesa"] thead th')].map(th => th.textContent)).toContain('Postres')
  })
  it('Mañana: mediodía primero, solo las mesas de la caja de la mañana', async () => {
    H.mix.mockResolvedValue(RPC)
    render(<MixPorPersonaBloque local="santa-teresa" periodo={periodo} bases={[]} />)
    await screen.findByTestId('mix-bajada')
    fireEvent.click(screen.getByRole('button', { name: 'Mañana' }))
    await waitFor(() => expect(document.querySelector('table[aria-label="Mix por persona"] tbody tr')!.getAttribute('data-clase')).toBe('mediodia'))
    expect(document.querySelector('tr[data-clase="mediodia"]')!.textContent).toContain('0,75')   // 30 ÷ 40
  })
  it('cobertura baja: aviso; sin mesas: lo dice', async () => {
    const baja = { ...RPC, turnos: RPC.turnos.map(t => ({ ...t, mesasConPax: Math.floor(t.mesas / 2) })) }
    H.mix.mockResolvedValue(baja)
    render(<MixPorPersonaBloque local="santa-teresa" periodo={periodo} bases={[]} />)
    expect(await screen.findByText(/«por persona» va en gris/)).toBeTruthy()
    cleanup()
    H.mix.mockResolvedValue(parsearVentasMix({ turnos: [], grupos: [], saloneros: [], cuadre: {} }))
    render(<MixPorPersonaBloque local="nosara" periodo={periodo} bases={[]} />)
    expect(await screen.findByTestId('mix-vacio')).toBeTruthy()
  })
})

// Base con algún menú mediodía cobrado en una caja de noche: con eso salía «−100 %» en «Noche».
const BASE_CON_MEDIODIA = parsearVentasMix({
  turnos: [turno('mañana', 20, 18, 40, 5), turno('noche', 60, 56, 120, 30)],
  grupos: [grupo('mañana', '2', true, 18, 40, { mediodia: 30 }), grupo('noche', '3-4', true, 56, 120, { tapa: 40, mediodia: 4 })],
  saloneros: [], cuadre: {},
})
const filasMix = () => [...document.querySelectorAll('table[aria-label="Mix por persona"] tbody tr')].map(tr => tr.getAttribute('data-clase'))
const encabezadosTamano = () => [...document.querySelectorAll('table[aria-label="Mix por tamaño de mesa"] thead th')].map(th => th.textContent)

describe('«Mix por persona» · Noche sin «Menú mediodía» fantasma', () => {
  it('Noche sin mediodía vendido: la fila no sale (ni en el detalle por mesa) y no hay «−100 %»; Todo la sigue mostrando', async () => {
    H.mix.mockImplementation(async (_l: string, d: string) => (d === periodo.desde ? RPC : BASE_CON_MEDIODIA))
    render(<MixPorPersonaBloque local="santa-teresa" periodo={periodo} bases={['anteriorEquivalente']} />)
    await screen.findByTestId('mix-bajada')
    expect(filasMix()).toContain('mediodia')                                    // Todo: igual que antes
    fireEvent.click(screen.getByRole('button', { name: 'Noche' }))
    await waitFor(() => expect(filasMix()).not.toContain('mediodia'))
    expect(encabezadosTamano()).not.toContain('Menú mediodía')
    expect(document.querySelector('table[aria-label="Mix por persona"]')!.textContent).not.toContain('−100')
    expect(document.querySelectorAll('table[aria-label="Mix por tamaño de mesa"] tbody tr')[0].children).toHaveLength(encabezadosTamano().length)
    fireEvent.click(screen.getByRole('button', { name: 'Mañana' }))
    await waitFor(() => expect(filasMix()[0]).toBe('mediodia'))                // Mañana: igual que antes
  })
  it('Noche con algún mediodía real: la fila queda con sus unidades y «—», sin comparación', async () => {
    const conNoche = parsearVentasMix({
      turnos: [turno('noche', 60, 56, 120, 30)],
      grupos: [grupo('noche', '3-4', true, 56, 120, { tapa: 60, mediodia: 2 })],
      saloneros: [], cuadre: {},
    })
    H.mix.mockImplementation(async (_l: string, d: string) => (d === periodo.desde ? conNoche : BASE_CON_MEDIODIA))
    render(<MixPorPersonaBloque local="santa-teresa" periodo={periodo} bases={['anteriorEquivalente']} />)
    await screen.findByTestId('mix-bajada')
    fireEvent.click(screen.getByRole('button', { name: 'Noche' }))
    await waitFor(() => expect(filasMix()).toContain('mediodia'))
    const fila = document.querySelector('tr[data-clase="mediodia"]')!
    expect(fila.textContent).toContain('0,02')                                  // 2 ÷ 120
    expect(fila.querySelector('[data-sin-comparar]')!.textContent).toBe('—')
    expect(fila.textContent).not.toMatch(/[▲▼]/)
    expect(document.querySelector('tr[data-clase="tapa"]')!.textContent).toMatch(/▲/) // las demás siguen comparando
  })
})
