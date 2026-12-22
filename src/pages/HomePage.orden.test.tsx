// @vitest-environment happy-dom
//
// E5 (22-dic): el Inicio carga en orden y no se mueve. Tarjetas reales; la base simulada dice qué hay en vuelo.
// Regla: un fallo o algo sin leer nunca dice «Todo en orden» ni cero. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const H = vi.hoisted(() => ({
  id: 'p1', rol: 'owner', local: 'local-a' as string | null,
  enVuelo: new Set<string>(), juntas: [] as string[][], orden: [] as string[],
  /** Lecturas que no contestan hasta que la prueba las suelte. */
  trabadas: new Map<string, Promise<void>>(),
  resp: {} as Record<string, unknown>,   // una respuesta Error = falla
}))
vi.mock('../shared/hooks/useAuth', () => ({
  useAuth: () => ({ profile: { id: H.id, role: H.rol, is_active: true, full_name: 'Persona Ficticia' }, signOut: vi.fn() }),
}))
const leer = async (que: string, siempre: unknown) => {
  H.orden.push(que); H.enVuelo.add(que); H.juntas.push([...H.enVuelo])
  await new Promise(r => setTimeout(r, 1))
  await H.trabadas.get(que)
  H.enVuelo.delete(que)
  const r = que in H.resp ? H.resp[que] : siempre
  if (r instanceof Error) throw r
  return r
}
vi.mock('../shared/api/supabase', () => {
  const r = { data: null, count: 7, error: null }
  const cadena = (): unknown => new Proxy({ then: (ok: (v: unknown) => unknown) => Promise.resolve(r).then(ok) } as Record<string, unknown>,
    { get: (o, k) => (k in o ? o[k as string] : cadena) })
  // count 7 en procedimientos; movimientos por revisar, 0
  return { supabase: { from: (t: string) => {
    if (!H.orden.includes('dia')) H.orden.push('dia')
    if (t !== 'cash_movements') return cadena()
    const cero = { data: null, count: 0, error: null }
    const c = (): unknown => new Proxy({ then: (ok: (v: unknown) => unknown) => Promise.resolve(cero).then(ok) } as Record<string, unknown>,
      { get: (o, k) => (k in o ? o[k as string] : c) })
    return c()
  } } }
})
vi.mock('../shared/api/cash', () => ({ getCierresDia: async () => [], getAllCashMovements: () => leer('caja', []), getCashSessions: async () => [] }))
vi.mock('../shared/api/jornadasConVentas', () => ({ getJornadasConVentas: async () => [] }))
vi.mock('../modules/ventas/ventasFuente', () => ({ restarDias: (f: string) => f, ventasDelRango: async () => ({ dias: {}, pm: {} }) }))
vi.mock('../shared/api/club', () => ({
  asegurarLocalParaRol: async () => {}, localActual: () => H.local,
  getExcepcionesAbiertas: () => leer('excepciones', 0), getAlertasInicio: () => leer('alertasClub', []),
  getCumpleProximos: () => leer('cumples', { activo: false, socios: [] }), getCumplesEnviados: async () => [],
}))
vi.mock('../shared/api/feSueltas', () => ({
  getResumenSueltas: () => leer('sueltas', { ok: true, data: { total: 0, sin_foto: 0, emisor: 0, viejas: 0, locales: [] } }),
}))
vi.mock('../shared/api/cambiosProveedores', () => ({
  leerVistoRemoto: async () => null, marcarVistoRemoto: vi.fn(), leerCambiosProveedores: () => leer('proveedores', { filas: [], nombres: {}, hayMas: false, siguienteEn: null }),
}))
vi.mock('../shared/api/recetarioPublicar', () => ({
  misLocales: async () => ['local-a'], leerPropuestas: async () => ({ ok: true, dato: { propuestas: [] } }),
}))

import HomePage from './HomePage'
import { olvidarAlertaInicio } from './alertaInicio'
import { claveClub, olvidarCuentaClub } from './clubInicio'

