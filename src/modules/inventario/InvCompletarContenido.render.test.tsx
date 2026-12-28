// @vitest-environment happy-dom
// Contenido por unidad, pieza 4 (SPEC-contenido-por-unidad §4; mig 222): «Completar contenido» dentro de «🧮 Líneas y
// costos», por rol (D6-bis): owner y contador todo; manager completa y deshace lo suyo, sin «No va en recetas» ni «Pasar a
// otro»; cajero no la ve. Un toque guarda y la fila sale; «Deshacer» vuelve a vacío. Datos FICTICIOS.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Cola, CostoProducto } from '../../shared/fe/costos'
import type { ArticuloPendiente } from '../../shared/fe/completarContenido'

const HOY = '2026-12-04'
const H = vi.hoisted(() => ({ pendientes: [] as unknown[], costos: [] as unknown[], cola: null as unknown }))
const api = vi.hoisted(() => ({
  sincronizarCompras: vi.fn(async () => ({ ok: true, data: {} })),
  aplicarReglasFoto: vi.fn(async () => ({ ok: true, data: { lineas: 0 } })),   // 262
  getCola: vi.fn(async () => ({ ok: true, data: H.cola })),
  getCostos: vi.fn(async () => ({ ok: true, data: { hoy: '2026-12-04', productos: H.costos } })),
  getAvisosPrecio: vi.fn(async () => ({ ok: true, data: [] })),
  getContenidoPendientes: vi.fn(async () => ({ ok: true, data: { hoy: '2026-12-04', rol: 'owner', faltan: H.pendientes.length, productos: H.pendientes } })),
  guardarContenido: vi.fn(async () => ({ ok: true, data: { resultado: 'guardado' } })),
  resolverLinea: vi.fn(), crearProducto: vi.fn(), activarProducto: vi.fn(), descartarMovimiento: vi.fn(), costoManual: vi.fn(),
  confirmarFoto: vi.fn(), confirmarMovimiento: vi.fn(), avisoVisto: vi.fn(),
  getFacturasPorAsociar: vi.fn(async () => ({ ok: true, data: { facturas: [], reglas: [], reglasCuenta: [], sinFactura: 0 } })),
  registrarAsociarIgual: vi.fn(async () => ({ registrado: false })), reintentarAsociarIgual: vi.fn(),
  getDetalleProducto: vi.fn(async () => ({ ok: true, data: { asociaciones: [], compras: [], comprasPorRegla: new Map(), nombreProveedor: new Map() } })),
  getReasignaciones: vi.fn(async () => ({ ok: true, data: [] })),
  verReasignar: vi.fn(), reasignarProducto: vi.fn(), deshacerReasignacion: vi.fn(),
}))
vi.mock('../../shared/api/fichaProducto', async () => (await import('./ficha.testutil')).lecturasFalsas())
vi.mock('../../shared/api/invCompartidos', () => ({ compartidosLeer: vi.fn(async () => ({ ok: true, data: [] })), compartirProducto: vi.fn() }))   // 304
vi.mock('../../shared/api/invCompras', () => api)
vi.mock('../../shared/api/locales', () => ({ getLocalesCorreo: vi.fn(async () => [{ id: 'local-a', name: 'Local A' }]) }))

import { abrirSeccion } from './ficha.testutil'
import InvLineasCostos from './InvLineasCostos'

const art = (o: Partial<ArticuloPendiente> & { id: string; nombre: string }): ArticuloPendiente => ({
  location_id: 'local-a', unidad: 'botella', area: 'cocina', categoria: 'alimentos', monto_30d: 0, lineas: [], ...o,
})
const lineaAceite = {
  fe_comprobante_id: 'c1', numero_linea: 1, fecha: '2026-11-28', proveedor: '3101000001', llave: 'c|X|unid', factor: 1,
  detalle: 'ACEITE SESAMO TOSTADO 500ML', codigo: null, unidad: 'Unid', unidad_comercial: null, cabys: '2163000000000',
}
const costo = (id: string, nombre: string, o: Partial<CostoProducto> = {}): CostoProducto => ({
  id, location_id: 'local-a', nombre, unidad: 'botella', area: 'cocina', categoria: 'alimentos', cuenta_pl: 'alimentos', activo: true,
  costo_manual: null, ultimo: null, ultimo_fecha: null, ultimo_proveedor: null, promedio_90: null, compras_90: 0, cantidad_30d: 0,
  referencia: null, fuente: null, sin_precio: true, unidad_base: null, contenido_base: null, ...o,
})
const cola = (): Cola => ({
  hoy: HOY, rol: 'owner', grupos: [], historico: [], fotos: [], a_confirmar: [], sin_cantidad: [], sin_fecha: [], costo_cero: [],
  servicios_producto: [], gastos_emisor: [], productos: [], cuentas: [],
})

