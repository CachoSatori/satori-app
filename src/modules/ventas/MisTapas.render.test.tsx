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
  it('sin mesas en el período lo dice, sin números inventados', async () => {
    render(<MisTapas nombre="Ana Ficticia" local="santa-teresa" desde="2026-11-01" hasta="2026-11-10" delServidor tapasPeriodo={tapas({ yo: null })} />)
    expect(await screen.findByText(/no tenés mesas de salón/)).toBeTruthy()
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
  it('con 200 días o más: una sola lectura del mix (sin «antes»)', async () => {
    H.nombres.mockResolvedValue({})
    H.mix.mockResolvedValue({ grupos: [], cuadre: {}, saloneros: [], turnos: [] })
    render(<MisTapas nombre="Ana Ficticia" local="nosara" desde="2026-01-01" hasta="2026-07-19" delServidor={false} />)
    expect(await screen.findByText(/no tenés mesas de salón/)).toBeTruthy()
    expect(H.mix.mock.calls).toEqual([['nosara', '2026-01-01', '2026-07-19']])
  })
})
