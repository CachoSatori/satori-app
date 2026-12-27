// @vitest-environment happy-dom
// 323 · la recorrida de la tablet: de lo que mandaron a recontar no aparece el número (4747), la vez pasada (5151) ni la respuesta anterior en NINGUNA pantalla
// ni en NADA de lo que guarda el aparato, aunque ya lo supiera de antes y aunque la base lo mandara en todas sus respuestas (la «base» de acá lo manda a
// propósito). Se mira la pantalla entera y todo el almacenamiento, no un campo: una fuga nueva cae sola. La otra mitad, lo que contesta la base, se
// recorre en scripts/sql/323_pruebas.sql (s19 y s20). Datos ficticios.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import './sinFrenoToques.testutil'
import { ConteoFlujo, type FuenteConteo } from './ConteoFlujo'
import { almacenLocal, CLAVE_COLA, NO_ENTRO_POR_PEDIDO, type ItemCola } from './colaConteo'
import { listaCorta, parsearCatalogo } from './conteoLogica'
import { colaSinLoPedido, olvidarLoPedido } from './loPedido'
import { parsearVer } from './cierreLogica'
import { parsearDudas } from './dudasLogica'

const HOY = '2026-12-28', HORA = '2026-12-28T19:50:00Z'
const NUMERO = 4747, VEZ = 5151
const prod = (id: string, nombre: string, orden: number) => ({ id, nombre, unidad: 'botella', orden })
const P1 = [prod('p1', 'Cerveza B', 1), prod('p2', 'Sake A', 2), prod('p3', 'Agua D', 3)]
const linea = (producto_id: string, cantidad: number) => ({ producto_id, cantidad, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: false })
const valor = (cantidad: number) => ({ cantidad, cerradas: null, fraccion: null, gramos_confirmado: false, fuera: false, fuera_confirmado: false })
const item = (id: string, estado: ItemCola['estado'], lineas = [linea('p1', NUMERO)], mas: Partial<ItemCola> = {}): ItemCola => ({ id, modo: 'aparato', local: 'l', area: 'barra', fecha_catalogo: HOY, creado_en: HORA, intentos: 1, estado,
  envio: { id, lugar_id: 'L1', empleado_id: 'e1', tipo: 'completo', enviado_en: HORA, lineas }, ...mas })
const raro = (producto_id: string, cantidad: number) => ({ producto_id, cantidad, fecha: '2026-12-21', vez_pasada: VEZ })

