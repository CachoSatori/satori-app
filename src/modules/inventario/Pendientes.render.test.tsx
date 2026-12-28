// @vitest-environment happy-dom
// «Pendientes» de Compras contra las pantallas viejas, con la misma base ficticia (comprasFicticias.testutil.ts) y la API real: solo se
// reemplaza el cliente de Supabase. Así se comparan números y se cuentan lecturas de verdad.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { Base } from './comprasFicticias.testutil'

const E = vi.hoisted(() => ({ base: null as unknown as Base, falla: new Set<string>(), leidas: [] as string[] }))
vi.mock('../../shared/api/supabase', async () => ({ supabase: (await import('./comprasFicticias.testutil')).clienteFicticio(E) }))
// las lecturas se cuentan sin la copia guardada en el aparato
vi.mock('../../shared/offline/cache', async o => ({ ...await o<object>(), cachedFetch: (_: string, f: () => Promise<unknown>) => f() }))

import { olvidarPedidosDeHoy } from '../../shared/api/invQuePedir'
import { todayCR } from '../../shared/utils'
import { baseFicticia } from './comprasFicticias.testutil'
import { marcarCopiado } from './conteo/quePedirLogica'
import Facturas from './Facturas'
import InvCruceFe from './InvCruceFe'
import InvLineasCostos from './InvLineasCostos'
import Pendientes from './Pendientes'

const abrir = (rol: string) => render(<MemoryRouter><Pendientes rol={rol} usuario="u-ficticio" /></MemoryRouter>)
const suma = () => screen.getByTestId('pendientes-suma').textContent
const renglon = (id: string) => document.querySelector(`[data-renglon-pendiente="${id}"]`) as HTMLElement
const numero = (id: string) => renglon(id).querySelector('.pc-n')?.textContent
const boton = (id: string) => renglon(id).querySelector('.pc-boton') as HTMLElement
const listo = () => waitFor(() => { expect(suma()).not.toBe('Leyendo…'); expect(document.querySelector('[data-bloque="otros"] small')?.textContent).not.toBe('Leyendo…') })
const verOtros = () => fireEvent.click(screen.getByRole('button', { name: /A cargo de otros/ }))
const kpi = (nombre: string) => Number([...document.querySelectorAll('.vt-kpi')].find(k => k.querySelector('.vt-kpi-label')?.textContent === nombre)?.querySelector('.vt-kpi-val')?.textContent)
const entre = (r: RegExp) => Number(r.exec(document.body.textContent ?? '')?.[1])

beforeEach(() => { localStorage.clear(); olvidarPedidosDeHoy(); E.falla = new Set(); E.leidas = []; E.base = baseFicticia('contador'); window.confirm = vi.fn(() => true) })
afterEach(cleanup)

describe('cada persona ve lo suyo', () => {
  it.each([
    ['contador', ['lineas', 'dos-fotos', 'pedir-fe', 'precios', 'contenido'], '148 cosas · 5 temas', '27 cosas · 3 temas'],
    ['manager', ['pedidos', 'sin-foto', 'conteo'], '27 cosas · 3 temas', '148 cosas · 5 temas'],
    ['owner', [], 'Nada a tu cargo en esta lista', '175 cosas · 8 temas'],
  ])('%s', async (rol, ids, texto, otros) => {
    E.base = baseFicticia(rol)
    abrir(rol); await listo()
    const vistos = () => [...document.querySelectorAll('[data-renglon-pendiente]')].map(e => e.getAttribute('data-renglon-pendiente'))
    expect(vistos()).toEqual(ids)
    expect(suma()).toBe(texto)
    // la suma es la de los renglones a la vista
    expect(ids.reduce((s, id) => s + Number(numero(id)), 0)).toBe(Number(/^\d+/.exec(texto)?.[0] ?? 0))
    // lo de los demás, plegado, con su suma; se abre y se puede usar
    expect(screen.getByRole('button', { name: /A cargo de otros/ }).textContent).toContain(otros)
    verOtros()
    expect(vistos()).toHaveLength(8)
  })

  it('al encargado con los avisos apagados se lo dice: ni cero ni «sin comprobar»', async () => {
    E.base = baseFicticia('manager', { avisosManager: false })
    abrir('manager'); await listo(); verOtros()
    expect(numero('pedir-fe')).toBe('apagado')
    expect(renglon('pedir-fe').textContent).toContain('Los enciende el dueño')
  })
})

