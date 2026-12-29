// @vitest-environment happy-dom
// La fila «Compras, stock y recetas» del Inicio contra «Pendientes», con la misma base ficticia y la API real: solo se reemplaza el
// cliente de Supabase. Los números tienen que ser los mismos, y mirar el Inicio no puede escribir nada.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Suspense } from 'react'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { Base } from '../modules/inventario/comprasFicticias.testutil'

const E = vi.hoisted(() => ({ base: null as unknown as Base, falla: new Set<string>(), leidas: [] as string[] }))
vi.mock('../shared/api/supabase', async () => ({ supabase: (await import('../modules/inventario/comprasFicticias.testutil')).clienteFicticio(E) }))
vi.mock('../shared/offline/cache', async o => ({ ...await o<object>(), cachedFetch: (_: string, f: () => Promise<unknown>) => f() }))

vi.mock('../shared/hooks/useAuth', () => { const profile = { id: 'u1', role: 'contador' }; return { useAuth: () => ({ profile }) } })

import { cierresPendientes } from '../shared/api/invCierre'
import { pedidosDeHoy } from '../shared/api/invQuePedir'
import { baseFicticia } from '../modules/inventario/comprasFicticias.testutil'
import InventarioModule from '../modules/inventario/InventarioModule'
import Pendientes from '../modules/inventario/Pendientes'
import RecetarioModule from '../modules/recetario/RecetarioModule'
import { claveCompras, guardarPaso, leerComprasGuardadas, MEMORIA_MS, olvidarComprasInicio, resumirCompras, veCompras } from '../shared/fe/comprasInicio'
import { ComprasInicio } from './ComprasInicio'
import { hechoDePrueba } from './comprasDePrueba'
import { useComprasInicio } from './useComprasInicio'

const rpc = () => E.base.rpc as Record<string, Record<string, unknown>>
const conRecetas = (n: number) => { E.base.rpc.recetario_propuestas = { local: 'local-a', propuestas: Array.from({ length: n }, (_, i) => ({ id: `r${i}`, receta: { id: `f${i}` }, estado: 'enviada', accion: 'asi_lo_hacemos' })), lotes: [] } }
function preparar(rol: string) {
  E.base = baseFicticia(rol)
  E.base.rpc.fe_sueltas_resumen = { total: 0, viejas: 0, locales: [] }
  E.base.rpc.fe_pago_exactas = E.base.rpc.fe_pago_exactas_unir
  conRecetas(0)
}
const irA = vi.fn()
function Fila({ rol, regreso = 0 }: { rol: string; regreso?: number }) {
  const { compras, reintentar } = useComprasInicio(rol, 'u1', true, regreso)
  return <><output data-estado={compras.estado} data-mal={compras.subMal} data-frase={compras.frase.join('|')}>{[compras.texto, compras.sub].join(' / ')}</output>
    <ComprasInicio compras={compras} onIr={irA} onReintentar={reintentar} /></>
}
const estado = () => document.querySelector('output')!.getAttribute('data-estado')
const dice = () => document.querySelector('output')!.textContent
const renglon = (id: string) => document.querySelector(`[data-renglon="${id}"]`)
const cosas = (id: string) => Number(renglon(id)?.querySelector('[data-cosas]')?.getAttribute('data-cosas') ?? 0)
const abrir = async (rol: string) => { const v = render(<Fila rol={rol} />); await waitFor(() => expect(estado()).not.toBe('cargando')); return v }

