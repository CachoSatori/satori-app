// @vitest-environment happy-dom
//
// Caja → Pendientes: abrir un pago para saber qué es (DetallePago.tsx). Solo lectura: ninguna prueba de acá termina con una
// escritura. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { CashMovement, Supplier } from '../../shared/types/database'
import type { DocumentRow } from '../../shared/api/documents'
import { parsearConciliacion } from '../../shared/fe/cruce'

const api = vi.hoisted(() => ({ updateMovementStatus: vi.fn(async () => {}), updateCashMovement: vi.fn(async () => {}), sendPagoProveedorEmail: vi.fn() }))
const docs = vi.hoisted(() => ({ listDocsForMovements: vi.fn(), signedUrl: vi.fn() }))
const serv = vi.hoisted(() => ({ cubiertas: new Map<string, unknown>() }))
const fe = vi.hoisted(() => ({ getCruceAlDia: vi.fn() }))
const comp = vi.hoisted(() => ({ descargarComprobantePNG: vi.fn() }))
vi.mock('../../shared/api/cash', () => api)
vi.mock('../../shared/api/documents', () => docs)
vi.mock('../../shared/api/perfiles', () => ({ nombreDePerfil: vi.fn(async () => 'Persona Ficticia') }))
vi.mock('../../shared/api/feCruce', () => fe)
vi.mock('./pendienteFe', async orig => ({ ...await orig<typeof import('./pendienteFe')>(), leerFeServicios: async () => ({ cubiertas: serv.cubiertas, sinPago: [] }) }))
vi.mock('./comprobante', async orig => ({ ...await orig<typeof import('./comprobante')>(), ...comp }))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => vi.fn(async () => ({ ok: true })) }))

import CashPendientes from './CashPendientes'

const mov = (o: Partial<CashMovement>): CashMovement => ({
  id: 'm1', session_id: null, status: 'pendiente', movement_type: 'egreso_mercaderia', amount_crc: 5000, amount_usd: 0,
  created_at: '2026-11-25T18:00:00Z', created_by: 'u1', description: '1234 · fact 2026-11-24', subcategory: '', shift: '',
  supplier_id: null, supplier_name: '', employee_name: '', location_id: 'local-a', ...o,
} as unknown as CashMovement)
const sup = (o: Partial<Supplier>): Supplier => ({ id: 'S1', name: 'Proveedor Uno', is_active: true, cedula: '3101000001', whatsapp: null, notificar_pago: 'no', ...o } as unknown as Supplier)
const factura = (o: Record<string, unknown> = {}) => ({
  id: 'fe1', tipo: 'factura', clase: 'normal', location_id: 'local-a', emisor_cedula: '3-101-000001', emisor_nombre: 'EMISOR UNO SA',
  consecutivo: '00100001010000000077', fecha_emision: '2026-11-24', moneda: 'CRC', total: 5000, esperado: 5000, estado: 'fe_sin_recepcion', ...o,
})
const conCruce = (comprobantes: unknown[], recepciones: unknown[] = [], exactas: Map<string, unknown> | null = null) => fe.getCruceAlDia.mockResolvedValue({ ok: true, data: {
  conc: parsearConciliacion({ comprobantes, recepciones }), exactas, app: new Set(), soltadas: new Map(), errorUnir: null } })
const doc = (o: Partial<DocumentRow> = {}): DocumentRow => ({
  id: 'd1', image_path: 'a/foto.jpg', linked_movement_id: 'm1', estado: 'procesado',
  raw_json: { numero_documento: 'F-77', fecha: '2026-11-24', total: 5000, moneda: 'CRC', proveedor: 'Emisor Uno', confianza: 0.95,
    items: [{ descripcion: 'Artículo de prueba', cantidad: 2.5, unidad: 'kg', total: 5000 }] }, ...o,
} as unknown as DocumentRow)

const pintar = (movements: CashMovement[], rol = 'owner', suppliers = [sup({})]) => render(
  <MemoryRouter><CashPendientes movements={movements} sessions={[]} suppliers={suppliers} credits={[]} applications={[]} onRefresh={vi.fn()} rol={rol} /></MemoryRouter>)
const abrir = async () => {
  fireEvent.click(screen.getAllByRole('button', { name: /^Ver factura/ })[0])
  return within(await screen.findByRole('dialog', { name: 'Detalle del pago' }))
}
const enLinea = (v: boolean) => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(v)

