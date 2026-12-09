// @vitest-environment happy-dom
// Inventario → 🔗 Cruce de compras → «Proveedores que nos deben» (PR 2 de SPEC-cuenta-corriente-proveedores; mig 235).
// Owner y contador ven la entrada y la pantalla; manager, cajero y el resto no ven nada (ni se llama a la base). Textos
// sin claves crudas, «Caja ya tiene anotado» con su rótulo, estados vacío y error de red, multi-local, B-1 y sin botones
// que muevan plata. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const H = vi.hoisted(() => ({ saldos: null as unknown, estado: null as unknown, falla: 0, fallaEstado: 0,
  locales: [] as { id: string; name: string; is_active: boolean }[] }))
const api = vi.hoisted(() => ({
  getSaldosProveedores: vi.fn(async (...args: unknown[]) => {
    void args
    if (H.falla > 0) { H.falla--; return { ok: false, error: 'No se pudieron leer los saldos de proveedores. Revisá la conexión y tocá «Reintentar».' } }
    return { ok: true, data: H.saldos }
  }),
  getEstadoDeCuenta: vi.fn(async (...args: unknown[]) => {
    void args
    if (H.fallaEstado > 0) { H.fallaEstado--; return { ok: false, error: 'No se pudo leer el estado de cuenta. Revisá la conexión y tocá «Reintentar».' } }
    return { ok: true, data: H.estado }
  }),
}))
vi.mock('../../shared/api/cuentaCorriente', () => api)
vi.mock('../../shared/api/locales', () => ({ getLocalesCorreo: vi.fn(async () => H.locales) }))

import InvCuentaCorriente from './InvCuentaCorriente'
import { parsearEstadoDeCuenta, parsearSaldos } from '../../shared/fe/cuentaCorriente'

const CLAVE_CRUDA = /\b(pago_de_mas|nc_en_duda|pago_sin_fecha_factura|posible_duplicado|factura_anterior_corte|sin_cedula|a_revisar|confiable_|[a-z]+_[a-z]+_[a-z]+)\b/

const saldos = (o: Record<string, unknown> = {}) => parsearSaldos({
  corte: '2026-11-01T06:00:00+00:00', hoy: '2026-12-08',
  contadores: { confiables: 1, a_revisar: 1, al_dia: 3, le_debemos: 5, sin_cuenta: 4, cuentas: 10 },
  cuentas: [
    { supplier_id: 'sup-c', proveedor: 'Proveedor ficticio C', location_id: 'santa-teresa', moneda: 'CRC', estado: 'confiable', saldo: 1500,
      debe: 10000, pagado: 10000, exceso: 0, nc_firme: 1500, nc_duda: 0, neto: 1500, firme: 1500, n_nc_firme: 1, motivos: [], caja_anotado: 0 },
    { supplier_id: 'sup-r', proveedor: 'Proveedor ficticio R', location_id: 'santa-teresa', moneda: 'CRC', estado: 'a_revisar', saldo: 2600,
      debe: 10000, pagado: 12600, exceso: 2600, nc_firme: 0, nc_duda: 0, neto: 2600, firme: 0, n_nc_firme: 0,
      motivos: ['pago_de_mas', 'pago_sin_fecha_factura'], caja_anotado: 1000 },
  ],
  sin_cuenta: [{ motivo: 'sin_cedula', cuentas: 4, pagos: 9, monto: 99999 }],
  fuera: { sin_cedula: 9 }, avisos: { credito_desde_corte_sin_cedula: 0 }, ...o,
})
const estadoB1 = () => parsearEstadoDeCuenta({
  supplier_id: 'sup-r', proveedor: 'Proveedor ficticio R', location_id: 'santa-teresa', moneda: 'CRC', corte: '2026-11-01T06:00:00+00:00',
  cuenta: { supplier_id: 'sup-r', location_id: 'santa-teresa', moneda: 'CRC', estado: 'a_revisar', debe: 10000, pagado: 12600, exceso: 2600,
            nc_firme: 0, nc_duda: 0, neto: 2600, firme: 0, n_nc_firme: 0, motivos: ['pago_de_mas'], dudas: [] },
  caja_anotado: 1000,
  meses: [{ mes: '2026-11-01', facturado: 10000, devoluciones: 0, nc_firme: 0, nc_duda: 0, pagado: 12600, saldo_mes: 2600, exceso: 2600, neto: 2600, firme: 0 }],
  movimientos: [
    { hecho: 'fe', id: 'f1', clase: 'FE', lado: 'debe', monto: 10000, monto_hecho: 10000, fecha: '2026-11-03T15:00:00+00:00', dentro: true, ref: '…0000000001', extra: {} },
    { hecho: 'pago', id: 'p1', clase: 'pago', lado: 'haber', monto: 12600, monto_hecho: 12600, fecha: '2026-11-04T15:00:00+00:00', dentro: true, extra: {} },
    // B-1: la foto dice factura de antes del corte (a ≤ 60 días del registro) → el pago sale de la cuenta
    { hecho: 'pago', id: 'p-b1', clase: 'pago', lado: 'haber', monto: 0, monto_hecho: 4000, fecha: '2026-11-05T15:00:00+00:00', dentro: false,
      motivo: 'factura_anterior_corte', extra: {} },
  ],
  avisos: { fe_reclasificadas: 0, pago_factura_anterior_corte: 1, fe_con_pago_anterior_corte: 0, credito_origen_no_aprobado: 0 },
})

