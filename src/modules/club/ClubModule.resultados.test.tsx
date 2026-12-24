// @vitest-environment happy-dom
// Mejora 2 del rediseño (24-dic) · Owner y manager abren el Club en «Resultados», con 5 pestañas; cajero y contador, como antes.
// El módulo es el real; la base, simulada: cada lectura se anota (las auditadas no se pueden hacer dos veces). Datos inventados.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { reporteDePrueba, reporteVacio } from './reporteFixture.test-util'
import { mesasDePrueba, tableroDePrueba, tableroVacio } from './tableroFixture.test-util'
import type { ReporteMes, TableroMes } from '../../shared/api/club'
import type { ResumenBanda } from '../../shared/api/descuentos'
import { fijarRelojCR, soltarRelojCR } from '../../test/relojCR.testutil'

const s = vi.hoisted(() => ({
  rol: 'owner', pedidos: [] as string[], socios: 35 as number | null, abiertas: 7,
  locales: [] as Array<{ id: string; nombre: string; activo: boolean }>, fallaLocales: null as Error | null,
  rep: null as unknown, tab: null as unknown, fallaRep: null as Error | null, fallaTab: null as Error | null, latido: null as string | null,
  bandas: null as unknown,
}))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: s.rol, full_name: 'Prueba' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/club', async orig => ({
  ...(await orig<typeof import('../../shared/api/club')>()),
  getLocalesClub: async () => s.locales,
  getLocalesClubParaRol: async () => { if (s.fallaLocales) throw s.fallaLocales; return s.locales },
  getClubUrl: async () => null,
  contarActivos: async (local: string) => { s.pedidos.push(`activos ${local}`); if (s.socios === null) throw new Error('x'); return { socios: s.socios, anfitriones: 240 } },
  getReporteMes: async (mes: string, local: string) => {
    s.pedidos.push(`reporte ${mes} ${local}`); if (s.fallaRep) throw s.fallaRep
    return { ...(s.rep as ReporteMes), mes: mes.slice(0, 7), local }
  },
  getTablero: async (mes: string, local: string) => {
    s.pedidos.push(`tablero ${mes} ${local}`); if (s.fallaTab) throw s.fallaTab
    return { ...(s.tab as TableroMes), mes: mes.slice(0, 7), local }
  },
  getInvitacionesMes: async (mes: string, local: string) => { s.pedidos.push(`invitaciones ${mes} ${local}`); throw new Error('sin la 290') },
  getExcepcionesAbiertas: async (_d: number, local: string) => { s.pedidos.push(`abiertas ${local}`); return s.abiertas },
  getResumenCumple: async () => { throw new Error('sin la 175') },
  getReporteAltas: async () => [], getReporteVisitas: async () => [],
}))
vi.mock('../../shared/api/descuentos', async orig => ({
  ...(await orig<typeof import('../../shared/api/descuentos')>()),
  getDescuentosResumen: async (local: string, desde: string, hasta: string) => { s.pedidos.push(`descuentos ${local} ${desde} ${hasta}`); return s.bandas },
}))
vi.mock('../../shared/api/posNdf', () => ({ getLatidoVentas: async () => ({ acceso: true, ultimoPollAt: s.latido }) }))
vi.mock('./Escanear', () => ({ default: () => <p>pantalla escanear</p> }))
vi.mock('./Miembros', () => ({ default: (p: { caja?: unknown }) => <p>{p.caja ? 'miembros modo caja' : 'pantalla miembros'}</p> }))
vi.mock('./Negocios', () => ({ default: () => <p>pantalla negocios</p> }))
vi.mock('./Excepciones', () => ({ default: () => <p>pantalla excepciones</p> }))
vi.mock('./Marcadores', () => ({ default: () => <p>pantalla descuentos</p> }))
vi.mock('./Promociones', () => ({ default: ({ conRetos }: { conRetos?: boolean }) => <p>pantalla promociones {conRetos ? 'con retos' : 'sin retos'}</p> }))
vi.mock('./Retos', () => ({ default: () => <p>pantalla retos</p> }))
vi.mock('./Cohortes', () => ({ default: () => <p>pantalla cohortes</p> }))
vi.mock('./Ranking', () => ({ default: () => <p>pantalla ranking</p> }))
vi.mock('./Embudo', () => ({ default: () => <p>pantalla embudo</p> }))
vi.mock('./Campanas', () => ({ default: () => <p>pantalla campañas</p> }))
vi.mock('./Comparacion', () => ({ default: () => null }))
vi.mock('./Vencimiento', () => ({ default: () => null }))