const PESADAS = ['caja', 'excepciones', 'alertasClub', 'sueltas', 'cumples']
const arbol = () => <MemoryRouter><HomePage /></MemoryRouter>
const enOrden = () => screen.queryByText('Todo en orden.') ?? screen.queryByText('Todo en orden')
const trabar = (que: string) => { let soltar = () => {}; H.trabadas.set(que, new Promise<void>(r => { soltar = r })); return () => act(async () => { H.trabadas.delete(que); soltar() }) }
const lugares = () => [...document.querySelectorAll('.inicio-lugares [data-lugar]')].map(e => e.getAttribute('data-lugar'))
const veces = (que: string) => H.orden.filter(x => x === que).length

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-17T21:00:00Z'))   // martes 15:00 CR
  H.id = 'p1'; H.rol = 'owner'; H.local = 'local-a'; H.enVuelo.clear(); H.juntas = []; H.orden = []; H.trabadas.clear(); H.resp = {}
  olvidarAlertaInicio(); localStorage.clear(); sessionStorage.clear()
})
afterEach(async () => { await act(async () => { await new Promise(r => setTimeout(r, 20)) }); cleanup(); vi.useRealTimers() })

describe('Inicio · en orden y de a una (E5)', () => {
  it('lo del día primero; las pesadas después, en orden y nunca dos en vuelo', async () => {
    render(arbol())
    await waitFor(() => expect(enOrden()).toBeTruthy())
    expect(H.orden.indexOf('dia')).toBeLessThan(H.orden.indexOf('caja'))
    expect(H.orden.filter(x => PESADAS.includes(x))).toEqual(PESADAS)
    for (const j of H.juntas) expect(j.filter(x => PESADAS.includes(x)).length).toBeLessThanOrEqual(1)
  })
  it('si se sale con la fila a medias, lo que no salió no se pide', async () => {
    const soltar = trabar('caja')
    const { unmount } = render(arbol())
    await waitFor(() => expect(H.orden).toContain('caja'))
    unmount(); await soltar()
    await new Promise(r => setTimeout(r, 20))
    expect(veces('excepciones') + veces('sueltas') + veces('cumples')).toBe(0)
  })
})

describe('Inicio · un fallo o algo sin leer nunca dice «Todo en orden» (E5)', () => {
  it.each([['excepciones'], ['alertasClub'], ['sueltas'], ['cumples'], ['proveedores'], ['caja']])('mientras falta %s, no lo dice', async que => {
    const soltar = trabar(que)
    render(arbol())
    await waitFor(() => expect(H.enVuelo.has(que)).toBe(true))
    await act(async () => { await new Promise(r => setTimeout(r, 30)) })
    expect(enOrden()).toBeNull()
    expect(screen.getByText('Revisando el día…')).toBeTruthy()
    await soltar()
    await waitFor(() => expect(enOrden()).toBeTruthy())
  })
  it.each([['excepciones'], ['alertasClub'], ['sueltas'], ['cumples'], ['proveedores'], ['caja']])('si falla %s: «sin comprobar»', async que => {
    H.resp[que] = que === 'sueltas' ? { ok: false, error: 'x' } : new Error('sin conexión')
    render(arbol())
    await waitFor(() => expect(screen.getByText(/^No se pudo comprobar todo/)).toBeTruthy())
    await waitFor(() => expect(H.orden).toContain('cumples'))
    await act(async () => { await new Promise(r => setTimeout(r, 20)) })
    expect(enOrden()).toBeNull()
    expect(screen.getAllByText('sin comprobar').length).toBeGreaterThan(0)
  })
  it('una cuenta del Club que no es un número no es cero', async () => {
    H.resp.excepciones = null
    render(arbol())
    await waitFor(() => expect(screen.getByText('No se pudo comprobar todo — revisá Caja.')).toBeTruthy())
  })
})

describe('Inicio · lugar fijo de cada tarjeta (E5)', () => {
  it.each([
    ['owner', ['proveedores', 'sueltas', 'recetas', 'alertasClub', 'cumples']], ['contador', ['proveedores', 'sueltas', 'recetas']],
    ['manager', ['sueltas', 'alertasClub', 'cumples']], ['barman', []],
  ])('%s: los mismos lugares desde el arranque hasta el final', async (rol, esperados) => {
    H.rol = rol
    render(arbol())
    expect(lugares()).toEqual(esperados)
    if (rol === 'barman') return
    expect(screen.getByText('🧾 Facturas sueltas: revisando…')).toBeTruthy()
    expect(screen.queryByText('🧾 Sin facturas sueltas.')).toBeNull()
    await waitFor(() => expect(enOrden()).toBeTruthy())
    expect(lugares()).toEqual(esperados)
    expect(screen.getByText('🧾 Sin facturas sueltas.')).toBeTruthy()
  })
})

