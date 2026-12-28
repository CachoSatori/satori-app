// @vitest-environment happy-dom
// Contenido por unidad, pieza 2 (SPEC-contenido-por-unidad §3.3, §3.4, §6 fila 2): las guardas en la ingesta, por pantalla.
// Los dos casos de §1.6 (ficticios: café molido de 1 kg → artículo de cápsulas; ron → licor de coco de la misma botella)
// quedan FUERA del lote y piden segundo toque («Asociar igual» → «Sí, asociar igual»). Una línea sin aviso sigue en el
// lote. «Es otro artículo» abre la elección. Foto: la misma guarda (punto «foto») antes de «Confirmar». Datos ficticios.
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
  registrarAsociarIgual: vi.fn(async () => ({ registrado: true })),
  reintentarAsociarIgual: vi.fn(),
}))
vi.mock('../../shared/api/invCompras', () => api)

import { elegirProducto } from './ficha.testutil'
import InvPorFactura from './InvPorFactura'

const PROV = '999000000001'
const CLAVE = '50600000000000000000000000000000000000000000000077'
const ALIM = '2399999000000'
const renglon = (n: number, detalle: string, o: Partial<Factura['renglones'][number]> = {}): Factura['renglones'][number] => {
  const ll = `c|C-${n}|unid`
  return {
    location_id: 'local-a', proveedor: PROV, numero_linea: n, codigo: `C-${n}`, cabys: ALIM, detalle, unidad: 'Unid', unidad_comercial: null,
    cantidad: 2, precio_unitario: 5000, descuento: null, subtotal: 10000, monto_total: 10000, impuesto_tarifa: 13, impuesto_monto: 1300,
    total_linea: 11300, unidad_llave: 'unid', llave: ll, grupo: claveGrupo('local-a', PROV, ll), pendiente: true, ...o,
  }
}
// La regla de «mismo código, otra unidad» (paso 2 de la cascada): propone el artículo existente con el factor de la tabla.
const regla = (n: number, producto_id: string) =>
  ({ location_id: 'local-a', proveedor: PROV, llave: `c|C-${n}|caja`, codigo_comercial: `C-${n}`, cabys: ALIM, unidad: 'caja', producto_id, factor: 1 })
// Con la 222 el artículo trae unidad base y contenido; la guarda ya los usa si vienen (acá, a mano en el fixture).
const prods = [
  { id: 'pCaf', location_id: 'local-a', nombre: 'Café en cápsulas', unidad: 'ud', area: 'barra', categoria: 'alimentos', cuenta_pl: 'alimentos', unidad_base: 'ud', contenido_base: 1 },
  { id: 'pLic', location_id: 'local-a', nombre: 'Licor de coco', unidad: 'botella', area: 'barra', categoria: 'licores', cuenta_pl: 'licores', unidad_base: 'ml', contenido_base: 750 },
  { id: 'pLe', location_id: 'local-a', nombre: 'Leche entera 1 L', unidad: 'botella', area: 'cocina', categoria: 'alimentos', cuenta_pl: 'alimentos' },
] as unknown as ProductoCat[]
const cuentas = [{ id: 'alimentos', nombre: 'Alimentos', tipo: 'costo_ventas', finance_account_id: null }]
const grupos: GrupoCola[] = []
const onHecho = vi.fn()

beforeEach(() => {
  H.datos = {
    facturas: [{
      id: 'f1', location_id: 'local-a', clave: CLAVE, tipo: 'factura', fecha: '2026-11-30', proveedor: PROV, emisor_nombre: 'Proveedor ficticio',
      consecutivo: '00100001010000000077', moneda: 'CRC', tipo_cambio: 1, total_venta_neta: 30000, total_descuentos: null, total_impuesto: 3900,
      total_comprobante: 33900, pendientes: 3,
      renglones: [renglon(1, 'CAFE MOLIDO 1KG'), renglon(2, 'RON AÑEJO 750ML', { cabys: '2419999000000' }), renglon(3, 'LECHE ENTERA 1000 ML')],
    } satisfies Factura],
    reglas: [regla(1, 'pCaf'), regla(2, 'pLic'), regla(3, 'pLe')], reglasCuenta: [], emisores: [], sinFactura: 0,
  }
  window.matchMedia = vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as never
})
afterEach(() => vi.clearAllMocks())

