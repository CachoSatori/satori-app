// @vitest-environment happy-dom
//
// E5 (22-dic): el Inicio carga en orden y no se mueve. Tarjetas reales; la base simulada dice qué hay en vuelo.
// Regla: un fallo o algo sin leer nunca dice «Todo en orden» ni cero. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { Paso } from '../shared/fe/comprasInicio'
import { MemoryRouter, useLocation } from 'react-router-dom'

const H = vi.hoisted(() => ({
  id: 'p1', rol: 'owner', local: 'local-a' as string | null,
  enVuelo: new Set<string>(), juntas: [] as string[][], orden: [] as string[],
  /** Lecturas que no contestan hasta que la prueba las suelte. */
  trabadas: new Map<string, Promise<void>>(),
  alAsegurar: () => {},
  resp: {} as Record<string, unknown>,   // una respuesta Error = falla
}))
// 307: sin conteos por cerrar (lo cubre HomePage.render.test.tsx)
const PEDIR = vi.hoisted(() => ({ pedidosDeHoy: vi.fn(async (): Promise<unknown> => []), pedidosDeHoyGuardados: () => null }))
vi.mock('../shared/api/invQuePedir', () => PEDIR)   // 310
vi.mock('../shared/api/invCierre', () => ({ cierresPendientes: async () => [] }))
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
  asegurarLocalParaRol: async () => { H.alAsegurar() }, localActual: () => H.local,
  getExcepcionesAbiertas: () => leer('excepciones', 0), getAlertasInicio: () => leer('alertasClub', []),
  getCumpleProximos: () => leer('cumples', { activo: false, socios: [] }), getCumplesEnviados: () => leer('enviados', []),
}))
// La fila de compras: `resp.compras` es cuántas cosas por renglón, un Error (fallan todos los pasos) o, en `resp['compras:<paso>']`, uno solo.
vi.mock('./leerCompras', async () => {
  const { hechoDePrueba } = await import('./comprasDePrueba')
  return { leerPaso: async (paso: Paso, rol: string) => {
    // 'vencidas' es pesada y va en su lugar; recetas, ingesta y contenido van por el carril de las livianas
    const r = await leer(paso === 'vencidas' ? 'vencidas' : ['recetas', 'ingesta', 'contenido'].includes(paso) ? 'livianas' : 'compras', H.resp.compras ?? {})
    if (H.resp[`compras:${paso}`] instanceof Error) throw H.resp[`compras:${paso}`]
    return { ...hechoDePrueba(paso, rol, r as object), ...(H.resp[`compras:${paso}`] as object) }
  } }
})
vi.mock('../shared/api/cambiosProveedores', () => ({
  leerVistoRemoto: async () => null, marcarVistoRemoto: async () => {}, leerCambiosProveedores: () => leer('proveedores', { filas: [], nombres: {}, hayMas: false, siguienteEn: null }),
}))

import HomePage from './HomePage'
import { olvidarComprasInicio } from '../shared/fe/comprasInicio'
import { olvidarAlertaInicio } from './alertaInicio'
import { claveClub, olvidarCuentaClub } from './clubInicio'
import { TOPE_MS } from './colaInicio'

const PESADAS = ['caja', 'excepciones', 'alertasClub', 'vencidas', 'cumples', 'compras']
function Donde() { const l = useLocation(); return <i data-testid="donde">{l.pathname + l.search}</i> }
const arbol = () => <MemoryRouter><HomePage /><Donde /></MemoryRouter>
const enOrden = () => screen.queryByText('Nada tuyo pendiente.') ?? screen.queryByText('Nada tuyo pendiente')
const trabar = (que: string) => { let soltar = () => {}; H.trabadas.set(que, new Promise<void>(r => { soltar = r })); return () => act(async () => { H.trabadas.delete(que); soltar() }) }
const lugares = () => [...document.querySelectorAll('[data-fila]')].map(e => e.getAttribute('data-fila'))
const fila = (id: string) => document.querySelector<HTMLElement>(`[data-fila="${id}"]`)!
const linea = (id: string) => fila(id).firstElementChild as HTMLElement
const veces = (que: string) => H.orden.filter(x => x === que).length

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-17T21:00:00Z'))   // martes 15:00 CR
  H.id = 'p1'; H.rol = 'owner'; H.local = 'local-a'; olvidarComprasInicio(); H.enVuelo.clear(); H.juntas = []; H.orden = []; H.trabadas.clear(); H.resp = {}; H.alAsegurar = () => {}
  olvidarAlertaInicio(); localStorage.clear(); sessionStorage.clear()
})
afterEach(async () => { vi.useRealTimers(); await act(async () => { await new Promise(r => setTimeout(r, 20)) }); cleanup(); vi.useRealTimers() })

