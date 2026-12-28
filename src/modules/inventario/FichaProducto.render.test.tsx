// @vitest-environment happy-dom
// Ficha única del producto: lo de arriba, los títulos que contestan, cada lectura por su lado y las acciones por rol. Datos ficticios.
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { CostoProducto } from '../../shared/fe/costos'
import { abrirSeccion, encabezado, seccion } from './ficha.testutil'

const F = vi.hoisted(() => ({ leerCompras: vi.fn(), leerLugares: vi.fn(), leerSeCuenta: vi.fn(), leerConteo: vi.fn(), leerContados: vi.fn(), leerUsos: vi.fn() }))
const C = vi.hoisted(() => ({ getDetalleProducto: vi.fn(), getReasignaciones: vi.fn(), activarProducto: vi.fn(), costoManual: vi.fn(), getCostos: vi.fn(), getContenidoPendientes: vi.fn() }))
vi.mock('../../shared/api/fichaProducto', () => F)
vi.mock('../../shared/api/invCompras', () => C)
vi.mock('../../shared/api/feServicios', () => ({ getCuentasActivas: async () => ({ ok: true, data: [] }) }))
vi.mock('../../shared/api/invCompartidos', () => ({ compartidosLeer: vi.fn(async () => ({ ok: true, data: [] })), compartirProducto: vi.fn() }))
vi.mock('../../shared/utils', async o => ({ ...await o<object>(), todayCR: () => '2026-12-27' }))
import FichaProducto from './FichaProducto'
import FichaSuelta from './FichaSuelta'
import ConFicha from './ConFicha'
import NombreProducto from './NombreProducto'

const costo = (o: Partial<CostoProducto> = {}): CostoProducto => ({
  id: 'p1', location_id: 'local-a', nombre: 'Salmón ficticio', unidad: 'kg', area: 'sushi', categoria: 'alimentos', cuenta_pl: 'alimentos', activo: true, costo_manual: null,
  ultimo: 9800, ultimo_fecha: '2026-12-20', ultimo_proveedor: 'Mariscos Muestra', promedio_90: 9000, compras_90: 2, cantidad_30d: 4, referencia: 9000, fuente: 'promedio_90', sin_precio: false, ...o,
})
const compra = (o = {}) => ({ fecha: '2026-12-20', dia: '2026-12-22', proveedor: 'A', proveedorNombre: 'Mariscos Muestra', costo: 9800, cantidad: 4, factor: 1, tipo: 'compra', estado: 'vigente', ...o })
const ok = <T,>(data: T) => ({ ok: true, data })
const mal = (error: string) => ({ ok: false, error })
beforeEach(() => {
  F.leerCompras.mockResolvedValue(ok({ compras: [compra(), compra({ costo: 8000, dia: '2026-12-10' }), compra({ proveedor: 'B', proveedorNombre: 'Pescados de Ejemplo', dia: '2026-12-01' })], cortada: false, aConfirmar: 0, habia: false }))
  F.leerLugares.mockResolvedValue(ok([{ id: 'c1', nombre: 'Cámara fría', area: 'cocina', desde: null }, { id: 'c2', nombre: 'Heladera', area: 'cocina', desde: null }]))
  F.leerSeCuenta.mockResolvedValue(ok(true))
  F.leerConteo.mockResolvedValue(ok({ hay: { cantidad: 6.4, fecha: '2026-12-21', area: 'cocina', faltan: [] }, pendiente: null, periodo: { desde: '2026-12-14', hasta: '2026-12-21', seGasto: 21.6, colones: 200000, negativo: false }, sinPeriodo: null }))
  F.leerContados.mockResolvedValue(ok([{ lugar: 'c1', nombre: 'Cámara fría', area: 'cocina', fecha: '2026-12-21', cantidad: 6.4 }]))
  F.leerUsos.mockResolvedValue(ok({ ingredientes: [{ insumoId: 'i', insumo: 'Salmón limpio', base: 'g', productoId: 'p1', rendimiento: 0.82, revisado: false, faltaDato: false, desde: null }],
    recetas: [{ id: 'r1', nombre: 'Roll Aurora', area: 'sushi', tipo: 'plato', publicada: true, lleva: [{ cantidad: 60, unidad: 'g' }], por: null },
      { id: 'r2', nombre: 'Tabla Coral', area: 'sushi', tipo: 'plato', publicada: false, lleva: [], por: 'Salmón curado' }] }))
  C.getDetalleProducto.mockResolvedValue(ok({ asociaciones: [], compras: [], comprasPorRegla: new Map(), nombreProveedor: new Map() }))
  C.getReasignaciones.mockResolvedValue(ok([]))
  C.activarProducto.mockResolvedValue(ok({}))
})
afterEach(() => { cleanup(); vi.clearAllMocks() })
const cifra = (c: string) => document.querySelector(`[data-cifra="${c}"]`)?.textContent ?? ''
const montar = async (rol = 'contador', p = costo(), pendiente: boolean | null = true) => {
  render(<FichaProducto p={p} catalogo={[p]} productos={[]} cuentas={[]} rol={rol} pendiente={pendiente} local={() => ''} onVolver={vi.fn()} onHecho={vi.fn()} />)
  await waitFor(() => { expect(encabezado('falta').textContent).not.toContain('…'); expect(cifra('diferencia')).not.toContain('…') })
}

