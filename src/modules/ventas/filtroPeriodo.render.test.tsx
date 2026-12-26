// @vitest-environment happy-dom
//
// Rediseño de usabilidad, PR 2: un solo filtro de período. El período sobrevive al cambio de pestaña y a la entrada por el
// menú lateral y la barra inferior; «Hoy» abre «En vivo»; las direcciones viejas abren lo mismo que siempre.
// Con el módulo, el menú (`AppShell`) y la barra reales; las vistas son marcadores que muestran el período que leen.
// Reloj de noche en CR: 23:30 del 18-nov (miércoles) = 05:30 UTC del 19.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useEffect } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation, useNavigate, useSearchParams } from 'react-router-dom'

const st = vi.hoisted(() => ({ role: 'owner', id: 'u-1' }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: st.id, role: st.role, full_name: 'Persona de prueba' }, signOut: () => {} }) }))
vi.mock('../../shared/layout/useMenuVisible', () => ({ useMenuVisible: () => true }))
vi.mock('../../shared/api/ventas', () => ({
  getProductMap: async () => ({}), getMetas: async () => ({ restaurante: {}, margen: {}, global: {}, salMetas: {} }), getComps: async () => [],
}))
vi.mock('./ventasFuente', () => ({
  cargarDiasEager: async () => ({ dias: {}, pm: {}, estadoPos: null }), cargarHistEager: async () => ({}), cargarDeFondo: () => new Promise(() => {}),
}))
vi.mock('./AvisoFuentePos', () => ({ default: () => null }))

import BarraVentasV2 from './BarraVentasV2'
import PildoraLocal from './PildoraLocal'
import { comparacionCorta, escribirBarra, fechasDelPeriodo, leerBarra, periodoDeBarra, tocarPeriodo, type EstadoBarra } from './barraVentasV2'
import { olvidarBarra } from './memoriaBarra'
import type { TipoPeriodoV2 } from './periodos'

/** Anota TODO período con que se montó una vista: si alguna vez abre con el equivocado, queda acá. */
const pintados: string[] = []
const LOCALES = [{ id: 'santa-teresa', nombre: 'Local A' }, { id: 'local-b', nombre: 'Local B' }]
function ConBarra({ n, porDefecto }: { n: string; porDefecto?: TipoPeriodoV2 }) {
  const [sp, setSp] = useSearchParams()
  const estado = leerBarra(sp, porDefecto)
  const { periodo, aviso } = periodoDeBarra(estado)
  const cambiar = (e: EstadoBarra) => setSp(escribirBarra(sp, e))
  const que = `${n}|${periodo.desde}|${periodo.hasta}|${estado.local ?? '-'}|${estado.comparar}`
  useEffect(() => { pintados.push(que) }, [que])
  return (
    <div data-testid="vista" data-que={que}>
      <PildoraLocal estado={estado} locales={LOCALES} onCambio={cambiar} />
      <BarraVentasV2 estado={estado} periodo={periodo} local={estado.local ?? 'santa-teresa'} aviso={aviso} onCambio={cambiar} />
    </div>
  )
}
const marcador = (n: string, porDefecto?: TipoPeriodoV2) => ({ default: () => <ConBarra n={n} porDefecto={porDefecto} /> })
vi.mock('./VentasResumen', () => marcador('resumen'))
vi.mock('./VentasProductos', () => marcador('productos'))
vi.mock('./VentasEquipo', () => marcador('equipo', 'mesALaFecha'))
vi.mock('./VentasRegalias', () => marcador('regalias'))
vi.mock('./VentasTiempos', () => marcador('tiempos', 'mesALaFecha'))
vi.mock('./VentasEnVivo', () => ({ default: ({ localInicial }: { localInicial: string | null }) => <div data-testid="vista" data-que={`envivo|${localInicial ?? '-'}`} /> }))

import VentasModule from './VentasModule'
import AppShell from '../../shared/layout/AppShell'