/** Una base que cuenta el número de p1 en todo lo que contesta. `pedido`: qué mandaron a recontar (null: todavía nada). */
function armar(pedido: string[] | null, areas: ('barra' | 'cocina')[] = ['barra']) {
  const b = { pedido, enviados: [] as ItemCola[] }
  const catalogo = (area: 'barra' | 'cocina') => parsearCatalogo({ local: 'l', area, hoy: HOY, fecha_conteo: HOY, abierta: true, acepta_no_esta: true, empleados: [{ id: 'e1', nombre: 'Ana P.' }, { id: 'e2', nombre: 'Jefa F.' }],
    lugares: area === 'cocina' ? [{ id: 'L9', nombre: 'Cámara', orden: 1, productos: [prod('p9', 'Arroz E', 1)], envio: null }] : [
      { id: 'L1', nombre: 'Heladera', orden: 1, productos: P1, envio: { tipo: 'completo', aprobado: false, reconteo: !!b.pedido, reconteo_motivo: b.pedido ? 'no me cierra' : null,
        lineas: [linea('p1', NUMERO), linea('p2', 83), linea('p3', 61)], no_esta: ['p1'], ...(b.pedido ? { pedido: { id: 'ped', motivo: 'no me cierra', contados: 0, productos: b.pedido, tapados: b.pedido, antes: NUMERO } } : {}) } },
      { id: 'L2', nombre: 'Estante', orden: 2, productos: [prod('p4', 'Vino C', 1)], envio: { tipo: 'completo', aprobado: false, reconteo: false, lineas: [linea('p4', 7)] } }] })!
  const ver = () => parsearVer({ disponible: true, fecha: HOY, huella: 'h', se_puede_contar: true, cierre: null, jefes: [{ id: 'e2', nombre: 'Jefa F.' }], resumen: { total: 4, contados: 4, lugares_total: 2, lugares_contados: 2, aparte: [], lugares: [
    { id: 'L1', nombre: 'Heladera', estado: b.pedido ? 'reconteo' : 'a_confirmar', total: 3, contados: 3, faltan: ['Cerveza B'], salen: [{ id: 'p1', nombre: 'Cerveza B' }], quedan: [{ id: 'p1', nombre: 'Cerveza B', antes: NUMERO }], reconteo_motivo: b.pedido ? 'no me cierra' : null,
      distintos: [{ producto_id: 'p1', nombre: 'Cerveza B', unidad: 'botella', cantidad: NUMERO, confirmado: false, fecha: '2026-12-21', vez_pasada: VEZ }, { producto_id: 'p2', nombre: 'Sake A', unidad: 'botella', cantidad: 83, confirmado: false, fecha: '2026-12-21', vez_pasada: 9 }] },
    { id: 'L2', nombre: 'Estante', estado: 'listo', total: 1, contados: 1, faltan: [], salen: [], quedan: [], distintos: [] }] } })
  const dudas = () => parsearDudas({ disponible: true, fecha: HOY, anterior: '2026-12-21', ceros: 0, dudas: [['d1', 'p1', 'Cerveza B', NUMERO], ['d2', 'p2', 'Sake A', 83]].map(([id, producto_id, nombre, quedo]) => ({ id, clase: 'subio', huella: `h${id}`, producto_id, nombre, unidad: 'botella',
    habia: 9, entro: 0, quedo, serie: [['2026-12-21', 9]], lugares: [{ id: 'L1', nombre: 'Heladera', cantidad: quedo }] })) })
  let n = 0
  const fuente: FuenteConteo = { modo: 'aparato', local: 'l', areas, almacen: almacenLocal(CLAVE_COLA), cadaMs: 0, nuevoId: () => `id-${++n}`, ahora: () => new Date(HORA),
    catalogo: async a => ({ ok: true, data: catalogo(a) }), vezPasada: async (_l, p) => ({ ok: true, data: p === 'p1' ? { fuera: true, fecha: '2026-12-21', cantidad: VEZ } : { fuera: false, fecha: null, cantidad: null } }),
    enviar: async i => { b.enviados.push(i); return { tipo: 'ok', repetido: false, tipo_guardado: 'completo', a_confirmar: [raro('p1', NUMERO)], cambiadas: [{ producto_id: 'p1', nombre: 'Cerveza B', antes: NUMERO }] } },
    cierre: { ver: async () => ({ ok: true, data: ver() }), cerrar: async () => ({ ok: false, error: 'no' }), correo: async () => true, dudas: async () => ({ ok: true, data: dudas() }) } }
  return { b, fuente }
}
/** Lo que la tablet ya sabía de p1 antes del pedido, en cada lugar donde lo puede guardar. */
function yaSabia() {
  localStorage.setItem(CLAVE_COLA, JSON.stringify([item('c1', 'confirmar', [linea('p1', NUMERO), linea('p2', 83)], { a_confirmar: [raro('p1', NUMERO)] }), item('r1', 'rechazado', [linea('p1', NUMERO), linea('p2', 83)], { motivo: 'Ese lugar está aprobado.' })]))
  localStorage.setItem('inv.conteo.descartes:aparato', JSON.stringify([{ id: 'd1', local: 'l', lugar_id: 'L1', fecha_catalogo: HOY, productos: [{ producto_id: 'p1', nombre: 'Cerveza B' }], cambiadas: [{ producto_id: 'p1', nombre: 'Cerveza B', antes: NUMERO }] }]))
  localStorage.setItem(`inv.conteo.borrador:aparato:l:L1:${HOY}`, JSON.stringify({ empleado_id: 'e1', v: 2, actualizado: 'x', valores: { p1: valor(NUMERO), p3: valor(62) } }))
  localStorage.setItem('inv.conteo.catalogo:aparato:l:barra', JSON.stringify({ local: 'l', area: 'barra', fecha_conteo: HOY, lugares: [{ id: 'L1', nombre: 'Heladera', productos: P1, envio: { tipo: 'completo', lineas: [linea('p1', NUMERO)] } }] }))
}
const guardado = () => Object.keys(localStorage).map(k => `${k}=${localStorage.getItem(k)}`).join('\n')
/** Ni en la pantalla ni en el aparato. */
function limpio(donde: string) {
  const html = document.body.innerHTML
  expect(html, `${donde}: pantalla`).not.toMatch(/4747|5151/); expect(html, `${donde}: la respuesta anterior`).not.toMatch(/Cerveza B[^·]{0,40}no est[áa] ac[áa]|habían (contado|dicho)/)
  expect(guardado(), `${donde}: lo guardado`).not.toMatch(/4747|5151/)
}
const lista = async (s: ReturnType<typeof armar>, quien = 'Ana P.') => { const u = userEvent.setup(); render(<ConteoFlujo fuente={s.fuente} />); await u.click(await screen.findByRole('button', { name: quien })); return u }
const boton = (n: string | RegExp) => screen.getByRole('button', { name: n })