describe('Inicio · en orden y de a una (E5)', () => {
  it('lo del día primero; las pesadas después, en orden y nunca dos en vuelo', async () => {
    render(arbol())
    await waitFor(() => expect(enOrden()).toBeTruthy())
    expect(H.orden.indexOf('dia')).toBeLessThan(H.orden.indexOf('caja'))
    expect(H.orden.filter(x => PESADAS.includes(x))).toEqual(PESADAS.slice(0, 5))
    cleanup(); localStorage.clear(); H.orden = []; H.juntas = []; H.rol = 'contador'
    render(arbol())
    await waitFor(() => expect(enOrden()).toBeTruthy())
    expect(H.orden.filter(x => PESADAS.includes(x))).toEqual(['compras', 'compras', 'compras'])   // cruce, líneas y precios: de a una
    for (const j of H.juntas) expect(j.filter(x => PESADAS.includes(x)).length).toBeLessThanOrEqual(1)
    for (const j of H.juntas) expect(j.filter(x => PESADAS.includes(x)).length).toBeLessThanOrEqual(1)
  })
  it('si se sale con la fila a medias, lo que no salió no se pide', async () => {
    const soltar = trabar('caja')
    const { unmount } = render(arbol())
    await waitFor(() => expect(H.orden).toContain('caja'))
    unmount(); await soltar()
    await new Promise(r => setTimeout(r, 20))
    expect(veces('excepciones') + veces('compras') + veces('cumples')).toBe(0)
  })
})

describe('Inicio · un fallo o algo sin leer nunca dice «Todo en orden» (E5)', () => {
  it.each([['excepciones'], ['alertasClub'], ['vencidas'], ['cumples'], ['proveedores'], ['caja']])('mientras falta %s, no lo dice', async que => {
    const soltar = trabar(que)
    render(arbol())
    await waitFor(() => expect(H.enVuelo.has(que)).toBe(true))
    await act(async () => { await new Promise(r => setTimeout(r, 30)) })
    expect(enOrden()).toBeNull()
    expect(screen.getByText('Revisando el día…')).toBeTruthy()
    await soltar()
    await waitFor(() => expect(enOrden()).toBeTruthy())
  })
  it.each([['excepciones'], ['alertasClub'], ['vencidas'], ['livianas'], ['cumples'], ['proveedores'], ['caja']])('si falla %s: «sin comprobar»', async que => {
    H.resp[que] = new Error('sin conexión')
    render(arbol())
    await waitFor(() => expect(screen.getByText(/^No se pudo comprobar todo/)).toBeTruthy())
    await waitFor(() => expect(H.orden).toContain('cumples'))
    await act(async () => { await new Promise(r => setTimeout(r, 20)) })
    expect(enOrden()).toBeNull()
    expect(screen.getAllByText('sin comprobar').length).toBeGreaterThan(0)
  })
  // Lo que contesta después del tope de 45 s se ignora: la fila sigue en «sin comprobar», nunca pasa a «nada».
  it.each([['enviados', 'cumples'], ['cumples', 'cumples'], ['proveedores', 'proveedores'], ['alertasClub', 'club'], ['excepciones', 'club']])(
    'si %s contesta después del tope, sigue «sin comprobar»', async (que, donde) => {
      vi.useRealTimers(); vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-17T21:00:00Z'))
      const pasar = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
      H.resp.cumples = { activo: true, location_id: 'local-a', dias_antes: 7, beneficio: 'postre', socios: [{ miembro_id: 'm1', nombre: 'Ana Prueba', faltan: 0, con_whatsapp: true }] }
      const soltar = trabar(que)
      render(arbol())
      await pasar(TOPE_MS + 1000)
      const dice = () => linea(donde).textContent
      expect(dice()).toContain('sin comprobar')
      await soltar(); await pasar(1000)
      expect(dice()).toContain('sin comprobar')
      expect(enOrden()).toBeNull()
    })
  it('una cuenta del Club que no es un número no es cero', async () => {
    H.resp.excepciones = null
    render(arbol())
    await waitFor(() => expect(screen.getByText('No se pudo comprobar todo — mirá los avisos de abajo.')).toBeTruthy())
  })
})

