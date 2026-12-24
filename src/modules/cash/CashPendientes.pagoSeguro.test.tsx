// @vitest-environment happy-dom
// (E11) Que nadie pague sin querer ni dos veces. Corre la pantalla REAL con la api REAL (resolverPendiente) sobre una base
// simulada que respeta los filtros del UPDATE, como Postgres: con `status = 'pendiente'` en el WHERE, el segundo cambia 0.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, within, waitFor, fireEvent, cleanup } from '@testing-library/react'
import type { CashMovement, Supplier } from '../../shared/types/database'
import { fi } from './cashUtils'

type Fila = Record<string, unknown> & { id: string; status: string }
const H = vi.hoisted(() => ({
  db: new Map<string, Record<string, unknown>>(),
  escrituras: [] as string[],
  correos: [] as unknown[],
  cola: [] as unknown[],
  // por id: 'corte' = no llega · 'eco' = entra pero se pierde la respuesta · 'niega' = 4xx
  red: new Map<string, 'corte' | 'eco' | 'niega' | 'rls'>(),
  sinLectura: new Set<string>(),
  antesDeEscribir: null as null | ((id: string) => void),
}))
vi.mock('../../shared/api/supabase', () => {
  const consulta = () => {
    const filtros: [string, unknown][] = []
    let cambios: Record<string, unknown> | null = null
    const correr = async () => {
      const id = filtros.find(f => f[0] === 'id')?.[1] as string
      const modo = H.red.get(id)
      const sinRed = { data: null, error: { message: 'TypeError: Failed to fetch' }, status: 0 }
      const calza = () => { const f = H.db.get(id); return f && filtros.every(([k, v]) => f[k] === v) ? f : null }
      if (!cambios) return H.sinLectura.has(id) ? sinRed : { data: calza(), error: null, status: 200 }
      H.escrituras.push(id)
      if (modo === 'corte') return sinRed
      if (modo === 'niega') return { data: null, error: { message: 'permiso denegado' }, status: 403 }
      if (modo === 'rls') return { data: [], error: null, status: 200 }
      H.antesDeEscribir?.(id)
      const f = calza()
      if (f) Object.assign(f, cambios)
      if (modo === 'eco') return sinRed
      return { data: f ? [{ id }] : [], error: null, status: 200 }
    }
    const q: Record<string, unknown> = {
      update: (c: Record<string, unknown>) => { cambios = c; return q },
      select: () => q, abortSignal: () => q,
      eq: (k: string, v: unknown) => { filtros.push([k, v]); return q },
      maybeSingle: () => correr(),
      then: (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => correr().then(ok, no),
    }
    return q
  }
  return { supabase: {
    from: consulta,
    rpc: async () => ({ data: null, error: { message: 'sin rpc' } }),
    functions: { invoke: async (_f: string, o: { body: unknown }) => { H.correos.push(o.body); return { error: null } } },
  } }
})
vi.mock('../../shared/offline/outbox', () => ({ enqueue: async (o: unknown) => { H.cola.push(o) }, pendingOps: async () => [] }))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => async () => ({ ok: true }) }))

import CashPendientes from './CashPendientes'
import { resolverPendiente } from '../../shared/api/cash'

const fac = (n: number): CashMovement => ({
  id: `f${n}`, session_id: null, status: 'pendiente', amount_crc: n * 1000, amount_usd: 0, movement_type: 'egreso_mercaderia',
  created_at: `2026-12-0${n}T18:00:00Z`, description: `Factura ${n}`, subcategory: '', shift: null, method: 'Transferencia',
  caja_origen: 'Banco', supplier_id: 'A', supplier_name: 'Proveedor de prueba 1', employee_name: null,
} as unknown as CashMovement)
const prov = { id: 'A', name: 'Proveedor de prueba 1', email: 'p1@ejemplo.test', notificar_pago: 'email', whatsapp: null, is_active: true } as unknown as Supplier
const cinco = [1, 2, 3, 4, 5].map(fac)
const estado = (id: string) => H.db.get(id)?.status
const linea = (online: boolean) => Object.defineProperty(window.navigator, 'onLine', { value: online, configurable: true })

const montar = (movs: CashMovement[], onRefresh = vi.fn()) => {
  movs.forEach(m => H.db.set(m.id, { ...m } as unknown as Fila))
  const el = (ms: CashMovement[]) => <CashPendientes movements={ms} sessions={[]} suppliers={[prov]} credits={[]} applications={[]} onRefresh={onRefresh} />
  const r = render(el(movs))
  return { onRefresh, releer: () => r.rerender(el([...H.db.values()] as unknown as CashMovement[])), conLista: (ms: CashMovement[]) => r.rerender(el(ms)) }
}
const boton = (name: RegExp | string) => screen.getByRole('button', { name })
const confirmacion = () => screen.findByRole('dialog', { name: 'Confirmar pago' })
const resultado = () => screen.findByRole('dialog', { name: 'Resultado' })
const pagarTodos = async () => { fireEvent.click(boton(/Marcar todos pagados/)); await confirmacion(); fireEvent.click(boton('Sí, marcar pagado')) }

beforeEach(() => {
  H.db.clear(); H.red.clear(); H.sinLectura.clear(); H.escrituras = []; H.correos = []; H.cola = []; H.antesDeEscribir = null
  linea(true); window.confirm = vi.fn(() => true)
})
afterEach(() => { cleanup(); linea(true) })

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
    const si = boton('Sí, marcar pagado')
    si.click(); si.click()
    await resultado()
    expect(H.escrituras).toEqual(['f1'])
  })

  it('si la lista cambia con la confirmación abierta, no deja pagar lo que ya no es', async () => {
    const p = montar([fac(1), fac(2)])
    fireEvent.click(boton(/Marcar todos pagados/)); await confirmacion()
    p.conLista([fac(1)])
    expect((await confirmacion()).textContent).toContain('La lista cambió')
    expect(screen.queryByRole('button', { name: 'Sí, marcar pagado' })).toBeNull()
    fireEvent.click(boton('Ver lo actual'))
    expect((await confirmacion()).textContent).toContain('1 factura')
  })
})

