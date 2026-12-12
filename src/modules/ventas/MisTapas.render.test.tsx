// @vitest-environment happy-dom
//
// Mi Rendimiento · «Mis tapas» (A-001). Datos FICTICIOS. Lo que se prueba (criterio 4 del lado de la pantalla):
//   · Personal: muestra lo suyo y el período anterior; con 4 o más personas, el promedio del equipo; con menos, el local.
//     Nunca pide pos_ventas_mix (la lectura con logins es de gerencia).
//   · Gerencia / «Ver como»: sale de pos_ventas_mix, por el nombre de ventas; sin K, el local.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import type { TapasEquipo } from '../../shared/api/rendimientoEquipo'

vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
const H = vi.hoisted(() => ({ anterior: null as unknown, mix: vi.fn(), nombres: vi.fn() }))
vi.mock('./useEquipoAgregado', () => ({
  useEquipoAgregado: (activo: boolean) => ({ cargando: false, datos: activo ? H.anterior : null }),
}))
vi.mock('../../shared/api/ventasMix', async orig => ({ ...(await orig<typeof import('../../shared/api/ventasMix')>()), getVentasMix: (...a: unknown[]) => H.mix(...a) }))
vi.mock('../../shared/api/posNdf', async orig => ({ ...(await orig<typeof import('../../shared/api/posNdf')>()), getSaloneroNombres: () => H.nombres() }))

import MisTapas from './MisTapas'
import { periodoAnterior } from './mixPorPersona'

afterEach(() => { cleanup(); H.mix.mockReset(); H.nombres.mockReset(); H.anterior = null })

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
  it('con menos de 4 personas: lo mío, antes y el local; nada del equipo y ninguna lectura con logins', async () => {
    H.anterior = { tapas: tapas({ yo: { mesas: 35, n5: 2, n6: 10, n7: 40 } }) }
    render(<MisTapas nombre="Ana Ficticia" desde="2026-11-01" hasta="2026-11-10" delServidor tapasPeriodo={tapas({})} />)
    const n5 = await screen.findByText('Tapas cada 10 productos')
    const caja = n5.closest('[data-tapa="n5"]')!
    expect(caja.textContent).toContain('2,5')
    expect(caja.textContent).toContain('Antes: 2,0')
    expect(caja.querySelector('[data-ref]')!.getAttribute('data-ref')).toBe('local')
    expect(document.body.textContent).not.toContain('Promedio del equipo')
    expect(H.mix).not.toHaveBeenCalled()
  })
  it('con 4 o más: el promedio del equipo', async () => {
    const eq = { de: 6, promedio: { n5: 3.4, n6: 16, n7: 55 }, mediana: { n5: 3, n6: 15, n7: 50 } }
    render(<MisTapas nombre="Ana Ficticia" desde="2026-11-01" hasta="2026-11-10" delServidor tapasPeriodo={tapas({ equipo: eq, motivo: null })} />)
    const caja = (await screen.findByText('Tapas cada 10 productos')).closest('[data-tapa="n5"]')!
    expect(caja.querySelector('[data-ref]')!.textContent).toBe('Promedio del equipo: 3,4')
  })
  it('sin mesas en el período lo dice, sin números inventados', async () => {
    render(<MisTapas nombre="Ana Ficticia" desde="2026-11-01" hasta="2026-11-10" delServidor tapasPeriodo={tapas({ yo: null })} />)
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
    render(<MisTapas nombre="Ana Ficticia" desde="2026-11-01" hasta="2026-11-10" delServidor={false} />)
    const caja = (await screen.findByText('Tapas cada 10 productos')).closest('[data-tapa="n5"]')!
    expect(caja.textContent).toContain('3,0')
    expect(caja.querySelector('[data-ref]')!.textContent).toBe('El local: 4,0')
    expect(H.mix).toHaveBeenCalledWith('santa-teresa', '2026-11-01', '2026-11-10')
    expect(H.mix).toHaveBeenCalledWith('santa-teresa', '2026-10-22', '2026-10-31')
  })
})
