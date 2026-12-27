// @vitest-environment happy-dom
// 323 · recontar en la tablet: solo lo pedido, sin el número anterior ni pista de él, y «Listo» no confirma nada si no se teclea. La «base»
// (servidorFalso) hace lo de la 323: las respuestas esperan hasta que está todo lo pedido. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import './sinFrenoToques.testutil'
import { ConteoFlujo, type FuenteConteo } from './ConteoFlujo'
import { almacenMemoria, encolar, type ItemCola } from './colaConteo'
import { parsearCatalogo } from './conteoLogica'
import { servidorFalso } from './servidorFalso.testutil'

const HOY = '2026-12-28'
const prod = (id: string, nombre: string, orden: number) => ({ id, nombre, unidad: 'botella', orden })
const CRUDO = { local: 'l', area: 'barra', hoy: HOY, fecha_conteo: HOY, abierta: true, acepta_no_esta: true, empleados: [{ id: 'e1', nombre: 'Ana P.' }],
  lugares: [
    { id: 'L1', nombre: 'Heladera', orden: 1, envio: null, productos: [prod('p1', 'Cerveza B', 1), prod('p2', 'Sake A', 2), prod('p3', 'Agua D', 3)] },
    { id: 'L2', nombre: 'Estante', orden: 2, envio: null, productos: [prod('p4', 'Vino C', 1)] },
  ] }
const linea = (producto_id: string, cantidad: number) => [producto_id, { producto_id, cantidad, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: false, en: '2026-12-28T14:00:00Z' }] as const
const BORRADOR = (k: string) => `inv.conteo.borrador:aparato:l:${k}:${HOY}`

function armar({ aprobado = false, pide = ['p1', 'p2'] } = {}) {
  const srv = servidorFalso(structuredClone(CRUDO))
  srv.vigentes.set('L1', { tipo: 'completo', aprobado, lineas: new Map([linea('p1', 47), linea('p2', 83), linea('p3', 61)]) })
  srv.pedir('L1', pide, 'no me cierra')
  const vezPasada = vi.fn(async () => ({ ok: true as const, data: { fuera: true, fecha: HOY, cantidad: 47 } }))
  let n = 0
  const fuente: FuenteConteo = { modo: 'aparato', local: 'l', areas: ['barra'], almacen: almacenMemoria(), cadaMs: 0, catalogo: srv.catalogo, enviar: srv.enviar, vezPasada,
    nuevoId: () => `id-${++n}`, ahora: () => new Date('2026-12-28T19:50:00Z') }
  const q = (p: string) => srv.vigentes.get('L1')?.lineas.get(p)?.cantidad
  return { srv, fuente, vezPasada, q }
}
async function lista(s: ReturnType<typeof armar>) {
  const u = userEvent.setup(); render(<ConteoFlujo fuente={s.fuente} />)
  await u.click(await screen.findByRole('button', { name: 'Ana P.' })); return u
}
async function entrar(s: ReturnType<typeof armar>) { const u = await lista(s); await u.click(await screen.findByRole('button', { name: /Heladera/ })); await screen.findByTestId('reconteo-a-ciegas'); return u }
const tecla = (u: ReturnType<typeof userEvent.setup>, t: string) => u.click(screen.getByRole('button', { name: t }))
const guardar = (u: ReturnType<typeof userEvent.setup>) => u.click(screen.getByTestId('guardar-seguir'))
const volver = (u: ReturnType<typeof userEvent.setup>) => u.click(screen.getByRole('button', { name: '‹ Lugares' }))

beforeEach(() => localStorage.clear())
afterEach(() => cleanup())

