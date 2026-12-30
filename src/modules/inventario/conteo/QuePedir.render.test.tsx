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
import { faltaParaCopiar, notaSinCantidad, parsearPedido, renglon, type Borrador } from './quePedirLogica'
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
  it('activados por día y, aparte, los que faltan con la propuesta y el enlace a su ficha', async () => {
    montar()
    expect(within(await screen.findByRole('region', { name: 'Para pedir hoy' })).getByRole('button').textContent).toContain('Se le pide lunes y martes · llega mañana martes 15 · 2 productos')
    expect(within(screen.getByRole('region', { name: 'Otros días' })).getByRole('button').textContent).toContain('próximo, el jueves 17')
    expect(screen.getByText(/Según sus facturas: martes/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Cargar días' }).getAttribute('href')).toBe('/proveedores?p=s3')
  })
  it('sin activados lo dice; sin acceso, también', async () => {
    lista = { ...LISTA, proveedores: [LISTA.proveedores[2]] }
    montar(); expect(await screen.findByText('Todavía no hay proveedores activados.')).toBeTruthy(); cleanup()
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
  it('el texto va con el nombre y la presentación del proveedor, sin precios', async () => {
    productos = h => [A(h), Z]
    await abrir()
    escribir('Hay de Producto A', '5'); await waitFor(() => expect(campo('Pedir de Producto A').value).toBe('15'), { timeout: 2000 })
    escribir('Pedir de Producto Z', '3')
    expect(campo('Texto del pedido').value).toBe('Hola, buen día. Pedido de Satori Local Ficticio\npara mañana martes 15:\n\n• 15 kg — PRODUCTO A FRESCO\n• 3 × 2 kg — Z POR CAJA\n\nGracias.')
  })
  it('copia; si el portapapeles falla, deja el texto seleccionado', async () => {
    productos = h => [A(h)]
    const escribe = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: escribe }, configurable: true })
    await abrir(); escribir('Hay de Producto A', '5')
    fireEvent.click(await screen.findByRole('button', { name: 'Copiar para WhatsApp' }, { timeout: 2000 }))
    expect(await screen.findByText(/Copiado/)).toBeTruthy(); expect(escribe).toHaveBeenCalledWith(campo('Texto del pedido').value)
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
  it('número ambiguo («1.500») en «Pedir»: es lo único escrito que frena', async () => {
    productos = h => [A(h), Z]
    await abrir(); escribir('Pedir de Producto Z', '3'); escribir('Pedir de Producto A', '1.500')
    expect(screen.getByTestId('qp-falta').textContent).toBe('No se entiende el número de «Pedir» en: Producto A. Escribilo así: 1,5.')
    expect(screen.queryByLabelText('Texto del pedido')).toBeNull()
  })
  it('PoS atrasado y vinos afuera: se dicen', async () => {
    productos = () => [Z]; extra = { ventas_al_dia: false, vinos_afuera: 3, de_otro: ['Producto M'] }
    await abrir()
    expect(screen.getByText('Faltan ventas del PoS de estos días.')).toBeTruthy(); expect(screen.getByText(/Vinos y sakes todavía no salen acá \(3\)/)).toBeTruthy(); expect(screen.getByText(/a otro proveedor: Producto M/)).toBeTruthy()
  })
})

// Criterio del dueño (29-dic): son sugerencias, nada es obligatorio ni traba a quien no las siga.
describe('nada es obligatorio', () => {
  const B = productoBase({ producto_id: 'p-b', nombre: 'Producto B', nombre_proveedor: 'PRODUCTO B' })
  const texto = () => campo('Texto del pedido').value
  it('con algo escrito y lo demás sin contestar, el texto sale; lo que quedó va en una nota neutra', async () => {
    productos = h => [A(h), B, Z]
    await abrir()
    expect(screen.getByTestId('qp-falta').textContent).toBe('Todavía no hay nada para pedir.')
    escribir('Pedir de Producto Z', '3')
    expect(texto()).toContain('• 3 × 2 kg — Z POR CAJA'); expect(screen.queryByTestId('qp-falta')).toBeNull()
    const nota = screen.getByTestId('qp-sin-cantidad')
    expect(nota.textContent).toBe('Sin cantidad, no van en el texto: Producto A, Producto B.'); expect(nota.className).toBe('cnt-nota')
    expect(screen.getByTestId('que-pedir-pedido').textContent).not.toMatch(/obligatori|falta contestar/i)
  })
  it('con el cálculo fallado, lo escrito a mano se copia igual y no queda «calculando»', async () => {
    productos = h => [A(h), Z]
    await abrir(); rpc.mockRejectedValue(new Error('fetch failed'))
    escribir('Hay de Producto A', '5'); escribir('Pedir de Producto Z', '3')
    expect(screen.getByTestId('qp-falta').textContent).toBe('Calculando…')      // mientras calcula, se espera
    expect(await screen.findByText('Sin señal: probá de nuevo en un rato.', {}, { timeout: 2000 })).toBeTruthy()
    expect(texto()).toContain('• 3 × 2 kg — Z POR CAJA'); expect(texto()).not.toContain('PRODUCTO A')
    expect(within(screen.getByTestId('qp-p-a')).getByTestId('qp-palabra').textContent).toContain('no se pudo calcular')
    escribir('Pedir de Producto A', '7'); expect(texto()).toContain('• 7 kg — PRODUCTO A FRESCO')
  })
  it('si falla, no queda a la vista la cuenta del «Hay» anterior', async () => {
    productos = h => [A(h)]
    await abrir(); escribir('Hay de Producto A', '5'); await screen.findByRole('button', { name: 'El porqué' }, { timeout: 2000 })
    rpc.mockRejectedValue(new Error('fetch failed')); escribir('Hay de Producto A', '8')
    await screen.findByText('Sin señal: probá de nuevo en un rato.', {}, { timeout: 2000 })
    expect(screen.queryByRole('button', { name: 'El porqué' })).toBeNull(); expect(screen.getByTestId('qp-palabra').textContent).not.toContain('15 kg')
  })
  it('con la señal colgada, a los segundos deja copiar; si la cuenta llega tarde, entra', async () => {
    productos = h => [A(h), Z]
    await abrir()
    let llega: (v: unknown) => void = () => {}
    rpc.mockImplementationOnce(() => new Promise(r => { llega = r }))
    vi.useFakeTimers()
    try {
      escribir('Hay de Producto A', '5'); escribir('Pedir de Producto Z', '3')
      await act(async () => { await vi.advanceTimersByTimeAsync(5000) }); expect(screen.getByTestId('qp-falta').textContent).toBe('Calculando…')
      await act(async () => { await vi.advanceTimersByTimeAsync(4000) }); expect(texto()).toContain('Z POR CAJA'); expect(screen.getByText(/está tardando/)).toBeTruthy()
      await act(async () => { llega({ data: pedidoBase(productos({ 'p-a': 5000 })), error: null }) })
      expect(texto()).toContain('• 15 kg — PRODUCTO A FRESCO'); expect(screen.queryByText(/está tardando/)).toBeNull()
    } finally { vi.useRealTimers() }
  })
  const avanzar = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  const colgada = () => new Promise(() => {})
  it('tras una falla, cambiar «Hay» borra el error y espera la cuenta nueva; volver al ya calculado, también', async () => {
    productos = h => [A(h), Z]
    await abrir(); escribir('Pedir de Producto Z', '3'); escribir('Hay de Producto A', '5')
    await waitFor(() => expect(texto()).toContain('• 15 kg'), { timeout: 2000 })
    rpc.mockRejectedValueOnce(new Error('fetch failed')); escribir('Hay de Producto A', '8')
    expect(await screen.findByText(/^Sin señal/, {}, { timeout: 2000 })).toBeTruthy(); expect(texto()).not.toContain('PRODUCTO A')
    escribir('Hay de Producto A', '9')
    expect(screen.queryByText(/^Sin señal/)).toBeNull(); expect(screen.getByTestId('qp-falta').textContent).toBe('Calculando…'); expect(screen.queryByLabelText('Texto del pedido')).toBeNull()
    await waitFor(() => expect(texto()).toContain('• 11 kg'), { timeout: 2000 })
    rpc.mockRejectedValueOnce(new Error('fetch failed')); escribir('Hay de Producto A', '8'); await screen.findByText(/^Sin señal/, {}, { timeout: 2000 })
    escribir('Hay de Producto A', '9'); expect(screen.queryByText(/^Sin señal/)).toBeNull(); expect(texto()).toContain('• 11 kg')
  })
  it('el tope de espera se corta al fallar: a los segundos no cambia el motivo', async () => {
    productos = h => [A(h)]
    await abrir(); vi.useFakeTimers()
    try {
      rpc.mockRejectedValueOnce(new Error('fetch failed')); escribir('Hay de Producto A', '5')
      await avanzar(1000); expect(screen.getByText(/^Sin señal/)).toBeTruthy()
      await avanzar(20000); expect(screen.getByText(/^Sin señal/)).toBeTruthy(); expect(screen.queryByText(/está tardando/)).toBeNull()
    } finally { vi.useRealTimers() }
  })
  it('el tope de espera arranca de nuevo con cada «Hay»: el del anterior no corta la cuenta nueva', async () => {
    productos = h => [A(h)]
    await abrir(); vi.useFakeTimers()
    try {
      rpc.mockImplementationOnce(colgada).mockImplementationOnce(colgada)
      escribir('Hay de Producto A', '5'); await avanzar(5000)
      escribir('Hay de Producto A', '8'); await avanzar(5000)
      expect(screen.getByTestId('qp-falta').textContent).toBe('Calculando…'); expect(screen.queryByText(/está tardando/)).toBeNull()
      await avanzar(4000); expect(screen.getByText(/está tardando/)).toBeTruthy()
    } finally { vi.useRealTimers() }
  })
  it('si el texto cambia después de copiarlo, pide copiarlo de nuevo, sin rojo; sin haber copiado, no', async () => {
    productos = () => [Z]
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => {}) }, configurable: true })
    await abrir(); const copia = () => screen.getByTestId('qp-copia'), copiar = () => fireEvent.click(screen.getByRole('button', { name: 'Copiar para WhatsApp' }))
    escribir('Pedir de Producto Z', '3'); escribir('Pedir de Producto Z', '4'); escribir('Texto del pedido', `${texto()} `)
    expect(copia().textContent).toContain('Revisalo antes de copiar')
    copiar(); await waitFor(() => expect(copia().textContent).toContain('✓ Copiado'))
    escribir('Pedir de Producto Z', '5')
    expect(copia().textContent).toBe('El texto cambió: copialo de nuevo.'); expect(copia().className).toBe('cnt-nota')
    copiar(); await waitFor(() => expect(copia().textContent).toContain('✓ Copiado'))
    escribir('Texto del pedido', `${texto()} Sin hielo.`); expect(copia().textContent).toBe('El texto cambió: copialo de nuevo.')
  })
  it('«Hay» mal escrito avisa en su renglón y no frena', async () => {
    productos = h => [A(h), Z]
    await abrir(); escribir('Hay de Producto A', '1.500'); escribir('Pedir de Producto Z', '3')
    expect(within(screen.getByTestId('qp-p-a')).getByTestId('qp-hay-mal').textContent).toBe('No se entiende el número de «Hay». Escribilo así: 1,5.')
    expect(within(screen.getByTestId('qp-p-z')).queryByTestId('qp-hay-mal')).toBeNull()
    expect(texto()).toContain('• 3 × 2 kg — Z POR CAJA')
  })
})

