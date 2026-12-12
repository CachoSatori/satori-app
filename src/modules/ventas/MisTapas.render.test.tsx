// @vitest-environment happy-dom
//
// Mi Rendimiento · «Mis tapas» (A-001). Datos FICTICIOS. Lo que se prueba (criterio 4 del lado de la pantalla):
//   · Personal: muestra lo suyo y el período anterior (`antes`, de la MISMA lectura de Mi Rendimiento); con 4 o más
//     personas, el promedio del equipo; con menos, el local. No pide nada: ni pos_ventas_mix ni una segunda lectura.
//   · Gerencia / «Ver como»: sale de pos_ventas_mix del local ELEGIDO (nunca uno fijo), por el nombre de ventas; sin
//     K, el local. Sin local, no lee y lo dice. Con 200 días o más, sin «antes» (una sola lectura).
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import type { TapasEquipo } from '../../shared/api/rendimientoEquipo'

vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
const H = vi.hoisted(() => ({ mix: vi.fn(), nombres: vi.fn(), equipo: vi.fn() }))
vi.mock('./useEquipoAgregado', () => ({ useEquipoAgregado: (...a: unknown[]) => { H.equipo(...a); return { cargando: false, datos: null } } }))
vi.mock('../../shared/api/rendimientoEquipo', async orig => ({ ...(await orig<typeof import('../../shared/api/rendimientoEquipo')>()), getEquipoAgregado: (...a: unknown[]) => H.equipo(...a) }))
vi.mock('../../shared/api/ventasMix', async orig => ({ ...(await orig<typeof import('../../shared/api/ventasMix')>()), getVentasMix: (...a: unknown[]) => H.mix(...a) }))
vi.mock('../../shared/api/posNdf', async orig => ({ ...(await orig<typeof import('../../shared/api/posNdf')>()), getSaloneroNombres: (...a: unknown[]) => H.nombres(...a) }))

import MisTapas from './MisTapas'
import { periodoAnterior } from './mixPorPersona'

afterEach(() => { cleanup(); H.mix.mockReset(); H.nombres.mockReset(); H.equipo.mockReset() })

const tapas = (extra: Partial<TapasEquipo>): TapasEquipo => ({
  k_min: 4, yo: { mesas: 40, n5: 2.5, n6: 12.3, n7: 45 }, local: { n5: 3, n6: 15, n7: 50 }, equipo: null, motivo: 'grupo_chico', ...extra,
})

describe('periodoAnterior', () => {
  it('el mismo largo, pegado antes', () => {
    expect(periodoAnterior('2026-11-01', '2026-11-10')).toEqual({ desde: '2026-10-22', hasta: '2026-10-31' })
    expect(periodoAnterior('2026-11-17', '2026-11-17')).toEqual({ desde: '2026-11-16', hasta: '2026-11-16' })
  })
})

describe('«Mis tapas» · personal', () => {
  it('con menos de 4 personas: lo mío, antes y el local; nada del equipo y ninguna lectura más (P2)', async () => {
    render(<MisTapas nombre="Ana Ficticia" local="santa-teresa" desde="2026-11-01" hasta="2026-11-10" delServidor
      tapasPeriodo={tapas({ antes: { mesas: 35, n5: 2, n6: 10, n7: 40 } })} />)
    const n5 = await screen.findByText('Tapas cada 10 productos')
    const caja = n5.closest('[data-tapa="n5"]')!
    expect(caja.textContent).toContain('2,5')
    expect(caja.textContent).toContain('Antes: 2,0')
    expect(caja.querySelector('[data-ref]')!.getAttribute('data-ref')).toBe('local')
    expect(document.body.textContent).not.toContain('Promedio del equipo')
    expect(H.mix).not.toHaveBeenCalled()
    expect(H.equipo).not.toHaveBeenCalled()
    expect(H.nombres).not.toHaveBeenCalled()
  })
  it('con 4 o más: el promedio del equipo', async () => {
    const eq = { de: 6, promedio: { n5: 3.4, n6: 16, n7: 55 }, mediana: { n5: 3, n6: 15, n7: 50 } }
    render(<MisTapas nombre="Ana Ficticia" local="santa-teresa" desde="2026-11-01" hasta="2026-11-10" delServidor tapasPeriodo={tapas({ equipo: eq, motivo: null })} />)
    const caja = (await screen.findByText('Tapas cada 10 productos')).closest('[data-tapa="n5"]')!
    expect(caja.querySelector('[data-ref]')!.textContent).toBe('Promedio del equipo: 3,4')
  })
  it('mientras Mi Rendimiento lee: «Cargando…»', () => {
    render(<MisTapas nombre="Ana Ficticia" local="santa-teresa" desde="2026-11-01" hasta="2026-11-10" delServidor cargando />)
    expect(screen.getByRole('status').textContent).toBe('Cargando…')
  })
  it('si la lectura falló (terminó sin datos): aviso de error, no «Cargando…» para siempre (M3-bis)', () => {
    render(<MisTapas nombre="Ana Ficticia" local="santa-teresa" desde="2026-11-01" hasta="2026-11-10" delServidor cargando={false} tapasPeriodo={null} />)
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByRole('alert').textContent).toMatch(/No se pudieron leer las tapas/)
  })
  it('respuesta «sin_ventas»: estado vacío, ni error ni «Cargando…» (M3-bis)', () => {
    render(<MisTapas nombre="Ana Ficticia" local="santa-teresa" desde="2026-11-01" hasta="2026-11-10" delServidor sinVentas />)
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(document.querySelector('[data-aviso="vacio"]')!.textContent).toBe('En este período no tenés ventas registradas.')
  })
  it('período de más de 401 días: lo dice (M3)', () => {
    render(<MisTapas nombre="Ana Ficticia" local="santa-teresa" desde="2025-01-01" hasta="2026-02-06" delServidor cargando={false} />)
    expect(document.querySelector('[data-aviso="rango"]')!.textContent).toMatch(/pasa de 401 días/)
  })
  it('sin mesas en el período lo dice, sin números inventados', async () => {
    render(<MisTapas nombre="Ana Ficticia" local="santa-teresa" desde="2026-11-01" hasta="2026-11-10" delServidor tapasPeriodo={tapas({ yo: null })} />)
    expect(await screen.findByText(/no tenés mesas de salón/)).toBeTruthy()
  })
})

