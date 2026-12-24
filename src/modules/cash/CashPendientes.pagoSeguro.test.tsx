// @vitest-environment happy-dom
// (E11) Que nadie pague sin querer ni dos veces. Corre la pantalla REAL con la api REAL (resolverPendiente) sobre una base
// simulada que respeta los filtros del UPDATE, como Postgres: con `status = 'pendiente'` en el WHERE, el segundo cambia 0.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, within, waitFor, fireEvent, cleanup } from '@testing-library/react'
import type { CashMovement, Supplier } from '../../shared/types/database'
import { fi } from './cashUtils'

type Fila = Record<string, unknown> & { id: string; status: string }
type Modo = 'corte' | 'eco' | 'reenvio' | 'niega' | 'rls' | 'cuelga'
const H = vi.hoisted(() => ({
  db: new Map<string, Record<string, unknown>>(),
  creditos: [] as Record<string, unknown>[],
  aparato: new Map<string, string>(),   // qué tiene la cola de ESTE aparato por fila
  escrituras: [] as string[],
  correos: [] as string[][],
  cola: [] as unknown[],
  reloj: 0,
  // por id: 'corte' = no llega · 'eco' = entra pero se pierde la respuesta · 'reenvio' = igual, y el navegador reenvía solo el
  // mismo pedido (lo que hace Chrome) · 'niega' = 4xx · 'rls' = 0 filas · 'cuelga' = nunca contesta
  red: new Map<string, string>(),
  sinLectura: new Set<string>(),        // id de la fila, o 'creditos'
  edge: 'ok' as 'ok' | 'falla',
  antesDeEscribir: null as null | ((id: string) => void),
}))
vi.mock('../../shared/api/supabase', () => {
  const sinRed = { data: null, error: { message: 'TypeError: Failed to fetch' }, status: 0 }
  const consulta = (tabla: string) => {
    const filtros: [string, unknown][] = []
    let ids: string[] = []
    let cambios: Record<string, unknown> | null = null
    const escribir = (id: string) => {
      const f = H.db.get(id)
      if (!f || !filtros.every(([k, v]) => f[k] === v)) return { data: [], error: null, status: 200 }
      Object.assign(f, cambios, { updated_at: `v${++H.reloj}` })
      return { data: [{ id }], error: null, status: 200 }
    }
    const correr = async (): Promise<unknown> => {
      if (tabla === 'credit_applications') return H.sinLectura.has('creditos') ? sinRed
        : { data: H.creditos.filter(c => ids.includes(c.applied_to_movement_id as string)), error: null, status: 200 }
      if (!cambios) return ids.some(id => H.sinLectura.has(id)) ? sinRed
        : { data: ids.map(id => H.db.get(id)).filter(Boolean).map(f => ({ ...f })), error: null, status: 200 }
      const id = filtros.find(f => f[0] === 'id')?.[1] as string
      const modo = H.red.get(id)
      H.escrituras.push(id)
      if (modo === 'corte') return sinRed
      if (modo === 'cuelga') return new Promise(() => {})
      if (modo === 'niega') return { data: null, error: { message: 'permiso denegado' }, status: 403 }
      if (modo === 'rls') return { data: [], error: null, status: 200 }
      H.antesDeEscribir?.(id)
      const r = escribir(id)
      return modo === 'eco' ? sinRed : modo === 'reenvio' ? escribir(id) : r
    }
    const q: Record<string, unknown> = {
      update: (c: Record<string, unknown>) => { cambios = c; return q },
      select: () => q, abortSignal: () => q,
      eq: (k: string, v: unknown) => { filtros.push([k, v]); return q },
      in: (_k: string, v: string[]) => { ids = v; return q },
      then: (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => correr().then(ok, no),
    }
    return q
  }
  return { supabase: {
    from: consulta,
    rpc: async () => ({ data: null, error: { message: 'sin rpc' } }),
    // Como la Edge: manda, y sella la fila.
    functions: { invoke: async (_f: string, o: { body: { movimiento_ids: string[] } }) => {
      H.correos.push(o.body.movimiento_ids)
      if (H.edge === 'falla') return { data: { ok: false }, error: null }
      o.body.movimiento_ids.forEach(id => { H.db.get(id)!.proveedor_notificado_at = '2026-12-24T18:00:00Z' })
      return { data: { ok: true }, error: null }
    } },
  } }
})
vi.mock('../../shared/offline/ordenEscrituras', async orig => ({
  ...(await orig<typeof import('../../shared/offline/ordenEscrituras')>()),
  estadoFilaAhora: async (key: string) => H.aparato.get(key.replace('cash_movements:', '')) ?? null,
}))
vi.mock('../../shared/offline/outbox', () => ({ enqueue: async (o: unknown) => { H.cola.push(o) }, pendingOps: async () => [] }))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => async () => ({ ok: true }) }))

