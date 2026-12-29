// @vitest-environment happy-dom
// Inventario → 🧮 Líneas y costos en el CELULAR (9-dic): el catálogo es una lista de tarjetas en celular (≤ 760 px) y la
// tabla en compu — se dibuja UNA de las dos (no ambas escondidas por CSS); los inactivos se esconden por defecto, con
// «Ver inactivos (N)» al final; «Proveedores que van solos a una cuenta de gasto» es una fila con «Olvidar» como enlace chico.
// El ancho se fija con window.matchMedia (happy-dom no aplica CSS). Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { Cola, CostoProducto, CuentaPl, GastoEmisor } from '../../shared/fe/costos'

const H = vi.hoisted(() => ({ cola: null as unknown, costos: [] as unknown[], avisos: [] as unknown[] }))
const api = vi.hoisted(() => ({
  // mig 229: sin la función en la base, «Aceptar las N» vuelve a ir en fila (lo que prueban estos casos)
  aceptarLote: vi.fn(async () => ({ ok: false, error: 'inv_lote_aceptar no está en esta base' })),
  deshacerLote: vi.fn(),
  LOTE_NO_DISPONIBLE: 'inv_lote_aceptar no está en esta base',
  sincronizarCompras: vi.fn(async () => ({ ok: true, data: { resultado: 'ok' } })),
  aplicarReglasFoto: vi.fn(async () => ({ ok: true, data: { lineas: 0 } })),   // 262
  getCola: vi.fn(async () => ({ ok: true, data: H.cola })),
  getCostos: vi.fn(async () => ({ ok: true, data: { hoy: '2026-11-30', productos: H.costos } })),
  getAvisosPrecio: vi.fn(async () => ({ ok: true, data: H.avisos })),
  resolverLinea: vi.fn(async () => ({ ok: true, data: { resultado: 'asociada' } })),
  crearProducto: vi.fn(async () => ({ ok: true, data: { resultado: 'creado', id: 'p-nuevo' } })),
  activarProducto: vi.fn(async () => ({ ok: true, data: {} })),
  descartarMovimiento: vi.fn(async () => ({ ok: true, data: { resultado: 'descartado' } })),
  costoManual: vi.fn(async () => ({ ok: true, data: {} })),
  confirmarFoto: vi.fn(async () => ({ ok: true, data: {} })),
  confirmarMovimiento: vi.fn(async () => ({ ok: true, data: {} })),
  avisoVisto: vi.fn(async () => ({ ok: true, data: {} })),
  getFacturasPorAsociar: vi.fn(async () => ({ ok: true, data: { facturas: [], reglas: [], reglasCuenta: [], sinFactura: 0 } })),
  registrarAsociarIgual: vi.fn(async () => ({ registrado: false })),
  reintentarAsociarIgual: vi.fn(),
}))
vi.mock('../../shared/api/invFrecuencia', () => ({ frecuenciasLeer: vi.fn(async () => ({ ok: true, data: null })), frecuenciaFijar: vi.fn() }))   // 332
vi.mock('../../shared/api/invCompartidos', () => ({ compartidosLeer: vi.fn(async () => ({ ok: true, data: [] })), compartirProducto: vi.fn() }))   // 304
const L = vi.hoisted(() => ({ sincronizarLlegadas: vi.fn(async () => ({ ok: true, data: { cambios: 0 } })) }))
vi.mock('../../shared/api/invLlegadas', () => L)
vi.mock('../../shared/api/invCompras', () => api)
vi.mock('../../shared/api/locales', () => ({ getLocalesCorreo: vi.fn(async () => [{ id: 'local-a', name: 'Local A' }]) }))

import InvLineasCostos from './InvLineasCostos'