const nav = { url: '', ir: (() => {}) as (a: string | number) => void }
function Url() {
  const l = useLocation(), n = useNavigate()
  useEffect(() => { nav.url = l.pathname + l.search; nav.ir = x => (typeof x === 'number' ? n(x) : n(x)) }, [l, n])
  return null
}
const Pantalla = () => (useLocation().pathname === '/ventas' ? <VentasModule /> : <p>otra pantalla</p>)
const abrir = (url: string) => render(<MemoryRouter initialEntries={[url]}><AppShell><Pantalla /></AppShell><Url /></MemoryRouter>)
const que = async (esperado: string) => { await waitFor(() => expect(screen.getByTestId('vista').getAttribute('data-que')).toBe(esperado)) }
const lateral = () => screen.getAllByRole('navigation', { name: 'Menú principal' })[0]
const barraInferior = () => screen.getAllByRole('navigation', { name: 'Menú principal' })[1]
const porMenu = (n: string) => fireEvent.click(within(lateral()).getAllByRole('link', { name: n }).find(a => a.getAttribute('href')!.startsWith('/ventas'))!)
const pestana = (n: string) => fireEvent.click(within(screen.getByRole('tablist', { name: 'Vistas de Ventas' })).getByRole('tab', { name: n }))
const filtro = () => within(screen.getByRole('group', { name: 'Período y comparación' }))
const tocar = (n: string | RegExp) => fireEvent.click(filtro().getByRole('button', { name: n }))