describe('los mismos números que las pantallas viejas, con los mismos datos', () => {
  it.each(['contador', 'manager', 'owner'])('%s', async rol => {
    E.base = baseFicticia(rol)
    abrir(rol); await listo(); verOtros()
    const nuevo = Object.fromEntries(['lineas', 'dos-fotos', 'pedir-fe', 'precios', 'contenido', 'sin-foto'].map(id => [id, Number(numero(id))]))
    cleanup()

    render(<MemoryRouter><InvLineasCostos rol={rol} /></MemoryRouter>)
    await waitFor(() => expect(document.querySelector('[data-bloque="por-factura"]')).toBeTruthy())
    const facturasPorAsociar = kpi('Facturas con líneas por asociar')
    expect(entre(/Cambios de precio \((\d+)\)/)).toBe(nuevo.precios)
    expect(entre(/Completar contenido · faltan (\d+)/)).toBe(nuevo.contenido)
    const aConfirmar = document.querySelectorAll('[data-a-confirmar]').length, fotos = document.querySelectorAll('[data-foto]').length
    expect([facturasPorAsociar, aConfirmar, fotos]).toEqual([12, 3, 7])
    // las líneas: contadas abriendo cada factura de la pantalla vieja
    const listas = [...document.querySelectorAll('[data-factura]')].map(f => /(\d+) de (\d+) líneas listas/.exec(f.textContent ?? '')!)
    expect(listas.reduce((s, m) => s + Number(m[2]) - Number(m[1]), 0) + aConfirmar + fotos).toBe(nuevo.lineas)
    cleanup()

    render(<MemoryRouter><InvCruceFe rol={rol} /></MemoryRouter>)
    await waitFor(() => expect(document.querySelector('[data-bloque="servicios"]')).toBeTruthy())
    const vencidos = document.querySelectorAll('[data-sin-papel]').length
    expect(kpi('Sin foto ni pago, vencidas') + vencidos).toBe(nuevo['sin-foto'])
    const paraDecidir = document.querySelectorAll('.cd-prov-card[data-comprobante]').length
    expect(paraDecidir + entre(/servicios por confirmar \((\d+)\)/) + entre(/¿Es este el pago\? \((\d+)\)/)).toBe(nuevo['dos-fotos'])
    expect(document.querySelectorAll('[data-bloque="avisos"] > div:not(.vt-sl)').length).toBe(nuevo['pedir-fe'])
    const cifras = ['Conciliadas', 'Para revisar', 'Sin foto ni pago, vencidas', 'Montos distintos'].map(kpi)
    expect(cifras).toEqual([166, 4, 21, 1])
    cleanup()

    // las cuatro cifras pasan a «Facturas», iguales (dueño y contador)
    render(<MemoryRouter><Facturas rol={rol} /></MemoryRouter>)
    await screen.findByRole('button', { name: /Controles/ })
    if (rol === 'manager') { await screen.findByText('Facturas electrónicas'); expect(document.querySelector('.vt-kpi')).toBeNull(); return }
    await waitFor(() => expect(['Conciliadas', 'Para revisar', 'Sin foto ni pago, vencidas', 'Montos distintos'].map(kpi)).toEqual(cifras))
    await screen.findByTestId('fe-ultima')
  })
})