beforeEach(() => {
  H.cola = cola()
  H.pendientes = [
    art({ id: 'pAc', nombre: 'Aceite de sésamo', lineas: [lineaAceite], monto_30d: 10 }),
    art({ id: 'pVi', nombre: 'Vino blanco seco', categoria: 'vinos' }),
    art({ id: 'pBo', nombre: 'Bolsa de basura', unidad: 'ud', categoria: 'insumos' }),
  ]
  H.costos = [costo('pAc', 'Aceite de sésamo'), costo('pVi', 'Vino blanco seco', { categoria: 'vinos' }),
    costo('pBo', 'Bolsa de basura', { unidad: 'ud', categoria: 'insumos' }), costo('pLi', 'Licor ficticio', { unidad_base: 'ml', contenido_base: 750 })]
  window.confirm = vi.fn(() => true)
})
afterEach(() => vi.clearAllMocks())

const abrirLista = async () => {
  fireEvent.click(await screen.findByText(/Completar contenido · faltan 3/))
  return document.querySelector('[data-bloque="completar-contenido"]') as HTMLElement
}
const prods = () => document.querySelector('[data-bloque="productos"]') as HTMLElement
const filaDe = (id: string) => document.querySelector(`[data-fila-contenido="${id}"]`) as HTMLElement