beforeEach(() => { localStorage.clear(); olvidarComprasInicio(); irA.mockReset(); E.falla = new Set(); E.leidas = []; preparar('contador') })
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('los mismos números que «Pendientes»', () => {
  it.each([
    ['contador', ['lineas', 'dos-fotos', 'pedir-fe', 'precios', 'contenido'], 148], ['manager', ['sin-foto'], 22],
  ])('%s', async (rol, ids, total) => {
    preparar(rol)
    await abrir(rol)
    const inicio = Object.fromEntries(ids.map(id => [id, cosas(id)]))
    // lo de abajo suma el titular
    const suma = [...document.querySelectorAll('[data-cosas]')].reduce((s, e) => s + Number(e.getAttribute('data-cosas')), 0)
    expect(suma).toBe(total)
    expect(dice()).toMatch(new RegExp(`^${total} cosas / `))
    if (rol === 'contador') expect(screen.getByTestId('compras-suma').textContent).toBe('148 cosas · 5 temas')
    // pedidos y conteo van en «Para hacer hoy»: acá no se repiten
    expect(renglon('pedidos')).toBeNull(); expect(renglon('conteo')).toBeNull()
    cleanup()
    render(<MemoryRouter><Pendientes rol={rol} usuario="u1" /></MemoryRouter>)
    await waitFor(() => expect(document.querySelector('[data-bloque="otros"] small')?.textContent).not.toBe('Leyendo…'))
    expect(screen.getByTestId('pendientes-suma').textContent).toMatch(rol === 'contador' ? /^148 cosas · 5 temas$/ : /^27 cosas/)   // el encargado, además, pedidos y conteo
    expect(Object.fromEntries(ids.map(id => [id, Number(document.querySelector(`[data-renglon-pendiente="${id}"] .pc-n`)?.textContent)]))).toEqual(inicio)
  })
  it('lo que está en plazo se dice y no suma; la más vieja va en la fila', async () => {
    preparar('manager'); await abrir('manager')
    expect(renglon('sin-foto')!.textContent).toContain('21 facturas · 1 proveedor sin factura física, con pagos por unir · aparte, 23 en plazo, la más vieja de 25 días')
    expect(dice()).toMatch(/Factura más vieja: hace 54 días · leído \d\d:\d\d$/)
  })
  it('el dueño: solo las recetas, con su camino; lo de otros, sin número y sin leerlo', async () => {
    preparar('owner'); conRecetas(3)
    await abrir('owner')
    expect(cosas('recetas')).toBe(3); expect(dice()).toMatch(/^3 cosas \/ leído/)
    expect(renglon('sin-foto')).toBeNull()
    fireEvent.click(renglon('recetas')!.querySelector('button')!); expect(irA).toHaveBeenLastCalledWith('/recetario?vista=publicar')
    expect(screen.queryByText('Abrir «Pendientes»')).toBeNull()
    cleanup()
    // y ahí llega abierto
    render(<MemoryRouter initialEntries={['/inventario?vista=pendientes&otros=1']}><Pendientes rol="owner" usuario="u1" /></MemoryRouter>)
    await waitFor(() => expect(screen.getByRole('button', { name: /A cargo de otros/ }).textContent).toContain('175 cosas'))
    expect(document.querySelectorAll('[data-renglon-pendiente]')).toHaveLength(8)
  })
  it.each(['contador', 'manager'])('%s: «Abrir «Pendientes»» lleva a su lista', async rol => {
    preparar(rol); await abrir(rol)
    fireEvent.click(screen.getByText('Abrir «Pendientes»')); expect(irA).toHaveBeenLastCalledWith('/inventario?vista=pendientes')
  })
})

describe('cada rol pide solo lo suyo, y mirar no escribe', () => {
  const SOLO_CONTADOR = ['inv_cola', 'inv_avisos_precio', 'inv_contenido_pendientes', 'fe_servicios', 'fe_servicio_pago_candidatos']
  it.each([
    ['manager', ['fe_pago_exactas', 'proveedor_sin_factura_fisica']],
    ['owner', ['fe_ingesta_resumen', 'fe_sueltas_resumen', 'mis_locales_estricto', 'recetario_propuestas']],
    ['contador', ['fe_ingesta_resumen', 'fe_pago_exactas', ...SOLO_CONTADOR]],
  ])('%s', async (rol, esperadas) => {
    preparar(rol)
    await abrir(rol)
    expect([...E.leidas].sort()).toEqual([...esperadas].sort())
    for (const escribe of ['fe_pago_exactas_unir', 'inv_compras_sincronizar', 'inv_foto_reglas_aplicar']) expect(E.leidas).not.toContain(escribe)
  })
  it('los demás no ven la fila', () => {
    expect(['owner', 'manager', 'contador', 'cajero', 'salonero', 'cocina', '', 'toString'].filter(veCompras)).toEqual(['owner', 'manager', 'contador'])
  })
})

