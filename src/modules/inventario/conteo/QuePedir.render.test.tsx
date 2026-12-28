// @vitest-environment happy-dom
// «Qué pedir» (mig 310) en pantalla. Los 22 casos a mano son los MISMOS que corre la batería SQL (scripts/sql/310_casos.json).
// Reglas duras: sin «Hay» no hay número; «A ojo» y «Sin datos», casillero vacío; el número vale solo con el «Hay» que se ve;
// nada se guarda en la base y la app no manda nada. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../../../shared/api/supabase', () => ({ supabase: { rpc } }))
import { QuePedir } from './QuePedir'
import { leerCopiado, marcarCopiado, type UltimoConteo } from './quePedirLogica'
import { CASOS, cuentaBase, pedidoBase, productoBase } from './quePedir.testutil'

const LISTA = { local: 'local-ficticio', hoy: '2026-12-14', semanas: 13, proveedores: [
  { supplier_id: 's1', nombre: 'Proveedor de prueba 1', activado: true, dias: [1, 2], demora: 1, pide: '2026-12-14', llega: '2026-12-15', productos: 2, facturas: 40, propuesta: [1, 2], por_dia: [] },
  { supplier_id: 's2', nombre: 'Proveedor de prueba 2', activado: true, dias: [4], demora: 0, pide: '2026-12-17', llega: '2026-12-17', productos: 1, facturas: 12, propuesta: [4], por_dia: [] },
  { supplier_id: 's3', nombre: 'Proveedor de prueba 3', activado: false, dias: null, demora: null, pide: null, llega: null, productos: 5, facturas: 11, propuesta: [2], por_dia: [] }] }
/** La base falsa: `f(hay)` arma los productos con el «Hay» que llegó. */
let productos: (hay: Record<string, number>) => unknown[]
let extra: Record<string, unknown> = {}
let lista: unknown = LISTA
beforeEach(() => {
  extra = {}; lista = LISTA; productos = () => []; globalThis.localStorage.clear()
  rpc.mockImplementation(async (_f: string, a: { p_supplier: string | null; p_hay: Record<string, number> }) =>
    ({ data: a.p_supplier === null ? lista : pedidoBase(productos(a.p_hay), extra), error: null }))
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); rpc.mockReset() })

const A = (hay: Record<string, number>) => hay['p-a'] === undefined ? productoBase()
  : productoBase({ pedir: Math.max(0, 20 - hay['p-a'] / 1000), rango: [12, 18], cuenta: cuentaBase(hay['p-a']) })
const Z = productoBase({ producto_id: 'p-z', nombre: 'Producto Z', nombre_proveedor: 'Z POR CAJA', palabra: 'a_ojo', motivo: 'varia_mucho', suelto: false, factor: 2000, ultima: { fecha: '2026-12-11', cantidad: 12000 } })
const montar = () => render(<MemoryRouter><QuePedir local="local-ficticio" usuario="u1" /></MemoryRouter>)
const abrir = async () => { const r = montar(); fireEvent.click(await screen.findByRole('button', { name: /Proveedor de prueba 1/ })); await screen.findByTestId('que-pedir-pedido'); return r }
const campo = (n: string) => screen.getByLabelText(n) as HTMLInputElement
const escribir = (n: string, v: string) => fireEvent.change(campo(n), { target: { value: v } })