describe('Inicio · una fila pareja por tarjeta (E5)', () => {
  it.each([
    ['owner', ['compras', 'proveedores', 'club', 'cumples']], ['contador', ['compras', 'proveedores']],
    ['manager', ['compras', 'club', 'cumples']], ['barman', []],
  ])('%s: las mismas filas desde el arranque; «revisando…» y después «nada»', async (rol, esperadas) => {
    H.rol = rol
    render(arbol())
    expect(lugares()).toEqual(esperadas)
    if (rol === 'barman') return
    expect(linea('compras').textContent).toBe('Compras, stock y recetas\u00a0revisando…')
    await waitFor(() => expect(linea('compras').textContent).toBe(`Compras, stock y recetas${rol === 'manager' ? 'De lo que ya llegó · ' : ''}leído 15:00nada›`))
    // al encargado, que no puede leer si las facturas entran, no se le afirma que está todo
    await waitFor(() => expect(document.querySelector('.inicio-frase')!.textContent).not.toBe('Revisando el día…'))
    expect(document.querySelector('.inicio-frase')!.textContent).toBe(rol === 'manager' ? 'Sin pendientes de lo que ya llegó. Lo de otros no se leyó acá.' : 'Nada tuyo pendiente. Lo de otros no se leyó acá.')
    expect(!!enOrden()).toBe(rol !== 'manager')
    expect(lugares()).toEqual(esperadas)
    for (const id of esperadas) { expect(linea(id).textContent).toMatch(/nada›?$/); expect(linea(id).classList.contains('inicio-fila-linea')).toBe(true) }
  })
  it('con contenido dice cuántas cosas y se abre ahí mismo: los renglones suman el titular y llevan a donde se resuelve', async () => {
    H.rol = 'contador'; H.resp.compras = { lineas: 2, precios: 8 }
    render(arbol())
    await waitFor(() => expect(linea('compras').textContent).toBe('Compras, stock y recetasleído 15:0010 cosas›'))
    expect(fila('compras').querySelector<HTMLElement>('.inicio-fila-panel')!.hidden).toBe(true)
    fireEvent.click(linea('compras'))
    expect(linea('compras').getAttribute('aria-expanded')).toBe('true')
    const nums = [...fila('compras').querySelectorAll('[data-cosas]')].map(e => Number(e.getAttribute('data-cosas')))
    expect(nums).toEqual([2, 8])
    expect(screen.getByTestId('compras-suma').textContent).toBe('10 cosas · 2 temas')
    expect(document.querySelector('.inicio-frase')!.textContent).toBe('Nada urgente hoy. Abajo: 10 cosas en compras, stock y recetas.')
  })
  const vencidas = (viejas: number, sin_pago = 0, viejas_sin_pago = 0) => ({ sueltas: { total: 12, sin_foto: 12 - sin_pago, sin_pago, emisor: 0, viejas, viejas_sin_pago, locales: [] } })
  it('dueño: lo que nadie resolvió le sale en rojo en «Para hacer hoy», sin abrir nada y sin sumar en su fila', async () => {
    H.resp['compras:vencidas'] = vencidas(4); H.resp.compras = { recetas: 5 }
    render(arbol())
    const boton = (await screen.findByText('Revisar las facturas sueltas')).closest('button')!
    expect(boton.textContent).toBe('Revisar las facturas sueltas12 en total: 12 sin foto4 de más de 7 días›')
    expect(boton.querySelector('.pildora-malo')).toBeTruthy()
    await waitFor(() => expect(linea('compras').textContent).toContain('5 cosas'))
    await waitFor(() => expect(document.querySelector('.inicio-frase')!.textContent).toBe('Hay una cosa para resolver hoy. Abajo: 5 cosas en compras, stock y recetas.'))
  })
  it('dueño: al reintentar, mientras no se sabe si hay vencidas, lo de hoy no está leído', async () => {
    H.resp.vencidas = new Error('x')
    render(arbol())
    await waitFor(() => expect(linea('compras').textContent).toMatch(/Reintentar$/))
    delete H.resp.vencidas
    const soltar = trabar('vencidas')
    fireEvent.click(linea('compras'))
    await waitFor(() => expect(H.enVuelo.has('vencidas')).toBe(true))
    expect(document.querySelector('.inicio-frase')!.textContent).toBe('Revisando el día…')
    await soltar()
    await waitFor(() => expect(enOrden()).toBeTruthy())
  })
  it('dueño: 308, con la espera propia; y sin vencidas, nada', async () => {
    H.resp['compras:vencidas'] = vencidas(1, 12, 1)
    render(arbol())
    expect((await screen.findByText('Revisar las facturas sueltas')).closest('button')!.textContent).toContain('1 sin pago con su espera vencida hace más de 7 días1 atrasada')
    cleanup(); localStorage.clear(); H.resp['compras:vencidas'] = vencidas(0)
    render(arbol())
    await waitFor(() => expect(enOrden()).toBeTruthy())
    expect(screen.queryByText('Revisar las facturas sueltas')).toBeNull()
  })
  it.each([['manager'], ['contador']])('%s: ese renglón no le sale', async rol => {
    H.rol = rol; H.resp['compras:vencidas'] = vencidas(4)
    render(arbol())
    await waitFor(() => expect(linea('compras').textContent).toMatch(/nada›$/))
    expect(H.orden).not.toContain('vencidas'); expect(screen.queryByText('Revisar las facturas sueltas')).toBeNull()
  })
  it.each([['owner'], ['manager'], ['contador']])('%s: «A cargo de otros» está a la vista sin abrir nada, sin número, y lleva a «Pendientes» ya abierto', async rol => {
    H.rol = rol
    render(arbol())
    const otros = document.querySelector('[data-otros] button')!
    expect(otros.textContent).toBe('A cargo de otrosver en «Pendientes»›')
    expect(otros.closest('[hidden]')).toBeNull()
    await waitFor(() => expect(linea('compras').textContent).toMatch(/nada›$/))
    fireEvent.click(otros)
    expect(screen.getByTestId('donde').textContent).toBe('/inventario?vista=pendientes&otros=1')
  })
  it('encargado: con facturas vencidas el titular lo dice, y hasta leerlas no dice «Nada urgente»', async () => {
    H.rol = 'manager'; H.resp.compras = { 'sin-foto': 22 }; H.resp['compras:cruce'] = { vieja: 54, vencida: true }
    const soltar = trabar('compras')
    render(arbol())
    await waitFor(() => expect(document.querySelector('.inicio-frase')!.textContent).toBe('Revisando el día… Falta leer compras, stock y recetas.'))
    await soltar()
    await waitFor(() => expect(document.querySelector('.inicio-frase')!.textContent).toBe('Hay facturas sin foto ni pago hace más de 7 días. Abajo: 22 cosas en compras, stock y recetas.'))
    expect(document.body.textContent).not.toContain('Nada urgente')
  })
  it('dueño: si no se pudo releer, el rojo se queda con su hora; también mientras reintenta', async () => {
    H.resp['compras:vencidas'] = vencidas(4)
    render(arbol()); await screen.findByText('Revisar las facturas sueltas'); await waitFor(() => expect(H.enVuelo.size).toBe(0))
    cleanup(); vi.setSystemTime(Date.now() + 6 * 60_000); H.resp['compras:vencidas'] = new Error('x')
    render(arbol())
    const rojo = () => screen.queryByText('Revisar las facturas sueltas')?.closest('button')?.textContent
    await waitFor(() => expect(rojo()).toContain('12 sin foto · leído 15:00, no se pudo releer4 de más de 7 días'))
    await waitFor(() => expect(document.querySelector('.inicio-frase')!.textContent).toBe('Hay una cosa para resolver hoy y algo sin comprobar.'))
    const soltar = trabar('vencidas'); H.resp['compras:vencidas'] = vencidas(0)
    fireEvent.click(linea('compras'))
    expect(rojo()).toContain('4 de más de 7 días')
    await soltar(); await waitFor(() => expect(rojo()).toBeUndefined())
  })
  it('lo de hoy no espera a la fila de compras: la frase sale antes y dice qué falta', async () => {
    H.rol = 'contador'
    const soltar = trabar('compras')
    render(arbol())
    await waitFor(() => expect(document.querySelector('.inicio-frase')!.textContent).toBe('Nada urgente hoy. Falta leer compras, stock y recetas.'))
    expect(enOrden()).toBeNull()
    expect(linea('compras').textContent).toMatch(/revisando…$/)
    await soltar()
    await waitFor(() => expect(enOrden()).toBeTruthy())
  })
  it.each([['compras', 'livianas'], ['compras', 'vencidas'], ['proveedores', 'proveedores'], ['cumples', 'cumples'], ['club', 'alertasClub'], ['club', 'excepciones']])(
    'error en %s: «sin comprobar · Reintentar», y tocarla vuelve a leer', async (id, que) => {
      H.resp[que] = new Error('sin conexión')
      render(arbol())
      await waitFor(() => expect(linea(id).textContent).toMatch(/sin comprobarReintentar$/))
      delete H.resp[que]
      fireEvent.click(linea(id))
      expect(linea(id).textContent).toMatch(/revisando…$/)
      await waitFor(() => expect(linea(id).textContent).toMatch(/nada›?$/))
      await waitFor(() => expect(enOrden()).toBeTruthy())
      expect(veces(que)).toBe(que === 'livianas' ? 4 : 2)   // livianas: recetas e ingesta
    })
})