describe('ningún cero que mienta', () => {
  it.each([
    ['fe_pago_exactas', ['dos-fotos', 'pedir-fe']], ['fe_servicios', ['dos-fotos']], ['fe_servicio_pago_candidatos', ['dos-fotos']],
    ['inv_cola', ['lineas']], ['inv_avisos_precio', ['precios']], ['inv_contenido_pendientes', ['contenido']],
  ])('si falla %s, ese renglón dice «sin comprobar», no suma, no se guarda y se puede reintentar', async (que, ids) => {
    E.falla = new Set([que])
    await abrir('contador')
    for (const id of ids) { expect(renglon(id)!.textContent).toContain('sin comprobar'); expect(cosas(id)).toBe(0) }
    expect(screen.getByTestId('compras-suma').textContent).toContain(`${ids.length} sin comprobar`)
    E.falla = new Set(); E.leidas = []
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await waitFor(() => expect(estado()).not.toBe('cargando'))
    expect(document.body.textContent).not.toContain('sin comprobar')
    expect(dice()).toMatch(/^148 cosas/)
    expect(E.leidas).toContain(que)
    // lo que ya se había leído bien no se pide otra vez
    if (que !== 'inv_cola') expect(E.leidas).not.toContain('inv_cola')
  })
  it('sin nada que contar: si algo falló, «fallo»; si se leyó todo, «nada»', async () => {
    preparar('owner')
    E.falla = new Set(['fe_ingesta_resumen'])
    await abrir('owner'); expect(estado()).toBe('fallo')
    E.falla = new Set(); fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await waitFor(() => expect(estado()).toBe('nada'))
  })
})

describe('lo vencido se ve sin abrir nada', () => {
  const vencidas = (n: number) => { E.base.rpc.fe_sueltas_resumen = { total: 12, sin_foto: 12, viejas: n, locales: [] } }
  it('dueño: sale de la lectura de siempre, no suma en su fila; si no se pudo leer, «sin comprobar»', async () => {
    preparar('owner'); vencidas(4)
    const { result } = renderHook(() => useComprasInicio('owner', 'u1', true, 0))
    expect(result.current.compras.faltanVencidas).toBe(true)
    await waitFor(() => expect(result.current.compras.estado).toBe('nada'))
    expect(result.current.compras).toMatchObject({ cosas: 0, faltanVencidas: false, sueltas: { viejas: 4, total: 12 } })
    cleanup(); localStorage.clear(); E.falla = new Set(['fe_sueltas_resumen'])
    await abrir('owner')
    expect(estado()).toBe('fallo'); expect(document.body.textContent).toContain('No se pudo leer si hay facturas vencidas a cargo de otros.')
  })
  const soloEnPlazo = (dias: number) => {
    preparar('manager')
    const c = rpc().fe_pago_exactas.cruce as { hoy: string; comprobantes: Record<string, unknown>[]; recepciones: unknown[] }
    c.comprobantes = c.comprobantes.filter(x => x.estado === 'espera_recepcion').slice(0, 1).map(x => ({ ...x, fecha_emision: new Date(Date.parse(c.hoy) - dias * 86_400_000).toISOString().slice(0, 10) }))
  }
  it.each([[7, 'nada', false], [8, 'hay', true]])('encargado: una suelta de %i días, todavía en plazo, no suma: %s', async (dias, que, roja) => {
    soloEnPlazo(dias)
    const { result } = renderHook(() => useComprasInicio('manager', 'u1', true, 0))
    await waitFor(() => expect(result.current.compras.estado).toBe(que))
    expect(result.current.compras).toMatchObject({ cosas: 0, subMal: roja, frase: roja ? ['1 factura en plazo, la más vieja de 8 días'] : [], vencida: roja })
    if (roja) expect(result.current.compras.sub).toMatch(/^Factura más vieja: hace 8 días · \d\d:\d\d$/)
  })
  it('encargado: 20 en plazo de 25 días: fila, frase y renglón dicen por qué está en rojo', async () => {
    soloEnPlazo(25)
    const c = rpc().fe_pago_exactas.cruce as { comprobantes: Record<string, unknown>[] }
    c.comprobantes = Array.from({ length: 20 }, (_, i) => ({ ...c.comprobantes[0], id: `pl${i}` }))
    await abrir('manager')
    expect(dice()).toMatch(/^20 en plazo \/ Factura más vieja: hace 25 días/)
    expect(document.querySelector('output')!.getAttribute('data-frase')).toBe('20 facturas en plazo, la más vieja de 25 días')
    expect(renglon('sin-foto')!.textContent).toContain('Nada con el plazo cumplido · 20 en plazo, la más vieja de 25 días')
    expect(document.body.textContent).not.toContain('Nada pendiente')
  })
  it('encargado, sin la 308: no suma y dice «sin comprobar», pero lo vencido avisa igual', async () => {
    preparar('manager'); E.falla = new Set(['proveedor_sin_factura_fisica'])
    await abrir('manager')
    expect(estado()).toBe('hay'); expect(dice()).toBe('ver aviso / Sin comprobar · más vieja: hace 54 días')
    expect(document.querySelector('output')!.getAttribute('data-mal')).toBe('true')
    expect(renglon('sin-foto')!.textContent).toMatch(/Hay \d+ sin foto ni pago, la más vieja de 54 días\..*sin comprobar/); expect(cosas('sin-foto')).toBe(0)
  })
})

