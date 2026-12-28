// @vitest-environment happy-dom
// Proveedores PR 5: /proveedores por rol (SPEC-modulo-proveedores §3). Cajero: por pagar, comprobantes, foto, reenvío y
// saldo a favor (lee), datos de pago en gris; sin cuenta corriente, facturas, cruce ni «emite FE», y NO se llaman las
// funciones de saldos ni de cruce. Manager: lista de todos; la ficha de un proveedor de otro local se abre sin plata ajena.
// Contador: edita datos de pago y desactiva. Owner: el saldo de la ficha es el mismo de «Proveedores que nos deben» con el
// mismo fixture. Datos ficticios.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { CashMovement, Supplier } from '../../shared/types/database'
import { parsearSaldos, parsearServicios } from '../../shared/fe/cuentaCorriente'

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
  leerMisLocales: vi.fn(async () => H.misLocales),
  leerBitacoraProveedor: vi.fn(async () => []),
  leerFechasTurnos: vi.fn(async () => []),
}))
const cc = vi.hoisted(() => ({ getSaldosProveedores: vi.fn(), getEstadoDeCuenta: vi.fn(async () => ({ ok: false, error: 'x' })),
  getServicios: vi.fn(async (...args: unknown[]) => { void args; return { ok: true, data: { corte: null, hoy: null, marcados: [], sin_cuenta: [], por_banco_sin_marca: [] } } }) }))
const cruce = vi.hoisted(() => ({ getConciliacion: vi.fn(async () => ({ ok: true, data: { hoy: null, rol: null, avisos_locales: [], cruce_exacta_auto: false, comprobantes: [], recepciones: [] } })) }))

vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/proveedoresModulo', () => api)
vi.mock('../../shared/api/cuentaCorriente', () => cc)
vi.mock('../../shared/api/feCruce', () => cruce)
vi.mock('../../shared/api/locales', () => ({ getLocalesCorreo: vi.fn(async () => [{ id: 'local-a', name: 'Local A', is_active: true }]) }))
vi.mock('../../shared/api/documents', () => ({ listLinkedDocs: vi.fn(async () => []) }))
const cash = vi.hoisted(() => ({ updateSupplier: vi.fn(), deactivateSupplier: vi.fn(async () => {}), sendPagoProveedorEmail: vi.fn(),
  createSupplierCredit: vi.fn(), applySupplierCredit: vi.fn() }))
vi.mock('../../shared/api/cash', () => cash)
vi.mock('../../shared/api/proveedores', () => ({ buscarProveedor: vi.fn(async () => []), altaProveedor: vi.fn(), getProveedor: vi.fn() }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: H.rol, full_name: 'X' } }) }))
vi.mock('../../shared/FacturaVerify', () => ({ default: () => null }))

import ProveedoresModule from './ProveedoresModule'
import InvCuentaCorriente from '../inventario/InvCuentaCorriente'

const pintar = (url: string) => render(<MemoryRouter initialEntries={[url]}><ProveedoresModule /></MemoryRouter>)
afterEach(() => { cleanup(); vi.clearAllMocks() })

const credito = { id: 'c1', supplier_id: 'A1', origin: 'sobrepago', amount_crc: 700, amount_usd: 0, currency: 'CRC', fecha_origen: null,
  motivo: null, referencia: null, source_movement_id: null, document_id: null, created_by: null, created_at: '', client_op_id: null }