import ClubModule from './ClubModule'

const A = { id: 'local-a', nombre: 'Local A', activo: true }, B = { id: 'local-b', nombre: 'Local B', activo: true }
const RED = new TypeError('Failed to fetch')
const Donde = () => { const l = useLocation(); return <p>fui a {l.pathname}{l.search}</p> }
const montar = (url = '/club') => render(
  <MemoryRouter initialEntries={[url]}><Routes><Route path="/club" element={<ClubModule />} /><Route path="*" element={<Donde />} /></Routes></MemoryRouter>)
const pestanas = () => [...document.querySelectorAll('.vt-nav-tab')].map(t => t.childNodes[0]?.textContent)
const auditadas = () => s.pedidos.filter(p => /^(reporte|tablero|invitaciones)/.test(p))
const boton = (n: RegExp | string) => screen.getByRole('button', { name: n })
const linea = (si: boolean) => Object.defineProperty(navigator, 'onLine', { value: si, configurable: true })

// Las pantallas reales se cargan de a pedazos (`lazy`): ya bajadas antes de medir, la prueba no depende de la carga de la máquina.
beforeAll(async () => { await Promise.all([import('./Resultados'), import('./Reportes'), import('./Tablero')]) }, 60_000)
beforeEach(() => {
  cleanup(); localStorage.clear(); fijarRelojCR('2026-12-25T05:30:00Z', '2026-12-24')   // 24-dic 23:30 en Costa Rica
  const t = tableroDePrueba({ generado_en: '2026-12-25T05:28:00Z' })
  t.mesas = mesasDePrueba({ anfitriones: { facturas: 12, personas: 40, venta_crc: 700_000 }, equipo: { facturas: 3, personas: 9, venta_crc: 180_000 },
    socios: { facturas: 5, personas: 22, venta_crc: 300_000 } }, { mesas: 3, personas: 7 }, 2)
  t.plata = { ...t.plata, venta_respaldada_crc: 1_180_000, facturas_club: 20, tasa_efectiva_pct: 11.4, canjes_crc: 1000 }
  t.regalia = { ...t.regalia, en_canjes_crc: 1000 }
  t.pasivo = { ...t.pasivo, emitidos: { personas: 40, creditos: 6.7, crc: 120_000 } }
  Object.assign(s, { rol: 'owner', pedidos: [], socios: 35, abiertas: 7, locales: [A], fallaLocales: null, rep: reporteDePrueba(), tab: t,
    fallaRep: null, fallaTab: null, latido: '2026-12-25T05:29:00Z',
    bandas: [{ banda: '10', tickets: 100, sin_registrar: 29, descuento_crc: 0, descuento_sin_registrar_crc: 0 }] satisfies ResumenBanda[] })
  linea(true)
})
afterEach(() => { soltarRelojCR(); linea(true) })

