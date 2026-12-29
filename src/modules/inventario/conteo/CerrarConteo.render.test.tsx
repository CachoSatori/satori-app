// @vitest-environment happy-dom
// 307 · el jefe cierra el conteo en la tablet: completo, a medias, sin señal, con cosas sin mandar, corte de red, reabierto y
// correo. La «base» de acá sigue las reglas de la 307 que importan a la pantalla. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import './sinFrenoToques.testutil'
import { ConteoFlujo, type FuenteConteo } from './ConteoFlujo'
import { almacenMemoria } from './colaConteo'
import { servidorFalso } from './servidorFalso.testutil'
import { parsearVer, quedaCompleto, textoCorreo, type Cierre } from './cierreLogica'
import type { PedidoCierre } from '../../../shared/api/invCierre'

const CRUDO = { local: 'l', area: 'cocina', hoy: '2026-12-28', fecha_conteo: '2026-12-28', abierta: true, acepta_no_esta: true,
  empleados: [{ id: 'e1', nombre: 'Ana P.' }, { id: 'e2', nombre: 'Jefa F.' }],
  lugares: [
    { id: 'L1', nombre: 'Heladera', orden: 1, envio: null, productos: [{ id: 'p1', nombre: 'Salsa ficticia', unidad: 'botella', orden: 1 }] },
    { id: 'L2', nombre: 'Estante', orden: 2, envio: null, productos: [{ id: 'p2', nombre: 'Arroz ficticio', unidad: 'botella', orden: 1 }, { id: 'p3', nombre: 'Harina ficticia', unidad: 'botella', orden: 2 }] },
  ] }

function armar() {
  const srv = servidorFalso(structuredClone(CRUDO))
  const b = { cierres: [] as Record<string, unknown>[], raro: false, cortar: false, /** respuestas sin código (502): `antes`, no llegó a la base; `despues`, sí. */ puerta: [] as ('antes' | 'despues')[], falta: false, hayRed: true, correoOk: true, lugar: {} as Record<string, object>, aparte: [] as object[], anterior: null as { fecha: string } | null, contable: true }
  const resumen = () => {
    const lugares = CRUDO.lugares.map(l => {
      const v = srv.vigentes.get(l.id)
      const faltan = l.productos.filter(p => !v?.lineas.has(p.id)).map(p => p.nombre)
      const raro = b.raro && l.id === 'L1' && !!v
      return { id: l.id, nombre: l.nombre, total: l.productos.length, contados: l.productos.length - faltan.length, faltan, salen: [], quedan: [],
        distintos: raro ? [{ producto_id: 'p1', nombre: 'Salsa ficticia', unidad: 'botella', cantidad: 90, confirmado: false, fecha: '2026-12-21', vez_pasada: 9 }] : [],
        estado: !v ? 'sin_contar' : raro ? 'a_confirmar' : v.tipo === 'completo' || faltan.length === 0 ? 'listo' : 'a_medias', reconteo_motivo: null, ...b.lugar[l.id] }
    })
    return { total: 3, contados: lugares.reduce((n, l) => n + l.contados, 0), lugares_total: 2, lugares_contados: lugares.filter(l => l.contados > 0).length, lugares, aparte: b.aparte }
  }
  const crudoVer = (fecha?: string) => { const r = resumen(); return { disponible: true, fecha: fecha ?? '2026-12-28', anterior: fecha ? null : b.anterior, huella: JSON.stringify(r), se_puede_contar: b.contable && !fecha, resumen: r, cierre: fecha ? null : b.cierres.at(-1) ?? null, jefes: [{ id: 'e2', nombre: 'Jefa F.' }] } }
  const correo = vi.fn(async (id: string) => { const c = b.cierres.find(x => x.id === id)!; c.correo = { estado: b.correoOk ? 'enviado' : 'fallo', en: b.correoOk ? '2026-12-28T16:06:00Z' : null, error: b.correoOk ? null : 'resend_500', contador: true }; return b.correoOk })
  const cerrar = vi.fn(async (_a: string, p: PedidoCierre) => {
    if (!b.hayRed) return { ok: false as const, red: true, error: 'Sin señal' }
    const puerta = b.puerta.shift()
    if (puerta === 'antes') return { ok: false as const, sinCodigo: true, error: 'No se pudo cerrar. Probá de nuevo; si sigue, avisá al encargado.' }
    const ya = b.cierres.find(x => x.id === p.id)
    if (!ya) {
      if (p.huella !== crudoVer().huella) return { ok: false as const, cambio: true, error: 'El conteo cambió mientras lo mirabas: revisá de nuevo y cerrá.' }
      srv.vigentes.forEach(v => { v.aprobado = true })   // 307: con el cierre vale lo contado
      b.cierres.push({ id: p.id, n: b.cierres.length + 1, tipo: p.aMedias ? 'a_medias' : 'completo', tardio: false, cerrado_en: '2026-12-28T16:05:00Z', quien: 'Jefa F.', contados: resumen().contados, total: 3, reabierto: null, correo: { estado: 'pendiente' } })
    }
    if (puerta) return { ok: false as const, sinCodigo: true, error: 'No se pudo cerrar. Probá de nuevo; si sigue, avisá al encargado.' }
    if (b.cortar) { b.cortar = false; return { ok: false as const, red: true, error: 'Sin señal' } }
    return { ok: true as const, data: parsearVer({ cierre: b.cierres.at(-1) }).cierre as Cierre }
  })
  const ver = vi.fn(async (_a?: string, fecha?: string) => (b.falta ? { ok: false as const, falta: true, error: 'x' } : !b.hayRed ? { ok: false as const, red: true, error: 'Sin señal' } : { ok: true as const, data: parsearVer(crudoVer(fecha)) }))
  let n = 0
  const fuente: FuenteConteo = { modo: 'aparato', local: 'l', areas: ['cocina'], almacen: almacenMemoria(), cadaMs: 0, catalogo: srv.catalogo, enviar: srv.enviar,
    vezPasada: async () => ({ ok: true, data: { fuera: false, fecha: null, cantidad: null } }), nuevoId: () => `id-${++n}`, ahora: () => new Date('2026-12-28T15:00:00Z'), cierre: { ver, cerrar, correo, esperasMs: [5, 5] } }
  const senal = (hay: boolean) => { b.hayRed = hay; srv.senal(hay) }
  return { srv, b, fuente, cerrar, correo, ver, senal }
}
const linea = (producto_id: string, cantidad: number) => ({ producto_id, cantidad, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: false })
const contar = (s: ReturnType<typeof armar>, todo = true) => {
  s.srv.vigentes.set('L1', { tipo: 'completo', lineas: new Map([['p1', { ...linea('p1', 4), en: '2026-12-28T14:00:00Z' }]]) })
  if (todo) s.srv.vigentes.set('L2', { tipo: 'completo', lineas: new Map([['p2', { ...linea('p2', 1), en: '2026-12-28T14:00:00Z' }], ['p3', { ...linea('p3', 2), en: '2026-12-28T14:00:00Z' }]]) })
}
async function abrir(s: ReturnType<typeof armar>, quien = 'Ana P.') {
  const u = userEvent.setup()
  render(<ConteoFlujo fuente={s.fuente} />)
  await u.click(await screen.findByRole('button', { name: quien }))
  return u
}
const boton = () => screen.findByTestId('cerrar-conteo-boton')

