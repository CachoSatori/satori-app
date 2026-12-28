// @vitest-environment happy-dom
// Factor automático desde la descripción (G017-04/269, B-1/B-2) en pantalla: «Por factura» (💡 con «Leído de la
// descripción», confianza media «a confirmar» FUERA de «Aceptar las N sugeridas», editor prellenado sin la pregunta de
// miles salvo que la persona edite) y «Cambiar» de «Productos» (arranca con el factor leído). Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { Factura } from '../../shared/fe/porFactura'
import { claveGrupo } from '../../shared/fe/porFactura'
import type { CostoProducto, GrupoCola, ProductoCat } from '../../shared/fe/costos'
import type { DetalleProducto } from '../../shared/api/invCompras'
import type { Asociacion } from '../../shared/fe/productosAsociaciones'

const H = vi.hoisted(() => ({ datos: null as unknown, det: null as unknown }))
const api = vi.hoisted(() => ({
  // mig 229: sin la función en la base, «Aceptar las N» vuelve a ir en fila (lo que prueban estos casos)
  aceptarLote: vi.fn(async () => ({ ok: false, error: 'inv_lote_aceptar no está en esta base' })),
  deshacerLote: vi.fn(),
  LOTE_NO_DISPONIBLE: 'inv_lote_aceptar no está en esta base',
  getFacturasPorAsociar: vi.fn(async () => ({ ok: true, data: H.datos })),
  getDetalleProducto: vi.fn(async () => ({ ok: true, data: H.det })),
  crearProducto: vi.fn(async () => ({ ok: true, data: { resultado: 'creado', id: 'p-nuevo' } })),
  resolverLinea: vi.fn(async () => ({ ok: true, data: { resultado: 'asociada' } })),
  getReasignaciones: vi.fn(async () => ({ ok: true, data: [] })),
  registrarAsociarIgual: vi.fn(async () => ({ registrado: false })),
  reintentarAsociarIgual: vi.fn(),
}))
vi.mock('../../shared/api/fichaProducto', async () => (await import('./ficha.testutil')).lecturasFalsas())
vi.mock('../../shared/api/invCompartidos', () => ({ compartidosLeer: vi.fn(async () => ({ ok: true, data: [] })), compartirProducto: vi.fn() }))   // 304
vi.mock('../../shared/api/invCompras', () => api)

import InvPorFactura from './InvPorFactura'
import { abrirSeccion, elegirProducto, queEs } from './ficha.testutil'
import InvProductos from './InvProductos'

const PROV = '999000000001'
/** argumentos de cada llamada a resolverLinea: (línea, tipo, destino, factor, …) */
const llamadas = () => api.resolverLinea.mock.calls as unknown as [{ codigo: string }, string, string, number][]
const CAB = '2411111111111'
const renglon = (n: number, detalle: string, uc: string | null, o: Partial<Factura['renglones'][number]> = {}): Factura['renglones'][number] => {
  const ll = `c|C-${n}|${uc ? uc.toLowerCase() : 'unid'}`
  return {
    location_id: 'local-a', proveedor: PROV, numero_linea: n, codigo: `C-${n}`, cabys: CAB, detalle, unidad: 'Unid', unidad_comercial: uc,
    cantidad: 1, precio_unitario: 24000, descuento: null, subtotal: 24000, monto_total: 24000, impuesto_tarifa: 13, impuesto_monto: 3120,
    total_linea: 27120, unidad_llave: uc ? uc.toLowerCase() : 'unid', llave: ll, grupo: claveGrupo('local-a', PROV, ll), pendiente: true, ...o,
  }
}
const factura = (renglones: Factura['renglones']): Factura => ({
  id: 'f1', location_id: 'local-a', clave: '50600000000000000000000000000000000000000000000001', tipo: 'factura', fecha: '2026-11-30',
  proveedor: PROV, emisor_nombre: 'Distribuidora ficticia', consecutivo: '00100001010000000042', moneda: 'CRC', tipo_cambio: 1,
  total_venta_neta: 48000, total_descuentos: null, total_impuesto: 6240, total_comprobante: 54240, renglones, pendientes: renglones.length,
})
const prods: ProductoCat[] = [{ id: 'pC', location_id: 'local-a', nombre: 'Cerveza', unidad: 'ud', area: 'barra', categoria: 'cervezas', cuenta_pl: 'cervezas' },
                              { id: 'pR', location_id: 'local-a', nombre: 'Arroz sushi', unidad: 'g', area: 'cocina', categoria: 'alimentos', cuenta_pl: 'alimentos' }]