describe('de un vistazo', () => {
  it('cuánto hay con el día del conteo, el último costo con el salto, y lo gastado; la diferencia no se inventa', async () => {
    await montar()
    expect(cifra('hay')).toContain('6,4 kg')
    expect(cifra('hay')).toContain('Conteo del 21 de diciembre, hace 6 días')
    expect(cifra('hay')).toContain('Desde ese día entraron 4 más')
    expect(cifra('cuesta')).toMatch(/₡9\.800,00.*20 de diciembre.*▲ subió 22,5 %/)
    expect(cifra('diferencia')).toMatch(/—Se gastó 21,6 kg \(₡.200.000\) del 14 de diciembre al 21 de diciembre.*Cuánto debió gastarse según las recetas todavía no se calcula/)
  })
  it('las secciones cerradas ya contestan; adentro no se lee nada hasta abrirlas', async () => {
    await montar()
    expect(['compra', 'cuenta', 'usan', 'falta'].map(c => [encabezado(c).textContent, encabezado(c).getAttribute('aria-expanded')])).toEqual([
      ['Se compra aMariscos Muestra y 1 más', 'false'], ['Se cuenta enCámara fría (Cocina) y 1 más', 'false'], ['Lo usan2 recetas', 'false'], ['Qué le falta2 cosas', 'false']])
    for (const f of [C.getDetalleProducto, C.getReasignaciones]) expect(f).not.toHaveBeenCalled()
    expect(F.leerUsos).toHaveBeenCalledTimes(1)
  })
  it('adentro: cada lugar con su conteo (sin número es «—»), las recetas con lo que llevan, y qué falta', async () => {
    await montar()
    abrirSeccion('cuenta')
    await waitFor(() => expect(seccion('cuenta').textContent).toContain('6,4 kg'))
    expect(seccion('cuenta').querySelector('[data-lugar="c2"]')?.textContent).toBe('Cocina · Heladera—sin conteo aprobado')
    const u = abrirSeccion('usan').textContent
    expect(u).toContain('En las recetas se llama «Salmón limpio». Se aprovecha el 82 %, sin revisar.')
    expect(u).toContain('Roll AuroraPlato · Sushi60 g')
    expect(u).toContain('Tabla CoralPlato · Sushi · en borradorpor «Salmón curado»')
    expect([...abrirSeccion('falta').querySelectorAll('[data-falta]')].map(x => x.getAttribute('data-falta'))).toEqual(['contenido', 'aprovecha:i'])
  })
  it('sin conteo, sin precio, sin ligar: «—» o su nombre, nunca un cero', async () => {
    F.leerCompras.mockResolvedValue(ok({ compras: [], cortada: false, aConfirmar: 0, habia: false }))
    F.leerLugares.mockResolvedValue(ok([]))
    F.leerConteo.mockResolvedValue(ok({ hay: null, pendiente: null, periodo: null, sinPeriodo: 'Todavía no se contó.' }))
    F.leerUsos.mockResolvedValue(ok({ ingredientes: [], recetas: [] }))
    await montar('contador', costo({ ultimo: null, ultimo_fecha: null, referencia: null, fuente: null, sin_precio: true }))
    await waitFor(() => expect(cifra('hay')).toBe('Cuánto hay—Hoy no tiene lugar de conteo.'))
    expect(cifra('cuesta')).toBe('Último costosin precioNo hay compras registradas.')
    expect([encabezado('compra').textContent, encabezado('cuenta').textContent, encabezado('usan').textContent]).toEqual(['Se compra aninguna compra que cuente', 'Se cuenta enningún lugar', 'Lo usanningún ingrediente ligado'])
    expect(document.querySelector('.est-cifras')?.textContent).not.toMatch(/(^|[^\d,.])0([^\d,.]|$)/)
  })
  it('un conteo viejo dice cuándo fue, marcado; y qué faltó en el último', async () => {
    F.leerConteo.mockResolvedValue(ok({ hay: { cantidad: 5, fecha: '2025-12-01', area: 'cocina', faltan: [] }, pendiente: 'El 21 de diciembre: «Cámara fría» no se contó.', periodo: null, sinPeriodo: 'falta el conteo anterior' }))
    await montar()
    expect(cifra('hay')).toMatch(/Conteo del 1 de diciembre de 2025, hace 391 días.*El 21 de diciembre: «Cámara fría» no se contó/)
    expect(document.querySelector('[data-cifra="hay"] [data-tono="laca"]')?.textContent).toContain('hace 391 días')
    expect(cifra('diferencia')).toContain('Falta el conteo anterior.')
  })
})