describe('ningún cero que mienta', () => {
  const vacia = (rol: string) => {
    const b = baseFicticia(rol), r = b.rpc as Record<string, Record<string, unknown>>
    Object.assign(r.inv_cola, { grupos: [], fotos: [], a_confirmar: [] })
    r.inv_avisos_precio.avisos = []; r.inv_contenido_pendientes.productos = []; r.fe_servicios.emisores = []; r.fe_servicio_pago_candidatos.facturas = []
    Object.assign((r.fe_pago_exactas_unir.cruce as object), { comprobantes: [], recepciones: [] })
    b.rpc.inv_conteo_cierres_pendientes = []; r.inv_que_pedir.proveedores = []
    return b
  }
  it.each([['contador', 'Estás al día'], ['manager', 'Sin pendientes de lo que ya llegó']])('%s: sin nada y todo leído, «%s»', async (rol, frase) => {
    E.base = vacia(rol)
    abrir(rol); await listo()
    await waitFor(() => expect(suma()).toBe(frase))
    expect(screen.getByRole('button', { name: /Sin nada pendiente/ })).toBeTruthy()   // y lo hecho se puede abrir igual
  })

  // cada lectura que alimenta un número, y a qué renglón le quita la certeza
  it.each([
    ['inv_compras_sincronizar', ['lineas', 'precios']], ['inv_foto_reglas_aplicar', ['lineas', 'precios']], ['inv_cola', ['lineas']], ['inv_avisos_precio', ['precios']],
    ['inv_contenido_pendientes', ['contenido']], ['fe_servicios', ['dos-fotos']], ['fe_servicio_pago_candidatos', ['dos-fotos']], ['proveedor_sin_factura_fisica', ['sin-foto']],
    ['inv_que_pedir', ['pedidos']], ['mis_locales_estricto', ['pedidos']], ['inv_conteo_cierres_pendientes', ['conteo']],
  ])('falla %s → «sin comprobar», no suma y nadie está al día; «Reintentar» lo arregla', async (que, ids) => {
    E.base = vacia('contador'); E.falla = new Set([que])
    abrir('contador'); await listo(); verOtros()
    expect(suma()).toBe('No se pudo comprobar todo')
    expect([...document.querySelectorAll('[data-renglon-pendiente][data-estado="sin-comprobar"]')].map(e => e.getAttribute('data-renglon-pendiente')).sort()).toEqual([...ids].sort())
    for (const id of ids) expect(numero(id)).toBe('sin comprobar')
    E.falla = new Set()
    fireEvent.click(within(renglon(ids[0])).getByRole('button', { name: /Reintentar/ }))
    await waitFor(() => expect(suma()).toBe('Estás al día'))
  })

  it('si no se leen el cruce ni los pagos: los tres renglones del cruce, sin comprobar; los otros siguen', async () => {
    E.falla = new Set(['fe_pago_exactas_unir', 'fe_pago_exactas', 'fe_conciliacion'])
    abrir('contador'); await listo(); verOtros()
    for (const id of ['dos-fotos', 'pedir-fe', 'sin-foto']) expect(numero(id)).toBe('sin comprobar')
    expect(suma()).toBe('128 cosas · 3 temas · 2 sin comprobar')
  })

  it('si solo se pudo leer el cruce viejo (sin los pagos), «sin foto ni pago» no da un número inflado', async () => {
    E.base.rpc.fe_conciliacion = (E.base.rpc.fe_pago_exactas_unir as { cruce: unknown }).cruce
    E.falla = new Set(['fe_pago_exactas_unir', 'fe_pago_exactas'])
    abrir('manager'); await listo()
    expect(numero('sin-foto')).toBe('sin comprobar')
    expect(renglon('sin-foto').textContent).toContain('No se pudieron leer los pagos unidos')
  })

  it('un día sin facturas no es una ingesta caída: con el script corriendo no avisa, ni acá ni en «Facturas»', async () => {
    E.base = vacia('contador')
    ;(E.base.rpc.fe_ingesta_resumen as Record<string, unknown>).ultima = new Date(Date.now() - 11 * 3_600_000).toISOString()
    abrir('contador'); await listo()
    expect(document.querySelector('[data-bloque="ingesta-atrasada"]')).toBeNull()
    expect(suma()).toBe('Estás al día')
    cleanup()
    render(<MemoryRouter><Facturas rol="contador" /></MemoryRouter>)
    const cuadro = await screen.findByTestId('fe-ultima')
    expect(cuadro.className).not.toContain('red')
    expect(cuadro.textContent).toContain('último correo leído: hace 11 h')
  })

  it('el renglón de un proveedor sin factura física solo «en plazo» no suma: se ve adentro, y nada más', async () => {
    E.base = vacia('manager')
    const cruce = (E.base.rpc.fe_pago_exactas_unir as { cruce: { comprobantes: unknown[] } }).cruce
    const una = (baseFicticia('manager').rpc.fe_pago_exactas_unir as { cruce: { comprobantes: { id: string }[] } }).cruce.comprobantes.find(x => x.id === 'sp0')
    cruce.comprobantes = [{ ...una, estado: 'espera_recepcion', fecha_emision: todayCR() }]
    abrir('manager'); await listo()
    expect(suma()).toBe('Sin pendientes de lo que ya llegó')
    fireEvent.click(screen.getByRole('button', { name: /Sin nada pendiente/ }))
    expect(numero('sin-foto')).toBe('0')
    fireEvent.click(boton('sin-foto'))
    expect(renglon('sin-foto').querySelector('[data-sin-papel]')?.getAttribute('data-tono')).toBe('gris')
  })

  it('«Última ingesta» atrasada: lo avisa y no dice «Estás al día»; al encargado, que no la puede leer, no se le pide', async () => {
    E.base = vacia('contador')
    const hace = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString()
    ;(E.base.rpc.fe_ingesta_resumen as Record<string, unknown>).latidos = [['cuenta-a', hace(0)], ['cuenta-b', hace(9)]]   // una de dos se cayó
    abrir('contador'); await listo()
    expect(document.querySelector('[data-bloque="ingesta-atrasada"]')?.textContent).toContain('hace 9 h')
    expect(suma()).toBe('Sin pendientes de lo que ya llegó')
    cleanup(); E.falla = new Set(['fe_ingesta_resumen'])
    abrir('contador'); await listo()
    expect(document.querySelector('[data-bloque="ingesta-sin-leer"]')).toBeTruthy()
    expect(suma()).toBe('No se pudo comprobar todo')
    cleanup(); E.leidas = []; E.base = vacia('manager')
    abrir('manager'); await listo()
    expect(E.leidas).not.toContain('fe_ingesta_resumen')
  })
})

