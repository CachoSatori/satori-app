// @vitest-environment happy-dom
// (E11, regla en la Bandeja) Un comprobante que concilia un pendiente lo marca pagado solo si sigue como se ve en la tarjeta.
// Pantalla y api REALES sobre una base simulada que respeta el WHERE. `B.cambiar` es el otro aparato.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import type { CashMovement, Supplier } from '../../shared/types/database'
import type { DocumentRow } from '../../shared/api/documents'

const H = vi.hoisted(() => ({
  B: null as unknown as ReturnType<typeof import('../../test/baseMovimientos.testutil').crearBase>,
  enlaces: [] as unknown[][], enlaceFalla: false, esperadas: 0, altas: vi.fn(async () => 'nuevo'),
}))
vi.mock('../../shared/api/supabase', async () => { H.B = (await import('../../test/baseMovimientos.testutil')).crearBase(); return { supabase: H.B.supabase } })
vi.mock('../../shared/offline/outbox', () => ({ enqueue: (o: unknown) => H.B.outbox.enqueue(o), pendingOps: async () => [] }))
vi.mock('../../shared/offline/ordenEscrituras', async orig => ({
  ...(await orig<typeof import('../../shared/offline/ordenEscrituras')>()), estadoFilaAhora: (k: string) => H.B.estadoFilaAhora(k),
}))
vi.mock('../../shared/api/documents', async orig => ({
  ...(await orig<typeof import('../../shared/api/documents')>()), signedUrl: async () => null, insertInboxMovement: H.altas,
  setDocEstado: async (...a: unknown[]) => { if (H.enlaceFalla) throw new Error('Failed to fetch'); H.enlaces.push(a) },
}))
vi.mock('../../shared/api/finance', () => ({ getFinanceAccounts: async () => [] }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'manager' } }) }))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => async () => ({ ok: true }) }))

import { ConfirmCard } from './InboxModule'
import { ponerLinea } from '../../test/baseMovimientos.testutil'

const hoy = new Date().toISOString()
const pend = { id: 'm1', status: 'pendiente', amount_crc: 5000, amount_usd: 0, movement_type: 'egreso_mercaderia', description: 'Factura 1',
  method: 'Transferencia', caja_origen: 'Banco', supplier_id: 'A', supplier_name: 'Proveedor de prueba 1', created_at: hoy, updated_at: 'v0',
  proveedor_notificado_at: null } as unknown as CashMovement
const doc = { id: 'd1', image_path: 'docs/f.jpg', sha256: 'x', clave_fe: null, tipo: 'comprobante_pago', estado: 'nuevo', linked_movement_id: null,
  created_by: 'u1', created_at: hoy, raw_json: { tipo: 'comprobante_pago', proveedor: 'Proveedor de prueba 1', fecha: hoy.slice(0, 10),
    fecha_origen: 'leida', moneda: 'CRC', total: 5000, subtotal: null, items: [], confianza: 0.95 } } as unknown as DocumentRow

const montar = (pendientes: CashMovement[] = [pend], raw: Record<string, unknown> = {}) => {
  if (!H.B.db.has('m1')) H.B.db.set('m1', { ...pend } as never)
  const onDone = vi.fn(), onClose = vi.fn()
  const r = render(<ConfirmCard doc={{ ...doc, raw_json: { ...doc.raw_json, ...raw } } as DocumentRow} accounts={[]} suppliers={[{ id: 'A', name: 'Proveedor de prueba 1', is_active: true }] as unknown as Supplier[]}
    pendientes={pendientes} tc={600} createdBy="u1" role="manager" onClose={onClose} onDone={onDone} onDiscard={vi.fn()} />)
  expect(document.body.textContent).toContain(pendientes.length ? 'Concilia con pendiente' : 'No encontré un pendiente que calce')
  return { onDone, onClose, texto: () => r.container.textContent! }
}
const boton = (n: RegExp | string) => screen.getByRole('button', { name: n }) as HTMLButtonElement
const confirmar = () => fireEvent.click(boton(/^✓ Confirmar/))
const dice = (t: () => string, q: string | RegExp) => waitFor(() => expect(t()).toMatch(q))