beforeEach(() => localStorage.clear())
afterEach(() => cleanup())

describe('la recorrida', () => {
  it('con lo que ya sabía de antes y una base que lo cuenta todo: ninguna pantalla lo muestra y el aparato no lo guarda', async () => {
    yaSabia(); expect(guardado()).toMatch(/4747[\s\S]*5151|5151[\s\S]*4747/)
    const s = armar(['p1']); const u = await lista(s, 'Jefa F.')
    await waitFor(() => limpio('lugares')); expect(screen.getByTestId('estado-L1').textContent).toBe('↺ Volver a contar'); expect(document.body.textContent).toContain('No se pudo enviar Heladera')      // gana el pedido; el rechazo sigue a la vista, sin el número
    await u.click(boton('Terminar conteo de Barra')); await screen.findByTestId('confirmar-terminar'); limpio('terminar'); await u.click(boton('Volver'))
    await u.click(screen.getByTestId('cerrar-conteo-boton')); await screen.findByTestId('duda-d2'); limpio('cerrar'); expect(screen.queryByTestId('duda-d1')).toBeNull()
    expect(screen.getByTestId('cierre-recontar-L1').textContent).toBe('Falta volver a contar: Cerveza B'); expect(screen.getByTestId('cierre-L1').textContent).toContain('83 botella')      // de lo demás, todo
    await u.click(boton('Volver')); await u.click(boton(/Heladera/)); await screen.findByTestId('reconteo-a-ciegas'); limpio('recontar')
    await u.click(boton('5')); await u.click(boton('Listo ›')); limpio('recontar, tecleado'); await u.click(screen.getByTestId('guardar-seguir'))
    await waitFor(() => expect(s.b.enviados.some(i => i.envio.reconteo)).toBe(true)); await waitFor(() => limpio('después de mandar'))
    expect(s.b.enviados.flatMap(i => i.envio.lineas).filter(l => l.producto_id === 'p1').map(l => l.cantidad)).toEqual([5])      // «Sí, están bien» no salió nunca
  })
  it('sin pedido, todo eso sí se ve (la recorrida mira de verdad)', async () => {
    yaSabia(); await lista(armar(null)); expect(await screen.findByTestId('confirmar-c1')).toBeTruthy(); expect(document.body.innerHTML).toMatch(/4747/); expect(guardado()).toMatch(/4747/)
  })
})

