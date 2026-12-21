// @vitest-environment happy-dom
// Mig 290: la invitación grupal (mig 283) como línea propia del Tablero y del reporte mensual. La base calcula (batería
// scripts/sql/290_pruebas.sql); acá, que la pantalla la muestre aparte, sin sumarla al costo ni a la venta dos veces.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { lineasInvitacion } from './invitacionesFormato'
import { reporteHtml, reporteCsv } from './reporteHtml'
import type { InvitacionesMes, ReporteMes } from '../../shared/api/club'
import { tableroDePrueba } from './tableroFixture.test-util'

const INV: InvitacionesMes = {
  mes: '2026-12', local: 'p290-a', ganadas: 2, usados: 2, deshechos: 1, personas: 6, creditos: 6, monto_crc: 108000,
  usos_sin_factura: 0, facturas: 2, venta_respaldada_crc: 75000, facturas_ya_en_club: 1, venta_ya_en_club_crc: 25000,
}

const st = vi.hoisted(() => ({ inv: null as unknown, falla: false, pedidos: [] as Array<[string, string | null]> }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'manager', full_name: 'Prueba' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/club', async orig => ({
  ...(await orig<typeof import('../../shared/api/club')>()),
  getLocalesClub: async () => [{ id: 'p160-a', nombre: 'Local P160 A', activo: true }],
  localActual: () => 'p160-a',
  getTablero: async () => tableroDePrueba(),
  getResumenCumple: async () => { throw new Error('sin la 175') },
  getInvitacionesMes: async (mes: string, local: string | null) => {
    st.pedidos.push([mes, local])
    if (st.falla) throw new Error('function public.club_invitaciones_grupales_mes does not exist')
    return st.inv
  },
}))

import Tablero from './Tablero'

beforeEach(() => { st.inv = INV; st.falla = false; st.pedidos = [] })

describe('líneas de la invitación grupal', () => {
  it('monto, uso, personas, créditos y la venta que ya estaba en el Club dicha aparte', () => {
    const l = lineasInvitacion(INV)
    expect(l.titulo).toBe('Invitaciones grupales: ₡108.000')
    expect(l.uso).toBe('2 ganadas con la meta del mes · 2 usadas · 6 personas · 6 créditos')
    expect(l.venta).toBe('Venta respaldada de sus facturas: ₡75.000 en 2 facturas · ₡25.000 (1 factura) ya están en la venta respaldada del Club; suma ₡50.000 nueva.')
    expect(l.avisos).toEqual(['1 uso deshecho por el owner: no cuenta.'])
    expect(l.nota).toContain('no está en «Créditos canjeados» ni en el costo total ni en la tasa')
    expect(l.vacio).toBe(false)
  })
  it('sin facturas cruzadas, singulares y usos sin factura', () => {
    const l = lineasInvitacion({ ...INV, ganadas: 1, usados: 1, deshechos: 0, personas: 1, creditos: 1, facturas: 0,
      venta_respaldada_crc: 0, facturas_ya_en_club: 0, venta_ya_en_club_crc: 0, usos_sin_factura: 1 })
    expect(l.uso).toBe('1 ganada con la meta del mes · 1 usada · 1 persona · 1 crédito')
    expect(l.venta).toBe('Sin facturas cruzadas todavía.')
    expect(l.avisos).toEqual(['1 uso todavía sin factura cruzada: su venta no está sumada.'])
  })
  it('ninguna ya en el Club: no promete «suma nueva»', () => {
    expect(lineasInvitacion({ ...INV, facturas_ya_en_club: 0, venta_ya_en_club_crc: 0 }).venta)
      .toBe('Venta respaldada de sus facturas: ₡75.000 en 2 facturas.')
  })
  it('vacío: nada ganado ni usado', () => {
    expect(lineasInvitacion({ ...INV, ganadas: 0, usados: 0, deshechos: 0 }).vacio).toBe(true)
  })
})

describe('Tablero: tarjeta «Invitaciones grupales»', () => {
  it('se pide aparte con el mes (día 1) y el local, y NO cambia el costo total ni la tasa', async () => {
    render(<Tablero />)
    const t = await screen.findByTestId('invitaciones-mes')
    expect(t.textContent).toContain('Invitaciones grupales: ₡108.000')
    expect(st.pedidos[0][0]).toMatch(/^\d{4}-\d{2}-01$/)
    expect(st.pedidos[0][1]).toBe('p160-a')
    // el titular y el costo del Club siguen siendo los de la base (tableroDePrueba), sin los ₡108.000
    expect((await screen.findByTestId('titular')).textContent).toContain('el Club costó ₡135,7')
    expect(screen.queryByText('₡243.700')).toBeNull()
  })
  it('sin la 290 (la lectura falla): el Tablero sigue igual y la tarjeta no aparece', async () => {
    st.falla = true
    render(<Tablero />)
    await screen.findByTestId('titular')
    expect(screen.queryByTestId('invitaciones-mes')).toBeNull()
  })
})

describe('reporte mensual: sección «Invitaciones grupales»', () => {
  const rep = {
    mes: '2026-12', local: 'p290-a', generado_en: '2026-12-19T12:00:00Z',
    config: { valor_credito_crc: 18000, personas_por_credito: 6, vencimiento_meses: 12, pm_pausado: true },
    kpis: { tarjetas: 0, personas: 0, creditos_generados: 0, canjes: 0, creditos_canjeados: 0, valor_canjeado_crc: 0, personas_vencidas: 0,
      referentes_con_visitas: 0, cupones_generados: 0, cupones_usados: 0, saldo_creditos_al_cierre: 0, cuentas_con_saldo: 0,
      anterior: { tarjetas: 0, personas: 0, canjes: 0, creditos_canjeados: 0 } },
    ranking: [], subiendo: [], bajando: [], a_contactar: [], dormidos: { cuentas: 0, creditos: 0, lista: [] },
    nuevos: { cuentas: 0, lista: [] }, equipo: { personas_mes: 0, creditos: 0, lista: [] }, antiguedad: [],
    pm: { pausado: false, pendiente_crc: 0, cargos_mes_crc: 0, pagos_mes_crc: 0 },
    calidad: { abiertas: 0, resueltas: 0, por_tipo: {}, promo_activa: true },
  } as unknown as ReporteMes
  it('con la invitación: sección propia en la página de Plata; sin ella (o vacía), nada; siguen 3 páginas', () => {
    const con = reporteHtml(rep, INV)
    expect(con).toContain('<h2>Invitaciones grupales</h2>')
    expect(con).toContain('Invitaciones grupales: ₡108.000')
    expect(con.match(/class="pagina"/g)).toHaveLength(3)
    expect(reporteHtml(rep)).not.toContain('Invitaciones grupales')
    expect(reporteHtml(rep, { ...INV, ganadas: 0, usados: 0, deshechos: 0 })).not.toContain('Invitaciones grupales')
  })
  it('CSV: filas «invitacion_grupal» aparte, sin tocar los kpi de canjes', () => {
    const csv = reporteCsv(rep, INV)
    expect(csv).toContain('"invitacion_grupal";"invitaciones_crc";"";"";"";"";"108000";""')
    expect(csv).toContain('"invitacion_grupal";"invitaciones_venta_ya_en_club_crc";"";"";"";"";"25000";""')
    expect(csv).toContain('"kpi";"canjes";"";"";"";"";"0";""')
    expect(reporteCsv(rep)).not.toContain('invitacion_grupal')
  })
})