describe('Club · owner y manager abren en Resultados', () => {
  it.each([['owner', ['Resultados', 'Personas', 'Revisar', 'Promociones', 'Ajustes']], ['manager', ['Resultados', 'Personas', 'Revisar', 'Promociones']]])(
    '%s: la frase es lo primero, sin tocar nada, y no hay más de 5 pestañas', async (rol, esperadas) => {
      s.rol = rol
      montar()
      expect((await screen.findByTestId('frase')).textContent)
        .toBe('En diciembre, anfitriones y equipo trajeron 49 personas, que dejaron ₡880.000 después de descuentos.')
      expect(screen.queryByText('pantalla escanear')).toBeNull()
      expect(pestanas()).toEqual(esperadas)
      expect(pestanas().length).toBeLessThanOrEqual(5)
    })
  it('los orígenes en pantalla suman la frase, en gente y en plata; lo sin medir va aparte; y la pantalla define qué es cada cosa', async () => {
    montar()
    const frase = (await screen.findByTestId('frase')).textContent!
    const n = (id: string) => Number(screen.getByTestId(id).textContent!.replace(/[.₡]/g, ''))
    const suma = (que: string, de: string[]) => de.reduce((s, o) => s + n(`${que}-${o}`), 0)
    const traidos = ['anfitriones', 'equipo'], todos = [...traidos, 'socios']
    expect(frase).toContain(`trajeron ${suma('origen', traidos)} personas`)
    expect(frase).toContain(`dejaron ₡${suma('venta', traidos).toLocaleString('de-DE')} `)
    expect(screen.getByTestId('linea-socios').textContent).toBe('Aparte, los socios y quienes vinieron con ellos: 22 personas y ₡300.000.')
    expect(suma('venta', todos)).toBe(1_180_000)
    expect(n('venta-anfitriones')).toBe(700_000)                              // la pregunta del dueño: cuánto dejan los anfitriones
    expect(screen.getByTestId('dato-dejo').textContent).toBe('Lo cobrado₡1.180.000en 20 facturas, con los socios')
    expect(screen.getByTestId('dato-creditos').textContent).toContain('₡120.000')
    expect(screen.getByTestId('dato-costo').textContent).toContain('con los créditos ganados')
    expect(screen.getByTestId('falta-mesas').textContent).toMatch(/^Quedaron sin medir 3 mesas \(7 personas\)/)
    expect(n('gente')).toBe(64)                                               // la anotada por la caja: otra cuenta, y lo dice
    const txt = document.body.textContent!
    // el pie vale también para noviembre, cuando la frase da MENOS que lo anotado: no lo explica con «suma a los socios»
    expect(txt).toContain('cuenta solo las mesas con factura cerrada, con la gente que dice el PoS: por eso puede dar otro número')
    expect(txt).not.toContain('suma a los socios')
    expect(txt).toContain('Ninguno dice que sin el Club no habrían venido')
    expect(txt).toContain('no le restes el costo otra vez')
    expect(txt).not.toMatch(/premios|Están todas/)
    expect(txt).toContain('En 2 facturas el PoS no trae cuántos eran')
    expect(within(screen.getByTestId('salud-vuelven')).getByText('Todavía no se mide.')).toBeTruthy()
  })
  it('cada lectura con rastro se hace UNA vez: el detalle y el reporte usan la misma, y volver a Resultados también', async () => {
    montar()
    await screen.findByTestId('frase')
    expect(auditadas()).toEqual(['reporte 2026-12-01 local-a', 'tablero 2026-12-01 local-a'])
    fireEvent.click(boton(/Detalle para el contador/))
    expect(await screen.findByTestId('titular')).toBeTruthy()                 // el Tablero de siempre, entero
    expect(screen.getByText('Pasivo de créditos')).toBeTruthy()
    fireEvent.click(boton(/Detalle para el contador/)); fireEvent.click(boton(/Detalle para el contador/))
    fireEvent.click(boton(/Reporte del mes/))
    expect(await screen.findByText('personas referidas')).toBeTruthy()
    fireEvent.click(boton(/Volver a Resultados/))
    await screen.findByTestId('frase')
    fireEvent.click(boton('Personas')); await screen.findByText('pantalla miembros')
    fireEvent.click(boton('Resultados')); await screen.findByTestId('frase')
    expect(auditadas().filter(p => !p.startsWith('invitaciones'))).toEqual(['reporte 2026-12-01 local-a', 'tablero 2026-12-01 local-a'])
  })
  it('«Actualizar» sí vuelve a leer, y dice de qué hora es lo que se ve', async () => {
    montar()
    await screen.findByTestId('frase')
    expect(document.body.textContent).toContain('Leído 23:28')
    fireEvent.click(boton('Actualizar'))
    await waitFor(() => expect(auditadas()).toHaveLength(4))
  })
  it('otro mes: pide ese mes (y sus descuentos hasta el último día), sin «mes en curso»', async () => {
    montar()
    await screen.findByText('Mes en curso: cambia cada día.')
    fireEvent.change(screen.getByLabelText('Mes'), { target: { value: '2026-11' } })
    await waitFor(() => expect(screen.getByTestId('frase').textContent).toContain('En noviembre, anfitriones y equipo trajeron'))
    expect(screen.queryByText('Mes en curso: cambia cada día.')).toBeNull()
    await waitFor(() => expect(s.pedidos).toContain('descuentos local-a 2026-11-01 2026-11-30'))
    expect(s.pedidos).toContain('descuentos local-a 2026-12-01 2026-12-24')
  })
  it('multi-local: cambia el local y todo se pide para ese', async () => {
    s.locales = [A, B]
    montar()
    await screen.findByTestId('frase')
    s.pedidos = []
    fireEvent.change(screen.getByDisplayValue('Local A'), { target: { value: 'local-b' } })
    await waitFor(() => expect(s.pedidos).toContain('abiertas local-b'))
    expect(s.pedidos.every(p => p.includes('local-b'))).toBe(true)
    expect(auditadas()).toHaveLength(2)
  })
  it('para revisar: el número va también en la pestaña; lleva a Revisar y a los descuentos de Caja', async () => {
    montar()
    const caja = await screen.findByRole('region', { name: 'Para revisar' })
    fireEvent.click(await within(caja).findByRole('button', { name: /29.*Descuentos del PoS de 10, 15 y 30 % sin registrar en diciembre/ }))
    expect(await screen.findByText('fui a /caja?vista=descuentos')).toBeTruthy()
    cleanup(); montar()
    expect(await screen.findByLabelText('7 para revisar')).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: /7.*Excepciones sin resolver/ }))
    expect(await screen.findByText('pantalla excepciones')).toBeTruthy()
  })
})