const AYER = '2026-11-17|2026-11-17', SEMANA = '2026-11-16|2026-11-17', MES = '2026-11-01|2026-11-17'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-19T05:30:00Z'))
  st.role = 'owner'; st.id = 'u-1'; pintados.length = 0
  olvidarBarra()
})
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('el período se conserva', () => {
  it('al cambiar de pestaña, en las cinco (también «Tiempos», que sola abre en «Mes»)', async () => {
    abrir('/ventas')
    await que(`resumen|${AYER}|-|ambos`)
    tocar('Semana')
    await que(`resumen|${SEMANA}|-|ambos`)
    for (const [t, v] of [['Productos', 'productos'], ['Equipo', 'equipo'], ['Tiempos', 'tiempos'], ['Regalías', 'regalias'], ['Resumen', 'resumen']]) {
      pestana(t)
      await que(`${v}|${SEMANA}|-|ambos`)
    }
  })

  it('sin haber elegido nada, cada pestaña abre en lo suyo, como siempre: «Tiempos» y «Equipo» en «Mes», el resto en «Ayer»', async () => {
    abrir('/ventas')
    await que(`resumen|${AYER}|-|ambos`)
    pestana('Tiempos')
    await que(`tiempos|${MES}|-|ambos`)
    porMenu('Equipo de Ventas')
    await que(`equipo|${MES}|-|ambos`)
    porMenu('Productos')
    await que(`productos|${AYER}|-|ambos`)
    porMenu('Tiempos')
    await que(`tiempos|${MES}|-|ambos`)
  })

  it('«Ayer» elegido a propósito sí se hereda, también en «Tiempos»', async () => {
    abrir('/ventas')
    await que(`resumen|${AYER}|-|ambos`)
    tocar('Ayer')
    await waitFor(() => expect(nav.url).toContain('p=ayer'))
    porMenu('Tiempos')
    await que(`tiempos|${AYER}|-|ambos`)
    porMenu('Equipo de Ventas')
    await que(`equipo|${AYER}|-|ambos`)
  })

  it('elegir solo el local o la comparación los hereda sin inventar un período', async () => {
    abrir('/ventas?tab=resumen&local=local-b&c=anterior')
    await que(`resumen|${AYER}|local-b|anterior`)
    porMenu('Tiempos')
    await que(`tiempos|${MES}|local-b|anterior`)
    expect(nav.url).not.toContain('p=')
  })

  it('cambiar SOLO el local o SOLO «Comparar con» no cuenta como elegir período: «Tiempos» sigue abriendo en «Mes»', async () => {
    abrir('/ventas')
    await que(`resumen|${AYER}|-|ambos`)
    fireEvent.change(screen.getByLabelText('Local'), { target: { value: 'local-b' } })
    await que(`resumen|${AYER}|local-b|ambos`)
    expect(nav.url).toBe('/ventas?local=local-b')
    tocar(/^Más/)
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Período' })).getByRole('button', { name: /^Año pasado, mismas fechas/ }))
    await que(`resumen|${AYER}|local-b|anioFechas`)
    expect(nav.url).not.toMatch(/[?&]p=/)
    porMenu('Tiempos')
    await que(`tiempos|${MES}|local-b|anioFechas`)
  })

  it('cambiar de local no cambia el período ni la comparación', async () => {
    abrir('/ventas?tab=equipo&p=rango&desde=2026-10-05&hasta=2026-10-20&c=anio')
    await que('equipo|2026-10-05|2026-10-20|-|anio')
    fireEvent.change(screen.getByLabelText('Local'), { target: { value: 'local-b' } })
    await que('equipo|2026-10-05|2026-10-20|local-b|anio')
  })

  it('al entrar por el menú lateral, con el local y la comparación, y sin abrir nunca con otro período', async () => {
    abrir('/ventas?tab=resumen&p=mesALaFecha&c=anterior&local=local-b')
    await que(`resumen|${MES}|local-b|anterior`)
    for (const [t, v] of [['Equipo de Ventas', 'equipo'], ['Tiempos', 'tiempos'], ['Regalías', 'regalias'], ['Productos', 'productos']]) {
      porMenu(t)
      await que(`${v}|${MES}|local-b|anterior`)
    }
    expect(pintados.every(p => p.endsWith(`|${MES}|local-b|anterior`))).toBe(true)
  })

  it('al salir a otro módulo y volver por la barra inferior', async () => {
    abrir('/ventas?tab=equipo&p=rango&desde=2026-10-05&hasta=2026-10-20')
    await que('equipo|2026-10-05|2026-10-20|-|ambos')
    fireEvent.click(within(barraInferior()).getByRole('link', { name: /Caja/ }))
    await screen.findByText('otra pantalla')
    fireEvent.click(within(barraInferior()).getByRole('link', { name: /Ventas/ }))
    await que('resumen|2026-10-05|2026-10-20|-|ambos')
  })

  it('pasando por «En vivo» por el menú: conserva el período, y el local llega a «En vivo»', async () => {
    abrir('/ventas?tab=resumen&p=mesALaFecha&local=local-b')
    await que(`resumen|${MES}|local-b|ambos`)
    porMenu('En vivo')
    await que('envivo|local-b')
    porMenu('Resumen')
    await que(`resumen|${MES}|local-b|ambos`)
  })

  it('el «Atrás» no queda trabado: vuelve al período anterior y después sale', async () => {
    abrir('/caja')
    await screen.findByText('otra pantalla')
    fireEvent.click(within(barraInferior()).getByRole('link', { name: /Ventas/ }))
    await que(`resumen|${AYER}|-|ambos`)
    tocar('Mes')
    await que(`resumen|${MES}|-|ambos`)
    act(() => nav.ir(-1))
    await que(`resumen|${AYER}|-|ambos`)
    act(() => nav.ir(-1))
    await screen.findByText('otra pantalla')
  })
})

