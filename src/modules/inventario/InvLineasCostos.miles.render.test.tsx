// @vitest-environment happy-dom
// AUD-262 · «🧮 Líneas y costos»: la pantalla muestra los montos con punto de miles («₡1.250») y `numeroDe` lee el punto
// como decimal. «1.250» escrito a mano en Cantidad, Costo sin IVA, Factor o Costo a mano NO se guarda sin elegir
// «¿Mil doscientos cincuenta o uno con veinticinco?» en la misma tarjeta; «1250», «1250,5», «1,25», «1,250» y «1.5» guardan
// normal. Topes: costo ₡2 000 000 (5000 en otra moneda), cantidad 100 000, factor 100 000, tipo de cambio 2000; sobre el
// tope, aviso con el cuadro y botón apagado.
// Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { Cola, CostoProducto, FotoCola } from '../../shared/fe/costos'

const H = vi.hoisted(() => ({ cola: null as unknown, costos: [] as unknown[] }))
const api = vi.hoisted(() => ({
  // mig 229: sin la función en la base, «Aceptar las N» vuelve a ir en fila (lo que prueban estos casos)
  aceptarLote: vi.fn(async () => ({ ok: false, error: 'inv_lote_aceptar no está en esta base' })),
  deshacerLote: vi.fn(),
  LOTE_NO_DISPONIBLE: 'inv_lote_aceptar no está en esta base',
  sincronizarCompras: vi.fn(async () => ({ ok: true, data: { resultado: 'ok' } })),
  aplicarReglasFoto: vi.fn(async () => ({ ok: true, data: { lineas: 0 } })),   // 262
  getCola: vi.fn(async () => ({ ok: true, data: H.cola })),
  getCostos: vi.fn(async () => ({ ok: true, data: { hoy: '2026-11-30', productos: H.costos } })),
  getAvisosPrecio: vi.fn(async () => ({ ok: true, data: [] })),
  getDetalleProducto: vi.fn(async () => ({ ok: true, data: { asociaciones: [], compras: [], comprasPorRegla: new Map(), nombreProveedor: new Map() } })),
  getReasignaciones: vi.fn(async () => ({ ok: true, data: [] })),
  resolverLinea: vi.fn(async () => ({ ok: true, data: { resultado: 'asociada' } })),
  crearProducto: vi.fn(async () => ({ ok: true, data: { resultado: 'creado', id: 'p-nuevo' } })),
  activarProducto: vi.fn(async () => ({ ok: true, data: {} })),
  descartarMovimiento: vi.fn(async () => ({ ok: true, data: {} })),
  costoManual: vi.fn(async () => ({ ok: true, data: {} })),
  confirmarFoto: vi.fn(async () => ({ ok: true, data: {} })),
  confirmarMovimiento: vi.fn(async () => ({ ok: true, data: {} })),
  avisoVisto: vi.fn(async () => ({ ok: true, data: {} })),
  getFacturasPorAsociar: vi.fn(async () => ({ ok: true, data: { facturas: [], reglas: [], reglasCuenta: [], sinFactura: 0 } })),
  registrarAsociarIgual: vi.fn(async () => ({ registrado: false })),
  reintentarAsociarIgual: vi.fn(),
}))
vi.mock('../../shared/api/fichaProducto', async () => (await import('./ficha.testutil')).lecturasFalsas())
vi.mock('../../shared/api/invCompartidos', () => ({ compartidosLeer: vi.fn(async () => ({ ok: true, data: [] })), compartirProducto: vi.fn() }))   // 304
vi.mock('../../shared/api/invCompras', () => api)
vi.mock('../../shared/api/locales', () => ({ getLocalesCorreo: vi.fn(async () => [{ id: 'local-a', name: 'Local A' }]) }))

import { abrirSeccion } from './ficha.testutil'
import InvLineasCostos from './InvLineasCostos'