import CashPendientes from './CashPendientes'
import { resolverPendiente } from '../../shared/api/cash'
import { ASENTAR, ESPERA_SELLO } from './resultadoPago'

const fac = (n: number): CashMovement => ({
  id: `f${n}`, session_id: null, status: 'pendiente', amount_crc: n * 1000, amount_usd: 0, movement_type: 'egreso_mercaderia',
  created_at: `2026-12-0${n}T18:00:00Z`, description: `Factura ${n}`, subcategory: '', shift: null, method: 'Transferencia',
  caja_origen: 'Banco', supplier_id: 'A', supplier_name: 'Proveedor de prueba 1', employee_name: null, updated_at: 'v0', proveedor_notificado_at: null,
} as unknown as CashMovement)
const prov = { id: 'A', name: 'Proveedor de prueba 1', email: 'p1@ejemplo.test', notificar_pago: 'email', whatsapp: null, is_active: true } as unknown as Supplier
const cinco = [1, 2, 3, 4, 5].map(fac)
const estado = (id: string) => H.db.get(id)?.status
const linea = (online: boolean) => Object.defineProperty(window.navigator, 'onLine', { value: online, configurable: true })

const montar = (movs: CashMovement[], onRefresh = vi.fn(), refrescando = false) => {
  movs.forEach(m => H.db.set(m.id, { ...m } as unknown as Fila))
  const el = (ms: CashMovement[], r = refrescando) => <CashPendientes movements={ms} sessions={[]} suppliers={[prov]} credits={[]} applications={[]} onRefresh={onRefresh} refrescando={r} />
  const r = render(el(movs))
  return { onRefresh, releer: () => r.rerender(el([...H.db.values()] as unknown as CashMovement[])), refrescar: (x: boolean) => r.rerender(el(movs, x)) }
}
const boton = (name: RegExp | string) => screen.getByRole('button', { name })
const confirmacion = () => screen.findByRole('dialog', { name: 'Confirmar pago' })
const resultado = () => screen.findByRole('dialog', { name: 'Resultado' })
const si = () => fireEvent.click(boton('Sí, marcar pagado'))
const pagarTodos = async () => { fireEvent.click(boton(/Marcar todos pagados/)); await confirmacion(); si() }
const cambiar = (id: string, c: Record<string, unknown>) => { Object.assign(H.db.get(id)!, c, { updated_at: `v${++H.reloj}` }) }

beforeEach(() => {
  H.db.clear(); H.red.clear(); H.sinLectura.clear(); H.aparato.clear(); H.creditos = []; H.escrituras = []; H.correos = []; H.cola = []
  H.edge = 'ok'; H.antesDeEscribir = null; ASENTAR.ms = 0; ESPERA_SELLO.ms = 0
  linea(true); window.confirm = vi.fn(() => true)
})
afterEach(() => { cleanup(); linea(true); vi.useRealTimers() })