describe('Completar contenido · owner y contador', () => {
  it('owner: franja → lista en el mismo lugar (sin pestaña nueva), orden §4.3, insumos plegados; un toque guarda y la fila sale; Deshacer vuelve a vacío', async () => {
    render(<InvLineasCostos rol="owner" />)
    const lista = await abrirLista()
    expect(api.getContenidoPendientes).toHaveBeenCalledWith(null)
    expect(screen.getAllByRole('tab').map(t => t.textContent)).toEqual(['Por factura', 'Productos'])
    expect([...lista.querySelectorAll('[data-fila-contenido]')].map(x => x.getAttribute('data-fila-contenido'))).toEqual(['pAc', 'pVi'])
    expect(filaDe('pAc').textContent).toContain('Sugerencia de la factura del 2026-11-28 (hace 6 días)')
    expect(filaDe('pBo')).toBeNull()
    fireEvent.click(within(lista).getByText('Insumos (1): limpieza, descartables y demás'))
    expect(within(filaDe('pBo')).getByText('No va en recetas')).toBeTruthy()
    // un toque
    fireEvent.click(within(filaDe('pAc')).getByText('Sí, 500 ml'))
    await waitFor(() => expect(api.guardarContenido).toHaveBeenCalledWith('pAc', 'ml', 500, 'factura', expect.stringContaining('500 ml')))
    await waitFor(() => expect(filaDe('pAc')).toBeNull())
    // ronda 2: el ítem cambia en el lugar; solo se releen los costos (ni la lista entera ni toda la pantalla)
    await waitFor(() => expect(api.getCostos).toHaveBeenCalledTimes(2))
    expect(api.getContenidoPendientes).toHaveBeenCalledTimes(1)
    expect(api.getCola).toHaveBeenCalledTimes(1)
    expect(lista.querySelector('.vt-sl')?.textContent).toBe('Completar contenido · faltan 2')
    const reciente = document.querySelector('[data-reciente="pAc"]') as HTMLElement
    expect(reciente.textContent).toContain('«Aceite de sésamo» = 500 ml')
    fireEvent.click(within(reciente).getByText('Deshacer'))
    await waitFor(() => expect(api.guardarContenido).toHaveBeenLastCalledWith('pAc', null, null, null, null))
    expect(await screen.findByText('Listo: «Aceite de sésamo» volvió a la lista, sin contenido.')).toBeTruthy()
    // vuelve a la lista sin pedirla de nuevo
    await waitFor(() => expect(filaDe('pAc')).toBeTruthy())
    expect(api.getContenidoPendientes).toHaveBeenCalledTimes(1)
    expect(lista.querySelector('.vt-sl')?.textContent).toBe('Completar contenido · faltan 3')
  })

  it('ronda 2 · si la base rechaza el guardado, el aviso lo dice y la fila queda (sin «Deshacer»)', async () => {
    api.guardarContenido.mockImplementationOnce(async () => ({ ok: false, error: 'Artículo inactivo: activalo antes de completar o cambiar su contenido' }) as never)
    render(<InvLineasCostos rol="owner" />)
    await abrirLista()
    fireEvent.click(within(filaDe('pAc')).getByText('Sí, 500 ml'))
    const aviso = await screen.findByText('Artículo inactivo: activalo antes de completar o cambiar su contenido')
    expect(aviso.closest('[role="status"]')).toBeTruthy()
    expect(filaDe('pAc')).toBeTruthy()
    expect(document.querySelector('[data-reciente="pAc"]')).toBeNull()
  })

  it('ronda 2 · si «Deshacer» falla, el aviso lo dice y el «Deshacer» sigue a mano', async () => {
    render(<InvLineasCostos rol="manager" />)
    await abrirLista()
    fireEvent.click(within(filaDe('pAc')).getByText('Sí, 500 ml'))
    const reciente = (await screen.findByText(/«Aceite de sésamo» = 500 ml/)).closest('[data-reciente]') as HTMLElement
    api.guardarContenido.mockImplementationOnce(async () => ({ ok: false, error: 'No tenés permiso para esto (o ese local no es tuyo).' }) as never)
    fireEvent.click(within(reciente).getByText('Deshacer'))
    expect(await screen.findByText('No tenés permiso para esto (o ese local no es tuyo).')).toBeTruthy()
    expect(document.querySelector('[data-reciente="pAc"]')).toBeTruthy()
    expect(filaDe('pAc')).toBeNull()
  })

  it('contador: «No va en recetas» guarda origen no_aplica; «Pasar a otro…» abre la ficha del artículo con «Pasar a otro artículo»', async () => {
    render(<InvLineasCostos rol="contador" />)
    const lista = await abrirLista()
    fireEvent.click(within(lista).getByText(/^Insumos \(1\)/))
    fireEvent.click(within(filaDe('pBo')).getByText('No va en recetas'))
    await waitFor(() => expect(api.guardarContenido).toHaveBeenCalledWith('pBo', null, null, 'no_aplica', null))
    fireEvent.click(within(filaDe('pVi')).getByText('Pasar a otro…'))
    expect(await screen.findByText('Fusionar con otro artículo…')).toBeTruthy()
    expect(document.querySelector('[data-ficha-producto="pVi"]')).toBeTruthy()
    expect(document.querySelector('[data-bloque="completar-contenido"]')).toBeNull()
  })

  it('lo elegido que contradice sus facturas avisa y pide un segundo toque (la guarda única, al revés)', async () => {
    render(<InvLineasCostos rol="owner" />)
    await abrirLista()
    fireEvent.click(within(filaDe('pAc')).getByText('Otro…'))
    fireEvent.change(within(filaDe('pAc')).getByLabelText('Contenido de Aceite de sésamo'), { target: { value: '750' } })
    fireEvent.click(within(filaDe('pAc')).getByText('Guardar'))
    const aviso = await within(filaDe('pAc')).findByRole('alert')
    expect(aviso.textContent).toMatch(/la factura dice 500 ml/)
    expect(api.guardarContenido).not.toHaveBeenCalled()
    fireEvent.click(within(aviso).getByText('Guardar igual'))
    await waitFor(() => expect(api.guardarContenido).toHaveBeenCalledWith('pAc', 'ml', 750, 'manual', null))
  })

  it('«Otro…»: muestra «1 botella = 1,8 L» antes de guardar y «1.250» pregunta miles o decimal', async () => {
    render(<InvLineasCostos rol="owner" />)
    await abrirLista()
    const f = filaDe('pVi')
    fireEvent.click(within(f).getByText('Otro…'))
    fireEvent.change(within(f).getByLabelText('Unidad del contenido de Vino blanco seco'), { target: { value: 'L' } })
    fireEvent.change(within(f).getByLabelText('Contenido de Vino blanco seco'), { target: { value: '1,8' } })
    expect(f.querySelector('[data-vista-previa]')?.textContent).toBe('1 botella = 1,8 L')
    fireEvent.change(within(f).getByLabelText('Unidad del contenido de Vino blanco seco'), { target: { value: 'ml' } })
    fireEvent.change(within(f).getByLabelText('Contenido de Vino blanco seco'), { target: { value: '1.250' } })
    fireEvent.click(within(f).getByText('Guardar'))
    expect(await within(f).findByText(/¿.*\?/)).toBeTruthy()
    expect(api.guardarContenido).not.toHaveBeenCalled()
  })

  it('la ficha muestra el contenido; owner lo cambia, el manager solo lo ve', async () => {
    const { unmount } = render(<InvLineasCostos rol="owner" />)
    fireEvent.click(await screen.findByRole('tab', { name: 'Productos' }))
    fireEvent.click(within(prods().querySelector('[data-fila-producto="pLi"]') as HTMLElement).getByText('Abrir'))
    abrirSeccion('cambiar')
    const bloque = await waitFor(() => { const e = document.querySelector('[data-bloque="contenido-ficha"]'); expect(e).toBeTruthy(); return e as HTMLElement })
    expect(bloque.textContent).toContain('1 botella = 750 ml')
    expect(within(bloque).getByText('Cambiar contenido')).toBeTruthy()
    unmount()
    render(<InvLineasCostos rol="manager" />)
    fireEvent.click(await screen.findByRole('tab', { name: 'Productos' }))
    fireEvent.click(within(prods().querySelector('[data-fila-producto="pLi"]') as HTMLElement).getByText('Abrir'))
    abrirSeccion('cambiar')
    const b2 = await waitFor(() => { const e = document.querySelector('[data-bloque="contenido-ficha"]'); expect(e).toBeTruthy(); return e as HTMLElement })
    expect(b2.textContent).toContain('1 botella = 750 ml')
    expect(within(b2).queryByText('Cambiar contenido')).toBeNull()
    expect(within(b2).queryByText('Quitar')).toBeNull()
  })

  it('filtro «Solo sin contenido» en Productos', async () => {
    render(<InvLineasCostos rol="owner" />)
    fireEvent.click(await screen.findByRole('tab', { name: 'Productos' }))
    fireEvent.click(await screen.findByLabelText(/Solo sin contenido \(3\)/))
    expect(prods().querySelector('[data-fila-producto="pLi"]')).toBeNull()
    expect(prods().querySelector('[data-fila-producto="pAc"]')).toBeTruthy()
  })
})

