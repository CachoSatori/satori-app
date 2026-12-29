// @vitest-environment happy-dom
// «Terminé: revisar y cerrar»: el aviso al abrir la tablet, la lista única de lo que falta, contestar ahí y cerrar. La «base» sigue las
// reglas de la 307 que importan a la pantalla. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import './sinFrenoToques.testutil'
import { ConteoFlujo, type FuenteConteo } from './ConteoFlujo'
import { almacenMemoria } from './colaConteo'
import { servidorFalso } from './servidorFalso.testutil'
import { parsearVer, type Cierre } from './cierreLogica'
import type { Area } from './conteoLogica'
import type { PedidoCierre } from '../../../shared/api/invCierre'

type Linea = { producto_id: string; cantidad: number; cerradas: null; fraccion: null; gramos_confirmado: boolean; fuera_confirmado: boolean; en: string }
const linea = (producto_id: string, cantidad: number): Linea => ({ producto_id, cantidad, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: false, en: '2026-12-28T14:00:00Z' })
/** `lugares`: por lugar, cuántos productos tiene y cuántos quedaron contados (los primeros). null: nadie lo contó. */
function armar(lugares: [total: number, contados: number | null][], areas: Area[] = ['cocina']) {
  const crudo = { local: 'l', area: 'cocina', hoy: '2026-12-28', fecha_conteo: '2026-12-28', abierta: true, acepta_no_esta: true,
    empleados: [{ id: 'e1', nombre: 'Ana P.' }, { id: 'e2', nombre: 'Jefa F.' }],
    lugares: lugares.map(([total], i) => ({ id: `L${i}`, nombre: `Lugar ${i}`, orden: i, envio: null, productos: Array.from({ length: total }, (_, j) => ({ id: `p${i}-${j}`, nombre: `Producto ${i}-${j}`, unidad: 'botella', orden: j })) })) }
  const srv = servidorFalso(crudo)
  lugares.forEach(([, n], i) => { if (n !== null) srv.vigentes.set(`L${i}`, { tipo: 'parcial', lineas: new Map(Array.from({ length: n }, (_, j) => [`p${i}-${j}`, linea(`p${i}-${j}`, 5)])) }) })
  const b = { cierre: null as Record<string, unknown> | null, raro: new Set<string>(), contable: true, bloqueado: new Set<string>(), hayRed: true, quedan: {} as Record<string, object[]> }
  const pausa = { ver: null as Promise<void> | null }
  const crudoVer = () => {
    const ls = crudo.lugares.map(l => {
      const v = srv.vigentes.get(l.id)
      const faltan = l.productos.filter(p => !v?.lineas.has(p.id) && !v?.noEsta?.has(p.id)).map(p => p.nombre)
      const quedan = b.quedan[l.id] ?? []
      const distintos = l.productos.filter(p => b.raro.has(p.id) && v?.lineas.has(p.id)).map(p => ({ producto_id: p.id, nombre: p.nombre, unidad: 'botella', cantidad: v!.lineas.get(p.id)!.cantidad, confirmado: v!.lineas.get(p.id)!.fuera_confirmado, vez_pasada: 2 }))
      return { id: l.id, nombre: l.nombre, total: l.productos.length, contados: v?.lineas.size ?? 0, faltan, salen: [], quedan, distintos, bloqueado: b.bloqueado.has(l.id),
        estado: !v ? 'sin_contar' : distintos.some(d => !d.confirmado) ? 'a_confirmar' : faltan.length === 0 && quedan.length === 0 ? 'listo' : 'a_medias' }
    })
    const r = { total: ls.reduce((n, l) => n + l.total, 0), contados: ls.reduce((n, l) => n + l.contados, 0), lugares_total: ls.length, lugares_contados: ls.filter(l => l.contados > 0).length, lugares: ls, aparte: [] }
    return { disponible: true, fecha: '2026-12-28', anterior: null, huella: JSON.stringify(r), se_puede_contar: b.contable, resumen: r, cierre: b.cierre, jefes: [{ id: 'e2', nombre: 'Jefa F.' }] }
  }
  const cerrar = vi.fn(async (_a: string, p: PedidoCierre) => {
    if (p.huella !== crudoVer().huella) return { ok: false as const, cambio: true, error: 'El conteo cambió.' }
    b.cierre = { id: p.id, tipo: p.aMedias ? 'a_medias' : 'completo', cerrado_en: '2026-12-28T16:05:00Z', quien: 'Jefa F.', contados: 1, total: 1, correo: { estado: 'enviado', contador: true } }
    return { ok: true as const, data: parsearVer({ cierre: b.cierre }).cierre as Cierre }
  })
  const ver = vi.fn(async (a: Area) => (await pausa.ver, !b.hayRed ? { ok: false as const, red: true, error: 'Sin señal' } : a === 'barra' ? { ok: true as const, data: parsearVer({}) } : { ok: true as const, data: parsearVer(crudoVer()) }))
  let n = 0
  const reloj = { en: '2026-12-28T21:00:00Z' }
  const fuente: FuenteConteo = { modo: 'aparato', local: 'l', areas, almacen: almacenMemoria(), cadaMs: 0, catalogo: srv.catalogo, enviar: srv.enviar,
    vezPasada: async () => ({ ok: true, data: { fuera: false, fecha: null, cantidad: null } }), nuevoId: () => `id-${++n}`, ahora: () => new Date(reloj.en), cierre: { ver, cerrar, correo: async () => true } }
  const senal = (hay: boolean) => { b.hayRed = hay; srv.senal(hay) }
  return { srv, b, fuente, cerrar, ver, senal, reloj, pausa }
}
async function abrir(s: ReturnType<typeof armar>, quien = 'Jefa F.') {
  const u = userEvent.setup()
  render(<ConteoFlujo fuente={s.fuente} />)
  await u.click(await screen.findByRole('button', { name: quien }))
  return u
}
const revisar = async (u: ReturnType<typeof userEvent.setup>) => u.click(await screen.findByRole('button', { name: 'Terminé: revisar y cerrar' }))
const tecla = (name: string | RegExp) => within(screen.getByTestId('numero-en-lista')).getByRole('button', { name })