describe('200 sin la forma esperada no es cero', () => {
  const DE: [string, string, string | null][] = [['contador', 'inv_cola', 'lineas'], ['contador', 'inv_avisos_precio', 'precios'], ['contador', 'inv_contenido_pendientes', 'contenido'], ['contador', 'fe_servicios', 'dos-fotos'],
    ['contador', 'fe_servicio_pago_candidatos', 'dos-fotos'], ['contador', 'fe_pago_exactas', 'pedir-fe'], ['contador', 'fe_ingesta_resumen', null], ['owner', 'fe_sueltas_resumen', null], ['owner', 'recetario_propuestas', 'recetas'],
    ['owner', 'mis_locales_estricto', 'recetas'], ['manager', 'fe_pago_exactas', 'sin-foto']]
  it.each(DE.flatMap(([rol, fn, id]) => [null, [], {}].map(x => [rol, fn, JSON.stringify(x), id] as const)))('%s · %s = %s: «sin comprobar»', async (rol, fn, crudo, id) => {
    preparar(rol); E.base.rpc[fn] = JSON.parse(crudo)
    await abrir(rol)
    expect(document.body.textContent).toContain('sin comprobar'); expect(estado()).not.toBe('nada')
    if (id) expect(renglon(id)!.textContent).toContain('sin comprobar')
  })
  it('el cruce sin su lista de facturas, tampoco', async () => {
    preparar('manager'); E.base.rpc.fe_pago_exactas = { cruce: { hoy: '2026-12-29', avisos_locales: [], recepciones: [] } }
    await abrir('manager'); expect(estado()).toBe('fallo')
  })
  it.each([[{ grupos: 3, a_confirmar: [], fotos: [] }], [{ grupos: [], a_confirmar: [] }]])('una lista que no es lista, o que falta: %j', async x => {
    E.base.rpc.inv_cola = x; await abrir('contador')
    expect(renglon('lineas')!.textContent).toContain('sin comprobar')
  })
  it.each([[null], [{}]])('conteos y locales = %j: falla, no «ninguno»', async x => {
    E.base.rpc.inv_conteo_cierres_pendientes = x; E.base.rpc.mis_locales_estricto = x
    await expect(cierresPendientes()).rejects.toThrow(); await expect(pedidosDeHoy('u1')).rejects.toThrow()
  })
})