describe.each([['sin aprobar', false], ['ya aprobado', true]])('un lugar %s', (_n, aprobado) => {
  it('muestra solo lo pedido, vacío, y nada en la pantalla dice los números de antes', async () => {
    const s = armar({ aprobado }); await lista(s)
    expect((await screen.findByTestId('por-recontar-L1')).textContent).toBe('Falta volver a contar: Cerveza B y Sake A')
    expect(screen.getByTestId('motivo-reconteo-L1').textContent).toBe('El encargado pidió volver a contar: no me cierra')    // sin el aviso para la app vieja
    await userEvent.setup().click(screen.getByRole('button', { name: /Heladera/ }))
    expect((await screen.findByTestId('reconteo-a-ciegas')).textContent).toContain('Contá de nuevo solo estos 2 productos')
    expect(screen.getByTestId('valor-p1').textContent).toMatch(/^—/); expect(screen.getByTestId('valor-p2').textContent).toMatch(/^—/); expect(screen.queryByTestId('renglon-p3')).toBeNull()
    expect(document.body.textContent).not.toMatch(/47|83|61/)
  })
  it('«Listo» sin teclear no confirma nada: no sale ningún envío y el pedido sigue', async () => {
    const s = armar({ aprobado }); const u = await entrar(s)
    await tecla(u, 'Listo ›'); await tecla(u, 'Listo ›'); await guardar(u); await screen.findByTestId('estado-L1')
    expect(s.srv.recibidos).toEqual([]); expect(s.srv.pedidos.size).toBe(1); expect(screen.getByTestId('estado-L1').textContent).toBe('↺ Volver a contar')
  })
  it('se cumple recién con todo lo pedido; lo no pedido conserva su número', async () => {
    const s = armar({ aprobado }); const u = await entrar(s)
    await tecla(u, '4'); await tecla(u, '7'); await tecla(u, 'Listo ›'); await guardar(u)
    await u.click(await screen.findByTestId('guardar-a-medias'))
    await waitFor(() => expect(s.srv.recibidos).toHaveLength(1)); expect(s.srv.recibidos[0].envio).toMatchObject({ tipo: 'parcial', reconteo: { pedido: 'ped-1' }, lineas: [{ producto_id: 'p1', cantidad: 47 }] })
    await waitFor(() => expect(screen.getByTestId('por-recontar-L1').textContent).toBe('Falta volver a contar: Sake A')); expect(s.srv.pedidos.size).toBe(1)
    await u.click(screen.getByRole('button', { name: /Heladera/ })); await screen.findByTestId('reconteo-a-ciegas'); expect(screen.queryByTestId('renglon-p1')).toBeNull()
    await u.click(screen.getByTestId('no-hay-p2')); await guardar(u)
    await waitFor(() => expect(s.srv.pedidos.size).toBe(0)); expect([s.q('p1'), s.q('p2'), s.q('p3')]).toEqual([47, 0, 61])
    await waitFor(() => expect(screen.getByTestId('estado-L1').textContent).not.toContain('Volver a contar'))
  })
})

describe('sin pista', () => {
  it('no pregunta «la vez pasada» ni dice «muy distinto» (sería el número de antes)', async () => {
    const s = armar({ pide: ['p1'] }); const u = await entrar(s)
    await tecla(u, '5'); await tecla(u, 'Listo ›'); await guardar(u); await waitFor(() => expect(s.q('p1')).toBe(5))
    expect(s.vezPasada).not.toHaveBeenCalled(); expect(document.body.textContent).not.toMatch(/Muy distinto|vez pasada|47/)
  })
  it('«No está en este lugar» también es una respuesta', async () => {
    const s = armar({ pide: ['p1'] }); const u = await entrar(s)
    await u.click(screen.getByTestId('no-esta-p1')); await guardar(u)
    await waitFor(() => expect(s.srv.recibidos.at(-1)?.envio).toMatchObject({ lineas: [], no_esta: ['p1'], reconteo: { pedido: 'ped-1' } })); expect(s.srv.pedidos.size).toBe(0)
  })
  it('si la base mandara un número de más en el pedido, la app no lo guarda', () => {
    const c = parsearCatalogo({ ...CRUDO, lugares: [{ ...CRUDO.lugares[0], envio: { tipo: 'completo', reconteo: true, reconteo_motivo: 'viejo', pedido: { id: 'x', motivo: 'm', productos: ['p1'], contados: 0, antes: 47 } } }] })
    expect(c?.lugares[0].envio?.pedido).toEqual({ id: 'x', motivo: 'm', productos: ['p1'], contados: 0, tapados: ['p1'] }); expect(c?.lugares[0].envio?.reconteo_motivo).toBe('m')
  })
  it('lo tecleado y sin guardar de antes del pedido no aparece ni se manda; lo de otro producto queda', async () => {
    const s = armar({ pide: ['p1'] }); const v = (cantidad: number) => ({ cantidad, cerradas: null, fraccion: null, gramos_confirmado: false, fuera: false, fuera_confirmado: false })
    localStorage.setItem(BORRADOR('L1'), JSON.stringify({ empleado_id: 'e1', v: 2, actualizado: 'x', valores: { p1: v(47), p3: v(62) } }))
    const u = await entrar(s); expect(screen.getByTestId('valor-p1').textContent).toMatch(/^—/)
    expect(Object.keys(JSON.parse(localStorage.getItem(BORRADOR('L1'))!).valores)).toEqual(['p3'])
    await volver(u); await u.click(await screen.findByRole('button', { name: 'Terminar conteo de Barra' }))
    expect(screen.getByTestId('confirmar-terminar').textContent).toContain('Heladera: falta volver a contar Cerveza B.'); expect(screen.queryByTestId('sin-responder')).toBeNull()
    await u.click(screen.getByRole('button', { name: 'Sí, terminé' }))
    await waitFor(() => expect(s.srv.recibidos).toHaveLength(1)); expect(s.srv.recibidos[0].envio).toMatchObject({ lineas: [{ producto_id: 'p3', cantidad: 62 }] }); expect(s.srv.recibidos[0].envio.reconteo).toBeUndefined()
    expect(s.srv.pedidos.size).toBe(1)
    await waitFor(() => expect((screen.getByRole('button', { name: /Heladera/ }) as HTMLButtonElement).disabled).toBe(false))      // terminada, y lo pedido se puede contar igual
  })
})