describe('la memoria no pisa a la dirección', () => {
  it('un enlace con período abre ese período; el siguiente toque del menú sigue con ese', async () => {
    abrir('/ventas?tab=resumen&p=mesALaFecha')
    await que(`resumen|${MES}|-|ambos`)
    act(() => nav.ir('/ventas?tab=equipo&p=semana&d=2026-10-07'))
    await que('equipo|2026-10-05|2026-10-11|-|ambos')
    porMenu('Tiempos')
    await que('tiempos|2026-10-05|2026-10-11|-|ambos')
  })

  it('lo que trae el enlace gana a lo recordado: la comparación y el local', async () => {
    abrir('/ventas?tab=resumen&p=semana&c=anterior&local=local-b')
    await que(`resumen|${SEMANA}|local-b|anterior`)
    act(() => nav.ir('/ventas?tab=equipo&c=anioFechas&local=santa-teresa'))
    await que(`equipo|${SEMANA}|santa-teresa|anioFechas`)
  })

  it('un enlace viejo con «Hoy» no pisa el período elegido', async () => {
    abrir('/ventas?tab=resumen&p=semana')
    await que(`resumen|${SEMANA}|-|ambos`)
    act(() => nav.ir('/ventas?tab=resumen&p=hoy'))
    await que('resumen|2026-11-18|2026-11-18|-|ambos')
    porMenu('Equipo de Ventas')
    await que(`equipo|${SEMANA}|-|ambos`)
  })

  it.each([
    ['tab=resumen', `resumen|${AYER}|-|ambos`], ['tab=tiempos', `tiempos|${MES}|-|ambos`], ['tab=equipo', `equipo|${MES}|-|ambos`],
    ['tab=hoy', `resumen|${AYER}|-|ambos`], ['tab=ventas', `resumen|${MES}|-|ambos`], ['tab=calendario', `tiempos|${MES}|-|ambos`],
    ['tab=analisis', 'tiempos|2026-01-01|2026-11-17|-|ambos'], ['tab=evaluacion', 'equipo|2026-10-19|2026-11-17|-|ambos'],
    ['tab=resumen&p=mes', 'resumen|2026-10-01|2026-10-31|-|ambos'],
  ])('una dirección vieja o guardada (?%s) abre lo mismo de siempre, aunque antes se haya mirado otra cosa', async (q, esperado) => {
    abrir('/ventas?tab=resumen&p=semana&d=2026-09-09')
    await que('resumen|2026-09-07|2026-09-13|-|ambos')
    cleanup()
    abrir(`/ventas?${q}`)
    await que(esperado)
  })

  it('al día siguiente, o con otra persona, vuelve a lo de siempre', async () => {
    abrir('/ventas?tab=resumen&p=semana&d=2026-10-07')
    await que('resumen|2026-10-05|2026-10-11|-|ambos')
    vi.setSystemTime(new Date('2026-11-19T15:00:00Z'))   // el 19, a las 9 de la mañana
    porMenu('Equipo de Ventas')
    await que('equipo|2026-11-01|2026-11-18|-|ambos')
    tocar('Mes')
    await que('equipo|2026-11-01|2026-11-18|-|ambos')
    cleanup()
    st.id = 'u-2'
    abrir('/caja')
    fireEvent.click(within(barraInferior()).getByRole('link', { name: /Ventas/ }))
    await que('resumen|2026-11-18|2026-11-18|-|ambos')
  })
})

describe('«Hoy» abre «En vivo»', () => {
  it.each(['resumen', 'productos', 'equipo', 'tiempos', 'regalias'])('desde %s, y al volver sigue el período', async v => {
    abrir(`/ventas?tab=${v}&p=semana&local=local-b`)
    await que(`${v}|${SEMANA}|local-b|ambos`)
    tocar(/^Más/)
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Período' })).getByRole('button', { name: 'Hoy → En vivo' }))
    await que('envivo|local-b')
    expect(screen.queryByRole('dialog')).toBeNull()
    pestana('Resumen')
    await que(`resumen|${SEMANA}|local-b|ambos`)
  })
  it('aunque el local no esté en la dirección, le dice a «En vivo» cuál se está mirando', async () => {
    abrir('/ventas')
    await que(`resumen|${AYER}|-|ambos`)
    tocar(/^Más/)
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Período' })).getByRole('button', { name: 'Hoy → En vivo' }))
    await que('envivo|santa-teresa')
  })
  it('de «Ayer» la flecha › no lleva a hoy: está apagada', async () => {
    abrir('/ventas')
    await que(`resumen|${AYER}|-|ambos`)
    expect((filtro().getByRole('button', { name: 'Período siguiente' }) as HTMLButtonElement).disabled).toBe(true)
    tocar('Período anterior')
    await que('resumen|2026-11-16|2026-11-16|-|ambos')
    tocar('Período siguiente')
    await que(`resumen|${AYER}|-|ambos`)
  })
})