describe('la lista', () => {
  it('arriba, a cuántos toca pedirles hoy y qué le falta a cada uno; plegados, los de otros días y los que faltan activar', async () => {
    montar()
    expect((await screen.findByTestId('qp-titular')).textContent).toBe('Hoy toca pedir a 1 proveedor.')
    const hoy = within(screen.getByRole('region', { name: 'Para pedir hoy' })).getByRole('button').textContent
    expect(hoy).toContain('Falta escribir cuánto hay'); expect(hoy).toContain('Se le pide lunes y martes · llega mañana martes 15 · 2 productos')
    expect(within(screen.getByRole('region', { name: 'Otros días' })).getByRole('button').textContent).toContain('próximo, el jueves 17')
    expect(screen.getByText('Otros días (1)').closest('details')!.open).toBe(false)
    expect(screen.getByText('Activar proveedores (1)').closest('details')!.open).toBe(false)
  })
  it('si hoy no toca ninguno habla solo de los activados, y no dice que no hace falta pedir', async () => {
    lista = { ...LISTA, proveedores: LISTA.proveedores.slice(1) }
    montar(); expect((await screen.findByTestId('qp-titular')).textContent).toBe('Hoy no toca pedirle a ninguno de los activados.')
    expect(document.body.textContent).not.toMatch(/no hace falta/)
  })
  it('sin activados lo dice; sin acceso, también', async () => {
    lista = { ...LISTA, proveedores: [LISTA.proveedores[2]] }
    montar(); expect(await screen.findByText('Todavía no hay proveedores activados.')).toBeTruthy(); expect(screen.queryByTestId('qp-titular')).toBeNull(); cleanup()
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'sin acceso' } })
    montar(); expect(await screen.findByText('No tenés acceso a los pedidos de este local.')).toBeTruthy()
  })
})

describe('los 22 casos a mano, en pantalla', () => {
  it('son los 22 de la batería SQL', () => expect(CASOS).toHaveLength(22))
  it.each(CASOS.map(c => [c.caso, c] as const))('%s', async (_n, c) => {
    const id = `p-${c.producto}`
    const x = { producto_id: id, nombre: `Producto ${c.producto}`, unidad: c.unidad, factor: c.factor, suelto: c.suelto, palabra: c.palabra, motivo: c.motivo ?? null }
    productos = hay => [productoBase(hay[id] === undefined || c.palabra !== 'aproximado' ? x : { ...x, pedir: c.pedir, aviso: c.aviso, despues: c.aviso === 'tope_corto' ? { hasta: '2026-12-15', falta: c.unidad === 'g' ? 60000 : 1 } : null, rango: c.pedir === null ? null : [c.pedir, c.pedir], cuenta: cuentaBase(hay[id]) })]
    await abrir()
    expect(campo(`Pedir de Producto ${c.producto}`).value).toBe('')            // sin «Hay», siempre vacío
    if (c.hay !== null) {
      escribir(`Hay de Producto ${c.producto}`, String(c.unidad === 'g' ? c.hay / 1000 : c.hay).replace('.', ','))
      await waitFor(() => expect(rpc).toHaveBeenLastCalledWith('inv_que_pedir', { p_local: 'local-ficticio', p_supplier: 's1', p_hay: { [id]: c.hay } }), { timeout: 2000 })
      await waitFor(() => expect(screen.queryByText(/calculando/)).toBeNull())
    }
    await waitFor(() => expect(campo(`Pedir de Producto ${c.producto}`).value).toBe(c.pantalla))
    expect(!!screen.queryByTestId('qp-aviso')).toBe(c.aviso !== null)
    expect(screen.getByTestId('qp-palabra').textContent).toContain({ aproximado: 'Aproximado · por compras', a_ojo: 'A ojo · por compras', sin_datos: 'Sin datos' }[c.palabra])
  })
})