describe('ronda 2', () => {
  it('en dos lugares y falta uno: no lo da por total, y dice cuál con su último número', async () => {
    F.leerConteo.mockResolvedValue(ok({ hay: { cantidad: 6.4, fecha: '2026-12-21', area: 'cocina', faltan: [{ nombre: 'Heladera', area: 'cocina', ultimo: { cantidad: 3, fecha: '2026-12-14' } }] }, pendiente: null, periodo: null, sinPeriodo: 'x' }))
    await montar()
    expect(cifra('hay')).toMatch(/^Contado en parte de sus lugares6,4 kg.*Falta Heladera \(Cocina\): su último número es 3 kg, del 14 de diciembre\./)
  })
  it('un producto unido a otro: dice que sus compras ya no cuentan, no «nunca se compró»', async () => {
    F.leerCompras.mockResolvedValue(ok({ compras: [], cortada: false, aConfirmar: 0, habia: true }))
    await montar('contador', costo({ ultimo: null, ultimo_fecha: null, referencia: null, fuente: null, sin_precio: true }))
    expect(cifra('cuesta')).toContain('Tuvo compras, pero hoy ninguna cuenta')
    expect(document.body.textContent).not.toMatch(/nunca se compró/i)
  })
  it('«Lo usan» no espera a las otras lecturas; después de guardar se vuelve a leer lo compartido', async () => {
    F.leerCompras.mockReturnValue(new Promise(() => {}))
    render(<FichaProducto p={costo()} catalogo={[]} productos={[]} cuentas={[]} rol="contador" pendiente={false} local={() => ''} onVolver={vi.fn()} onHecho={vi.fn()} />)
    await waitFor(() => expect(encabezado('usan').textContent).toContain('2 recetas'))
    const compartido = F.leerUsos.mock.calls[0][0] as Map<string, unknown>
    compartido.set('x', 1)
    abrirSeccion('cambiar')
    fireEvent.click(screen.getByText('Desactivar'))
    await waitFor(() => expect(compartido.size).toBe(0))
  })
  it.each([['Desactivar', true], ['Activar', false]] as const)('activo o no: ofrece «%s»', async (texto, activo) => {
    await montar('contador', costo({ activo }))
    fireEvent.click(abrirSeccion('cambiar').querySelector('[data-bloque="costo-y-estado"] button:last-child') as HTMLElement)
    expect(screen.queryByText(texto)).toBeTruthy()
    await waitFor(() => expect(C.activarProducto).toHaveBeenCalledWith('p1', !activo))
  })
})

describe('una lectura que falla lo dice y las otras siguen', () => {
  it.each([['leerUsos', 'usan'], ['leerLugares', 'cuenta'], ['leerCompras', 'compra']] as const)('%s', async (f, clave) => {
    F[f].mockResolvedValueOnce(mal('No se pudo leer eso.'))
    await montar()
    expect(encabezado(clave).textContent).toContain('no se pudo leer')
    for (const otra of (['usan', 'cuenta', 'compra'] as const).filter(x => x !== clave)) expect(encabezado(otra).textContent).not.toContain('no se pudo leer')
    expect(encabezado('falta').textContent).toContain('sin comprobar')
  })
  it('el conteo: «—» con el motivo, y «Reintentar» trae solo eso', async () => {
    F.leerConteo.mockResolvedValueOnce(mal('Sin señal: probá de nuevo en un rato.'))
    await montar()
    expect(cifra('hay')).toMatch(/^Cuánto hay—Sin señal/)
    expect(cifra('diferencia')).toContain('No se pudo leer el conteo.')
    fireEvent.click(screen.getByText('Reintentar'))
    await waitFor(() => expect(cifra('hay')).toContain('6,4 kg'))
    expect(F.leerLugares).toHaveBeenCalledTimes(1)
  })
  it('sin poder leer el catálogo pendiente, «cuánto trae» queda sin comprobar', async () => {
    await montar('contador', costo(), null)
    expect(encabezado('falta').textContent).toBe('Qué le falta1 cosa y 1 sin comprobar')
  })
})