describe('sin señal y dos tablets', () => {
  it('al guardar sigue con el próximo lugar que pidieron recontar, no con cualquiera', async () => {
    const s = armar({ pide: ['p1'] }); s.srv.vigentes.set('L2', { tipo: 'completo', lineas: new Map([linea('p4', 7)]) }); s.srv.pedir('L2', ['p4']); const u = await entrar(s)
    await tecla(u, '9'); await u.click(screen.getByRole('button', { name: 'Guardar y seguir → Estante' }))
    await screen.findByTestId('renglon-p4'); expect(screen.getByTestId('valor-p4').textContent).toMatch(/^—/); expect(screen.getByTestId('reconteo-a-ciegas').textContent).toContain('solo este producto')
  })
  it('queda en la tablet, no se vuelve a pedir, y sale una vez al volver', async () => {
    const s = armar({ pide: ['p1'] }); const u = await entrar(s); s.srv.senal(false)
    await tecla(u, '9'); await guardar(u)
    await waitFor(() => expect(screen.getByTestId('estado-L1').textContent).toBe('Recontado')); expect(screen.getByTestId('esperando-L1')).toBeTruthy()
    expect((screen.getByRole('button', { name: /Heladera/ }) as HTMLButtonElement).disabled).toBe(true); expect(s.fuente.almacen.leer()).toHaveLength(1)
    await u.click(screen.getByRole('button', { name: 'Terminar conteo de Barra' })); await u.click(screen.getByRole('button', { name: 'Sí, terminé' }))
    expect(s.fuente.almacen.leer().map(i => i.envio.reconteo)).toEqual([{ pedido: 'ped-1' }])      // «Terminar» no lo repite como un número suelto
    s.srv.senal(true); const antes = s.srv.recibidos.length; window.dispatchEvent(new Event('online')); await waitFor(() => expect(s.q('p1')).toBe(9))
    expect(s.srv.recibidos.slice(antes)).toHaveLength(1); expect(s.fuente.almacen.leer()).toEqual([]); expect(new Set(s.srv.recibidos.map(i => i.id)).size).toBe(1)
  })
  it('un «Terminar» posterior no lo saca de la cola', () => {
    const alm = almacenMemoria(); const item = (id: string, tipo: 'parcial' | 'completo', reconteo?: ItemCola['envio']['reconteo']): ItemCola => ({ id, modo: 'aparato', local: 'l', area: 'barra', fecha_catalogo: HOY, creado_en: 'x', intentos: 0, estado: 'pendiente',
      envio: { id, lugar_id: 'L1', empleado_id: 'e1', tipo, enviado_en: 'x', lineas: [], ...(reconteo ? { reconteo } : {}) } })
    encolar(alm, item('a', 'parcial', { pedido: 'x' })); encolar(alm, item('b', 'parcial')); encolar(alm, item('c', 'completo'))
    expect(alm.leer().map(i => i.id)).toEqual(['a', 'c'])
  })
  it('lo tecleado a medias sigue al cerrar y abrir la app, y es de ESE pedido', async () => {
    const s = armar(); const u = await entrar(s); await tecla(u, '8'); cleanup()
    const w = await entrar(s); expect(screen.getByTestId('valor-p1').textContent).toMatch(/^8/); await volver(w); cleanup(); void u
    s.srv.pedidos.clear(); s.srv.pedir('L1', ['p1']); await entrar(s); expect(screen.getByTestId('valor-p1').textContent).toMatch(/^—/)
  })
  it('gerencia retiró el pedido mientras contaban: se avisa', async () => {
    const s = armar({ pide: ['p1'] }); s.fuente.enviar = async () => ({ tipo: 'ok', repetido: false, tipo_guardado: 'parcial', descartadas: [{ producto_id: 'p1', nombre: 'Cerveza B', motivo: 'ya_no_pedido' }] }); const u = await entrar(s)
    await tecla(u, '9'); await guardar(u); expect(await screen.findByText(/el encargado retiró el pedido; quedó el número que estaba/)).toBeTruthy()
  })
  it('otra tablet lo recontó antes: se avisa y no se pierde callado', async () => {
    const s = armar({ pide: ['p1'] }); const u = await entrar(s); s.srv.pedidos.clear(); s.srv.corregirDesdeOtro('L1', 'p1', 40)
    await tecla(u, '9'); await guardar(u)
    expect(await screen.findByText(/Cerveza B/)).toBeTruthy(); expect(screen.getByText(/otra persona ya lo había recontado con otro número; quedó ese/)).toBeTruthy(); expect(s.q('p1')).toBe(40)
  })
})
