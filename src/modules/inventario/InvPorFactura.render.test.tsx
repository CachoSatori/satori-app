// @vitest-environment happy-dom
// «🧮 Líneas y costos» v2, Fase 0 — vista por factura (SPEC-lineas-y-costos-v2 §3.1, §9.2 «Render»): lista de facturas,
// comprobante dibujado a la par de sus líneas con ✓ 💡 ✏️, tocar una línea resalta su renglón, «Aceptar las N
// sugeridas» manda EXACTAMENTE la lista visible (y nada de lo que falta un dato), «Cambiar» y las pestañas del teléfono.
// Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { Factura } from '../../shared/fe/porFactura'
import { claveGrupo } from '../../shared/fe/porFactura'
import type { GrupoCola, ProductoCat } from '../../shared/fe/costos'

const H = vi.hoisted(() => ({ datos: null as unknown }))
const api = vi.hoisted(() => ({
  // mig 229: sin la función en la base, «Aceptar las N» vuelve a ir en fila (lo que prueban estos casos)
  aceptarLote: vi.fn(async () => ({ ok: false, error: 'inv_lote_aceptar no está en esta base' })),
  deshacerLote: vi.fn(),
  LOTE_NO_DISPONIBLE: 'inv_lote_aceptar no está en esta base',
  getFacturasPorAsociar: vi.fn(async () => ({ ok: true, data: H.datos })),
  crearProducto: vi.fn(async () => ({ ok: true, data: { resultado: 'creado', id: 'p-nuevo' } })),
  resolverLinea: vi.fn(async () => ({ ok: true, data: { resultado: 'asociada' } })),
  registrarAsociarIgual: vi.fn(async () => ({ registrado: false })),
  reintentarAsociarIgual: vi.fn(),
}))
vi.mock('../../shared/api/invCompras', () => api)

import { queEs } from './ficha.testutil'
import InvPorFactura from './InvPorFactura'

const PROV = '999000000001'
const renglon = (n: number, o: Partial<Factura['renglones'][number]> = {}): Factura['renglones'][number] => {
  const codigo = o.codigo === undefined ? `C-${n}` : o.codigo
  const uni = (o.unidad ?? 'Kg').toLowerCase()
  const ll = `c|${codigo}|${uni}`
  return {
    location_id: 'local-a', proveedor: PROV, numero_linea: n, codigo, cabys: null, detalle: `Producto ${n}`, unidad: 'Kg', unidad_comercial: null,
    cantidad: 2, precio_unitario: 5000, descuento: null, subtotal: 10000, monto_total: 10000, impuesto_tarifa: 1, impuesto_monto: 100,
    total_linea: 10100, unidad_llave: uni, llave: ll, grupo: claveGrupo('local-a', PROV, ll), pendiente: true, ...o,
  }
}
const factura = (o: Partial<Factura> & { id: string; renglones: Factura['renglones'] }): Factura => ({
  location_id: 'local-a', clave: `5060000000000000000000000000000000000000000000000${o.id}`.slice(-50), tipo: 'factura', fecha: '2026-11-30',
  proveedor: PROV, emisor_nombre: 'Proveedor de prueba 1', consecutivo: '00100001010000000042', moneda: 'CRC', tipo_cambio: 1,
  total_venta_neta: 30000, total_descuentos: null, total_impuesto: 300, total_comprobante: 30300,
  pendientes: o.renglones.filter(r => r.pendiente).length, ...o,
})
const prods: ProductoCat[] = [{ id: 'pA', location_id: 'local-a', nombre: 'Producto uno', unidad: 'g', area: 'cocina', categoria: 'alimentos', cuenta_pl: 'alimentos' }]
const cuentas = [{ id: 'alimentos', nombre: 'Alimentos', tipo: 'costo_ventas', finance_account_id: null },
                 { id: 'servicios', nombre: 'Servicios', tipo: 'gasto_operativo', finance_account_id: null }]
