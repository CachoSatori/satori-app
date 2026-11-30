// @vitest-environment happy-dom
// Inventario → 🧮 Líneas y costos (compras F3-mín, mig 208): qué ve y qué puede hacer cada rol. «Sin precio» se ve
// como tal (nunca ₡0); la vista previa del factor sale antes de aceptar; un factor ilegible no llega a la base; el costo
// a mano solo para owner y contador; los avisos de precio vienen ordenados por plata y el texto se COPIA (no se envía).
// Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { AvisoPrecio, Cola, CostoProducto } from '../../shared/fe/costos'

const H = vi.hoisted(() => ({ cola: null as unknown, costos: [] as unknown[], avisos: [] as unknown[] }))
const api = vi.hoisted(() => ({
  sincronizarCompras: vi.fn(async () => ({ ok: true, data: { resultado: 'ok' } })),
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
}))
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
    lineas: 5, ultima_fecha: '2026-11-20', antecedentes: [],
  }],
  fotos: [], a_confirmar: [], sin_cantidad: [],
  productos: [{ id: 'pA', location_id: 'local-a', nombre: 'Producto A', unidad: 'ud', area: 'cocina', categoria: 'alimentos', cuenta_pl: 'alimentos' }],
  cuentas: [{ id: 'alimentos', nombre: 'Alimentos', tipo: 'costo_ventas', finance_account_id: 'a5200' },
            { id: 'servicios', nombre: 'Servicios', tipo: 'gasto_operativo', finance_account_id: null }],
  ...o,
})
const aviso = (o: Partial<AvisoPrecio> & { movimiento_id: string }): AvisoPrecio => ({
  location_id: 'local-a', producto_id: 'pA', producto: 'Producto A', unidad: 'ud', proveedor: '310100000901',
  proveedor_nombre: 'Proveedor de prueba 1', fecha: '2026-11-20', antes: 1000, despues: 1100, pct: 10, sentido: 'suba', cantidad_30d: 82,
  impacto_mensual: 8200, ...o,
})

beforeEach(() => {
  H.cola = cola()
  H.costos = [
    prod({ id: 'pA', nombre: 'Producto A', ultimo: 1100, promedio_90: 1043.243243, referencia: 1043.243243, fuente: 'promedio_90', sin_precio: false, ultimo_fecha: '2026-11-27' }),
    prod({ id: 'pC', nombre: 'Producto C', unidad: 'botella', categoria: 'licores' }),
  ]
  H.avisos = [aviso({ movimiento_id: 'm1' }), aviso({ movimiento_id: 'm2', producto: 'Producto B', unidad: 'g', antes: 1, despues: 0.9, pct: -10, sentido: 'baja', impacto_mensual: -300 })]
  window.confirm = vi.fn(() => true)
})
afterEach(() => vi.clearAllMocks())

