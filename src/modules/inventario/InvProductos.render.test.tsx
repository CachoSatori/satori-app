// @vitest-environment happy-dom
// «🧮 Líneas y costos» → «Productos»: catálogo con buscador, asociaciones vigentes de un producto y «Cambiar» (corregir
// una asociación ya aceptada por inv_linea_resolver, que reemplaza la regla). Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { CostoProducto, ProductoCat } from '../../shared/fe/costos'
import type { DetalleProducto } from '../../shared/api/invCompras'
import type { Asociacion } from '../../shared/fe/productosAsociaciones'

const H = vi.hoisted(() => ({ det: null as unknown }))
const api = vi.hoisted(() => ({
  getDetalleProducto: vi.fn(async () => ({ ok: true, data: H.det })),
  crearProducto: vi.fn(async () => ({ ok: true, data: { resultado: 'creado', id: 'p-nuevo' } })),
  resolverLinea: vi.fn(async () => ({ ok: true, data: { resultado: 'asociada', lineas: 3 } })),
  getFacturasPorAsociar: vi.fn(),
  getReasignaciones: vi.fn(async () => ({ ok: true, data: [] })),
  verReasignar: vi.fn(),
  reasignarProducto: vi.fn(),
  deshacerReasignacion: vi.fn(),
  registrarAsociarIgual: vi.fn(async () => ({ registrado: false })),
  reintentarAsociarIgual: vi.fn(),
}))
vi.mock('../../shared/api/fichaProducto', async () => (await import('./ficha.testutil')).lecturasFalsas())
vi.mock('../../shared/api/invCompartidos', () => ({ compartidosLeer: vi.fn(async () => ({ ok: true, data: [] })), compartirProducto: vi.fn() }))   // 304
vi.mock('../../shared/api/invCompras', () => api)

import { abrirSeccion } from './ficha.testutil'
import InvProductos from './InvProductos'

const PROV = '999000000007'
const costo = (id: string, nombre: string, o: Partial<CostoProducto> = {}): CostoProducto => ({
  id, location_id: 'local-a', nombre, unidad: 'botella', area: 'barra', categoria: 'licores', cuenta_pl: 'licores', activo: true,
  costo_manual: null, ultimo: 3000, ultimo_fecha: '2026-11-20', ultimo_proveedor: 'Proveedor ficticio', promedio_90: 3100, compras_90: 2,
  cantidad_30d: 4, referencia: 3100, fuente: 'promedio_90', sin_precio: false, ...o,
})
const costos = [costo('pX', 'Sirope de goma'), costo('pY', 'Ron de coco'), costo('pZ', 'Limón ácido', { unidad: 'g', categoria: 'alimentos' })]
const prods: ProductoCat[] = costos.map(c => ({ id: c.id, location_id: c.location_id, nombre: c.nombre, unidad: c.unidad, area: c.area, categoria: c.categoria, cuenta_pl: c.cuenta_pl }))
const cuentas = [{ id: 'licores', nombre: 'Licores', tipo: 'costo_ventas', finance_account_id: null },
                 { id: 'servicios', nombre: 'Servicios', tipo: 'gasto_operativo', finance_account_id: null }]
const regla = (o: Partial<Asociacion> = {}): Asociacion => ({
  id: 'r1', location_id: 'local-a', proveedor: PROV, llave: 'd|2208|ron coco lt|unid', codigo_comercial: null, cabys: '2208',
  detalle_norm: 'ron coco lt', unidad: 'unid', producto_id: 'pX', factor: 1, creado_en: '2026-11-30T20:00:00Z', creado_rol: 'owner', ...o,
})
const detalle = (asociaciones: Asociacion[]): DetalleProducto => ({
  asociaciones,
  compras: [{ id: 'm1', fecha: '2026-11-28', proveedor: PROV, proveedor_nombre: 'Distribuidora ficticia', cantidad: 6, cantidad_original: 6,
              unidad_original: 'unid', costo_crc: 9000, factor_usado: 1, estado: 'a_confirmar', regla_id: 'r1', origen: 'fe' }],
  comprasPorRegla: new Map([['r1', 3]]),
  nombreProveedor: new Map([[PROV, 'Distribuidora ficticia']]),
})
const onHecho = vi.fn()
const montar = (rol = 'owner', lista = costos) =>
  render(<InvProductos costos={lista} productos={prods} cuentas={cuentas} rol={rol} local={() => ''} onHecho={onHecho} />)