describe('al abrir y al trabajar', () => {
  it('corre lo que corría «Líneas y costos», antes de leer la cola', async () => {
    abrir('contador'); await listo()
    expect(E.leidas.filter(x => x === 'inv_compras_sincronizar')).toHaveLength(1)
    expect(E.leidas.filter(x => x === 'inv_foto_reglas_aplicar')).toHaveLength(1)
    expect(E.leidas.indexOf('inv_foto_reglas_aplicar')).toBeLessThan(E.leidas.indexOf('inv_cola'))
  })

  it('lecturas al abrir: menos que las dos pantallas viejas juntas, y el detalle de las facturas recién al tocar', async () => {
    const contar = async (ui: React.ReactElement, fin: () => void) => {
      E.leidas = []
      render(<MemoryRouter>{ui}</MemoryRouter>); await waitFor(fin); await new Promise(r => setTimeout(r, 30))
      const n = E.leidas.length; cleanup(); return n
    }
    const viejaLineas = await contar(<InvLineasCostos rol="contador" />, () => expect(document.querySelectorAll('[data-factura]').length).toBe(12))
    const viejoCruce = await contar(<InvCruceFe rol="contador" />, () => expect(document.querySelector('[data-bloque="servicios"]')).toBeTruthy())
    const nueva = await contar(<Pendientes rol="contador" usuario="u-ficticio" />, () => expect(suma()).toBe('148 cosas · 5 temas'))
    expect({ viejaLineas, viejoCruce, nueva }).toEqual({ viejaLineas: 14, viejoCruce: 15, nueva: 21 })
    expect(nueva).toBeLessThan(viejaLineas + viejoCruce)
    abrir('contador'); await listo()
    expect(E.leidas).not.toContain('fe_lineas')
    fireEvent.click(boton('lineas'))
    await waitFor(() => expect(E.leidas).toContain('fe_lineas'))
  })

  it('el último toque de un renglón no se lleva el aviso: queda en su lugar, en cero', async () => {
    const avisos = E.base.rpc.inv_avisos_precio as { avisos: unknown[] }
    avisos.avisos = avisos.avisos.slice(0, 1)
    abrir('contador'); await listo()
    fireEvent.click(boton('precios'))
    avisos.avisos = []
    fireEvent.click(within(renglon('precios')).getByRole('button', { name: 'Visto' }))
    await within(renglon('precios')).findByText('Listo: marcado como visto.')
    await waitFor(() => expect(numero('precios')).toBe('0'))
    expect(renglon('precios').closest('ul')?.getAttribute('aria-label')).toBe('A tu cargo')
    expect(suma()).toBe('130 cosas · 4 temas')
  })

  it('un pedido copiado sin confirmar sigue contando; uno dado por mandado, no', async () => {
    marcarCopiado('u-ficticio', 'local-a', 's0', todayCR(), { en: 1, mandado: null })
    marcarCopiado('u-ficticio', 'local-a', 's1', todayCR(), { en: 1, mandado: 2 })
    abrir('manager'); await listo()
    expect(numero('pedidos')).toBe('2')
    expect(renglon('pedidos').textContent).toContain('1 proveedor por pedir · 1 copiado sin confirmar')
    expect(boton('pedidos').getAttribute('href')).toBe('/proveedores?local=local-a')
  })

  it('en cada renglón está el bloque de siempre, con sus acciones; el de servicios asociados quedó en «Controles»', async () => {
    abrir('contador'); await listo()
    fireEvent.click(boton('lineas'))
    await waitFor(() => expect(renglon('lineas').querySelectorAll('[data-factura]').length).toBe(12))
    expect(renglon('lineas').querySelectorAll('[data-a-confirmar]').length).toBe(3)
    expect(renglon('lineas').textContent).toContain('Ver anteriores (2, de más de 45 días o sin fecha)')
    expect(renglon('lineas').textContent).not.toContain('Servicios asociados')
    fireEvent.click(boton('dos-fotos'))
    expect(within(renglon('dos-fotos')).getAllByRole('button', { name: 'Es esta recepción' })).toHaveLength(10)
    expect(within(renglon('dos-fotos')).getAllByRole('button', { name: 'Descartar…' })).toHaveLength(6)
    expect(within(renglon('dos-fotos')).getAllByRole('button', { name: 'Es de servicios' })).toHaveLength(2)
    verOtros(); fireEvent.click(boton('sin-foto'))
    expect(within(renglon('sin-foto')).getAllByRole('button', { name: /^Resolver Proveedor/ })).toHaveLength(21)
  })
})