describe('Completar contenido · manager y cajero (D6-bis)', () => {
  it('manager: completa con sugerencia u «Otro…» y deshace; NO ve «No va en recetas» ni «Pasar a otro…»', async () => {
    render(<InvLineasCostos rol="manager" />)
    const lista = await abrirLista()
    expect(within(lista).queryByText('Pasar a otro…')).toBeNull()
    fireEvent.click(within(lista).getByText(/^Insumos \(1\)/))
    expect(within(filaDe('pBo')).queryByText('No va en recetas')).toBeNull()
    expect([...filaDe('pBo').querySelectorAll('[data-accion]')].map(b => b.getAttribute('data-accion'))).toEqual(['por_unidad', 'otro'])
    expect(lista.textContent).toContain('lo corrige el owner o el contador')
    fireEvent.click(within(filaDe('pVi')).getByText('Otro…'))
    fireEvent.change(within(filaDe('pVi')).getByLabelText('Contenido de Vino blanco seco'), { target: { value: '700' } })
    fireEvent.click(within(filaDe('pVi')).getByText('Guardar'))
    await waitFor(() => expect(api.guardarContenido).toHaveBeenCalledWith('pVi', 'ml', 700, 'manual', null))
    expect(within(document.querySelector('[data-reciente="pVi"]') as HTMLElement).getByText('Deshacer')).toBeTruthy()
  })

  it.each(['cajero', 'salonero', ''])('rol «%s»: no pide la lista ni ve la franja', async rol => {
    render(<InvLineasCostos rol={rol} />)
    await screen.findByRole('tab', { name: 'Por factura' })
    expect(api.getContenidoPendientes).not.toHaveBeenCalled()
    expect(screen.queryByText(/Completar contenido/)).toBeNull()
  })

  it.each([
    ['tira', async () => { throw new Error('red') }],
    ['devuelve error', async () => ({ ok: false, error: 'No se pudo leer la lista de contenido.' })],
  ])('ronda 2 · si la lista %s: el resto sigue, la franja dice «No se pudo cargar lo pendiente» y «Reintentar» la trae', async (_, falla) => {
    api.getContenidoPendientes.mockImplementationOnce(falla as never)
    render(<InvLineasCostos rol="owner" />)
    await screen.findByRole('tab', { name: 'Por factura' })
    const franja = await waitFor(() => { const e = document.querySelector('[data-franja="completar-contenido-error"]'); expect(e).toBeTruthy(); return e as HTMLElement })
    expect(franja.textContent).toContain('No se pudo cargar lo pendiente')
    expect(screen.queryByText(/Completar contenido · faltan/)).toBeNull()
    fireEvent.click(within(franja).getByText('Reintentar'))
    expect(await screen.findByText(/Completar contenido · faltan 3/)).toBeTruthy()
    expect(document.querySelector('[data-franja="completar-contenido-error"]')).toBeNull()
  })

  it('ronda 2 · sin la lista, la ficha de un artículo vacío dice «sin comprobar» y no ofrece acciones; uno con contenido sigue igual', async () => {
    api.getContenidoPendientes.mockImplementationOnce(async () => ({ ok: false, error: 'x' }) as never)
    render(<InvLineasCostos rol="owner" />)
    fireEvent.click(await screen.findByRole('tab', { name: 'Productos' }))
    expect(screen.queryByLabelText(/Solo sin contenido/)).toBeNull()
    fireEvent.click(within(prods().querySelector('[data-fila-producto="pAc"]') as HTMLElement).getByText('Abrir'))
    abrirSeccion('cambiar')
    const b = await waitFor(() => { const e = document.querySelector('[data-bloque="contenido-ficha"]'); expect(e).toBeTruthy(); return e as HTMLElement })
    expect(b.textContent).toContain('sin comprobar')
    expect(b.textContent).not.toContain('no va en recetas')
    expect(b.querySelectorAll('button')).toHaveLength(0)
    fireEvent.click(screen.getByText('‹ Productos'))
    fireEvent.click(within(prods().querySelector('[data-fila-producto="pLi"]') as HTMLElement).getByText('Abrir'))
    abrirSeccion('cambiar')
    const b2 = await waitFor(() => { const e = document.querySelector('[data-ficha-producto="pLi"] [data-bloque="contenido-ficha"]'); expect(e).toBeTruthy(); return e as HTMLElement })
    expect(b2.textContent).toContain('1 botella = 750 ml')
    expect(within(b2).getByText('Cambiar contenido')).toBeTruthy()
  })
})