describe('InvLineasCostos', () => {
  it('al abrir aplica lo aprendido (sincroniza) y muestra «sin precio» — nunca ₡0 — con la lista aparte', async () => {
    render(<InvLineasCostos rol="manager" />)
    const filaC = (await screen.findByText('Producto C')).closest('tr') as HTMLElement
    expect(api.sincronizarCompras).toHaveBeenCalledTimes(1)
    expect(within(filaC).getByText('sin precio')).toBeTruthy()
    expect(filaC.textContent).not.toMatch(/₡0(?![\d.,])/)
    expect(document.querySelector('[data-bloque="sin-precio"]')?.textContent).toContain('Producto C')
    const filaA = screen.getByText('Producto A', { selector: 'td' }).closest('tr') as HTMLElement
    expect(filaA.textContent).toContain('₡1.043,24')
    expect(filaA.textContent).toContain('promedio 90 d')
    expect(filaA.textContent).toContain('₡1.100')
  })

  it('manager: ve costos de su local pero NO el costo a mano; contador sí', async () => {
    const { unmount } = render(<InvLineasCostos rol="manager" />)
    await screen.findByText('Producto C')
    expect(screen.queryByLabelText(/Costo a mano de/)).toBeNull()
    unmount()
    render(<InvLineasCostos rol="contador" />)
    fireEvent.change(await screen.findByLabelText('Costo a mano de Producto C'), { target: { value: '12500' } })
    fireEvent.click(within(screen.getByLabelText('Costo a mano de Producto C').closest('td') as HTMLElement).getByText('Guardar'))
    await waitFor(() => expect(api.costoManual).toHaveBeenCalledWith('pC', 12500))
  })

  it('costo a mano ilegible o cero: aviso que nombra el cuadro y no se guarda (R35)', async () => {
    render(<InvLineasCostos rol="owner" />)
    const caja = await screen.findByLabelText('Costo a mano de Producto C')
    fireEvent.change(caja, { target: { value: '12x' } })
    expect(screen.getByText(/«Costo de Producto C»: lo escrito no es un número/)).toBeTruthy()
    const btn = within(caja.closest('td') as HTMLElement).getByText('Guardar') as HTMLButtonElement
    expect(btn.disabled).toBe(true)
    fireEvent.change(caja, { target: { value: '0' } })
    expect((within(caja.closest('td') as HTMLElement).getByText('Guardar') as HTMLButtonElement).disabled).toBe(true)
    expect(api.costoManual).not.toHaveBeenCalled()
  })

  it('asociar: vista previa del factor ANTES de aceptar (1 caja = 24 ud a ₡1.000) y la base recibe la llave y el factor', async () => {
    render(<InvLineasCostos rol="manager" />)
    fireEvent.change(await screen.findByLabelText('Destino de Producto A caja 24 Ud'), { target: { value: 'producto' } })
    fireEvent.change(screen.getByLabelText('Producto para Producto A caja 24 Ud'), { target: { value: 'pA' } })
    fireEvent.change(screen.getByLabelText('Factor de Producto A caja 24 Ud'), { target: { value: '24' } })
    const prev = document.querySelector('[data-bloque="vista-previa"]') as HTMLElement
    expect(prev.textContent).toContain('1 «caja» = 24 unidad a ₡1.000,00 c/u')
    expect(prev.textContent).not.toContain('a confirmar')
    fireEvent.click(screen.getByText('Asociar'))
    await waitFor(() => expect(api.resolverLinea).toHaveBeenCalledWith(
      { local: 'local-a', proveedor: '310100000901', codigo: 'ABC-24', cabys: '1234567890123', detalle: 'Producto A caja 24 Ud', unidad: 'caja' },
      'producto', 'pA', 24, null))
  })

  it('factor que se aleja más de 3× del último: la vista previa avisa que va a quedar «a confirmar»', async () => {
    render(<InvLineasCostos rol="owner" />)
    fireEvent.change(await screen.findByLabelText('Destino de Producto A caja 24 Ud'), { target: { value: 'producto' } })
    fireEvent.change(screen.getByLabelText('Producto para Producto A caja 24 Ud'), { target: { value: 'pA' } })
    fireEvent.change(screen.getByLabelText('Factor de Producto A caja 24 Ud'), { target: { value: '1' } })
    expect(document.querySelector('[data-bloque="vista-previa"]')?.textContent).toMatch(/se aleja más de 3 veces del último \(₡1\.100,00\): va a quedar «a confirmar»/)
  })

  it('factor ilegible o cero: aviso y el botón no llama a la base', async () => {
    render(<InvLineasCostos rol="owner" />)
    fireEvent.change(await screen.findByLabelText('Destino de Producto A caja 24 Ud'), { target: { value: 'producto' } })
    fireEvent.change(screen.getByLabelText('Producto para Producto A caja 24 Ud'), { target: { value: 'pA' } })
    fireEvent.change(screen.getByLabelText('Factor de Producto A caja 24 Ud'), { target: { value: '2,4x' } })
    expect(screen.getByText(/«Factor»: lo escrito no es un número/)).toBeTruthy()
    expect((screen.getByText('Asociar') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Factor de Producto A caja 24 Ud'), { target: { value: '0' } })
    expect((screen.getByText('Asociar') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByText('Asociar'))
    expect(api.resolverLinea).not.toHaveBeenCalled()
  })

  it('«no es de inventario» pide la cuenta; producto nuevo: sin unidad o cuenta no se crea', async () => {
    render(<InvLineasCostos rol="owner" />)
    fireEvent.change(await screen.findByLabelText('Destino de Producto A caja 24 Ud'), { target: { value: 'cuenta' } })
    expect((screen.getByText('Guardar cuenta') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Cuenta para Producto A caja 24 Ud'), { target: { value: 'servicios' } })
    fireEvent.click(screen.getByText('Guardar cuenta'))
    await waitFor(() => expect(api.resolverLinea).toHaveBeenCalledWith(expect.objectContaining({ codigo: 'ABC-24' }), 'cuenta', null, null, 'servicios'))

    fireEvent.change(screen.getByLabelText('Destino de Producto A caja 24 Ud'), { target: { value: 'producto' } })
    fireEvent.change(screen.getByLabelText('Producto para Producto A caja 24 Ud'), { target: { value: '__nuevo__' } })
    fireEvent.change(screen.getByLabelText('Factor de Producto A caja 24 Ud'), { target: { value: '24' } })
    fireEvent.change(screen.getByLabelText('Nombre del producto nuevo'), { target: { value: 'Producto A' } })
    fireEvent.change(screen.getByLabelText('Área del producto nuevo'), { target: { value: 'cocina' } })
    fireEvent.change(screen.getByLabelText('Categoría del producto nuevo'), { target: { value: 'alimentos' } })
    expect((screen.getByText('Asociar') as HTMLButtonElement).disabled).toBe(true)   // falta unidad y cuenta
    fireEvent.change(screen.getByLabelText('Unidad del producto nuevo'), { target: { value: 'ud' } })
    expect((screen.getByText('Asociar') as HTMLButtonElement).disabled).toBe(true)   // falta cuenta
    fireEvent.change(screen.getByLabelText('Cuenta del producto nuevo'), { target: { value: 'alimentos' } })
    fireEvent.click(screen.getByText('Asociar'))
    await waitFor(() => expect(api.crearProducto).toHaveBeenCalledWith({ local: 'local-a', nombre: 'Producto A', unidad: 'ud', area: 'cocina', categoria: 'alimentos', cuenta: 'alimentos' }))
    await waitFor(() => expect(api.resolverLinea).toHaveBeenLastCalledWith(expect.anything(), 'producto', 'p-nuevo', 24, null))
  })

  it('unidad nueva: muestra el antecedente y no precarga el factor viejo', async () => {
    H.cola = cola({ grupos: [{ ...(cola().grupos[0]), llave: 'c|ABC-24|unid', unidad: 'unid', antecedentes: [
      { unidad: 'caja', factor: 24, producto_id: 'pA', producto: 'Producto A', producto_unidad: 'ud' }] }] })
    render(<InvLineasCostos rol="owner" />)
    expect(await screen.findByText(/Antes: «caja» × 24 → Producto A/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Destino de Producto A caja 24 Ud'), { target: { value: 'producto' } })
    expect((screen.getByLabelText('Factor de Producto A caja 24 Ud') as HTMLInputElement).value).toBe('')
  })

  it('avisos de precio en el orden de la base (por plata), «Visto» y copiar el texto (no envía nada)', async () => {
    const escribir = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: escribir }, configurable: true })
    render(<InvLineasCostos rol="manager" />)
    const bloque = await waitFor(() => {
      const b = document.querySelector('[data-bloque="avisos-precio"]') as HTMLElement | null
      expect(b).toBeTruthy()
      return b as HTMLElement
    })
    const filas = [...bloque.querySelectorAll('[data-aviso]')].map(x => x.getAttribute('data-aviso'))
    expect(filas).toEqual(['m1', 'm2'])
    expect(bloque.textContent).toContain('+10 %')
    expect(bloque.textContent).toContain('₡8.200')
    fireEvent.click(within(bloque.querySelector('[data-aviso="m1"]') as HTMLElement).getByText('Copiar texto para el proveedor'))
    await waitFor(() => expect(escribir).toHaveBeenCalledWith(expect.stringContaining('¿Nos confirma si es correcto?')))
    fireEvent.click(within(bloque.querySelector('[data-aviso="m1"]') as HTMLElement).getByText('Visto'))
    await waitFor(() => expect(api.avisoVisto).toHaveBeenCalledWith('m1'))
  })

  it('foto: se confirma con cantidad y costo (precargados de la lectura) y el factor; cantidad vacía no pasa', async () => {
    H.cola = cola({ fotos: [{ location_id: 'local-a', document_id: 'd9', indice: 0, item: 0, estado: 'recibo_sin_fe', proveedor: 'Proveedor de prueba 9',
      fecha: '2026-11-24', moneda: 'CRC', descripcion: 'Producto A suelto', codigo: null, unidad: 'Ud', cantidad: 10, precio_unitario: 1000, total: 10000 }] })
    render(<InvLineasCostos rol="manager" />)
    fireEvent.change(await screen.findByLabelText('Destino de la foto Producto A suelto'), { target: { value: 'producto' } })
    fireEvent.change(screen.getByLabelText('Producto de la foto Producto A suelto'), { target: { value: 'pA' } })
    fireEvent.change(screen.getByLabelText('Cantidad de la foto'), { target: { value: '' } })
    const tarjeta = document.querySelector('[data-foto="d9|0|0"]') as HTMLElement
    expect((within(tarjeta).getByText('Confirmar') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Cantidad de la foto'), { target: { value: '10' } })
    fireEvent.click(within(tarjeta).getByText('Confirmar'))
    await waitFor(() => expect(api.confirmarFoto).toHaveBeenCalledWith({ location_id: 'local-a', document_id: 'd9', indice: 0, item: 0,
      estado: 'recibo_sin_fe', proveedor: 'Proveedor de prueba 9', fecha: '2026-11-24', moneda: 'CRC', descripcion: 'Producto A suelto',
      codigo: null, unidad: 'Ud', cantidad: 10, precio_unitario: 1000, total: 10000 }, 'producto', 'pA', 1, 10, 1000, null, null))
  })

  it('factor a confirmar: «Corregir factor» reasocia la misma llave con el factor nuevo', async () => {
    H.cola = cola({ a_confirmar: [{ id: 'mv5', estado: 'a_confirmar', location_id: 'local-a', producto_id: 'pA', producto: 'Producto A', unidad: 'ud', fecha: '2026-11-27',
      proveedor_nombre: 'Proveedor de prueba 2', origen: 'fe', cantidad: 576, cantidad_original: 24, unidad_original: 'ud', factor: 24,
      costo_crc: 45.833333, ultimo_crc: 1100, motivo: 'factor', regla: { proveedor: '310100000902', codigo: 'X1', cabys: null, detalle: 'detalle x1', unidad: 'ud' } }] })
    render(<InvLineasCostos rol="manager" />)
    fireEvent.change(await screen.findByLabelText('Factor correcto de Producto A'), { target: { value: '1' } })
    fireEvent.click(screen.getByText('Corregir factor'))
    await waitFor(() => expect(api.resolverLinea).toHaveBeenCalledWith(
      { local: 'local-a', proveedor: '310100000902', codigo: 'X1', cabys: null, detalle: 'detalle x1', unidad: 'ud' }, 'producto', 'pA', 1, null))
  })

  it('compra cuya foto se borró en Caja: owner y contador mantienen o descartan; el manager solo lo ve', async () => {
    const sinDoc = { id: 'mv9', estado: 'sin_documento' as const, location_id: 'local-a', producto_id: 'pA', producto: 'Producto A', unidad: 'ud',
      fecha: '2026-11-24', proveedor_nombre: 'Proveedor de prueba 9', origen: 'foto', cantidad: 10, cantidad_original: 10, unidad_original: 'ud',
      factor: 1, costo_crc: 1000, ultimo_crc: 1100, motivo: null, regla: null }
    H.cola = cola({ a_confirmar: [sinDoc] })
    const { unmount } = render(<InvLineasCostos rol="manager" />)
    expect(await screen.findByText(/La foto de esta compra se borró en Caja/)).toBeTruthy()
    expect(screen.queryByText('Descartar')).toBeNull()
    expect(screen.getByText('Lo deciden el owner o el contador.')).toBeTruthy()
    unmount()
    render(<InvLineasCostos rol="contador" />)
    fireEvent.click(await screen.findByText('Descartar'))
    await waitFor(() => expect(api.descartarMovimiento).toHaveBeenCalledWith('mv9'))
    fireEvent.click(screen.getByText('Mantener la compra'))
    await waitFor(() => expect(api.confirmarMovimiento).toHaveBeenCalledWith('mv9'))
  })
})