describe('el cajón y el «Atrás» del teléfono', () => {
  const cajon = () => screen.queryByRole('dialog', { name: 'Período' })
  const elegir = (n: string) => fireEvent.click(within(cajon()!).getByRole('button', { name: n }))
  const sinCajon = () => waitFor(() => expect(cajon()).toBeNull())
  /** Llega a Ventas desde otra pantalla: si sobra un paso, el «Atrás» no sale; si falta, sale de más. */
  const entrar = async () => {
    abrir('/caja')
    fireEvent.click(within(barraInferior()).getByRole('link', { name: /Ventas/ }))
    await que(`resumen|${AYER}|-|ambos`)
  }
  const atras = () => act(() => nav.ir(-1))

  it('lo cierra y sigue en la pestaña; otro «Atrás» recién sale', async () => {
    await entrar()
    tocar(/^Más/)
    expect(cajon()).not.toBeNull()
    expect(nav.url).toBe('/ventas')
    atras()
    await sinCajon()
    await que(`resumen|${AYER}|-|ambos`)
    atras()
    await screen.findByText('otra pantalla')
  })

  it.each([
    ['«Atrás»', atras],
    ['Listo', () => elegir('Listo')],
    ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
    ['tocar afuera', () => fireEvent.click(document.querySelector('.vt-velo')!)],
    ['dos toques en «Listo»', () => { const b = within(cajon()!).getByRole('button', { name: 'Listo' }); act(() => { b.click(); b.click() }) }],
  ])('cerrarlo con %s conserva lo elegido y no deja pasos de más', async (_, cerrar) => {
    await entrar()
    tocar(/^Más/)
    elegir('Temporada')
    elegir('Semana')
    expect(cajon()).not.toBeNull()
    cerrar()
    await sinCajon()
    await que(`resumen|${SEMANA}|-|ambos`)
    tocar(/cambiar$/)
    cerrar()
    await sinCajon()
    await que(`resumen|${SEMANA}|-|ambos`)
    atras()
    await screen.findByText('otra pantalla')
  })

  it('«Hoy → En vivo» desde el cajón: «Atrás» vuelve a la pestaña, sin el cajón', async () => {
    await entrar()
    tocar(/^Más/)
    elegir('Hoy → En vivo')
    await que('envivo|santa-teresa')
    atras()
    await que(`resumen|${AYER}|-|ambos`)
    expect(cajon()).toBeNull()
    atras()
    await screen.findByText('otra pantalla')
  })

  it('elegir en el cajón y seguir a «Hoy → En vivo»: «Atrás» vuelve a lo elegido, sin pasos de más', async () => {
    await entrar()
    tocar(/^Más/)
    elegir('Semana')
    elegir('Hoy → En vivo')
    await que('envivo|santa-teresa')
    atras()
    await que(`resumen|${SEMANA}|-|ambos`)
    expect(cajon()).toBeNull()
    atras()
    await screen.findByText('otra pantalla')
  })
})