const cuentas = [{ id: 'cervezas', nombre: 'Cervezas', tipo: 'costo_ventas', finance_account_id: null }]
const grupos: GrupoCola[] = []
const onHecho = vi.fn()
const reglaCab = { location_id: 'local-a', proveedor: '999000000002', llave: 'x', codigo_comercial: null, cabys: CAB, unidad: 'unid', producto_id: 'pC', factor: 24 }

beforeEach(() => {
  H.datos = {
    facturas: [factura([renglon(1, 'Cerveza 330ML 1X24', 'CJ'), renglon(2, 'Cerveza lata 330ML 1X24', null)])],
    reglas: [reglaCab], reglasCuenta: [], sinFactura: 0,
  }
  window.matchMedia = vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as never
  window.confirm = vi.fn(() => true)
})
afterEach(() => vi.clearAllMocks())

const abrirFactura = async () => {
  render(<InvPorFactura grupos={grupos} productos={prods} cuentas={cuentas} ultimoDe={new Map([['pC', 950]])} local={() => ''} onHecho={onHecho} />)
  fireEvent.click((await screen.findAllByText('Abrir'))[0])
}

describe('«Por factura» · factor leído de la descripción', () => {
  it('alta (CJ) y media (sin unidad comercial): las dos × 24 con «Leído de la descripción»; la media dice el porqué', async () => {
    await abrirFactura()
    const l1 = document.querySelector('[data-linea="1"]') as HTMLElement
    const l2 = document.querySelector('[data-linea="2"]') as HTMLElement
    expect(l1.querySelector('[data-bloque="leido-descripcion"]')?.textContent).toContain('Leído de la descripción: 24 × 330 ml = 24 ud')
    expect(l1.textContent).toContain('1 Unid → 24 unidad')
    expect(l1.querySelector('[data-bloque="a-confirmar"]')).toBeNull()
    expect(l2.querySelector('[data-bloque="leido-descripcion"]')?.textContent).toContain('24 × 330 ml = 24 ud')
    expect(l2.querySelector('[data-bloque="a-confirmar"]')?.textContent).toMatch(/A confirmar: .*no confirma que sea el empaque/)
  })

  it('«Aceptar las N sugeridas» lleva SOLO la alta; la media se acepta en su línea', async () => {
    await abrirFactura()
    fireEvent.click(screen.getByText('Aceptar las 1 sugeridas'))
    await waitFor(() => expect(onHecho).toHaveBeenCalledTimes(1))
    expect(llamadas().map(c => [c[0].codigo, c[2], c[3]])).toEqual([['C-1', 'pC', 24]])
    vi.clearAllMocks()
    const l2 = document.querySelector('[data-linea="2"]') as HTMLElement
    queEs('Cerveza lata 330ML 1X24', 'nuevo')                      // 28-dic: es un producto nuevo, primero se confirma
    fireEvent.click(await within(l2).findByText('Guardar y seguir'))
    await waitFor(() => expect(api.resolverLinea).toHaveBeenCalledTimes(1))
    expect(llamadas()[0][3]).toBe(24)
  })

  it('editor: elegir el producto prellena el factor leído y lo muestra, sin preguntar «¿mil o uno?»; si la persona edita, pregunta', async () => {
    H.datos = { facturas: [factura([renglon(1, 'Arroz p/sushi 50lb', 'SACO', { cabys: null })])], reglas: [], reglasCuenta: [], sinFactura: 0 }
    await abrirFactura()
    const l1 = document.querySelector('[data-linea="1"]') as HTMLElement
    fireEvent.click(within(l1).getByText('Cambiar'))
    elegirProducto('Arroz p/sushi 50lb', 'pR', 'arroz')
    expect((screen.getByLabelText('Factor de la línea 1') as HTMLInputElement).value).toBe('22680')
    expect(l1.querySelector('[data-bloque="leido-editor"]')?.textContent).toBe('Leído de la descripción: 50 lb = 22 680 g')
    expect(l1.querySelector('[data-duda-miles]')).toBeNull()
    fireEvent.change(screen.getByLabelText('Factor de la línea 1'), { target: { value: '22.680' } })
    expect(l1.querySelector('[data-duda-miles="Factor"]')).not.toBeNull()
    expect(l1.querySelector('[data-bloque="leido-editor"]')).toBeNull()   // lo tecleado ya no es «leído»
  })

  it('ambiguo («Cajas 4x6») a un producto en ud: ✏️ sin factor y el porqué', async () => {
    H.datos = { facturas: [factura([renglon(1, 'Cajas 4x6', null)])], reglas: [reglaCab], reglasCuenta: [], sinFactura: 0 }
    await abrirFactura()
    const l1 = document.querySelector('[data-linea="1"]') as HTMLElement
    expect(l1.getAttribute('data-estado')).toBe('falta')
    expect(l1.querySelector('[data-bloque="a-confirmar"]')?.textContent).toContain('No se propone el factor desde la descripción: ambiguo')
  })
})