const abrir = async (nombre: string) => {
  const fila = screen.getByText(nombre).closest('tr') as HTMLElement
  fireEvent.click(within(fila).getByText('Abrir'))
  abrirSeccion('compra')
  return screen.findByText('Líneas de proveedor asociadas a este producto')
}

beforeEach(() => { H.det = detalle([regla()]); window.confirm = vi.fn(() => true) })
afterEach(() => vi.clearAllMocks())

describe('InvProductos · lista', () => {
  it('muestra nombre, unidad, categoría, costo vigente y último; el buscador filtra sin acentos ni mayúsculas', () => {
    montar()
    const tabla = screen.getByRole('table', { name: 'Productos del catálogo' })
    expect([...tabla.querySelectorAll('[data-fila-producto]')].map(x => x.getAttribute('data-fila-producto'))).toEqual(['pZ', 'pY', 'pX'])
    expect(tabla.querySelector('[data-fila-producto="pY"]')?.textContent).toContain('₡3.100')
    fireEvent.change(screen.getByLabelText('Buscar producto'), { target: { value: 'LIMON' } })
    expect([...document.querySelectorAll('[data-fila-producto]')].map(x => x.getAttribute('data-fila-producto'))).toEqual(['pZ'])
    fireEvent.change(screen.getByLabelText('Buscar producto'), { target: { value: 'coco ron' } })
    expect([...document.querySelectorAll('[data-fila-producto]')].map(x => x.getAttribute('data-fila-producto'))).toEqual(['pY'])
    fireEvent.change(screen.getByLabelText('Buscar producto'), { target: { value: 'nada así' } })
    expect(screen.getByText('Ningún producto con «nada así».')).toBeTruthy()
  })

  it('al abrir: asociaciones vigentes (proveedor, detalle, factor, desde, quién) y últimas compras', async () => {
    montar()
    await abrir('Sirope de goma')
    expect(api.getDetalleProducto).toHaveBeenCalledWith('pX')
    const a = document.querySelector('[data-asociacion="r1"]') as HTMLElement
    expect(a.textContent).toContain('Distribuidora ficticia')
    expect(a.textContent).toContain('«ron coco lt»')
    expect(a.textContent).toContain('1 «unid» = 1')
    expect(a.textContent).toContain('desde 2026-11-30')
    expect(a.textContent).toContain('la asoció: owner')
    expect(a.textContent).toContain('3 compras cuentan')
    expect(screen.getByRole('list', { name: 'Últimas compras del producto' }).textContent).toContain('a confirmar')
  })
})