beforeEach(() => {
  vi.clearAllMocks()
  docs.listDocsForMovements.mockResolvedValue([]); docs.signedUrl.mockResolvedValue('https://foto.test/1')
  conCruce([]); serv.cubiertas = new Map()
})
afterEach(() => {
  expect(api.updateMovementStatus).not.toHaveBeenCalled()
  expect(api.updateCashMovement).not.toHaveBeenCalled()
  vi.restoreAllMocks()
})

describe('Pendientes: abrir un pago', () => {
  it('la lista no pide fotos; al abrir, foto ampliable, lo leído y quién lo cargó', async () => {
    docs.listDocsForMovements.mockResolvedValue([doc()])
    pintar([mov({ supplier_id: 'S1', supplier_name: 'Proveedor Uno' })])
    expect(docs.listDocsForMovements).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '1234 · fact 2026-11-24' }))   // tocar la referencia también abre
    const d = within(await screen.findByRole('dialog', { name: 'Detalle del pago' }))
    fireEvent.load(await d.findByAltText('Foto de la factura'))
    expect(docs.listDocsForMovements).toHaveBeenCalledWith(['m1'])
    expect(d.getByText('F-77')).toBeTruthy()
    expect(d.getByText('Artículo de prueba')).toBeTruthy()
    expect(d.getByText('· 2,5 kg')).toBeTruthy()
    expect(d.queryByRole('note')).toBeNull()
    expect(await d.findByText('2026-11-25 12:00 · Persona Ficticia')).toBeTruthy()
    expect(d.getByRole('link', { name: /Ver ficha del proveedor/ }).getAttribute('href')).toBe('/proveedores?p=S1')
    fireEvent.click(d.getByRole('button', { name: 'Ampliar la foto' }))
    expect(screen.getByRole('dialog', { name: 'Foto ampliada' })).toBeTruthy()
    fireEvent.keyDown(document.body, { key: 'Escape' })   // primero la foto, después el detalle
    expect(screen.queryByRole('dialog', { name: 'Foto ampliada' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Detalle del pago' })).toBeTruthy()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('lectura de baja confianza avisa; lectura vacía lo dice', async () => {
    const base = doc().raw_json!
    docs.listDocsForMovements.mockResolvedValue([doc({ raw_json: { ...base, confianza: 0.1 } }), doc({ id: 'd2', raw_json: null })])
    pintar([mov({})])
    const d = await abrir()
    expect((await d.findByRole('note')).textContent).toContain('Confianza baja')
    expect(d.getByText(/no se leyó ningún dato/)).toBeTruthy()
  })

  it('sin foto: lo dice', async () => {
    pintar([mov({})])
    expect(await (await abrir()).findByText('Este pago no tiene foto de la factura.')).toBeTruthy()
  })

  it('sin señal o con error: lo dice (no «sin foto») y «Reintentar» vuelve a pedirla', async () => {
    const red = enLinea(false)
    pintar([mov({})])
    const d = await abrir()
    expect(await d.findByText(/Sin señal: no se puede buscar la foto/)).toBeTruthy()
    expect(d.queryByText(/no tiene foto/)).toBeNull()
    red.mockReturnValue(true)
    docs.listDocsForMovements.mockRejectedValueOnce(new Error('x'))
    fireEvent.click(d.getByRole('button', { name: 'Reintentar' }))
    expect(await d.findByText('No se pudo buscar la foto de este pago.')).toBeTruthy()
    docs.listDocsForMovements.mockResolvedValue([doc()])
    fireEvent.click(d.getByRole('button', { name: 'Reintentar' }))
    expect(await d.findByAltText('Foto de la factura')).toBeTruthy()
  })

  it('la foto existe pero no carga (sin firma o imagen rota): lo dice', async () => {
    docs.listDocsForMovements.mockResolvedValue([doc()])
    docs.signedUrl.mockResolvedValueOnce(null)
    pintar([mov({})])
    const d = await abrir()
    expect(await d.findByText('La foto está guardada, pero no se pudo cargar.')).toBeTruthy()
    fireEvent.click(d.getByRole('button', { name: 'Reintentar' }))
    fireEvent.error(await d.findByAltText('Foto de la factura'))
    expect(d.getByText('La foto está guardada, pero no se pudo cargar.')).toBeTruthy()
  })

  it('factura electrónica unida al pago; si el cruce no se puede leer, lo dice', async () => {
    conCruce([factura({ estado: 'conciliada', pago_via: 'recepcion', pago_movimiento: 'm1' })],
      [{ document_id: 'd1', movimiento: 'm1', comprobante_id: 'fe1', estado: 'conciliada' }])
    const r = pintar([mov({ supplier_id: 'S1', supplier_name: 'Proveedor Uno' })])
    const d = await abrir()
    expect(await d.findByText('Unida a este pago')).toBeTruthy()
    expect(d.getByText('EMISOR UNO SA')).toBeTruthy()
    r.unmount()
    fe.getCruceAlDia.mockResolvedValue({ ok: false, error: 'x' })
    pintar([mov({})])
    expect(await (await abrir()).findByText('No se pudieron leer las facturas electrónicas.')).toBeTruthy()
  })

  it('el cajero ve la foto y lo leído, sin factura electrónica ni sugerencia (no lee el cruce)', async () => {
    docs.listDocsForMovements.mockResolvedValue([doc()])
    pintar([mov({})], 'cajero')
    const d = await abrir()
    expect(await d.findByText('F-77')).toBeTruthy()
    expect(d.queryByText('Factura electrónica')).toBeNull()
    expect(fe.getCruceAlDia).not.toHaveBeenCalled()
  })
})