describe('ronda 3 · CABYS no alimentario: empaque leído «a confirmar», fuera del bloque', () => {
  it('«Vaso desechable 1X24» (CJ, CABYS 364) sale × 24 con el porqué y NO entra en «Aceptar las N»; la cerveza (alta) sí', async () => {
    const vaso: ProductoCat = { id: 'pV', location_id: 'local-a', nombre: 'Vaso desechable', unidad: 'ud', area: 'barra', categoria: 'insumos', cuenta_pl: 'descartables' }
    H.datos = {
      facturas: [factura([renglon(1, 'Cerveza 330ML 1X24', 'CJ'), renglon(2, 'Vaso desechable 1X24', 'CJ', { cabys: '3641111111111' })])],
      reglas: [reglaCab], reglasCuenta: [], sinFactura: 0,
    }
    render(<InvPorFactura grupos={grupos} productos={[...prods, vaso]} cuentas={cuentas} ultimoDe={new Map([['pC', 950]])} local={() => ''} onHecho={onHecho} />)
    fireEvent.click((await screen.findAllByText('Abrir'))[0])
    const l2 = document.querySelector('[data-linea="2"]') as HTMLElement
    expect(l2.querySelector('[data-bloque="leido-descripcion"]')?.textContent).toContain('Leído de la descripción: 24 unidades = 24 ud')
    expect(l2.querySelector('[data-bloque="a-confirmar"]')?.textContent)
      .toContain('A confirmar: el CABYS no es de alimento: se leyó el empaque (24 unidades), confirmalo')
    fireEvent.click(screen.getByText('Aceptar las 1 sugeridas'))
    await waitFor(() => expect(onHecho).toHaveBeenCalledTimes(1))
    expect(llamadas().map(c => [c[0].codigo, c[2], c[3]])).toEqual([['C-1', 'pC', 24]])
    vi.clearAllMocks()
    // se confirma en su línea, con el factor leído
    elegirProducto('Vaso desechable 1X24', 'pV')
    fireEvent.click(within(l2).getByText('Guardar y seguir'))
    await waitFor(() => expect(api.resolverLinea).toHaveBeenCalledTimes(1))
    expect(llamadas()[0].slice(2, 4)).toEqual(['pV', 24])
  })
})