describe('Club · facturas con descuento sin registrar, al lado de la frase', () => {
  it('dice cuántas hay y lleva a Caja → Descuentos, que cuenta las mismas', async () => {
    montar()
    const li = await screen.findByTestId('falta-descuentos')
    await waitFor(() => expect(li.textContent).not.toContain('Contando'))
    expect(li.textContent).toBe('29 facturas con 10 o 15 % de descuento que nadie registró: pueden ser del Club. Ver en Caja')
    fireEvent.click(within(li).getByRole('button', { name: 'Ver en Caja' }))
    expect(await screen.findByText('fui a /caja?vista=descuentos')).toBeTruthy()
  })
  it('en un mes pasado avisa que hay que elegirlo: Caja abre en el mes en curso', async () => {
    montar()
    await screen.findByTestId('frase')
    fireEvent.change(screen.getByLabelText('Mes'), { target: { value: '2026-11' } })
    expect(await screen.findByRole('button', { name: 'Ver en Caja (elegí noviembre)' })).toBeTruthy()
  })
  it('el costo dice que es de todo el Club, y que el de los anfitriones es más alto', async () => {
    montar()
    expect((await screen.findByTestId('plata-de')).textContent)
      .toBe('De todo el Club: anfitriones, equipo y socios. El costo de los anfitriones solos es más alto, porque ganan créditos.')
  })
  it('si no se pudieron contar, lo dice; no calla ni pone cero', async () => {
    s.bandas = null
    montar()
    const li = await screen.findByTestId('falta-descuentos')
    await waitFor(() => expect(li.textContent).toContain('No se pudo contar cuántas facturas'))
  })
})