beforeEach(() => { H.B.reiniciar(); H.enlaces = []; H.enlaceFalla = false; H.altas.mockClear(); H.esperadas = 0; ponerLinea(true) })
afterEach(() => { cleanup(); ponerLinea(true); expect(H.altas).toHaveBeenCalledTimes(H.esperadas); expect(H.B.funciones).toEqual([]) })   // ni un egreso de más ni un correo

describe('Bandeja · un comprobante contra un pendiente', () => {
  it('sigue pendiente: se marca pagado, solo el estado, y la foto queda enlazada', async () => {
    const { onDone } = montar()
    confirmar()
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
    expect(H.B.db.get('m1')).toMatchObject({ status: 'aprobado', method: 'Transferencia', caja_origen: 'Banco' })
    expect(H.enlaces).toEqual([['d1', 'procesado', 'm1']])
  })

  it('lo rechazaron: no lo paga ni enlaza la foto; al cerrar se relee', async () => {
    const { onDone, onClose, texto } = montar()
    H.B.cambiar('m1', { status: 'rechazado' })
    confirmar()
    await dice(texto, 'Se veía pendiente, pero ahora figura rechazado. No se pagó.')
    expect(H.B.estado('m1')).toBe('rechazado'); expect(H.enlaces).toEqual([]); expect(H.B.escrituras).toEqual([])
    expect(boton(/^✓ Confirmar/).disabled).toBe(true)
    expect(screen.queryByRole('button', { name: 'Enlazar a ese pago' })).toBeNull()
    fireEvent.click(boton('Cerrar'))
    expect(onDone).toHaveBeenCalledTimes(1); expect(onClose).not.toHaveBeenCalled()
  })

  it('lo rechazan justo entre la lectura y la escritura: el WHERE lo frena', async () => {
    const { texto } = montar()
    H.B.antesDeEscribir = () => H.B.cambiar('m1', { status: 'rechazado' })
    confirmar()
    await dice(texto, 'ahora figura rechazado')
    expect(H.B.estado('m1')).toBe('rechazado'); expect(H.enlaces).toEqual([])
  })

  it('le cambiaron el monto: no se paga y hay que reabrir', async () => {
    const { texto } = montar()
    H.B.cambiar('m1', { amount_crc: 9000 })
    confirmar()
    await dice(texto, 'Le cambiaron el monto o el proveedor')
    expect(H.B.estado('m1')).toBe('pendiente'); expect(boton(/^✓ Confirmar/).disabled).toBe(true)
  })

  it.each([['ya lo habían pagado', () => H.B.cambiar('m1', { status: 'aprobado', method: 'SINPE' }), 'SINPE'],
    ['entró y se perdió la respuesta', () => { H.B.red = 'reenvio' }, 'Transferencia']])(
    '%s: no es una falla, no enlaza sin preguntar y «Enlazar a ese pago» solo guarda la foto', async (_q, pasa, metodo) => {
      const { onDone, texto } = montar()
      pasa()
      confirmar()
      await dice(texto, 'Ya figura pagado: pudo ser este mismo aparato, si se cortó la señal, u otro. No hay que pagarlo de nuevo.')
      expect(screen.queryByRole('alert')).toBeNull(); expect(H.enlaces).toEqual([])
      const antes = H.B.escrituras.length
      fireEvent.click(boton('Enlazar a ese pago'))
      await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
      expect(H.enlaces).toEqual([['d1', 'procesado', 'm1']])
      expect(H.B.escrituras).toHaveLength(antes); expect(H.B.db.get('m1')).toMatchObject({ status: 'aprobado', method: metodo })
    })

  it('el pago entró y falla el enlace: lo dice, y «Confirmar» de nuevo solo enlaza, aunque se haya cambiado el monto', async () => {
    const { onDone, texto } = montar()
    H.enlaceFalla = true
    confirmar()
    await dice(texto, 'pero la foto no quedó enlazada')
    H.enlaceFalla = false
    fireEvent.change(screen.getByPlaceholderText('0'), { target: { value: '9999' } })
    confirmar()
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
    expect(H.B.escrituras).toEqual(['aprobado']); expect(H.enlaces).toEqual([['d1', 'procesado', 'm1']])
  })

  it('sin señal: no paga, no queda guardado para después y se puede reintentar ahí mismo', async () => {
    const { onDone, texto } = montar()
    ponerLinea(false)
    confirmar()
    await dice(texto, 'No se guardó nada para después')
    expect(H.B.cola).toEqual([]); expect(H.B.estado('m1')).toBe('pendiente'); expect(H.enlaces).toEqual([])
    ponerLinea(true)
    confirmar()
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
    expect(H.B.estado('m1')).toBe('aprobado')
  })

  it('el contador no puede marcar pagos (0 filas): lo dice y la foto sigue en la Bandeja; antes parecía hecho', async () => {
    const { onDone, texto } = montar()
    H.B.red = 'rls'
    confirmar()
    await dice(texto, 'Sigue pendiente: tu usuario no tiene permiso para cambiarlo.')
    expect(H.enlaces).toEqual([]); expect(onDone).not.toHaveBeenCalled()
  })
})