describe('los avisos hablan de la cantidad con la que se calcularon', () => {
  const con = async (x: Record<string, unknown>) => {
    productos = h => [h['p-a'] === undefined ? productoBase() : productoBase({ ...x, cuenta: cuentaBase(h['p-a'], { tope: 3000, queda: 0 }) })]
    await abrir(); escribir('Hay de Producto A', '2'); await screen.findByRole('button', { name: 'El porqué' }, { timeout: 2000 })
  }
  const fila = () => screen.getByTestId('qp-palabra').textContent
  it.each([['tope_corto', /^Con este pedido alcanza/], ['hacia_abajo', /^Redondeado hacia abajo/], ['tope', /^Sin todo el colchón/]])('%s se va al cambiar la cantidad y vuelve con «Volver a 5»', async (aviso, re) => {
    await con({ pedir: 5, aviso, despues: aviso === 'tope_corto' ? { hasta: '2026-12-15', falta: 4000 } : null })
    expect(screen.getByTestId('qp-aviso').textContent).toMatch(re)
    escribir('Pedir de Producto A', '3')
    expect(screen.queryByTestId('qp-aviso')).toBeNull(); expect(fila()).toContain('sugerido: 5 kg')
    fireEvent.click(screen.getByRole('button', { name: 'El porqué' })); expect(screen.getByTestId('qp-porque').textContent).toContain('no toma en cuenta la cantidad que escribiste')
    escribir('Pedir de Producto A', '5'); expect(screen.getByTestId('qp-aviso')).toBeTruthy()      // la misma, a mano: vale
    escribir('Pedir de Producto A', ''); expect(screen.queryByTestId('qp-aviso')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Volver a 5' }))
    expect(screen.getByTestId('qp-aviso').textContent).toMatch(re); expect(fila()).not.toContain('sugerido:'); expect(screen.getByTestId('qp-porque').textContent).not.toContain('que escribiste')
  })
  it('al cambiar «Hay» se van los dos avisos del anterior, mientras calcula y si falla', async () => {
    await con({ pedir: 5, aviso: 'tope_corto', despues: { hasta: '2026-12-15', falta: 4000 }, antes: { hasta: null, falta: 1000 } })
    expect(screen.getByTestId('qp-aviso')).toBeTruthy(); expect(screen.getByTestId('qp-antes')).toBeTruthy()
    const sinAvisos = () => { expect(screen.queryByTestId('qp-aviso')).toBeNull(); expect(screen.queryByTestId('qp-antes')).toBeNull() }
    rpc.mockRejectedValueOnce(new Error('fetch failed')); escribir('Hay de Producto A', '4'); sinAvisos()
    await screen.findByText(/^Sin señal/, {}, { timeout: 2000 }); sinAvisos()
  })
  it('sugerido 0 y la persona pide igual: no le dice «no hace falta pedir»', async () => {
    await con({ pedir: 0 }); expect(fila()).toContain('no hace falta pedir')
    escribir('Pedir de Producto A', '3'); expect(fila()).not.toContain('no hace falta pedir'); expect(fila()).toContain('sugerido: 0 kg')
  })
  it('lo que no depende de la cantidad se queda: lo que falta antes de que llegue y el mínimo que no entra (sin rojo si ya decidió)', async () => {
    await con({ pedir: null, aviso: 'no_entra', antes: { hasta: null, falta: 1000 } })
    expect(screen.getByTestId('qp-aviso').className).toContain('qp-aviso')
    escribir('Pedir de Producto A', '1')
    expect(screen.getByTestId('qp-antes')).toBeTruthy(); expect(screen.getByTestId('qp-aviso').className).not.toContain('qp-aviso')
  })
})

describe('faltaParaCopiar', () => {
  const ps = parsearPedido(pedidoBase([productoBase(), Z])).productos
  const rs = (b: Partial<Borrador>, fallo = false) => ps.map(p => renglon(p, { hay: {}, pedir: {}, ...b }, {}, fallo))
  it.each<[string, Partial<Borrador>, boolean, string | null]>([
    ['nada escrito', {}, false, 'Todavía no hay nada para pedir.'],
    ['algo con cantidad, sin ningún «Hay»', { pedir: { 'p-z': '3' } }, false, null],
    ['«Hay» ilegible', { hay: { 'p-a': 'x' }, pedir: { 'p-z': '3' } }, false, null],
    ['calculando', { hay: { 'p-a': '5' }, pedir: { 'p-z': '3' } }, false, 'Calculando…'],
    ['calculando, pero todo escrito a mano', { hay: { 'p-a': '5' }, pedir: { 'p-a': '7' } }, false, null],
    ['falló', { hay: { 'p-a': '5' }, pedir: { 'p-z': '3' } }, true, null],
    ['falló y nada a mano', { hay: { 'p-a': '5' } }, true, 'Todavía no hay nada para pedir.'],
    ['cero no es pedir', { pedir: { 'p-z': '0' } }, false, 'Todavía no hay nada para pedir.'],
    ['«Pedir» ilegible', { pedir: { 'p-a': '1.500', 'p-z': '3' } }, true, 'No se entiende el número de «Pedir» en: Producto A. Escribilo así: 1,5.'],
  ])('%s', (_n, b, fallo, espera) => expect(faltaParaCopiar(rs(b, fallo))).toBe(espera))
  it('la nota nombra solo lo «Aproximado» sin cantidad', () => {
    expect(notaSinCantidad(rs({}))).toBe('Sin cantidad, no van en el texto: Producto A.'); expect(notaSinCantidad(rs({ pedir: { 'p-a': '1' } }))).toBeNull()
  })
})