describe('los botones y las fechas', () => {
  it('con las flechas se llega a otro día: «Ayer» deja de estar puesto, y tocarlo vuelve a ayer', async () => {
    abrir('/ventas')
    await que(`resumen|${AYER}|-|ambos`)
    expect(filtro().getByRole('button', { name: 'Ayer' }).getAttribute('aria-pressed')).toBe('true')
    tocar('Período anterior')
    await que('resumen|2026-11-16|2026-11-16|-|ambos')
    expect(filtro().getByRole('button', { name: 'Ayer' }).getAttribute('aria-pressed')).toBe('false')
    expect(filtro().getByText('Lun 16 nov')).toBeTruthy()
    tocar('Ayer')
    await que(`resumen|${AYER}|-|ambos`)
  })
  it('tocar el que ya está puesto vuelve al actual', async () => {
    abrir('/ventas?tab=resumen&p=mes&d=2026-09-10')
    await que('resumen|2026-09-01|2026-09-30|-|ambos')
    tocar('Mes')
    await que(`resumen|${MES}|-|ambos`)
  })
  it('«Más» muestra el que está puesto cuando no es uno de los cuatro', async () => {
    abrir('/ventas?tab=resumen&p=quincena')
    await que('resumen|2026-11-16|2026-11-17|-|ambos')
    expect(filtro().getByRole('button', { name: /^Quincena/ }).getAttribute('aria-pressed')).toBe('true')
  })
  it('el cajón: el foco entra, Escape cierra y el foco vuelve; se elige y queda abierto hasta «Listo»', async () => {
    abrir('/ventas')
    await que(`resumen|${AYER}|-|ambos`)
    const mas = filtro().getByRole('button', { name: /^Más/ })
    mas.focus()
    fireEvent.click(mas)
    const d = screen.getByRole('dialog', { name: 'Período' })
    expect(d.contains(document.activeElement)).toBe(true)
    fireEvent.click(within(d).getByRole('button', { name: 'Temporada' }))
    await waitFor(() => expect(nav.url).toContain('p=temporada'))
    expect(screen.getByRole('dialog', { name: 'Período' })).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect((document.activeElement as HTMLElement).className).toBe('vt-preset')
  })
  it('el cajón no deja salir el foco: Tab en el último va al primero, y Shift+Tab al revés', async () => {
    abrir('/ventas')
    await que(`resumen|${AYER}|-|ambos`)
    tocar(/^Más/)
    const botones = within(screen.getByRole('dialog', { name: 'Período' })).getAllByRole('button')
    const [primero, ultimo] = [botones[0], botones.at(-1)!]
    expect(ultimo.textContent).toBe('Listo')
    // Recién abierto, el foco está en el cajón: Shift+Tab no se escapa a la página de atrás.
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(ultimo)
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(primero)
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(ultimo)
    // En el medio, el Tab es el del navegador.
    botones[2].focus()
    expect(fireEvent.keyDown(document, { key: 'Tab' })).toBe(true)
    expect(document.activeElement).toBe(botones[2])
  })
  it('un rango mal puesto avisa y muestra «Ayer»', async () => {
    abrir('/ventas?tab=resumen&p=rango&desde=2026-11-10')
    await que(`resumen|${AYER}|-|ambos`)
    expect(screen.getByText('Elegí las dos fechas del rango.')).toBeTruthy()
  })
})

describe('textos cortos (puro)', () => {
  const de = (o: Partial<EstadoBarra>) => periodoDeBarra({ tipo: 'ayer', ...o }, '2026-11-18').periodo
  it('fechas y comparación', () => {
    expect(fechasDelPeriodo(de({}))).toBe('Mar 17 nov')
    expect(comparacionCorta(de({}), ['anteriorEquivalente', 'anioMismoDiaSemana'])).toBe('vs mar 10 nov y vs mar 18 nov 2025')
    expect(fechasDelPeriodo(de({ tipo: 'mes', dia: '2026-11-17' }))).toBe('1–17 nov · hasta ayer')
    expect(fechasDelPeriodo(de({ tipo: 'mes', dia: '2026-10-17' }))).toBe('1–31 oct')
    expect(fechasDelPeriodo(de({ tipo: 'temporada' }))).toMatch(/^\S.* 2026 · .*hasta ayer$/)
    expect(comparacionCorta(de({ tipo: 'ayer', dia: '2024-01-10' }), ['anioMismasFechas'])).toBe('sin datos del año pasado')
  })
  it('tocar otro tipo sigue mirando el mismo momento, como antes; «Ayer» siempre es ayer', () => {
    const e: EstadoBarra = { local: null, tipo: 'semana', dia: '2026-10-07', comparar: 'ambos' }
    expect(tocarPeriodo(e, de(e), 'mes')).toMatchObject({ tipo: 'mes', dia: '2026-10-11' })
    expect(tocarPeriodo(e, de(e), 'ayer')).toMatchObject({ tipo: 'ayer', dia: undefined })
  })
})