describe('ronda 2 · «¿O es X?» sin resolver queda fuera del bloque', () => {
  const montarAlt = async () => {
    // único producto con ese CABYS y nombre distinto: la línea propone «producto nuevo» con la alternativa «Cerveza»
    H.datos = { facturas: [factura([renglon(1, 'Agua mineral natural', null, { impuesto_tarifa: 1 })])], reglas: [reglaCab], reglasCuenta: [], sinFactura: 0 }
    await abrirFactura()
    return document.querySelector('[data-linea="1"]') as HTMLElement
  }
  it('pendiente: no entra en «Aceptar las N sugeridas» (no crea un duplicado); «Producto nuevo» deja guardarla en su línea, tampoco en el lote', async () => {
    const l1 = await montarAlt()
    expect(l1.querySelector('[data-bloque="alternativa"]')?.textContent).toContain('¿O es «Cerveza»?')
    expect(screen.queryByText(/^Aceptar las/)).toBeNull()
    fireEvent.click(within(l1).getByText('Producto nuevo'))
    expect(l1.querySelector('[data-bloque="alternativa"]')).toBeNull()
    expect(within(l1).getByText('Guardar y seguir')).toBeTruthy()
    expect(screen.queryByText(/^Aceptar las/)).toBeNull()
  })
  it('«Es ese» la asocia al existente (no crea nada): «Es ese» es el segundo toque del aviso de nombre → un solo «Aceptar esta», que lo anota', async () => {
    const l1 = await montarAlt()
    fireEvent.click(within(l1).getByText('Es ese'))
    // pieza 2, ronda 2 (decisión del dueño): el aviso de nombre ya está confirmado; sigue fuera del lote
    const g = l1.querySelector('[data-bloque="guarda-presentacion"]') as HTMLElement
    expect([g.getAttribute('data-aviso'), g.getAttribute('data-confirmado')]).toEqual(['nombre', 'es-ese'])
    expect(g.textContent).toContain('Lo confirmaste con «Es ese»')
    expect(within(l1).queryByText('Asociar igual')).toBeNull()
    expect(screen.queryByText(/^Aceptar las/)).toBeNull()
    // el factor propuesto (1) no es el de costumbre (24): se pregunta
    expect(within(l1).queryByText('Guardar y seguir')).toBeNull()
    fireEvent.click(within(l1).getByText('24, como siempre'))
    fireEvent.click(within(l1).getByText('Guardar y seguir'))
    await waitFor(() => expect(api.registrarAsociarIgual).toHaveBeenCalledWith(expect.stringMatching(/^fe:\d+:1$/), 'pC', 'nombre'))
    await waitFor(() => expect(api.resolverLinea).toHaveBeenCalledTimes(1))
    expect(api.crearProducto).not.toHaveBeenCalled()
    expect(llamadas()[0].slice(2, 4)).toEqual(['pC', 24])
  })
})