const prod = (o: Partial<CostoProducto> & { id: string; nombre: string }): CostoProducto => ({
  location_id: 'local-a', unidad: 'ud', area: 'cocina', categoria: 'alimentos', cuenta_pl: 'alimentos', activo: true, costo_manual: null,
  ultimo: null, ultimo_fecha: null, ultimo_proveedor: null, promedio_90: null, compras_90: 0, cantidad_30d: 0, referencia: null,
  fuente: null, sin_precio: true, ...o,
})
const cola = (o: Partial<Cola> = {}): Cola => ({
  hoy: '2026-11-30', rol: 'owner',
  grupos: [{
    location_id: 'local-a', proveedor: '310100000901', emisor_nombre: 'Proveedor de prueba 1', llave: 'c|ABC-24|caja', codigo: 'ABC-24',
    cabys: '1234567890123', detalle: 'Producto A caja 24 Ud', unidad: 'caja', cantidad: 3, costo_linea: 24000, moneda: 'CRC', tipo_cambio: 1,
    lineas: 5, ultima_fecha: '2026-11-20', antecedentes: [], clase: null, unidad_fe: 'Unid',
  }],
  historico: [], fotos: [], a_confirmar: [], sin_cantidad: [], sin_fecha: [], costo_cero: [], servicios_producto: [], gastos_emisor: [],
  productos: [{ id: 'pA', location_id: 'local-a', nombre: 'Producto A', unidad: 'ud', area: 'cocina', categoria: 'alimentos', cuenta_pl: 'alimentos' }],
  cuentas: [{ id: 'alimentos', nombre: 'Alimentos', tipo: 'costo_ventas', finance_account_id: 'a5200' },
            { id: 'servicios', nombre: 'Servicios', tipo: 'gasto_operativo', finance_account_id: null }],
  ...o,
})
const ancho = (celular: boolean) => {
  window.matchMedia = vi.fn(() => ({ matches: celular, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as never
}
const tarjeta = (id: string) => document.querySelector(`[data-bloque="catalogo-tarjetas"] [data-producto="${id}"]`) as HTMLElement | null

beforeEach(() => {
  H.cola = cola()
  H.costos = [
    // el inactivo va PRIMERO a propósito: es lo que veía el dueño arriba de todo con «sin precio»
    prod({ id: 'pI', nombre: 'Producto inactivo X', activo: false }),
    prod({ id: 'pA', nombre: 'Producto A con un nombre bastante largo de proveedor', ultimo: 1100, referencia: 1043.243243, fuente: 'promedio_90',
      sin_precio: false, ultimo_fecha: '2026-11-27', ultimo_proveedor: 'Proveedor de prueba 1' }),
    prod({ id: 'pC', nombre: 'Producto C', unidad: 'botella', categoria: 'licores' }),
  ]
  H.avisos = []
  window.confirm = vi.fn(() => true)
})
afterEach(() => vi.clearAllMocks())

describe('Catálogo con costo de referencia — celular', () => {
  it('celular: tarjetas (sin tabla) con nombre, unidad · categoría, referencia y último en un renglón, proveedor y acciones abajo', async () => {
    ancho(true)
    render(<InvLineasCostos rol="owner" />)
    await screen.findByText('Producto C')
    expect(document.querySelector('[data-bloque="catalogo-tabla"]')).toBeNull()
    expect(document.querySelector('[data-bloque="catalogo-tarjetas"] table')).toBeNull()
    const a = tarjeta('pA') as HTMLElement
    expect(a).toBeTruthy()
    expect(a.tagName).not.toBe('TR')
    expect(a.textContent).toContain('Producto A con un nombre bastante largo de proveedor')
    expect(a.textContent).toContain('unidad · Alimentos')
    const renglon = a.querySelector('[data-renglon="costos"]') as HTMLElement
    expect(renglon.textContent).toContain('₡1.043,24')
    expect(renglon.textContent).toContain('Último ₡1.100')
    expect(a.textContent).toContain('Proveedor: Proveedor de prueba 1')
    // «Costo a mano» y «Desactivar» dentro de la tarjeta, después de los costos
    const caja = within(a).getByLabelText('Costo a mano de Producto A con un nombre bastante largo de proveedor')
    expect(renglon.compareDocumentPosition(caja) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(a).getByText('Desactivar')).toBeTruthy()
    // «sin precio» se sigue viendo como tal en la tarjeta (nunca ₡0)
    const c = tarjeta('pC') as HTMLElement
    expect(within(c).getByText('sin precio')).toBeTruthy()
    expect(c.textContent).toContain('botella · Licores')
    expect(c.textContent).not.toMatch(/₡0(?![\d.,])/)
    // el costo a mano funciona desde la tarjeta, y cada cuadro existe una sola vez
    expect(screen.getAllByLabelText('Costo a mano de Producto C')).toHaveLength(1)
    fireEvent.change(within(c).getByLabelText('Costo a mano de Producto C'), { target: { value: '12500' } })
    fireEvent.click(within(c).getByText('Guardar'))
    await waitFor(() => expect(api.costoManual).toHaveBeenCalledWith('pC', 12500))
  })

  it('celular, manager: la tarjeta no ofrece costo a mano', async () => {
    ancho(true)
    render(<InvLineasCostos rol="manager" />)
    await screen.findByText('Producto C')
    expect(tarjeta('pC')?.querySelector('[data-celda="costo-a-mano"]')).toBeNull()
    expect(screen.queryByLabelText(/Costo a mano de/)).toBeNull()
  })

  it('compu: queda la tabla, sin tarjetas', async () => {
    ancho(false)
    render(<InvLineasCostos rol="owner" />)
    await screen.findByText('Producto C')
    expect(document.querySelector('[data-bloque="catalogo-tarjetas"]')).toBeNull()
    const tabla = document.querySelector('[data-bloque="catalogo-tabla"]') as HTMLElement
    expect(tabla.tagName).toBe('TABLE')
    expect([...tabla.querySelectorAll('th')].map(th => th.textContent)).toEqual(
      ['Producto', 'Unidad', 'Categoría', 'Referencia', 'Último', 'Proveedor', 'Costo a mano', ''])
    expect(tabla.querySelector('[data-producto="pA"]')?.tagName).toBe('TR')
  })

  for (const celular of [true, false]) {
    it(`${celular ? 'celular' : 'compu'}: los inactivos no se ven por defecto; «Ver inactivos (N)» al final los muestra después de los activos`, async () => {
      ancho(celular)
      render(<InvLineasCostos rol="owner" />)
      await screen.findByText('Producto C')
      expect(screen.queryByText(/Producto inactivo X/)).toBeNull()
      expect(document.querySelector('[data-producto="pI"]')).toBeNull()
      const interruptor = screen.getByRole('switch', { name: 'Ver inactivos (1)' })
      expect(interruptor.getAttribute('aria-checked')).toBe('false')
      // al final: después del último artículo activo
      const ultimoActivo = document.querySelector('[data-producto="pC"]') as HTMLElement
      expect(ultimoActivo.compareDocumentPosition(interruptor) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      fireEvent.click(interruptor)
      const inactivo = document.querySelector('[data-producto="pI"]') as HTMLElement
      expect(inactivo.textContent).toContain('(inactivo)')
      expect(ultimoActivo.compareDocumentPosition(inactivo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(screen.getByRole('switch', { name: 'Ocultar inactivos (1)' }).getAttribute('aria-checked')).toBe('true')
      fireEvent.click(within(inactivo).getByText('Activar'))
      await waitFor(() => expect(api.activarProducto).toHaveBeenCalledWith('pI', true))
    })
  }

  it('sin inactivos no aparece el interruptor', async () => {
    ancho(true)
    H.costos = (H.costos as CostoProducto[]).filter(p => p.activo)
    render(<InvLineasCostos rol="owner" />)
    await screen.findByText('Producto C')
    expect(screen.queryByRole('switch')).toBeNull()
  })
})

describe('Proveedores que van solos a una cuenta de gasto — fila prolija', () => {
  const cuentas: CuentaPl[] = [{ id: 'mantenimiento', nombre: 'Mantenimiento', tipo: 'gasto_operativo', finance_account_id: null }]
  const g: GastoEmisor = { decision_id: 'dec-9', location_id: 'local-a', proveedor: '310100000901', emisor_nombre: 'Proveedor de prueba 1',
    cuenta: 'mantenimiento', decidido_en: null, rol: 'owner', reglas_producto: 0, pase_id: null }

  it('«nombre → cuenta» y «Olvidar» en la MISMA fila; «Olvidar» es un enlace chico, no el botón grande', async () => {
    const { RecordadosGasto } = await import('./InvGastoFactura')
    const onOlvidar = vi.fn(async () => null)
    render(<RecordadosGasto gastos={[g]} cuentas={cuentas} local={() => ''} puedeOlvidar onOlvidar={onOlvidar} />)
    const fila = document.querySelector('[data-decision="dec-9"] [data-fila="recordado"]') as HTMLElement
    expect(fila.textContent).toContain('Proveedor de prueba 1 → Mantenimiento')
    const olvidar = within(fila).getByRole('button', { name: 'Olvidar' })
    expect(olvidar.className).not.toContain('tips-btn')
    expect(olvidar.style.textDecoration).toBe('underline')
    expect(fila.style.display).toBe('flex')
    expect(fila.style.justifyContent).toBe('space-between')
    // el motivo se abre debajo de la fila, no adentro
    fireEvent.click(olvidar)
    const motivo = screen.getByLabelText('Motivo para olvidar')
    expect(fila.contains(motivo)).toBe(false)
    expect(within(fila).queryByRole('button', { name: 'Olvidar' })).toBeNull()
    fireEvent.change(motivo, { target: { value: 'era una compra suelta' } })
    fireEvent.click(screen.getByText('Olvidar el proveedor'))
    await waitFor(() => expect(onOlvidar).toHaveBeenCalledWith('dec-9', 'era una compra suelta'))
  })

  it('el manager ve la fila sin «Olvidar»', async () => {
    const { RecordadosGasto } = await import('./InvGastoFactura')
    render(<RecordadosGasto gastos={[g]} cuentas={cuentas} local={() => ''} puedeOlvidar={false} onOlvidar={vi.fn()} />)
    expect(document.querySelector('[data-fila="recordado"]')?.textContent).toContain('Proveedor de prueba 1 → Mantenimiento')
    expect(screen.queryByText('Olvidar')).toBeNull()
  })
})
