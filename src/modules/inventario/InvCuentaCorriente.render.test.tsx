// @vitest-environment happy-dom
// Inventario → 🔗 Cruce de compras → «Proveedores que nos deben» (PR 2 de SPEC-cuenta-corriente-proveedores; mig 235).
// Owner y contador ven la entrada y la pantalla; manager, cajero y el resto no ven nada (ni se llama a la base). Textos
// sin claves crudas, «Caja ya tiene anotado» con su rótulo, estados vacío y error de red, multi-local, B-1 y sin botones
// que muevan plata. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const H = vi.hoisted(() => ({ saldos: null as unknown, estado: null as unknown, falla: 0, fallaEstado: 0, servicios: null as unknown, fallaServicios: 0, porProveedor: {} as Record<string, unknown>,
  locales: [] as { id: string; name: string; is_active: boolean }[], montosCaja: {} as Record<string, { usd: number; crc: number }> }))
const api = vi.hoisted(() => ({
  getSaldosProveedores: vi.fn(async (...args: unknown[]) => {
    void args
    if (H.falla > 0) { H.falla--; return { ok: false, error: 'No se pudieron leer los saldos de proveedores. Revisá la conexión y tocá «Reintentar».' } }
    return { ok: true, data: H.saldos }
  }),
  getServicios: vi.fn(async (...args: unknown[]) => {
    void args
    if (H.fallaServicios > 0) { H.fallaServicios--; return { ok: false, error: 'No se pudieron leer los servicios. Revisá la conexión y tocá «Reintentar».' } }
    return { ok: true, data: H.servicios }
  }),
  getEstadoDeCuenta: vi.fn(async (...args: unknown[]) => {
    void args
    if (H.fallaEstado > 0) { H.fallaEstado--; return { ok: false, error: 'No se pudo leer el estado de cuenta. Revisá la conexión y tocá «Reintentar».' } }
    // (ronda 2) cada servicio con su estado de cuenta, si el caso lo trae; si no, el de siempre
    return { ok: true, data: H.porProveedor[String(args[0])] ?? H.estado }
  }),
  getMontosCaja: vi.fn(async (ids: string[]) => Object.fromEntries(ids.filter(i => H.montosCaja[i]).map(i => [i, H.montosCaja[i]]))),
}))
vi.mock('../../shared/api/cuentaCorriente', () => api)
vi.mock('../../shared/api/locales', () => ({ getLocalesCorreo: vi.fn(async () => H.locales) }))

import InvCuentaCorriente from './InvCuentaCorriente'
import { parsearEstadoDeCuenta, parsearSaldos, parsearServicios, type Servicios } from '../../shared/fe/cuentaCorriente'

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
  sin_cuenta: [{ motivo: 'sin_cedula', cuentas: 4, pagos: 9, monto: 99999 }, { motivo: 'servicio_banco', cuentas: 2, pagos: 0, monto: 0 }],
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

