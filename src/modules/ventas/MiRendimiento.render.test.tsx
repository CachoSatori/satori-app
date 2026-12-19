// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, fireEvent, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { addDays } from './miRendimientoUtils'
import { todayCR } from '../../shared/utils'
import type { DiasMap, SaloneroDay, ProductMap, ProductInfo, Meta, Comp } from '../../shared/types/ventas'
import type { Employee } from '../../shared/types/database'
import type { AttendanceRow } from '../../shared/api/tips'

// useAuth mutable vía vi.hoisted → permite cambiar el perfil entre tests.
const H = vi.hoisted(() => ({ profile: null as unknown, equipo: null as unknown, comp: null as unknown,
                              llamadas: [] as string[][], llamadasComp: [] as string[] }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: H.profile }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
// Mig 194: las comparaciones del personal vienen agregadas de la base. Acá se simula lo que devuelve.
vi.mock('../../shared/api/rendimientoEquipo', () => ({
  getEquipoAgregado: (local: string, desde: string, hasta: string, empleadoId?: string | null) => {
    H.llamadas.push([local, desde, hasta, empleadoId ?? '']); return Promise.resolve(H.equipo) },
  getMiCompetencia: (_l: string, _c: string, empleadoId?: string | null) => { H.llamadasComp.push(empleadoId ?? ''); return Promise.resolve(H.comp) },
}))

import MiRendimiento from './MiRendimiento'
import { _vaciarCacheEquipo } from './useEquipoAgregado'

/** Lo que devuelve la 194 con 5 personas (ficticio). Solo agregados: ni nombres ni ventas de otros. */
const EQUIPO_OK = {
  desde: '2026-01-01', hasta: '2026-01-31', k_min: 4, yo: true, personas: 5, motivo: null,
  ranking: { posicion: 2, de: 5, por: 'venta_por_persona', muestra_min: 30 }, ranking_motivo: null, muestra_min: 30,
  general: { prom_pax: 9000, comida_pax: 2.5, beb_pax: 0.9, prom_ticket: 3100 },
  anio_pasado: { desde: '2025-01-01', hasta: '2025-01-31', general: { prom_pax: 8000, comida_pax: 2.2, beb_pax: 0.7, prom_ticket: 2900 } },
  equipo: { de: 5,
    mediana:  { prom_pax: 9500, beb_pax: 0.8, comida_pax: 2.4, prom_ticket: 3000, pax_dia: 12.0 },
    promedio: { prom_pax: 9800, beb_pax: 0.85, comida_pax: 2.5, prom_ticket: 3050, pax_dia: 11.5 },
    // Mig 261: al personal no le llega la posición por ventas.
    mi_posicion: { prom_pax: 1, beb_pax: 3, comida_pax: 2, prom_ticket: 4, pax_dia: 2 } },
  por_dow: [0, 1, 2, 3, 4, 5, 6].map(dow => ({ dow, prom_pax: 8800 })),
  icp_equipo: 3.4,
}
// Opción C (dueño 18-nov 13:58): con <4 personas la 194 NO devuelve posición ni equipo; las proporciones, siempre.
// El ICP del equipo sale siempre (decisión B, 18-nov 15:03); `personas`, solo con 4+.
const EQUIPO_CHICO = { ...EQUIPO_OK, personas: null, motivo: 'grupo_chico', ranking: null, equipo: null, icp_equipo: 2.9,
  anio_pasado: { desde: '2025-01-01', hasta: '2025-01-31', general: null } }
const COMP_OK = { participa: true, motivo: null, de: 4, posicion: 2, mis_puntos: 26, lider_nombre: 'Persona Líder Ficticia',
  lider_puntos: 40, mediana_puntos: 20, sin_resolver: 0 }

// ── Fixtures ──────────────────────────────────────────────────
function sal(o: Partial<SaloneroDay>): SaloneroDay {
  return { pax:0,total:0,com:0,beb:0,iCom:0,iBeb:0,iva:0,serv:0,promPax:0,promPlato:0,promBebida:0,ratioCB:0,ratioU:0,bebPax:0,prods:[],...o }
}
function dia(saloneros: Record<string, SaloneroDay>): DiasMap[string] {
  return { fileName:'x.xls', uploadedAt:'2026-01-01', saloneros }
}
function pinfo(tipo: string): ProductInfo {
  return { tipo, clasificacion:'', subclasificacion:'', multiplicador:1, costo_unitario:0 }
}

// Reloj fijo (R: Gate rojo del 24-nov). Antes las fixtures salían de la fecha REAL y la prueba caía cada martes:
// «esta semana» llega hasta ayer, así que el martes es solo el lunes, y la fixture (hoy, hoy−2, hoy−9) no tenía
// turnos ni ese lunes ni el lunes anterior → una sola tabla de «Mi evolución». Ahora todo el archivo corre con el
// reloj fijado de NOCHE en CR (23:30 CR = 05:30 UTC del día siguiente) en varias fechas, y la fixture trabaja AYER,
// que siempre cae dentro de «esta semana» y «este mes» a la fecha (el motor de Ventas corta en ayer).
const RELOJES = [
  { hoy: '2026-11-24', iso: '2026-11-25T05:30:00Z', caso: 'martes (el que cayó)' },
  { hoy: '2026-11-30', iso: '2026-12-01T05:30:00Z', caso: 'lunes, fin de mes' },
  { hoy: '2026-12-31', iso: '2027-01-01T05:30:00Z', caso: '31-dic de noche (en UTC ya es 1-ene)' },
  { hoy: '2027-01-01', iso: '2027-01-02T05:30:00Z', caso: '1-ene' },
] as const

function armar(today: string) {
  const d0 = today
  const d1 = addDays(today, -1)   // ayer: siempre dentro de la semana y el mes a la fecha
  const d2 = addDays(today, -9)
  const DIAS: DiasMap = {
    [d0]: dia({
      ANA:  sal({ pax:10, total:100000, com:60000,  beb:20000, iCom:30, iBeb:10, prods:[['Sushi Roll',5,50000],['Cerveza',10,20000]] }),
      BETO: sal({ pax:8,  total:60000,  com:40000,  beb:15000, iCom:20, iBeb:8,  prods:[['Sushi Roll',3,30000]] }),
    }),
    [d1]: dia({
      ANA:  sal({ pax:20, total:200000, com:120000, beb:40000, iCom:60, iBeb:20, prods:[['Sushi Roll',8,80000]] }),
    }),
    // Día null-safe: salonero sin pax/prods (campos faltantes → NULL desde base vieja)
    [d2]: dia({ ANA: sal({ total:50000 }) }),
  }
  const COMPS: Comp[] = [
    { id:'c1', nombre:'Reto Sushi', tipo:'semanal', inicio:d2, fin:d0, premio:'Cena', prods:[{ name:'Sushi Roll', pts:2 }], parts:['ANA','BETO'] },
  ]
  // Asistencia: propina COBRADA (payout, take-home) + propina electrónica GENERADA (tip_amount_*).
  // Fila mía con USD (×TC), fila mía null-safe (tip_amount NULL) y fila de otro empleado (benchmark equipo).
  const ATT: AttendanceRow[] = [
    { session_date:d0, shift_type:'PM', employee_id:'e1', hours_worked:8, payout_crc:15000, points:10, tip_amount_crc:8000, tip_amount_usd:5,    exchange_rate:520 },
    { session_date:d1, shift_type:'PM', employee_id:'e1', hours_worked:6, payout_crc:null,  points:8,  tip_amount_crc:null, tip_amount_usd:null, exchange_rate:520 },
    { session_date:d0, shift_type:'PM', employee_id:'e2', hours_worked:8, payout_crc:12000, points:10, tip_amount_crc:6000, tip_amount_usd:0,    exchange_rate:520 },
  ]
  return { DIAS, COMPS, ATT }
}
let F = armar('2026-11-24')

const PM: ProductMap = { 'Sushi Roll': pinfo('comida'), 'Cerveza': pinfo('bebida') }
const METAS: Meta = { restaurante:{}, margen:{}, global:{ promPax:12000, bebPax:1.0, ratioCB:3.0, ticketItem:6000, ventas:150000 }, salMetas:{} }
const EMP = { id:'e1', full_name:'ANA', role:'salonero' } as unknown as Employee

function renderHub(props?: Partial<React.ComponentProps<typeof MiRendimiento>>) {
  return render(
    <MemoryRouter initialEntries={['/mi-rendimiento']}>
      <MiRendimiento
        dias={F.DIAS} pm={PM} metas={METAS} comps={F.COMPS}
        employee={EMP} attendance={F.ATT} noLink={false}
        {...props}
      />
    </MemoryRouter>,
  )
}

const tabsOf = (c: HTMLElement) => Array.from(c.querySelectorAll('.cd-nav-tab')) as HTMLElement[]
const TAB = { evolucion: 0, resumen: 1, dia: 2, productos: 3, semana: 4, propinas: 5, competencias: 6, miqr: 7 } as const

describe.each(RELOJES)('reloj fijo $hoy 23:30 CR · $caso', ({ hoy, iso }) => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(iso))
    expect(todayCR()).toBe(hoy)   // el reloj quedó en la fecha CR que se quiere probar
    F = armar(todayCR())
  })
  afterEach(() => { vi.useRealTimers() })

  beforeEach(() => { _vaciarCacheEquipo(); H.llamadas = []; H.llamadasComp = []; H.equipo = EQUIPO_OK; H.comp = COMP_OK })

  describe('MiRendimiento · render (salonero con match)', () => {
    beforeEach(() => { H.profile = { id:'u1', role:'salonero', full_name:'ANA' } })

    it('monta el hub, arranca en «Mi evolución» y muestra 8 pestañas (mig 284: «Mi QR»)', async () => {
      const { container, getAllByText, findByText } = renderHub()
      expect(getAllByText(/Mi Rendimiento/).length).toBeGreaterThan(0)
      expect(tabsOf(container)).toHaveLength(8)
      expect(tabsOf(container)[TAB.evolucion].className).toContain('active')
      expect(await findByText('Esta semana vs la semana pasada')).toBeTruthy()
      expect(await findByText('Este mes vs el mes pasado')).toBeTruthy()
      expect(await findByText('Últimas 12 semanas')).toBeTruthy()
    })

    it('Mi evolución: misma semana/mes del año pasado (−364 días) y «sin datos del año pasado» si no trabajó', async () => {
      const { findAllByTestId, findAllByText } = renderHub()
      const anio = await findAllByTestId('evo-anio')
      expect(anio[0].textContent).toMatch(/Misma semana del año pasado/)
      expect(anio[1].textContent).toMatch(/Mismo mes del año pasado/)
      expect(anio[0].textContent).toMatch(/sin datos del año pasado/)   // la fixture no tiene ventas de hace un año
      expect((await findAllByText('Hace un año')).length).toBe(2)
    })

    it('Mi evolución: proporciones del local, ahora y el año pasado (siempre, sin plata total ni posición)', async () => {
      const { findAllByTestId } = renderHub()
      const local = await findAllByTestId('evo-local')
      expect(local[0].textContent).toContain('Venta por PAX')
      expect(local[0].textContent).toContain('₡9.000')
      expect(local[0].textContent).toContain('₡8.000')
    })

    it('Mi evolución: «Tu lugar en el equipo» con posiciones y mediana, sin nombres de otros', async () => {
      const { findByTestId, getByTestId, queryByText } = renderHub()
      expect((await findByTestId('evo-ranking')).textContent).toContain('2.º de 5 en venta por persona')
      // Mig 261: «Venta por persona» = la posición del ranking (con muestra mínima); sin fila «Ventas» para el personal.
      expect(getByTestId('evo-equipo').textContent).toContain('Venta por persona2.º de 5')
      expect(getByTestId('evo-equipo').textContent).not.toContain('Ventas')
      expect(getByTestId('evo-equipo').textContent).toContain('₡9.500')     // mediana
      expect(queryByText('BETO')).toBeNull()
    })

    it('recorre TODAS las pestañas sin reventar (incluye fixtures null-safe)', () => {
      const { container } = renderHub()
      expect(() => { for (const t of tabsOf(container)) fireEvent.click(t) }).not.toThrow()
    })

    it('Resumen muestra KPIs de unidades/promedios (sin Ventas ₡)', () => {
      const { container, getByText, queryByText } = renderHub()
      fireEvent.click(tabsOf(container)[TAB.resumen])
      expect(getByText('Prom/PAX')).toBeTruthy()
      expect(getByText('Comida/PAX (uds)')).toBeTruthy()
      expect(getByText('Bebida/PAX (uds)')).toBeTruthy()
      expect(queryByText('Ventas')).toBeNull()   // el empleado ya no ve ventas ₡ del local
    })

    // Mig 194: el ranking y «vs general» vuelven, con lo que devuelve la base (agregados).
    it('Resumen: ranking y «vs general» salen de la 194', async () => {
      const { container, findByText, findAllByText } = renderHub()
      fireEvent.click(tabsOf(container)[TAB.resumen])
      expect(await findByText(/de 5 en venta por persona ·/)).toBeTruthy()
      expect((await findAllByText(/vs general/)).length).toBeGreaterThan(0)
    })

    it('Por día: «Yo vs restaurante» con el Prom/PAX del restaurante de la 194', async () => {
      const { container, findByText, getAllByText } = renderHub()
      fireEvent.click(tabsOf(container)[TAB.dia])
      expect(await findByText(/Yo vs restaurante/)).toBeTruthy()
      expect(getAllByText('₡8.800').length).toBeGreaterThan(0)
    })

    it('Productos separa Comidas / Bebidas en unidades (sin toggle ₡/uds)', () => {
      const { container, getByText, getAllByText, queryByText } = renderHub()
      fireEvent.click(tabsOf(container)[TAB.productos])
      expect(getByText('Comidas')).toBeTruthy()
      expect(getByText('Bebidas')).toBeTruthy()
      expect(queryByText('Ver por')).toBeNull()          // toggle removido: siempre unidades
      expect(getAllByText(/uds/).length).toBeGreaterThan(0)
      expect(getAllByText(/Sushi Roll/).length).toBeGreaterThan(0)
    })

    it('Propinas: ICP electrónico propio + benchmark del equipo de la 194', async () => {
      const { container, getByText, getAllByText, findByText, getByTestId } = renderHub()
      fireEvent.click(tabsOf(container)[TAB.propinas])
      expect(getAllByText(/ICP electrónico/).length).toBeGreaterThan(0)  // no "propinas cobradas"
      // numerador = generado; mig 261: sin «₡… ventas» al lado (solo su propina generada)
      expect(getByTestId('mr-icp-sub').textContent).toMatch(/de propina electrónica generada$/)
      expect(getByTestId('mr-icp-sub').textContent).not.toMatch(/ventas/)
      expect(getByText(/Total cobrado/)).toBeTruthy()                     // take-home (payout) intacto
      expect(await findByText(/Equipo \(benchmark\)/)).toBeTruthy()
      expect(getByText('3.4%')).toBeTruthy()
      expect(() => fireEvent.click(getByText(/Mes ant\./))).not.toThrow()
    })

    it('Competencias: mi posición y el líder CON su nombre (decisión A), sin la tabla de otros', async () => {
      const { container, getByText, findByText, queryByText } = renderHub()
      fireEvent.click(tabsOf(container)[TAB.competencias])
      expect(getByText('Reto Sushi')).toBeTruthy()
      expect(getByText('Mis puntos')).toBeTruthy()
      expect(await findByText('de 4')).toBeTruthy()
      expect(getByText('Persona Líder Ficticia')).toBeTruthy()
      expect(getByText('40 pts')).toBeTruthy()
      expect(queryByText('BETO')).toBeNull()   // la tabla del resto no aparece
    })

    it('3 personas (grupo chico): sin posición ni promedios; proporciones del local e ICP del equipo sí', async () => {
      H.equipo = EQUIPO_CHICO
      const { container, findAllByText, queryByText, findByText, queryByTestId } = renderHub()
      expect(queryByTestId('evo-ranking')).toBeNull()
      expect(queryByTestId('evo-equipo')).toBeNull()
      fireEvent.click(tabsOf(container)[TAB.resumen])
      expect((await findAllByText(/vs general/)).length).toBeGreaterThan(0)
      expect(queryByText(/en venta por persona ·/)).toBeNull()
      expect((await findAllByText(/al menos 4 personas/)).length).toBeGreaterThan(0)
      fireEvent.click(tabsOf(container)[TAB.dia])
      expect(await findByText(/Yo vs restaurante/)).toBeTruthy()
      fireEvent.click(tabsOf(container)[TAB.propinas])
      expect(await findByText(/Equipo \(benchmark\)/)).toBeTruthy()   // el ICP del equipo, siempre
      expect(queryByText('2.9%')).toBeTruthy()
    })

    it('sin la 194 (función no aplicada o error): avisa y no inventa comparaciones', async () => {
      H.equipo = null
      const { container, findAllByText, queryAllByText } = renderHub()
      fireEvent.click(tabsOf(container)[TAB.resumen])
      expect((await findAllByText(/no está disponible ahora/)).length).toBeGreaterThan(0)
      expect(queryAllByText(/vs general/)).toHaveLength(0)
    })

    // A-001 M3-bis: «Mis tapas» no se queda en «Cargando…» cuando la lectura termina sin `tapas`.
    it('«Mis tapas»: si la lectura falla, aviso de error (no «Cargando…» para siempre)', async () => {
      H.equipo = null
      const { container, findByText } = renderHub()
      fireEvent.click(tabsOf(container)[TAB.resumen])
      expect(await findByText(/No se pudieron leer las tapas/)).toBeTruthy()
      expect(container.querySelector('[data-bloque="mis-tapas"] [role="status"]')).toBeNull()
    })

    it('«Mis tapas»: respuesta «sin_ventas» → estado vacío, sin error', async () => {
      H.equipo = { ...EQUIPO_CHICO, motivo: 'sin_ventas', general: null }
      const { container, findByText } = renderHub()
      fireEvent.click(tabsOf(container)[TAB.resumen])
      expect(await findByText('En este período no tenés ventas registradas.')).toBeTruthy()
      expect(container.querySelector('[data-bloque="mis-tapas"] [role="alert"]')).toBeNull()
      expect(container.querySelector('[data-bloque="mis-tapas"] [role="status"]')).toBeNull()
    })
  })

  // Mig 261 (decisión del dueño 12-dic): el personal no ve su venta total en ningún lado; gerencia, igual que antes.
  describe('MiRendimiento · la venta total, por rol (mig 261)', () => {
    const filaVentas = (c: HTMLElement) => Array.from(c.querySelectorAll('[data-testid="evo-comparacion"] tr'))
      .find(tr => tr.querySelector('td')?.textContent === 'Ventas') ?? null

    it('salonero: sin fila «Ventas» en Mi evolución, sin «ventas» en el ICP, ranking por venta por persona', async () => {
      H.profile = { id:'u1', role:'salonero', full_name:'ANA' }
      const { container, findAllByTestId, getByTestId, queryByText, findByText } = renderHub()
      await findAllByTestId('evo-comparacion')
      expect(filaVentas(container)).toBeNull()
      expect(queryByText('₡200.000')).toBeNull()   // su venta de ayer (la de la fixture) no aparece en ningún lado
      fireEvent.click(tabsOf(container)[TAB.resumen])
      expect(await findByText(/en venta por persona ·/)).toBeTruthy()
      expect(queryByText(/en ventas ·/)).toBeNull()
      fireEvent.click(tabsOf(container)[TAB.propinas])
      expect(getByTestId('mr-icp-sub').textContent).not.toMatch(/ventas/)
      for (const t of tabsOf(container)) {
        fireEvent.click(t)
        expect(container.textContent).not.toMatch(/₡200\.000|₡350\.000|₡300\.000/)   // ni el día ni la suma del período
      }
    })

    it('manager (gerencia): sigue viendo la fila «Ventas» con su monto y el «generado / ventas» del ICP', async () => {
      H.profile = { id:'u2', role:'manager', full_name:'ANA' }
      const { container, findAllByTestId, getByTestId } = renderHub()
      await findAllByTestId('evo-comparacion')
      expect(filaVentas(container)?.textContent).toContain('₡200.000')
      fireEvent.click(tabsOf(container)[TAB.propinas])
      expect(getByTestId('mr-icp-sub').textContent).toMatch(/generado \/ .* ventas/)
    })

    it('«Ver como» (owner) a un salonero: lo mismo que el salonero, sin la venta', async () => {
      H.profile = { id:'u3', role:'owner', full_name:'Dueño' }
      const { container, findAllByTestId, getByTestId } = renderHub({ verComo: true, employee: { ...EMP, pos_name: 'ANA' } as Employee })
      await findAllByTestId('evo-comparacion')
      expect(filaVentas(container)).toBeNull()
      fireEvent.click(tabsOf(container)[TAB.propinas])
      expect(getByTestId('mr-icp-sub').textContent).not.toMatch(/ventas/)
    })

    it('«Ver como» (owner) a un manager: ve lo que ve el manager (con la venta)', async () => {
      H.profile = { id:'u3', role:'owner', full_name:'Dueño' }
      const { container, findAllByTestId } = renderHub({ verComo: true, employee: { ...EMP, role: 'manager', pos_name: 'ANA' } as Employee })
      await findAllByTestId('evo-comparacion')
      expect(filaVentas(container)?.textContent).toContain('₡200.000')
    })

    it('salonero debajo de la muestra mínima: sin posición, con el aviso', async () => {
      H.profile = { id:'u1', role:'salonero', full_name:'ANA' }
      H.equipo = { ...EQUIPO_OK, ranking: null, ranking_motivo: 'muestra_chica', muestra_min: 30 }
      const { container, findByTestId, queryByTestId } = renderHub()
      fireEvent.click(tabsOf(container)[TAB.resumen])
      expect((await findByTestId('mr-ranking-muestra')).textContent).toContain('al menos 30 personas')
      expect(queryByTestId('mr-ranking')).toBeNull()
    })
  })

  describe('MiRendimiento · gerencia (manager) ve las comparaciones con el equipo', () => {
    beforeEach(() => { H.profile = { id:'u2', role:'manager', full_name:'ANA' } })

    it('Por día, Resumen, Propinas y Competencias comparan con sus propios datos (sin pedir el período a la 194)', () => {
      const { container, getByText, getAllByText } = renderHub()
      fireEvent.click(tabsOf(container)[TAB.resumen])
      expect(getByText(/de 1 en venta por persona ·/)).toBeTruthy()   // mig 261: BETO no llega a la muestra mínima
      expect(getAllByText(/vs general/).length).toBeGreaterThan(0)
      fireEvent.click(tabsOf(container)[TAB.dia])
      expect(getByText(/Yo vs restaurante/)).toBeTruthy()
      fireEvent.click(tabsOf(container)[TAB.propinas])
      expect(getByText(/Equipo \(benchmark\)/)).toBeTruthy()
      fireEvent.click(tabsOf(container)[TAB.competencias])
      expect(getByText('Líder')).toBeTruthy()
      // Solo «Mi evolución» (semana y mes a la fecha) consulta la 194; el período y el ICP no.
      expect(H.llamadas.length).toBeGreaterThanOrEqual(1)
      expect(H.llamadas.length).toBeLessThanOrEqual(2)
    })
  })

  describe('MiRendimiento · «Ver como» (owner)', () => {
    beforeEach(() => { H.profile = { id:'u3', role:'owner', full_name:'Dueño' } })
    it('a un MANAGER: no consulta la 194 (compara con los datos del owner) y no muestra «Tu lugar en el equipo»', () => {
      const { container, queryByText } = renderHub({ verComo: true, employee: { ...EMP, role: 'manager', pos_name: 'ANA' } as Employee })
      fireEvent.click(tabsOf(container)[TAB.evolucion])
      expect(queryByText(/Tu lugar en el equipo/)).toBeNull()
      expect(H.llamadas).toHaveLength(0)
    })

    // Mig 261, H3: a alguien del personal, EXACTAMENTE lo que ve esa persona (ranking, local, «Tu lugar en el equipo»,
    // competencias), pedido a la base con SU id.
    it('a un SALONERO: cada pestaña se ve igual que la ve el salonero, y la base se consulta con su id', async () => {
      const EMP_S = { ...EMP, pos_name: 'ANA' } as Employee
      const textos = async (verComo: boolean) => {
        _vaciarCacheEquipo()
        H.profile = verComo ? { id:'u3', role:'owner', full_name:'Dueño' } : { id:'u1', role:'salonero', full_name:'ANA' }
        const r = renderHub({ verComo, employee: EMP_S })
        await r.findByTestId('evo-ranking')
        const out: string[] = []
        for (const t of tabsOf(r.container)) {
          await act(async () => { fireEvent.click(t) })
          await act(async () => { await new Promise(res => setTimeout(res, 0)) })
          out.push(r.container.textContent ?? '')
        }
        r.unmount()
        return out
      }
      // Mig 284: «🎟 Mi QR» es del usuario que mira (no se ofrece en «Ver como»): fuera de la comparación.
      const delSalonero = (await textos(false)).slice(0, TAB.miqr).map(t => t.replace('🎟 Mi QR', ''))
      H.llamadas = []; H.llamadasComp = []
      const delOwner = await textos(true)
      expect(delOwner.some(t => t.includes('🎟 Mi QR'))).toBe(false)
      expect(delOwner).toEqual(delSalonero)
      expect(delOwner[TAB.evolucion]).toContain('Tu lugar en el equipo')
      expect(delOwner[TAB.resumen]).toContain('de 5 en venta por persona')
      expect(H.llamadas.length).toBeGreaterThan(0)
      expect(H.llamadas.every(l => l[3] === 'e1')).toBe(true)
      expect(H.llamadasComp.length).toBeGreaterThan(0)
      expect(H.llamadasComp.every(e => e === 'e1')).toBe(true)
    })
  })

  describe('MiRendimiento · rol propinas-primero (cocina, sin match de ventas)', () => {
    beforeEach(() => { H.profile = { id:'u9', role:'cocina', full_name:'ZZZ NoMatch' } })

    it('arranca en Propinas y las sub-vistas de ventas invitan a ir a propinas', () => {
      const { container, getAllByText, getByText } = renderHub()
      expect(getAllByText(/Total cobrado/).length).toBeGreaterThan(0)
      expect(() => fireEvent.click(tabsOf(container)[TAB.resumen])).not.toThrow()
      expect(getByText(/Tu rol trabaja con propinas/)).toBeTruthy()
      expect(H.llamadas).toHaveLength(0)   // sin ventas propias no se pide nada al equipo
    })
  })

  describe('MiRendimiento · perfil no vinculado', () => {
    beforeEach(() => { H.profile = { id:'u0', role:'runner', full_name:'Sin Empleado' } })

    it('sin ventas ni empleado → aviso de perfil no vinculado (no revienta)', () => {
      const { getByText } = render(
        <MemoryRouter>
          <MiRendimiento dias={{}} pm={{}} metas={METAS} comps={[]} employee={null} attendance={[]} noLink={true} />
        </MemoryRouter>,
      )
      expect(getByText(/Perfil no vinculado/)).toBeTruthy()
    })
  })
})