const foto = (o: Partial<FotoCola> = {}): FotoCola => ({
  location_id: 'local-a', document_id: 'd1', indice: 0, item: 0, estado: 'recibo_sin_fe', proveedor: 'Proveedor de prueba 9',
  fecha: '2026-11-24', moneda: 'CRC', descripcion: 'Producto A suelto', codigo: null, unidad: 'Ud', cantidad: 10, precio_unitario: 1000, total: 10000, ...o,
} as FotoCola)
const cola = (fotos: FotoCola[]): Cola => ({
  hoy: '2026-11-30', rol: 'owner', grupos: [], historico: [], fotos, a_confirmar: [], sin_cantidad: [], sin_fecha: [], costo_cero: [], servicios_producto: [], gastos_emisor: [],
  productos: [
    { id: 'pA', location_id: 'local-a', nombre: 'Producto A', unidad: 'ud', area: 'cocina', categoria: 'alimentos', cuenta_pl: 'alimentos' },
    { id: 'pL', location_id: 'local-a', nombre: 'Producto L', unidad: 'litro', area: 'barra', categoria: 'licores', cuenta_pl: 'alimentos' },
  ],
  cuentas: [{ id: 'alimentos', nombre: 'Alimentos', tipo: 'costo_ventas', finance_account_id: 'a5200' }],
})
const prodC: CostoProducto = {
  id: 'pC', nombre: 'Producto C', location_id: 'local-a', unidad: 'botella', area: 'barra', categoria: 'licores', cuenta_pl: 'alimentos', activo: true,
  costo_manual: null, ultimo: null, ultimo_fecha: null, ultimo_proveedor: null, promedio_90: null, compras_90: 0, cantidad_30d: 0, referencia: null,
  fuente: null, sin_precio: true,
}

beforeEach(() => {
  H.cola = cola([foto()])
  H.costos = [prodC]
  window.confirm = vi.fn(() => true)
})
afterEach(() => vi.clearAllMocks())

async function abrirFoto(f = 'Producto A suelto', producto = 'pA') {
  render(<InvLineasCostos rol="owner" />)
  fireEvent.change(await screen.findByLabelText(`Destino de la foto ${f}`), { target: { value: 'producto' } })
  fireEvent.change(screen.getByLabelText(`Producto de la foto ${f}`), { target: { value: producto } })
  return document.querySelector('[data-foto="d1|0|0"]') as HTMLElement
}
const boton = (t: HTMLElement, txt: string | RegExp) => within(t).getByRole('button', { name: txt }) as HTMLButtonElement