describe('InvProductos · «Cambiar»', () => {
  it('llama al resolver con (local, proveedor, llave) de la regla, tras la confirmación con N, X e Y; después relee', async () => {
    montar()
    await abrir('Sirope de goma')
    fireEvent.click(screen.getByText('Cambiar'))
    fireEvent.change(screen.getByLabelText('Producto para ron coco lt'), { target: { value: 'pY' } })
    fireEvent.click(screen.getByText('Guardar cambio'))
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('Las 3 compras de esta línea pasan de «Sirope de goma» (× 1) a «Ron de coco» (× 1) y se recalcula el costo'))
    await waitFor(() => expect(api.resolverLinea).toHaveBeenCalledTimes(1))
    expect(api.resolverLinea).toHaveBeenCalledWith(
      { local: 'local-a', proveedor: PROV, codigo: null, cabys: '2208', detalle: 'ron coco lt', unidad: 'unid' }, 'producto', 'pY', 1, null)
    await waitFor(() => expect(onHecho).toHaveBeenCalledTimes(1))
    // La relectura de la ficha sale del efecto que dispara `vuelta`, DESPUÉS del commit en que se llama a `onHecho`:
    // se espera, no se supone (R43).
    await waitFor(() => expect(api.getDetalleProducto).toHaveBeenCalledTimes(2))
    expect(screen.getByRole('status').textContent).toContain('quedó reasociada')
  })

  it('si no se confirma, no se llama a nada', async () => {
    vi.mocked(window.confirm).mockReturnValue(false)
    montar()
    await abrir('Sirope de goma')
    fireEvent.click(screen.getByText('Cambiar'))
    fireEvent.change(screen.getByLabelText('Producto para ron coco lt'), { target: { value: 'pY' } })
    fireEvent.click(screen.getByText('Guardar cambio'))
    expect(window.confirm).toHaveBeenCalled()
    expect(api.resolverLinea).not.toHaveBeenCalled()
    expect(onHecho).not.toHaveBeenCalled()
  })

  it('sin cambio (mismo producto y factor) «Guardar cambio» queda apagado', async () => {
    montar()
    await abrir('Sirope de goma')
    fireEvent.click(screen.getByText('Cambiar'))
    expect((screen.getByText('Guardar cambio') as HTMLButtonElement).disabled).toBe(true)
  })

  it('con código comercial: manda el código y la unidad de la regla; a una cuenta, destino «cuenta»', async () => {
    H.det = detalle([regla({ llave: 'c|R-77|caja', codigo_comercial: 'R-77', cabys: null, detalle_norm: 'otro detalle', unidad: 'caja' })])
    montar()
    await abrir('Sirope de goma')
    fireEvent.click(screen.getByText('Cambiar'))
    fireEvent.change(screen.getByLabelText('Qué es otro detalle'), { target: { value: 'cuenta' } })
    fireEvent.change(screen.getByLabelText('Cuenta para otro detalle'), { target: { value: 'servicios' } })
    fireEvent.click(screen.getByText('Guardar cambio'))
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('a la cuenta «Servicios»'))
    await waitFor(() => expect(api.resolverLinea).toHaveBeenCalledWith(
      { local: 'local-a', proveedor: PROV, codigo: 'R-77', cabys: null, detalle: 'otro detalle', unidad: 'caja' }, 'cuenta', null, null, 'servicios'))
  })

  it('factor «1.000» tecleado: pregunta mil o uno y no se guarda hasta elegir', async () => {
    montar()
    await abrir('Sirope de goma')
    fireEvent.click(screen.getByText('Cambiar'))
    fireEvent.change(screen.getByLabelText('Producto para ron coco lt'), { target: { value: 'pZ' } })   // botella → g: factor a escribir
    fireEvent.change(screen.getByLabelText('Factor de la asociación de ron coco lt'), { target: { value: '1.000' } })
    expect(document.querySelector('[data-duda-miles="Factor"]')).not.toBeNull()
    // pieza 2: «Limón ácido» no se parece a «ron coco lt» → aviso de nombre; sin el factor no se ofrece «Asociar igual»
    expect(document.querySelector('[data-bloque="guarda-presentacion"]')?.getAttribute('data-aviso')).toBe('nombre')
    expect(screen.queryByText('Asociar igual')).toBeNull()
    expect(api.resolverLinea).not.toHaveBeenCalled()
    fireEvent.click(within(document.querySelector('[data-duda-miles="Factor"]') as HTMLElement).getByText(/^1000 /))
    fireEvent.click(screen.getByText('Asociar igual'))
    expect(api.resolverLinea).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Sí, asociar igual'))
    await waitFor(() => expect(api.resolverLinea).toHaveBeenCalledWith(expect.anything(), 'producto', 'pZ', 1000, null))
  })

  it('tope del factor: más de 100 000 no se guarda', async () => {
    montar()
    await abrir('Sirope de goma')
    fireEvent.click(screen.getByText('Cambiar'))
    fireEvent.change(screen.getByLabelText('Factor de la asociación de ron coco lt'), { target: { value: '250000' } })
    expect((screen.getByText('Guardar cambio') as HTMLButtonElement).disabled).toBe(true)
  })

  it('producto nuevo: crea y después reasocia (mismo camino que «Por factura»)', async () => {
    montar()
    await abrir('Sirope de goma')
    fireEvent.click(screen.getByText('Cambiar'))
    fireEvent.change(screen.getByLabelText('Qué es ron coco lt'), { target: { value: 'nuevo' } })
    const de = 'de la asociación de ron coco lt'
    fireEvent.change(screen.getByLabelText(`Nombre del producto nuevo ${de}`), { target: { value: 'Ron coco litro' } })
    fireEvent.change(screen.getByLabelText(`Unidad del producto nuevo ${de}`), { target: { value: 'botella' } })
    fireEvent.change(screen.getByLabelText(`Categoría del producto nuevo ${de}`), { target: { value: 'licores' } })
    fireEvent.change(screen.getByLabelText(`Cuenta del producto nuevo ${de}`), { target: { value: 'licores' } })
    fireEvent.click(screen.getByText('Guardar cambio'))
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('el producto nuevo «Ron coco litro» (× 1)'))
    await waitFor(() => expect(api.resolverLinea).toHaveBeenCalledWith(expect.anything(), 'producto', 'p-nuevo', 1, null))
    expect(api.crearProducto).toHaveBeenCalledTimes(1)
  })

  it('si la base rechaza, lo dice y no relee como si estuviera hecho', async () => {
    api.resolverLinea.mockResolvedValueOnce({ ok: false, error: 'No tenés permiso para esto (o ese local no es tuyo).' } as never)
    montar('manager')
    await abrir('Sirope de goma')
    fireEvent.click(screen.getByText('Cambiar'))
    fireEvent.change(screen.getByLabelText('Producto para ron coco lt'), { target: { value: 'pY' } })
    fireEvent.click(screen.getByText('Guardar cambio'))
    expect(await screen.findByText('No tenés permiso para esto (o ese local no es tuyo).')).toBeTruthy()
    expect(onHecho).not.toHaveBeenCalled()
  })

  it.each(['owner', 'contador', 'manager'])('%s ve «Cambiar»', async rol => {
    montar(rol)
    await abrir('Sirope de goma')
    expect(screen.queryByText('Cambiar')).not.toBeNull()
  })
  it.each(['cajero', 'salonero', ''])('rol «%s» (sin permiso) no ve «Cambiar»', async rol => {
    montar(rol)
    await abrir('Sirope de goma')
    expect(document.querySelector('[data-asociacion="r1"]')).not.toBeNull()
    expect(screen.queryByText('Cambiar')).toBeNull()
  })

  it('si la llave guardada no se reproduce, no ofrece «Cambiar» (nunca crea una regla con otra llave)', async () => {
    H.det = detalle([regla({ llave: 'd|2208|otra cosa|unid' })])
    montar()
    await abrir('Sirope de goma')
    expect(screen.queryByText('Cambiar')).toBeNull()
    expect(screen.getByText(/no se puede cambiar desde acá/)).toBeTruthy()
  })
})