// Mig 263: postres (N8 postres cada 10 productos, N9 mesas con postre), con la MISMA regla que las tapas.
describe('«Mis tapas y postres» · postres (mig 263)', () => {
  it('título nuevo; N8 y N9 míos, con «antes» y el promedio del equipo (4 o más)', async () => {
    const eq = { de: 5, promedio: { n5: 3.4, n6: 16, n7: 55, n8: 0.6, n9: 12.5 }, mediana: { n5: 3, n6: 15, n7: 50, n8: 0.5, n9: 10 } }
    render(<MisTapas nombre="Ana Ficticia" local="santa-teresa" desde="2026-11-01" hasta="2026-11-10" delServidor
      tapasPeriodo={tapas({ yo: { mesas: 40, n5: 2.5, n6: 12.3, n7: 45, n8: 0.25, n9: 7.5 }, antes: { mesas: 35, n5: 2, n6: 10, n7: 40, n8: 0.5, n9: 10 },
        equipo: eq, motivo: null })} />)
    expect(document.querySelector('.mr-card-title')!.textContent).toBe('Mis tapas y postres')
    const n8 = (await screen.findByText('Postres cada 10 productos')).closest('[data-tapa="n8"]')!
    expect(n8.textContent).toContain('0,3')                 // 0,25 con un decimal (como N5)
    expect(n8.textContent).toContain('Antes: 0,5')
    expect(n8.querySelector('[data-ref]')!.textContent).toBe('Promedio del equipo: 0,6')
    const n9 = screen.getByText('Mesas con postre').closest('[data-tapa="n9"]')!
    expect(n9.textContent).toContain('7,5 %')
    expect(n9.textContent).toContain('Antes: 10,0 %')
    expect(n9.querySelector('[data-ref]')!.textContent).toBe('Promedio del equipo: 12,5 %')
  })
  it('con menos de 4: el local, nunca el equipo', async () => {
    render(<MisTapas nombre="Ana Ficticia" local="santa-teresa" desde="2026-11-01" hasta="2026-11-10" delServidor
      tapasPeriodo={tapas({ yo: { mesas: 40, n5: 2.5, n6: 12.3, n7: 45, n8: 0.25, n9: 7.5 }, local: { n5: 3, n6: 15, n7: 50, n8: 0.4, n9: 9 } })} />)
    const n8 = (await screen.findByText('Postres cada 10 productos')).closest('[data-tapa="n8"]')!
    expect(n8.querySelector('[data-ref]')!.textContent).toBe('El local: 0,4')
    expect(document.body.textContent).not.toContain('Promedio del equipo')
  })
  it('base sin la 263 (sin N8/N9): «—», no un cero inventado', async () => {
    render(<MisTapas nombre="Ana Ficticia" local="santa-teresa" desde="2026-11-01" hasta="2026-11-10" delServidor tapasPeriodo={tapas({})} />)
    const n8 = (await screen.findByText('Postres cada 10 productos')).closest('[data-tapa="n8"]')!
    expect(n8.querySelector('.vt-kpi-val')!.textContent).toBe('—')
  })
  it('gerencia: N8/N9 de la persona elegida desde pos_ventas_mix', async () => {
    H.nombres.mockResolvedValue({ '971': 'Ana Ficticia' })
    H.mix.mockResolvedValue({ grupos: [], cuadre: {}, turnos: [], saloneros: [{ login: '971', diaCR: '2026-11-05', mesas: 40, mesasConTapa: 20,
      uTapa: 30, uComida: 100, netaTapaCts: 1, netaComidaCts: 10, mesasConPostre: 10, uPostre: 5 }] })
    render(<MisTapas nombre="Ana Ficticia" local="nosara" desde="2026-11-01" hasta="2026-11-10" delServidor={false} />)
    const n8 = (await screen.findByText('Postres cada 10 productos')).closest('[data-tapa="n8"]')!
    expect(n8.querySelector('.vt-kpi-val')!.textContent).toBe('0,5')
    expect(screen.getByText('Mesas con postre').closest('[data-tapa="n9"]')!.querySelector('.vt-kpi-val')!.textContent).toBe('25,0 %')
  })
})