describe('reglas duras', () => {
  it('aunque la base mandara un número con «A ojo», no se escribe', async () => {
    productos = () => [{ ...Z, pedir: 9, rango: [8, 10], cuenta: cuentaBase(0) }]
    await abrir(); escribir('Hay de Producto Z', '1')
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(3), { timeout: 2000 })
    expect(campo('Pedir de Producto Z').value).toBe(''); expect(screen.queryByText(/El porqué/)).toBeNull()
  })
  it('al cambiar «Hay», el número viejo se va hasta que llega el nuevo', async () => {
    productos = h => [A(h)]
    await abrir(); escribir('Hay de Producto A', '5')
    await waitFor(() => expect(campo('Pedir de Producto A').value).toBe('15'), { timeout: 2000 })
    escribir('Hay de Producto A', '8')
    expect(campo('Pedir de Producto A').value).toBe(''); expect(screen.getByText(/calculando/)).toBeTruthy()
    await waitFor(() => expect(campo('Pedir de Producto A').value).toBe('12'), { timeout: 2000 })
  })
  it('sin señal no queda ningún número viejo y se puede volver a calcular', async () => {
    productos = h => [A(h)]
    await abrir(); rpc.mockRejectedValueOnce(new Error('fetch failed')); escribir('Hay de Producto A', '5')
    expect(await screen.findByText('Sin señal: probá de nuevo en un rato.', {}, { timeout: 2000 })).toBeTruthy()
    expect(campo('Pedir de Producto A').value).toBe('')
    fireEvent.click(screen.getByRole('button', { name: 'Volver a calcular' }))
    await waitFor(() => expect(campo('Pedir de Producto A').value).toBe('15'), { timeout: 2000 })
  })
  it('«No sé»: sin número, se puede escribir a mano', async () => {
    productos = h => [A(h)]
    await abrir(); fireEvent.click(campo('No sé cuánto hay de Producto A'))
    expect(screen.getByText(/sin saber cuánto hay no hay número/)).toBeTruthy(); expect(campo('Pedir de Producto A').value).toBe('')
    escribir('Pedir de Producto A', '7')
    expect(campo('Texto del pedido').value).toContain('• 7 kg — PRODUCTO A FRESCO')
  })
})