describe('las pesadas, de a una; ir y volver no las repite', () => {
  const PESADAS = ['fe_pago_exactas', 'fe_servicio_pago_candidatos', 'inv_cola', 'inv_avisos_precio', 'fe_sueltas_resumen']
  let soltar: (() => void)[] = [], enVuelo: string[] = [], juntas = 0
  const trabar = async () => {
    const { supabase } = await import('../shared/api/supabase') as unknown as { supabase: { rpc: (fn: string) => Promise<unknown> } }
    const real = supabase.rpc
    soltar = []; enVuelo = []; juntas = 0
    supabase.rpc = async fn => {
      if (!PESADAS.includes(fn)) return real(fn)
      enVuelo.push(fn); juntas = Math.max(juntas, enVuelo.length)
      await new Promise<void>(ok => soltar.push(ok))
      enVuelo.splice(enVuelo.indexOf(fn), 1)
      return real(fn)
    }
    return () => { supabase.rpc = real }
  }
  const esperar = () => act(async () => { await new Promise(r => setTimeout(r, 5)) })
  const drenar = async () => { for (let i = 0; i < 40; i++) { soltar.splice(0).forEach(f => f()); await esperar() } }
  it.each([['contador', 4], ['manager', 1], ['owner', 1]])('%s: nunca dos a la vez (%i en total)', async (rol, n) => {
    preparar(rol); const volver = await trabar()
    render(<Fila rol={rol} />); await drenar(); volver()
    expect(juntas).toBe(1); expect(estado()).not.toBe('cargando')
    expect(E.leidas.filter(x => PESADAS.includes(x))).toHaveLength(n)
  })
  it('seis idas y vueltas con el cruce en vuelo: uno solo, y su respuesta sirve', async () => {
    preparar('manager'); const volver = await trabar()
    for (let i = 0; i < 6; i++) { const v = render(<Fila rol="manager" />); await esperar(); v.unmount(); await esperar() }
    expect(enVuelo).toEqual(['fe_pago_exactas'])
    await drenar()   // contesta sin nadie mirando: queda guardada
    render(<Fila rol="manager" />); expect(dice()).toContain('22 cosas')
    volver(); expect(E.leidas.filter(x => x === 'fe_pago_exactas')).toHaveLength(1)
  })
  it('quien vuelve con el cruce en vuelo espera ese mismo', async () => {
    preparar('manager'); const volver = await trabar()
    const v = render(<Fila rol="manager" />); await esperar(); v.unmount()
    render(<Fila rol="manager" />); await drenar(); volver()
    expect(dice()).toContain('22 cosas'); expect(E.leidas.filter(x => x === 'fe_pago_exactas')).toHaveLength(1)
  })
  it('si en el medio se resolvió algo, lo que venía en camino no se guarda ni se comparte', async () => {
    preparar('manager'); const volver = await trabar()
    const v = render(<Fila rol="manager" />); await esperar(); v.unmount(); olvidarComprasInicio()
    const w = render(<Fila rol="manager" />)
    soltar.splice(0).forEach(f => f()); await esperar()   // contesta la de antes del cambio
    expect(localStorage.length).toBe(0); expect(estado()).toBe('cargando')
    w.unmount(); render(<Fila rol="manager" />); await drenar(); volver()
    expect(dice()).toContain('22 cosas'); expect(E.leidas.filter(x => x === 'fe_pago_exactas')).toHaveLength(2)
  })
})

describe('si falla la relectura', () => {
  const T = Date.parse('2026-11-17T21:00:00Z')
  it.each([[6, true], [24 * 60, false]])('a los %i minutos: el rojo del encargado queda, con su hora, solo si es de hoy; el número no', async (min, queda) => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(T); preparar('manager')
    await abrir('manager'); expect(dice()).toContain('22 cosas'); cleanup()
    vi.setSystemTime(T + min * 60_000); E.falla = new Set(['fe_pago_exactas'])
    await abrir('manager')
    expect(cosas('sin-foto')).toBe(0); expect(renglon('sin-foto')!.textContent).toContain('sin comprobar')
    expect(estado()).toBe(queda ? 'hay' : 'fallo')
    if (queda) expect(dice()).toBe('ver aviso / Sin comprobar · más vieja: hace 54 días · 15:00')
  })
  it('la ingesta que estaba atrasada sigue avisando; la que estaba al día pasa a «sin comprobar»', () => {
    const base = { vencidas: hechoDePrueba('vencidas', 'owner'), recetas: hechoDePrueba('recetas', 'owner') }
    const con = (alerta: boolean) => resumirCompras('owner', { ...base, ingesta: { en: T, renglones: [], viejo: 'fallo', ingesta: { texto: 'hace 9 h', alerta, ultima: 'hace 9 h' } } })
    expect(con(true)).toMatchObject({ estado: 'hay', incompleta: true, sub: 'Algo sin comprobar y facturas atrasadas' })
    expect(con(false)).toMatchObject({ estado: 'fallo', ingesta: 'fallo' })
  })
})

describe('al volver de donde se resuelve, el Inicio vuelve a leer', () => {
  it.each([['Inventario', 'inventario'], ['Recetario', 'recetario']])('%s', async (_n, cual) => {
    await abrir('contador'); cleanup(); E.leidas = []
    await abrir('contador'); expect(E.leidas).toEqual([]); cleanup()   // sin pasar por ahí, lo guardado vale
    const Modulo = cual === 'inventario' ? InventarioModule : RecetarioModule
    const v = render(<MemoryRouter initialEntries={[`/${cual}`]}><Suspense><Modulo /></Suspense></MemoryRouter>)
    await act(async () => { await new Promise(r => setTimeout(r, 20)) })
    v.unmount(); E.leidas = []
    await abrir('contador')
    expect(E.leidas).toContain('inv_cola'); expect(E.leidas).toContain('fe_pago_exactas')
  })
})