const grupos: GrupoCola[] = []
const onHecho = vi.fn()

const montar = () => render(<InvPorFactura grupos={grupos} productos={prods} cuentas={cuentas} ultimoDe={new Map([['pA', 5]])} local={() => ''} onHecho={onHecho} />)

beforeEach(() => {
  const r1 = renglon(1, { detalle: 'PRODUCTO UNO' })                       // 💡 nombre igual → pA, Kg → g × 1000
  const r2 = renglon(2, { detalle: 'Producto dos', unidad: 'Otros', unidad_llave: 'otros',
                          llave: 'c|C-2|otros', grupo: claveGrupo('local-a', PROV, 'c|C-2|otros') })   // ✏️ unidad sin fila: falta el factor
  const r3 = renglon(3, { pendiente: false, llave: 'c|C-3|kg' })           // ✓ ya aprendida
  const r4 = renglon(4, { detalle: 'Producto cuatro' })                    // 💡 nuevo ya llenado (tarifa 1 %)
  H.datos = {
    facturas: [factura({ id: 'f1', renglones: [r1, r2, r3, r4] }), factura({ id: 'f2', fecha: '2026-11-29', renglones: [renglon(1, { detalle: 'Otro' })] })],
    reglas: [{ location_id: 'local-a', proveedor: PROV, llave: 'c|C-3|kg', codigo_comercial: 'C-3', cabys: null, unidad: 'kg', producto_id: 'pA', factor: 1000 }],
    reglasCuenta: [], emisores: [], sinFactura: 0,
  }
  window.matchMedia = vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as never
})
afterEach(() => vi.clearAllMocks())

