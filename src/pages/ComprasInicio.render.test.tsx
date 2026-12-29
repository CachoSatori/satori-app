// @vitest-environment happy-dom
// La fila «Compras, stock y recetas» del Inicio contra «Pendientes», con la misma base ficticia y la API real: solo se reemplaza el
// cliente de Supabase. Los números tienen que ser los mismos, y mirar el Inicio no puede escribir nada.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { Base } from '../modules/inventario/comprasFicticias.testutil'

const E = vi.hoisted(() => ({ base: null as unknown as Base, falla: new Set<string>(), leidas: [] as string[] }))
vi.mock('../shared/api/supabase', async () => ({ supabase: (await import('../modules/inventario/comprasFicticias.testutil')).clienteFicticio(E) }))
vi.mock('../shared/offline/cache', async o => ({ ...await o<object>(), cachedFetch: (_: string, f: () => Promise<unknown>) => f() }))

import { baseFicticia } from '../modules/inventario/comprasFicticias.testutil'
import Pendientes from '../modules/inventario/Pendientes'
import { claveCompras, guardarPaso, leerComprasGuardadas, MEMORIA_MS, olvidarComprasInicio, resumirCompras, veCompras } from '../shared/fe/comprasInicio'
import { ComprasInicio } from './ComprasInicio'
import { hechoDePrueba } from './comprasDePrueba'
import { useComprasInicio } from './useComprasInicio'

const rpc = () => E.base.rpc as Record<string, Record<string, unknown>>
const conRecetas = (n: number) => { E.base.rpc.recetario_propuestas = { local: 'local-a', propuestas: Array.from({ length: n }, (_, i) => ({ id: `r${i}`, receta: { id: `f${i}` }, estado: 'enviada', accion: 'asi_lo_hacemos' })), lotes: [] } }
function preparar(rol: string) {
  E.base = baseFicticia(rol)
  E.base.rpc.fe_pago_exactas = E.base.rpc.fe_pago_exactas_unir
  conRecetas(0)
}
const irA = vi.fn()
function Fila({ rol, regreso = 0 }: { rol: string; regreso?: number }) {
  const { compras, reintentar } = useComprasInicio(rol, 'u1', true, regreso)
  return <><output data-estado={compras.estado} data-frase={compras.frase.join('|')}>{[compras.texto, compras.sub].join(' / ')}</output>
    <ComprasInicio rol={rol} compras={compras} onIr={irA} onReintentar={reintentar} /></>
}
const estado = () => document.querySelector('output')!.getAttribute('data-estado')
const dice = () => document.querySelector('output')!.textContent
const renglon = (id: string) => document.querySelector(`[data-renglon="${id}"]`)
const cosas = (id: string) => Number(renglon(id)?.querySelector('[data-cosas]')?.getAttribute('data-cosas') ?? 0)
const abrir = async (rol: string) => { const v = render(<Fila rol={rol} />); await waitFor(() => expect(estado()).not.toBe('cargando')); return v }

beforeEach(() => { localStorage.clear(); irA.mockReset(); E.falla = new Set(); E.leidas = []; preparar('contador') })
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('los mismos números que «Pendientes»', () => {
  it.each([
    ['contador', ['lineas', 'dos-fotos', 'pedir-fe', 'precios', 'contenido', 'sin-foto'], 170],
    ['manager', ['sin-foto'], 22], ['owner', ['sin-foto'], 22],
  ])('%s', async (rol, ids, total) => {
    preparar(rol)
    await abrir(rol)
    const inicio = Object.fromEntries(ids.map(id => [id, cosas(id)]))
    // lo de abajo suma el titular
    const suma = [...document.querySelectorAll('[data-cosas]')].reduce((s, e) => s + Number(e.getAttribute('data-cosas')), 0)
    expect(suma).toBe(total)
    expect(dice()).toMatch(new RegExp(`^${total} cosas / `))
    // pedidos y conteo van en «Para hacer hoy»: acá no se repiten
    expect(renglon('pedidos')).toBeNull(); expect(renglon('conteo')).toBeNull()
    cleanup()
    render(<MemoryRouter><Pendientes rol={rol} usuario="u1" /></MemoryRouter>)
    await waitFor(() => expect(document.querySelector('[data-bloque="otros"] small')?.textContent).not.toBe('Leyendo…'))
    fireEvent.click(screen.getByRole('button', { name: /A cargo de otros/ }))
    expect(Object.fromEntries(ids.map(id => [id, Number(document.querySelector(`[data-renglon-pendiente="${id}"] .pc-n`)?.textContent)]))).toEqual(inicio)
  })
  it('lo que está en plazo se dice y no suma; la más vieja va en la fila', async () => {
    await abrir('contador')
    expect(renglon('sin-foto')!.textContent).toContain('A cargo del encargado · 21 facturas · 1 proveedor sin factura física, con pagos por unir · aparte, 23 todavía en plazo')
    expect(dice()).toMatch(/Factura más vieja: hace 54 días · leído \d\d:\d\d$/)
  })
  it('recetas: dueño y contador, con su camino', async () => {
    preparar('owner'); conRecetas(3)
    await abrir('owner')
    expect(cosas('recetas')).toBe(3); expect(dice()).toMatch(/^25 cosas/)
    fireEvent.click(renglon('recetas')!.querySelector('button')!); expect(irA).toHaveBeenLastCalledWith('/recetario?vista=publicar')
    fireEvent.click(renglon('sin-foto')!.querySelector('button')!); expect(irA).toHaveBeenLastCalledWith('/inventario?vista=pendientes')
    fireEvent.click(screen.getByText('Abrir «Pendientes»')); expect(irA).toHaveBeenLastCalledWith('/inventario?vista=pendientes')
  })
})