describe('AUD-262 · «1.250» en Líneas y costos', () => {
  it('Costo «1.250»: pregunta en la tarjeta, no guarda sin elegir y el botón queda apagado mientras pregunta', async () => {
    const t = await abrirFoto()
    fireEvent.change(within(t).getByLabelText('Costo de la foto'), { target: { value: '1.250' } })
    expect(boton(t, 'Confirmar').disabled).toBe(false)
    fireEvent.click(boton(t, 'Confirmar'))
    const q = t.querySelector('[data-duda-miles="Costo sin IVA"]') as HTMLElement
    expect(q.textContent).toContain('¿Mil doscientos cincuenta o uno con veinticinco?')
    expect(api.confirmarFoto).not.toHaveBeenCalled()
    expect(boton(t, 'Confirmar').disabled).toBe(true)
    fireEvent.click(boton(t, 'Confirmar'))
    expect(api.confirmarFoto).not.toHaveBeenCalled()
  })

  it('«Mil doscientos cincuenta» guarda 1250 y deja «1250» en el cuadro', async () => {
    const t = await abrirFoto()
    fireEvent.change(within(t).getByLabelText('Costo de la foto'), { target: { value: '1.250' } })
    fireEvent.click(boton(t, 'Confirmar'))
    fireEvent.click(boton(t, '1250 (mil doscientos cincuenta)'))
    await waitFor(() => expect(api.confirmarFoto).toHaveBeenCalledWith(expect.objectContaining({ document_id: 'd1' }), 'producto', 'pA', 1, 10, 1250, null, null))
    expect(api.confirmarFoto).toHaveBeenCalledTimes(1)
  })

  it('«Uno con veinticinco» guarda 1,25', async () => {
    const t = await abrirFoto()
    fireEvent.change(within(t).getByLabelText('Costo de la foto'), { target: { value: '1.250' } })
    fireEvent.click(boton(t, 'Confirmar'))
    fireEvent.click(boton(t, '1,25 (uno con veinticinco)'))
    await waitFor(() => expect(api.confirmarFoto).toHaveBeenCalledWith(expect.anything(), 'producto', 'pA', 1, 10, 1.25, null, null))
  })

  it('Cantidad «2.500»: también pregunta; volver a escribir el cuadro saca la pregunta', async () => {
    const t = await abrirFoto()
    fireEvent.change(within(t).getByLabelText('Cantidad de la foto'), { target: { value: '2.500' } })
    fireEvent.click(boton(t, 'Confirmar'))
    expect(t.querySelector('[data-duda-miles="Cantidad"]')?.textContent).toContain('¿Dos mil quinientos o dos con cinco?')
    expect(api.confirmarFoto).not.toHaveBeenCalled()
    fireEvent.change(within(t).getByLabelText('Cantidad de la foto'), { target: { value: '2500' } })
    expect(t.querySelector('[data-duda-miles]')).toBeNull()
    fireEvent.click(boton(t, 'Confirmar'))
    await waitFor(() => expect(api.confirmarFoto).toHaveBeenCalledWith(expect.anything(), 'producto', 'pA', 1, 2500, 1000, null, null))
  })

  it.each([
    ['1250', 1250], ['1250,5', 1250.5], ['1,25', 1.25], ['1,250', 1.25], ['1.5', 1.5], ['0.250', 0.25], ['1234.567', 1234.567],
  ])('Costo «%s» guarda %s sin preguntar', async (txt, n) => {
    const t = await abrirFoto()
    fireEvent.change(within(t).getByLabelText('Costo de la foto'), { target: { value: txt } })
    fireEvent.click(boton(t, 'Confirmar'))
    expect(t.querySelector('[data-duda-miles]')).toBeNull()
    await waitFor(() => expect(api.confirmarFoto).toHaveBeenCalledWith(expect.anything(), 'producto', 'pA', 1, 10, n, null, null))
  })

  it('lo que puso la app no pregunta: costo de la foto 1.125 y factor 3.785 por unidad (galón → litro)', async () => {
    H.cola = cola([foto({ unidad: 'gal', precio_unitario: 1.125 })])
    const t = await abrirFoto('Producto A suelto', 'pL')
    expect((within(t).getByLabelText('Factor de la foto') as HTMLInputElement).value).toBe('3.785')
    fireEvent.click(boton(t, 'Confirmar'))
    expect(t.querySelector('[data-duda-miles]')).toBeNull()
    await waitFor(() => expect(api.confirmarFoto).toHaveBeenCalledWith(expect.anything(), 'producto', 'pL', 3.785, 10, 1.125, null, null))
  })

  it('Factor «1.000» escrito a mano pregunta «¿Mil o uno?»', async () => {
    H.cola = cola([foto({ unidad: 'caja' })])
    const t = await abrirFoto()
    fireEvent.change(within(t).getByLabelText('Factor de la foto'), { target: { value: '1.000' } })
    fireEvent.click(boton(t, 'Confirmar'))
    expect(t.querySelector('[data-duda-miles="Factor"]')?.textContent).toContain('¿Mil o uno?')
    fireEvent.click(boton(t, '1000 (mil)'))
    await waitFor(() => expect(api.confirmarFoto).toHaveBeenCalledWith(expect.anything(), 'producto', 'pA', 1000, 10, 1000, null, null))
  })

  it('topes: costo sobre ₡2 000 000 y cantidad sobre 100 000 → aviso con el cuadro y «Confirmar» apagado; en el tope, guarda', async () => {
    const t = await abrirFoto()
    fireEvent.change(within(t).getByLabelText('Costo de la foto'), { target: { value: '2000001' } })
    expect(t.textContent).toContain('«Costo sin IVA»: va un número mayor que 0 y hasta 2000000.')
    expect(boton(t, 'Confirmar').disabled).toBe(true)
    fireEvent.click(boton(t, 'Confirmar'))
    fireEvent.change(within(t).getByLabelText('Costo de la foto'), { target: { value: '2000000' } })
    fireEvent.change(within(t).getByLabelText('Cantidad de la foto'), { target: { value: '100000,5' } })
    expect(t.textContent).toContain('«Cantidad»: va un número mayor que 0 y hasta 100000.')
    expect(boton(t, 'Confirmar').disabled).toBe(true)
    expect(api.confirmarFoto).not.toHaveBeenCalled()
    fireEvent.change(within(t).getByLabelText('Cantidad de la foto'), { target: { value: '35000' } })
    fireEvent.click(boton(t, 'Confirmar'))
    await waitFor(() => expect(api.confirmarFoto).toHaveBeenCalledWith(expect.anything(), 'producto', 'pA', 1, 35000, 2000000, null, null))
  })

  it('tope de factor: sobre 100 000 aviso «Factor» y «Confirmar» apagado; 100 000 guarda', async () => {
    const t = await abrirFoto()
    fireEvent.change(within(t).getByLabelText('Factor de la foto'), { target: { value: '100001' } })
    expect(t.textContent).toContain('«Factor»: va un número mayor que 0 y hasta 100000')
    expect(boton(t, 'Confirmar').disabled).toBe(true)
    fireEvent.click(boton(t, 'Confirmar'))
    expect(api.confirmarFoto).not.toHaveBeenCalled()
    fireEvent.change(within(t).getByLabelText('Factor de la foto'), { target: { value: '100000' } })
    fireEvent.click(boton(t, 'Confirmar'))
    await waitFor(() => expect(api.confirmarFoto).toHaveBeenCalledWith(expect.anything(), 'producto', 'pA', 100000, 10, 1000, null, null))
  })

  it('tope de tipo de cambio: sobre 2000 aviso «Tipo de cambio» y «Confirmar» apagado; 2000 guarda', async () => {
    H.cola = cola([foto({ moneda: 'USD', precio_unitario: 20 })])
    const t = await abrirFoto()
    fireEvent.change(within(t).getByLabelText('Tipo de cambio de la foto'), { target: { value: '2001' } })
    expect(t.textContent).toContain('«Tipo de cambio»: va un número mayor que 0 y hasta 2000.')
    expect(boton(t, 'Confirmar').disabled).toBe(true)
    fireEvent.change(within(t).getByLabelText('Tipo de cambio de la foto'), { target: { value: '2000' } })
    fireEvent.click(boton(t, 'Confirmar'))
    await waitFor(() => expect(api.confirmarFoto).toHaveBeenCalledWith(expect.anything(), 'producto', 'pA', 1, 10, 20, null, 2000))
  })

  it('tope en otra moneda: costo USD sobre 5000 apaga «Confirmar»', async () => {
    H.cola = cola([foto({ moneda: 'USD', precio_unitario: 20 })])
    const t = await abrirFoto()
    fireEvent.change(within(t).getByLabelText('Tipo de cambio de la foto'), { target: { value: '505' } })
    fireEvent.change(within(t).getByLabelText('Costo de la foto'), { target: { value: '5001' } })
    expect(t.textContent).toContain('«Costo sin IVA»: va un número mayor que 0 y hasta 5000.')
    expect(boton(t, 'Confirmar').disabled).toBe(true)
  })

  it('una elección que queda sobre el tope no guarda (Costo «2.500» como miles en USD)', async () => {
    H.cola = cola([foto({ moneda: 'USD', precio_unitario: 20 })])
    const t = await abrirFoto()
    fireEvent.change(within(t).getByLabelText('Tipo de cambio de la foto'), { target: { value: '505' } })
    fireEvent.change(within(t).getByLabelText('Costo de la foto'), { target: { value: '9.999' } })
    fireEvent.click(boton(t, 'Confirmar'))
    fireEvent.click(boton(t, '9999 (nueve mil novecientos noventa y nueve)'))
    expect(t.textContent).toContain('«Costo sin IVA»: va un número mayor que 0 y hasta 5000.')
    expect(api.confirmarFoto).not.toHaveBeenCalled()
  })

  it('Costo a mano «1.250» pregunta; cada opción guarda su valor; sobre ₡2 000 000, aviso y «Guardar» apagado', async () => {
    H.cola = cola([])
    render(<InvLineasCostos rol="owner" />)
    fireEvent.click(await screen.findByRole('tab', { name: 'Productos' }))
    fireEvent.click(await screen.findByText('Abrir'))
    abrirSeccion('cambiar')
    const caja = await screen.findByLabelText('Costo a mano de Producto C')
    const td = caja.closest('[data-bloque="costo-y-estado"]') as HTMLElement
    fireEvent.change(caja, { target: { value: '1.250' } })
    fireEvent.click(boton(td, 'Guardar costo'))
    expect(td.querySelector('[data-duda-miles="Costo de Producto C"]')?.textContent).toContain('¿Mil doscientos cincuenta o uno con veinticinco?')
    expect(boton(td, 'Guardar costo').disabled).toBe(true)
    expect(api.costoManual).not.toHaveBeenCalled()
    fireEvent.click(boton(td, '1250 (mil doscientos cincuenta)'))
    await waitFor(() => expect(api.costoManual).toHaveBeenCalledWith('pC', 1250))
    api.costoManual.mockClear()
    const caja2 = await screen.findByLabelText('Costo a mano de Producto C')
    fireEvent.change(caja2, { target: { value: '1.250' } })
    const td2 = caja2.closest('[data-bloque="costo-y-estado"]') as HTMLElement
    fireEvent.click(boton(td2, 'Guardar costo'))
    fireEvent.click(boton(td2, '1,25 (uno con veinticinco)'))
    await waitFor(() => expect(api.costoManual).toHaveBeenCalledWith('pC', 1.25))
    api.costoManual.mockClear()
    fireEvent.change(caja2, { target: { value: '2000001' } })
    expect(td2.textContent).toContain('«Costo de Producto C»: va un número mayor que 0 y hasta 2000000.')
    expect(boton(td2, 'Guardar costo').disabled).toBe(true)
    fireEvent.change(caja2, { target: { value: '1250' } })
    fireEvent.click(boton(td2, 'Guardar costo'))
    await waitFor(() => expect(api.costoManual).toHaveBeenCalledWith('pC', 1250))
  })

  it('Factor correcto «1.000» en compras a confirmar pregunta antes de reasociar', async () => {
    H.cola = { ...cola([]), a_confirmar: [{ id: 'mv5', estado: 'a_confirmar', location_id: 'local-a', producto_id: 'pA', producto: 'Producto A', unidad: 'ud',
      fecha: '2026-11-27', proveedor_nombre: 'Proveedor de prueba 2', origen: 'fe', cantidad: 576, cantidad_original: 24, unidad_original: 'ud', factor: 24,
      costo_crc: 45.833333, ultimo_crc: 1100, motivo: 'factor', regla: { proveedor: '310100000902', codigo: 'X1', cabys: null, detalle: 'detalle x1', unidad: 'ud' } }] }
    render(<InvLineasCostos rol="owner" />)
    fireEvent.change(await screen.findByLabelText('Factor correcto de Producto A'), { target: { value: '1.000' } })
    fireEvent.click(screen.getByText('Corregir factor'))
    expect(document.querySelector('[data-duda-miles="Factor correcto"]')?.textContent).toContain('¿Mil o uno?')
    expect(api.resolverLinea).not.toHaveBeenCalled()
    expect((screen.getByText('Corregir factor') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Factor correcto de Producto A'), { target: { value: '2' } })
    expect(document.querySelector('[data-duda-miles]')).toBeNull()
    expect((screen.getByText('Corregir factor') as HTMLButtonElement).disabled).toBe(false)
    fireEvent.change(screen.getByLabelText('Factor correcto de Producto A'), { target: { value: '1.000' } })
    fireEvent.click(screen.getByText('Corregir factor'))
    fireEvent.click(screen.getByRole('button', { name: '1 (uno)' }))
    await waitFor(() => expect(api.resolverLinea).toHaveBeenCalledWith(expect.objectContaining({ codigo: 'X1' }), 'producto', 'pA', 1, null))
  })
})