describe('el pedido', () => {
  it('«El porqué» muestra uso, personas, días, colchón, tope y redondeo', async () => {
    productos = h => [A(h)]
    await abrir(); escribir('Hay de Producto A', '5')
    fireEvent.click(await screen.findByRole('button', { name: 'El porqué' }, { timeout: 2000 }))
    const t = screen.getByTestId('qp-porque').textContent ?? ''
    for (const x of ['100 g por persona', '320 kg en 28 días para 3200 personas', 'lunes 14, 100 · martes 15, 99', 'Hay: 5 kg.', 'Antes de que llegue el pedido (martes 15) se gastan 0 kg: quedan 5 kg', 'hasta el pedido siguiente (miércoles 16), 1 día: 10 kg', 'Colchón: 1 día más, 10 kg', 'Aguanta 2 días desde que llega: en ese plazo se gastan 20 kg', 'Para pedir: 15 kg', 'medio kilo']) expect(t).toContain(x)
    expect(screen.getByTestId('qp-palabra').textContent).toContain('15 kg (entre 12 y 18)')
  })
  const conHay = async (x: Record<string, unknown>, cuenta: Record<string, unknown>, hay: string) => {
    productos = h => [h['p-a'] === undefined ? productoBase() : productoBase({ ...x, rango: x.pedir === null ? null : [x.pedir, x.pedir], cuenta: cuentaBase(h['p-a'], cuenta) })]
    await abrir(); escribir('Hay de Producto A', hay)
    await waitFor(() => expect(screen.queryByRole('button', { name: 'El porqué' })).toBeTruthy(), { timeout: 2000 })
    fireEvent.click(screen.getByRole('button', { name: 'El porqué' }))
    return { porque: screen.getByTestId('qp-porque').textContent ?? '', aviso: screen.queryByTestId('qp-aviso')?.textContent, antes: screen.queryByTestId('qp-antes')?.textContent, fila: screen.getByTestId('qp-palabra').textContent ?? '' }
  }
  it('lo que hay no alcanza hasta que llegue: se ve hasta cuándo, cuánto falta y que este pedido no lo cubre', async () => {
    extra = { llega: '2026-12-17', llega_siguiente: '2026-12-18' }
    const v = await conHay({ pedir: 20, antes: { hasta: '2026-12-15', falta: 10000 } }, { antes_de_llegar: 30000, cubre: 40000, sirve: 20000, queda: 0 }, '35')
    expect(v.antes).toBe('Lo que hay alcanza hasta mañana martes 15 (aguanta 2 días) y el pedido llega el jueves 17: van a faltar 10 kg. Este pedido no lo cubre: conseguilo aparte.')
    expect(v.porque).toContain('Hay: 35 kg. Aguanta 2 días: cuentan 20 kg.')
    expect(v.porque).toContain('Antes de que llegue el pedido (jueves 17) se gastan 30 kg: faltan 10 kg, que este pedido no cubre.')
    expect(screen.getByTestId('qp-antes').className).toContain('qp-aviso')
  })
  it('sin nada para hoy, también', async () => {
    expect((await conHay({ pedir: 20, antes: { hasta: null, falta: 10000 } }, { antes_de_llegar: 10000 }, '0')).antes).toContain('Lo que hay no alcanza ni para hoy y el pedido llega mañana martes 15: van a faltar 10 kg.')
  })
  it('con pedido 0 que no llega al siguiente no dice «no hace falta pedir»; la fecha de otro mes lleva el mes', async () => {
    extra = { hoy: '2026-12-28', pide: '2026-12-28', llega: '2026-12-28', llega_siguiente: '2027-01-04' }
    const v = await conHay({ pedir: 0, aviso: 'tope_corto', despues: { hasta: '2026-12-29', falta: 60000 } }, { sirve: 20000, queda: 20000 }, '40')
    expect(v.fila).toContain('hoy no entra más'); expect(v.fila).not.toContain('no hace falta pedir'); expect(v.antes).toBeUndefined()
    expect(v.aviso).toBe('Hoy no entra más, pero lo que hay alcanza hasta mañana martes 29 (aguanta 2 días) y el siguiente llega el lunes 4 de enero: van a faltar 60 kg.')
    expect(screen.getByTestId('qp-aviso').className).toContain('qp-aviso')
  })
  it('si alcanza, «no hace falta pedir» y sin avisos', async () => {
    const v = await conHay({ pedir: 0 }, {}, '25')
    expect(v.fila).toContain('no hace falta pedir'); expect(v.aviso).toBeUndefined(); expect(v.antes).toBeUndefined()
  })
  it('no entra ni una: dice si el lugar lo ocupa lo que ya hay', async () => {
    const x = { pedir: null, aviso: 'no_entra', suelto: false, factor: 5000 }
    expect((await conHay(x, { tope: 20000, queda: 18000 }, '18')).aviso).toBe('Lo mínimo que se pide (1 × 5 kg) no entra: en los 2 días que aguanta desde que llega se gastan 20 kg y todavía quedarían 18 kg de lo que hay. Decidilo vos.')
    cleanup(); globalThis.localStorage.clear()
    expect((await conHay(x, { tope: 3000, queda: 0 }, '0')).aviso).toBe('Lo mínimo que se pide (1 × 5 kg) no entra: en los 2 días que aguanta desde que llega se gastan 3 kg. Decidilo vos.')
  })
  it('dice el criterio con lo que hay; sin vida útil no', async () => {
    productos = () => [A({})]
    await abrir(); expect(screen.getByTestId('qp-criterio').textContent).toBe('No sabemos cuándo llegó lo que hay: lo contamos bueno como mucho 2 días, hasta mañana martes 15. Si es más viejo, no lo pongas en «Hay».')
    cleanup(); extra = { vida_util_dias: null }; await abrir(); expect(screen.queryByTestId('qp-criterio')).toBeNull()
  })
  it('el texto al proveedor lleva el mes si llega en otro', async () => {
    productos = h => [A(h)]; extra = { hoy: '2026-12-28', pide: '2026-12-28', llega: '2027-01-04', llega_siguiente: '2027-01-11' }
    await abrir(); escribir('Hay de Producto A', '5')
    expect((await screen.findByLabelText('Texto del pedido', {}, { timeout: 2000 }) as HTMLTextAreaElement).value).toContain('para el lunes 4 de enero:')
  })
  it('última compra a la vista y lo facturado hace poco, aparte', async () => {
    productos = () => [{ ...Z, recientes: [{ fecha: '2026-12-12', cantidad: 4000 }] }]
    await abrir()
    expect(screen.getByTestId('qp-ultima').textContent).toBe('La última vez: 6 × 2 kg, el viernes 11 de diciembre.')
    expect(screen.getByTestId('qp-reciente').textContent).toContain('Facturado hace poco, confirmá si llegó: 4 kg el sábado 12')
  })
  it('no deja copiar sin contestar «Hay»; el texto va con el nombre y la presentación del proveedor, sin precios', async () => {
    productos = h => [A(h), Z]
    await abrir()
    expect(screen.getByTestId('qp-falta').textContent).toContain('Falta contestar «Hay» (o «No sé») en: Producto A')
    escribir('Hay de Producto A', '5'); await waitFor(() => expect(campo('Pedir de Producto A').value).toBe('15'), { timeout: 2000 })
    escribir('Pedir de Producto Z', '3'); expect(screen.getByTestId('qp-falta').textContent).toContain('Producto Z')
    fireEvent.click(campo('No sé cuánto hay de Producto Z'))
    expect(campo('Texto del pedido').value).toBe('Hola, buen día. Pedido de Satori Local Ficticio\npara mañana martes 15:\n\n• 15 kg — PRODUCTO A FRESCO\n• 3 × 2 kg — Z POR CAJA\n\nGracias.')
  })
  it('copia; si el portapapeles falla, deja el texto seleccionado', async () => {
    productos = h => [A(h)]
    const escribe = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: escribe }, configurable: true })
    await abrir(); escribir('Hay de Producto A', '5')
    fireEvent.click(await screen.findByRole('button', { name: 'Copiar para WhatsApp' }, { timeout: 2000 }))
    expect(await screen.findByText(/✓ Copiado/)).toBeTruthy(); expect(escribe).toHaveBeenCalledWith(campo('Texto del pedido').value)
    escribe.mockRejectedValueOnce(new Error('no'))
    const sel = vi.spyOn(campo('Texto del pedido'), 'select')
    fireEvent.click(screen.getByRole('button', { name: 'Copiar para WhatsApp' }))
    expect(await screen.findByText(/El texto quedó seleccionado/)).toBeTruthy(); expect(sel).toHaveBeenCalled()
  })
  it('lo escrito a mano se respeta y se puede volver a lo sugerido', async () => {
    productos = h => [A(h)]
    await abrir(); escribir('Hay de Producto A', '5'); await waitFor(() => expect(campo('Pedir de Producto A').value).toBe('15'), { timeout: 2000 })
    escribir('Pedir de Producto A', '11'); expect(campo('Texto del pedido').value).toContain('• 11 kg')
    fireEvent.click(screen.getByRole('button', { name: 'Volver a 15' })); expect(campo('Pedir de Producto A').value).toBe('15')
  })
  it('queda en el aparato solo por hoy; a la base va solo la lectura', async () => {
    productos = h => [A(h)]
    const r = await abrir(); escribir('Hay de Producto A', '5'); await waitFor(() => expect(campo('Pedir de Producto A').value).toBe('15'), { timeout: 2000 })
    r.unmount(); await abrir(); await waitFor(() => expect(campo('Pedir de Producto A').value).toBe('15'), { timeout: 2000 })
    cleanup(); extra = { hoy: '2026-12-15' }; await abrir(); expect(campo('Hay de Producto A').value).toBe('')
    expect(new Set(rpc.mock.calls.map(c => c[0]))).toEqual(new Set(['inv_que_pedir']))
  })
  it('número ambiguo («1.500») no se usa y se avisa', async () => {
    productos = h => [A(h)]
    await abrir(); escribir('Hay de Producto A', '1.500')
    expect(screen.getByTestId('qp-falta').textContent).toContain('No se entiende el número en: Producto A')
  })
  it('PoS atrasado y vinos afuera: se dicen', async () => {
    productos = () => [Z]; extra = { ventas_al_dia: false, vinos_afuera: 3, de_otro: ['Producto M'] }
    await abrir()
    expect(screen.getByText('Faltan ventas del PoS de estos días.')).toBeTruthy(); expect(screen.getByText(/Vinos y sakes todavía no salen acá \(3\)/)).toBeTruthy(); expect(screen.getByText(/a otro proveedor: Producto M/)).toBeTruthy()
  })
})