describe('Confirmación antes de pagar', () => {
  it('dice proveedor, cantidad, total y el correo; hasta confirmar no se escribe nada y cancelar no escribe nada', async () => {
    montar(cinco)
    fireEvent.click(boton(/Marcar todos pagados/))
    const d = await confirmacion()
    expect(d.textContent).toContain('Proveedor de prueba 1')
    expect(d.textContent).toContain('5 facturas')
    expect(d.textContent).toContain(fi(15000))
    expect(d.textContent).toContain('p1@ejemplo.test')
    expect(document.activeElement?.textContent).toBe('Cancelar')
    fireEvent.click(within(d).getByRole('button', { name: 'Cancelar' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(H.escrituras).toEqual([]); expect(H.correos).toEqual([]); expect(estado('f1')).toBe('pendiente')
  })

  it('dos toques seguidos en «Sí, marcar pagado» mandan un solo pago', async () => {
    montar([fac(1)])
    fireEvent.click(boton('✓ Pagado')); await confirmacion()
    const b = boton('Sí, marcar pagado')
    b.click(); b.click()
    await resultado()
    expect(H.escrituras).toEqual(['f1'])
  })

  it('los botones tardan un instante en contestar: el segundo toque de un doble toque en «✓ Pagado» no paga ni cancela', async () => {
    ASENTAR.ms = 60
    montar([fac(1)])
    fireEvent.click(boton('✓ Pagado')); await confirmacion()
    const b = boton('Sí, marcar pagado') as HTMLButtonElement
    expect(b.disabled).toBe(true)
    fireEvent.click(boton('Cancelar'))
    expect(await confirmacion()).toBeTruthy()
    await waitFor(() => expect(b.disabled).toBe(false))
  })

  it('con la lista releyéndose, «Sí» espera; al terminar, se habilita', async () => {
    const p = montar([fac(1)])
    fireEvent.click(boton('✓ Pagado')); await confirmacion()
    p.refrescar(true)
    const b = boton('Actualizando…') as HTMLButtonElement
    expect(b.disabled).toBe(true)
    b.click()
    p.refrescar(false)
    expect((boton('Sí, marcar pagado') as HTMLButtonElement).disabled).toBe(false)
    expect(H.escrituras).toEqual([])
  })
})

describe('El total es el de la base en el momento de pagar, no el de la lista', () => {
  it.each([
    ['le corrigieron el monto', () => cambiar('f2', { amount_crc: 500 }), '2 facturas', 1500, ['f1', 'f2']],
    ['le aplicaron un crédito parcial (no toca cash_movements)', () => { H.creditos = [{ credit_id: 'c', applied_to_movement_id: 'f2', amount_applied: 800, reversed: false }] }, '2 facturas', 2200, ['f1', 'f2']],
    ['otro pagó una', () => cambiar('f2', { status: 'aprobado', proveedor_notificado_at: 'x' }), '1 factura', 1000, ['f1']],
  ])('%s: no paga, muestra lo de ahora y vuelve a preguntar; con el segundo «Sí» paga y comprueba por ese total', async (_n, enOtroAparato, cuantas, total, ids) => {
    const { onRefresh } = montar([fac(1), fac(2)])
    fireEvent.click(boton(/Marcar todos pagados/))
    expect((await confirmacion()).textContent).toContain(fi(3000))
    enOtroAparato()
    boton('Sí, marcar pagado').focus()     // quien va con teclado: el Enter que sigue no puede contestar la pregunta nueva
    si()
    await waitFor(async () => expect((await confirmacion()).textContent).toContain('Cambió mientras confirmabas: no se pagó nada.'))
    const d = await confirmacion()
    expect(d.textContent).toContain(cuantas); expect(d.textContent).toContain(fi(total)); expect(d.textContent).not.toContain(fi(3000))
    expect(document.activeElement?.textContent).toBe('Cancelar')
    expect(H.escrituras).toEqual([]); expect(onRefresh).toHaveBeenCalled()
    si()
    await waitFor(async () => expect((await resultado()).textContent).toContain(`Total pagado: ${fi(total)}`))
    expect(H.escrituras).toEqual(ids); expect(H.correos).toEqual([ids])
  })

  it.each([['los movimientos', 'f1'], ['los créditos', 'creditos']])('si no se pueden leer %s, no paga y lo dice; con señal, el mismo «Sí» paga', async (_n, que) => {
    montar([fac(1)])
    H.sinLectura.add(que)
    await pagarTodos()
    await waitFor(async () => expect((await confirmacion()).textContent).toContain('No se pagó nada.'))
    expect(H.escrituras).toEqual([]); expect(H.correos).toEqual([])
    H.sinLectura.clear()
    si()
    await resultado()
    expect(H.escrituras).toEqual(['f1'])
  })

  it('sin señal: no escribe, no encola y lo dice', async () => {
    montar([fac(1)])
    linea(false)
    await pagarTodos()
    await waitFor(async () => expect((await confirmacion()).textContent).toContain('Tampoco quedó guardado para después'))
    expect(H.escrituras).toEqual([]); expect(H.cola).toEqual([]); expect(H.correos).toEqual([])
  })

  it('la cambian justo entre la revisión y el pago: no se paga otro monto que el confirmado', async () => {
    montar([fac(1)])
    H.antesDeEscribir = id => { H.antesDeEscribir = null; cambiar(id, { amount_crc: 9000 }) }
    await pagarTodos()
    expect((await resultado()).textContent).toContain('Lo cambiaron justo en ese momento: no se pagó.')
    expect(estado('f1')).toBe('pendiente'); expect(H.correos).toEqual([])
  })

  it('le cambiaron el proveedor: no se paga a nombre del que se mostró, ni se ofrece reintentar así', async () => {
    montar([fac(1)])
    cambiar('f1', { supplier_id: 'B' })
    await pagarTodos()
    const d = await resultado()
    expect(d.textContent).toContain('Le cambiaron el proveedor: no se pagó.')
    expect(within(d).queryByRole('button', { name: /Reintentar/ })).toBeNull()
    expect(H.escrituras).toEqual([]); expect(H.correos).toEqual([])
  })
})

describe('Dos aparatos', () => {
  it('pagando lo mismo a la vez: uno solo lo paga; el otro cambia 0 y lo sabe', async () => {
    H.db.set('f1', { ...fac(1) } as unknown as Fila)
    const r = await Promise.all([resolverPendiente('f1', { status: 'aprobado' }), resolverPendiente('f1', { status: 'aprobado' })])
    expect(r.map(x => x.estado).sort()).toEqual(['hecho', 'ya_resuelto'])
  })

  it('otro lo rechazó antes: lo dice, no lo pisa y no manda correo ni lo ofrece', async () => {
    const { onRefresh } = montar([fac(1)])
    H.antesDeEscribir = id => cambiar(id, { status: 'rechazado' })
    fireEvent.click(boton('✓ Pagado')); await confirmacion(); si()
    const d = await resultado()
    expect(d.textContent).toContain('0 pagados · 1 ya figura rechazado')
    expect(d.textContent).toContain('No se pagó.')
    expect(d.textContent).not.toContain('Pago registrado')
    expect(within(d).queryByRole('button', { name: /Reintentar|Enviar comprobante/ })).toBeNull()
    expect(estado('f1')).toBe('rechazado'); expect(H.correos).toEqual([]); expect(onRefresh).toHaveBeenCalled()
  })

  it('un rechazo tarde no pisa un pago ya hecho', async () => {
    montar([fac(1)])
    H.antesDeEscribir = id => cambiar(id, { status: 'aprobado' })
    fireEvent.click(boton(/✕ Rechazar/))
    const d = await resultado()
    expect(d.textContent).toContain('0 rechazados · 1 ya figura pagado'); expect(d.textContent).toContain('No se rechazó.')
    expect(estado('f1')).toBe('aprobado')
  })

  it('rechazar rechaza (no paga) y no manda correo', async () => {
    const { onRefresh } = montar([fac(1)])
    fireEvent.click(boton(/✕ Rechazar/))
    await waitFor(() => expect(estado('f1')).toBe('rechazado'))
    await waitFor(() => expect(onRefresh).toHaveBeenCalled())
    expect(H.correos).toEqual([])
  })

  it('la borraron: no dice «sigue pendiente», no manda correo', async () => {
    montar([fac(1)])
    H.db.delete('f1')
    await pagarTodos()
    const d = await resultado()
    expect(d.textContent).toContain('0 pagados · 1 ya no está'); expect(d.textContent).toContain('Ya no está en la lista de pagos')
    expect(H.correos).toEqual([])
    expect(await resolverPendiente('f1', { status: 'aprobado' })).toEqual({ estado: 'ya_resuelto', quedo: 'borrado', avisado: false })
  })
})

describe('El pago entró y se perdió la respuesta', () => {
  const enviar = () => boton(/Enviar comprobante/)

  // Medido en Chrome (verificación de la ronda 1): el navegador reenvía solo el mismo pedido, que cambia 0 filas sin error.
  it('en un lote de 5, con reenvío del navegador: no culpa a otro, dice que falta el comprobante y «Enviar comprobante» manda solo ese, una vez', async () => {
    montar(cinco)
    H.red.set('f3', 'reenvio')
    await pagarTodos()
    const d = await resultado()
    expect(d.textContent).toContain('4 pagados · 1 ya figura pagado')
    expect(d.textContent).toContain('pudo ser este mismo aparato, si se cortó la señal, u otro')
    expect(d.textContent).toContain('El comprobante no figura enviado.')
    expect(d.textContent).toContain('Este comprobante no incluye las facturas del aviso de arriba.')
    expect(within(d).queryByRole('button', { name: /Reintentar/ })).toBeNull()
    expect(H.correos).toEqual([['f1', 'f2', 'f4', 'f5']])
    const b = enviar()
    b.click(); b.click()
    await waitFor(async () => expect((await resultado()).textContent).toContain('El comprobante ya se envió.'))
    expect(H.correos).toEqual([['f1', 'f2', 'f4', 'f5'], ['f3']])
    expect(screen.queryByRole('button', { name: /Enviar comprobante/ })).toBeNull()
    expect(H.escrituras.filter(x => x === 'f3')).toHaveLength(1)
  })

  it('corte sin reenvío: mismo texto y mismo botón', async () => {
    montar([fac(1)])
    H.red.set('f1', 'eco')
    await pagarTodos()
    const d = await resultado()
    expect(d.textContent).toContain('0 pagados · 1 ya figura pagado')
    expect(H.correos).toEqual([])
    fireEvent.click(enviar())
    await waitFor(() => expect(H.correos).toEqual([['f1']]))
  })

  it('en verdad lo pagó otro y su correo venía en camino: al tocar el botón espera, ve el sello y no manda un segundo', async () => {
    ESPERA_SELLO.ms = 15000
    montar([fac(1)])
    H.antesDeEscribir = id => cambiar(id, { status: 'aprobado' })
    await pagarTodos()
    await resultado()
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
    fireEvent.click(enviar())
    expect((boton('Enviando…') as HTMLButtonElement).disabled).toBe(true)
    expect((boton('Cerrar') as HTMLButtonElement).disabled).toBe(true)
    await vi.advanceTimersByTimeAsync(9000)
    cambiar('f1', { proveedor_notificado_at: '2026-12-24T18:00:00Z' })          // el sello del otro llega durante la espera
    await vi.advanceTimersByTimeAsync(6000)
    vi.useRealTimers()
    await waitFor(async () => expect((await resultado()).textContent).toContain('El comprobante ya se envió.'))
    expect(H.correos).toEqual([])
  })

  it('si el correo no sale, lo dice y deja volver a intentar; no lo da por enviado', async () => {
    montar([fac(1)])
    H.red.set('f1', 'reenvio'); H.edge = 'falla'
    await pagarTodos()
    await resultado()
    fireEvent.click(enviar())
    await waitFor(async () => expect((await resultado()).textContent).toContain('No pudimos confirmar que el correo saliera.'))
    H.edge = 'ok'
    fireEvent.click(enviar())
    await waitFor(async () => expect((await resultado()).textContent).toContain('El comprobante ya se envió.'))
  })

  it('la lista quedó vieja y se toca «Pagado» otra vez: lo reconoce como propio, no paga ni manda de nuevo', async () => {
    montar([fac(1)])                       // nadie relee: la fila sigue «pendiente» en pantalla
    await pagarTodos()
    fireEvent.click(within(await resultado()).getByRole('button', { name: 'Cerrar' }))
    await pagarTodos()
    const d = await resultado()
    expect(d.textContent).toContain('Ya lo habías pagado desde acá.'); expect(d.textContent).toContain('El comprobante ya se envió.')
    expect(H.escrituras).toEqual(['f1']); expect(H.correos).toEqual([['f1']])
  })

  it('no se pudo releer: dice que no sabe; al reintentar ve que ya está pagado y no paga dos veces', async () => {
    montar([fac(1)])
    H.red.set('f1', 'eco')
    H.antesDeEscribir = () => { H.sinLectura.add('f1') }
    await pagarTodos()
    let d = await resultado()
    expect(d.textContent).toContain('0 pagados · 1 sin confirmar'); expect(d.textContent).toContain('no sabemos si entró')
    expect(within(d).queryByRole('button', { name: /Enviar comprobante/ })).toBeNull()
    H.red.clear(); H.sinLectura.clear()
    fireEvent.click(within(d).getByRole('button', { name: 'Reintentar' })); await confirmacion(); si()
    await waitFor(async () => { d = await resultado(); expect(d.textContent).toContain('Ya figura pagado') })
    expect(H.escrituras).toEqual(['f1']); expect(H.correos).toEqual([])
  })
})

describe('Corte a mitad de un lote', () => {
  it('«4 pagados · 1 falló», con cuál; el correo lleva 4; «Reintentar» toca solo ese y el comprobante queda con los 5', async () => {
    const p = montar(cinco)
    H.red.set('f3', 'corte')
    await pagarTodos()
    const d = await resultado()
    expect(d.textContent).toContain('4 pagados · 1 falló')
    expect([...d.querySelectorAll('[data-problema]')].map(e => e.textContent)).toEqual([expect.stringContaining('Factura 3')])
    expect(d.textContent).toContain(`Total pagado: ${fi(12000)}`)
    expect(H.correos).toEqual([['f1', 'f2', 'f4', 'f5']])
    expect(estado('f3')).toBe('pendiente'); expect(H.cola).toEqual([])

    p.releer(); H.red.clear(); H.escrituras = []; H.correos = []
    fireEvent.click(within(d).getByRole('button', { name: 'Reintentar' }))
    expect((await confirmacion()).textContent).toContain('1 factura')
    si()
    await waitFor(() => expect(estado('f3')).toBe('aprobado'))
    expect(H.escrituras).toEqual(['f3'])
    expect(H.correos).toEqual([['f3']])
    await waitFor(async () => expect((await resultado()).textContent).toContain(`Total pagado: ${fi(15000)}`))
  })

  it('el mismo motivo en varias facturas se dice una sola vez', async () => {
    montar(cinco)
    cinco.forEach(m => H.red.set(m.id, 'corte'))
    await pagarTodos()
    const d = await resultado()
    expect(d.textContent).toContain('0 pagados · 5 fallaron')
    expect(d.textContent!.match(/Se cortó la señal/g)).toHaveLength(1)
    ;[1, 2, 3, 4, 5].forEach(n => expect(d.textContent).toContain(`Factura ${n}`))
  })

  it.each([['niega', 'permiso denegado'], ['rls', 'no tiene permiso']] as const)('la base dice que no (%s): no dice «pagado»', async (modo, texto) => {
    montar([fac(1)])
    H.red.set('f1', modo)
    await pagarTodos()
    const d = await resultado()
    expect(d.textContent).toContain('0 pagados · 1 falló'); expect(d.textContent).toContain(texto)
    expect(H.correos).toEqual([])
  })

  it('la red se cuelga: a los 15 s cuenta como corte (no como falta de permiso)', async () => {
    vi.useFakeTimers()
    H.db.set('f1', { ...fac(1) } as unknown as Fila); H.red.set('f1', 'cuelga' satisfies Modo)
    const r = resolverPendiente('f1', { status: 'aprobado' })
    await vi.advanceTimersByTimeAsync(15000)
    expect(await r).toEqual({ estado: 'fallo', motivo: 'Se cortó la señal y sigue pendiente.' })
  })

  it('un pago cargado sin señal que todavía no subió: no existe en la base, pero nadie lo borró; dice que espere', async () => {
    montar([fac(1)])
    H.db.delete('f1'); H.aparato.set('f1', 'pendiente')
    await pagarTodos()
    const d = await resultado()
    expect(d.textContent).toContain('todavía no se subieron'); expect(d.textContent).not.toContain('borraron')
  })

  it.each([
    ['pendiente', 'todavía no se subieron'], ['rechazada', 'aviso rojo'], ['desconocido', 'probá de nuevo en un momento'],
  ])('la fila tiene algo a medias en este aparato (%s): no se paga y dice qué hacer', async (enAparato, texto) => {
    montar([fac(1)])
    H.aparato.set('f1', enAparato)
    await pagarTodos()
    const d = await resultado()
    expect(d.textContent).toContain('0 pagados · 1 falló'); expect(d.textContent).toContain(texto)
    expect((await resolverPendiente('f1', { status: 'rechazado' })).estado).toBe('fallo')   // «Rechazar» no pasa por la revisión
    expect(H.escrituras).toEqual([]); expect(estado('f1')).toBe('pendiente'); expect(H.correos).toEqual([])
  })
})

it('«Rechazar» y «Pagado» van en puntas opuestas de la fila, y ninguno cae en una columna que el celular esconde (de la 8.ª en adelante)', () => {
  montar([fac(1)])
  const col = (b: HTMLElement) => (b.closest('td') as HTMLTableCellElement).cellIndex
  expect(col(boton('✓ Pagado')) - col(boton(/✕ Rechazar/))).toBeGreaterThanOrEqual(3)
  expect(col(boton('✓ Pagado'))).toBeLessThan(7)
})