describe('«Mis tapas» · gerencia y «Ver como»', () => {
  it('lee pos_ventas_mix y elige a la persona por su nombre de ventas; con menos de 4, el local', async () => {
    H.nombres.mockResolvedValue({ '971': 'Ana Ficticia', '972': 'Beto Ficticio' })
    const fila = (login: string, uTapa: number) => ({ login, diaCR: '2026-11-05', mesas: 40, mesasConTapa: 20, uTapa, uComida: 100, netaTapaCts: 1, netaComidaCts: 10 })
    H.mix.mockResolvedValue({ grupos: [], cuadre: {}, saloneros: [fila('971', 30), fila('972', 50)],
      turnos: [{ turno: 'noche', mesas: 80, mesasConPax: 70, personas: 150, mesasConTapa: 40, sinPax: 10, sinPaxSinPedido: 2,
        fueraDuenos: 0, fueraRegalia: 0, fueraMenu: 0, inferidas: 0, uTapa: 80, uComida: 200, netaTapaCts: 2, netaComidaCts: 20 }] })
    render(<MisTapas nombre="Ana Ficticia" local="nosara" desde="2026-11-01" hasta="2026-11-10" delServidor={false} />)
    const caja = (await screen.findByText('Tapas cada 10 productos')).closest('[data-tapa="n5"]')!
    expect(caja.textContent).toContain('3,0')
    expect(caja.querySelector('[data-ref]')!.textContent).toBe('El local: 4,0')
    // el local ELEGIDO en las tres lecturas; ninguna con el local por defecto
    expect(H.mix.mock.calls).toEqual([['nosara', '2026-11-01', '2026-11-10'], ['nosara', '2026-10-22', '2026-10-31']])
    expect(H.nombres.mock.calls).toEqual([['nosara']])
    expect(JSON.stringify([H.mix.mock.calls, H.nombres.mock.calls])).not.toContain('santa-teresa')
  })
  it('sin local elegido no lee nada y lo dice (multi-local: nada usa un local por defecto)', async () => {
    render(<MisTapas nombre="Ana Ficticia" local={null} desde="2026-11-01" hasta="2026-11-10" delServidor={false} />)
    expect(await screen.findByText(/no tiene local asignado/)).toBeTruthy()
    expect(H.mix).not.toHaveBeenCalled()
    expect(H.nombres).not.toHaveBeenCalled()
  })
  it('si la lectura falla: aviso de error, la tarjeta no desaparece (M3)', async () => {
    H.nombres.mockResolvedValue({})
    H.mix.mockRejectedValue(new Error('falla de red'))
    render(<MisTapas nombre="Ana Ficticia" local="nosara" desde="2026-11-01" hasta="2026-11-10" delServidor={false} />)
    expect((await screen.findByRole('alert')).textContent).toMatch(/No se pudieron leer las tapas/)
    expect(document.querySelector('[data-bloque="mis-tapas"]')).not.toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
  })
  it('período de más de 401 días: lo dice y no lee (M3)', () => {
    render(<MisTapas nombre="Ana Ficticia" local="nosara" desde="2025-01-01" hasta="2026-02-06" delServidor={false} />)
    expect(document.querySelector('[data-aviso="rango"]')!.textContent).toBe('El período pasa de 401 días: elegí uno más corto para ver las tapas y postres.')
    expect(H.mix).not.toHaveBeenCalled()
    expect(H.nombres).not.toHaveBeenCalled()
  })
  it('401 días justos todavía se leen', async () => {
    H.nombres.mockResolvedValue({})
    H.mix.mockResolvedValue({ grupos: [], cuadre: {}, saloneros: [], turnos: [] })
    render(<MisTapas nombre="Ana Ficticia" local="nosara" desde="2025-01-01" hasta="2026-02-05" delServidor={false} />)
    expect(await screen.findByText(/no tenés mesas de salón/)).toBeTruthy()
    expect(H.mix).toHaveBeenCalledTimes(1)
  })
  it('con 200 días o más: una sola lectura del mix (sin «antes»)', async () => {
    H.nombres.mockResolvedValue({})
    H.mix.mockResolvedValue({ grupos: [], cuadre: {}, saloneros: [], turnos: [] })
    render(<MisTapas nombre="Ana Ficticia" local="nosara" desde="2026-01-01" hasta="2026-07-19" delServidor={false} />)
    expect(await screen.findByText(/no tenés mesas de salón/)).toBeTruthy()
    expect(H.mix.mock.calls).toEqual([['nosara', '2026-01-01', '2026-07-19']])
  })
})