describe('InvProductos · volumen (P2, fixtures ficticios)', () => {
  it('~300 productos y ~1500 asociaciones: lista, buscador y ficha', async () => {
    const muchos = Array.from({ length: 300 }, (_, i) => costo(`p${i}`, `Producto ficticio ${String(i).padStart(3, '0')}`))
    const asoc = Array.from({ length: 1500 }, (_, i) => regla({ id: `r${i}`, llave: `c|C-${i}|unid`, codigo_comercial: `C-${i}`, detalle_norm: `linea ${i}` }))
    H.det = { ...detalle(asoc), comprasPorRegla: new Map(asoc.map((a, i) => [a.id, i % 7])) }
    let t0 = performance.now()
    montar('owner', muchos)
    const tLista = performance.now() - t0
    expect(document.querySelectorAll('[data-fila-producto]').length).toBe(60)   // 27-dic: el resto, con «Ver todos»
    fireEvent.click(screen.getByRole('button', { name: 'Ver todos (300)' }))
    expect(document.querySelectorAll('[data-fila-producto]').length).toBe(300)
    t0 = performance.now()
    fireEvent.change(screen.getByLabelText('Buscar producto'), { target: { value: '12' } })
    const tBuscar = performance.now() - t0
    expect(document.querySelectorAll('[data-fila-producto]').length).toBe(13)   // 012, 112, 120–129, 212
    t0 = performance.now()
    fireEvent.change(screen.getByLabelText('Buscar producto'), { target: { value: '' } })
    fireEvent.click(within(screen.getByText('Producto ficticio 000').closest('tr') as HTMLElement).getByText('Abrir'))
    abrirSeccion('compra')
    await screen.findByText('Líneas de proveedor asociadas a este producto')
    const tFicha = performance.now() - t0
    expect(document.querySelectorAll('[data-asociacion]').length).toBe(1500)
    console.info(`P2 InvProductos (happy-dom): lista 300 = ${tLista.toFixed(0)} ms · buscar = ${tBuscar.toFixed(0)} ms · ficha 1500 asociaciones = ${tFicha.toFixed(0)} ms`)
    expect(tLista + tBuscar + tFicha).toBeLessThan(20000)
  }, 30000)
})
