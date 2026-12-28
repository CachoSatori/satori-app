// @vitest-environment happy-dom
// Inventario → 🧮 Líneas y costos (compras F3-mín, mig 208): qué ve y qué puede hacer cada rol. «Sin precio» se ve
// como tal (nunca ₡0); la vista previa del factor sale antes de aceptar; un factor ilegible no llega a la base; el costo
// a mano solo para owner y contador; los avisos de precio vienen ordenados por plata y el texto se COPIA (no se envía).
// v2 Fase 0: las líneas se asocian por factura (InvPorFactura.render.test.tsx); fotos solo «recibo sin FE», 45 días (ronda 2).
// Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { AvisoPrecio, Cola, CostoProducto } from '../../shared/fe/costos'

const H = vi.hoisted(() => ({ cola: null as unknown, costos: [] as unknown[], avisos: [] as unknown[] }))
const api = vi.hoisted(() => ({
  // mig 229: sin la función en la base, «Aceptar las N» vuelve a ir en fila (lo que prueban estos casos)
  aceptarLote: vi.fn(async () => ({ ok: false, error: 'inv_lote_aceptar no está en esta base' })),
  deshacerLote: vi.fn(),
  LOTE_NO_DISPONIBLE: 'inv_lote_aceptar no está en esta base',
  sincronizarCompras: vi.fn(async () => ({ ok: true, data: { resultado: 'ok' } })),
  aplicarReglasFoto: vi.fn(async () => ({ ok: true, data: { lineas: 0 } })),   // 262
  crearReglaFoto: vi.fn(async () => ({ ok: true, data: { resultado: 'creada', lineas: 3 } })),   // 262
  quitarReglaFoto: vi.fn(async () => ({ ok: true, data: { resultado: 'deshecha', lineas: 3 } })),   // 262
  getCola: vi.fn(async () => ({ ok: true, data: H.cola })),
  getCostos: vi.fn(async () => ({ ok: true, data: { hoy: '2026-11-30', productos: H.costos } })),
  getAvisosPrecio: vi.fn(async () => ({ ok: true, data: H.avisos })),
  getDetalleProducto: vi.fn(async () => ({ ok: true, data: { asociaciones: [], compras: [], comprasPorRegla: new Map(), nombreProveedor: new Map() } })),
  getReasignaciones: vi.fn(async () => ({ ok: true, data: [] })),
  resolverLinea: vi.fn(async () => ({ ok: true, data: { resultado: 'asociada' } })),
  crearProducto: vi.fn(async () => ({ ok: true, data: { resultado: 'creado', id: 'p-nuevo' } })),
  activarProducto: vi.fn(async () => ({ ok: true, data: {} })),
  descartarMovimiento: vi.fn(async () => ({ ok: true, data: { resultado: 'descartado' } })),
  costoManual: vi.fn(async () => ({ ok: true, data: {} })),
  confirmarFoto: vi.fn(async () => ({ ok: true, data: {} })),
  confirmarMovimiento: vi.fn(async () => ({ ok: true, data: {} })),
  factorSoloCompra: vi.fn(async () => ({ ok: true, data: { resultado: 'corregido' } })),   // 242
  servicioProductoRevisado: vi.fn(async () => ({ ok: true, data: { resultado: 'revisado' } })),   // 242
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
  it('al abrir aplica lo aprendido (sincroniza); en «Productos», «sin precio» — nunca ₡0', async () => {
    render(<InvLineasCostos rol="manager" />)
    fireEvent.click(await screen.findByRole('tab', { name: 'Productos' }))
    expect(api.sincronizarCompras).toHaveBeenCalledTimes(1)
    const filaC = (await screen.findByText('Producto C')).closest('tr') as HTMLElement
    expect(within(filaC).getByText('sin precio')).toBeTruthy()
    expect(filaC.textContent).not.toMatch(/₡0(?![\d.,])/)
    const filaA = screen.getByText('Producto A', { selector: 'td *' }).closest('tr') as HTMLElement
    expect(filaA.textContent).toContain('₡1.043,24')
    expect(filaA.textContent).toContain('₡1.100')
  })

  it('27-dic: empieza por las facturas; después las compras a confirmar y los cambios de precio', async () => {
    H.cola = cola({ a_confirmar: [aConfirmarFe] })
    render(<InvLineasCostos rol="contador" />)
    const facturas = await waitFor(() => { const e = document.querySelector('[data-bloque="por-factura"]'); expect(e).toBeTruthy(); return e as HTMLElement })
    const confirmar = document.querySelector('[data-a-confirmar]') as HTMLElement
    const precios = document.querySelector('[data-bloque="avisos-precio"]') as HTMLElement
    expect(facturas.compareDocumentPosition(confirmar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(confirmar.compareDocumentPosition(precios) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('costo a mano ilegible o cero: aviso que nombra el cuadro y no se guarda (R35)', async () => {
    render(<InvLineasCostos rol="owner" />)
    fireEvent.click(await screen.findByRole('tab', { name: 'Productos' }))
    fireEvent.click(within((await screen.findByText('Producto C')).closest('tr') as HTMLElement).getByText('Abrir'))
    abrirSeccion('cambiar')
    const caja = await screen.findByLabelText('Costo a mano de Producto C')
    const btn = () => screen.getByRole('button', { name: 'Guardar costo' }) as HTMLButtonElement
    fireEvent.change(caja, { target: { value: '12x' } })
    expect(screen.getByText(/«Costo de Producto C»: lo escrito no es un número/)).toBeTruthy()
    expect(btn().disabled).toBe(true)
    fireEvent.change(caja, { target: { value: '0' } })
    expect(btn().disabled).toBe(true)
    expect(api.costoManual).not.toHaveBeenCalled()
  })

  it('v2 Fase 0: las líneas sin asociar se ven por factura (no como tarjetas sueltas); sin el número «De foto por confirmar»', async () => {
    render(<InvLineasCostos rol="manager" />)
    await waitFor(() => expect(document.querySelector('[data-bloque="por-factura"]')).toBeTruthy())
    expect(api.getFacturasPorAsociar).toHaveBeenCalledWith([{ location_id: 'local-a', proveedor: '310100000901', llave: 'c|ABC-24|caja' }], [])
    expect(screen.queryByText('Líneas sin asociar')).toBeNull()
    expect(screen.queryByText('De foto por confirmar')).toBeNull()
    expect(screen.queryByText('¿Qué es?')).toBeNull()
  })

  it('mig 214 (D6): lo anterior al corte va aparte y PLEGADO; abierto, solo se ve (sin botones de asociar)', async () => {
    const viejo = { ...cola().grupos[0], llave: 'c|VIEJO-1|unid', codigo: 'VIEJO-1', detalle: 'Artículo viejo de prueba', lineas: 2,
                    ultima_fecha: '2026-10-20', antecedentes: [] }
    H.cola = cola({ historico: [viejo] })
    render(<InvLineasCostos rol="owner" />)
    const boton = await screen.findByRole('button', { name: /Ver anteriores al corte \(1 artículo\(s\), 2 línea\(s\)\)/ })
    expect(screen.queryByText('Artículo viejo de prueba · VIEJO-1')).toBeNull()
    expect(boton.getAttribute('aria-expanded')).toBe('false')
    // lo anterior al corte no trae facturas a «Por factura»: va como segundo argumento (solo marca renglones).
    // «Por factura» pide sus facturas en SU efecto, después de pintar el botón: se espera la llamada, no se supone
    // (bajo carga el botón aparecía antes del efecto; CI de main, 3-dic).
    await waitFor(() => expect(api.getFacturasPorAsociar).toHaveBeenCalledWith([{ location_id: 'local-a', proveedor: '310100000901', llave: 'c|ABC-24|caja' }],
      [{ location_id: 'local-a', proveedor: '310100000901', llave: 'c|VIEJO-1|unid' }]))
    fireEvent.click(boton)
    const tabla = screen.getByRole('table', { name: 'Líneas anteriores al corte sin asociar' })
    expect(within(tabla).getByText('Artículo viejo de prueba · VIEJO-1')).toBeTruthy()
    expect(within(tabla).getByText('2026-10-20')).toBeTruthy()
    expect(within(tabla).queryAllByRole('button')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'Ocultar anteriores al corte' }))
    expect(screen.queryByRole('table', { name: 'Líneas anteriores al corte sin asociar' })).toBeNull()
  })

  it('mig 214: sin histórico (base vieja o todo asociado) no aparece el botón', async () => {
    render(<InvLineasCostos rol="owner" />)
    await waitFor(() => expect(document.querySelector('[data-bloque="por-factura"]')).toBeTruthy())
    expect(document.querySelector('[data-bloque="historico"]')).toBeNull()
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
    const filas = () => [...bloque.querySelectorAll('[data-aviso]')].map(x => x.getAttribute('data-aviso'))
    expect(filas()).toEqual(['m1'])   // m2 mueve ₡300 por mes: chico, plegado
    fireEvent.click(within(bloque).getByRole('button', { name: 'Ver los chicos (1)' }))
    expect(filas()).toEqual(['m1', 'm2'])
    expect(bloque.textContent).toContain('+10 %')
    expect(bloque.textContent).toContain('₡8.200')
    fireEvent.click(within(bloque.querySelector('[data-aviso="m1"]') as HTMLElement).getByText('Copiar texto para el proveedor'))
    await waitFor(() => expect(escribir).toHaveBeenCalledWith(expect.stringContaining('¿Nos confirma si es correcto?')))
    fireEvent.click(within(bloque.querySelector('[data-aviso="m1"]') as HTMLElement).getByText('Visto'))
    await waitFor(() => expect(api.avisoVisto).toHaveBeenCalledWith('m1'))
  })

  it('27-dic · «Marcar vistos»: recién con la lista abierta; solo los que se ven, uno por uno y con confirmación; si uno falla, para y dice cuántos quedaron', async () => {
    const chicos = ['c1', 'c2', 'c3'].map(movimiento_id => aviso({ movimiento_id, impacto_mensual: 300 }))
    H.avisos = [aviso({ movimiento_id: 'm1' }), ...chicos, aviso({ movimiento_id: 'salto', impacto_mensual: 300, pct: 47.9 })]
    render(<InvLineasCostos rol="contador" />)
    const abrir = await screen.findByRole('button', { name: 'Ver los chicos (3)' })
    expect(screen.queryByRole('button', { name: /Marcar vistos/ })).toBeNull()   // cerrada: no se marca lo que no se vio
    expect(document.querySelector('[data-aviso="salto"]')).toBeTruthy()   // +47,9 %: a la vista aunque pese poco
    expect(screen.getByText(/cambió menos de 15 % y mueve menos de ₡5\.000 por mes/)).toBeTruthy()
    fireEvent.click(abrir)
    expect(document.querySelectorAll('[data-bloque="cambios-chicos"] [data-aviso]')).toHaveLength(3)
    const boton = screen.getByRole('button', { name: 'Marcar vistos estos 3, para todos' })
    vi.mocked(window.confirm).mockReturnValueOnce(false)
    fireEvent.click(boton)
    expect(vi.mocked(window.confirm).mock.calls[0][0]).toMatch(/los 3 cambios[\s\S]*Vale para todos[\s\S]*No se puede deshacer/)
    expect(api.avisoVisto).not.toHaveBeenCalled()
    api.avisoVisto.mockResolvedValueOnce({ ok: true, data: {} }).mockResolvedValueOnce({ ok: false, error: 'No se pudo marcar como visto.' } as never)
    fireEvent.click(boton)
    expect(await screen.findByText(/Se marcaron 1 de 3; los demás siguen en la lista\. No se pudo marcar como visto\./)).toBeTruthy()
    expect((api.avisoVisto.mock.calls as unknown as string[][]).map(c => c[0])).toEqual(['c1', 'c2'])
    await waitFor(() => expect(api.getAvisosPrecio).toHaveBeenCalledTimes(2))
    api.avisoVisto.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Marcar vistos estos 3, para todos' }))
    expect(await screen.findByText('Listo: 3 marcados como vistos.')).toBeTruthy()
    expect((api.avisoVisto.mock.calls as unknown as string[][]).map(c => c[0])).toEqual(['c1', 'c2', 'c3'])   // nunca m1 ni el salto
  })

  it('ronda 2 (D4/D5): solo «recibo sin FE» de los últimos 45 días; las «falta FE» no se ofrecen y el texto dice de dónde sale su costo', async () => {
    H.cola = cola({ fotos: [
      { location_id: 'local-a', document_id: 'd1', indice: 0, item: 0, estado: 'recibo_sin_fe', proveedor: 'Proveedor de prueba 9',
      fecha: '2026-11-24', moneda: 'CRC', descripcion: 'Producto A suelto', codigo: null, unidad: 'Ud', cantidad: 10, precio_unitario: 1000, total: 10000 },
      { location_id: 'local-a', document_id: 'd2', indice: 0, item: 0, estado: 'falta_fe_vencida', proveedor: 'Proveedor de prueba 9',
      fecha: '2026-11-24', moneda: 'CRC', descripcion: 'Producto con FE pendiente', codigo: null, unidad: 'Ud', cantidad: 10, precio_unitario: 1000, total: 10000 },
      { location_id: 'local-a', document_id: 'd3', indice: 0, item: 0, estado: 'recibo_sin_fe', proveedor: 'Proveedor de prueba 9',
      fecha: '2026-09-01', moneda: 'CRC', descripcion: 'Producto viejo', codigo: null, unidad: 'Ud', cantidad: 10, precio_unitario: 1000, total: 10000 },
    ] })
    render(<InvLineasCostos rol="manager" />)
    expect(await screen.findByText(/Compras sin factura electrónica/)).toBeTruthy()
    expect(document.querySelector('[data-foto="d1|0|0"]')).toBeTruthy()
    expect(document.querySelector('[data-foto="d2|0|0"]')).toBeNull()
    expect(document.querySelector('[data-foto="d3|0|0"]')).toBeNull()
    expect(document.querySelector('[data-bloque="fotos-esperan-fe"]')?.textContent).toMatch(/1 línea\(s\) de fotos esperan la factura electrónica/)
    expect(screen.queryByText(/Las compras viejas toman el costo/)).toBeNull()
    fireEvent.click(screen.getByText(/Ver anteriores \(1, de más de 45 días o sin fecha\)/))
    expect(document.querySelector('[data-foto="d3|0|0"]')).toBeTruthy()
  })

  it('foto «recibo sin FE»: se confirma con cantidad y costo precargados y el factor; cantidad vacía no pasa', async () => {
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
    await waitFor(() => expect(api.confirmarFoto).toHaveBeenCalledWith(expect.objectContaining({ document_id: 'd9', indice: 0, item: 0 }),
      'producto', 'pA', 1, 10, 1000, null, null))
  })

  it('ronda 3 · foto: el factor NUNCA arranca en 1; sale de la unidad (kg → g = 1000) y si no se conoce queda vacío y obligatorio', async () => {
    const f = (doc: string, unidad: string, desc: string) => ({ location_id: 'local-a', document_id: doc, indice: 0, item: 0, estado: 'recibo_sin_fe',
      proveedor: 'Proveedor de prueba 9', fecha: '2026-11-24', moneda: 'CRC', descripcion: desc, codigo: null, unidad, cantidad: 10, precio_unitario: 1000, total: 10000 })
    H.cola = cola({ fotos: [f('dk', 'kg', 'Pescado suelto'), f('dc', 'caja', 'Producto A en caja')],
      productos: [...cola().productos, { id: 'pG', location_id: 'local-a', nombre: 'Pescado', unidad: 'g', area: 'cocina', categoria: 'alimentos', cuenta_pl: 'alimentos' }] })
    render(<InvLineasCostos rol="owner" />)
    for (const d of ['Pescado suelto', 'Producto A en caja']) fireEvent.change(await screen.findByLabelText(`Destino de la foto ${d}`), { target: { value: 'producto' } })
    const tk = document.querySelector('[data-foto="dk|0|0"]') as HTMLElement
    const tc = document.querySelector('[data-foto="dc|0|0"]') as HTMLElement
    expect((within(tk).getByLabelText('Factor de la foto') as HTMLInputElement).value).toBe('')
    fireEvent.change(screen.getByLabelText('Producto de la foto Pescado suelto'), { target: { value: 'pG' } })
    expect((within(tk).getByLabelText('Factor de la foto') as HTMLInputElement).value).toBe('1000')
    fireEvent.change(screen.getByLabelText('Producto de la foto Producto A en caja'), { target: { value: 'pA' } })
    expect((within(tc).getByLabelText('Factor de la foto') as HTMLInputElement).value).toBe('')
    expect((within(tc).getByText('Confirmar') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(within(tc).getByText('Confirmar'))
    expect(api.confirmarFoto).not.toHaveBeenCalled()
    fireEvent.change(within(tc).getByLabelText('Factor de la foto'), { target: { value: '24' } })
    fireEvent.click(within(tc).getByText('Confirmar'))
    await waitFor(() => expect(api.confirmarFoto).toHaveBeenCalledWith(expect.objectContaining({ document_id: 'dc' }), 'producto', 'pA', 24, 10, 1000, null, null))
  })

  it('pieza 2 · foto: la misma guarda (punto «foto»); con aviso, «Confirmar» deja lugar a «Asociar igual» con segundo toque', async () => {
    H.cola = cola({ fotos: [{ location_id: 'local-a', document_id: 'dg', indice: 0, item: 0, estado: 'recibo_sin_fe', proveedor: 'Proveedor de prueba 9',
      fecha: '2026-11-24', moneda: 'CRC', descripcion: 'Papel aluminio rollo', codigo: null, unidad: 'Ud', cantidad: 2, precio_unitario: 1000, total: 2000 }] })
    render(<InvLineasCostos rol="manager" />)
    fireEvent.change(await screen.findByLabelText('Destino de la foto Papel aluminio rollo'), { target: { value: 'producto' } })
    fireEvent.change(screen.getByLabelText('Producto de la foto Papel aluminio rollo'), { target: { value: 'pA' } })
    fireEvent.change(screen.getByLabelText('Factor de la foto'), { target: { value: '1' } })
    const tarjeta = document.querySelector('[data-foto="dg|0|0"]') as HTMLElement
    expect(tarjeta.querySelector('[data-bloque="guarda-presentacion"]')?.textContent).toContain('El nombre de la factura no se parece a “Producto A”.')
    expect(within(tarjeta).queryByText('Confirmar')).toBeNull()
    fireEvent.click(within(tarjeta).getByText('Asociar igual'))
    expect(api.confirmarFoto).not.toHaveBeenCalled()
    fireEvent.click(within(tarjeta).getByText('Sí, asociar igual'))
    await waitFor(() => expect(api.confirmarFoto).toHaveBeenCalledWith(expect.objectContaining({ document_id: 'dg' }), 'producto', 'pA', 1, 2, 1000, null, null))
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
  it('211: listas nuevas — FE sin fecha (M2), costo que redondea a 0 (265) y «Servicios asociados a un producto» (D11, solo owner y contador)', async () => {
    H.cola = cola({
      sin_fecha: [{ location_id: 'local-a', proveedor: '310100000901', emisor_nombre: 'Proveedor de prueba 1', clave_fin: '0000000202', linea: 1, detalle: 'x' }],
      costo_cero: [{ location_id: 'local-a', proveedor: '310100000901', emisor_nombre: 'Proveedor de prueba 1', clave_fin: '0000000201', linea: 1, detalle: 'x', factor: 100000, producto_id: 'pA' }],
      servicios_producto: [{ location_id: 'local-a', proveedor: '310100000905', emisor_nombre: 'Proveedor de prueba 5', producto_id: 'pA', producto: 'Producto A',
                             clase: 'servicio_cabys', lineas: 3, regla: { proveedor: '310100000905', codigo: 'FLETE', cabys: '8700000000000', detalle: null, unidad: 'unid' } }],
    })
    const { unmount } = render(<InvLineasCostos rol="manager" />)
    expect(await screen.findByText(/1 factura\(s\) sin fecha legible: no entran al costo hasta corregirlas/)).toBeTruthy()
    expect(screen.getByText(/1 línea\(s\) con un costo por unidad que da cero con el factor guardado/)).toBeTruthy()
    expect(screen.queryByText(/Servicios asociados a un producto/)).toBeNull()   // el manager no la ve
    unmount()
    render(<InvLineasCostos rol="contador" />)
    expect(await screen.findByText('Servicios asociados a un producto (1)')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar a cuenta' }))
    await waitFor(() => expect(api.resolverLinea).toHaveBeenCalledWith(
      { local: 'local-a', proveedor: '310100000905', codigo: 'FLETE', cabys: '8700000000000', detalle: null, unidad: 'unid' }, 'cuenta', null, null, 'servicios'))
  })

  // ── mig 242 ──
  const aConfirmarFe = { id: 'mv7', estado: 'a_confirmar' as const, location_id: 'local-a', producto_id: 'pA', producto: 'Producto A', unidad: 'ud',
    fecha: '2026-12-01', proveedor_nombre: 'Proveedor de prueba 7', origen: 'fe', cantidad: 50, cantidad_original: 1, unidad_original: 'caja', factor: 50,
    costo_crc: 8000, ultimo_crc: 1000, motivo: 'factor', regla: { proveedor: '310100000907', codigo: 'CJ', cabys: null, detalle: null, unidad: 'caja' } }
  it('242: «Factor solo para esta compra» confirma ESA compra con otro factor (no toca la regla), con confirmación', async () => {
    H.cola = cola({ a_confirmar: [aConfirmarFe] })
    render(<InvLineasCostos rol="manager" />)
    fireEvent.change(await screen.findByLabelText('Factor correcto de Producto A'), { target: { value: '400' } })
    expect(screen.getByText(/deja la regla como está/)).toBeTruthy()
    window.confirm = vi.fn(() => false)
    fireEvent.click(screen.getByRole('button', { name: 'Factor solo para esta compra' }))
    expect(api.factorSoloCompra).not.toHaveBeenCalled()
    window.confirm = vi.fn(() => true)
    fireEvent.click(screen.getByRole('button', { name: 'Factor solo para esta compra' }))
    await waitFor(() => expect(api.factorSoloCompra).toHaveBeenCalledWith('mv7', 400))
    expect((window.confirm as unknown as { mock: { calls: string[][] } }).mock.calls[0][0]).toMatch(/1 «caja» = 400 unidad[\s\S]*La regla sigue en 50/)
    expect(api.resolverLinea).not.toHaveBeenCalled()
    expect(await screen.findByText('Listo: esta compra cuenta con su factor; la regla no cambió.')).toBeTruthy()
  })
  it('242: «1.000» pregunta miles o decimal y sigue con la acción que se tocó (solo esta compra)', async () => {
    H.cola = cola({ a_confirmar: [aConfirmarFe] })
    render(<InvLineasCostos rol="owner" />)
    fireEvent.change(await screen.findByLabelText('Factor correcto de Producto A'), { target: { value: '1.000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Factor solo para esta compra' }))
    expect(api.factorSoloCompra).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: /^1000/ }))
    await waitFor(() => expect(api.factorSoloCompra).toHaveBeenCalledWith('mv7', 1000))
    expect(api.resolverLinea).not.toHaveBeenCalled()
  })
  it('242: una compra de foto (sin regla) no ofrece «Factor solo para esta compra»', async () => {
    H.cola = cola({ a_confirmar: [{ ...aConfirmarFe, origen: 'foto', regla: null }] })
    render(<InvLineasCostos rol="owner" />)
    expect(await screen.findByText('El factor está bien')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Factor solo para esta compra' })).toBeNull()
  })
  it('242: «Es producto, está bien» saca la regla de la lista sin pasarla a cuenta; sin regla_id (base vieja) no aparece', async () => {
    const sp = { location_id: 'local-a', proveedor: '310100000906', emisor_nombre: 'Proveedor de prueba 6', producto_id: 'pA', producto: 'Cerveza ficticia',
                 clase: 'servicio_cabys', lineas: 4, regla: { proveedor: '310100000906', codigo: 'CERV', cabys: '7130000000000', detalle: null, unidad: 'unid' } }
    H.cola = cola({ servicios_producto: [{ ...sp, regla_id: 'rg6' }] })
    const { unmount } = render(<InvLineasCostos rol="owner" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Es producto, está bien' }))
    await waitFor(() => expect(api.servicioProductoRevisado).toHaveBeenCalledWith('rg6'))
    expect(api.resolverLinea).not.toHaveBeenCalled()
    expect(await screen.findByText('Listo: quedó como producto; salió de la lista.')).toBeTruthy()
    unmount()
    H.cola = cola({ servicios_producto: [sp] })
    render(<InvLineasCostos rol="owner" />)
    expect(await screen.findByRole('button', { name: 'Cambiar a cuenta' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Es producto, está bien' })).toBeNull()
  })

  it('262 · fotos JUNTAS por proveedor y «Todo lo de este proveedor va a…»: confirma con cuántas líneas y crea la regla', async () => {
    const f = (doc: string, item: number, sup: string, prov: string, fecha = '2026-11-24', estado = 'recibo_sin_fe') => ({
      location_id: 'local-a', document_id: doc, indice: 0, item, estado, proveedor: `Lectura ${prov}`, fecha, moneda: 'CRC',
      descripcion: `Servicio ${doc}-${item}`, codigo: null, unidad: 'Sp', cantidad: 1, precio_unitario: 1000, total: 1000,
      supplier_id: sup, proveedor_ficha: prov })
    H.cola = cola({
      // llegan mezclados: la pantalla los junta por proveedor
      fotos: [f('d1', 0, 'sup-m', 'Músicos ficticios'), f('d2', 0, 'sup-e', 'Envíos ficticios'), f('d1', 1, 'sup-m', 'Músicos ficticios'),
              f('d3', 0, 'sup-m', 'Músicos ficticios', '2026-09-01'),
              // espera su FE: no se cuenta ni se resuelve con la regla (regla de la 209)
              f('d4', 0, 'sup-m', 'Músicos ficticios', '2026-11-24', 'falta_fe_vencida')],
      cuentas: [...cola().cuentas, { id: 'entretenimiento', nombre: 'Entretenimiento', tipo: 'gasto_operativo', finance_account_id: null }],
    })
    render(<InvLineasCostos rol="manager" />)
    await screen.findByText(/Compras sin factura electrónica/)
    expect(api.aplicarReglasFoto).toHaveBeenCalledTimes(1)
    const grupos = [...document.querySelectorAll('[data-grupo-proveedor]')]
    expect(grupos.map(g => g.getAttribute('data-grupo-proveedor'))).toEqual(['sup-m', 'sup-e'])
    expect(grupos[0].querySelectorAll('[data-foto]').length).toBe(2)   // la de septiembre, detrás de «Ver anteriores»
    const sel = screen.getByLabelText('Todo lo de Músicos ficticios va a') as HTMLSelectElement
    // solo cuentas de gasto (comida y bebida se inventarían) y «no es compra»
    expect([...sel.options].map(o => o.value)).toEqual(['', 'servicios', 'entretenimiento', 'no_compra'])
    expect(grupos[0].textContent).toContain('3 líneas')   // cuenta también la de más de 45 días: es lo que resuelve la base
    fireEvent.change(sel, { target: { value: 'entretenimiento' } })
    fireEvent.click(within(grupos[0] as HTMLElement).getByText('Aplicar a todo'))
    expect(vi.mocked(window.confirm).mock.calls[0][0]).toMatch(/Se resuelven ya 3 líneas de foto y las que lleguen después/)
    await waitFor(() => expect(api.crearReglaFoto).toHaveBeenCalledWith('local-a', 'sup-m', 'entretenimiento'))
    expect(await screen.findByText(/ya no se confirma línea por línea/)).toBeTruthy()
  })

  it('262 · si no se confirma, no se crea nada; «no es compra» va sin cuenta', async () => {
    H.cola = cola({ fotos: [{ location_id: 'local-a', document_id: 'dp', indice: 0, item: 0, estado: 'recibo_sin_fe', proveedor: 'x',
      fecha: '2026-11-24', moneda: 'CRC', descripcion: 'Pago ficticio', codigo: null, unidad: 'Sp', cantidad: 1, precio_unitario: 1000, total: 1000,
      supplier_id: 'sup-p', proveedor_ficha: 'Planilla ficticia' }] })
    render(<InvLineasCostos rol="contador" />)
    fireEvent.change(await screen.findByLabelText('Todo lo de Planilla ficticia va a'), { target: { value: 'no_compra' } })
    vi.mocked(window.confirm).mockReturnValueOnce(false)
    fireEvent.click(screen.getByText('Aplicar a todo'))
    expect(api.crearReglaFoto).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Aplicar a todo'))
    expect(vi.mocked(window.confirm).mock.calls[1][0]).toMatch(/no es compra/)
    await waitFor(() => expect(api.crearReglaFoto).toHaveBeenCalledWith('local-a', 'sup-p', 'no_compra'))
  })

  it('262 · «Proveedores que no son inventario»: la regla con sus líneas y «Deshacer»; el aviso de la unión de proveedores', async () => {
    H.cola = cola({
      reglas_foto: [{ id: 'r1', location_id: 'local-a', supplier_id: 'sup-m', proveedor: 'Músicos ficticios', destino: 'cuenta', cuenta: 'servicios',
                      en: '2026-12-12T10:00:00Z', rol: 'owner', lineas: 17 },
                    { id: 'r2', location_id: 'local-a', supplier_id: 'sup-p', proveedor: 'Planilla ficticia', destino: 'no_compra', cuenta: null,
                      en: '2026-12-12T10:00:00Z', rol: 'owner', lineas: 6 }],
      reglas_foto_avisos: [{ id: 'r0', location_id: 'local-a', supplier_id: 'sup-x', proveedor: 'Unido ficticio',
                             nota_baja: 'proveedor unido a uno con otra regla: manda la del que queda', baja_en: '2026-12-12T10:00:00Z' }],
    })
    render(<InvLineasCostos rol="owner" />)
    await screen.findByText(/Proveedores que no son inventario/)
    const bloque = document.querySelector('[data-bloque="reglas-foto"]') as HTMLElement
    expect(bloque.textContent).toContain('Proveedores que no son inventario (2)')
    expect(bloque.querySelector('[data-regla="r1"]')?.textContent).toContain('Músicos ficticios → Servicios · 17 líneas')
    expect(bloque.querySelector('[data-regla="r2"]')?.textContent).toContain('Planilla ficticia → No es compra')
    expect(bloque.querySelector('[data-aviso-regla="r0"]')?.textContent).toContain('manda la del que queda')
    fireEvent.click(within(bloque.querySelector('[data-regla="r1"]') as HTMLElement).getByText('Deshacer'))
    expect(vi.mocked(window.confirm).mock.calls[0][0]).toMatch(/Sus 17 línea\(s\) vuelven/)
    await waitFor(() => expect(api.quitarReglaFoto).toHaveBeenCalledWith('r1'))
  })

  it('262 · una foto sin proveedor del pago no trae el botón (no hay a quién aplicar la regla)', async () => {
    H.cola = cola({ fotos: [{ location_id: 'local-a', document_id: 'ds', indice: 0, item: 0, estado: 'recibo_sin_fe', proveedor: 'Sin ficha',
      fecha: '2026-11-24', moneda: 'CRC', descripcion: 'Algo suelto', codigo: null, unidad: 'Ud', cantidad: 1, precio_unitario: 1000, total: 1000 }] })
    render(<InvLineasCostos rol="owner" />)
    expect(await screen.findByLabelText('Destino de la foto Algo suelto')).toBeTruthy()
    expect(document.querySelector('[data-regla-proveedor]')).toBeNull()
  })
})