const abrir = async () => {
  render(<InvPorFactura grupos={grupos} productos={prods} cuentas={cuentas} ultimoDe={new Map()} local={() => ''} onHecho={onHecho} />)
  fireEvent.click(await screen.findByText('Abrir'))
  return (n: number) => document.querySelector(`[data-linea="${n}"]`) as HTMLElement
}

describe('pieza 2 · «Por factura»: los dos casos de §1.6', () => {
  it('café molido 1 kg → cápsulas (otro contenido) y ron → licor de coco (nombre): fuera del lote; la leche sí entra', async () => {
    const linea = await abrir()
    // al cargar los datos se vuelve a probar si existe la función de «Asociar igual» (ronda 2)
    expect(api.reintentarAsociarIgual).toHaveBeenCalled()
    const g1 = linea(1).querySelector('[data-bloque="guarda-presentacion"]') as HTMLElement
    expect(g1.getAttribute('data-aviso')).toBe('otro_contenido')
    expect(g1.textContent).toContain('A confirmar: otro contenido. La factura dice 1 kg y este artículo se usa por unidad.')
    const g2 = linea(2).querySelector('[data-bloque="guarda-presentacion"]') as HTMLElement
    expect(g2.getAttribute('data-aviso')).toBe('nombre')
    expect(g2.textContent).toContain('El nombre de la factura no se parece a “Licor de coco”.')
    expect(linea(3).querySelector('[data-bloque="guarda-presentacion"]')).toBeNull()
    // las dos con aviso no tienen «Aceptar esta»; la sin aviso, sí
    expect(within(linea(1)).queryByText(/^(Aceptar esta|Guardar y seguir)$/)).toBeNull()
    expect(within(linea(2)).queryByText(/^(Aceptar esta|Guardar y seguir)$/)).toBeNull()
    expect(within(linea(3)).getByText('Aceptar esta')).toBeTruthy()
    // el lote lleva SOLO la leche
    fireEvent.click(screen.getByText('Aceptar las 1 sugeridas'))
    await waitFor(() => expect(api.resolverLinea).toHaveBeenCalledTimes(1))
    expect(api.resolverLinea).toHaveBeenCalledWith(expect.objectContaining({ codigo: 'C-3' }), 'producto', 'pLe', 1, null)
    expect(api.registrarAsociarIgual).not.toHaveBeenCalled()
  })

  it('«Asociar igual» pide un segundo toque y deja la fila de D10 (línea, artículo y aviso)', async () => {
    const linea = await abrir()
    expect(within(linea(1)).queryByText('Asociar igual')).toBeNull()      // ronda 2: primero se elige
    elegirProducto('CAFE MOLIDO 1KG', 'pCaf')
    fireEvent.click(within(linea(1)).getByText('Asociar igual'))
    expect(api.resolverLinea).not.toHaveBeenCalled()
    expect(within(linea(1)).getByText('¿Seguro que es este artículo?')).toBeTruthy()
    // «No» vuelve atrás sin asociar
    fireEvent.click(within(linea(1)).getByText('No'))
    expect(within(linea(1)).queryByText('Sí, asociar igual')).toBeNull()
    fireEvent.click(within(linea(1)).getByText('Asociar igual'))
    fireEvent.click(within(linea(1)).getByText('Sí, asociar igual'))
    await waitFor(() => expect(api.resolverLinea).toHaveBeenCalledWith(expect.objectContaining({ codigo: 'C-1' }), 'producto', 'pCaf', 1, null))
    await waitFor(() => expect(api.registrarAsociarIgual).toHaveBeenCalledWith(`fe:${CLAVE}:1`, 'pCaf', 'otro_contenido'))
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Quedó anotado que se asoció igual.'))
  })

  it('si la asociación falla, no se anota «Asociar igual»', async () => {
    api.resolverLinea.mockImplementationOnce(async () => ({ ok: false, error: 'No se pudo guardar la asociación.' }) as never)
    const linea = await abrir()
    fireEvent.click(within(linea(2)).getByText('Contestar'))
    elegirProducto('RON AÑEJO 750ML', 'pLic')
    fireEvent.click(within(linea(2)).getByText('Asociar igual'))
    fireEvent.click(within(linea(2)).getByText('Sí, asociar igual'))
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Se frenó en la línea 2'))
    expect(api.registrarAsociarIgual).not.toHaveBeenCalled()
  })

  it('«Es otro artículo» abre la elección con el foco en el editor (también si ya estaba abierto), y lo elegido a mano también pasa por la guarda', async () => {
    const linea = await abrir()
    fireEvent.click(within(linea(2)).getByText('Es otro artículo'))
    const sel = screen.getByLabelText('Buscar producto para RON AÑEJO 750ML')
    await waitFor(() => expect(document.activeElement).toBe(sel))
    ;(document.activeElement as HTMLElement).blur()
    fireEvent.click(within(linea(2)).getByText('Es otro artículo'))   // ya abierto: no lo cierra y vuelve a enfocar
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Buscar producto para RON AÑEJO 750ML')))
    // a mano también pasa por la guarda: el café sigue avisando
    elegirProducto('RON AÑEJO 750ML', 'pCaf', 'capsulas')
    expect(linea(2).querySelector('[data-bloque="guarda-presentacion"]')).not.toBeNull()
    expect(screen.getByText('Aceptar las 1 sugeridas')).toBeTruthy()
  })
})