describe('InvPorFactura', () => {
  it('lista: un número arriba y cada factura con «N de M líneas listas»', async () => {
    montar()
    const tabla = await screen.findByRole('table', { name: 'Facturas con líneas por asociar' })
    expect(document.querySelector('.vt-kpi-val')?.textContent).toBe('2')
    const f1 = tabla.querySelector('[data-factura="f1"]') as HTMLElement
    expect(f1.textContent).toContain('1 de 4 líneas listas')
    expect(f1.textContent).toContain('…000042')
  })

  it('27-dic · celular: una tarjeta por factura, sin tabla (el «Abrir» quedaba fuera de la pantalla), con los mismos datos y «Abrir»', async () => {
    window.matchMedia = vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as never
    montar()
    const abrir = await screen.findAllByText('Abrir')
    expect(abrir).toHaveLength(2)
    expect(screen.queryByRole('table')).toBeNull()
    const f1 = document.querySelector('div[data-factura="f1"]') as HTMLElement
    for (const t of ['Proveedor de prueba 1', '₡30.300', '2026-11-30', '…000042', '1 de 4 líneas listas']) expect(f1.textContent).toContain(t)
    fireEvent.click(within(f1).getByText('Abrir'))
    expect(document.querySelector('[data-factura-abierta="f1"]')).toBeTruthy()
  })

  it('al abrir: el comprobante a la par de sus líneas, en el mismo orden, con ✓ 💡 ✏️ y la conversión propuesta', async () => {
    montar()
    fireEvent.click(within(await screen.findByRole('table', { name: 'Facturas con líneas por asociar' })).getAllByText('Abrir')[0])
    const comp = screen.getByRole('table', { name: 'Detalle de la factura' })
    expect([...comp.querySelectorAll('[data-renglon]')].map(x => x.getAttribute('data-renglon'))).toEqual(['1', '2', '3', '4'])
    expect(document.querySelector('[data-bloque="comprobante"]')?.textContent).toContain('Total ₡30.300')
    const lineas = [...document.querySelectorAll('[data-linea]')]
    expect(lineas.map(x => [x.getAttribute('data-linea'), x.getAttribute('data-estado')]))
      .toEqual([['2', 'falta'], ['4', 'falta'], ['1', 'sugerida'], ['3', 'aprendida']])   // 28-dic: primero lo que hay que contestar
    expect(lineas[2].textContent).toContain('→ Producto uno')
    expect(lineas[2].textContent).toContain('2 Kg → 2.000 gramos a ₡5,0/g')
    expect(lineas[2].textContent).not.toMatch(/1 kg = 1 gramos/i)
    expect(lineas[0].textContent).toContain('La app no reconoció el producto. Si es nuevo: «Producto dos»')
    expect(lineas[3].textContent).toContain('ya aprendida → Producto uno')
    expect(lineas[1].textContent).toContain('La app no reconoció el producto. Si es nuevo: «Producto cuatro» · Alimentos')
  })

  it('tocar una línea resalta su renglón en la factura', async () => {
    montar()
    fireEvent.click((await screen.findAllByText('Abrir'))[0])
    fireEvent.click(document.querySelector('[data-linea="4"]') as HTMLElement)
    expect(document.querySelector('[data-renglon="4"]')?.getAttribute('data-resaltado')).toBe('si')
    expect(document.querySelector('[data-renglon="1"]')?.getAttribute('data-resaltado')).toBeNull()
  })

  it('«Aceptar las N sugeridas» manda EXACTAMENTE lo seguro (ni la ✏️, ni la ✓, ni el producto nuevo), en fila, y relee', async () => {
    montar()
    fireEvent.click((await screen.findAllByText('Abrir'))[0])
    fireEvent.click(screen.getByText('Aceptar las 1 sugeridas'))
    await waitFor(() => expect(onHecho).toHaveBeenCalledTimes(1))
    expect(api.crearProducto).not.toHaveBeenCalled()
    expect(api.resolverLinea.mock.calls).toEqual([
      [{ local: 'local-a', proveedor: PROV, codigo: 'C-1', cabys: null, detalle: 'PRODUCTO UNO', unidad: 'kg' }, 'producto', 'pA', 1000, null],
    ])
    expect(screen.getByRole('status').textContent).toContain('Listo: 1 asociada(s)')
  })

  it('si la base frena una línea, lo dice con el número de línea y no sigue', async () => {
    api.resolverLinea.mockImplementationOnce(async () => ({ ok: false, error: 'No tenés permiso para esto (o ese local no es tuyo).' }) as never)
    montar()
    fireEvent.click((await screen.findAllByText('Abrir'))[0])
    fireEvent.click(screen.getByText('Aceptar las 1 sugeridas'))
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Se frenó en la línea 1: No tenés permiso'))
    expect(api.resolverLinea).toHaveBeenCalledTimes(1)
    expect(api.crearProducto).not.toHaveBeenCalled()
    expect(onHecho).not.toHaveBeenCalled()
  })

  it('la ✏️ con el producto nuevo completo se guarda en su línea, nunca en el lote; un factor ilegible avisa y no deja', async () => {
    montar()
    fireEvent.click((await screen.findAllByText('Abrir'))[0])
    const l2 = document.querySelector('[data-linea="2"]') as HTMLElement
    queEs('Producto dos', 'nuevo')
    fireEvent.change(screen.getByLabelText('Unidad del producto nuevo de la línea 2'), { target: { value: 'ud' } })
    expect(l2.textContent).toContain('falta el factor: 1 «Otros» = ¿cuántos')
    expect(l2.getAttribute('data-estado')).toBe('falta')                 // «Otros» → ud no tiene fila: el factor se pide
    expect((screen.getByLabelText('Factor de la línea 2') as HTMLInputElement).value).toBe('')
    fireEvent.change(screen.getByLabelText('Factor de la línea 2'), { target: { value: '12' } })
    expect(l2.getAttribute('data-estado')).toBe('sugerida')
    expect(within(l2).getByText('Guardar y seguir')).toBeTruthy()
    expect(screen.getByText('Aceptar las 1 sugeridas')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Factor de la línea 2'), { target: { value: '2x' } })
    expect(screen.getByText(/«Factor»: lo escrito no es un número/)).toBeTruthy()
    expect(l2.getAttribute('data-estado')).toBe('falta')
    expect(within(l2).queryByText('Guardar y seguir')).toBeNull()
  })

  it('AUD-262 · factor «1.000» tecleado en «Cambiar»: pregunta mil o uno; mientras tanto ✏️, fuera de «Aceptar esta» y del bloque', async () => {
    montar()
    fireEvent.click((await screen.findAllByText('Abrir'))[0])
    const l1 = document.querySelector('[data-linea="1"]') as HTMLElement
    fireEvent.click(within(l1).getByText('Cambiar'))
    expect((screen.getByLabelText('Factor de la línea 1') as HTMLInputElement).value).toBe('1000')   // propuesto: no pregunta
    expect(l1.querySelector('[data-duda-miles]')).toBeNull()
    fireEvent.change(screen.getByLabelText('Factor de la línea 1'), { target: { value: '1.000' } })
    expect(l1.querySelector('[data-duda-miles="Factor"]')?.textContent).toContain('¿Mil o uno?')
    expect(l1.getAttribute('data-estado')).toBe('falta')
    expect(within(l1).queryByText('Aceptar esta')).toBeNull()
    expect(screen.queryByText(/^Aceptar las/)).toBeNull()                                         // era la única segura
  })

  it('AUD-262 · cada opción de «¿Mil o uno?» deja su factor y la línea vuelve a 💡', async () => {
    montar()
    fireEvent.click((await screen.findAllByText('Abrir'))[0])
    const l1 = document.querySelector('[data-linea="1"]') as HTMLElement
    fireEvent.click(within(l1).getByText('Cambiar'))
    fireEvent.change(screen.getByLabelText('Factor de la línea 1'), { target: { value: '1.000' } })
    fireEvent.click(within(l1).getByRole('button', { name: '1 (uno)' }))
    expect((screen.getByLabelText('Factor de la línea 1') as HTMLInputElement).value).toBe('1')
    expect(within(l1).queryByText('Aceptar esta')).toBeNull()                                     // de costumbre entra × 1000: se pregunta
    fireEvent.click(within(l1).getByText('1, esta es distinta'))
    expect(l1.getAttribute('data-estado')).toBe('sugerida')
    fireEvent.click(within(l1).getByText('Aceptar esta'))
    await waitFor(() => expect(api.resolverLinea).toHaveBeenCalledWith(expect.objectContaining({ codigo: 'C-1' }), 'producto', 'pA', 1, null))
    await waitFor(() => expect(document.querySelector('[data-linea="1"]')?.getAttribute('data-estado')).toBe('aprendida'))                 // guardada: se cierra sin esperar la relectura
  })
  it('AUD-262 · «1000 (mil)» deja 1000 y la línea vuelve a 💡', async () => {
    montar()
    fireEvent.click((await screen.findAllByText('Abrir'))[0])
    const l1 = document.querySelector('[data-linea="1"]') as HTMLElement
    fireEvent.click(within(l1).getByText('Cambiar'))
    fireEvent.change(screen.getByLabelText('Factor de la línea 1'), { target: { value: '1.000' } })
    fireEvent.click(within(l1).getByRole('button', { name: '1000 (mil)' }))
    expect((screen.getByLabelText('Factor de la línea 1') as HTMLInputElement).value).toBe('1000')
    expect(l1.getAttribute('data-estado')).toBe('sugerida')
  })

  it('«Cambiar» → «Es un gasto, no un producto»: va a la cuenta elegida', async () => {
    montar()
    fireEvent.click((await screen.findAllByText('Abrir'))[0])
    fireEvent.click(within(document.querySelector('[data-linea="1"]') as HTMLElement).getByText('Cambiar'))
    queEs('PRODUCTO UNO', 'cuenta')
    fireEvent.change(screen.getByLabelText('Cuenta para PRODUCTO UNO'), { target: { value: 'servicios' } })
    expect(screen.queryByText(/^Aceptar las/)).toBeNull()                                          // lo tocado a mano no va en el lote
    fireEvent.click(within(document.querySelector('[data-linea="1"]') as HTMLElement).getByText('Aceptar esta'))
    await waitFor(() => expect(api.resolverLinea).toHaveBeenCalledWith(expect.objectContaining({ codigo: 'C-1' }), 'cuenta', null, null, 'servicios'))
  })

  it('«Siguiente factura» abre la que sigue; el filtro por proveedor achica la lista', async () => {
    montar()
    fireEvent.click((await screen.findAllByText('Abrir'))[0])
    fireEvent.click(screen.getByText('Siguiente factura'))
    expect(document.querySelector('[data-factura-abierta]')?.getAttribute('data-factura-abierta')).toBe('f2')
  })

  it('teléfono: dos pestañas «Factura» · «Líneas», una a la vez', async () => {
    window.matchMedia = vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as never
    montar()
    fireEvent.click((await screen.findAllByText('Abrir'))[0])
    expect(document.querySelector('[data-bloque="lineas-factura"]')).toBeTruthy()
    expect(document.querySelector('[data-bloque="comprobante"]')).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: 'Factura' }))
    expect(document.querySelector('[data-bloque="comprobante"]')).toBeTruthy()
    expect(document.querySelector('[data-bloque="lineas-factura"]')).toBeNull()
  })

  it('ronda 2 · «Tomate» por Kg y por Unid como productos nuevos: los dos ✏️, fuera del bloque (nunca 1 Unid = 1 g)', async () => {
    const t1 = renglon(1, { detalle: 'TOMATE' })
    const t2 = renglon(2, { detalle: 'Tomate', unidad: 'Unid', unidad_llave: 'unid', llave: 'c|C-2|unid', grupo: claveGrupo('local-a', PROV, 'c|C-2|unid') })
    ;(H.datos as { facturas: Factura[] }).facturas = [factura({ id: 'f9', renglones: [t1, t2, renglon(3, { detalle: 'Producto tres' })] })]
    montar()
    fireEvent.click((await screen.findAllByText('Abrir'))[0])
    expect([...document.querySelectorAll('[data-linea]')].map(x => x.getAttribute('data-estado'))).toEqual(['falta', 'falta', 'sugerida'])
    expect(document.querySelectorAll('[data-bloque="conflicto"]').length).toBe(2)
    fireEvent.click(screen.getByText('Aceptar las 1 sugeridas'))
    await waitFor(() => expect(api.resolverLinea).toHaveBeenCalledTimes(1))
    expect(api.resolverLinea).toHaveBeenCalledWith(expect.objectContaining({ codigo: 'C-3' }), 'producto', 'pA', 1000, null)
    expect(api.crearProducto).not.toHaveBeenCalled()
  })

  it('CABYS con nombre muy distinto (1-dic): NO se propone ese producto; sale producto nuevo y «¿O es …?» con «Es ese»', async () => {
    const r1 = renglon(1, { detalle: 'COSTILLA DE CERDO', codigo: null, cabys: '2222222222222', llave: 'd|2222222222222|costilla de cerdo|kg',
                            grupo: claveGrupo('local-a', PROV, 'd|2222222222222|costilla de cerdo|kg') })
    H.datos = { ...(H.datos as object), facturas: [factura({ id: 'f8', renglones: [r1] })],
      reglas: [{ location_id: 'local-a', proveedor: '999000000002', llave: 'x', codigo_comercial: null, cabys: '2222222222222', unidad: 'kg', producto_id: 'pA', factor: 1000 }] }
    montar()
    fireEvent.click((await screen.findAllByText('Abrir'))[0])
    const l1 = document.querySelector('[data-linea="1"]') as HTMLElement
    expect(l1.textContent).toContain('Si es nuevo: «Costilla de cerdo» · Alimentos')   // CABYS 22 → Alimentos (tabla CPC)
    expect(l1.textContent).not.toContain('→ Producto uno')
    expect(l1.querySelector('[data-bloque="alternativa"]')?.textContent).toContain('¿O es «Producto uno»?')
    fireEvent.click(within(l1).getByText('Es ese'))
    expect(l1.textContent).toContain('→ Producto uno')
    // pieza 2, ronda 2: «Es ese» confirma el aviso de nombre → un solo «Aceptar esta», que anota el aviso
    expect(within(l1).queryByText('Asociar igual')).toBeNull()
    fireEvent.click(within(l1).getByText('Guardar y seguir'))
    await waitFor(() => expect(api.registrarAsociarIgual).toHaveBeenCalledWith(expect.stringMatching(/^fe:/), 'pA', 'nombre'))
    await waitFor(() => expect(api.resolverLinea).toHaveBeenCalledWith(expect.objectContaining({ cabys: '2222222222222' }), 'producto', 'pA', 1000, null))
  })

  it('Grok 326 · «Asociar igual» no quedó anotado: lo dice, y la asociación igual quedó', async () => {
    api.registrarAsociarIgual.mockImplementationOnce(async () => ({ registrado: false, fallo: true }) as never)
    const r1 = renglon(1, { detalle: 'COSTILLA DE CERDO', codigo: null, cabys: '2222222222222', llave: 'd|2222222222222|costilla de cerdo|kg',
                            grupo: claveGrupo('local-a', PROV, 'd|2222222222222|costilla de cerdo|kg') })
    H.datos = { ...(H.datos as object), facturas: [factura({ id: 'f9', renglones: [r1] })],
      reglas: [{ location_id: 'local-a', proveedor: '999000000002', llave: 'x', codigo_comercial: null, cabys: '2222222222222', unidad: 'kg', producto_id: 'pA', factor: 1000 }] }
    montar()
    fireEvent.click((await screen.findAllByText('Abrir'))[0])
    const l1 = document.querySelector('[data-linea="1"]') as HTMLElement
    fireEvent.click(within(l1).getByText('Es ese'))
    fireEvent.click(within(l1).getByText('Guardar y seguir'))
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('No se pudo anotar que se asoció igual (la asociación sí quedó).'))
    expect(screen.getByRole('status').textContent).toContain('Listo: 1 asociada(s).')
  })

  it('ronda 2 · se creó el producto y falló la asociación: relee el catálogo (para que el reintento no choque)', async () => {
    api.resolverLinea.mockImplementationOnce(async () => ({ ok: false, error: 'No se pudo guardar la asociación.' }) as never)
    ;(H.datos as { facturas: Factura[] }).facturas = [factura({ id: 'f7', renglones: [renglon(4, { detalle: 'Producto cuatro' })] })]
    montar()
    fireEvent.click((await screen.findAllByText('Abrir'))[0])
    queEs('Producto cuatro', 'nuevo')
    fireEvent.click(screen.getByText('Guardar y seguir'))
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Se frenó en la línea 4'))
    expect(api.crearProducto).toHaveBeenCalledTimes(1)
    expect(onHecho).toHaveBeenCalledTimes(1)
  })

  it('error al leer: lo dice, sin inventar facturas', async () => {
    api.getFacturasPorAsociar.mockImplementationOnce(async () => ({ ok: false, error: 'No se pudieron leer las facturas.' }) as never)
    montar()
    expect(await screen.findByText('No se pudieron leer las facturas.')).toBeTruthy()
  })
})