describe('las facturas atrasadas', () => {
  const HORA = 3_600_000
  const correo = (latidos: number[], ultima: number) => {
    E.base.rpc.fe_ingesta_resumen = { latidos: latidos.map((h, i) => [`cuenta-${i}`, new Date(Date.now() - h * HORA).toISOString()]), dias: [], revisar: [], errores: [], ultima: new Date(Date.now() - ultima * HORA).toISOString() }
  }
  beforeEach(() => { preparar('owner') })
  it('avisa si el correo no corre hace más de 6 horas, aunque sea una sola cuenta', async () => {
    correo([0, 9], 1); await abrir('owner')
    expect(dice()).toMatch(/Facturas atrasadas · leído/)
    expect(document.querySelector('[data-bloque="ingesta-atrasada"]')!.textContent).toContain('corrió hace 9 h')
    expect(document.querySelector('output')!.getAttribute('data-frase')).toBe('facturas electrónicas atrasadas')
  })
  it('un día sin facturas no es una falla: es un dato, y no se afirma que estén entrando', async () => {
    correo([0], 50); await abrir('owner')
    expect(document.querySelector('[data-bloque="ingesta-atrasada"]')).toBeNull()
    expect(document.body.textContent).toContain('Correo de facturas: corrió hace 0 min · último comprobante recibido, hace 2 d.')
  })
  it('al encargado no se le pide ni se le afirma nada', async () => {
    preparar('manager'); await abrir('manager')
    expect(E.leidas).not.toContain('fe_ingesta_resumen'); expect(document.body.textContent).toContain('Cuenta lo que ya llegó.')
  })
})

describe('guardado 5 minutos, con su hora', () => {
  const T = Date.parse('2026-11-17T21:00:00Z')
  it('dentro de los 5 minutos no se pide; después sí; al volver a la app también', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(T)
    await abrir('contador'); expect(dice()).toContain('leído 15:00')
    cleanup(); E.leidas = []; vi.setSystemTime(T + MEMORIA_MS - 1)
    const { rerender } = await abrir('contador')
    expect(E.leidas).toEqual([]); expect(dice()).toContain('leído 15:00')
    vi.setSystemTime(T + MEMORIA_MS); rerender(<Fila rol="contador" regreso={1} />)
    await waitFor(() => expect(dice()).toContain('leído 15:05'))
    expect(E.leidas).toContain('inv_cola')
  })
  it('salir antes de que salga el pedido no pide nada', async () => {
    const v = render(<Fila rol="contador" />); v.unmount()
    await act(async () => { await new Promise(r => setTimeout(r, 30)) })
    expect(E.leidas).toEqual([]); expect(localStorage.length).toBe(0)
  })
  it('en el equipo quedan cantidades, ningún nombre; por usuario y rol; roto o del futuro no vale; se olvida', async () => {
    await abrir('contador')
    const g = localStorage.getItem(claveCompras('u1', 'contador'))!
    expect(g).not.toMatch(/ficticio/i)
    const ahora = Date.now()
    expect(leerComprasGuardadas('u2', 'contador', ahora)).toEqual({}); expect(leerComprasGuardadas('u1', 'owner', ahora)).toEqual({})
    expect(leerComprasGuardadas('u1', 'contador', ahora - 60_000)).toEqual({})
    localStorage.setItem('otra', 'x'); olvidarComprasInicio()
    expect(leerComprasGuardadas('u1', 'contador', ahora)).toEqual({}); expect(localStorage.getItem('otra')).toBe('x')
    localStorage.setItem(claveCompras('u1', 'contador'), '{roto'); expect(leerComprasGuardadas('u1', 'contador', ahora)).toEqual({})
  })
  it('la hora es la de lo más viejo; nunca un número a medias', () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(T)
    const h = { vencidas: hechoDePrueba('vencidas', 'owner'), recetas: { ...hechoDePrueba('recetas', 'owner', { recetas: 4 }), en: T - 240_000 }, ingesta: hechoDePrueba('ingesta', 'owner') }
    expect(resumirCompras('owner', h)).toMatchObject({ estado: 'hay', hora: '14:56', texto: '4 cosas' })
    expect(resumirCompras('owner', { ...h, ingesta: undefined })).toMatchObject({ estado: 'cargando', sub: '' })
    guardarPaso('u1', 'owner', 'recetas', h.recetas); guardarPaso('u1', 'owner', 'vencidas', h.vencidas)
    expect(Object.keys(leerComprasGuardadas('u1', 'owner', T))).toEqual(['vencidas', 'recetas'])
  })
})