describe('Inicio · la cuenta del Club se guarda 5 minutos (E5)', () => {
  const CANJE = { tipo: 'CANJE_SIN_CODIGO', ref: 'c', cantidad: 1, umbral: 0, fecha: '2026-11-17T12:00:00Z', detalle: { local: 'local-a', miembro: 'Socio Ficticio' } }
  const visita = async () => { const v = render(arbol()); await waitFor(() => expect(screen.queryByText('Revisando el día…')).toBeNull()); await waitFor(() => expect(H.enVuelo.size).toBe(0)); return v }
  const volver = async (min: number) => { cleanup(); H.orden = []; vi.setSystemTime(Date.now() + min * 60_000); return visita() }

  it('al volver no la pide otra vez y dice de qué hora es; a los 5 minutos la relee', async () => {
    H.resp.excepciones = 2
    await visita()
    expect(screen.getByText('2 excepciones')).toBeTruthy()
    expect(screen.queryByText(/cuenta de las/)).toBeNull()
    await volver(3)
    expect(veces('excepciones')).toBe(0)
    expect(screen.getByText('2 excepciones')).toBeTruthy()
    expect(screen.getByText('Cuenta de las 15:00.')).toBeTruthy()
    await volver(3)
    expect(veces('excepciones')).toBe(1)
  })
  it('una cuenta guardada en cero también dice su hora', async () => {
    await visita(); await volver(3)
    expect(enOrden()).toBeTruthy()
    expect(screen.getByText('Excepciones del Club: cuenta de las 15:00.')).toBeTruthy()
  })
  it('guarda solo números, y un canje que ya no está en el bloque no destapa ni tapa otra excepción', async () => {
    H.resp.excepciones = 2; H.resp.alertasClub = [CANJE]
    await visita()
    expect(screen.getByText('1 excepción')).toBeTruthy()
    expect(localStorage.getItem(claveClub('p1', 'local-a'))).toBe(JSON.stringify({ abiertas: 2, canjes: 1, en: Date.now() }))
    H.resp.alertasClub = [CANJE, { ...CANJE, ref: 'd' }]   // un canje nuevo no se descuenta de la cuenta vieja
    await volver(1)
    expect(screen.getByText('1 excepción')).toBeTruthy()
  })
  it('un fallo no se guarda, y otro local o salir del Club no usan lo guardado', async () => {
    H.resp.alertasClub = new Error('x')
    await visita()
    expect(localStorage.getItem(claveClub('p1', 'local-a'))).toBeNull()
    H.resp = { excepciones: 2 }
    await volver(0); H.local = 'local-b'; await volver(1)
    expect(veces('excepciones')).toBe(1)
    olvidarCuentaClub(); await volver(1)
    expect(veces('excepciones')).toBe(1)
  })
  it('cambiar de usuario en la misma pestaña no muestra nada del anterior', async () => {
    H.resp = { excepciones: 2, alertasClub: [CANJE], sueltas: { ok: true, data: { total: 3, sin_foto: 3, emisor: 0, viejas: 0, locales: [] } } }
    const { rerender } = await visita()
    await waitFor(() => expect(screen.getByTestId('fe-sueltas-numero')).toBeTruthy())
    H.id = 'p2'; H.orden = []; H.resp = {}
    const soltar = trabar('caja')
    rerender(arbol())
    expect(screen.queryByText('1 excepción')).toBeNull()
    expect(screen.queryByText('1 canje sin código sin resolver')).toBeNull()
    expect(screen.queryByTestId('fe-sueltas-numero')).toBeNull()
    expect(screen.getByText('Revisando el día…')).toBeTruthy()
    await soltar()
    await waitFor(() => expect(enOrden()).toBeTruthy())
    expect(veces('excepciones')).toBe(1)
  })
})