const abrir = async (c: HTMLElement) => {
  fireEvent.click(c.querySelector('[data-entrada="cuenta-corriente"]')!)
  await waitFor(() => expect(c.querySelector('[data-vista="lista"], [data-bloque="error-cuenta"], [data-bloque="vacio"]')).toBeTruthy())
}

beforeEach(() => {
  H.saldos = saldos(); H.estado = estadoB1(); H.falla = 0; H.fallaEstado = 0
  H.locales = [{ id: 'santa-teresa', name: 'Santa Teresa', is_active: true }]
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('InvCuentaCorriente', () => {
  it('por rol: owner y contador ven la entrada; manager, cajero, salonero y sin rol no ven nada ni llaman a la base', async () => {
    for (const rol of ['manager', 'cajero', 'salonero', '']) {
      const { container, unmount } = render(<InvCuentaCorriente rol={rol} />)
      expect(container.innerHTML, rol).toBe('')
      unmount()
    }
    expect(api.getSaldosProveedores).not.toHaveBeenCalled()
    for (const rol of ['owner', 'contador']) {
      const { container, unmount } = render(<InvCuentaCorriente rol={rol} />)
      expect(container.querySelector('[data-entrada="cuenta-corriente"]')?.textContent, rol).toContain('Proveedores que nos deben')
      await abrir(container)
      expect(within(container).getByText('Confiables')).toBeTruthy()
      unmount()
    }
    expect(api.getSaldosProveedores).toHaveBeenCalledTimes(2)
  })

  it('tres contadores, filas con titular, motivos en palabras con qué hacer y ninguna clave cruda', async () => {
    const { container } = render(<InvCuentaCorriente rol="owner" />)
    await abrir(container)
    const n = (k: string) => container.querySelector(`[data-contador="${k}"] .vt-kpi-val`)?.textContent
    expect([n('confiables'), n('a_revisar'), n('sin_cuenta')]).toEqual(['1', '1', '4'])
    expect(screen.getByText('Proveedor ficticio C te debe ₡1.500')).toBeTruthy()
    expect(screen.getByText('Puede que Proveedor ficticio R te deba hasta ₡2.600')).toBeTruthy()
    expect(screen.getByText('Por 1 nota de crédito.')).toBeTruthy()
    const motivo = container.querySelector('[data-motivo="pago_de_mas"]')!
    expect(motivo.textContent).toMatch(/^Se pagó más de lo facturado\. Mirá los pagos/)
    expect(container.querySelector('[data-motivo="pago_sin_fecha_factura"]')?.textContent).toMatch(/Un pago no tiene la foto de su factura con fecha/)
    expect(container.querySelector('[data-sin-cuenta="sin_cedula"]')?.textContent).toMatch(/^Proveedores sin cédula: 4 · 9 pagos/)
    expect(container.textContent).not.toMatch(CLAVE_CRUDA)
    expect(container.textContent).toMatch(/Al día o le debemos: 8 \(no se listan\)/)
  })

  it('«Caja ya tiene anotado» con su rótulo: lo que Caja anotó, no se suma ni se resta; sin saldo vivo no aparece', async () => {
    const { container } = render(<InvCuentaCorriente rol="contador" />)
    await abrir(container)
    const lineas = container.querySelectorAll('[data-bloque="caja-anotado"]')
    expect(lineas).toHaveLength(1)   // la confiable tiene 0: no se muestra
    expect(lineas[0].closest('[data-cuenta]')?.getAttribute('data-cuenta')).toBe('sup-r')
    expect(lineas[0].textContent).toMatch(/Caja ya tiene anotado ₡1\.000 .*lo cargaron a mano en Caja.*no se suma ni se resta/)
  })

  it('vacío: ningún proveedor nos debe', async () => {
    H.saldos = saldos({ contadores: { confiables: 0, a_revisar: 0, al_dia: 2, le_debemos: 3, sin_cuenta: 0, cuentas: 5 }, cuentas: [], sin_cuenta: [] })
    const { container } = render(<InvCuentaCorriente rol="owner" />)
    await abrir(container)
    expect(container.querySelector('[data-bloque="vacio"]')?.textContent).toMatch(/Ningún proveedor nos debe en este local/)
    expect(container.querySelector('[data-cuenta]')).toBeNull()
  })

  it('error de red: lo dice, no inventa números, y «Reintentar» vuelve a leer', async () => {
    H.falla = 1
    const { container } = render(<InvCuentaCorriente rol="owner" />)
    await abrir(container)
    const err = container.querySelector('[data-bloque="error-cuenta"]')!
    expect(err.textContent).toMatch(/No se pudieron leer los saldos de proveedores/)
    expect(container.querySelector('[data-contador]')).toBeNull()
    fireEvent.click(within(err as HTMLElement).getByText('Reintentar'))
    await waitFor(() => expect(container.querySelector('[data-contador="confiables"]')).toBeTruthy())
    expect(api.getSaldosProveedores).toHaveBeenCalledTimes(2)
  })

  it('multi-local: arranca en Santa Teresa (ordenLocales) aunque venga segundo, y cambiar de local vuelve a leer', async () => {
    H.locales = [{ id: 'local-b', name: 'Aaa local ficticio', is_active: true }, { id: 'santa-teresa', name: 'Santa Teresa', is_active: true },
                 { id: 'local-z', name: 'Cerrado ficticio', is_active: false }]
    const { container } = render(<InvCuentaCorriente rol="owner" />)
    await abrir(container)
    expect(api.getSaldosProveedores).toHaveBeenLastCalledWith('santa-teresa')
    const sel = container.querySelector('[data-selector="local"]') as HTMLSelectElement
    expect([...sel.options].map(o => o.value)).toEqual(['local-b', 'santa-teresa'])   // inactivos fuera
    fireEvent.change(sel, { target: { value: 'local-b' } })
    await waitFor(() => expect(api.getSaldosProveedores).toHaveBeenLastCalledWith('local-b'))
  })
  it('un solo local: sin selector', async () => {
    const { container } = render(<InvCuentaCorriente rol="owner" />)
    await abrir(container)
    expect(container.querySelector('[data-selector="local"]')).toBeNull()
  })

  it('tocar una fila abre el estado de cuenta por mes con cada movimiento y su fecha; «← Proveedores» vuelve', async () => {
    const { container } = render(<InvCuentaCorriente rol="owner" />)
    await abrir(container)
    fireEvent.click(container.querySelector('[data-cuenta="sup-r"]')!)
    await waitFor(() => expect(container.querySelector('[data-bloque="movimientos"]')).toBeTruthy())
    expect(api.getEstadoDeCuenta).toHaveBeenCalledWith('sup-r', 'santa-teresa', 'CRC')
    expect(container.querySelector('[data-mes="2026-11-01"]')?.textContent).toMatch(/^noviembre 2026₡10\.000₡0₡12\.600₡0₡2\.600₡2\.600$/)
    const f1 = container.querySelector('[data-movimiento="f1"]')!
    expect(f1.textContent).toMatch(/^2026-11-03Factura …0000000001₡10\.000\+$/)
    expect(container.querySelector('[data-movimiento="p1"]')?.textContent).toMatch(/^2026-11-04Pago₡12\.600−$/)
    expect(container.textContent).not.toMatch(CLAVE_CRUDA)
    fireEvent.click(screen.getByText('← Proveedores'))
    expect(container.querySelector('[data-vista="lista"]')).toBeTruthy()
  })

  it('B-1 (D-11, prueba pendiente de la spec): el pago que sale por la fecha de la foto se avisa y su fila dice por qué no cuenta', async () => {
    const { container } = render(<InvCuentaCorriente rol="contador" />)
    await abrir(container)
    fireEvent.click(container.querySelector('[data-cuenta="sup-r"]')!)
    await waitFor(() => expect(container.querySelector('[data-bloque="movimientos"]')).toBeTruthy())
    const aviso = container.querySelector('[data-aviso="pago_factura_anterior_corte"]')
    expect(aviso?.textContent).toMatch(/1 pago no cuenta porque su foto dice que paga una factura de antes del corte \(1 Nov 2026\)/)
    const fila = container.querySelector('[data-movimiento="p-b1"]')!
    expect(fila.getAttribute('data-dentro')).toBe('no')
    expect(fila.textContent).toMatch(/No cuenta: según la foto, paga una factura de antes del corte/)
    expect(fila.textContent).toContain('₡4.000')   // el monto del pago se ve (tachado), no se suma
    // sin pagos por B-1, no hay aviso
    H.estado = { ...estadoB1(), avisos: { fe_reclasificadas: 0, pago_factura_anterior_corte: 0, fe_con_pago_anterior_corte: 0, credito_origen_no_aprobado: 0 } }
    fireEvent.click(screen.getByText('← Proveedores'))
    fireEvent.click(container.querySelector('[data-cuenta="sup-r"]')!)
    await waitFor(() => expect(container.querySelector('[data-bloque="movimientos"]')).toBeTruthy())
    expect(container.querySelector('[data-aviso="pago_factura_anterior_corte"]')).toBeNull()
  })

  it('error de red en el estado de cuenta: lo dice y «Reintentar» vuelve a leer', async () => {
    H.fallaEstado = 1
    const { container } = render(<InvCuentaCorriente rol="owner" />)
    await abrir(container)
    fireEvent.click(container.querySelector('[data-cuenta="sup-c"]')!)
    const err = await waitFor(() => { const e = container.querySelector('[data-bloque="error-estado"]'); expect(e).toBeTruthy(); return e as HTMLElement })
    expect(err.textContent).toMatch(/No se pudo leer el estado de cuenta/)
    fireEvent.click(within(err).getByText('Reintentar'))
    await waitFor(() => expect(container.querySelector('[data-bloque="movimientos"]')).toBeTruthy())
  })

  it('sin botones que muevan plata; el lugar de «créditos pedidos» (PR 5) existe vacío y oculto', async () => {
    const { container } = render(<InvCuentaCorriente rol="owner" />)
    await abrir(container)
    const botones = () => [...container.querySelectorAll('button')].map(b => (b.textContent ?? '').trim())
    for (const t of botones()) expect(['💰 Proveedores que nos deben▲', 'Reintentar']).toContain(t)
    const lugares = container.querySelectorAll('[data-lugar="creditos-pedidos"]')
    expect(lugares).toHaveLength(2)
    for (const l of lugares) { expect(l.hasAttribute('hidden')).toBe(true); expect(l.textContent).toBe('') }
    fireEvent.click(container.querySelector('[data-cuenta="sup-r"]')!)
    await waitFor(() => expect(container.querySelector('[data-bloque="movimientos"]')).toBeTruthy())
    for (const t of botones()) expect(['💰 Proveedores que nos deben▲', '← Proveedores', 'Reintentar']).toContain(t)
    expect(container.textContent).not.toMatch(/\b(Pagar|Aplicar|Cobrar|Descontar|Marcar pagado)\b/)
  })
})