describe('lo que no pidieron no se toca', () => {
  it('«números muy distintos»: queda el otro producto, el lugar dice «Volver a contar» y al confirmar no viaja lo pedido', async () => {
    localStorage.setItem(CLAVE_COLA, JSON.stringify([item('c1', 'confirmar', [linea('p1', NUMERO), linea('p2', 83)], { a_confirmar: [raro('p1', NUMERO), raro('p2', 83)] })]))
    const s = armar(['p1']); const u = await lista(s); const aviso = await screen.findByTestId('confirmar-c1')
    expect(aviso.textContent).toContain('Sake A: 83'); expect(aviso.textContent).not.toContain('Cerveza B'); expect(screen.getByTestId('estado-L1').textContent).toBe('↺ Volver a contar')
    await u.click(boton('Sí, están bien')); await waitFor(() => expect(s.b.enviados).toHaveLength(1)); expect(s.b.enviados[0].envio.lineas).toEqual([{ ...linea('p2', 83), fuera_confirmado: true }])
  })
  it('los avisos de otro producto, y los del propio reconteo, siguen hasta «Entendido»', async () => {
    localStorage.setItem('inv.conteo.descartes:aparato', JSON.stringify([{ id: 'd1', local: 'l', lugar_id: 'L1', fecha_catalogo: HOY, productos: [{ producto_id: 'p1', nombre: 'Cerveza B', motivo: 'ya_recontado' }], cambiadas: [{ producto_id: 'p1', nombre: 'Cerveza B', antes: NUMERO }, { producto_id: 'p2', nombre: 'Sake A', antes: 12 }] }]))
    await lista(armar(['p1'])); const t = (await screen.findByTestId('descarte-d1')).textContent
    expect(t).toContain('otra persona ya lo había recontado'); expect(t).toContain('Sake A: habían contado 12'); expect(t).not.toContain('4747')
  })
  it('lo que todavía no salió se manda (no se pierde), no cumple el pedido y al salir no queda en el aparato', async () => {
    localStorage.setItem(CLAVE_COLA, JSON.stringify([item('v1', 'pendiente')])); const s = armar(['p1']); await lista(s)
    await waitFor(() => expect(s.b.enviados.map(i => i.id)).toEqual(['v1'])); expect(s.b.enviados[0].envio.reconteo).toBeUndefined(); await waitFor(() => limpio('después de salir'))
  })
})

it('olvidar toca la cola y los avisos guardados, y deja como estaban lo que no salió, lo que espera que habiliten el aparato y la respuesta a ese pedido', async () => {
  yaSabia(); const { fuente } = armar(['p1']); const r = await fuente.catalogo('barra'); if (!r.ok) throw new Error('sin lista')
  olvidarLoPedido(fuente.almacen, 'aparato', r.data); expect(guardado().replace(/^inv.conteo.catalogo.*$/m, '')).not.toMatch(/4747|5151/)
  const quedan = [item('a', 'pendiente'), item('b', 'rechazado', undefined, { por_credencial: true }), { ...item('c', 'rechazado'), envio: { ...item('c', 'rechazado').envio, reconteo: { pedido: 'ped' } } }]
  expect(colaSinLoPedido(quedan, r.data)).toEqual(quedan)
})