// (276, fase 2) servicios ficticios: uno de cada estado de §4, un marcado sin cuenta, uno por banco sin marca
const servicios = (o: Partial<Servicios> = {}): Servicios => ({
  ...parsearServicios({
    corte: '2026-11-01T06:00:00+00:00', hoy: '2026-12-17',
    marcados: [
      { supplier_id: 'srv-v', proveedor: 'Servicio ficticio V', location_id: 'santa-teresa', moneda: 'CRC', estado_servicio: 'vencido', estado: 'le_debemos',
        debe: 20000, pagado: 0, exceso: -20000, neto: -20000, firme: -20000, motivos: [], marcado_hoy: true, arranque: '2026-12-01',
        facturas: [{ clase: 'FE', monto: 8000, par: { estado: 'vencida', vence: '2026-12-12', dias_vencida: 5, revisar: false, aviso: null } },
                   { clase: 'FE', monto: 7000, par: { estado: 'por_pagar', vence: '2026-12-20', revisar: true, aviso: null } },
                   { clase: 'FE', monto: 5000, par: { estado: 'sin_pago' } }] },
      { supplier_id: 'srv-s', proveedor: 'Servicio ficticio S', location_id: 'santa-teresa', moneda: 'CRC', estado_servicio: 'factura_sin_pago', estado: 'le_debemos',
        debe: 12000, pagado: 0, exceso: -12000, neto: -12000, firme: -12000, motivos: [], marcado_hoy: false, arranque: '2026-12-02',
        facturas: [{ clase: 'FE', monto: 12000, par: { estado: 'sin_pago' } }] },
      { supplier_id: 'srv-p', proveedor: 'Servicio ficticio P', location_id: 'santa-teresa', moneda: 'CRC', estado_servicio: 'por_pagar', estado: 'le_debemos',
        debe: 10000, pagado: 0, exceso: -10000, neto: -10000, firme: -10000, motivos: [], marcado_hoy: true, arranque: '2026-12-01',
        facturas: [{ clase: 'FE', monto: 10000, par: { estado: 'por_pagar', monto: 10000, vence: '2027-01-05' } }] },
      { supplier_id: 'srv-a', proveedor: 'Servicio ficticio A', location_id: 'santa-teresa', moneda: 'USD', estado_servicio: 'al_dia', estado: 'al_dia',
        debe: 50, pagado: 50, exceso: 0, neto: 0, firme: 0, motivos: [], marcado_hoy: true, arranque: '2026-12-03',
        facturas: [{ clase: 'FE', monto: 50, par: { estado: 'pagada', monto: 50, pagado_en: '2026-12-10T15:00:00+00:00' } }] },
    ],
    por_banco_sin_marca: [{ location_id: 'santa-teresa', emisor: 'Emisor ficticio B', supplier_id: null, proveedor: null, fe_desde_corte: 2, ultima_fe: null }],
  }),
  sin_cuenta: [{ supplier_id: 'srv-n', proveedor: 'Servicio ficticio N', arranque: '2026-12-10', marcado_hoy: true, sin_cedula: false }],
  ...o,
})
const estadoServicio = () => parsearEstadoDeCuenta({
  supplier_id: 'srv-v', proveedor: 'Servicio ficticio V', location_id: 'santa-teresa', moneda: 'CRC', corte: '2026-11-01T06:00:00+00:00',
  es_servicio: true, arranque: '2026-12-01',
  cuenta: { supplier_id: 'srv-v', location_id: 'santa-teresa', moneda: 'CRC', estado: 'le_debemos', debe: 20000, pagado: 0, exceso: -20000,
            nc_firme: 0, nc_duda: 0, neto: -20000, firme: -20000, n_nc_firme: 0, motivos: [], dudas: [], es_servicio: true, estado_servicio: 'vencido' },
  caja_anotado: 0,
  meses: [{ mes: '2026-12-01', facturado: 20000, devoluciones: 0, nc_firme: 0, nc_duda: 0, pagado: 0, saldo_mes: -20000, exceso: -20000, neto: -20000, firme: -20000 }],
  movimientos: [
    { hecho: 'fe', id: 'fe-vieja', clase: 'FE', lado: 'debe', monto: 0, monto_hecho: 9000, fecha: '2026-11-20T15:00:00+00:00', dentro: false,
      motivo: 'anterior_a_la_marca', ref: '…0000000009', extra: { par: { estado: 'sin_pago' } } },   // así la manda la 276 (staging 17-dic)
    { hecho: 'fe', id: 'fe-venc', clase: 'FE', lado: 'debe', monto: 8000, monto_hecho: 8000, fecha: '2026-12-02T15:00:00+00:00', dentro: true,
      ref: '…0000000010', extra: { par: { estado: 'vencida', vence: '2026-12-12', dias_vencida: 5, revisar: false, aviso: null } } },
    { hecho: 'fe', id: 'fe-porp', clase: 'FE', lado: 'debe', monto: 7000, monto_hecho: 7000, fecha: '2026-12-10T15:00:00+00:00', dentro: true,
      ref: '…0000000011', extra: { par: { estado: 'por_pagar', vence: '2026-12-20', revisar: true, aviso: null } } },
    { hecho: 'fe', id: 'fe-sin', clase: 'FE', lado: 'debe', monto: 5000, monto_hecho: 5000, fecha: '2026-12-11T15:00:00+00:00', dentro: true,
      ref: '…0000000012', extra: { par: { estado: 'sin_pago' } } },
  ],
  avisos: { fe_reclasificadas: 0, anterior_a_la_marca: 1, pago_factura_anterior_corte: 0, fe_con_pago_anterior_corte: 0, credito_origen_no_aprobado: 0 },
})