describe('«Facturas» · Controles', () => {
  const controles = async (rol: string) => {
    E.base = baseFicticia(rol)
    render(<MemoryRouter><Facturas rol={rol} /></MemoryRouter>)
    const b = await screen.findByRole('button', { name: /Controles/ })
    if (b.getAttribute('aria-expanded') === 'false') fireEvent.click(b)
    await screen.findByText('Facturas electrónicas')
  }
  it('contador: reclasificar, notas, «nos deben», servicios asociados, emisores y comprobantes sin receptor', async () => {
    await controles('contador')
    expect(screen.getAllByLabelText(/^Reclasificar /).length).toBeGreaterThan(200)
    await screen.findByText(/Servicios asociados a un producto \(1\)/)
    expect(document.body.textContent).toContain('Notas por resolver')
    for (const f of ['fe_sin_receptor', 'fe_emisores_conocidos']) expect(E.leidas).toContain(f)
    expect(document.querySelector('[data-bloque="sin-foto-ni-pago"]')).toBeNull()   // lo que es tarea vive en «Pendientes», una sola vez
  })
  it('encargado: lo que ya veía del cruce; ni ingesta, ni cifras, ni reclasificar, ni se le piden a la base', async () => {
    await controles('manager')
    expect(screen.queryByLabelText(/^Reclasificar /)).toBeNull()
    expect(screen.queryByTestId('fe-ultima')).toBeNull()
    expect(screen.queryByText(/Servicios asociados/)).toBeNull()
    for (const f of ['fe_ingesta_resumen', 'fe_sin_receptor', 'fe_emisores_conocidos', 'cc_proveedores_saldos', 'inv_cola']) expect(E.leidas).not.toContain(f)
  })
})