describe('Bandeja · tocar afuera', () => {
  it('mientras guarda no se cierra', async () => {
    const { onClose, onDone } = montar()
    const fondo = document.querySelector('.cd-modal-overlay')!
    H.B.antesDeEscribir = () => { fireEvent.click(fondo) }
    confirmar()
    fireEvent.click(fondo)
    await waitFor(() => expect(H.enlaces).toHaveLength(1))
    expect(onClose).not.toHaveBeenCalled(); expect(onDone).toHaveBeenCalledTimes(1)
  })
})

// (Verificación del #669, M1) Al reabrir, el pago ya resuelto no está entre los pendientes: «Confirmar» creaba otro egreso aprobado.
describe('Bandeja · comprobante sin pendiente', () => {
  const ya = (status: string, mas: Record<string, unknown> = {}) => { H.B.db.set('m1', { ...pend, status, ...mas } as never); return montar([]) }

  it('ya pagado: no registra otro, lo muestra y «Enlazar a ese pago» solo guarda la foto', async () => {
    const { onDone, texto } = ya('aprobado')
    confirmar()
    await dice(texto, 'Puede que ese pago ya esté en Caja.')
    expect(H.altas).not.toHaveBeenCalled(); expect(H.enlaces).toEqual([]); expect(boton(/^✓ Confirmar/).disabled).toBe(true)
    fireEvent.click(boton('Enlazar a ese pago'))
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
    expect(H.enlaces).toEqual([['d1', 'procesado', 'm1']]); expect(H.B.escrituras).toEqual([])
  })

  it.each([['rechazado', 'volvelo a «Pendiente»'], ['pendiente', 'Sigue pendiente. Si es este, cerrá y abrí']])(
    '%s: no registra otro ni ofrece enlazar; al cerrar se relee', async (estado, d) => {
      const { onDone, texto } = ya(estado)
      confirmar()
      await dice(texto, d)
      expect(screen.queryByRole('button', { name: 'Enlazar a ese pago' })).toBeNull(); expect(H.enlaces).toEqual([])
      fireEvent.click(boton('Cerrar'))
      expect(onDone).toHaveBeenCalledTimes(1)
    })

  it('«Es otro pago» registra uno; si falla el enlace, reintentar no registra otro', async () => {
    H.esperadas = 1
    const { onDone, texto } = ya('aprobado')
    confirmar()
    await dice(texto, 'Puede que ese pago ya esté en Caja.')
    H.enlaceFalla = true
    fireEvent.click(boton('Es otro pago: registrarlo aparte'))
    await dice(texto, 'El pago ya quedó registrado, pero la foto no quedó enlazada')
    H.enlaceFalla = false
    confirmar()
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
    expect(H.enlaces).toEqual([['d1', 'procesado', 'nuevo']])
  })

  const enDolares = { amount_crc: 0, amount_usd: 100 }
  it.each([['el comprobante en dólares', { moneda: 'USD', total: 100 }], ['el comprobante en colones, al tipo de cambio', { total: 60000 }]])(
    'un pago guardado solo en dólares también se encuentra: %s', async (_q, raw) => {
      H.B.db.set('m1', { ...pend, status: 'aprobado', ...enDolares } as never)
      const { onDone, texto } = montar([], raw)
      confirmar()
      await dice(texto, 'Puede que ese pago ya esté en Caja.')
      expect(document.querySelector('[data-parecido] strong')!.textContent).toMatch(/\$\s?100/)
      expect(document.querySelector('[data-parecido] strong')!.textContent).not.toContain('₡')
      fireEvent.click(boton('Enlazar a ese pago'))
      await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
    })

  it('en dólares, otro monto no es el mismo pago; y uno pendiente manda a Pendientes, no a reabrir', async () => {
    H.esperadas = 1
    H.B.db.set('m1', { ...pend, status: 'aprobado', amount_crc: 0, amount_usd: 103 } as never)
    const a = montar([], { moneda: 'USD', total: 100 })
    confirmar()
    await waitFor(() => expect(a.onDone).toHaveBeenCalledTimes(1))
    cleanup()
    H.B.cambiar('m1', { status: 'pendiente', amount_usd: 100 })
    const b = montar([], { moneda: 'USD', total: 100 })
    confirmar()
    await dice(b.texto, 'marcalo pagado en Caja → Pendientes y después volvé a este documento')
  })

  it('dos iguales: cada uno con su referencia y si ya tiene foto, y se enlaza al que se elige', async () => {
    const otro = (id: string, mas: Record<string, unknown>) => H.B.db.set(id, { ...pend, id, status: 'aprobado', ...mas } as never)
    otro('m1', { description: 'Proveedor · 0071' }); otro('m2', { description: 'Proveedor · 0072' }); otro('m3', { description: 'Proveedor · 0073', attachments: ['f.jpg'] })
    H.B.documentos = [{ id: 'd9', linked_movement_id: 'm1' }]
    const { onDone } = montar([])
    confirmar()
    await waitFor(() => expect(document.querySelectorAll('[data-parecido]')).toHaveLength(3))
    const filas = [...document.querySelectorAll('[data-parecido]')]
    expect(filas.map(f => f.querySelector('div')!.textContent)).toEqual(['Referencia: Proveedor · 0071 · ya tiene foto', 'Referencia: Proveedor · 0072 · sin foto', 'Referencia: Proveedor · 0073 · ya tiene foto'])
    fireEvent.click(filas[1].querySelector('button')!)
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
    expect(H.enlaces).toEqual([['d1', 'procesado', 'm2']])
  })

  it('si no se pudo saber si tiene foto, no dice «sin foto» y el aviso sale igual', async () => {
    H.B.sinDocumentos = true
    const { texto } = ya('aprobado')
    confirmar()
    await dice(texto, 'Puede que ese pago ya esté en Caja.')
    expect(texto()).toContain('Referencia: Factura 1'); expect(texto()).not.toMatch(/sin foto|ya tiene foto/)
  })

  it('si no se puede revisar (sin señal), no registra nada', async () => {
    const { texto } = ya('aprobado')
    ponerLinea(false)
    confirmar()
    await dice(texto, 'No se pudo revisar si ese pago ya está en Caja: no se registró nada.')
    expect(H.B.cola).toEqual([])
  })

  it.each([['otro monto', { amount_crc: 5200 }], ['otro proveedor', { supplier_name: 'Otra casa' }], ['hace 9 días', { created_at: new Date(Date.now() - 9 * 86400000).toISOString() }],
    ['un ingreso', { movement_type: 'ingreso' }]])('%s no es el mismo pago: se registra como siempre', async (_q, c) => {
    H.esperadas = 1
    const { onDone } = ya('aprobado', c)
    confirmar()
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
    expect(H.altas).toHaveBeenCalledWith(expect.objectContaining({ amount_crc: 5000, status: 'aprobado', caja_origen: 'Banco' }))
  })

  it('si corrigen el monto después del aviso, se vuelve a buscar con el nuevo', async () => {
    H.esperadas = 1
    const { onDone, texto } = ya('aprobado')
    confirmar()
    await dice(texto, 'Puede que ese pago ya esté en Caja.')
    fireEvent.change(screen.getByPlaceholderText('0'), { target: { value: '7000' } })
    expect(texto()).not.toContain('Puede que ese pago')
    confirmar()
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
  })
})