beforeEach(() => localStorage.clear())
afterEach(() => cleanup())

describe('el aviso al abrir la tablet', () => {
  it('todos los lugares enviados y sin cerrar: se ve antes de elegir el nombre, con el plazo, y lleva a la lista', async () => {
    const s = armar([[2, 2], [2, 1]])
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={s.fuente} />)
    const a = await screen.findByTestId('por-cerrar-cocina')
    expect(screen.getByText('¿Quién cuenta?')).toBeTruthy()
    expect(a.textContent).toMatch(/Falta cerrar el conteo de Cocina.*Los 2 lugares ya están enviados.*todavía no vale.*Queda 1 producto sin número.*hasta mañana, martes 29 de diciembre, a la medianoche/)
    await u.click(within(a).getByRole('button', { name: 'Terminé: revisar y cerrar' }))
    expect(screen.getByText('¿Quién revisa el conteo?')).toBeTruthy()
    await u.click(screen.getByRole('button', { name: 'Jefa F.' }))
    expect(await screen.findByTestId('falta-p1-1')).toBeTruthy()
  })
  it('sigue en «Lugares», y hay un solo botón para cerrar', async () => {
    const s = armar([[2, 2]])
    await abrir(s)
    await screen.findByTestId('por-cerrar-cocina')
    expect(screen.getAllByRole('button', { name: 'Terminé: revisar y cerrar' })).toHaveLength(1)
    expect(screen.queryByRole('button', { name: /Terminar conteo/ })).toBeNull()
  })
  it('no sale si falta un lugar por contar, ni si ya se cerró', async () => {
    const s = armar([[2, 2], [2, null]])
    await abrir(s)
    expect(await screen.findByRole('button', { name: 'Terminé: revisar y cerrar' })).toBeTruthy()
    expect(screen.queryByTestId('por-cerrar-cocina')).toBeNull()
    cleanup()
    const t = armar([[2, 2]]); t.b.cierre = { id: 'c', tipo: 'completo', correo: { estado: 'enviado', contador: true } }
    await abrir(t); await screen.findByTestId('cierre-hecho')
    expect(screen.queryByTestId('por-cerrar-cocina')).toBeNull()
  })
  it('tablet con las dos áreas: sale antes de elegir área', async () => {
    const s = armar([[2, 2]], ['barra', 'cocina'])
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={s.fuente} />)
    await u.click(within(await screen.findByTestId('por-cerrar-cocina')).getByRole('button'))
    expect(screen.queryByTestId('por-cerrar-barra')).toBeNull()
    await u.click(await screen.findByRole('button', { name: 'Jefa F.' }))
    expect(await screen.findByText('¿Cerrar el conteo de Cocina?')).toBeTruthy()
  })
  it('sin señal, lo último que se supo', async () => {
    const s = armar([[2, 2]]); await abrir(s); await screen.findByTestId('por-cerrar-cocina'); cleanup()
    s.senal(false); render(<ConteoFlujo fuente={s.fuente} />)
    expect(await screen.findByTestId('por-cerrar-cocina')).toBeTruthy()
  })
})