describe('las acciones, con el permiso de hoy', () => {
  const botones = () => [...abrirSeccion('cambiar').querySelectorAll('button')].slice(1).map(b => b.textContent)
  it.each([
    ['owner', ['Completar contenido', 'No va en recetas', 'Guardar costo', 'Desactivar', 'Editar artículo…', 'Fusionar con otro artículo…'], true],
    ['contador', ['Completar contenido', 'No va en recetas', 'Guardar costo', 'Desactivar', 'Editar artículo…', 'Fusionar con otro artículo…'], false],
    ['manager', ['Desactivar'], false],
    ['cajero', [], false],
  ] as const)('%s', async (rol, esperados, dosAreas) => {
    await montar(rol, costo({ unidad: 'botella' }))
    expect(botones()).toEqual(esperados)
    abrirSeccion('cuenta')
    expect(!!screen.queryByRole('switch')).toBe(dosAreas)
  })
  it('después de guardar: avisa, relee lo de arriba y la sección sigue abierta', async () => {
    await montar()
    abrirSeccion('cambiar')
    fireEvent.click(screen.getByText('Desactivar'))
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('quedó inactivo'))
    await waitFor(() => expect(F.leerCompras).toHaveBeenCalledTimes(2))
    expect(encabezado('cambiar').getAttribute('aria-expanded')).toBe('true')
  })
})

describe('abrirla desde otra pantalla', () => {
  it('tocar el nombre abre la ficha; la pantalla no se pierde y al volver el foco queda en el producto', async () => {
    const fila = vi.fn()
    render(<ConFicha ficha={(id, volver) => <button onClick={volver}>Ficha de {id}</button>}>
      <input aria-label="buscar" /><div onClick={fila}><NombreProducto id="p1" nombre="Salmón ficticio" /></div></ConFicha>)
    fireEvent.change(screen.getByLabelText('buscar'), { target: { value: 'salm' } })
    const nombre = screen.getByRole('button', { name: 'Salmón ficticio' })
    nombre.focus()
    fireEvent.click(nombre)
    expect(fila).not.toHaveBeenCalled()
    expect(nombre.closest('[hidden]')).toBeTruthy()
    fireEvent.click(screen.getByText('Ficha de p1'))
    expect(nombre.closest('[hidden]')).toBeNull()
    expect((screen.getByLabelText('buscar') as HTMLInputElement).value).toBe('salm')
    expect(document.activeElement).toBe(nombre)
  })
  it.each([['InvLineasCostos', 4], ['InvPorFactura', 2], ['InvCompletarContenido', 1], ['conteo/InvRevisionConteos', 1], ['conteo/ConsumoArea', 2], ['conteo/SinContar', 1]] as const)(
    '%s: el nombre del producto abre la ficha (%i lugares)', (f, n) => {
      expect(readFileSync(`src/modules/inventario/${f}.tsx`, 'utf8').split('<NombreProducto id=').length - 1).toBe(n)
    })
  it('donde no hay ficha para abrir, el nombre es texto', () => {
    render(<NombreProducto id="p1" nombre="Salmón ficticio" />)
    expect(screen.queryByRole('button')).toBeNull()
  })
  it('desde «Ver conteos»: lee costos y pendientes; si los costos no se leen, lo dice y deja reintentar', async () => {
    C.getContenidoPendientes.mockResolvedValue(mal('x'))
    C.getCostos.mockResolvedValueOnce(mal('No se pudieron leer los costos.')).mockResolvedValue(ok({ hoy: null, productos: [costo()] }))
    render(<FichaSuelta id="p1" rol="manager" onVolver={vi.fn()} />)
    expect(await screen.findByText('No se pudieron leer los costos.')).toBeTruthy()
    fireEvent.click(screen.getByText('Reintentar'))
    expect(await screen.findByRole('heading', { name: 'Salmón ficticio' })).toBeTruthy()
    await waitFor(() => expect(encabezado('falta').textContent).toContain('sin comprobar'))
  })
})