describe('residual de 312/314: las guardas reciben el catálogo CON contenido', () => {
  it('Por factura, Productos y Fotos usan `productos` (conContenido), no `cola.productos`', () => {
    const lc = readFileSync(join(__dirname, 'InvLineasCostos.tsx'), 'utf8')
    // la cuenta vive en lo que comparten la pantalla vieja, «Pendientes» y «Productos» (28-dic)
    expect(readFileSync(join(__dirname, 'useLineasCostos.ts'), 'utf8')).toContain('conContenido(cola?.productos ?? [], costos)')
    expect(lc).not.toMatch(/productos=\{cola\.productos/)
    expect(lc).toMatch(/<InvPorFactura[^>]*productos=\{productos\}/)
    expect(lc).toMatch(/<InvProductos[^>]*productos=\{productos\}/)
    expect(lc).toMatch(/productos=\{productos\.filter\(p => p\.location_id === f\.location_id\)\}/)
  })
})

describe('«Completar contenido» no tiene pestaña propia (2-dic); las de Inventario, las que decidió el dueño el 28-dic', () => {
  it('12 pestañas: las 10 de antes más «Pendientes» y «Productos»; «Líneas y costos» con sus 2 vistas', () => {
    const mod = readFileSync(join(__dirname, 'InventarioModule.tsx'), 'utf8')
    const tabs = mod.slice(mod.indexOf('const TABS'), mod.indexOf(']\n', mod.indexOf('const TABS')))
    expect([...tabs.matchAll(/\{ id: '/g)].length).toBe(12)
    expect(mod).not.toMatch(/contenido/i)
    const lc = readFileSync(join(__dirname, 'InvLineasCostos.tsx'), 'utf8')
    expect(lc).toContain("(['factura', 'productos'] as const)")
  })
})