describe('activar desde la lista (28-dic)', () => {
  const nuevo = (id: string, propuesta: number[]) => ({ supplier_id: id, nombre: `Nuevo ${id}`, activado: false, dias: null as number[] | null, demora: null as number | null, pide: null as string | null, llega: null,
    productos: 3, facturas: 20, propuesta, por_dia: propuesta.map(d => ({ dia: d, semanas: 9 })) })
  const fila = (id: string) => document.querySelector(`[data-activar="${id}"]`) as HTMLElement
  const boton = (id: string) => screen.getByRole('button', { name: `Activar Nuevo ${id}` }) as HTMLButtonElement
  let falla = false
  beforeEach(() => {
    falla = false
    let ps = [nuevo('a', [1, 4]), nuevo('b', [2]), nuevo('c', [])]
    rpc.mockImplementation(async (f: string, a: { p_supplier: string; p_dias: number[]; p_demora: number }) => {
      if (f === 'inv_que_pedir_dias') {
        if (falla) return { data: null, error: { code: '42501', message: 'x' } }
        ps = ps.map(p => p.supplier_id === a.p_supplier ? { ...p, activado: true, dias: a.p_dias, demora: a.p_demora, pide: '2026-12-14' } : p); return { data: {}, error: null }
      }
      return { data: { ...LISTA, proveedores: ps }, error: null }
    })
  })
  const escrituras = () => rpc.mock.calls.filter(c => c[0] === 'inv_que_pedir_dias').map(c => c[1])
  const pulsados = (id: string) => within(fila(id)).queryAllByRole('button', { pressed: true }).map(b => b.getAttribute('aria-label'))
  const demora = (id: string, v: string) => fireEvent.change(within(fila(id)).getByRole('combobox'), { target: { value: v } })
  it('propone el día en que se pide: el de la factura menos la demora; lo que tocó la persona no se pisa', async () => {
    montar(); fireEvent.click(await screen.findByText('Activar proveedores (3)'))
    expect(pulsados('a')).toEqual([])                                                    // sin la demora no se sabe
    expect(boton('a').disabled).toBe(true)
    demora('a', '0'); expect(pulsados('a')).toEqual(['lunes', 'jueves'])
    demora('a', '1'); expect(pulsados('a')).toEqual(['miércoles', 'domingo'])          // factura lunes y jueves
    demora('a', '7'); expect(pulsados('a')).toEqual(['lunes', 'jueves'])
    demora('a', '1'); fireEvent.click(within(fila('a')).getByRole('button', { name: 'domingo' })); demora('a', '2')
    expect(pulsados('a')).toEqual(['miércoles'])
  })
  it('con un toque queda activado sin salir de la lista y sin perder lo marcado en las otras', async () => {
    montar(); fireEvent.click(await screen.findByText('Activar proveedores (3)'))
    demora('b', '0'); fireEvent.click(within(fila('b')).getByRole('button', { name: 'viernes' }))
    demora('a', '1'); fireEvent.click(boton('a'))
    expect((await screen.findByTestId('qp-titular')).textContent).toBe('Hoy toca pedir a 1 proveedor.')
    expect(escrituras()).toEqual([{ p_local: 'local-ficticio', p_supplier: 'a', p_dias: [3, 7], p_demora: 1 }])
    expect(fila('a')).toBeNull(); expect(pulsados('b')).toEqual(['martes', 'viernes'])
    expect(screen.getByText('Activar proveedores (2)').closest('details')!.open).toBe(true)
  })
  it('sin ningún día no deja activar; si la base lo rechaza, lo dice en su fila', async () => {
    falla = true
    montar(); fireEvent.click(await screen.findByText('Activar proveedores (3)'))
    fireEvent.change(within(fila('c')).getByRole('combobox'), { target: { value: '1' } }); expect(boton('c').disabled).toBe(true)
    fireEvent.change(within(fila('b')).getByRole('combobox'), { target: { value: '1' } }); fireEvent.click(boton('b'))
    expect((await within(fila('b')).findByRole('alert')).textContent).toBe('No tenés acceso a los pedidos de este local.')
    expect(boton('b').disabled).toBe(false)
  })
  it('si después de activar no se puede releer, la lista queda y lo dice', async () => {
    montar(); fireEvent.click(await screen.findByText('Activar proveedores (3)'))
    fireEvent.change(within(fila('a')).getByRole('combobox'), { target: { value: '0' } })
    rpc.mockResolvedValueOnce({ data: {}, error: null }).mockRejectedValueOnce(new Error('fetch failed'))
    fireEvent.click(boton('a'))
    expect(await screen.findByText(/La lista puede estar vieja/)).toBeTruthy(); expect(fila('b')).toBeTruthy()
  })
})

