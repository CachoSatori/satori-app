// @vitest-environment happy-dom
// Proveedores PR 5: /proveedores por rol. Cajero: ficha sin por pagar, cuenta corriente, facturas, cruce ni destino del
// pago, y NO se llaman las funciones de saldos ni de cruce. Manager: ficha de otro local → aviso, sin datos. Owner: el
// saldo de la ficha es el mismo de «Proveedores que nos deben» con el mismo fixture. Datos ficticios.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { CashMovement, Supplier } from '../../shared/types/database'
import { parsearSaldos } from '../../shared/fe/cuentaCorriente'

const H = vi.hoisted(() => ({ rol: 'cajero', misLocales: ['local-a'] as string[] | null }))
const sup = (id: string, o: Partial<Supplier> = {}): Supplier => ({
  id, name: `Proveedor ficticio ${id}`, category: 'Otros', contact: null, moneda: 'CRC', ciclo_pago: 'Semanal', metodo_pago: 'Transferencia',
  cuenta_iban: 'CR99 9999 9999 9999 9999 9999', aliases: null, is_active: true, email: 'prov@ejemplo.test', whatsapp: '80000000',
  notificar_pago: 'no', created_at: '', updated_at: '', cedula: '3101000009', emite_fe: 'si', ...o,
})
const pago = (id: string, s: string, loc: string, status = 'aprobado'): CashMovement => ({
  id, session_id: null, created_by: 'u', movement_type: 'egreso_mercaderia', amount_crc: 1234, amount_usd: 0, currency: 'CRC', exchange_rate: null,
  description: 'Factura ficticia', subcategory: '', supplier_id: s, supplier_name: null, employee_name: null, method: 'Efectivo', shift: '',
  caja_origen: 'Caja Proveedores', status, approved_by: null, approved_at: null, account_id: null, created_at: '2026-11-10T15:00:00Z',
  updated_at: '', location_id: loc,
} as CashMovement)

const api = vi.hoisted(() => ({
  leerProveedores: vi.fn(),
  leerPagosProveedores: vi.fn(),
  leerCreditos: vi.fn(async () => []),
  leerAplicaciones: vi.fn(async () => []),
  leerConfigLocales: vi.fn(async () => []),
  leerMisLocales: vi.fn(async () => H.misLocales),
  leerBitacoraProveedor: vi.fn(async () => []),
  leerFechasTurnos: vi.fn(async () => []),
}))
const cc = vi.hoisted(() => ({ getSaldosProveedores: vi.fn(), getEstadoDeCuenta: vi.fn(async () => ({ ok: false, error: 'x' })) }))
const cruce = vi.hoisted(() => ({ getConciliacion: vi.fn(async () => ({ ok: true, data: { hoy: null, rol: null, avisos_locales: [], cruce_exacta_auto: false, comprobantes: [], recepciones: [] } })) }))

vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/proveedoresModulo', () => ({ ...api,
  COLUMNAS_PROVEEDOR_CAJERO: ['id', 'name', 'category', 'contact', 'moneda', 'ciclo_pago', 'metodo_pago', 'is_active', 'whatsapp', 'notificar_pago', 'cedula'] }))
vi.mock('../../shared/api/cuentaCorriente', () => cc)
vi.mock('../../shared/api/feCruce', () => cruce)
vi.mock('../../shared/api/locales', () => ({ getLocalesCorreo: vi.fn(async () => [{ id: 'local-a', name: 'Local A', is_active: true }]) }))
vi.mock('../../shared/api/documents', () => ({ listLinkedDocs: vi.fn(async () => []) }))
vi.mock('../../shared/api/cash', () => ({ updateSupplier: vi.fn(), deactivateSupplier: vi.fn(), sendPagoProveedorEmail: vi.fn() }))
vi.mock('../../shared/api/proveedores', () => ({ buscarProveedor: vi.fn(async () => []), altaProveedor: vi.fn(), getProveedor: vi.fn() }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: H.rol, full_name: 'X' } }) }))
vi.mock('../../shared/FacturaVerify', () => ({ default: () => null }))

import ProveedoresModule from './ProveedoresModule'
import InvCuentaCorriente from '../inventario/InvCuentaCorriente'