describe('el pedido llega con la pantalla abierta', () => {
  it('contando ese lugar: el producto sale de la lista, con su pregunta, y no se manda; lo demás sigue', async () => {
    const s = armar(null); const u = await lista(s); await u.click(boton(/Heladera/)); await screen.findByTestId('renglon-p1')
    await u.click(screen.getByTestId('prod-p1')); await u.click(boton('8')); await u.click(boton('Listo ›')); expect((await screen.findByTestId('vez-pasada')).textContent).toContain('5151')
    s.b.pedido = ['p1']; localStorage.setItem(CLAVE_COLA, JSON.stringify([item('v0', 'pendiente', [linea('p3', 60)])])); window.dispatchEvent(new Event('online'))      // sale algo de la cola y baja la lista nueva
    expect((await screen.findByTestId('pedido-nuevo')).textContent).toContain('El encargado pidió volver a contar Cerveza B'); await waitFor(() => limpio('lugar abierto')); expect(screen.queryByTestId('renglon-p1')).toBeNull()
    expect(localStorage.getItem(`inv.conteo.borrador:aparato:l:L1:${HOY}`) ?? '').not.toContain('p1')      // el 8 que estaba tecleando no vuelve al borrador
    s.b.enviados.length = 0; await u.click(screen.getByTestId('prod-p2')); await u.click(boton('Listo ›')); await u.click(screen.getByTestId('prod-p3')); await u.click(boton('6')); await u.click(screen.getByTestId('guardar-seguir'))
    await waitFor(() => expect(s.b.enviados).toHaveLength(1)); expect(s.b.enviados[0].envio.lineas.map(l => l.producto_id)).toEqual(['p3'])      // ni p1, ni p2 por tocar «Listo» sin teclear
  })
  it('en «Cerrar conteo»: se tapa en el acto, con las dudas y la marca «está bien»', async () => {
    const s = armar(null); const u = await lista(s, 'Jefa F.'); await u.click(await screen.findByTestId('cerrar-conteo-boton')); await screen.findByTestId('duda-d1'); expect(document.body.innerHTML).toMatch(/4747/)
    await u.click(screen.getAllByRole('checkbox')[0])
    s.b.pedido = ['p1']; localStorage.setItem(CLAVE_COLA, JSON.stringify([item('v0', 'pendiente', [linea('p3', 60)])])); window.dispatchEvent(new Event('online'))
    await waitFor(() => limpio('cerrar abierto')); expect(screen.queryByTestId('duda-d1')).toBeNull(); expect(screen.getByTestId('cierre-recontar-L1')).toBeTruthy()
    s.b.pedido = null; await u.click(boton('Mirar de nuevo')); await waitFor(() => expect(screen.getAllByRole('checkbox')).toHaveLength(2)); expect((screen.getAllByRole('checkbox')[0] as HTMLInputElement).checked).toBe(false)
  })
  it('un número de la otra área no se muestra sin haber mirado si lo mandaron a recontar', async () => {
    localStorage.setItem(CLAVE_COLA, JSON.stringify([item('c1', 'confirmar', undefined, { a_confirmar: [raro('p1', NUMERO)] })])); const s = armar(['p1'], ['barra', 'cocina']); const u = userEvent.setup(); render(<ConteoFlujo fuente={s.fuente} />)
    await u.click(boton('Cocina')); await screen.findByText('¿Quién cuenta?'); expect(document.body.textContent).toContain('Hay números para confirmar en Barra.'); expect(document.body.innerHTML).not.toMatch(/4747|5151/)
    await u.click(screen.getByRole('tab', { name: 'Barra' })); await waitFor(() => limpio('ya en Barra')); expect(document.body.textContent).not.toContain('Hay números para confirmar')
  })
})

it('la tarjeta dice cuáles: hasta tres nombres y «y N más»', async () => {
  expect([1, 2, 3, 4, 5].map(n => listaCorta(['A', 'B', 'C', 'D', 'E'].slice(0, n)))).toEqual(['A', 'A y B', 'A, B y C', 'A, B, C y 1 más', 'A, B, C y 2 más'])
  await lista(armar(['p1', 'p2'])); expect((await screen.findByTestId('por-recontar-L1')).textContent).toBe('Falta volver a contar: Cerveza B y Sake A')
})