describe('copiado y último conteo (28-dic)', () => {
  const copiar = async () => { fireEvent.click(await screen.findByRole('button', { name: 'Copiar para WhatsApp' }, { timeout: 2000 })); await screen.findByText(/✓ Copiado/) }
  beforeEach(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => {} }, configurable: true }))
  const estado = () => document.querySelector('[data-estado-pedido]')!
  const titular = async () => (await screen.findByTestId('qp-titular')).textContent
  it('copiar no es mandar: sigue faltando hasta confirmarlo; se dice que es solo en este teléfono; se puede volver atrás', async () => {
    productos = h => [A(h)]
    await abrir(); escribir('Hay de Producto A', '5'); await copiar()
    expect(screen.getByTestId('qp-marca').textContent).toMatch(/Copiado a las .* · ¿lo mandaste\? Esto se ve solo en este\s+teléfono/)
    fireEvent.click(screen.getByRole('button', { name: 'Volver a Proveedores' }))
    expect(await titular()).toBe('Hoy toca pedir a 1 proveedor.')
    expect(estado().textContent).toMatch(/^Copiado a las .*¿lo mandaste\?$/); expect(screen.getByTestId('qp-solo-aca').textContent).toContain('no sabe si otra persona ya pidió')
    fireEvent.click(screen.getByRole('button', { name: 'Sí, lo mandé' }))
    expect(await titular()).toBe('Hoy tocaba pedir a 1 proveedor: lo diste por mandado en este teléfono.')
    expect(estado().textContent).toMatch(/^Lo diste por mandado/)
    fireEvent.click(screen.getByRole('button', { name: 'Volver atrás' })); expect(estado().getAttribute('data-estado-pedido')).toBe('copiado')
    fireEvent.click(screen.getByRole('button', { name: 'No, volver a pedir' })); expect(estado().textContent).toBe('Empezado: «Hay» en 1 producto')
  })
  it('cambiar el pedido saca la marca', async () => {
    productos = h => [A(h)]
    await abrir(); escribir('Hay de Producto A', '5'); await copiar(); escribir('Pedir de Producto A', '9')
    expect(screen.queryByTestId('qp-marca')).toBeNull(); expect(leerCopiado('u1', 'local-ficticio', 's1', '2026-12-14')).toBeNull()
  })
  it('lo copiado o mandado ayer no vale hoy', async () => {
    marcarCopiado('u1', 'local-ficticio', 's1', '2026-12-13', { en: 1, mandado: 2 })
    montar(); expect(await titular()).toBe('Hoy toca pedir a 1 proveedor.'); expect(estado().getAttribute('data-estado-pedido')).toBe('falta')
  })
  it('un pedido abierto a medianoche: se relee, y lo escrito o copiado ayer no queda en pantalla', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    try {
      vi.setSystemTime(new Date('2026-12-15T05:30:00Z')); productos = h => [A(h)]   // 14-dic 23:30 en CR
      await abrir(); escribir('Hay de Producto A', '5'); await copiar(); expect(screen.getByTestId('qp-marca')).toBeTruthy()
      extra = { hoy: '2026-12-15', pide: '2026-12-15', llega: '2026-12-16', llega_siguiente: '2026-12-17' }; lista = { ...LISTA, hoy: '2026-12-15' }
      vi.setSystemTime(new Date('2026-12-15T06:00:30Z')); act(() => { vi.advanceTimersByTime(60_000) })
      expect(screen.queryByLabelText('Texto del pedido')).toBeNull()   // el texto de ayer decía «para mañana martes 15»
      await screen.findByTestId('que-pedir-pedido')
      expect(screen.getByTestId('que-pedir-pedido').textContent).toContain('Llega mañana miércoles 16')
      expect(campo('Hay de Producto A').value).toBe(''); expect(screen.queryByTestId('qp-marca')).toBeNull()
    } finally { vi.useRealTimers() }
  })
  it('abierta de un día para el otro: deja de mostrar la de ayer y relee, sola (reloj) o al volver a la app', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    try {
      vi.setSystemTime(new Date('2026-12-15T05:30:00Z'))   // 14-dic 23:30 en CR
      marcarCopiado('u1', 'local-ficticio', 's1', '2026-12-14', { en: 1, mandado: 2 })
      montar(); expect(await titular()).toMatch(/^Hoy tocaba pedir a 1/)
      const dos = (hoy: string) => ({ ...LISTA, hoy, proveedores: [{ ...LISTA.proveedores[0], pide: hoy }, { ...LISTA.proveedores[1], pide: hoy }] })
      lista = dos('2026-12-15'); const antes = rpc.mock.calls.length
      vi.setSystemTime(new Date('2026-12-15T06:00:30Z')); act(() => { vi.advanceTimersByTime(60_000) })
      expect(screen.queryByTestId('qp-titular')).toBeNull()   // ni un momento la de ayer
      expect(await titular()).toBe('Hoy toca pedir a 2 proveedores.'); expect(rpc.mock.calls.length).toBe(antes + 1)
      fireEvent(document, new Event('visibilitychange')); await waitFor(() => expect(rpc.mock.calls.length).toBe(antes + 2))   // mismo día: relee sin borrar
      expect(await titular()).toBe('Hoy toca pedir a 2 proveedores.')
    } finally { vi.useRealTimers() }
  })
  it('después de copiar ofrece el próximo que toca hoy', async () => {
    lista = { ...LISTA, proveedores: [LISTA.proveedores[0], { ...LISTA.proveedores[1], pide: '2026-12-14' }] }; productos = h => [A(h)]
    await abrir(); escribir('Hay de Producto A', '5'); await copiar()
    expect(screen.getByRole('button', { name: 'Seguir con Proveedor de prueba 2' })).toBeTruthy()
  })
  const conConteo = async (leer: () => Promise<Map<string, UltimoConteo> | null>) => {
    render(<QuePedir local="local-ficticio" usuario="u1" ultimoConteo={leer} />); fireEvent.click(await screen.findByRole('button', { name: /Proveedor de prueba 1/ })); await screen.findByTestId('que-pedir-pedido')
  }
  it('el último conteo sale con su fecha y NO se escribe en «Hay»: sin contestar no hay número ni «no hace falta pedir»', async () => {
    productos = h => [A(h), Z, productoBase({ producto_id: 'p-s', nombre: 'Producto S' }), productoBase({ producto_id: 'p-n', nombre: 'Producto N' })]
    await conConteo(async () => new Map([['p-a', { cantidad: 90000, fecha: '2026-12-07', compartido: false }], ['p-z', { cantidad: 1, fecha: '2026-12-07', compartido: true }], ['p-s', { cantidad: null, fecha: null, compartido: false }]]))
    const de = (id: string) => within(screen.getByTestId(`qp-${id}`)).getByTestId('qp-conteo').textContent
    await waitFor(() => expect(de('p-a')).toBe('Último conteo: 90 kg, hace 7 días (lunes 7).'))
    expect(de('p-z')).toContain('en Barra y en Cocina'); expect(de('p-s')).toContain('Todavía no se contó'); expect(de('p-n')).toContain('No está en ningún conteo')
    expect(campo('Hay de Producto A').value).toBe(''); expect(document.body.textContent).not.toContain('no hace falta pedir')
    expect(screen.getByTestId('qp-falta').textContent).toContain('Falta contestar «Hay»')
  })
  it('si el conteo no se pudo leer lo dice, y no inventa que falta contar', async () => {
    productos = h => [A(h)]
    await conConteo(async () => null)
    expect(await screen.findByText(/No se pudo leer el último conteo/)).toBeTruthy(); expect(screen.queryByTestId('qp-conteo')).toBeNull()
  })
})