describe('Pendientes: el detalle no contradice a la fila', () => {
  const textoFe = async () => { await waitFor(() => expect(document.querySelector('[data-fe]')).toBeTruthy()); return document.querySelector('[data-seccion=fe]')!.textContent! }
  const conProv = { supplier_id: 'S1', supplier_name: 'Proveedor Uno' }

  it('montos distintos y además otro pago igual: se dicen las dos cosas', async () => {
    conCruce([factura({ estado: 'montos_distintos', esperado: 6000, total_recepcion: 5000, supplier_id: 'S1', pago_via: 'recepcion', pago_movimiento: 'm1' })],
      [{ document_id: 'd1', movimiento: 'm1', comprobante_id: 'fe1', estado: 'montos_distintos', supplier_id: 'S1' }],
      new Map([['m1', { movimiento: 'm1', comprobante: 'fe1', moneda: 'CRC', monto: 5000, esperado: 6000, dias: 0, fecha_pago: null, fecha_fe: null,
        tipo: 'unida_con_otro', n_pagos: 2, otro: { fecha: '2026-11-20', monto: 5000, moneda: 'CRC', pagado: true } }]]))
    pintar([mov(conProv)])
    await abrir()
    const t = await textoFe()
    expect(t).toContain('revisar antes de pagar')
    expect(t).toContain('revisá si está repetido')
  })

  it('servicio cargado a mano que ya cubre su factura: lo dice y no dice «Ninguna»', async () => {
    serv.cubiertas = new Map([['m1', { consecutivo: '77', vence: '2026-12-01' }]])
    pintar([mov(conProv)])
    await abrir()
    await waitFor(() => expect(document.querySelector('[data-seccion=fe]')!.textContent).toContain('ya cubre la factura electrónica FE 77 (vence 2026-12-01)'))
    expect(await textoFe()).not.toContain('Ninguna factura')
  })

  it('el cruce no contesta: a los 20 s lo dice; «Reintentar» muestra que está leyendo y después lo leído', async () => {
    fe.getCruceAlDia.mockReturnValue(new Promise(() => {}))
    vi.useFakeTimers()
    try {
      pintar([mov(conProv)])
      fireEvent.click(screen.getByRole('button', { name: /^Ver factura/ }))
      expect(screen.getByText('Buscando la factura electrónica…')).toBeTruthy()
      await act(async () => { await vi.advanceTimersByTimeAsync(20_100) })
      expect(screen.getByText('No se pudieron leer las facturas electrónicas.')).toBeTruthy()
      let contestar: (v: unknown) => void = () => {}
      fe.getCruceAlDia.mockReturnValue(new Promise(r => { contestar = r }))
      fireEvent.click(within(document.querySelector<HTMLElement>('[data-seccion=fe]')!).getByRole('button', { name: 'Reintentar' }))
      expect(screen.getByText('Buscando la factura electrónica…')).toBeTruthy()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10)
        contestar({ ok: true, data: { conc: parsearConciliacion({}), exactas: null, app: new Set(), soltadas: new Map(), errorUnir: null } })
        await vi.advanceTimersByTimeAsync(10)
      })
      expect(screen.getByText(/Ninguna factura electrónica/)).toBeTruthy()
    } finally { vi.useRealTimers() }
  })

  it.each([
    ['la lectura guardó las dos opciones', { fecha: null, fecha_origen: 'ambigua', fecha_opciones: ['2026-11-09', '2026-09-11'] }, /2026-11-09 o 2026-09-11: no se sabe/],
    ['lectura vieja, sin origen', { fecha: '2026-09-11' }, /2026-09-11 o 2026-11-09: no se sabe/],
    ['la fecha salió de la clave', { fecha: '2026-09-11', fecha_origen: 'clave' }, /^2026-09-11$/],
  ])('fecha leída: %s', async (_, campos, texto) => {
    docs.listDocsForMovements.mockResolvedValue([doc({ raw_json: { ...doc().raw_json!, ...campos } as DocumentRow['raw_json'] })])
    pintar([mov({})])
    expect(await (await abrir()).findByText(texto)).toBeTruthy()
  })

  it('la foto ampliada que no carga lo dice, y al cerrarla el foco vuelve a la foto', async () => {
    docs.listDocsForMovements.mockResolvedValue([doc()])
    pintar([mov({})])
    const d = await abrir()
    fireEvent.load(await d.findByAltText('Foto de la factura'))
    fireEvent.click(d.getByRole('button', { name: 'Ampliar la foto' }))
    fireEvent.error(screen.getByAltText('Foto de la factura ampliada'))
    expect(screen.getByText(/La foto ampliada no se pudo cargar/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '✕ Cerrar foto' }))
    expect(document.activeElement).toBe(d.getByRole('button', { name: 'Ampliar la foto' }))
  })
})