beforeEach(() => localStorage.clear())
afterEach(() => cleanup())

describe('cerrar el conteo', () => {
  it('completo: el jefe elige su nombre, confirma, sale UN correo y los lugares quedan cerrados', async () => {
    const s = armar(); contar(s)
    const u = await abrir(s)
    await u.click(await boton())
    expect((await screen.findByTestId('cierre-cuenta')).textContent).toBe('3 de 3 productos · 2 de 2 lugares')
    const cerrar = screen.getByRole('button', { name: 'Cerrar conteo' }) as HTMLButtonElement
    expect(cerrar.disabled).toBe(true)                      // cuenta Ana, que no es jefa: hay que elegir quién cierra
    await u.click(screen.getByRole('button', { name: 'Jefa F.' }))
    await u.click(cerrar)
    await u.dblClick(screen.getByRole('button', { name: 'Sí, cerrar' }))
    expect(await screen.findByTestId('cierre-hecho')).toBeTruthy()
    expect(s.b.cierres).toHaveLength(1)
    expect(s.cerrar.mock.calls[0][1]).toMatchObject({ empleado: 'e2', aMedias: false, confirmar: [] })
    await waitFor(() => expect(screen.getByTestId('cierre-correo').textContent).toMatch(/enviado/))
    expect(s.correo).toHaveBeenCalledTimes(1)
    expect((screen.getByRole('button', { name: /Heladera/ }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByTestId('cerrar-conteo-boton')).toBeNull()
    expect(screen.queryByRole('button', { name: /Terminar conteo/ })).toBeNull()
  })
  it('a medias: nombra lo que falta y lo pregunta; un lugar que nadie contó se puede contar hasta cerrar', async () => {
    const s = armar(); contar(s, false)
    localStorage.setItem('inv.conteo.terminada:aparato:l:cocina:2026-12-28', '{"en":"x"}')   // ya «terminada» en este aparato
    const u = await abrir(s, 'Jefa F.')
    const b = await boton()
    expect((screen.getByRole('button', { name: /Estante/ }) as HTMLButtonElement).disabled).toBe(false)
    await u.click(b)
    const l = await screen.findByTestId('cierre-L2')
    expect(l.textContent).toMatch(/Nadie lo contó.*Arroz ficticio, Harina ficticia/)
    await u.click(screen.getByRole('button', { name: 'Cerrar a medias' }))      // la jefa contaba: su nombre ya está elegido
    expect(screen.getByTestId('a-medias-detalle').textContent).toMatch(/Quedan 2 productos sin número/)
    await u.click(screen.getByRole('button', { name: 'Todavía no' }))
    expect(s.cerrar).not.toHaveBeenCalled()
    await u.click(screen.getByRole('button', { name: 'Cerrar a medias' }))
    await u.click(screen.getByRole('button', { name: 'Sí, cerrar a medias' }))
    expect((await screen.findByTestId('cierre-hecho')).textContent).toMatch(/a medias por Jefa F\..*1 de 3 productos/)
    expect(s.cerrar.mock.calls[0][1].aMedias).toBe(true)
  })
  it('un número muy distinto: marcado va confirmado; sin marcar, avisa que ese lugar no vale', async () => {
    const s = armar(); contar(s); s.b.raro = true
    const u = await abrir(s, 'Jefa F.')
    await u.click(await boton())
    const l = await screen.findByTestId('cierre-L1')
    expect(l.textContent).toMatch(/90 botella · la vez pasada .*: 9/)
    await u.click(screen.getByRole('button', { name: 'Cerrar a medias' }))
    expect(screen.getByText(/No va a valer: Heladera/)).toBeTruthy()
    await u.click(screen.getByRole('button', { name: 'Todavía no' }))
    await u.click(within(screen.getByTestId('cierre-L1')).getByRole('checkbox'))
    await u.click(screen.getByRole('button', { name: 'Cerrar conteo' }))
    await u.click(screen.getByRole('button', { name: 'Sí, cerrar' }))
    await screen.findByTestId('cierre-hecho')
    expect(s.cerrar.mock.calls[0][1]).toMatchObject({ aMedias: false, confirmar: [{ lugar_id: 'L1', producto_id: 'p1' }] })
  })
})

describe('sin señal', () => {
  it('no se cierra, lo dice y no pierde nada; al volver la señal, sigue', async () => {
    const s = armar(); contar(s)
    const u = await abrir(s, 'Jefa F.')
    const b = await boton()
    s.senal(false)
    await u.click(b)
    expect(await screen.findByText('Sin señal: todavía no se puede cerrar.')).toBeTruthy()
    expect(s.cerrar).not.toHaveBeenCalled()
    s.senal(true)
    await u.click(screen.getByRole('button', { name: 'Probar de nuevo' }))
    expect(await screen.findByTestId('cierre-cuenta')).toBeTruthy()
  })
  it('con un envío en la cola o números sin guardar en este aparato, no se puede cerrar', async () => {
    const s = armar(); contar(s)
    s.fuente.enviar = async () => ({ tipo: 'red' })          // la lista llega, el envío no
    s.fuente.almacen.guardar([{ id: 'q', modo: 'aparato', local: 'l', area: 'cocina', fecha_catalogo: '2026-12-28', creado_en: 'x', intentos: 0, estado: 'pendiente',
      envio: { id: 'q', lugar_id: 'L2', empleado_id: 'e1', tipo: 'parcial', enviado_en: '2026-12-28T14:00:00Z', lineas: [linea('p2', 9)] } }])
    localStorage.setItem('inv.conteo.borrador:aparato:l:L1:2026-12-28', JSON.stringify({ empleado_id: 'e1', v: 2, actualizado: 'x', valores: { p1: linea('p1', 8) } }))
    const u = await abrir(s, 'Jefa F.')
    await u.click(await boton())
    expect(await screen.findByText('Falta mandar: Estante.')).toBeTruthy()
    expect(screen.getByText('Hay números sin guardar en: Heladera.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Cerrar conteo' }) as HTMLButtonElement).disabled).toBe(true)
    expect(s.fuente.almacen.leer()).toHaveLength(1)
  })
  const cerrarlo = async (s: ReturnType<typeof armar>) => {
    const u = await abrir(s, 'Jefa F.')
    await u.click(await boton())
    await u.click(await screen.findByRole('button', { name: 'Cerrar conteo' }))
    await u.click(screen.getByRole('button', { name: 'Sí, cerrar' }))
    return u
  }
  describe('se corta justo al cerrar: se comprueba y se dice la verdad (el MISMO cierre: uno solo, un correo)', () => {
    it.each([['se cortó la señal', (s: ReturnType<typeof armar>) => { s.b.cortar = true }], ['502 y la base ya lo había cerrado', (s: ReturnType<typeof armar>) => { s.b.puerta = ['despues'] }],
      ['502 y no había llegado', (s: ReturnType<typeof armar>) => { s.b.puerta = ['antes', 'antes'] }]])('%s: queda cerrado', async (_n, romper) => {
      const s = armar(); contar(s); romper(s); await cerrarlo(s)
      await screen.findByTestId('cierre-hecho')
      expect(screen.queryByText(/No se pudo cerrar|no sabemos/)).toBeNull()
      expect(s.cerrar.mock.calls.length).toBeGreaterThan(1); expect(new Set(s.cerrar.mock.calls.map(c => JSON.stringify(c[1]))).size).toBe(1)
      expect(s.b.cierres).toHaveLength(1)
      await waitFor(() => expect(s.correo).toHaveBeenCalledTimes(1))
    })
    it('502 y después la base dice que no: «No quedó cerrado», con el motivo', async () => {
      const s = armar(); contar(s)
      s.cerrar.mockImplementationOnce(async () => { s.srv.vigentes.get('L2')!.lineas.delete('p2'); return { ok: false as const, sinCodigo: true, error: 'x' } as never })
      await cerrarlo(s)
      expect(await screen.findByText(/^No quedó cerrado\. El conteo cambió/)).toBeTruthy()
      expect(s.b.cierres).toHaveLength(0); expect(screen.queryByTestId('cierre-sin-saber')).toBeNull()
    })
    it('nadie contesta: dice que todavía no se sabe, no que falló; al volver la señal se comprueba solo', async () => {
      const s = armar(); contar(s); s.b.puerta = ['despues', 'antes', 'antes']; await cerrarlo(s)
      const x = await screen.findByTestId('cierre-sin-saber')
      expect(x.textContent).toContain('Todavía no sabemos si el conteo quedó cerrado.'); expect(screen.queryByText(/No se pudo|No quedó/)).toBeNull()
      expect(s.correo).not.toHaveBeenCalled()
      window.dispatchEvent(new Event('online'))
      await screen.findByTestId('cierre-hecho'); expect(s.b.cierres).toHaveLength(1)
    })
    it('«Comprobar» a mano, y sigue sin saberse: no inventa nada', async () => {
      const s = armar(); contar(s); s.b.puerta = Array(6).fill('antes'); const u = await cerrarlo(s)
      await u.click(await screen.findByRole('button', { name: 'Comprobar' }))
      await waitFor(() => expect(s.cerrar).toHaveBeenCalledTimes(6)); await screen.findByRole('button', { name: 'Comprobar' })
      await u.click(screen.getByRole('button', { name: 'Comprobar' })); await screen.findByTestId('cierre-hecho')
    })
  })
  it('cerrada y sin señal después: sigue cerrada (lo último que se supo)', async () => {
    const s = armar(); contar(s)
    s.b.cierres.push({ id: 'c1', n: 1, tipo: 'completo', cerrado_en: '2026-12-28T16:05:00Z', quien: 'Jefa F.', contados: 3, total: 3, reabierto: null, correo: { estado: 'enviado', contador: true } })
    await abrir(s); await screen.findByTestId('cierre-hecho'); cleanup()
    s.senal(false)
    await abrir(s)
    expect(await screen.findByTestId('cierre-hecho')).toBeTruthy()
    expect((screen.getByRole('button', { name: /Estante/ }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('lo demás', () => {
  it('cambió mientras lo miraba (otra tablet mandó): no cierra, avisa y muestra lo nuevo', async () => {
    const s = armar(); contar(s, false)
    const u = await abrir(s, 'Jefa F.')
    await u.click(await boton())
    await u.click(await screen.findByRole('button', { name: 'Cerrar a medias' }))
    contar(s)
    await u.click(screen.getByRole('button', { name: 'Sí, cerrar a medias' }))
    expect(await screen.findByText(/cambió mientras lo mirabas/)).toBeTruthy()
    expect((await screen.findByTestId('cierre-cuenta')).textContent).toMatch(/3 de 3/)
    expect(s.b.cierres).toHaveLength(0)
  })
  it('reabierto por el contador: se ve el motivo, se vuelve a contar y a cerrar', async () => {
    const s = armar(); contar(s, false)
    s.b.cierres.push({ id: 'c1', n: 1, tipo: 'a_medias', cerrado_en: '2026-12-28T16:05:00Z', quien: 'Jefa F.', contados: 1, total: 3, correo: { estado: 'enviado', contador: true },
      reabierto: { en: '2026-12-28T17:00:00Z', motivo: 'Falta el estante', por: 'Conta Ficticio', solo: false } })
    await abrir(s)
    expect((await screen.findByTestId('cierre-reabierto')).textContent).toMatch(/Conta Ficticio.*«Falta el estante»/)
    expect((screen.getByRole('button', { name: /Estante/ }) as HTMLButtonElement).disabled).toBe(false)
    expect(await boton()).toBeTruthy()
  })
  it('el correo falla: el cierre queda, se ve y se reenvía', async () => {
    const s = armar(); contar(s); s.b.correoOk = false
    const u = await abrir(s, 'Jefa F.')
    await u.click(await boton())
    await u.click(await screen.findByRole('button', { name: 'Cerrar conteo' }))
    await u.click(screen.getByRole('button', { name: 'Sí, cerrar' }))
    await waitFor(() => expect(screen.getByTestId('cierre-correo').textContent).toMatch(/no salió\. El cierre quedó igual/))
    s.b.correoOk = true
    await u.click(screen.getByRole('button', { name: 'Reenviar' }))
    await waitFor(() => expect(screen.getByTestId('cierre-correo').textContent).toMatch(/enviado/))
    expect(s.b.cierres).toHaveLength(1)
  })
  it('se cerró pero el correo no llegó a pedirse: al abrir se pide solo, una vez', async () => {
    const s = armar(); contar(s)
    s.b.cierres.push({ id: 'c1', n: 1, tipo: 'completo', cerrado_en: '2026-12-28T16:05:00Z', quien: 'Jefa F.', contados: 3, total: 3, reabierto: null, correo: { estado: 'pendiente' } })
    await abrir(s)
    await waitFor(() => expect(screen.getByTestId('cierre-correo').textContent).toMatch(/enviado/))
    expect(s.correo).toHaveBeenCalledTimes(1)
  })
  it('una base sin la 307: no hay «Cerrar conteo» y «Terminar conteo» sigue igual', async () => {
    const s = armar(); contar(s); s.b.falta = true
    await abrir(s)
    expect(await screen.findByRole('button', { name: /Terminar conteo/ })).toBeTruthy()
    await waitFor(() => expect(s.ver).toHaveBeenCalled())
    expect(screen.queryByTestId('cerrar-conteo-boton')).toBeNull()
  })
  it('lógica: un estado desconocido nunca es «completo»; sin la copia del contador, se dice', () => {
    const v = parsearVer({ resumen: { lugares: [{ id: 'x', estado: 'algo_nuevo', faltan: [] }] } })
    expect(quedaCompleto(v.resumen, new Set())).toBe(false)
    expect(quedaCompleto(parsearVer({ resumen: { lugares: [] } }).resumen, new Set())).toBe(false)
    const c = parsearVer({ cierre: { id: 'x', correo: { estado: 'enviado', contador: false } } }).cierre!
    expect(textoCorreo(c).texto).toMatch(/no le llegó al contador/)
    expect(textoCorreo(c).mal).toBe(true)
  })
})

describe('ronda 2 del verificador', () => {
  const borrador = (lugar: string, fecha = '2026-12-28') => localStorage.setItem(`inv.conteo.borrador:aparato:l:${lugar}:${fecha}`, JSON.stringify({ empleado_id: 'e1', v: 2, actualizado: 'x', valores: { [lugar === 'L1' ? 'p1' : 'p2']: linea('p1', 8) } }))
  it('todo contado con «Guardar y seguir», sin «Terminar conteo»: se cierra COMPLETO', async () => {
    const s = armar()
    const u = await abrir(s, 'Jefa F.')
    for (const [lugar, n] of [[/Heladera/, 1], [/Estante/, 2]] as const) {
      await u.click(await screen.findByRole('button', { name: lugar })); await screen.findByTestId('pantalla-lugar')
      for (let i = 0; i < n; i++) { await u.click(screen.getByRole('button', { name: '5' })); await u.click(screen.getByRole('button', { name: /^Listo/ })) }
      await u.click(screen.getByTestId('guardar-seguir'))
      await waitFor(() => expect(s.srv.recibidos.length).toBeGreaterThanOrEqual(n))
      if (n === 1) { await screen.findByText('Estante', { selector: '.cnt-area' }); await u.click(screen.getByRole('button', { name: '‹ Lugares' })) }      // siguió solo con el otro
    }
    expect(s.srv.recibidos.every(i => i.envio.tipo === 'parcial')).toBe(true)
    await u.click(await boton())
    await u.click(await screen.findByRole('button', { name: 'Cerrar conteo' }))
    expect(screen.queryByRole('button', { name: 'Cerrar a medias' })).toBeNull()
    await u.click(screen.getByRole('button', { name: 'Sí, cerrar' }))
    await screen.findByTestId('cierre-hecho')
    expect(s.cerrar.mock.calls[0][1]).toMatchObject({ aMedias: false, fecha: '2026-12-28' })
  })
  it('números sin mandar de un lugar que ya vale completo: avisa, no traba y no los borra', async () => {
    const s = armar(); contar(s); s.b.lugar = { L1: { estado: 'vale', bloqueado: true } }; borrador('L1')
    const u = await abrir(s, 'Jefa F.')
    await u.click(await boton())
    expect(await screen.findByText('Hay números sin mandar que no entran: Heladera.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Cerrar conteo' }) as HTMLButtonElement).disabled).toBe(false)
    expect(localStorage.getItem('inv.conteo.borrador:aparato:l:L1:2026-12-28')).toContain('8')
  })
  it('si ese lugar tiene reconteo pedido o está a medias, SÍ traba (se puede contar)', async () => {
    const s = armar(); contar(s); s.b.lugar = { L1: { estado: 'vale_reconteo', bloqueado: false } }; borrador('L1')
    const u = await abrir(s, 'Jefa F.')
    await u.click(await boton())
    expect(await screen.findByText('Hay números sin guardar en: Heladera.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Cerrar a medias' }) as HTMLButtonElement).disabled).toBe(true)
  })
  it('la fecha ya no se puede contar: lo tecleado se avisa y no traba', async () => {
    const s = armar(); contar(s, false); s.b.contable = false; borrador('L2')
    const u = await abrir(s, 'Jefa F.')
    await u.click(await boton())
    expect((await screen.findByText('Hay números sin mandar que no entran: Estante.')).closest('div')!.textContent).toMatch(/quedan sin número/)
    expect((screen.getByRole('button', { name: 'Cerrar a medias' }) as HTMLButtonElement).disabled).toBe(false)
  })
  it('«no está acá»: sale solo si el lugar vale; si no, falta. Al marcar el número raro, pasa a salir', async () => {
    const s = armar(); contar(s); s.b.raro = true; s.b.lugar = { L1: { salen: [{ id: 'x', nombre: 'Queso ficticio' }] }, L2: { estado: 'reconteo', salen: [{ id: 'y', nombre: 'Miel ficticia' }] } }
    const u = await abrir(s, 'Jefa F.')
    await u.click(await boton())
    const l1 = await screen.findByTestId('cierre-L1'), l2 = screen.getByTestId('cierre-L2')
    expect(l2.textContent).toMatch(/Falta:.*Miel ficticia \(dijeron que no está acá\)/)
    expect(l2.textContent).not.toMatch(/Al cerrar salen/)
    expect(l1.textContent).toMatch(/Falta:.*Queso ficticio/)
    await u.click(within(l1).getByRole('checkbox'))
    expect(l1.textContent).toMatch(/Al cerrar salen.*Queso ficticio/)
    expect(l1.textContent).not.toMatch(/Falta:/)
  })
  it('lugar sin productos: lo dice y no ofrece cerrar «completo»', async () => {
    const s = armar(); contar(s); s.b.aparte = [{ nombre: 'Bodega vacía', motivo: 'sin_productos' }]
    const u = await abrir(s, 'Jefa F.')
    await u.click(await boton())
    expect(await screen.findByText(/Lugar sin productos: Bodega vacía/)).toBeTruthy()
    expect(screen.queryByText('Está todo contado.')).toBeNull()
    await u.click(screen.getByRole('button', { name: 'Cerrar a medias' }))
    expect(screen.getByText(/Lugar sin productos: Bodega vacía/)).toBeTruthy()
  })
  it('el conteo anterior sin cerrar se ofrece y se cierra con SU fecha; el actual sigue abierto', async () => {
    const s = armar(); contar(s); s.b.anterior = { fecha: '2026-12-21' }
    const u = await abrir(s, 'Jefa F.')
    await u.click(await screen.findByRole('button', { name: /Cerrar el conteo del Lunes 21 de diciembre/ }))
    expect(await screen.findByText('Conteo del Lunes 21 de diciembre')).toBeTruthy()
    await u.click(await screen.findByRole('button', { name: 'Cerrar conteo' }))
    s.cerrar.mockImplementationOnce(async (_a, p) => { s.b.anterior = null; return { ok: true as const, data: parsearVer({ cierre: { id: p.id, tipo: 'completo', correo: { estado: 'pendiente' } } }).cierre! } })
    s.correo.mockResolvedValueOnce(true)
    await u.click(screen.getByRole('button', { name: 'Sí, cerrar' }))
    expect(await screen.findByText('Quedó cerrado el conteo del Lunes 21 de diciembre.')).toBeTruthy()
    expect(s.cerrar.mock.calls[0][1].fecha).toBe('2026-12-21')
    expect(s.correo).toHaveBeenCalledTimes(1)
    expect(await boton()).toBeTruthy()
    await waitFor(() => expect(screen.queryByTestId('cierre-anterior')).toBeNull())
  })
})

describe('menores del cierre (#635)', () => {
  const borrador = (lugar: string, cantidad: number, fecha = '2026-12-28') => localStorage.setItem(`inv.conteo.borrador:aparato:l:${lugar}:${fecha}`,
    JSON.stringify({ empleado_id: 'e1', v: 2, actualizado: 'x', valores: { [lugar === 'L1' ? 'p1' : 'p2']: linea(lugar === 'L1' ? 'p1' : 'p2', cantidad) } }))
  const guardado = (lugar: string, fecha = '2026-12-28') => localStorage.getItem(`inv.conteo.borrador:aparato:l:${lugar}:${fecha}`)
  const cerrarDesdeOtra = (s: ReturnType<typeof armar>) => { s.srv.vigentes.forEach(v => { v.aprobado = true }); s.b.cierres.push({ id: 'c1', n: 1, tipo: 'a_medias', cerrado_en: '2026-12-28T16:05:00Z', quien: 'Jefa F.', contados: 1, total: 3, reabierto: null, correo: { estado: 'enviado', contador: true } }) }

  describe('conteo de la fecha anterior', () => {
    const abrirAnterior = async (s: ReturnType<typeof armar>) => {
      const u = await abrir(s, 'Jefa F.')
      await u.click(await screen.findByRole('button', { name: /Cerrar el conteo del Lunes 21 de diciembre/ }))
      await screen.findByText('Conteo del Lunes 21 de diciembre')
      return u
    }
    it('mira lo tecleado y la cola de SU fecha: lo del conteo de hoy no traba ni se nombra', async () => {
      const s = armar(); contar(s); s.b.anterior = { fecha: '2026-12-21' }
      borrador('L1', 8); borrador('L2', 9, '2026-12-21')
      s.fuente.almacen.guardar([{ id: 'hoy', modo: 'aparato', local: 'l', area: 'cocina', fecha_catalogo: '2026-12-28', creado_en: 'x', intentos: 1, estado: 'rechazado', motivo: 'x',
        envio: { id: 'hoy', lugar_id: 'L1', empleado_id: 'e1', tipo: 'parcial', enviado_en: '2026-12-28T14:00:00Z', lineas: [linea('p1', 8)] } }])
      await abrirAnterior(s)
      expect((await screen.findByText('Hay números sin mandar que no entran: Estante.')).closest('div')!.textContent).toMatch(/Esa fecha ya no se puede contar: quedan sin número/)
      expect(screen.getByTestId('cerrar-conteo').textContent).not.toMatch(/(no se pudo mandar|sin guardar en|no entran): Heladera/)
      expect((screen.getByRole('button', { name: 'Cerrar conteo' }) as HTMLButtonElement).disabled).toBe(false)
      expect(guardado('L1')).toContain('8')
      expect(guardado('L2', '2026-12-21')).toContain('9')
    })
    it('un envío rechazado de esa fecha traba y pide descartarlo, no contarlo de nuevo', async () => {
      const s = armar(); contar(s); s.b.anterior = { fecha: '2026-12-21' }
      s.fuente.almacen.guardar([{ id: 'q', modo: 'aparato', local: 'l', area: 'cocina', fecha_catalogo: '2026-12-21', creado_en: 'x', intentos: 1, estado: 'rechazado', motivo: 'Fecha cerrada.',
        envio: { id: 'q', lugar_id: 'L2', empleado_id: 'e1', tipo: 'parcial', enviado_en: '2026-12-21T14:00:00Z', lineas: [linea('p2', 9)] } }])
      await abrirAnterior(s)
      const t = (await screen.findByText(/Hay un envío que no se pudo mandar: Estante/)).closest('div')!.textContent
      expect(t).toMatch(/ya no se cuenta: descartalo/)
      expect(t).not.toMatch(/Contalo de nuevo/)
      expect((screen.getByRole('button', { name: 'Cerrar conteo' }) as HTMLButtonElement).disabled).toBe(true)
    })
    it('sin aprobar: avisa que falta cerrarlo', async () => {
      const s = armar(); contar(s); s.b.anterior = { fecha: '2026-12-21' }; s.b.lugar = { L1: { estado: 'vale' } }
      await abrir(s, 'Jefa F.')
      expect((await screen.findByTestId('cierre-anterior')).textContent).toMatch(/Quedó sin cerrar.*no esté aprobado no vale hasta que el jefe lo cierre/)
    })
    it('ya aprobado por gerencia: no pide nada; se puede cerrar igual', async () => {
      const s = armar(); contar(s, false); s.b.anterior = { fecha: '2026-12-21' }; s.b.lugar = { L1: { estado: 'vale', bloqueado: true } }   // L2: nadie lo contó
      const u = await abrir(s, 'Jefa F.')
      const a = await screen.findByTestId('cierre-anterior')
      expect(a.textContent).toMatch(/ya está aprobado: no hay que hacer nada/)
      expect(a.textContent).not.toMatch(/Quedó sin cerrar|no vale/)
      await u.click(within(a).getByRole('button', { name: 'Cerrarlo igual (jefe)' }))
      expect(await screen.findByText('Conteo del Lunes 21 de diciembre')).toBeTruthy()
    })
    it('no se pudo leer cómo quedó: nunca dice que ya está aprobado', async () => {
      const s = armar(); contar(s); s.b.anterior = { fecha: '2026-12-21' }; s.b.lugar = { L1: { estado: 'vale' }, L2: { estado: 'vale' } }
      const ver = s.fuente.cierre!.ver
      s.fuente.cierre!.ver = async (a, f) => (f ? { ok: false, red: true, error: 'Sin señal' } : ver(a, f))
      await abrir(s, 'Jefa F.')
      expect((await screen.findByTestId('cierre-anterior')).textContent).toMatch(/Quedó sin cerrar/)
    })
    it('esa lectura no contesta: el cierre de hoy se ve igual', async () => {
      const s = armar(); contar(s, false); cerrarDesdeOtra(s); s.b.anterior = { fecha: '2026-12-21' }; borrador('L2', 9)
      const ver = s.fuente.cierre!.ver
      s.fuente.cierre!.ver = async (a, f) => (f ? new Promise(() => {}) : ver(a, f))
      await abrir(s)
      expect(await screen.findByTestId('cierre-hecho')).toBeTruthy()
      expect(screen.getByTestId('no-entraron').textContent).toMatch(/Arroz ficticio: 9/)
      // mientras no se sabe cómo quedó, se puede cerrar el anterior, y el de hoy ya quedó guardado en el aparato
      expect(within(screen.getByTestId('cierre-anterior')).getByRole('button', { name: /Cerrar el conteo del Lunes 21/ })).toBeTruthy()
      expect(localStorage.getItem('inv.conteo.cierre:l:cocina')).toContain('"c1"')
      s.senal(false); s.fuente.cierre!.ver = ver
      window.dispatchEvent(new Event('online'))
      await new Promise(x => setTimeout(x, 30))
      expect(screen.getByTestId('cierre-hecho')).toBeTruthy()
    })
    it('esa lectura no contesta: el correo pendiente de hoy sale igual y «Reenviar» no queda esperando', async () => {
      const s = armar(); contar(s); cerrarDesdeOtra(s); s.b.anterior = { fecha: '2026-12-21' }; s.b.cierres[0].correo = { estado: 'pendiente' }; s.b.correoOk = false
      const ver = s.fuente.cierre!.ver
      s.fuente.cierre!.ver = async (a, f) => (f ? new Promise(() => {}) : ver(a, f))
      const u = await abrir(s)
      await waitFor(() => expect(s.correo).toHaveBeenCalledTimes(1))
      s.b.correoOk = true
      await u.click(await screen.findByRole('button', { name: /Reenviar/ }))
      expect(await screen.findByText(/Correo al contador: enviado/)).toBeTruthy()
    })
    it('ya se sabía aprobado: al volver a mirar no pasa por «Quedó sin cerrar»', async () => {
      const s = armar(); contar(s, false); s.b.anterior = { fecha: '2026-12-21' }; s.b.lugar = { L1: { estado: 'vale', bloqueado: true } }
      await abrir(s); await screen.findByText(/ya está aprobado: no hay que hacer nada/)
      const ver = s.fuente.cierre!.ver
      s.fuente.cierre!.ver = async (a, f) => (f ? new Promise(() => {}) : ver(a, f))
      window.dispatchEvent(new Event('online'))
      await new Promise(x => setTimeout(x, 30))
      expect(screen.getByTestId('cierre-anterior').textContent).toMatch(/ya está aprobado/)
    })
    it('aprobado a medias y con un número de acá: ni «Terminar conteo», ni reconteo, ni «quedan sin número»', async () => {
      const s = armar(); contar(s); s.b.anterior = { fecha: '2026-12-21' }
      s.b.lugar = { L1: { estado: 'vale', bloqueado: true }, L2: { estado: 'vale_a_medias' } }
      borrador('L1', 8, '2026-12-21')
      const u = await abrir(s, 'Jefa F.')
      await u.click(await screen.findByRole('button', { name: 'Cerrarlo igual (jefe)' }))
      expect((await screen.findByText('Hay números sin mandar que no entran: Heladera.')).closest('div')!.textContent).toMatch(/ya está aprobado: queda lo que se contó ese día/)
      expect(screen.getByTestId('cierre-L2').textContent).toMatch(/Vale lo contado; quedó a medias/)
      expect(screen.getByTestId('cerrar-conteo').textContent).not.toMatch(/Terminar conteo|reconteo|quedan sin número/)
    })
  })

  describe('otra tablet cerró y acá había un borrador', () => {
    it('dice qué números no entraron y qué hacer, y no los borra', async () => {
      const s = armar(); contar(s, false); cerrarDesdeOtra(s); borrador('L2', 9)
      await abrir(s)
      const a = await screen.findByTestId('no-entraron')
      expect(a.textContent).toMatch(/ya se cerró y estos números de esta tablet no se mandaron/)
      expect(a.textContent).toMatch(/Estante: Arroz ficticio: 9 botella/)
      expect(a.textContent).toMatch(/encargado.*reconteo.*reabra/)
      expect(screen.getByTestId('estado-L2').textContent).toBe('Sin mandar')
      expect(guardado('L2')).toContain('9')
    })
    it('se cierra mientras esta persona está dentro del lugar: al volver a Lugares se entera', async () => {
      const s = armar(); contar(s, false)
      const u = await abrir(s)
      await boton()
      await u.click(screen.getByRole('button', { name: /Estante/ })); await screen.findByTestId('pantalla-lugar')
      await u.click(screen.getByRole('button', { name: '7' }))
      cerrarDesdeOtra(s)
      await u.click(screen.getByRole('button', { name: '‹ Lugares' }))
      expect((await screen.findByTestId('no-entraron')).textContent).toMatch(/Arroz ficticio: 7 botella/)
    })
    it('lo reabren: el aviso se va y el número sigue en el lugar', async () => {
      const s = armar(); contar(s, false); cerrarDesdeOtra(s); borrador('L2', 9)
      const u = await abrir(s)
      await screen.findByTestId('no-entraron')
      s.b.cierres[0].reabierto = { en: '2026-12-28T17:00:00Z', motivo: 'Falta el estante', por: 'Conta Ficticio', solo: false }
      await u.click(screen.getByRole('button', { name: 'Actualizar' }))
      await screen.findByTestId('cierre-reabierto')
      expect(screen.queryByTestId('no-entraron')).toBeNull()
      await u.click(screen.getByRole('button', { name: /Estante/ })); await screen.findByTestId('pantalla-lugar')
      expect((await screen.findByTestId('valor-p2')).textContent).toMatch(/^9/)
    })
    it('borrarlos pide confirmar; antes de confirmar siguen', async () => {
      const s = armar(); contar(s, false); cerrarDesdeOtra(s); borrador('L2', 9)
      const u = await abrir(s)
      await u.click(within(await screen.findByTestId('no-entraron')).getByRole('button', { name: 'No hacen falta: borrarlos' }))
      expect(guardado('L2')).toContain('9')
      await u.click(screen.getByRole('button', { name: 'Sí, borrar' }))
      expect(screen.queryByTestId('no-entraron')).toBeNull()
      expect(guardado('L2')).toBeNull()
    })
    it('«No» no borra; «Sí, borrar» borra solo lo listado', async () => {
      const s = armar(); contar(s, false); cerrarDesdeOtra(s)
      borrador('L2', 9); borrador('L2', 5, '2026-12-21'); borrador('OTRO', 5)      // el del conteo anterior tiene su propio aviso (339)
      const u = await abrir(s)
      await u.click(within(await screen.findByTestId('no-entraron')).getByRole('button', { name: 'No hacen falta: borrarlos' }))
      await u.click(screen.getByRole('button', { name: 'No' }))
      expect(guardado('L2')).toContain('9')
      await u.click(within(screen.getByTestId('no-entraron')).getByRole('button', { name: 'No hacen falta: borrarlos' }))
      const antes = Object.keys({ ...localStorage })
      await u.click(screen.getByRole('button', { name: 'Sí, borrar' }))
      expect(antes.filter(k => localStorage.getItem(k) === null)).toEqual(['inv.conteo.borrador:aparato:l:L2:2026-12-28'])
    })
    it('sin nada que avisar no aparece: abierto con borrador, o cerrado con el mismo número que se ve en la base', async () => {
      const s = armar(); contar(s, false); s.srv.vigentes.set('L2', { tipo: 'parcial', lineas: new Map([['p2', { ...linea('p2', 1), en: '2026-12-28T14:00:00Z' }]]) }); borrador('L2', 1)
      await abrir(s); await boton()
      expect(screen.queryByTestId('no-entraron')).toBeNull()
      cleanup(); cerrarDesdeOtra(s)
      await abrir(s); await screen.findByTestId('cierre-hecho')
      expect(screen.queryByTestId('no-entraron')).toBeNull()
    })
    it('lugar aprobado completo: la base no manda sus números, y el texto dice que puede ser el mismo', async () => {
      const s = armar(); contar(s, false); cerrarDesdeOtra(s); borrador('L1', 4); borrador('L2', 9)
      await abrir(s)
      expect((await screen.findByTestId('no-entraron')).textContent).toMatch(/no se mandaron.*Puede que alguno ya esté contado igual/)
      cleanup(); localStorage.removeItem('inv.conteo.borrador:aparato:l:L1:2026-12-28')
      await abrir(s)
      expect((await screen.findByTestId('no-entraron')).textContent).not.toMatch(/contado igual/)
    })
    it('la otra tablet contó y cerró mientras tanto: la lista se vuelve a pedir y el texto dice que puede ser el mismo número', async () => {
      const s = armar(); contar(s, false)
      const u = await abrir(s); await boton()
      await u.click(screen.getByRole('button', { name: /Estante/ })); await screen.findByTestId('pantalla-lugar'); await u.click(screen.getByRole('button', { name: '9' }))
      contar(s); cerrarDesdeOtra(s)
      await u.click(screen.getByRole('button', { name: '‹ Lugares' }))
      await waitFor(() => expect(screen.getByTestId('no-entraron').textContent).toMatch(/Puede que alguno ya esté contado igual/))
    })
    it('sin señal: avisa con lo último que se supo, pero no ofrece borrar (quizá ya lo reabrieron)', async () => {
      const s = armar(); contar(s, false); cerrarDesdeOtra(s); borrador('L2', 9)
      await abrir(s); await screen.findByRole('button', { name: 'No hacen falta: borrarlos' })
      s.senal(false); window.dispatchEvent(new Event('online'))
      await waitFor(() => expect(screen.queryByRole('button', { name: 'No hacen falta: borrarlos' })).toBeNull())
      expect(screen.getByTestId('no-entraron').textContent).toMatch(/Arroz ficticio: 9/)
    })
  })

  describe('todavía no se sabe cómo está el cierre', () => {
    // «Terminar conteo» ya tocado en este aparato, un número sin guardar y el área abierta en la base
    const terminadaConNumero = () => { const s = armar(); contar(s); localStorage.setItem('inv.conteo.terminada:aparato:l:cocina:2026-12-28', '{"en":"x"}'); borrador('L1', 8); return s }
    const espera = () => new Promise(x => setTimeout(x, 40))
    it('red lenta: no alarma ni ofrece borrar; al contestar, el número sigue en el lugar', async () => {
      const s = terminadaConNumero(); const ver = s.fuente.cierre!.ver
      let soltar = () => {}; const llego = new Promise<void>(x => { soltar = x })
      s.fuente.cierre!.ver = async (a, f) => { await llego; return ver(a, f) }
      const u = await abrir(s); await espera()
      expect(screen.getByRole('button', { name: /Heladera/ })).toBeTruthy()
      expect(screen.queryByTestId('no-entraron')).toBeNull()
      soltar(); await boton()
      expect(screen.queryByTestId('no-entraron')).toBeNull()
      await u.click(screen.getByRole('button', { name: /Heladera/ })); await screen.findByTestId('pantalla-lugar')
      expect(screen.getByTestId('valor-p1').textContent).toMatch(/^8/)
    })
    it.each([['no contesta nunca', () => new Promise<never>(() => {})], ['da error', async () => ({ ok: false as const, error: 'x' })], ['no hay señal ni nada guardado', async () => ({ ok: false as const, red: true, error: 'x' })]])(
      '%s: no alarma', async (_n, ver) => {
        const s = terminadaConNumero(); s.fuente.cierre!.ver = ver
        await abrir(s); await espera()
        expect(screen.getByRole('button', { name: /Heladera/ })).toBeTruthy()
        expect(screen.queryByTestId('no-entraron')).toBeNull()
        expect(guardado('L1')).toContain('8')
      })
    it('pero si la lista ya dice que el lugar está aprobado, sí avisa', async () => {
      const s = terminadaConNumero(); s.srv.vigentes.get('L1')!.aprobado = true
      s.fuente.cierre!.ver = async () => ({ ok: false, error: 'x' })
      await abrir(s)
      expect((await screen.findByTestId('no-entraron')).textContent).toMatch(/Ese lugar ya está aprobado.*Salsa ficticia: 8/)
    })
  })
})