describe('«Productos» → «Cambiar» · factor leído como sugerencia', () => {
  const costo: CostoProducto = {
    id: 'pC', location_id: 'local-a', nombre: 'Cerveza', unidad: 'ud', area: 'barra', categoria: 'cervezas', cuenta_pl: 'cervezas', activo: true,
    costo_manual: null, ultimo: null, ultimo_fecha: null, ultimo_proveedor: null, promedio_90: null, compras_90: 0,
    cantidad_30d: 0, referencia: null, fuente: null, sin_precio: true,
  }
  const asoc = (detalle_norm: string): Asociacion => ({
    id: 'r1', location_id: 'local-a', proveedor: PROV, llave: `d|${CAB}|${detalle_norm}|unid`, codigo_comercial: null, cabys: CAB,
    detalle_norm, unidad: 'unid', producto_id: 'pC', factor: 1, creado_en: '2026-11-30T20:00:00Z', creado_rol: 'owner',
  })
  const det = (a: Asociacion): DetalleProducto => ({ asociaciones: [a], compras: [], comprasPorRegla: new Map([['r1', 2]]), nombreProveedor: new Map() })
  const abrir = async () => {
    render(<InvProductos costos={[costo]} productos={prods} cuentas={cuentas} rol="owner" local={() => ''} onHecho={onHecho} />)
    fireEvent.click(within(screen.getByText('Cerveza').closest('tr') as HTMLElement).getByText('Abrir'))
    abrirSeccion('compra')
    await screen.findByText('Líneas de proveedor asociadas a este producto')
    fireEvent.click(screen.getByText('Cambiar'))
  }
  it('ronda 2 · «cerveza 330ml 1x24» guardada × 1: «Cambiar» arranca en × 1 y ofrece «Leído: …; ¿usarlo?»; «Usarlo» pone × 24', async () => {
    H.det = det(asoc('cerveza 330ml 1x24'))
    await abrir()
    const factor = () => (screen.getByLabelText('Factor de la asociación de cerveza 330ml 1x24') as HTMLInputElement).value
    expect(factor()).toBe('1')
    expect((screen.getByText('Guardar cambio') as HTMLButtonElement).disabled).toBe(true)   // un clic no recalcula nada
    expect(document.querySelector('[data-bloque="leido-sugerencia"]')?.textContent).toContain('Leído de la descripción: 24 × 330 ml = 24 ud; ¿usarlo?')
    fireEvent.click(screen.getByText('Usarlo'))
    expect(factor()).toBe('24')
    expect(document.querySelector('[data-bloque="leido-sugerencia"]')).toBeNull()
    fireEvent.click(screen.getByText('Guardar cambio'))
    await waitFor(() => expect(api.resolverLinea).toHaveBeenCalledTimes(1))
    expect(llamadas()[0][3]).toBe(24)
  })
  it('sin contenido en la descripción: arranca con el factor guardado (nada que guardar)', async () => {
    H.det = det(asoc('cerveza nacional'))
    await abrir()
    expect((screen.getByLabelText('Factor de la asociación de cerveza nacional') as HTMLInputElement).value).toBe('1')
    expect((screen.getByText('Guardar cambio') as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('AUD-286 · otra presentación: a confirmar, fuera de «Aceptar las N»', () => {
  const vino: ProductoCat = { id: 'pW', location_id: 'local-a', nombre: 'Vino Ficticio Tinto 750 ml', unidad: 'botella', area: 'barra', categoria: 'vinos', cuenta_pl: 'vinos' }
  const abrir = async () => {
    render(<InvPorFactura grupos={grupos} productos={[...prods, vino]} cuentas={cuentas} ultimoDe={new Map()} local={() => ''} onHecho={onHecho} />)
    fireEvent.click((await screen.findAllByText('Abrir'))[0])
  }
  it('«VINO FICTICIO TINTO 375ML» → «… 750 ml»: el porqué a la vista y el lote lleva SOLO la de 750; la de 375 se acepta en su línea', async () => {
    H.datos = {
      facturas: [factura([renglon(1, 'VINO FICTICIO TINTO 375ML', null, { cabys: null }), renglon(2, 'Vino Ficticio Tinto 750 ml', 'BOT', { cabys: null })])],
      reglas: [], reglasCuenta: [], sinFactura: 0,
    }
    await abrir()
    const l1 = document.querySelector('[data-linea="1"]') as HTMLElement
    const l2 = document.querySelector('[data-linea="2"]') as HTMLElement
    // pieza 2: la guarda única reemplaza a la «otra presentación» de AUD-286 (mismo porqué, ahora con segundo toque)
    expect(l1.querySelector('[data-bloque="guarda-presentacion"]')?.textContent)
      .toContain('A confirmar: otro contenido. La factura dice 375 ml y «Vino Ficticio Tinto 750 ml» es de 750 ml. Puede ser otro artículo. No entra en «Aceptar las N sugeridas».')
    expect(l2.querySelector('[data-bloque="guarda-presentacion"]')).toBeNull()
    expect(within(l1).queryByText(/^(Aceptar esta|Guardar y seguir)$/)).toBeNull()
    fireEvent.click(screen.getByText('Aceptar las 1 sugeridas'))
    await waitFor(() => expect(onHecho).toHaveBeenCalledTimes(1))
    expect(llamadas().map(c => [c[0].codigo, c[2], c[3]])).toEqual([['C-2', 'pW', 1]])
    vi.clearAllMocks()
    elegirProducto('VINO FICTICIO TINTO 375ML', 'pW')
    fireEvent.click(within(l1).getByText('Asociar igual'))
    fireEvent.click(within(l1).getByText('Sí, asociar igual'))
    await waitFor(() => expect(api.resolverLinea).toHaveBeenCalledTimes(1))
    expect(llamadas()[0].slice(2, 4)).toEqual(['pW', 1])
    // D10: la fila de «Asociar igual» (sin la 222 no deja fila, pero el llamado sale con la línea y el aviso)
    await waitFor(() => expect(api.registrarAsociarIgual).toHaveBeenCalledWith(expect.stringMatching(/^fe:\d+:1$/), 'pW', 'otro_contenido'))
  })
  it('elegido a mano en «Cambiar» también queda a confirmar', async () => {
    H.datos = { facturas: [factura([renglon(1, 'Ron ficticio 375ML', null, { cabys: null })])], reglas: [], reglasCuenta: [], sinFactura: 0 }
    await abrir()
    const l1 = document.querySelector('[data-linea="1"]') as HTMLElement
    elegirProducto('Ron ficticio 375ML', 'pW', 'vino')
    expect(l1.querySelector('[data-bloque="guarda-presentacion"]')?.textContent).toContain('La factura dice 375 ml')
    expect(screen.queryByText(/^Aceptar las/)).toBeNull()
  })
  it('ronda 2 · «Es ese» con otra presentación: queda a confirmar y fuera del lote', async () => {
    // paso 4: el único producto del CABYS (el vino de 750) con un nombre que no se parece → «¿O es …?»
    H.datos = {
      facturas: [factura([renglon(1, 'Tinto reserva 375ML', null, { codigo: null, cabys: '2421111111111' })])],
      reglas: [{ ...reglaCab, cabys: '2421111111111', producto_id: 'pW' }], reglasCuenta: [], sinFactura: 0,
    }
    await abrir()
    const l1 = document.querySelector('[data-linea="1"]') as HTMLElement
    expect(l1.querySelector('[data-bloque="guarda-presentacion"]')).toBeNull()
    fireEvent.click(within(l1).getByText('Es ese'))
    expect(l1.querySelector('[data-bloque="guarda-presentacion"]')?.textContent).toContain('La factura dice 375 ml y «Vino Ficticio Tinto 750 ml» es de 750 ml')
    expect(screen.queryByText(/^Aceptar las/)).toBeNull()
    // ronda 2: «Es ese» confirma solo el NOMBRE; con otro contenido sigue el segundo toque
    expect(within(l1).queryByText(/^(Aceptar esta|Guardar y seguir)$/)).toBeNull()
    expect(within(l1).queryByText('Asociar igual')).toBeNull()        // primero, el factor: no es el de costumbre
    fireEvent.click(within(l1).getByText('1, esta es distinta'))
    expect(within(l1).getByText('Asociar igual')).toBeTruthy()
  })
})

describe('ronda 2 · factor que contradice la descripción (a confirmar, sin bloquear)', () => {
  const lav: ProductoCat = { id: 'pLv', location_id: 'local-a', nombre: 'Lavaplatos ficticio', unidad: 'litro', area: 'cocina', categoria: 'insumos', cuenta_pl: 'limpieza' }
  it('«Por factura»: el nombre propuesto no trae el código; escribir × 1000 a mano deja el aviso y saca la línea del lote', async () => {
    H.datos = {
      facturas: [factura([renglon(1, '[ZZ001] LAVAPLATOS FICTICIO 18.9 L', 'CJ', { cabys: null }), renglon(2, 'Cerveza 330ML 1X24', 'CJ')])],
      reglas: [reglaCab], reglasCuenta: [], sinFactura: 0,
    }
    render(<InvPorFactura grupos={grupos} productos={[...prods, lav]} cuentas={cuentas} ultimoDe={new Map()} local={() => ''} onHecho={onHecho} />)
    fireEvent.click((await screen.findAllByText('Abrir'))[0])
    const l1 = document.querySelector('[data-linea="1"]') as HTMLElement
    expect(l1.querySelector('[data-bloque="factor-descripcion"]')).toBeNull()     // propuesto × 18,9: coincide
    expect(screen.getByText('Aceptar las 2 sugeridas')).toBeTruthy()
    fireEvent.click(within(l1).getByText('Cambiar'))
    fireEvent.change(screen.getByLabelText('Factor de la línea 1'), { target: { value: '1000' } })
    expect(l1.querySelector('[data-bloque="factor-descripcion"]')?.textContent)
      .toBe('A confirmar: el factor no coincide con la descripción (dice 18,9 L; factor 1000). Revisá el factor y aceptala en esta línea (no entra en «Aceptar las N sugeridas»).')
    fireEvent.click(screen.getByText('Aceptar las 1 sugeridas'))
    await waitFor(() => expect(onHecho).toHaveBeenCalledTimes(1))
    expect(llamadas().map(c => c[0].codigo)).toEqual(['C-2'])
  })
  it('«Productos» → «Cambiar»: un factor nuevo que contradice avisa sin bloquear; lo guardado solo no avisa', async () => {
    const costo: CostoProducto = {
      id: 'pLv', location_id: 'local-a', nombre: 'Lavaplatos ficticio', unidad: 'litro', area: 'cocina', categoria: 'insumos', cuenta_pl: 'limpieza', activo: true,
      costo_manual: null, ultimo: null, ultimo_fecha: null, ultimo_proveedor: null, promedio_90: null, compras_90: 0,
      cantidad_30d: 0, referencia: null, fuente: null, sin_precio: true,
    }
    const a: Asociacion = {
      id: 'r1', location_id: 'local-a', proveedor: PROV, llave: 'c|ZZ001|unid', codigo_comercial: 'ZZ001', cabys: null,
      detalle_norm: '[zz001] lavaplatos ficticio 18.9 l', unidad: 'unid', producto_id: 'pLv', factor: 1000, creado_en: '2026-12-01T20:00:00Z', creado_rol: 'owner',
    }
    H.det = { asociaciones: [a], compras: [], comprasPorRegla: new Map([['r1', 1]]), nombreProveedor: new Map() } as DetalleProducto
    render(<InvProductos costos={[costo]} productos={[...prods, lav]} cuentas={cuentas} rol="owner" local={() => ''} onHecho={onHecho} />)
    fireEvent.click(within(screen.getByText('Lavaplatos ficticio').closest('tr') as HTMLElement).getByText('Abrir'))
    abrirSeccion('compra')
    await screen.findByText('Líneas de proveedor asociadas a este producto')
    fireEvent.click(screen.getByText('Cambiar'))
    expect(document.querySelector('[data-bloque="factor-descripcion"]')).toBeNull()   // la regla guardada (× 1000) no se toca
    const cuadro = screen.getByLabelText('Factor de la asociación de [zz001] lavaplatos ficticio 18.9 l')
    fireEvent.change(cuadro, { target: { value: '500' } })
    expect(document.querySelector('[data-bloque="factor-descripcion"]')?.textContent)
      .toBe('A confirmar: el factor no coincide con la descripción (dice 18,9 L; factor 500). Revisalo antes de guardar.')
    expect((screen.getByText('Guardar cambio') as HTMLButtonElement).disabled).toBe(false)
    fireEvent.change(cuadro, { target: { value: '18,9' } })
    expect(document.querySelector('[data-bloque="factor-descripcion"]')).toBeNull()
  })
})