describe('pieza 2, ronda 2', () => {
  it('un grupo con un renglón que avisa queda ENTERO fuera del lote; el renglón sin aviso no ofrece «Aceptar esta»', async () => {
    // dos renglones con la MISMA llave (mismo código y unidad): una sola decisión; el segundo dice otro tamaño
    const g = (n: number, detalle: string) => renglon(n, detalle, { codigo: 'C-9', llave: 'c|C-9|unid', grupo: claveGrupo('local-a', PROV, 'c|C-9|unid') })
    ;(H.datos as { facturas: Factura[]; reglas: unknown[] }).facturas[0].renglones = [g(1, 'LECHE ENTERA 1000 ML'), g(2, 'LECHE ENTERA 500 ML')]
    ;(H.datos as { reglas: unknown[] }).reglas = [{ ...regla(9, 'pLe') }]
    const linea = await abrir()
    expect(linea(2).querySelector('[data-bloque="guarda-presentacion"]')?.getAttribute('data-aviso')).toBe('otro_contenido')
    expect(linea(1).querySelector('[data-bloque="guarda-presentacion"]')).toBeNull()
    expect(linea(1).querySelector('[data-bloque="grupo-con-aviso"]')).not.toBeNull()
    expect(within(linea(1)).queryByText(/^(Aceptar esta|Guardar y seguir)$/)).toBeNull()
    expect(screen.queryByText(/^Aceptar las/)).toBeNull()
  })
  it('artículo de MEDIDA con el tamaño en el nombre (litro, «750 ml») contra una factura de 375 ml: avisa', async () => {
    const ron = { id: 'pRon', location_id: 'local-a', nombre: 'Ron añejo 750 ml', unidad: 'litro', area: 'barra', categoria: 'licores', cuenta_pl: 'licores' } as ProductoCat
    ;(H.datos as { facturas: Factura[] }).facturas[0].renglones = [renglon(1, 'RON AÑEJO 375ML', { cabys: '2419999000000' })]
    ;(H.datos as { reglas: unknown[] }).reglas = [regla(1, 'pRon')]
    render(<InvPorFactura grupos={grupos} productos={[...prods, ron]} cuentas={cuentas} ultimoDe={new Map()} local={() => ''} onHecho={onHecho} />)
    fireEvent.click(await screen.findByText('Abrir'))
    const g = document.querySelector('[data-linea="1"] [data-bloque="guarda-presentacion"]') as HTMLElement
    expect(g.textContent).toContain('La factura dice 375 ml y «Ron añejo 750 ml» es de 750 ml.')
  })
})