const abrir = async (c: HTMLElement) => {
  fireEvent.click(c.querySelector('[data-entrada="cuenta-corriente"]')!)
  await waitFor(() => expect(c.querySelector('[data-vista="lista"], [data-bloque="error-cuenta"], [data-bloque="vacio"]')).toBeTruthy())
}

beforeEach(() => {
  H.saldos = saldos(); H.estado = estadoB1(); H.falla = 0; H.fallaEstado = 0; H.servicios = servicios(); H.fallaServicios = 0; H.porProveedor = {}; H.montosCaja = {}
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
    expect(api.getServicios).not.toHaveBeenCalled()
    for (const rol of ['owner', 'contador']) {
      const { container, unmount } = render(<InvCuentaCorriente rol={rol} />)
      expect(container.querySelector('[data-entrada="cuenta-corriente"]')?.textContent, rol).toContain('Proveedores que nos deben')
      await abrir(container)
      expect(within(container).getByText('Confiables')).toBeTruthy()
      unmount()
    }
    expect(api.getSaldosProveedores).toHaveBeenCalledTimes(2)
    expect(api.getServicios).toHaveBeenCalledTimes(2)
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
    // ronda 3: no contradice la sección «Servicios» (ahí se los controla marcándolos)
    expect(container.querySelector('[data-sin-cuenta="servicio_banco"]')?.textContent)
      .toBe('Servicios que se pagan por banco: 2. Se pagan fuera de Caja: están en «Servicios», arriba. Para controlarlos, marcá el proveedor.')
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
    H.servicios = servicios({ marcados: [] })   // las filas de servicios también leen estados de cuenta: acá no hay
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

  // ── (276, fase 2) Servicios ───────────────────────────────────────────────────────────────────────────────────
  it('servicios (§3.1): título, contadores en orden, una fila por servicio con los textos de la spec, marcados sin cuenta y por banco sin marca', async () => {
    for (const rol of ['owner', 'contador']) {
      const { container, unmount } = render(<InvCuentaCorriente rol={rol} />)
      await abrir(container)
      const sec = container.querySelector('[data-bloque="servicios"]')!
      expect(sec, rol).toBeTruthy()
      expect(sec.querySelector('.vt-sl')?.textContent).toBe('Servicios (agua, internet, alquileres)')
      expect([...sec.querySelectorAll('.vt-kpi-label')].map(e => e.textContent)).toEqual(['Al día', 'Por pagar', 'Vencidos', 'Facturas sin pago'])
      expect([...sec.querySelectorAll('.vt-kpi-val')].map(e => e.textContent)).toEqual(['1', '1', '1', '1'])
      const fila = (id: string) => sec.querySelector(`[data-servicio="${id}"] [data-fila-texto]`) as HTMLElement
      await waitFor(() => expect(fila('srv-v').textContent).toBe('Servicio ficticio V · vencida hace 5 días · ₡8.000'))
      expect(fila('srv-v').style.color).toBe('var(--c-laca)')   // en rojo
      await waitFor(() => expect(fila('srv-p').textContent).toBe('Servicio ficticio P · por pagar ₡10.000 · vence el 05-01'))
      await waitFor(() => expect(fila('srv-s').textContent)
        .toBe('Servicio ficticio S · 1 factura sin pago en la app (₡12.000). Si ya se pagó por banco, cargá el pago en Caja.'))
      await waitFor(() => expect(fila('srv-a').textContent).toBe('Servicio ficticio A · al día · última factura pagada el 10-12'))
      expect(sec.querySelector('[data-servicio="srv-s"]')?.textContent).toMatch(/Ya no está marcado: sus facturas nuevas no generan pendiente/)
      // hallazgo 2: marcado sin cuenta
      expect(sec.querySelector('[data-servicio-sin-cuenta="srv-n"]')?.textContent)
        .toBe('Servicio ficticio N · marcado desde el 10-12 · todavía no hay facturas desde la marca en este local.')
      expect(sec.querySelector('[data-servicio-banco]')?.textContent)
        .toBe('Emisor ficticio B · se paga por banco, fuera de la app · 2 facturas desde noviembre. Primero hay que darlo de alta como proveedor.')
      expect(container.textContent).not.toMatch(CLAVE_CRUDA)
      expect(container.textContent).not.toMatch(/\b(factura_sin_pago|por_pagar|al_dia|sin_pago|pagada_mano|anterior_a_la_marca)\b/)
      // 286 (consulta por fila, PASE-277): los montos salen de cc_servicios; no se lee el estado de cuenta de cada servicio
      expect(api.getEstadoDeCuenta).not.toHaveBeenCalled()
      unmount()
    }
  })

  it('servicios: si la base no trae las facturas (antes de la 286), la fila dice solo el estado, sin inventar montos ni leer más', async () => {
    H.servicios = { ...servicios(), marcados: servicios().marcados.map(m => ({ ...m, resumen: null })) }
    const { container } = render(<InvCuentaCorriente rol="owner" />)
    await abrir(container)
    const t = (id: string) => container.querySelector(`[data-servicio="${id}"] [data-fila-texto]`)?.textContent
    await waitFor(() => expect(t('srv-p')).toBe('Servicio ficticio P · por pagar'))
    expect(t('srv-v')).toBe('Servicio ficticio V · vencida')
    expect(t('srv-a')).toBe('Servicio ficticio A · al día')
    expect(api.getEstadoDeCuenta).not.toHaveBeenCalled()
  })

  it('servicios: si su lectura falla, la lista de saldos se ve igual y la sección dice el error con «Reintentar»', async () => {
    H.fallaServicios = 1
    const { container } = render(<InvCuentaCorriente rol="owner" />)
    await abrir(container)
    expect(container.querySelector('[data-contador="confiables"]')).toBeTruthy()
    const err = container.querySelector('[data-bloque="error-servicios"]')!
    expect(err.textContent).toMatch(/No se pudieron leer los servicios/)
    expect(container.querySelector('[data-bloque="servicios"]')).toBeNull()
    fireEvent.click(within(err as HTMLElement).getByText('Reintentar'))
    await waitFor(() => expect(container.querySelector('[data-bloque="servicios"]')).toBeTruthy())
  })

  it('servicios vacío: lo dice, sin contadores en rojo', async () => {
    H.servicios = servicios({ marcados: [], sin_cuenta: [], por_banco_sin_marca: [] })
    const { container } = render(<InvCuentaCorriente rol="owner" />)
    await abrir(container)
    expect(container.querySelector('[data-bloque="servicios-vacio"]')?.textContent).toBe('No hay servicios marcados.')
    expect(container.querySelector('[data-bloque="servicios"] .vt-kpi.red')).toBeNull()
  })

  it('estado de cuenta de un servicio: columna «En Caja» con los textos de §2.5, lo anterior a la marca en gris y su aviso', async () => {
    H.estado = estadoServicio()
    const { container } = render(<InvCuentaCorriente rol="contador" />)
    await abrir(container)
    fireEvent.click(container.querySelector('[data-servicio="srv-v"]')!)
    await waitFor(() => expect(container.querySelector('[data-bloque="movimientos"]')).toBeTruthy())
    expect(api.getEstadoDeCuenta).toHaveBeenCalledWith('srv-v', 'santa-teresa', 'CRC')
    expect([...container.querySelectorAll('[data-bloque="movimientos"] th')].map(t => t.textContent)).toContain('En Caja')
    expect(container.querySelector('[data-bloque="servicio-cabecera"]')?.textContent)
      .toMatch(/^Servicio · su cuenta arranca el 1 Dic 2026 \(primera marca\)\.⏰ Vencido/)
    const vieja = container.querySelector('[data-movimiento="fe-vieja"]') as HTMLElement
    expect(vieja.getAttribute('data-dentro')).toBe('no')
    expect(vieja.style.color).toBe('var(--c-gris)')
    expect(vieja.textContent).toContain('Anterior a la marca: no se cuenta')
    expect(vieja.textContent).not.toContain('No cuenta en este saldo')
    expect(vieja.querySelector('[data-en-caja]')).toBeNull()   // no dice «Sin pago en la app»: ya dice por qué no cuenta
    expect(container.querySelector('[data-aviso="anterior_a_la_marca"]')?.textContent)
      .toMatch(/1 factura o pago es anterior a la marca «genera su pendiente» \(1 Dic 2026\): se ve en gris y no se cuenta/)
    expect(container.querySelector('[data-movimiento="fe-venc"] [data-en-caja]')?.textContent).toBe('Vencida hace 5 días')
    expect(container.querySelector('[data-movimiento="fe-porp"] [data-en-caja]')?.textContent)
      .toBe('Por pagar · vence 20-12⚠ REVISAR · Revisar antes de pagar: llegó una nota de crédito')
    expect(container.querySelector('[data-movimiento="fe-sin"] [data-en-caja]')?.textContent).toBe('Sin pago en la app')
    expect(container.textContent).not.toMatch(CLAVE_CRUDA)
  })

  it('estado de cuenta que no es de servicio: sin columna «En Caja» ni cabecera de servicio (igual que antes)', async () => {
    const { container } = render(<InvCuentaCorriente rol="owner" />)
    await abrir(container)
    fireEvent.click(container.querySelector('[data-cuenta="sup-r"]')!)
    await waitFor(() => expect(container.querySelector('[data-bloque="movimientos"]')).toBeTruthy())
    expect([...container.querySelectorAll('[data-bloque="movimientos"] th')].map(t => t.textContent)).not.toContain('En Caja')
    expect(container.querySelector('[data-bloque="servicio-cabecera"]')).toBeNull()
  })

  it('§3.2: el enlace de la ficha (?cc=servicios) abre la entrada solo y muestra la sección; sin el parámetro, cerrada y sin leer', async () => {
    window.history.pushState({}, '', '/inventario?vista=cruce&cc=servicios')
    try {
      const { container } = render(<InvCuentaCorriente rol="owner" />)
      await waitFor(() => expect(container.querySelector('[data-bloque="servicios"]')).toBeTruthy())
      expect(container.querySelector('[data-entrada="cuenta-corriente"]')?.getAttribute('aria-expanded')).toBe('true')
    } finally { window.history.pushState({}, '', '/') }
    cleanup(); vi.clearAllMocks()
    const { container } = render(<InvCuentaCorriente rol="owner" />)
    expect(container.querySelector('[data-entrada="cuenta-corriente"]')?.getAttribute('aria-expanded')).toBe('false')
    expect(api.getSaldosProveedores).not.toHaveBeenCalled()
  })

  it('hallazgo 435: en la cuenta en dólares, un pago que no cuenta muestra sus dólares (nunca «$0» ni colones con «$»)', async () => {
    const cuentaUsd = { supplier_id: 'sup-u', proveedor: 'Proveedor ficticio U', location_id: 'santa-teresa', moneda: 'USD', estado: 'a_revisar', saldo: 50,
      debe: 100, pagado: 150, exceso: 50, nc_firme: 0, nc_duda: 0, neto: 50, firme: 0, n_nc_firme: 0, motivos: ['pago_de_mas'], caja_anotado: 0 }
    H.saldos = saldos({ cuentas: [cuentaUsd] })
    H.porProveedor['sup-u'] = parsearEstadoDeCuenta({
      supplier_id: 'sup-u', proveedor: 'Proveedor ficticio U', location_id: 'santa-teresa', moneda: 'USD', corte: '2026-11-01T06:00:00+00:00',
      cuenta: { ...cuentaUsd, dudas: [] }, caja_anotado: 0, meses: [],
      movimientos: [
        { hecho: 'pago', id: 'u-dentro', clase: 'pago', lado: 'haber', monto: 150, monto_hecho: 0, fecha: '2026-11-04T15:00:00+00:00', dentro: true, extra: {} },
        // dólares puros (amount_crc = 0) que no cuentan: antes «$0»
        { hecho: 'pago', id: 'u-puro', clase: 'pago', lado: 'haber', monto: 0, monto_hecho: 0, fecha: '2026-11-05T15:00:00+00:00', dentro: false, motivo: 'no_aprobado', extra: {} },
        // en dólares con su equivalente en colones guardado: antes los colones con «$»
        { hecho: 'pago', id: 'u-tc', clase: 'pago', lado: 'haber', monto: 0, monto_hecho: 26000, fecha: '2026-11-06T15:00:00+00:00', dentro: false, motivo: 'no_aprobado', extra: {} },
        // la lectura de Caja no trajo este: se ven sus colones con «₡», no «$»
        { hecho: 'pago', id: 'u-sin', clase: 'pago', lado: 'haber', monto: 0, monto_hecho: 13000, fecha: '2026-11-07T15:00:00+00:00', dentro: false, motivo: 'no_aprobado', extra: {} },
      ],
      avisos: { fe_reclasificadas: 0, pago_factura_anterior_corte: 0, fe_con_pago_anterior_corte: 0, credito_origen_no_aprobado: 0 },
    })
    H.montosCaja = { 'u-puro': { usd: 40, crc: 0 }, 'u-tc': { usd: 50, crc: 26000 } }
    const { container } = render(<InvCuentaCorriente rol="owner" />)
    await abrir(container)
    fireEvent.click(container.querySelector('[data-cuenta="sup-u"]')!)
    await waitFor(() => expect(container.querySelector('[data-movimiento="u-puro"]')?.textContent).toContain('$ 40,00'))
    expect(api.getMontosCaja).toHaveBeenCalledWith(['u-puro', 'u-tc', 'u-sin'])
    const txt = (id: string) => container.querySelector(`[data-movimiento="${id}"]`)!.textContent!
    expect(txt('u-dentro')).toContain('$ 150,00')
    expect(txt('u-puro')).not.toMatch(/\$ ?0[,.]/)
    expect(txt('u-tc')).toContain('$ 50,00')
    expect(txt('u-tc')).toContain('(₡26.000)')
    expect(txt('u-tc')).not.toMatch(/\$ ?26/)
    expect(txt('u-sin')).toContain('₡13.000')
    expect(txt('u-sin')).not.toMatch(/\$ ?13/)
  })
  it('hallazgo 435: en la cuenta en colones no se lee Caja aparte', async () => {
    const { container } = render(<InvCuentaCorriente rol="owner" />)
    await abrir(container)
    fireEvent.click(container.querySelector('[data-cuenta="sup-r"]')!)
    await waitFor(() => expect(container.querySelector('[data-bloque="movimientos"]')).toBeTruthy())
    expect(api.getMontosCaja).not.toHaveBeenCalled()
  })
})
