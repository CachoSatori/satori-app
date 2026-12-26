// @vitest-environment happy-dom
//
// «Cajeros», en el DOM: que muestre los buckets del PoS y que el vacío sea honesto.
//
// Lo que esta pantalla NO puede hacer: decir «cargá archivos XLS» cuando la fuente es el PoS,
// ni esconder la barra de rango porque el período elegido esté vacío (dejaría al usuario sin
// forma de cambiarlo).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

// La lente por línea se lee del PoS (`saloneroLentesDatos`). Acá se mockea la I/O para no
// arrastrar el cliente de Supabase al test de render; lo que se prueba es el cableado: que el
// botón llame con el rango de la pantalla y que lo leído se pinte con `BloquesLentes`.
const getLentesDesdePos = vi.fn()
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u-1', role: 'owner' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('./resumenV2Datos', async real => ({ ...await real<object>(), getLocalesVentas: vi.fn(async () => [{ id: 'santa-teresa', nombre: 'Local A' }]) }))
const st = vi.hoisted(() => ({ dias: {} as object }))
vi.mock('./lineasPeriodo', async real => ({ ...await real<object>(), cargarLineasPeriodo: vi.fn(async (_: string, r: { desde: string; hasta: string }) => ({ dias: Object.fromEntries(Object.entries(st.dias).filter(([f]) => f >= r.desde && f <= r.hasta)), pm: {} })) }))
vi.mock('./saloneroLentesDatos', () => ({ getLentesDesdePos: (...a: unknown[]) => getLentesDesdePos(...a) }))

import { MemoryRouter } from 'react-router-dom'
import VentasCajeros from './VentasCajeros'
import type { CajeroDay, DiaData, DiasMap, SaloneroDay } from '../../shared/types/ventas'
import { fi } from './ventasUtils'
import { calcularLentes } from './saloneroLentes'
import { diasAtrasCR } from './rangosPorDefecto'
import { RELOJES_CR, conRelojCR } from '../../test/relojCR.testutil'

/**
 * El texto de la pantalla con los espacios unificados. `fi()` formatea con
 * `toLocaleString('es-CR')`, que separa los miles con un espacio NO rompible; el matcher de
 * testing-library compara contra un espacio normal y nunca cruzaría. Se normalizan los dos
 * lados y se compara sobre el texto plano.
 */
const texto = () => (document.body.textContent ?? '').replace(/\s/g, ' ')
const plano = (s: string) => s.replace(/\s/g, ' ')

const sal = (o: Partial<SaloneroDay>): SaloneroDay => ({
  pax: 0, total: 0, com: 0, beb: 0, iCom: 0, iBeb: 0, iva: 0, serv: 0,
  promPax: 0, promPlato: 0, promBebida: 0, ratioCB: 0, ratioU: 0, bebPax: 0, prods: [], ...o,
})

const caj = (o: Partial<CajeroDay>): CajeroDay => ({
  esCajero: true, total: 0, salon: 0, delivery: 0, iva: 0, serv: 0,
  ordenes: 0, ticketProm: 0, prods: [], ...o,
})

const dia = (saloneros: Record<string, SaloneroDay | CajeroDay>): DiaData =>
  ({ fileName: 'x', uploadedAt: '2026-09-08', saloneros })

/**
 * Se mira en «Mes» (de Costa Rica, hasta ayer), así que el día tiene que caer en el mes de ayer: el 1.º de enero es diciembre.
 * R34: se arma DESPUÉS de fijar el reloj (beforeEach), nunca a nivel de módulo con la fecha real.
 */
let DIA_1 = ''
let DIAS_POS: DiasMap = {}

// Los baldes que produce `claveNoMesero`: dos turnos + los tres que NO suman al total.
const armarPos = (d: string): DiasMap => ({
  [d]: dia({
    TITO: sal({ pax: 20, total: 200_000 }),
    'Cajero turno mañana': caj({ total: 60_000, salon: 0, delivery: 60_000, ordenes: 4 }),
    'Cajero turno tarde':  caj({ total: 30_000, salon: 0, delivery: 30_000, ordenes: 2 }),
    'Cajero-salón':        caj({ total: 17_000, salon: 17_000, delivery: 0, ordenes: 2 }),
    'Salón sin mesero':    caj({ total: 25_000, salon: 25_000, delivery: 0, ordenes: 3 }),
    'Sistema y otros':     caj({ total:  5_000, salon: 0, delivery: 5_000, ordenes: 1 }),
  }),
})