describe('la lista de lo que falta', () => {
  it('pocos: agrupados por lugar, se contestan ahí (número, 0, no está) y se cierra completo', async () => {
    const s = armar([[3, 1], [2, 1], [1, 1]])
    const u = await abrir(s); await revisar(u)
    const l0 = await screen.findByTestId('cierre-L0')
    expect(within(l0).getAllByTestId(/^falta-/)).toHaveLength(2)
    expect(within(screen.getByTestId('cierre-L1')).getAllByTestId(/^falta-/)).toHaveLength(1)
    expect(screen.queryByTestId('cierre-L2')).toBeNull()
    expect(screen.getByTestId('cierre-listos').textContent).toMatch(/Lugar 2/)
    expect(screen.getByTestId('cuantos-faltan').textContent).toBe('Faltan 3 productos')
    await u.click(screen.getByRole('button', { name: 'Poner número: Producto 0-1' }))
    await u.click(tecla('1')); await u.click(tecla('2')); await u.click(tecla(/^Listo/))
    expect(screen.getByTestId('respuesta-p0-1').textContent).toMatch(/✓ 12/)
    expect(screen.getByTestId('numero-en-lista').getAttribute('aria-label')).toBe('Producto 0-2, Lugar 0')      // pasó al que sigue
    await u.click(tecla('Volver a la lista'))
    expect(screen.queryByTestId('numero-en-lista')).toBeNull()
    await u.click(screen.getByTestId('no-hay-p0-2'))
    await u.click(screen.getByTestId('no-esta-p1-1')); await u.click(screen.getByRole('button', { name: 'Sí, no está acá' }))
    expect(screen.queryByTestId('cuantos-faltan')).toBeNull()
    expect(s.srv.recibidos).toHaveLength(0)
    await u.click(screen.getByRole('button', { name: 'Cerrar conteo' }))
    await u.click(await screen.findByRole('button', { name: 'Sí, cerrar' }))
    await screen.findByTestId('cierre-hecho')
    expect(s.srv.recibidos.map(i => [i.envio.lugar_id, i.envio.tipo, i.envio.lineas.map(l => l.cantidad), i.envio.no_esta])).toEqual([['L0', 'completo', [12, 0], undefined], ['L1', 'completo', [], ['p1-1']]])
    expect(s.cerrar.mock.calls[0][1].aMedias).toBe(false)
    expect(Object.keys(localStorage).filter(k => k.includes('borrador'))).toEqual([])
  })
  it('más de 10: una tarjeta por lugar, sin «No hay (0)» de un toque, y «Cerrar a medias» destacado', async () => {
    const s = armar([[8, 1], [5, 1]])      // faltan 7 + 4 = 11
    const u = await abrir(s); await revisar(u)
    const l0 = await screen.findByTestId('cierre-L0')
    expect(l0.textContent).toMatch(/Faltan 7 productos.*Producto 0-1, Producto 0-2/)
    expect(screen.queryAllByTestId(/^falta-/)).toHaveLength(0)
    await u.click(screen.getByTestId('resolver-L0'))
    expect(within(l0).getAllByTestId(/^falta-/)).toHaveLength(7)
    expect(screen.queryByRole('button', { name: /No hay \(0\)/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /todos/i })).toBeNull()
    expect(screen.getByRole('button', { name: 'Cerrar a medias' }).className).toMatch(/primaria/)
    // el 0 sigue siendo posible, producto por producto, desde el teclado; con 10 sin contestar la lista no cambia de forma
    await u.click(screen.getByRole('button', { name: 'Poner número: Producto 0-1' })); await u.click(tecla('No hay (0)'))
    expect(screen.getByTestId('respuesta-p0-1').textContent).toMatch(/No hay \(0\)/)
    expect(screen.queryByTestId('no-hay-p0-2')).toBeNull()
  })
  it('con 10 justos no hay tarjetas', async () => {
    const s = armar([[11, 1]]); const u = await abrir(s); await revisar(u)
    expect(await screen.findAllByTestId(/^no-hay-/)).toHaveLength(10)
  })
  it('a medias: dice uno por uno qué queda sin contar, y no manda ningún 0 que nadie puso', async () => {
    const s = armar([[3, 1], [2, null]])
    const u = await abrir(s); await revisar(u)
    await u.click(await screen.findByTestId('no-hay-p0-1'))
    await u.click(screen.getByRole('button', { name: 'Cerrar a medias' }))
    const d = await screen.findByTestId('a-medias-detalle')
    expect(d.textContent).toMatch(/Quedan 3 productos sin contar:.*No es cero.*Lugar 0: Producto 0-2\..*Lugar 1 \(nadie lo contó\): Producto 1-0, Producto 1-1\./)
    await u.click(screen.getByRole('button', { name: 'Sí, cerrar a medias' }))
    await screen.findByTestId('cierre-hecho')
    expect(s.srv.recibidos.flatMap(i => i.envio.lineas.map(l => [l.producto_id, l.cantidad]))).toEqual([['p0-1', 0]])
    expect(s.srv.recibidos[0].envio.tipo).toBe('parcial')
    expect(s.cerrar.mock.calls[0][1].aMedias).toBe(true)
  })
  it('un número recién puesto que es muy distinto a la vez pasada no pasa de largo', async () => {
    const s = armar([[2, 1]]); s.b.raro.add('p0-1')
    const u = await abrir(s); await revisar(u)
    await u.click(await screen.findByRole('button', { name: 'Poner número: Producto 0-1' })); await u.click(tecla('9')); await u.click(tecla('0')); await u.click(tecla(/^Listo/))
    await u.click(screen.getByRole('button', { name: 'Cerrar conteo' }))
    expect(await screen.findByText(/números muy distintos a la vez pasada: miralos/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Sí, cerrar a medias' })).toBeNull()
    await u.click(screen.getByRole('checkbox'))
    await u.click(screen.getByRole('button', { name: 'Cerrar conteo' })); await u.click(await screen.findByRole('button', { name: 'Sí, cerrar' }))
    await screen.findByTestId('cierre-hecho')
    expect(s.cerrar.mock.calls[0][1].confirmar).toEqual([{ lugar_id: 'L0', producto_id: 'p0-1' }])
  })
  it('dijeron «no está acá» pero antes lo habían contado: está en la lista y se arregla con un número', async () => {
    const s = armar([[2, 1]]); s.srv.vigentes.get('L0')!.noEsta = new Map([['p0-1', '2026-12-28T14:00:00Z']])
    s.b.quedan.L0 = [{ id: 'p0-1', nombre: 'Producto 0-1', antes: 4 }]
    const u = await abrir(s); await revisar(u)
    expect((await screen.findByTestId('respuesta-p0-1')).textContent).toMatch(/Dijeron que no está acá, pero antes contaron 4/)
    await u.click(screen.getByRole('button', { name: 'Poner número: Producto 0-1' })); await u.click(tecla('4')); await u.click(tecla(/^Listo/))
    s.b.quedan = {}
    await u.click(screen.getByRole('button', { name: 'Cerrar conteo' }))
    expect(await screen.findByText('Está todo contado.')).toBeTruthy()
  })
  it('un número en gramos imposible pregunta ahí mismo, igual que en el lugar', async () => {
    const s = armar([[2, 1]]); const cat = s.fuente.catalogo
    s.fuente.catalogo = async a => { const r = await cat(a); if (r.ok) Object.assign(r.data.lugares[0].productos[1], { unidad_base: 'g', contenido_base: 1000 }); return r }
    const u = await abrir(s); await revisar(u)
    await u.click(await screen.findByRole('button', { name: 'Poner número: Producto 0-1' }))
    for (const k of ['1', '5', '0', '0']) await u.click(tecla(k))
    await u.click(tecla(/^Listo/))
    expect(screen.getByTestId('pregunta-paquete')).toBeTruthy()
    await u.click(screen.getByTestId('guardar-peso'))
    expect(screen.getByTestId('respuesta-p0-1').textContent).toMatch(/1 ½|1,5/)
  })
  it('un lugar que nadie contó: se abre entero y al guardar vuelve a la lista', async () => {
    const s = armar([[1, 1], [2, null], [1, null]])
    const u = await abrir(s); await revisar(u)
    await u.click(await screen.findByRole('button', { name: 'Ir a contar Lugar 1' }))
    await u.click(screen.getByRole('button', { name: '3' }))
    await u.click(screen.getByRole('button', { name: 'Guardar y volver a Cerrar conteo' }))
    expect(await screen.findByTestId('falta-p1-1')).toBeTruthy()
    expect(screen.queryByTestId('falta-p1-0')).toBeNull()
    expect(screen.queryByTestId('pantalla-lugar')).toBeNull()
  })
})

describe('sin señal y con otra tablet: no se pierde ni se pisa nada', () => {
  it('se corta en la mitad: se contesta igual, queda en la cola y sale al volver', async () => {
    const s = armar([[3, 1]])
    const u = await abrir(s); await revisar(u)
    await screen.findByTestId('falta-p0-1'); s.senal(false)
    await u.click(screen.getByTestId('no-hay-p0-1'))
    await u.click(screen.getByRole('button', { name: 'Cerrar a medias' }))
    expect(await screen.findByText('Sin señal: todavía no se puede cerrar.')).toBeTruthy()
    expect(s.fuente.almacen.leer().map(i => i.envio.lineas.map(l => l.producto_id))).toEqual([['p0-1']])
    expect(screen.queryByTestId('falta-p0-1')).toBeNull()
    await u.click(screen.getByTestId('no-hay-p0-2'))      // sin señal se sigue contestando
    s.senal(true)
    await u.click(screen.getByRole('button', { name: 'Probar de nuevo' }))
    await u.click(await screen.findByRole('button', { name: 'Sí, cerrar' })); await screen.findByTestId('cierre-hecho')
    expect([...s.srv.vigentes.get('L0')!.lineas.values()].map(l => l.cantidad)).toEqual([5, 0, 0])
    expect(s.fuente.almacen.leer()).toHaveLength(0)
  })
  it('«Volver» sin cerrar: lo contestado se manda igual', async () => {
    const s = armar([[2, 1], [2, 1]])
    const u = await abrir(s, 'Ana P.'); await revisar(u)
    await u.click(await screen.findByTestId('no-hay-p0-1'))
    await u.click(screen.getByRole('button', { name: 'Volver' }))
    await waitFor(() => expect(s.srv.recibidos.map(i => [i.envio.lugar_id, i.envio.empleado_id])).toEqual([['L0', 'e1']]))
    expect(s.cerrar).not.toHaveBeenCalled()
  })
  it('el aparato no pudo guardar la respuesta: lo dice y la fila sigue sin responder', async () => {
    const s = armar([[2, 1]])
    const u = await abrir(s); await revisar(u); await screen.findByTestId('falta-p0-1')
    const real = globalThis.localStorage
    vi.stubGlobal('localStorage', { getItem: (k: string) => real.getItem(k), setItem: () => { throw new Error('lleno') }, removeItem: (k: string) => real.removeItem(k) })
    await u.click(screen.getByTestId('no-hay-p0-1')); vi.unstubAllGlobals()
    expect(screen.getByText(/No se pudo guardar en este aparato/)).toBeTruthy()
    expect(screen.getByTestId('respuesta-p0-1').textContent).toMatch(/Sin responder/)
  })
  it('la cola no se pudo guardar: no cierra, lo dice y lo tecleado sigue en el aparato', async () => {
    const s = armar([[2, 1]])
    const u = await abrir(s); await revisar(u)
    await u.click(await screen.findByTestId('no-hay-p0-1'))
    s.fuente.almacen.guardar = () => { throw new Error('lleno') }
    await u.click(screen.getByRole('button', { name: 'Cerrar conteo' }))
    expect(await screen.findByText('Hay números sin guardar en: Lugar 0.')).toBeTruthy()
    expect(localStorage.getItem('inv.conteo.borrador:aparato:l:L0:2026-12-28')).toContain('p0-1')
    expect(s.cerrar).not.toHaveBeenCalled()
  })
  it('otra tablet cerró mientras se contestaba: no se manda (la reabriría), se avisa y el número sigue acá', async () => {
    const s = armar([[2, 1]])
    const u = await abrir(s); await revisar(u)
    await u.click(await screen.findByTestId('no-hay-p0-1'))
    s.b.cierre = { id: 'otra', tipo: 'a_medias', quien: 'Jefa F.', correo: { estado: 'enviado', contador: true } }
    await u.click(screen.getByRole('button', { name: 'Cerrar conteo' }))
    await screen.findByTestId('cierre-hecho')
    expect((await screen.findByTestId('no-entraron')).textContent).toMatch(/Producto 0-1: 0/)
    expect(s.srv.recibidos).toHaveLength(0)
    expect(s.cerrar).not.toHaveBeenCalled()
  })
  it('gerencia aprobó ese lugar mientras tanto: ese no se manda, los otros sí', async () => {
    const s = armar([[2, 1], [2, 1]])
    const u = await abrir(s); await revisar(u)
    await u.click(await screen.findByTestId('no-hay-p0-1')); await u.click(screen.getByTestId('no-hay-p1-1'))
    s.b.bloqueado.add('L0')
    await u.click(screen.getByRole('button', { name: 'Cerrar conteo' }))
    await waitFor(() => expect(s.srv.recibidos.map(i => i.envio.lugar_id)).toEqual(['L1']))
    expect(localStorage.getItem('inv.conteo.borrador:aparato:l:L0:2026-12-28')).toContain('p0-1')
  })
  it('otra tablet cambió algo entre la confirmación y el «Sí»: no cierra a ciegas', async () => {
    const s = armar([[2, 2]])
    const u = await abrir(s); await revisar(u)
    const si = await screen.findByRole('button', { name: 'Sí, cerrar' })
    s.srv.corregirDesdeOtro('L0', 'p0-0', 9); s.srv.vigentes.get('L0')!.lineas.delete('p0-1')
    await u.click(si)
    expect(await screen.findByText('El conteo cambió.')).toBeTruthy()
    expect(await screen.findByTestId('falta-p0-1')).toBeTruthy()
    expect(s.b.cierre).toBeNull()
  })
})

describe('cada respuesta sale a nombre de quien la tecleó', () => {
  const enviado = (s: ReturnType<typeof armar>) => s.srv.recibidos.map(i => [i.envio.empleado_id, i.envio.tipo, i.envio.lineas.map(l => l.producto_id)])
  it('una persona contesta, «Cambiar», otra sigue y cierra: dos envíos, uno por persona, y queda completo', async () => {
    const s = armar([[4, 1]])
    const u = await abrir(s, 'Ana P.'); await revisar(u)
    await u.click(await screen.findByTestId('no-hay-p0-1')); await u.click(screen.getByTestId('no-hay-p0-2'))
    await u.click(screen.getByRole('button', { name: 'Cambiar' })); await u.click(screen.getByRole('button', { name: 'Jefa F.' }))
    await screen.findByRole('button', { name: 'Cerrar a medias' })
    expect(enviado(s)).toEqual([['e1', 'parcial', ['p0-1', 'p0-2']]])      // entrar a la lista manda lo de Ana, a nombre de Ana
    await u.click(screen.getByTestId('no-hay-p0-3')); await u.click(screen.getByRole('button', { name: 'Cerrar conteo' }))
    await u.click(await screen.findByRole('button', { name: 'Sí, cerrar' })); await screen.findByTestId('cierre-hecho')
    expect(enviado(s)[1]).toEqual(['e2', 'completo', ['p0-3']])
  })
  it('se cerró la app en el medio, y las dos contestaron el mismo lugar antes de mandar', async () => {
    const s = armar([[4, 1]]); s.srv.senal(false)
    s.senal(true); let u = await abrir(s, 'Ana P.'); await revisar(u)
    await u.click(await screen.findByTestId('no-hay-p0-1')); cleanup()
    s.senal(false)                                      // sin señal: lo de Ana espera en la cola, lo de la jefa se suma
    u = await abrir(s, 'Jefa F.'); await revisar(u)
    await u.click(await screen.findByTestId('no-hay-p0-2')); await u.click(screen.getByTestId('no-hay-p0-3'))
    s.srv.recibidos.length = 0; s.senal(true)
    await u.click(screen.getByRole('button', { name: /Probar de nuevo|Seguir/ }))
    await screen.findByRole('button', { name: 'Sí, cerrar' })
    expect(enviado(s)).toEqual([['e1', 'parcial', ['p0-1']], ['e2', 'completo', ['p0-2', 'p0-3']]])
    expect(s.srv.vigentes.get('L0')!.tipo).toBe('completo')
  })
  it('también con «Terminar conteo» (sin cierre del jefe) y al guardar un lugar', async () => {
    const s = armar([[3, null], [1, null]]); s.fuente.cierre = undefined
    const u = await abrir(s, 'Ana P.')
    await u.click(await screen.findByRole('button', { name: /Lugar 0/ })); await u.click(screen.getByRole('button', { name: '3' })); await u.click(screen.getByRole('button', { name: /^Listo/ }))
    await u.click(screen.getByRole('button', { name: '‹ Lugares' })); await u.click(screen.getByRole('button', { name: 'Cambiar' })); await u.click(screen.getByRole('button', { name: 'Jefa F.' }))
    await u.click(screen.getByRole('button', { name: /Terminar conteo/ }))
    await u.click(screen.getByTestId('no-hay-p0-1')); await u.click(screen.getByTestId('no-hay-p0-2')); await u.click(screen.getByRole('button', { name: 'Sí, terminé' }))
    await waitFor(() => expect(enviado(s)).toEqual([['e1', 'parcial', ['p0-0']], ['e2', 'completo', ['p0-1', 'p0-2']]]))
    cleanup(); localStorage.clear()
    const t = armar([[3, null]]); const v = await abrir(t, 'Ana P.')
    await v.click(await screen.findByRole('button', { name: /Lugar 0/ })); await v.click(screen.getByRole('button', { name: '3' })); await v.click(screen.getByRole('button', { name: '‹ Lugares' }))
    await v.click(screen.getByRole('button', { name: 'Cambiar' })); await v.click(screen.getByRole('button', { name: 'Jefa F.' }))
    await v.click(await screen.findByRole('button', { name: /Lugar 0/ })); await v.click(screen.getByTestId('no-hay-p0-1')); await v.click(screen.getByTestId('guardar-a-medias-ya'))
    await waitFor(() => expect(enviado(t)).toEqual([['e1', 'parcial', ['p0-0']], ['e2', 'parcial', ['p0-1']]]))
  })
  it('un reconteo de un lugar sin aprobar no se parte: si el jefe cierra en el medio, la base rechazaría el segundo', async () => {
    const s = armar([[3, null]]); const cat = s.fuente.catalogo
    s.fuente.catalogo = async a => { const r = await cat(a); if (r.ok) r.data.lugares[0].envio = { tipo: 'parcial', aprobado: false, reconteo: true, reconteo_motivo: 'x', lineas: [], no_esta: [] }; return r }
    localStorage.setItem('inv.conteo.borrador:aparato:l:L0:2026-12-28', JSON.stringify({ empleado_id: 'e1', v: 2, actualizado: 'x', quien: { 'p0-0': 'e1', 'p0-1': 'e2' }, valores: { 'p0-0': linea('p0-0', 4), 'p0-1': linea('p0-1', 6) } }))
    const u = await abrir(s); await revisar(u)
    await waitFor(() => expect(enviado(s)).toEqual([['e2', 'parcial', ['p0-0', 'p0-1']]]))
  })
  it('quien corrige el número de otra persona es quien lo dice', async () => {
    const s = armar([[3, 1]]); let u = await abrir(s, 'Ana P.'); await revisar(u)
    await u.click(await screen.findByTestId('no-hay-p0-1')); cleanup()
    s.pausa.ver = new Promise(() => {}); u = await abrir(s, 'Jefa F.')      // con la base sin contestar: sigue en el aparato
    await u.click(await screen.findByRole('button', { name: /Lugar 0/ })); await u.click(screen.getByTestId('prod-p0-1')); await u.click(screen.getByRole('button', { name: '7' })); await u.click(screen.getByTestId('guardar-a-medias-ya'))
    await waitFor(() => expect(enviado(s)).toEqual([['e2', 'parcial', ['p0-1']]]))
  })
})

describe('lo que cambia mientras se contesta', () => {
  it('otra tablet contestó lo mismo: la fila no se va ni entra otra hasta revisar de nuevo', async () => {
    const s = armar([[3, 1], [2, 1]])
    const u = await abrir(s); await revisar(u); await screen.findByTestId('falta-p0-1')
    s.srv.corregirDesdeOtro('L0', 'p0-1', 6)
    s.fuente.almacen.guardar([{ id: 'q', modo: 'aparato', local: 'l', area: 'cocina', fecha_catalogo: '2026-12-28', creado_en: 'x', intentos: 0, estado: 'pendiente',
      envio: { id: 'q', lugar_id: 'L1', empleado_id: 'e1', tipo: 'parcial', enviado_en: '2026-12-28T15:00:00Z', lineas: [linea('p1-1', 2)] } }])
    window.dispatchEvent(new Event('online'))
    await waitFor(() => expect(screen.getByTestId('respuesta-p0-1').textContent).toMatch(/✓ 6/))
    expect(screen.getAllByTestId(/^falta-/).map(x => x.dataset.fila)).toEqual(['p0-1', 'p0-2', 'p1-1'])
    await u.click(screen.getByRole('button', { name: 'Mirar de nuevo' }))
    await waitFor(() => expect(screen.getAllByTestId(/^falta-/).map(x => x.dataset.fila)).toEqual(['p0-2']))
  })
  it('venció el plazo entre contestar y cerrar: no confirma callado, dice cuál y por qué', async () => {
    const s = armar([[2, 1]])
    const u = await abrir(s); await revisar(u)
    await u.click(await screen.findByTestId('no-hay-p0-1')); s.b.contable = false; s.reloj.en = '2026-12-30T06:05:00Z'
    await u.click(screen.getByRole('button', { name: 'Cerrar conteo' }))
    expect((await screen.findByText('Hay números sin mandar que no entran: Lugar 0.')).closest('div')!.textContent).toMatch(/El plazo para contar venció \(martes 29 de diciembre, a la medianoche\) y no llegaron a mandarse/)
    expect(screen.queryByRole('button', { name: 'Sí, cerrar a medias' })).toBeNull()
    await u.click(screen.getByRole('button', { name: 'Cerrar a medias' }))
    expect(screen.getByText('En esta tablet hay números que no entran: Lugar 0.')).toBeTruthy()
    expect(localStorage.getItem('inv.conteo.borrador:aparato:l:L0:2026-12-28')).toContain('p0-1')
  })
  it('red lenta, «Volver» y entrar enseguida: sale un solo envío, ninguno vacío', async () => {
    const s = armar([[3, 1]])
    const u = await abrir(s); await revisar(u); await u.click(await screen.findByTestId('no-hay-p0-1'))
    let soltar = () => {}; s.pausa.ver = new Promise<void>(x => { soltar = x })
    await u.click(screen.getByRole('button', { name: 'Volver' })); await revisar(u)
    soltar(); s.pausa.ver = null
    await screen.findByTestId('falta-p0-2'); await new Promise(x => setTimeout(x, 30))
    expect(s.srv.recibidos.map(i => i.envio.lineas.length)).toEqual([1])
  })
  it('vuelve la señal: lo dice solo, sin mover ni borrar lo que se está contestando', async () => {
    const s = armar([[3, 1]])
    const u = await abrir(s); await screen.findByTestId('por-cerrar-cocina'); s.senal(false); await revisar(u)
    await screen.findByText('Sin señal: todavía no se puede cerrar.'); await u.click(screen.getByTestId('no-hay-p0-1'))
    s.senal(true); window.dispatchEvent(new Event('online'))
    expect(await screen.findByText('Volvió la señal.')).toBeTruthy()
    expect(screen.queryByText(/Sin señal: todavía/)).toBeNull()
    expect(screen.getByTestId('respuesta-p0-1').textContent).toMatch(/No hay \(0\)/)
    await u.click(screen.getByRole('button', { name: 'Seguir' }))
    expect(await screen.findByTestId('a-medias-detalle')).toBeTruthy()
  })
  it.each([['«No hay (0)»', ['No hay (0)']], ['«Listo» con un 0 tecleado', ['0', /^Listo/]]] as [string, (string | RegExp)[]][])('%s vuelve a la lista: no pasa solo al siguiente', async (_n, teclas) => {
    const s = armar([[4, 1]])
    const u = await abrir(s); await revisar(u)
    await u.click(await screen.findByRole('button', { name: 'Poner número: Producto 0-1' }))
    for (const k of teclas) await u.click(tecla(k))
    expect(screen.queryByTestId('numero-en-lista')).toBeNull()
    expect(['p0-1', 'p0-2', 'p0-3'].map(p => screen.getByTestId(`respuesta-${p}`).textContent!.replace(/ ?cambiar/, ''))).toEqual(['✓ No hay (0)', 'Sin responder', 'Sin responder'])
  })
  it('después de un 0, seguir tocando en ese punto no toca lo que apareció ahí; en otro lado, sí', async () => {
    const s = armar([[4, 1]])
    const u = await abrir(s); await revisar(u)
    await u.click(await screen.findByRole('button', { name: 'Poner número: Producto 0-1' }))
    const aca = { clientX: 100, clientY: 700 }
    fireEvent.click(tecla('No hay (0)'), aca)
    for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole('button', { name: 'Cerrar a medias' }), aca)
    expect(s.srv.recibidos).toHaveLength(0); expect(screen.getByTestId('falta-p0-2')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Poner número: Producto 0-2' }), { clientX: 100, clientY: 300 })
    fireEvent.click(tecla('No hay (0)'), aca)
    expect(screen.getByTestId('respuesta-p0-2').textContent).toMatch(/No hay \(0\)/)
  })
  it('«Sí, cerrar» aparece donde estaba «Cerrar»: el mismo dedo no confirma', async () => {
    const s = armar([[2, 1]])
    const u = await abrir(s); await revisar(u)
    const aca = { clientX: 100, clientY: 780 }
    fireEvent.click(await screen.findByRole('button', { name: 'Cerrar a medias' }), aca)
    for (let i = 0; i < 3; i++) fireEvent.click(await screen.findByRole('button', { name: 'Sí, cerrar a medias' }), aca)
    expect(s.cerrar).not.toHaveBeenCalled(); expect(screen.getByTestId('espera-punto').textContent).toBe('Esperá un momento')
    fireEvent.click(screen.getByRole('button', { name: 'Sí, cerrar a medias' }), { clientX: 100, clientY: 600 })
    await screen.findByTestId('cierre-hecho')
  })
  it('«Listo» pasa al que sigue del mismo lugar; en el último, vuelve a la lista', async () => {
    const s = armar([[3, 1], [2, 1]])
    const u = await abrir(s); await revisar(u)
    await u.click(await screen.findByRole('button', { name: 'Poner número: Producto 0-1' }))
    await u.click(tecla('4')); await u.click(tecla(/^Listo/)); await u.click(tecla('5')); await u.click(tecla(/^Listo/))
    expect(screen.queryByTestId('numero-en-lista')).toBeNull()
    expect(['p0-1', 'p0-2', 'p1-1'].map(p => screen.getByTestId(`respuesta-${p}`).textContent!.replace(/ ?cambiar/, ''))).toEqual(['✓ 4', '✓ 5', 'Sin responder'])
  })
})