describe('cada rol pide solo lo suyo, y mirar no escribe', () => {
  const SOLO_CONTADOR = ['inv_cola', 'inv_avisos_precio', 'inv_contenido_pendientes', 'fe_servicios', 'fe_servicio_pago_candidatos']
  it.each([
    ['manager', ['fe_pago_exactas', 'proveedor_sin_factura_fisica']],
    ['owner', ['fe_pago_exactas', 'fe_ingesta_resumen', 'mis_locales_estricto', 'proveedor_sin_factura_fisica', 'recetario_propuestas']],
    ['contador', ['fe_ingesta_resumen', 'fe_pago_exactas', 'mis_locales_estricto', 'proveedor_sin_factura_fisica', 'recetario_propuestas', ...SOLO_CONTADOR]],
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
    ['fe_pago_exactas', ['sin-foto', 'dos-fotos', 'pedir-fe']], ['proveedor_sin_factura_fisica', ['sin-foto']], ['fe_servicios', ['dos-fotos']], ['fe_servicio_pago_candidatos', ['dos-fotos']],
    ['inv_cola', ['lineas']], ['inv_avisos_precio', ['precios']], ['inv_contenido_pendientes', ['contenido']], ['recetario_propuestas', ['recetas']],
  ])('si falla %s, ese renglón dice «sin comprobar», no suma, no se guarda y se puede reintentar', async (que, ids) => {
    E.falla = new Set([que])
    await abrir('contador')
    for (const id of ids) { expect(renglon(id)!.textContent).toContain('sin comprobar'); expect(cosas(id)).toBe(0) }
    expect(screen.getByTestId('compras-suma').textContent).toContain(`${ids.length} sin comprobar`)
    E.falla = new Set(); E.leidas = []
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await waitFor(() => expect(estado()).not.toBe('cargando'))
    expect(document.body.textContent).not.toContain('sin comprobar')
    expect(dice()).toMatch(/^170 cosas/)
    expect(E.leidas).toContain(que)
    // lo que ya se había leído bien no se pide otra vez
    if (que !== 'inv_cola') expect(E.leidas).not.toContain('inv_cola')
  })
  it('sin nada que contar: si algo falló, «fallo»; si se leyó todo, «nada»', async () => {
    preparar('owner'); Object.assign(rpc().fe_pago_exactas.cruce as object, { comprobantes: [], recepciones: [] })
    E.falla = new Set(['fe_ingesta_resumen'])
    await abrir('owner'); expect(estado()).toBe('fallo')
    E.falla = new Set(); fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await waitFor(() => expect(estado()).toBe('nada'))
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
    expect(document.querySelector('output')!.getAttribute('data-frase')).toBe('22 cosas en compras, stock y recetas|facturas electrónicas atrasadas')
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
  it('salir a mitad no guarda lo que llega después ni pide lo que falta', async () => {
    const v = render(<Fila rol="contador" />); v.unmount()
    await act(async () => { await new Promise(r => setTimeout(r, 30)) })
    expect(E.leidas).toEqual([])
    expect(localStorage.length).toBe(0)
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
    const h = { cruce: { ...hechoDePrueba('cruce', 'owner', { 'sin-foto': 4 }), en: T - 240_000 }, recetas: hechoDePrueba('recetas', 'owner'), ingesta: hechoDePrueba('ingesta', 'owner') }
    expect(resumirCompras('owner', h)).toMatchObject({ estado: 'hay', hora: '14:56', texto: '4 cosas' })
    expect(resumirCompras('owner', { ...h, recetas: undefined })).toMatchObject({ estado: 'cargando', sub: '' })
    guardarPaso('u1', 'owner', 'cruce', h.cruce); guardarPaso('u1', 'owner', 'recetas', h.recetas)
    expect(Object.keys(leerComprasGuardadas('u1', 'owner', T))).toEqual(['recetas', 'cruce'])
  })
})