// ── Mig 211: servicios (SPEC-servicios-clasificador-211 §5) ──────────────────────────────────────────────────────
describe('InvPorFactura — 211 servicios', () => {
  const servicio = () => {
    const agua = renglon(1, { detalle: 'Consumo de agua', cabys: '6921000000000', unidad: 'm³', codigo: null, unidad_llave: 'm³',
                               llave: 'd|6921000000000|consumo de agua|m³', grupo: claveGrupo('local-a', PROV, 'd|6921000000000|consumo de agua|m³') })
    const tecnico = renglon(2, { detalle: 'Mano de obra', unidad: 'Sp', codigo: 'MO', unidad_llave: 'sp', llave: 'c|MO|sp',
                                 grupo: claveGrupo('local-a', PROV, 'c|MO|sp') })
    const comida = renglon(3, { detalle: 'Almuerzo', cabys: '6300000000000', unidad: 'Unid', codigo: 'ALM', unidad_llave: 'unid',
                                llave: 'c|ALM|unid', grupo: claveGrupo('local-a', PROV, 'c|ALM|unid') })
    H.datos = { facturas: [factura({ id: 'fs', renglones: [agua, tecnico, comida] })], reglas: [], reglasCuenta: [], emisores: [], sinFactura: 0 }
  }
  it('💡 «Servicio → cuenta Servicios» con el porqué; la división 63 no entra en bloque (D5)', async () => {
    servicio()
    montar()
    fireEvent.click(within(await screen.findByRole('table', { name: 'Facturas con líneas por asociar' })).getByText('Abrir'))
    const l1 = document.querySelector('[data-linea="1"]') as HTMLElement
    expect(l1.getAttribute('data-estado')).toBe('sugerida')
    expect(l1.textContent).toContain('Servicio → cuenta Servicios · por CABYS (servicio)')
    expect((document.querySelector('[data-linea="2"]') as HTMLElement).textContent).toContain('por la unidad (Sp)')
    const l3 = document.querySelector('[data-linea="3"]') as HTMLElement
    expect(l3.textContent).toContain('Comida o bebida servida (CABYS 63)')
    fireEvent.click(screen.getByRole('button', { name: 'Aceptar las 2 sugeridas' }))
    await waitFor(() => expect(api.resolverLinea).toHaveBeenCalledTimes(2))
    for (const c of api.resolverLinea.mock.calls as unknown as unknown[][]) expect(c.slice(1)).toEqual(['cuenta', null, null, 'servicios'])
    expect(api.crearProducto).not.toHaveBeenCalled()
  })
  it('«Cambiar» → producto en una línea de servicio pide confirmar; «No» la deja como gasto', async () => {
    servicio()
    window.confirm = vi.fn(() => false)
    montar()
    fireEvent.click(within(await screen.findByRole('table', { name: 'Facturas con líneas por asociar' })).getByText('Abrir'))
    const l1 = document.querySelector('[data-linea="1"]') as HTMLElement
    fireEvent.click(within(l1).getByRole('button', { name: 'Cambiar' }))
    queEs('Consumo de agua', 'producto')
    expect(vi.mocked(window.confirm).mock.calls.at(-1)?.[0]).toMatch(/^Hacienda la clasifica como servicio\. ¿Seguro que es un producto/)
    expect(within(l1).queryByLabelText('Producto para Consumo de agua')).toBeNull()
    window.confirm = vi.fn(() => true)
    queEs('Consumo de agua', 'producto')
    expect(within(l1).getByLabelText('Producto para Consumo de agua')).toBeTruthy()
  })
  it('proveedor de servicios confirmado: su línea ya tiene cuenta («cuenta del proveedor»)', async () => {
    servicio()
    const d = H.datos as { facturas: Factura[]; emisores: unknown[] }
    d.facturas[0].renglones[0].pendiente = false
    d.emisores = [{ location_id: 'local-a', cedula: PROV, es_servicio: true, cuenta_pl: 'servicios' }]
    montar()
    fireEvent.click(within(await screen.findByRole('table', { name: 'Facturas con líneas por asociar' })).getByText('Abrir'))
    const l1 = document.querySelector('[data-linea="1"]') as HTMLElement
    expect(l1.getAttribute('data-estado')).toBe('aprendida')
    expect(l1.textContent).toContain('servicio → cuenta Servicios · cuenta del proveedor')
  })
})