// R34: todo el archivo corre con el reloj fijo a las 23:30 CR en las cuatro fechas de la matriz
// (en UTC ya es el día siguiente: el 30-nov ya es diciembre y el 31-dic ya es otro año).
/** La pantalla en «Mes» (el mes en curso, hasta ayer), con esos días. */
async function pintar(dias: DiasMap) {
  st.dias = dias
  render(<MemoryRouter initialEntries={[`/ventas?tab=equipo&v=cajas&p=mesALaFecha`]}><VentasCajeros /></MemoryRouter>)
  await waitFor(() => expect(texto()).not.toContain('Leyendo el PoS'))
}

describe.each(RELOJES_CR)('reloj fijo $hoy · $caso', reloj => {
  conRelojCR(reloj)
  beforeEach(() => {
    DIA_1 = `${diasAtrasCR(1).slice(0, 7)}-01`
    DIAS_POS = armarPos(DIA_1)
    getLentesDesdePos.mockReset()   // la matriz corre el archivo 4 veces: las llamadas no se arrastran
  })

  describe('VentasCajeros · render', () => {
    it('muestra las DOS tarjetas de turno, y ninguna tarjeta por login', async () => {
      await pintar(DIAS_POS)
      expect(screen.getAllByText('Cajero turno mañana').length).toBeGreaterThan(0)
      expect(screen.getAllByText('Cajero turno tarde').length).toBeGreaterThan(0)
      // La etiqueta del 222 nunca dice «noche».
      expect(texto()).not.toMatch(/noche/i)
      // Y ya no hay tarjetas por login ni el balde de salón sin mesero.
      expect(texto()).not.toContain('Caja · ')
      expect(texto()).not.toContain('Sin salonero')
      expect(texto()).not.toContain('Salón sin mesero')
    })

    it('Total Cajeros = mañana + tarde, sin «Cajero-salón», «Salón sin mesero» ni «Sistema y otros»', async () => {
      await pintar(DIAS_POS)
      expect(texto()).toContain(`Total cajeros${plano(fi(90_000))}`)   // 60.000 + 30.000
      expect(texto()).toContain(`Delivery${plano(fi(90_000))}`)
      // Ni los ₡25.000 de «Salón sin mesero» ni los ₡17.000 de «Cajero-salón» entran al total.
      expect(texto()).not.toContain(`Total cajeros${plano(fi(115_000))}`)
      expect(texto()).not.toContain(`Total cajeros${plano(fi(107_000))}`)
      expect(texto()).not.toContain(`Total cajeros${plano(fi(132_000))}`)
    })

    it('«Cajero-salón» tiene tarjeta propia, con su plata, y avisa que no suma al total', async () => {
      await pintar(DIAS_POS)
      expect(screen.getAllByText('Cajero-salón').length).toBeGreaterThan(0)
      expect(texto()).toContain(plano(fi(17_000)))
      // No es una columna del detalle diario (que es solo mañana/tarde) ni un turno.
      expect(screen.queryByRole('columnheader', { name: /cajero-salón/i })).toBeNull()
      expect(texto()).toMatch(/Cajero-salón.*no suma al Total Cajeros/)
    })

    it('la lente por línea se lee a pedido, con el rango de la pantalla, y se pinta acá', async () => {
      // Una factura del rango, partida entre dos personas: la lente A tiene que listarlas.
      getLentesDesdePos.mockResolvedValueOnce({
        lentes: calcularLentes(
          [{ id: 'f1', cajero_login: '111', valor_servido_crc: 9_000, iva_crc: 0, servicio_crc: 0, pax: 2, mesa: '4' }],
          [
            { ticket_id: 'f1', usuario_registra: '026', monto: 5_000, codigo_producto: 'A', cantidad: 1, familia: 2 },
            { ticket_id: 'f1', usuario_registra: '032', monto: 4_000, codigo_producto: 'B', cantidad: 1, familia: 2 },
          ],
        ),
        nombres: { '026': 'Tiburcio', '032': 'Domingo' },
        tickets: 1,
      })
      await pintar(DIAS_POS)
      // Antes de tocar el botón no se lee nada: barrer el PoS cuesta.
      expect(getLentesDesdePos).not.toHaveBeenCalled()
      expect(texto()).not.toContain('Lente A')

      fireEvent.click(screen.getByRole('button', { name: /leer lente por línea/i }))
      await waitFor(() => expect(texto()).toContain('Lente A'))

      // Se llamó UNA vez, con el período y el local de arriba («Mes» → del 1 a ayer).
      expect(getLentesDesdePos).toHaveBeenCalledTimes(1)
      const [rango, local] = getLentesDesdePos.mock.calls[0] as [{ desde: string; hasta: string }, string]
      expect(rango.desde).toBe(DIA_1)
      expect(rango.hasta).toBe(diasAtrasCR(1, reloj.hoy))   // ayer de CR, no el del día UTC
      expect(local).toBe('santa-teresa')
      // Y las dos personas de la factura partida aparecen, cada una con lo suyo.
      expect(texto()).toContain('Tiburcio')
      expect(texto()).toContain('Domingo')
      expect(texto()).toContain(plano(fi(5_000)))
      expect(texto()).toContain(plano(fi(4_000)))
      // El aviso de que las lentes no se suman con las tarjetas sigue en pantalla.
      expect(texto()).toContain('No se suma')
    })

    it('«Sistema y otros» se ve, pero avisando que no suma al total', async () => {
      await pintar(DIAS_POS)
      expect(texto()).toContain('Sistema y otros')
      expect(texto()).toContain(plano(fi(5_000)))
      expect(texto()).toContain('no suma al Total Cajeros')
    })

    it('sin ningún día con caja: vacío honesto y SIN mención al XLS', async () => {
      await pintar({ [DIA_1]: dia({ TITO: sal({ total: 200_000 }) }) })
      expect(screen.getByText('Sin ventas de caja en el período.')).toBeTruthy()
      expect(texto()).not.toMatch(/XLS/i)
    })

    it('sin datos EN EL PERÍODO: avisa del período y deja cambiarlo', async () => {
      // El día con caja existe, pero es de 2023: fuera de «Mes».
      await pintar({ '2023-05-04': DIAS_POS[DIA_1] })
      expect(screen.getByText('Sin ventas de caja en el período.')).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Cambiar período' })).toBeTruthy()
      expect(document.querySelectorAll('input[type="date"]')).toHaveLength(0)   // sin filtro propio
      expect(texto()).not.toMatch(/XLS/i)
    })
  })

  // ── Modo 'xls' (prod, 2026-10-29) ──────────────────────────────────────────────────────────
  // El Excel de prod trae las cajas como «Cajero Turno Mañana» / «cajero turno tarde». El merge
  // 9ada841 las buscaba por la clave exacta del PoS y la pantalla quedaba toda en ₡0.
  describe("VentasCajeros · modo 'xls' con los nombres REALES del Excel de prod", () => {
    let DIAS_XLS: DiasMap = {}
    beforeEach(() => { DIAS_XLS = {
      [DIA_1]: dia({
        DIEGO: sal({ pax: 4, total: 95_451 }),
        'Cajero Turno Mañana': caj({ total: 90_756, salon: 20_000, delivery: 70_756, ordenes: 10 }),
        'cajero turno tarde':  caj({ total: 56_345, salon: 0, delivery: 56_345, ordenes: 6 }),
      }),
    } })

    it('Total Cajeros suma las dos cajas del Excel (no ₡0)', async () => {
      await pintar(DIAS_XLS)
      expect(texto()).toContain(`Total cajeros${plano(fi(147_101))}`)   // 90.756 + 56.345
      expect(texto()).toContain(`Delivery${plano(fi(127_101))}`)        // 70.756 + 56.345
      expect(texto()).not.toContain(`Total cajeros${plano(fi(0))}`)
    })

    it('las dos tarjetas de turno muestran su plata, con el nombre canónico', async () => {
      await pintar(DIAS_XLS)
      expect(texto()).toContain('Cajero turno mañana')
      expect(texto()).toContain('Cajero turno tarde')
      expect(texto()).toContain(plano(fi(90_756)))
      expect(texto()).toContain(plano(fi(56_345)))
    })
  })
})   // describe.each(RELOJES_CR)