describe('/proveedores — cajero', () => {
  it('lista: nombre, categoría y por pagar; sin cédula, «emite FE» ni sus filtros', async () => {
    H.rol = 'cajero'; H.misLocales = ['local-a']
    api.leerProveedores.mockResolvedValue([sup('A1'), sup('B1')])
    api.leerPagosProveedores.mockResolvedValue([pago('p2', 'A1', 'local-a', 'pendiente')])
    const { container } = pintar('/proveedores')
    await waitFor(() => expect(container.querySelector('[data-proveedor="A1"] [data-por-pagar]')).not.toBeNull())
    expect(container.querySelector('[data-proveedor="A1"] [data-por-pagar]')!.getAttribute('data-por-pagar')).toBe('1234')
    expect(container.querySelector('[data-proveedor="B1"] [data-por-pagar]')!.textContent).toBe('Nada por pagar')
    expect(container.textContent).not.toContain('Cédula')
    expect(container.textContent).not.toContain('factura electrónica')
    expect(screen.queryByText('Sin cédula')).toBeNull()
  })

  it('ficha: por pagar, saldo a favor (lee), datos de pago en gris, comprobante, foto y reenvío; sin cuenta, facturas, cruce, FE ni bitácora', async () => {
    H.rol = 'cajero'; H.misLocales = ['local-a']
    api.leerProveedores.mockResolvedValue([sup('A1')])
    api.leerPagosProveedores.mockResolvedValue([pago('p1', 'A1', 'local-a'), pago('p2', 'A1', 'local-a', 'pendiente')])
    api.leerCreditos.mockResolvedValueOnce([credito] as never)
    const { container } = pintar('/proveedores?p=A1')
    await screen.findByText('Historial de pagos')
    for (const sec of ['datos', 'datos-pago', 'por-pagar', 'historial-pagos'])
      expect(container.querySelector(`[data-seccion="${sec}"]`), sec).not.toBeNull()
    for (const sec of ['cuenta-corriente', 'facturas', 'cruce', 'historial-cambios'])
      expect(container.querySelector(`[data-seccion="${sec}"]`), sec).toBeNull()
    expect(container.querySelector('[data-pendiente="p2"]')).not.toBeNull()
    // Agenda de la lista vieja de Caja (ronda 2, hallazgo 3): último pago y próximo pago según el ciclo (Semanal: +7 días).
    expect(container.querySelector('[data-seccion="agenda"]')!.textContent).toContain('2026-11-10')
    expect(container.querySelector('[data-seccion="agenda"] [data-proximo-pago]')!.getAttribute('data-proximo-pago')).toBe('2026-11-17')
    expect(container.querySelector('[data-saldo-favor]')!.getAttribute('data-saldo-favor')).toBe('700')
    expect(screen.queryByText('+ Registrar saldo a favor')).toBeNull()
    expect(container.querySelector('[data-seccion="datos-pago"] [data-solo-lectura="true"]')!.textContent).toContain('CR99')
    expect(container.textContent).not.toContain('Emite factura electrónica')
    expect(container.querySelector('[data-pago="p1"]')).not.toBeNull()
    expect(screen.getByText(/Agregar foto/)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Descargar el comprobante del pago/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Desactivar' })).toBeNull()
    expect(cc.getSaldosProveedores).not.toHaveBeenCalled()
    expect(cruce.getConciliacion).not.toHaveBeenCalled()
    expect(api.leerBitacoraProveedor).not.toHaveBeenCalled()
  })

  it('editar: los datos de pago se ven en el formulario pero deshabilitados', async () => {
    H.rol = 'cajero'
    api.leerProveedores.mockResolvedValue([sup('A1')])
    api.leerPagosProveedores.mockResolvedValue([pago('p1', 'A1', 'local-a')])
    pintar('/proveedores?p=A1')
    fireEvent.click(await screen.findByRole('button', { name: '✏ Editar' }))
    for (const ph of ['CR00...', 'proveedor@correo.com', '8 dígitos (sin 506)'])
      expect((screen.getByPlaceholderText(ph) as HTMLInputElement).disabled, ph).toBe(true)
  })
})

describe('/proveedores — manager', () => {
  it('la lista muestra a todos (también los de otro local), sin saldos', async () => {
    H.rol = 'manager'; H.misLocales = ['local-a']
    api.leerProveedores.mockResolvedValue([sup('A1'), sup('B1')])
    api.leerPagosProveedores.mockResolvedValue([pago('p1', 'A1', 'local-a'), pago('p3', 'B1', 'local-b', 'pendiente')])
    const { container } = pintar('/proveedores')
    await waitFor(() => expect(container.querySelector('[data-proveedor="B1"]')).not.toBeNull())
    expect(container.querySelector('[data-proveedor="A1"]')).not.toBeNull()
    expect(container.querySelector('[data-por-pagar]')).toBeNull()
  })

  it('ficha de un proveedor de otro local: se abre, sin plata ajena ni cuenta corriente; puede registrar saldo a favor', async () => {
    H.rol = 'manager'; H.misLocales = ['local-a']
    api.leerProveedores.mockResolvedValue([sup('A1'), sup('B1')])
    api.leerPagosProveedores.mockResolvedValue([pago('p1', 'A1', 'local-a'), pago('p3', 'B1', 'local-b'), pago('p5', 'B1', 'local-b', 'pendiente')])
    const { container } = pintar('/proveedores?p=B1')
    await screen.findByText('Historial de pagos')
    expect(container.querySelector('[data-vista="ficha"][data-proveedor="B1"]')).not.toBeNull()
    expect(container.querySelector('[data-pendiente="p5"]')).toBeNull()
    expect(container.querySelector('[data-pago="p3"]')).toBeNull()
    expect(container.querySelector('[data-seccion="cuenta-corriente"]')).toBeNull()
    expect(container.querySelector('[data-seccion="historial-cambios"]')).toBeNull()
    expect(container.querySelector('[data-seccion="datos-pago"] [data-solo-lectura="true"]')).not.toBeNull()
    expect(screen.getByText('+ Registrar saldo a favor')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Desactivar' })).toBeNull()
    await waitFor(() => expect(cruce.getConciliacion).toHaveBeenCalledWith('local-a', 120))
  })
})

describe('/proveedores — contador (D-3)', () => {
  it('datos de pago editables, desactiva; lee el saldo a favor sin registrarlo', async () => {
    H.rol = 'contador'
    cc.getSaldosProveedores.mockResolvedValue({ ok: true, data: parsearSaldos({ corte: '2026-11-01T06:00:00+00:00', hoy: '2026-12-08',
      contadores: { confiables: 0, a_revisar: 0, al_dia: 0, le_debemos: 0, sin_cuenta: 0, cuentas: 0 }, cuentas: [], sin_cuenta: [], fuera: {},
      avisos: { credito_desde_corte_sin_cedula: 0 } }) })
    api.leerProveedores.mockResolvedValue([sup('A1')])
    api.leerPagosProveedores.mockResolvedValue([pago('p1', 'A1', 'local-a')])
    window.confirm = vi.fn(() => true)
    const { container } = pintar('/proveedores?p=A1')
    await screen.findByText('Historial de pagos')
    expect(container.querySelector('[data-seccion="datos-pago"] [data-solo-lectura="false"]')).not.toBeNull()
    // 308: la marca está en «Datos de pago» de la ficha (acá la lectura falla: supabase es un objeto vacío)
    await waitFor(() => expect(container.querySelector('[data-seccion="datos-pago"] [data-marca-sin-papel="error"]')).not.toBeNull())
    expect(screen.queryByText('+ Registrar saldo a favor')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Desactivar' }))
    await waitFor(() => expect(cash.deactivateSupplier).toHaveBeenCalledWith('A1'))
    fireEvent.click(screen.getByRole('button', { name: '✏ Editar' }))
    for (const ph of ['CR00...', 'proveedor@correo.com', '8 dígitos (sin 506)'])
      expect((screen.getByPlaceholderText(ph) as HTMLInputElement).disabled, ph).toBe(false)
  })
})

describe('/proveedores — cruce: la recepción es del proveedor del pago (dueño 12-dic)', () => {
  it('una foto pagada a otro proveedor no aparece aunque la cédula leída sea la de este; una sin proveedor, por cédula', async () => {
    H.rol = 'contador'
    cc.getSaldosProveedores.mockResolvedValue({ ok: false, error: 'x' })
    const r = (document_id: string, supplier_id: string | null, cedula: string) => ({ document_id, indice: 0, supplier_id, cedula, numero: document_id,
      fecha: '2026-12-10', total: 1000, moneda: 'CRC', estado: 'falta_fe', proveedor: 'x' })
    cruce.getConciliacion.mockResolvedValue({ ok: true, data: { hoy: null, rol: null, avisos_locales: [], cruce_exacta_auto: false, comprobantes: [],
      recepciones: [r('R-PROPIA', 'A1', '3101000777'), r('R-AJENA', 'B1', '3101000009'), r('R-SINPROV', null, '3101000009'),
                    r('R-OTRA', null, '3101000777')] } } as never)
    api.leerProveedores.mockResolvedValue([sup('A1'), sup('B1', { cedula: '3101000777' })])
    api.leerPagosProveedores.mockResolvedValue([])
    const { container } = pintar('/proveedores?p=A1')
    await waitFor(() => expect(container.querySelector('[data-recepcion]')).not.toBeNull())
    expect([...container.querySelectorAll('[data-recepcion]')].map(x => x.getAttribute('data-recepcion'))).toEqual(['R-PROPIA', 'R-SINPROV'])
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

describe('/proveedores — por pagar con saldo a favor parcial (ronda 2, hallazgo 1)', () => {
  // Mutación: la ficha o la lista sumando `amount_crc` crudo → cae (darían 1234 en vez de 1234 − 400).
  it('cajero: la lista y la ficha muestran el residual, como Caja → «Pendientes»', async () => {
    H.rol = 'cajero'; H.misLocales = ['local-a']
    api.leerProveedores.mockResolvedValue([sup('A1')])
    api.leerPagosProveedores.mockResolvedValue([pago('p2', 'A1', 'local-a', 'pendiente')])
    api.leerAplicaciones.mockResolvedValue([{ id: 'x1', credit_id: 'c1', applied_to_movement_id: 'p2', amount_applied: 400, currency: 'CRC',
      applied_at: '', applied_by: null, client_op_id: null, reversed: false }] as never)
    const lista = pintar('/proveedores')
    await waitFor(() => expect(lista.container.querySelector('[data-proveedor="A1"] [data-por-pagar]')).not.toBeNull())
    expect(lista.container.querySelector('[data-proveedor="A1"] [data-por-pagar]')!.getAttribute('data-por-pagar')).toBe('834')
    cleanup()
    const { container } = pintar('/proveedores?p=A1')
    await screen.findByText('Historial de pagos')
    expect(container.querySelector('[data-pendiente="p2"]')!.getAttribute('data-residual')).toBe('834')
    expect(container.querySelector('[data-total-por-pagar]')!.getAttribute('data-total-por-pagar')).toBe('834')
    api.leerAplicaciones.mockResolvedValue([])
  })
})

describe('/proveedores — servicio (276, fase 2, spec §3.2): «Cuenta del servicio» debajo de la marca, solo owner y contador', () => {
  // (286) cc_servicios trae las facturas de cada cuenta con su par de Caja: la ficha no lee ningún estado de cuenta
  const filaA1 = { supplier_id: 'A1', proveedor: 'Proveedor ficticio A1', location_id: 'local-a', moneda: 'CRC', estado_servicio: 'por_pagar',
    estado: 'le_debemos', debe: 15000, pagado: 5000, exceso: -10000, neto: -10000, firme: -10000, motivos: [], marcado_hoy: true, arranque: '2026-12-01',
    facturas: [{ clase: 'FE', monto: 10000, par: { estado: 'por_pagar', monto: 10000, vence: '2027-01-05' } }] }
  const svcDe = (marcados: unknown[]) => ({
    ...parsearServicios({ corte: null, hoy: null, por_banco_sin_marca: [], marcados }),
    sin_cuenta: [{ supplier_id: 'B1', proveedor: 'Proveedor ficticio B1', arranque: '2026-12-05', marcado_hoy: true, sin_cedula: false }],
  })
  const svc = svcDe([filaA1])

  it('owner y contador: «Cuenta del servicio: por pagar ₡X» con enlace a la sección; marcado sin cuenta lo dice; uno que no es servicio, nada', async () => {
    for (const rol of ['owner', 'contador']) {
      H.rol = rol
      cc.getSaldosProveedores.mockResolvedValue({ ok: true, data: parsearSaldos({ contadores: {}, cuentas: [], sin_cuenta: [], fuera: {}, avisos: {} }) })
      cc.getServicios.mockResolvedValue({ ok: true, data: svc as never })
      api.leerProveedores.mockResolvedValue([sup('A1'), sup('B1'), sup('C1')])
      api.leerPagosProveedores.mockResolvedValue([])
      const a = pintar('/proveedores?p=A1')
      await waitFor(() => expect(a.container.querySelector('[data-bloque="cuenta-del-servicio"]')).not.toBeNull())
      const l = a.container.querySelector('[data-seccion="datos-pago"] [data-bloque="cuenta-del-servicio"]')!
      expect([...l.querySelectorAll('[data-linea-servicio]')].map(x => x.textContent), rol).toEqual(['Cuenta del servicio: por pagar ₡10.000'])
      expect(l.querySelector('a')?.getAttribute('href')).toBe('/inventario?vista=cruce&cc=servicios')
      expect(cc.getServicios).toHaveBeenCalledWith('local-a')
      expect(cc.getEstadoDeCuenta).not.toHaveBeenCalled()   // 286: una sola consulta (antes, una por cuenta)
      cleanup()
      const b = pintar('/proveedores?p=B1')
      await waitFor(() => expect(b.container.querySelector('[data-bloque="cuenta-del-servicio"]')).not.toBeNull())
      expect(b.container.querySelector('[data-bloque="cuenta-del-servicio"] [data-linea-servicio]')!.textContent)
        .toBe('Cuenta del servicio: todavía sin facturas desde la marca')
      cleanup()
      const c = pintar('/proveedores?p=C1')
      await screen.findByText('Historial de pagos')
      await waitFor(() => expect(cc.getServicios).toHaveBeenCalled())
      expect(c.container.querySelector('[data-bloque="cuenta-del-servicio"]')).toBeNull()
      cleanup()
    }
  })

  it('con cuenta en colones y en dólares, la ficha muestra las dos (ronda 3)', async () => {
    H.rol = 'owner'
    cc.getSaldosProveedores.mockResolvedValue({ ok: true, data: parsearSaldos({ contadores: {}, cuentas: [], sin_cuenta: [], fuera: {}, avisos: {} }) })
    const usd = { ...filaA1, moneda: 'USD', estado_servicio: 'al_dia', estado: 'al_dia', facturas: [] }
    cc.getServicios.mockResolvedValue({ ok: true, data: svcDe([filaA1, usd]) as never })
    api.leerProveedores.mockResolvedValue([sup('A1')])
    api.leerPagosProveedores.mockResolvedValue([])
    const { container } = pintar('/proveedores?p=A1')
    await waitFor(() => expect(container.querySelectorAll('[data-linea-servicio]')).toHaveLength(2))
    expect([...container.querySelectorAll('[data-linea-servicio]')].map(x => x.textContent))
      .toEqual(['Cuenta del servicio en colones: por pagar ₡10.000', 'Cuenta del servicio en dólares: al día'])
    expect(cc.getEstadoDeCuenta).not.toHaveBeenCalled()
  })

  it('manager: nada nuevo ni se lee cc_servicios, ya con el local cargado (muerde sin el permiso)', async () => {
    H.rol = 'manager'; H.misLocales = ['local-a']
    cc.getServicios.mockResolvedValue({ ok: true, data: svc as never })
    api.leerProveedores.mockResolvedValue([sup('A1')])
    api.leerPagosProveedores.mockResolvedValue([])
    const { container } = pintar('/proveedores?p=A1')
    await screen.findByText('Historial de pagos')
    // el manager carga su local (facturas y cruce): recién ahí la ficha podría pedir servicios
    await waitFor(() => expect(cruce.getConciliacion).toHaveBeenCalledWith('local-a', 120))
    await new Promise(r => setTimeout(r, 20))
    expect(container.querySelector('[data-bloque="cuenta-del-servicio"]')).toBeNull()
    expect(container.querySelector('[data-seccion="cuenta-corriente"]')).toBeNull()
    expect(cc.getServicios).not.toHaveBeenCalled()
  })

  it('cajero: nada nuevo ni se lee cc_servicios', async () => {
    H.rol = 'cajero'; H.misLocales = ['local-a']
    api.leerProveedores.mockResolvedValue([sup('A1')])
    api.leerPagosProveedores.mockResolvedValue([])
    const { container } = pintar('/proveedores?p=A1')
    await screen.findByText('Historial de pagos')
    expect(container.querySelector('[data-bloque="cuenta-del-servicio"]')).toBeNull()
    expect(cc.getServicios).not.toHaveBeenCalled()
  })
})

describe('/proveedores — hallazgo 435 (ficha): pagos en dólares se veían ₡0', () => {
  // Mutación: volver a `fi(falta)` / `fi(m.amount_crc)` → caen las cuatro (se vería «₡0» y «₡26.000» solo).
  const usd = (id: string, status: string, crc: number, loc = 'local-a') => ({ ...pago(id, 'A1', loc, status), amount_crc: crc, amount_usd: 50 })
  for (const rol of ['owner', 'contador', 'manager', 'cajero']) {
    it(`${rol}: por pagar e historial muestran «$ 50,00» (y los colones guardados entre paréntesis); el total sigue igual`, async () => {
      H.rol = rol; H.misLocales = ['local-a']
      cc.getSaldosProveedores.mockResolvedValue({ ok: false, error: 'x' })
      api.leerProveedores.mockResolvedValue([sup('A1')])
      api.leerPagosProveedores.mockResolvedValue([usd('up', 'pendiente', 0), usd('ut', 'pendiente', 26000), usd('ua', 'aprobado', 0),
        pago('pc', 'A1', 'local-a', 'pendiente'), usd('ajeno', 'pendiente', 0, 'local-b')])
      const { container } = pintar('/proveedores?p=A1')
      await screen.findByText('Historial de pagos')
      const fila = (sel: string) => container.querySelector(`${sel} [data-monto-fila]`)!.textContent
      expect(fila('[data-pendiente="up"]')).toBe('$ 50,00')
      expect(fila('[data-pendiente="ut"]')).toBe('$ 50,00 (₡26.000)')
      expect(fila('[data-pendiente="pc"]')).toBe('₡1.234')
      expect(fila('[data-pago="ua"]')).toBe('$ 50,00')
      // la suma no se tocó: residuales en colones, como Caja → «Pendientes»
      expect(container.querySelector('[data-total-por-pagar]')!.getAttribute('data-total-por-pagar')).toBe(String(26000 + 1234))
      // no se amplía nada: manager y cajero, solo sus locales
      if (rol === 'manager' || rol === 'cajero') expect(container.querySelector('[data-pendiente="ajeno"]')).toBeNull()
    })
  }
  it('manager: la lista sigue sin montos', async () => {
    H.rol = 'manager'; H.misLocales = ['local-a']
    api.leerProveedores.mockResolvedValue([sup('A1')])
    api.leerPagosProveedores.mockResolvedValue([usd('up', 'pendiente', 0)])
    const { container } = pintar('/proveedores')
    await waitFor(() => expect(container.querySelector('[data-proveedor="A1"]')).not.toBeNull())
    expect(container.querySelector('[data-por-pagar]')).toBeNull()
    expect(container.textContent).not.toContain('$')
  })
})

describe('/proveedores — hallazgo 435 (ronda del verificador): fila mixta con saldo a favor aplicado', () => {
  // Mutación: la fila con `amount_crc` (o con los dólares) en vez del residual → caen las dos.
  const mixta = (id: string) => ({ ...pago(id, 'A1', 'local-a', 'pendiente'), amount_crc: 26000, amount_usd: 40 })
  const ap = (mov: string, monto: number) => ({ id: `x-${mov}`, credit_id: 'c1', applied_to_movement_id: mov, amount_applied: monto,
    currency: 'CRC', applied_at: '', applied_by: null, client_op_id: null, reversed: false })
  it('cubierta toda: «Cubierta (₡0)», sin «$ 40,00» como deuda; parcial: solo el residual en ₡; la factura entera va en la nota', async () => {
    H.rol = 'cajero'; H.misLocales = ['local-a']
    api.leerProveedores.mockResolvedValue([sup('A1')])
    api.leerPagosProveedores.mockResolvedValue([mixta('mt'), mixta('mp')])
    api.leerAplicaciones.mockResolvedValue([ap('mt', 26000), ap('mp', 10000)] as never)
    const { container } = pintar('/proveedores?p=A1')
    await screen.findByText('Historial de pagos')
    const fila = (id: string) => container.querySelector(`[data-pendiente="${id}"] [data-monto-fila]`)!.textContent
    expect(fila('mt')).toBe('Cubierta (₡0)')
    expect(fila('mp')).toBe('₡16.000')
    expect(container.querySelector('[data-pendiente="mp"] [data-nota-aplicado]')!.textContent).toContain('factura $ 40,00 (₡26.000), saldo a favor aplicado ₡10.000')
    expect(container.querySelector('[data-total-por-pagar]')!.getAttribute('data-total-por-pagar')).toBe('16000')
    api.leerAplicaciones.mockResolvedValue([])
  })
})

describe('/proveedores — totales en ₡ y $ por separado (decisión del dueño, 19-dic)', () => {
  // Mutación: volver a `fi(total)` / `Por pagar ${fi(t)}` / `fi(a.totalPaid)` → caen las tres.
  const usd = (id: string, status: string, u: number, c = 0, loc = 'local-a') => ({ ...pago(id, 'A1', loc, status), amount_crc: c, amount_usd: u })
  it('cajero, lista: proveedor solo en dólares ya no sale «Nada por pagar»; mixto con los dos; el de otro local no suma', async () => {
    H.rol = 'cajero'; H.misLocales = ['local-a']
    api.leerProveedores.mockResolvedValue([sup('A1'), { ...sup('B1') }])
    api.leerPagosProveedores.mockResolvedValue([usd('u1', 'pendiente', 50), usd('u2', 'pendiente', 25), usd('aj', 'pendiente', 99, 0, 'local-b'),
      { ...pago('c1', 'B1', 'local-a', 'pendiente'), amount_crc: 20800 }, { ...usd('u3', 'pendiente', 75), supplier_id: 'B1' }])
    const { container } = pintar('/proveedores')
    await waitFor(() => expect(container.querySelector('[data-proveedor="A1"] [data-por-pagar]')).not.toBeNull())
    expect(container.querySelector('[data-proveedor="A1"] [data-por-pagar]')!.textContent).toBe('Por pagar $ 75,00')
    expect(container.querySelector('[data-proveedor="B1"] [data-por-pagar]')!.textContent).toBe('Por pagar ₡20.800 · $ 75,00')
  })
  it('owner, ficha: «Pendiente de pago» y «Total pagado» con ₡ y $ aparte', async () => {
    H.rol = 'owner'; H.misLocales = null
    cc.getSaldosProveedores.mockResolvedValue({ ok: false, error: 'x' })
    api.leerProveedores.mockResolvedValue([sup('A1')])
    api.leerPagosProveedores.mockResolvedValue([usd('u1', 'pendiente', 50), { ...pago('c1', 'A1', 'local-a', 'pendiente'), amount_crc: 20800 },
      usd('u2', 'pendiente', 25), usd('a1', 'aprobado', 30), usd('a2', 'aprobado', 0, 5000)])
    const { container } = pintar('/proveedores?p=A1')
    await screen.findByText('Historial de pagos')
    expect(container.querySelector('[data-total-por-pagar] .cd-prov-deuda-val')!.textContent).toBe('₡20.800 · $ 75,00')
    expect(container.querySelector('[data-total-por-pagar]')!.getAttribute('data-total-por-pagar-usd')).toBe('75')
    expect(container.querySelector('[data-seccion="agenda"]')!.textContent).toContain('Total pagado₡5.000 · $ 30,00')
  })
  it('owner, ficha solo en dólares: «Pendiente de pago $ 75,00» (antes ₡0) y «Total pagado $ 30,00» (antes no salía)', async () => {
    H.rol = 'owner'; H.misLocales = null
    cc.getSaldosProveedores.mockResolvedValue({ ok: false, error: 'x' })
    api.leerProveedores.mockResolvedValue([sup('A1')])
    api.leerPagosProveedores.mockResolvedValue([usd('u1', 'pendiente', 75), usd('a1', 'aprobado', 30)])
    const { container } = pintar('/proveedores?p=A1')
    await screen.findByText('Historial de pagos')
    expect(container.querySelector('[data-total-por-pagar] .cd-prov-deuda-val')!.textContent).toBe('$ 75,00')
    expect(container.querySelector('[data-seccion="agenda"]')!.textContent).toContain('Total pagado$ 30,00')
  })
  it('manager, lista: sigue sin montos aunque haya dólares', async () => {
    H.rol = 'manager'; H.misLocales = ['local-a']
    api.leerProveedores.mockResolvedValue([sup('A1')])
    api.leerPagosProveedores.mockResolvedValue([usd('u1', 'pendiente', 75), { ...pago('c1', 'A1', 'local-a', 'pendiente'), amount_crc: 20800 }])
    const { container } = pintar('/proveedores')
    await waitFor(() => expect(container.querySelector('[data-proveedor="A1"]')).not.toBeNull())
    expect(container.querySelector('[data-por-pagar]')).toBeNull()
    expect(container.textContent).not.toMatch(/\$|₡/)
  })
})

describe('/proveedores — aviso de dólares afuera del total (verificador #592)', () => {
  // Mutación: notaUsdFuera devolviendo siempre null → cae esta.
  const apl = (mov: string, monto: number) => ({ id: `x-${mov}`, credit_id: 'c1', applied_to_movement_id: mov, amount_applied: monto,
    currency: 'CRC', applied_at: '', applied_by: null, client_op_id: null, reversed: false })
  it('cajero: factura mixta con saldo a favor aplicado → nota en la lista y en la ficha; sin dólares afuera, sin nota', async () => {
    H.rol = 'cajero'; H.misLocales = ['local-a']
    api.leerProveedores.mockResolvedValue([sup('A1'), sup('B1')])
    api.leerPagosProveedores.mockResolvedValue([{ ...pago('mp', 'A1', 'local-a', 'pendiente'), amount_crc: 26000, amount_usd: 40 },
      { ...pago('ub', 'B1', 'local-a', 'pendiente'), amount_crc: 0, amount_usd: 40 }])
    api.leerAplicaciones.mockResolvedValue([apl('mp', 10000)] as never)
    const lista = pintar('/proveedores')
    await waitFor(() => expect(lista.container.querySelector('[data-proveedor="A1"] [data-por-pagar]')).not.toBeNull())
    const nota = 'No incluye $ 40,00 de facturas con saldo a favor aplicado (ver cada fila)'
    expect(lista.container.querySelector('[data-proveedor="A1"] [data-usd-fuera]')!.textContent).toBe(nota)
    expect(lista.container.querySelector('[data-proveedor="B1"] [data-usd-fuera]')).toBeNull()
    cleanup()
    const { container } = pintar('/proveedores?p=A1')
    await screen.findByText('Historial de pagos')
    expect(container.querySelector('[data-total-por-pagar] .cd-prov-deuda-val')!.textContent).toBe('₡16.000')
    expect(container.querySelector('[data-seccion="por-pagar"] [data-usd-fuera]')!.textContent).toBe(nota)
    api.leerAplicaciones.mockResolvedValue([])
  })
})

describe('/proveedores — «Pedidos» (mig 310): días de pedido, para owner, contador y manager; el cajero no', () => {
  it.each([['owner', true], ['contador', true], ['manager', true], ['cajero', false]] as const)('%s: %s', async (rol, ve) => {
    H.rol = rol; H.misLocales = ['local-a']
    api.leerProveedores.mockResolvedValue([sup('A1')]); api.leerPagosProveedores.mockResolvedValue([])
    const { container } = pintar('/proveedores?p=A1')
    await waitFor(() => expect(container.querySelector('[data-seccion="datos"]')).not.toBeNull())
    if (ve) await waitFor(() => expect(container.querySelector('[data-seccion="pedidos"]')).not.toBeNull())
    else { await new Promise(r => setTimeout(r, 50)); expect(container.querySelector('[data-seccion="pedidos"]')).toBeNull() }
  })
})