describe('Dos aparatos', () => {
  it('pagando lo mismo a la vez: uno solo lo paga; el otro cambia 0 y lo sabe', async () => {
    H.db.set('f1', { ...fac(1) } as unknown as Fila)
    const r = await Promise.all([resolverPendiente('f1', { status: 'aprobado' }), resolverPendiente('f1', { status: 'aprobado' })])
    expect(r.map(x => x.estado).sort()).toEqual(['hecho', 'ya_resuelto'])
  })

  it('otro lo rechazó antes: dice «Otro aparato ya lo resolvió», no lo pisa y no manda correo', async () => {
    const { onRefresh } = montar([fac(1)])
    H.antesDeEscribir = id => { H.db.get(id)!.status = 'rechazado' }
    fireEvent.click(boton('✓ Pagado')); await confirmacion(); fireEvent.click(boton('Sí, marcar pagado'))
    const d = await resultado()
    expect(d.textContent).toContain('0 pagados · 1 ya estaba resuelto')
    expect(d.textContent).toContain('Otro aparato ya lo resolvió: está rechazado')
    expect(d.textContent).not.toContain('Pago registrado')
    expect(within(d).queryByRole('button', { name: /Reintentar/ })).toBeNull()
    expect(estado('f1')).toBe('rechazado'); expect(H.correos).toEqual([]); expect(onRefresh).toHaveBeenCalled()
  })

  it('un rechazo tarde no pisa un pago ya hecho', async () => {
    montar([fac(1)])
    H.antesDeEscribir = id => { H.db.get(id)!.status = 'aprobado' }
    fireEvent.click(boton(/✕ Rechazar/))
    expect((await resultado()).textContent).toContain('Otro aparato ya lo resolvió: está pagado')
    expect(estado('f1')).toBe('aprobado')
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
    expect(H.correos).toEqual([{ movimiento_ids: ['f1', 'f2', 'f4', 'f5'] }])
    expect(estado('f3')).toBe('pendiente'); expect(H.cola).toEqual([])

    p.releer(); H.red.clear(); H.escrituras = []; H.correos = []
    fireEvent.click(within(d).getByRole('button', { name: 'Reintentar' }))
    expect((await confirmacion()).textContent).toContain('1 factura')
    fireEvent.click(boton('Sí, marcar pagado'))
    await waitFor(() => expect(estado('f3')).toBe('aprobado'))
    expect(H.escrituras).toEqual(['f3'])
    expect(H.correos).toEqual([{ movimiento_ids: ['f3'] }])
    await waitFor(async () => expect((await resultado()).textContent).toContain(`Total pagado: ${fi(15000)}`))
  })

  it('el pago entró pero se perdió la respuesta: no dice que fue otro aparato, no manda correo y no pide repetir', async () => {
    montar([fac(1)])
    H.red.set('f1', 'eco')
    await pagarTodos()
    const d = await resultado()
    expect(d.textContent).toContain('0 pagados · 1 sin confirmar')
    expect(d.textContent).toContain('ya está pagado')
    expect(d.textContent).not.toContain('Otro aparato')
    expect(within(d).queryByRole('button', { name: /Reintentar/ })).toBeNull()
    expect(H.correos).toEqual([])
  })

  it('ni siquiera se pudo releer: dice que no sabe; al reintentar, si había entrado, no paga dos veces ni culpa a otro', async () => {
    montar([fac(1)])
    H.red.set('f1', 'eco'); H.sinLectura.add('f1')
    await pagarTodos()
    let d = await resultado()
    expect(d.textContent).toContain('no sabemos si entró')
    H.red.clear(); H.sinLectura.clear()
    fireEvent.click(within(d).getByRole('button', { name: 'Reintentar' })); await confirmacion(); fireEvent.click(boton('Sí, marcar pagado'))
    await waitFor(async () => { d = await resultado(); expect(d.textContent).toContain('ya está pagado') })
    expect(d.textContent).not.toContain('Otro aparato'); expect(H.correos).toEqual([])
  })

  it('sin señal: no escribe, no encola y lo dice', async () => {
    montar([fac(1)])
    linea(false)
    await pagarTodos()
    expect((await resultado()).textContent).toContain('No se guardó nada para después')
    expect(H.escrituras).toEqual([]); expect(H.cola).toEqual([]); expect(H.correos).toEqual([])
  })

  it.each([['niega', 'permiso denegado'], ['rls', 'no tiene permiso']] as const)('la base dice que no (%s): no dice «pagado»', async (modo, texto) => {
    montar([fac(1)])
    H.red.set('f1', modo)
    await pagarTodos()
    const d = await resultado()
    expect(d.textContent).toContain('0 pagados · 1 falló'); expect(d.textContent).toContain(texto)
    expect(H.correos).toEqual([])
  })
})

it('«Rechazar» y «Pagado» van en puntas opuestas de la fila, y ninguno cae en una columna que el celular esconde (de la 8.ª en adelante)', () => {
  montar([fac(1)])
  const col = (b: HTMLElement) => (b.closest('td') as HTMLTableCellElement).cellIndex
  expect(col(boton('✓ Pagado')) - col(boton(/✕ Rechazar/))).toBeGreaterThanOrEqual(3)
  expect(col(boton('✓ Pagado'))).toBeLessThan(7)
})