// Ronda 3: la tablet ya estaba abierta. NINGUNA de estas pruebas vuelve a montar la app: antes se recargaba siempre y por eso no se vio.
describe('la tablet ya estaba abierta cuando pidieron el reconteo', () => {
  const visible = (v: 'hidden' | 'visible') => { Object.defineProperty(document, 'visibilityState', { configurable: true, value: v }); document.dispatchEvent(new Event('visibilitychange')) }
  afterEach(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' }) })
  const contarLecturas = (s: ReturnType<typeof armar>) => { const real = s.fuente.catalogo; const n = { leidas: 0 }; s.fuente.catalogo = async (...x) => { n.leidas++; return real(...x) }; return n }

  it('al tocar el lugar lee la lista y lo abre a ciegas: el número no se ve en ningún momento', async () => {
    const s = armar(null); const u = await lista(s); await screen.findByTestId('estado-L1'); s.b.pedido = ['p1']
    let suelta = () => {}; const real = s.fuente.catalogo; s.fuente.catalogo = async a => { await new Promise<void>(r => { suelta = r }); return real(a) }
    await u.click(boton(/Heladera/)); expect((await screen.findByTestId('abriendo')).textContent).toBe('Abriendo Heladera…'); expect(document.body.innerHTML).not.toMatch(/4747/); suelta()
    await screen.findByTestId('reconteo-a-ciegas'); limpio('abierto'); expect(screen.queryByTestId('renglon-p2')).toBeNull(); expect(screen.queryByTestId('sin-comprobar')).toBeNull()
  })
  it('al volver a primer plano y al volver a Lugares', async () => {
    const s = armar(null); const u = await lista(s); await screen.findByTestId('estado-L1'); s.b.pedido = ['p1']; visible('hidden'); await new Promise(r => setTimeout(r, 20)); expect(screen.getByTestId('estado-L1').textContent).not.toContain('Volver')
    visible('visible'); await waitFor(() => expect(screen.getByTestId('estado-L1').textContent).toBe('↺ Volver a contar')); limpio('primer plano')
    await u.click(boton(/Estante/)); await screen.findByTestId('renglon-p4'); s.b.pedido = ['p1', 'p2']; await u.click(boton('‹ Lugares')); await waitFor(() => expect(screen.getByTestId('por-recontar-L1').textContent).toContain('Sake A'))
  })
  it('cada tanto con la lista a la vista; contando, no', async () => {
    const s = armar(null); s.fuente.cadaMs = 30; const n = contarLecturas(s); const u = await lista(s); await screen.findByTestId('estado-L1'); s.b.pedido = ['p1']
    await waitFor(() => expect(screen.getByTestId('por-recontar-L1')).toBeTruthy()); await u.click(boton(/Estante/)); await screen.findByTestId('renglon-p4'); await new Promise(r => setTimeout(r, 40)); const antes = n.leidas; await new Promise(r => setTimeout(r, 120)); expect(n.leidas).toBe(antes)
  })
  it('volver a primer plano con el lugar abierto no pisa lo que se está tecleando', async () => {
    const s = armar(null); const u = await lista(s); await u.click(boton(/Heladera/)); await screen.findByTestId('renglon-p3'); await u.click(screen.getByTestId('prod-p3')); await u.click(boton('9')); s.b.pedido = ['p1']; visible('visible')
    await screen.findByTestId('pedido-nuevo'); expect(screen.getByTestId('valor-p3').textContent).toMatch(/^9/); await u.click(boton('5')); expect(screen.getByTestId('valor-p3').textContent).toMatch(/^95/)
  })
  it.each([['sin señal', async () => ({ ok: false as const, red: true, error: 'Sin señal' })], ['si la lista tarda', () => new Promise<never>(() => {})]])('%s abre con lo que tiene y lo dice', async (_n, catalogo) => {
    const s = armar(null); s.fuente.esperaListaMs = 30; const u = await lista(s); await screen.findByTestId('estado-L1'); s.fuente.catalogo = catalogo
    await u.click(boton(/Heladera/)); await screen.findByTestId('renglon-p1'); expect(screen.getByTestId('sin-comprobar').textContent).toContain('No sabemos si pidieron volver a contar')
  })
  it('una lista vieja que llega tarde no destapa lo pedido', async () => {
    const s = armar(null); await lista(s); await screen.findByTestId('estado-L1'); const real = s.fuente.catalogo, vieja = await real('barra'); let suelta = () => {}
    s.fuente.catalogo = async () => { await new Promise<void>(r => { suelta = r }); return vieja }; visible('visible'); await new Promise(r => setTimeout(r, 10)); s.b.pedido = ['p1']; s.fuente.catalogo = real; const llega = suelta; visible('visible')
    await waitFor(() => expect(screen.getByTestId('estado-L1').textContent).toBe('↺ Volver a contar')); llega(); await new Promise(r => setTimeout(r, 20)); expect(screen.getByTestId('estado-L1').textContent).toBe('↺ Volver a contar'); limpio('la vieja no entró')
  })
  it('contado sin señal, aprobado y pedido: dice la verdad, gana «Volver a contar» y al cumplirse no queda trabado', async () => {
    const s = armar(null); const u = await lista(s); await screen.findByTestId('estado-L1'); const ok = s.fuente.enviar; s.fuente.enviar = async () => ({ tipo: 'red' })
    await u.click(boton(/Heladera/)); await screen.findByTestId('renglon-p1'); await u.click(screen.getByTestId('prod-p3')); await u.click(boton('9')); await u.click(screen.getByTestId('guardar-seguir')); await waitFor(() => expect(s.fuente.almacen.leer()).toHaveLength(1))
    if (screen.queryByRole('button', { name: '‹ Lugares' })) await u.click(boton('‹ Lugares'))
    else { await screen.findByTestId('renglon-p4'); await u.click(boton('‹ Lugares')) }
    s.b.pedido = ['p1']; s.fuente.enviar = async () => ({ tipo: 'rechazo', motivo: NO_ENTRO_POR_PEDIDO }); window.dispatchEvent(new Event('online'))
    const aviso = await screen.findByText(/Pidieron volver a contar Cerveza B en Heladera: entrá y contalo/); expect(aviso).toBeTruthy(); expect(document.body.textContent).not.toMatch(/con «Enviar»|No se pudo enviar|sale solo/); expect(screen.getByTestId('estado-L1').textContent).toBe('↺ Volver a contar')
    s.fuente.enviar = ok; s.b.pedido = null; visible('visible'); await waitFor(() => expect(screen.getByTestId('estado-L1').textContent).toBe('Terminado')); await u.click(boton('Entendido')); expect(s.fuente.almacen.leer()).toEqual([])
  })
  it('sin aprobar: entra, y la tarjeta explica que era de antes del pedido', async () => {
    const s = armar(null); s.fuente.vezPasada = async () => ({ ok: true, data: { fuera: false, fecha: null, cantidad: null } }); const u = await lista(s); await screen.findByTestId('estado-L1'); const ok = s.fuente.enviar; s.fuente.enviar = async () => ({ tipo: 'red' })
    await u.click(boton(/Heladera/)); await screen.findByTestId('renglon-p1'); await u.click(screen.getByTestId('no-hay-p1')); await u.click(screen.getByTestId('guardar-seguir')); await waitFor(() => expect(s.fuente.almacen.leer()).toHaveLength(1)); await screen.findByTestId('renglon-p4'); await u.click(boton('‹ Lugares')); expect(screen.queryByTestId('de-antes-L1')).toBeNull()
    s.b.pedido = ['p1']; s.fuente.enviar = async i => ({ ...await ok(i) as object, tipo: 'ok', repetido: false, tipo_guardado: 'completo', a_confirmar: [], cambiadas: [] }); window.dispatchEvent(new Event('online'))
    expect((await screen.findByTestId('de-antes-L1')).textContent).toBe('Lo que mandaste entró, pero era de antes del pedido: hay que contarlo de nuevo.')
  })
})