const pintar = (url: string) => render(<MemoryRouter initialEntries={[url]}><ProveedoresModule /></MemoryRouter>)
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('/proveedores — cajero (D-7 a)', () => {
  it('ficha: datos e historial de pagos con foto y reenvío; sin por pagar, saldos, facturas, cruce ni cuenta; no llama a saldos ni cruce', async () => {
    H.rol = 'cajero'
    // Aunque la base devolviera la fila entera, el módulo recorta el destino.
    api.leerProveedores.mockResolvedValue([sup('A1')])
    api.leerPagosProveedores.mockResolvedValue([pago('p1', 'A1', 'local-a'), pago('p2', 'A1', 'local-a', 'pendiente')])
    const { container } = pintar('/proveedores?p=A1')
    await screen.findByText('Historial de pagos')
    expect(container.querySelector('[data-seccion="datos"]')).not.toBeNull()
    for (const s of ['datos-pago', 'por-pagar', 'cuenta-corriente', 'facturas', 'cruce', 'historial-cambios'])
      expect(container.querySelector(`[data-seccion="${s}"]`), s).toBeNull()
    expect(container.textContent).not.toContain('CR99')
    expect(container.textContent).not.toContain('prov@ejemplo.test')
    expect(container.querySelector('[data-pago="p1"]')).not.toBeNull()
    expect(container.querySelector('[data-pago="p2"]')).toBeNull()
    expect(screen.getByText(/Agregar foto/)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Descargar el comprobante del pago/ })).toBeTruthy()
    expect(api.leerPagosProveedores).toHaveBeenCalledWith(true)
    expect(api.leerCreditos).not.toHaveBeenCalled()
    expect(cc.getSaldosProveedores).not.toHaveBeenCalled()
    expect(cruce.getConciliacion).not.toHaveBeenCalled()
  })

  it('editar: el formulario del cajero no trae cuenta, correo ni WhatsApp', async () => {
    H.rol = 'cajero'
    api.leerProveedores.mockResolvedValue([sup('A1')])
    api.leerPagosProveedores.mockResolvedValue([pago('p1', 'A1', 'local-a')])
    pintar('/proveedores?p=A1')
    fireEvent.click(await screen.findByRole('button', { name: '✏ Editar' }))
    expect(screen.queryByPlaceholderText('CR00...')).toBeNull()
    expect(screen.queryByPlaceholderText('proveedor@correo.com')).toBeNull()
    expect(screen.queryByPlaceholderText('8 dígitos (sin 506)')).toBeNull()
  })
})

describe('/proveedores — manager de otro local', () => {
  it('no ve la ficha ajena (aviso, sin datos ni secciones) ni la lista la muestra', async () => {
    H.rol = 'manager'; H.misLocales = ['local-a']
    api.leerProveedores.mockResolvedValue([sup('A1'), sup('B1')])
    api.leerPagosProveedores.mockResolvedValue([pago('p1', 'A1', 'local-a'), pago('p3', 'B1', 'local-b')])
    const { container } = pintar('/proveedores?p=B1')
    await screen.findByText(/es de otro local/)
    expect(container.querySelector('[data-seccion]')).toBeNull()
    expect(container.textContent).not.toContain('Proveedor ficticio B1')
    cleanup()
    const r = pintar('/proveedores')
    await waitFor(() => expect(r.container.querySelector('[data-proveedor="A1"]')).not.toBeNull())
    expect(r.container.querySelector('[data-proveedor="B1"]')).toBeNull()
  })
})

describe('/proveedores — owner: el saldo de la ficha = «Proveedores que nos deben»', () => {
  it('mismo fixture, mismo saldo y mismo texto', async () => {
    H.rol = 'owner'
    const saldos = parsearSaldos({
      corte: '2026-11-01T06:00:00+00:00', hoy: '2026-12-08',
      contadores: { confiables: 1, a_revisar: 1, al_dia: 0, le_debemos: 0, sin_cuenta: 0, cuentas: 2 },
      cuentas: [
        { supplier_id: 'A1', proveedor: 'Proveedor ficticio A1', location_id: 'local-a', moneda: 'CRC', estado: 'a_revisar', saldo: 2600,
          debe: 10000, pagado: 12600, exceso: 2600, nc_firme: 0, nc_duda: 0, neto: 2600, firme: 0, n_nc_firme: 0, motivos: ['pago_de_mas'], caja_anotado: 0 },
        { supplier_id: 'Z9', proveedor: 'Proveedor ficticio Z9', location_id: 'local-a', moneda: 'CRC', estado: 'confiable', saldo: 1500,
          debe: 1, pagado: 1, exceso: 0, nc_firme: 1500, nc_duda: 0, neto: 1500, firme: 1500, n_nc_firme: 1, motivos: [], caja_anotado: 0 },
      ],
      sin_cuenta: [], fuera: {}, avisos: { credito_desde_corte_sin_cedula: 0 },
    })
    cc.getSaldosProveedores.mockResolvedValue({ ok: true, data: saldos })
    api.leerProveedores.mockResolvedValue([sup('A1')])
    api.leerPagosProveedores.mockResolvedValue([pago('p1', 'A1', 'local-a')])

    const ficha = pintar('/proveedores?p=A1')
    await waitFor(() => expect(ficha.container.querySelector('[data-seccion="cuenta-corriente"] [data-cuenta="A1"]')).not.toBeNull())
    const enFicha = ficha.container.querySelector('[data-seccion="cuenta-corriente"] [data-saldo]')!
    expect(cc.getSaldosProveedores).toHaveBeenCalledWith('local-a')
    const saldoFicha = enFicha.getAttribute('data-saldo')
    const textoFicha = enFicha.textContent
    cleanup()

    const lista = render(<InvCuentaCorriente rol="owner" />)
    fireEvent.click(lista.container.querySelector('[data-entrada="cuenta-corriente"]')!)
    await waitFor(() => expect(lista.container.querySelector('[data-cuenta="A1"]')).not.toBeNull())
    const enLista = lista.container.querySelector('[data-cuenta="A1"]')!
    expect(saldoFicha).toBe(String(saldos.cuentas[0].saldo))
    expect(enLista.textContent).toContain(textoFicha!)
    expect(textoFicha).toContain('₡2')
  })
})