describe('Inicio · «Todo en orden.» mira también las filas (E5)', () => {
  const canje = { tipo: 'CANJE_SIN_CODIGO', ref: 'c', cantidad: 1, umbral: 0, fecha: '2026-11-17T12:00:00Z', detalle: { local: 'local-a' } }
  const frase = () => document.querySelector('.inicio-frase')!.textContent
  const leido = () => waitFor(() => expect(frase()).not.toMatch(/^Revisando|Falta leer/))

  it.each([['owner'], ['manager'], ['contador']])('%s: con contenido en la fila no dice «Todo en orden»', async rol => {
    H.rol = rol; H.resp.compras = { 'sin-foto': 12, recetas: 12, lineas: 12 }
    render(arbol()); await leido()
    expect(frase()).toBe('Nada urgente hoy. Abajo: 12 cosas en compras, stock y recetas.')
    expect(enOrden()).toBeNull()
  })
  it('las facturas atrasadas avisan aunque no haya nada más; y si no se pudo saber, «sin comprobar»', async () => {
    H.resp['compras:ingesta'] = { ingesta: { texto: 'hace 9 h', alerta: true, ultima: 'hace 9 h' } }
    render(arbol()); await leido()
    expect(frase()).toBe('Nada urgente hoy. Abajo: facturas electrónicas atrasadas.')
    expect(linea('compras').textContent).toBe('Compras, stock y recetasFacturas atrasadas · leído 15:00ver aviso›')
    cleanup(); localStorage.clear(); H.resp['compras:ingesta'] = new Error('x')
    render(arbol()); await leido()
    expect(frase()).toBe('No se pudo comprobar todo — mirá los avisos de abajo.')
  })
  it('un canje sin código, descontado de las excepciones, cuenta en la fila del Club (cerrada) y en la frase', async () => {
    H.resp = { excepciones: 1, alertasClub: [canje], compras: { recetas: 12 } }
    render(arbol()); await leido()
    expect(linea('club').textContent).toBe('Club1›')
    expect(linea('club').getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('Revisar las excepciones del Club')).toBeNull()
    expect(frase()).toBe('Nada urgente hoy. Abajo: 12 cosas en compras, stock y recetas y 1 aviso del Club.')
  })
  it('«Visto» con más de 50: mientras trae los siguientes dice «revisando…», y si no contesta, «sin comprobar»', async () => {
    const cambio = { id: 1, en: '2026-11-17T15:00:00Z', proveedor: 'Proveedor Ficticio', columna: 'name', antes: 'A', despues: 'B', por: null, rol: 'cajero' }
    H.resp.proveedores = { filas: [cambio], nombres: {}, hayMas: true, siguienteEn: '2026-11-17T16:00:00Z' }
    render(arbol()); await leido()
    fireEvent.click(linea('proveedores'))
    vi.useFakeTimers({ now: Date.now() })
    const soltar = trabar('proveedores')
    fireEvent.click(within(fila('proveedores')).getByText('Visto'))
    expect(linea('proveedores').textContent).toMatch(/revisando…$/)
    expect(frase()).toBe('Revisando el día…')
    await act(async () => { await vi.advanceTimersByTimeAsync(TOPE_MS + 100) })
    expect(linea('proveedores').textContent).toMatch(/sin comprobarReintentar$/)
    vi.useRealTimers(); await soltar()
  })
})