describe('Club · estados de Resultados', () => {
  it('mes vacío: lo dice, sin ₡0 ni 0 personas', async () => {
    s.rep = reporteVacio(); s.tab = tableroVacio()
    montar()
    expect(await screen.findByText('Todavía no hay movimiento del Club en diciembre')).toBeTruthy()
    expect(screen.queryByTestId('frase')).toBeNull()
    expect(document.body.textContent).not.toContain('₡0')
    expect(boton(/Reporte del mes/)).toBeTruthy()                             // lo demás sigue a mano
  })
  it('PoS atrasado: avisa desde cuándo; en un mes terminado, no', async () => {
    s.latido = '2026-12-24T20:10:00Z'
    montar()
    expect(await screen.findByText(/El PoS no manda datos desde las 14:10/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Mes'), { target: { value: '2026-11' } })
    await waitFor(() => expect(screen.getByTestId('frase').textContent).toContain('En noviembre'))
    expect(screen.queryByText(/El PoS no manda datos/)).toBeNull()
  })
  it('error: lo dice y «Reintentar» pide solo lo que falló', async () => {
    s.fallaRep = Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' })   // contestó la base: no es la señal
    montar()
    expect(await screen.findByText(/No se pudo armar el resumen/)).toBeTruthy()
    s.fallaRep = null; s.pedidos = []
    fireEvent.click(boton('Reintentar'))
    expect(await screen.findByTestId('frase')).toBeTruthy()
    expect(auditadas()).toEqual(['reporte 2026-12-01 local-a'])
  })
  it('si falla solo la plata, la gente se ve igual y la frase no inventa', async () => {
    s.fallaTab = new Error('x')
    montar()
    expect((await screen.findByTestId('frase')).textContent).toBe('En diciembre la caja anotó 64 personas con tarjeta o cupón.')
    expect(screen.getByText(/La plata no se pudo leer/)).toBeTruthy()
    expect(screen.queryByTestId('dato-dejo')).toBeNull()
  })
  it('la base todavía sin la 315: no muestra la plata de antes (dejaba afuera las tarjetas) como si fuera la de la frase', async () => {
    s.tab = { ...(s.tab as TableroMes), mesas: undefined }
    montar()
    expect((await screen.findByTestId('frase')).textContent).toBe('En diciembre la caja anotó 64 personas con tarjeta o cupón.')
    expect(await screen.findByText(/La plata no se pudo leer/)).toBeTruthy()
    expect(document.body.textContent).not.toContain('1.180.000')
  })
  it('sin señal al abrir: texto propio, tanto si caen los locales como el resumen; al volver, «Reintentar» anda', async () => {
    s.fallaLocales = RED
    montar()
    expect(await screen.findByText(/Sin señal: no se pudo leer el resumen/)).toBeTruthy()
    expect(screen.queryByText(/no está activo en ningún local/)).toBeNull()
    s.fallaLocales = null; s.fallaRep = RED; s.fallaTab = RED
    fireEvent.click(boton('Reintentar'))
    await waitFor(() => expect(auditadas()).toHaveLength(2))
    expect(await screen.findByText(/Sin señal: no se pudo leer el resumen/)).toBeTruthy()
    s.fallaRep = null; s.fallaTab = null
    fireEvent.click(boton('Reintentar'))
    expect(await screen.findByTestId('frase')).toBeTruthy()
  })
  it('se corta la señal con el resumen abierto: queda lo leído, con su hora, y no se puede actualizar', async () => {
    montar()
    await screen.findByTestId('frase')
    linea(false); fireEvent(window, new Event('offline'))
    expect(await screen.findByText(/Sin señal. Lo que ves es de las 23:28/)).toBeTruthy()
    expect(screen.getByTestId('frase').textContent).toContain('49 personas')
    expect((boton('Actualizar') as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('Club · lo que se guardó en «Más» no se perdió', () => {
  it.each([['Cohortes', 'cohortes'], ['Ranking', 'ranking'], ['Embudo', 'embudo'], ['Campañas', 'campañas'], ['Retos', 'retos']])(
    'con 35 socios, Más → %s lo abre, y se vuelve a Resultados', async (etiqueta, pantalla) => {
      montar()
      await screen.findByTestId('frase')
      expect(screen.queryByRole('button', { name: etiqueta })).toBeNull()
      fireEvent.click(boton(/^Más ·/))
      await screen.findByText(/Con 35 socios activos todavía dicen poco/)
      fireEvent.click(boton(etiqueta))
      expect(await screen.findByText(`pantalla ${pantalla}`)).toBeTruthy()
      fireEvent.click(boton(/Volver a Resultados/))
      expect(await screen.findByTestId('frase')).toBeTruthy()
    })
  it('con 200 socios activos vuelven solas a la vista (sin pasar de 5 pestañas) y los retos, a Promociones', async () => {
    s.socios = 200
    montar()
    await screen.findByTestId('frase')
    await waitFor(() => expect([...document.querySelectorAll('.vt-subnav-tab')].map(b => b.textContent)).toEqual(['Resumen', 'Cohortes', 'Ranking', 'Embudo', 'Campañas']))
    expect(screen.queryByRole('button', { name: /^Más ·/ })).toBeNull()
    expect(pestanas()).toHaveLength(5)
    fireEvent.click(boton('Ranking')); expect(await screen.findByText('pantalla ranking')).toBeTruthy()
    fireEvent.click(document.querySelectorAll('.vt-nav-tab')[3])
    expect(await screen.findByText('pantalla promociones con retos')).toBeTruthy()
  })
  it('con 199, Promociones no los trae (están en «Más»)', async () => {
    s.socios = 199
    montar('/club?vista=promociones')
    expect(await screen.findByText('pantalla promociones sin retos')).toBeTruthy()
  })
  it('Personas y Promociones agrupan sin perder nada; «Escanear» queda en el botón de arriba', async () => {
    montar()
    await screen.findByTestId('frase')
    fireEvent.click(boton('Personas')); await screen.findByText('pantalla miembros')
    fireEvent.click(boton('Negocios')); expect(await screen.findByText('pantalla negocios')).toBeTruthy()
    fireEvent.click(document.querySelectorAll('.vt-nav-tab')[3]); await screen.findByText(/pantalla promociones/)
    fireEvent.click(boton('Descuentos')); expect(await screen.findByText('pantalla descuentos')).toBeTruthy()
    fireEvent.click(boton('Escanear')); expect(await screen.findByText('pantalla escanear')).toBeTruthy()
  })
})

describe('Club · enlaces viejos', () => {
  it.each([['miembros', 'pantalla miembros', 'Personas'], ['negocios', 'pantalla negocios', 'Personas'], ['excepciones', 'pantalla excepciones', 'Revisar'],
    ['promociones', /pantalla promociones/, 'Promociones'], ['descuentos', 'pantalla descuentos', 'Promociones'], ['reportes', 'personas referidas', 'Resultados'],
    ['cohortes', 'pantalla cohortes', 'Resultados'], ['escanear', 'pantalla escanear', undefined]])(
    '?vista=%s llega a su pantalla, dentro de su pestaña', async (vista, texto, activa) => {
      montar(`/club?vista=${vista}`)
      expect(await screen.findByText(texto)).toBeTruthy()
      expect(document.querySelector('.vt-nav-tab.active')?.childNodes[0]?.textContent).toBe(activa)
    })
  it('?vista=tablero abre Resultados con el detalle desplegado', async () => {
    montar('/club?vista=tablero')
    expect(await screen.findByTestId('titular')).toBeTruthy()
    expect(screen.getByTestId('frase')).toBeTruthy()
    expect(auditadas().filter(p => p.startsWith('tablero'))).toHaveLength(1)
  })
  it('?vista=reportes sin local recordado: una sola lectura', async () => {
    montar('/club?vista=reportes')
    await screen.findByText('personas referidas')
    expect(auditadas().filter(p => p.startsWith('reporte'))).toEqual(['reporte 2026-12-01 local-a'])
  })
})

describe('Club · el contador y el cajero no cambian', () => {
  it.each(['/club', '/club?vista=resultados', '/club?vista=reportes'])('contador (%s): solo totales; NUNCA pide una función con nombres', async url => {
    s.rol = 'contador'
    montar(url)
    expect(await screen.findByTestId('titular')).toBeTruthy()
    expect(pestanas()).toEqual([])
    expect(screen.queryByTestId('frase')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Escanear' })).toBeNull()
    expect(s.pedidos.filter(p => !/^(tablero|invitaciones)/.test(p))).toEqual([])
    expect(document.body.textContent).not.toContain('Ejemplo')
  })
  it('cajero: abre en Escanear, con sus dos pestañas y ninguna lectura de gerencia', async () => {
    s.rol = 'cajero'
    montar()
    expect(await screen.findByText('pantalla escanear')).toBeTruthy()
    expect(pestanas()).toEqual(['Escanear', 'Miembros'])
    expect(document.querySelector('.club-nav')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Escanear' })).toBeNull()
    expect(s.pedidos).toEqual([])
  })
})