describe('Pendientes: pago sin proveedor', () => {
  const sugerido = () => document.querySelector('[data-sugerencia-proveedor]')?.getAttribute('data-sugerencia-proveedor') ?? null

  it('dos sin proveedor, con la misma referencia: «Sin proveedor», cada uno en su tarjeta; el comprobante no cambia', () => {
    pintar([mov({}), mov({ id: 'm2', amount_crc: 7000 })])
    expect(screen.getAllByText('Sin proveedor')).toHaveLength(2)
    expect(screen.getAllByText('✓ Marcar todos pagados')).toHaveLength(2)
    fireEvent.click(screen.getAllByText('📷 Descargar comprobante')[0])   // la de mayor monto primero
    const data = comp.descargarComprobantePNG.mock.calls[0][0]
    expect(data.proveedor).toBe('1234 · fact 2026-11-24')   // como antes: el título nuevo no llega al comprobante
    expect(data.lineas).toHaveLength(1)
  })

  it('una sola factura coincide y su cédula es de un proveedor activo → lo sugiere, con enlace', async () => {
    conCruce([factura(), factura({ id: 'otra', total: 9000, esperado: 9000 })])
    pintar([mov({})])
    const d = await abrir()
    await waitFor(() => expect(sugerido()).toBe('S1'))
    expect(d.getByText('Coincide, pero no está unida a este pago')).toBeTruthy()
    expect(d.getByRole('link', { name: /Ver ficha de Proveedor Uno/ }).getAttribute('href')).toBe('/proveedores?p=S1')
    const subir = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    fireEvent.click(d.getByRole('link', { name: /Ver ficha de Proveedor Uno/ }))
    expect(subir).toHaveBeenCalledWith(0, 0)   // la ficha abre desde arriba
  })

  it('sin fecha de factura en la referencia usa el día del pago (hasta 7 días), no el día en que se subió la foto', async () => {
    conCruce([factura({ fecha_emision: '2026-11-19' })], [{ document_id: 'd1', movimiento: 'm1', fecha: '2026-12-10', estado: 'falta_fe' }])
    pintar([mov({ description: '1234' })])
    await abrir()
    await waitFor(() => expect(sugerido()).toBe('S1'))
  })

  it.each([
    ['dos facturas coinciden', [factura(), factura({ id: 'fe2', emisor_cedula: '3101000002' })], undefined],
    ['la fecha queda lejos', [factura({ fecha_emision: '2026-11-19' })], undefined],
    ['el monto no es el mismo', [factura({ total: 5002, esperado: 5002 })], undefined],
    ['es de otro local', [factura({ location_id: 'local-b' })], undefined],
    ['la factura ya tiene otro pago', [factura({ pago_via: 'grupo', pago_movimiento: 'mX' })], undefined],
    ['la anuló una nota de crédito', [factura({ estado: 'anulada_nc' })], undefined],
    ['dos proveedores activos con esa cédula', [factura()], [sup({}), sup({ id: 'S2' })]],
    ['el proveedor está desactivado', [factura()], [sup({ is_active: false })]],
    ['la base vinculó ese emisor a otra ficha', [factura({ supplier_id: 'S9' })], undefined],
  ])('no sugiere si %s', async (_, facturas, proveedores) => {
    conCruce(facturas)
    pintar([mov({})], 'owner', proveedores)
    const d = await abrir()
    await waitFor(() => expect(document.querySelector('[data-fe]')).toBeTruthy())   // el cruce ya se leyó
    expect(d.getByText('Este pago se cargó sin proveedor.')).toBeTruthy()
    expect(sugerido()).toBeNull()
  })

  // La foto del pago es de A (cédula …009); la única factura por ese monto es de B (S1).
  const rec = (o: Record<string, unknown> = {}) => ({ document_id: 'd1', movimiento: 'm1', estado: 'falta_fe', dias: 1, dias_limite: 15, cedula_foto: null, ...o })
  const deA = factura({ id: 'feA', emisor_cedula: '3101000009', emisor_nombre: 'EMISOR A', total: 9000, esperado: 9000 })
  const par = (movimiento: string) => new Map([[movimiento, { movimiento, comprobante: 'fe1', moneda: 'CRC', monto: 5000, esperado: 5000, dias: 0, fecha_pago: null, fecha_fe: null, tipo: 'exacta', n_pagos: 1 }]])
  const lectura = (cedula: string) => doc({ raw_json: { ...doc().raw_json!, proveedor_cedula: cedula } as DocumentRow['raw_json'] })
  it.each([
    ['el cruce trae otra cédula de la foto', () => conCruce([factura()], [rec({ cedula_foto: '3101000009' })]), {}, 'es de otro emisor'],
    ['la lectura de la foto trae otra cédula', () => { conCruce([factura()]); docs.listDocsForMovements.mockResolvedValue([lectura('3101000009')]) }, {}, 'es de otro emisor'],
    ['la foto ya está unida a una factura de A', () => conCruce([factura(), deA], [rec({ comprobante_id: 'feA', estado: 'conciliada' })]), {}, 'EMISOR A'],
    ['la foto es candidata de una factura de A', () => conCruce([factura(), { ...deA, candidatos: [{ document_id: 'd1' }] }], [rec({ estado: 'para_revisar' })]), {}, 'Para revisar'],
    ['no se pudo leer la foto', () => { conCruce([factura()]); docs.listDocsForMovements.mockRejectedValue(new Error('x')) }, {}, 'Coincide'],
    ['es la pareja exacta de otro pago', () => conCruce([factura()], [], par('mX')), {}, 'calza con otro pago'],
    ['la fecha puede estar dada vuelta', () => conCruce([factura({ fecha_emision: '2026-11-10' })]), { description: '1234 · fact 2026-11-10' }, 'al revés'],
  ])('no sugiere si %s, y el detalle lo explica', async (_, preparar, pago, dice) => {
    preparar()
    pintar([mov(pago)])
    await abrir()
    await waitFor(() => expect(document.querySelector('[data-fe]')?.textContent).toContain(dice))
    expect(document.body.textContent).not.toContain('Buscando la foto…')
    expect(sugerido()).toBeNull()
  })

  it('la foto trae la misma cédula: sugiere, y el detalle repite lo que dice la fila', async () => {
    conCruce([factura()], [rec({ cedula_foto: '03101000001' })])
    docs.listDocsForMovements.mockResolvedValue([lectura('3-101-000001')])
    pintar([mov({})])
    await abrir()
    await waitFor(() => expect(sugerido()).toBe('S1'))
    const fila = document.querySelector('[data-senal-cruce]')!.textContent!
    expect(fila).toContain('falta FE')
    expect(document.querySelector('[data-fe]')!.textContent).toContain('falta FE (día 1 de 15)')
  })

  it('propinas sin cambios: un solo grupo, sin «Ver factura» ni referencia tocable', () => {
    const p = { subcategory: 'Propinas por turno', movement_type: 'egreso_operativo' as const }
    pintar([mov({ ...p, description: 'Propinas turno A' }), mov({ ...p, id: 'm2', description: 'Propinas turno B' })])
    expect(screen.getByText('Propinas · 2 turnos pendientes')).toBeTruthy()
    expect(screen.queryByText('Sin proveedor')).toBeNull()
    expect(screen.queryByText('Ver factura')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Propinas turno A' })).toBeNull()
  })

  it('un pago que no es de proveedor (salario) conserva su título', () => {
    pintar([mov({ movement_type: 'egreso_personal', description: 'Adelanto', employee_name: 'Persona Ficticia' })])
    expect(screen.getByText('Persona Ficticia')).toBeTruthy()
    expect(screen.queryByText('Sin proveedor')).toBeNull()
  })
})