describe('Inicio · volver y colgarse (E5)', () => {
  it('al volver, lo del día sale enseguida aunque una pesada abandonada siga en vuelo; y la Caja no se baja dos veces', async () => {
    const soltar = trabar('caja')
    const { unmount } = render(arbol())
    await waitFor(() => expect(H.enVuelo.has('caja')).toBe(true))
    unmount(); H.orden = []
    render(arbol())
    await waitFor(() => expect(screen.getAllByText('Sin turno hoy').length).toBeGreaterThan(0))
    expect(H.enVuelo.has('caja')).toBe(true)
    expect(veces('excepciones')).toBe(0)     // las pesadas sí la esperan
    await soltar()
    await waitFor(() => expect(enOrden()).toBeTruthy())
    expect(veces('caja')).toBe(0)
    for (const j of H.juntas) expect(j.filter(x => PESADAS.includes(x)).length).toBeLessThanOrEqual(1)
  })
  it.each([['caja'], ['excepciones'], ['cumples'], ['proveedores']])('%s colgada: a los 45 s «sin comprobar» y las demás siguen', async que => {
    vi.useRealTimers(); vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-17T21:00:00Z'))
    const soltar = trabar(que)
    render(arbol())
    const pasar = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
    await pasar(TOPE_MS - 1000)
    expect(screen.getByText('Revisando el día…')).toBeTruthy()
    await pasar(2000)
    expect(screen.queryByText('Revisando el día…')).toBeNull()
    expect(screen.getByText(/^No se pudo comprobar todo/)).toBeTruthy()
    expect(enOrden()).toBeNull()
    expect(H.orden).toContain('cumples')
    vi.useRealTimers(); await soltar()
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
    expect(linea('club').textContent).toBe('Clubnada · cuenta de las 15:00')
  })
  it('guarda solo números, y un canje que ya no está en el bloque no destapa ni tapa otra excepción', async () => {
    H.resp.excepciones = 2; H.resp.alertasClub = [CANJE]
    await visita()
    expect(screen.getByText('1 excepción')).toBeTruthy()
    expect(localStorage.getItem(claveClub('p1', 'owner', 'local-a'))).toBe(JSON.stringify({ abiertas: 2, canjes: 1, en: Date.now() }))
    H.resp.alertasClub = [CANJE, { ...CANJE, ref: 'd' }]   // un canje nuevo no se descuenta de la cuenta vieja
    await volver(1)
    expect(screen.getByText('1 excepción')).toBeTruthy()
  })
  it('otro rol del mismo usuario no usa lo guardado', async () => {
    await visita(); H.rol = 'manager'; await volver(1)
    expect(veces('excepciones')).toBe(1)
  })
  it('lo guardado se busca con el local ya asegurado para el rol', async () => {
    H.resp.excepciones = 2
    H.alAsegurar = () => { H.local = 'local-a' }
    await visita(); H.local = 'local-ajeno'; await volver(1)
    expect(veces('excepciones')).toBe(0)
    expect(screen.getByText('2 excepciones')).toBeTruthy()
  })
  it('un fallo no se guarda, y otro local o salir del Club no usan lo guardado', async () => {
    H.resp.alertasClub = new Error('x')
    await visita()
    expect(localStorage.getItem(claveClub('p1', 'owner', 'local-a'))).toBeNull()
    H.resp = { excepciones: 2 }
    await volver(0); H.local = 'local-b'; await volver(1)
    expect(veces('excepciones')).toBe(1)
    olvidarCuentaClub(); await volver(1)
    expect(veces('excepciones')).toBe(1)
  })
  it('cambiar de usuario en la misma pestaña no muestra nada del anterior', async () => {
    H.resp = { excepciones: 2, alertasClub: [CANJE], compras: { recetas: 3 } }
    const { rerender } = await visita()
    await waitFor(() => expect(linea('compras').textContent).toContain('3 cosas'))
    H.id = 'p2'; H.orden = []; H.resp = {}
    const soltar = trabar('caja')
    rerender(arbol())
    expect(screen.queryByText('1 excepción')).toBeNull()
    expect(screen.queryByText('1 canje sin código sin resolver')).toBeNull()
    expect(linea('compras').textContent).toMatch(/revisando…$/)
    expect(screen.getByText('Revisando el día…')).toBeTruthy()
    await soltar()
    await waitFor(() => expect(enOrden()).toBeTruthy())
    expect(veces('excepciones')).toBe(1)
  })
})
