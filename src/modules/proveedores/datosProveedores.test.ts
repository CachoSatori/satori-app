// Proveedores PR 5: quién recibe qué en /proveedores. Las pruebas miran la RESPUESTA (lo que queda en memoria del módulo
// y lo que se le pide a la base), no solo lo que se dibuja. Datos ficticios.
import { describe, expect, it, vi } from 'vitest'
import type { CashMovement, CreditApplication, Supplier, SupplierCredit } from '../../shared/types/database'
import {
  cargarDatosModulo, localDeLectura, permisosProveedores, porPagarDe, proveedoresVisibles, recortarParaRol, textoMontoPago, textoPorPagarFila, totalPorPagar, pagosDe,
  agendaDe, textoTotalMonedas, totalPagadoMonedas, totalPorPagarMonedas, usdPorPagarFila, usdFueraDelTotal, notaUsdFuera,
  type DatosModulo, type FuenteDatos,
} from './datosProveedores'

const sup = (id: string, o: Partial<Supplier> = {}): Supplier => ({
  id, name: `Proveedor ficticio ${id}`, category: 'Otros', contact: null, moneda: 'CRC', ciclo_pago: 'Semanal', metodo_pago: 'Transferencia',
  cuenta_iban: 'CR00 0000 0000 0000 0000 0000', aliases: null, is_active: true, email: 'prov@ejemplo.test', whatsapp: '80000000',
  notificar_pago: 'email', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', cedula: null, emite_fe: 'sin_definir', ...o,
})
const pago = (id: string, supplier: string, location: string, status: 'aprobado' | 'pendiente' = 'aprobado'): CashMovement => ({
  id, session_id: null, created_by: 'u', movement_type: 'egreso_mercaderia', amount_crc: 1000, amount_usd: 0, currency: 'CRC',
  exchange_rate: null, description: 'Factura', subcategory: '', supplier_id: supplier, supplier_name: null, employee_name: null,
  method: 'Efectivo', shift: '', caja_origen: 'Caja Proveedores', status, approved_by: null, approved_at: null, account_id: null,
  created_at: '2026-11-10T15:00:00Z', updated_at: '2026-11-10T15:00:00Z', location_id: location,
} as CashMovement)
const credito: SupplierCredit = { id: 'c1', supplier_id: 'A1', origin: 'sobrepago', amount_crc: 500, amount_usd: 0, currency: 'CRC',
  fecha_origen: null, motivo: null, referencia: null, source_movement_id: null, document_id: null, created_by: null, created_at: '', client_op_id: null }
const aplic = (id: string, mov: string): CreditApplication => ({ id, credit_id: 'c1', applied_to_movement_id: mov, amount_applied: 100,
  currency: 'CRC', applied_at: '', applied_by: null, client_op_id: null, reversed: false })

// Una base que devuelve TODO (como si la RLS no filtrara): el recorte del módulo tiene que alcanzar solo.
function fuenteCompleta(misLocales: string[] | null = ['local-a']) {
  const f = {
    proveedores: vi.fn(async () => [sup('A1', { cedula: '3101000001', emite_fe: 'si' }), sup('B1'), sup('N1', { emite_fe: 'no', sin_fe_motivo: 'Feria' })]),
    pagos: vi.fn(async () => [pago('p1', 'A1', 'local-a'), pago('p2', 'A1', 'local-a', 'pendiente'), pago('p3', 'B1', 'local-b'),
      pago('p5', 'B1', 'local-b', 'pendiente'), pago('p4', 'N1', 'local-a')]),
    creditos: vi.fn(async () => [credito]),
    aplicaciones: vi.fn(async () => [aplic('a1', 'p1'), aplic('a2', 'p2'), aplic('a3', 'p3')]),
    misLocales: vi.fn(async () => misLocales),
  } satisfies FuenteDatos
  return f
}
const TODOS = { texto: '', soloActivos: true, noEmiteFe: false, sinCedula: false }

describe('cajero: por pagar, comprobantes, saldo a favor (lee) y datos de pago en gris; sin facturas, cruce ni cuenta', () => {
  it('permisos según la spec §3', () => {
    expect(permisosProveedores('cajero')).toEqual({
      entra: true, todosLosLocales: false, listaPorPagar: true, listaIdentidad: false, editar: true, editarIdentidad: false,
      editarPago: false, desactivar: false, alta: true, porPagar: true, saldoAFavor: true, saldoAFavorEscribe: false,
      cuentaCorriente: false, facturas: false, cruce: false, emiteFe: false, historialPagos: true, bitacora: false,
    })
  })

  it('recibe la fila entera del proveedor (datos de pago para mostrarlos en gris), lo pendiente de su local y el saldo a favor', async () => {
    const f = fuenteCompleta()
    const d = await cargarDatosModulo('cajero', f)
    expect(f.creditos).toHaveBeenCalled()
    expect(d.proveedores.find(s => s.id === 'A1')?.cuenta_iban).toBeTruthy()
    expect(porPagarDe(d, 'A1').map(m => m.id)).toEqual(['p2'])
    expect(totalPorPagar(d, 'A1')).toBe(900)   // ₡1000 − ₡100 de saldo a favor aplicado a p2 (residual, como Caja → Pendientes)
    expect(d.creditos).toHaveLength(1)
    expect(d.pagos.map(m => m.id).sort()).toEqual(['p1', 'p2', 'p4'])   // p3 y p5 son de otro local
  })
})

describe('manager: lista de todos, plata de sus locales', () => {
  it('la lista trae TODOS los proveedores; pagos y por pagar solo de su local', async () => {
    const d = await cargarDatosModulo('manager', fuenteCompleta(['local-a']))
    expect(d.locales).toEqual(['local-a'])
    expect(proveedoresVisibles(d, TODOS).map(s => s.id)).toEqual(['A1', 'B1', 'N1'])
    expect(d.pagos.map(m => m.id).sort()).toEqual(['p1', 'p2', 'p4'])
    expect(porPagarDe(d, 'B1')).toEqual([])   // p5 es de local-b
    expect(localDeLectura(d, 'local-b')).toBe('local-a')
  })

  it('manager sin local asignado: ve la lista, pero ningún pago (D-G28-3)', async () => {
    const d = await cargarDatosModulo('manager', fuenteCompleta(null))
    expect(d.locales).toEqual([])
    expect(d.pagos).toEqual([])
    expect(proveedoresVisibles(d, { ...TODOS, soloActivos: false })).toHaveLength(3)
  })

  it('permisos: sin saldos en la lista, sin cuenta corriente, bitácora ni desactivar; registra y aplica saldo a favor', () => {
    expect(permisosProveedores('manager')).toMatchObject({ listaPorPagar: false, porPagar: true, editarPago: false, editarIdentidad: false,
      cuentaCorriente: false, bitacora: false, desactivar: false, facturas: true, cruce: true, emiteFe: true, saldoAFavor: true,
      saldoAFavorEscribe: true, todosLosLocales: false })
  })
})

describe('owner y contador (D-3): todo, todos los locales', () => {
  for (const rol of ['owner', 'contador']) {
    it(`${rol}: recibe todo y edita datos de pago, cédula y desactiva`, async () => {
      const f = fuenteCompleta()
      const d = await cargarDatosModulo(rol, f)
      expect(f.misLocales).not.toHaveBeenCalled()
      expect(d.locales).toBe('*')
      expect(d.pagos).toHaveLength(5)
      expect(d.creditos).toHaveLength(1)
      expect(porPagarDe(d, 'A1').map(m => m.id)).toEqual(['p2'])
      expect(permisosProveedores(rol)).toMatchObject({ editarPago: true, editarIdentidad: true, cuentaCorriente: true, bitacora: true,
        desactivar: true, listaPorPagar: true })
    })
  }
  it('saldo a favor: owner registra y aplica; el contador solo lee (053)', () => {
    expect(permisosProveedores('owner').saldoAFavorEscribe).toBe(true)
    expect(permisosProveedores('contador')).toMatchObject({ saldoAFavor: true, saldoAFavorEscribe: false })
  })
  it('otros roles: nada, y no se lee la base', async () => {
    for (const rol of ['salonero', 'proveedor', '']) {
      const f = fuenteCompleta()
      const d: DatosModulo = await cargarDatosModulo(rol, f)
      expect(permisosProveedores(rol).entra).toBe(false)
      expect(d.proveedores).toEqual([])
      expect(f.proveedores).not.toHaveBeenCalled()
    }
  })
})

describe('lista: búsqueda y filtros', () => {
  const d = recortarParaRol({ rol: 'owner', locales: '*', aplicaciones: [], pagos: [], creditos: [], proveedores: [
    sup('A1', { name: 'Pescadería Ejemplo', cedula: '3101000001', emite_fe: 'si' }),
    sup('B1', { name: 'Verdulería Ficticia', is_active: false }),
    sup('N1', { name: 'Feria Inventada', emite_fe: 'no', sin_fe_motivo: 'Feria', aliases: ['la feria'] }),
  ] })
  const ver = (o: Partial<{ texto: string; soloActivos: boolean; noEmiteFe: boolean; sinCedula: boolean }>) =>
    proveedoresVisibles(d, { texto: '', soloActivos: false, noEmiteFe: false, sinCedula: false, ...o }).map(s => s.id)
  it('por nombre (sin tildes), alias y cédula con guiones', () => {
    expect(ver({ texto: 'pescaderia' })).toEqual(['A1'])
    expect(ver({ texto: 'LA FERIA' })).toEqual(['N1'])
    expect(ver({ texto: '3-101-000001' })).toEqual(['A1'])
  })
  it('filtros: activos, «no emite FE», sin cédula; activos primero', () => {
    expect(ver({ soloActivos: true })).toEqual(['N1', 'A1'])
    expect(ver({ noEmiteFe: true })).toEqual(['N1'])
    expect(ver({ sinCedula: true })).toEqual(['N1', 'B1'])
  })
})

describe('hallazgo 435 (ficha): monto de cada fila en su moneda, sin tocar la suma', () => {
  it('dólares puros: «$ 50,00», nunca «₡0»; con colones guardados, entre paréntesis; solo colones, como antes', () => {
    expect(textoMontoPago(50, 0)).toBe('$ 50,00')
    expect(textoMontoPago(50, 26000)).toBe('$ 50,00 (₡26.000)')
    expect(textoMontoPago(0, 1234)).toBe('₡1.234')
    expect(textoMontoPago(0, 0)).toBe('₡0')
    expect(textoMontoPago(null, null)).toBe('₡0')
  })
  // Sin simular la capa de datos: el armado real (recorte por rol → pagos y pendientes del proveedor) con una fila como la
  // de staging (`currency` = 'CRC', solo `amount_usd`): el texto sale en dólares y el total por pagar sigue igual (colones).
  it('fila con currency CRC y solo dólares (existe en staging): se ve en dólares; totalPorPagar no cambia', () => {
    const usd = (id: string, status: 'aprobado' | 'pendiente') => ({ ...pago(id, 'A1', 'local-a', status), amount_crc: 0, amount_usd: 50 })
    const d = recortarParaRol({ rol: 'cajero', locales: ['local-a'], proveedores: [sup('A1')],
      pagos: [usd('u1', 'pendiente'), usd('u2', 'aprobado'), pago('c1', 'A1', 'local-a', 'pendiente')], aplicaciones: [], creditos: [] })
    const pend = porPagarDe(d, 'A1')
    expect(pend.map(m => textoMontoPago(m.amount_usd, m.amount_crc))).toEqual(['$ 50,00', '₡1.000'])
    expect(pagosDe(d, 'A1').map(m => textoMontoPago(m.amount_usd, m.amount_crc))).toEqual(['$ 50,00'])
    expect(totalPorPagar(d, 'A1')).toBe(1000)   // la suma queda como estaba (solo colones): ver PR
  })
})

describe('hallazgo 435 (ronda del verificador): «Por pagar» con saldo a favor aplicado muestra solo lo que falta', () => {
  it('sin aplicar: dólares y colones que faltan; parcial: solo el residual en ₡; cubierta: «Cubierta (₡0)», sin dólares', () => {
    expect(textoPorPagarFila(40, 26000, 26000)).toBe('$ 40,00 (₡26.000)')
    expect(textoPorPagarFila(40, 0, 0)).toBe('$ 40,00')
    expect(textoPorPagarFila(40, 26000, 16000)).toBe('₡16.000')
    expect(textoPorPagarFila(40, 26000, 0)).toBe('Cubierta (₡0)')
    expect(textoPorPagarFila(0, 1234, 834)).toBe('₡834')
    expect(textoPorPagarFila(0, 1234, 1234)).toBe('₡1.234')
  })
})

describe('totales en ₡ y $ por separado (decisión del dueño, 19-dic)', () => {
  const usd = (id: string, status: 'aprobado' | 'pendiente', u: number, c = 0, loc = 'local-a') =>
    ({ ...pago(id, 'A1', loc, status), amount_usd: u, amount_crc: c })
  const datos = (rol: string, pagos: CashMovement[], aplicaciones: CreditApplication[] = []) =>
    recortarParaRol({ rol, locales: rol === 'owner' || rol === 'contador' ? '*' : ['local-a'], proveedores: [sup('A1')], pagos, aplicaciones, creditos: [] })

  it('texto: «₡20.800 · $ 75,00»; la moneda en 0 no sale; las dos en 0, el texto vacío', () => {
    expect(textoTotalMonedas({ crc: 20800, usd: 75 }, 'Nada')).toBe('₡20.800 · $ 75,00')
    expect(textoTotalMonedas({ crc: 0, usd: 75 }, 'Nada')).toBe('$ 75,00')
    expect(textoTotalMonedas({ crc: 20800, usd: 0 }, 'Nada')).toBe('₡20.800')
    expect(textoTotalMonedas({ crc: 0, usd: 0 }, 'Nada')).toBe('Nada')
  })
  // Mutación: `usd: 0` fijo en totalPorPagarMonedas → caen esta y la mixta.
  it('solo dólares: por pagar $ 75,00 (antes ₡0 → «Nada por pagar»)', () => {
    const d = datos('cajero', [usd('u1', 'pendiente', 50), usd('u2', 'pendiente', 25), usd('aj', 'pendiente', 99, 0, 'local-b')])
    expect(totalPorPagarMonedas(d, 'A1')).toEqual({ crc: 0, usd: 75 })
    expect(totalPorPagar(d, 'A1')).toBe(0)   // el total en colones de siempre no cambia
  })
  it('mixto: colones (residuales, = totalPorPagar) y dólares aparte; los centavos no se desarman', () => {
    const d = datos('owner', [pago('c1', 'A1', 'local-a', 'pendiente'), usd('u1', 'pendiente', 0.1), usd('u2', 'pendiente', 0.2, 26000)])
    const t = totalPorPagarMonedas(d, 'A1')
    expect(t).toEqual({ crc: 1000 + 26000, usd: 0.3 })
    expect(t.crc).toBe(totalPorPagar(d, 'A1'))
  })
  // Mutación: sumar `amount_usd` también con saldo a favor aplicado (como Caja) → cae (daría $ 40).
  it('fila con saldo a favor aplicado: se ve solo el residual en ₡, así que sus dólares no se suman', () => {
    const ap = { id: 'x', credit_id: 'c1', applied_to_movement_id: 'm', amount_applied: 10000, currency: 'CRC', applied_at: '',
      applied_by: null, client_op_id: null, reversed: false } as CreditApplication
    const d = datos('cajero', [usd('m', 'pendiente', 40, 26000)], [ap])
    expect(totalPorPagarMonedas(d, 'A1')).toEqual({ crc: 16000, usd: 0 })
    expect(usdPorPagarFila(40, 26000, 16000)).toBe(0)
    expect(usdPorPagarFila(40, 26000, 26000)).toBe(40)
    // Mutación: usdFueraDelTotal devolviendo 0 → cae (no avisaría los $ 40 que quedan afuera).
    expect(usdFueraDelTotal(d, 'A1')).toBe(40)
    expect(notaUsdFuera(40)).toBe('No incluye $ 40,00 de facturas con saldo a favor aplicado (ver cada fila)')
    expect(notaUsdFuera(0)).toBeNull()
    expect(usdFueraDelTotal(datos('cajero', [usd('n', 'pendiente', 40, 26000)]), 'A1')).toBe(0)
  })
  // Mutación: sacar el filtro de `egreso_mercaderia` → cae (el ₡ dejaría de ser el de la agenda).
  it('total pagado: ₡ = el de la agenda (computeSupplierStatus) y $ aparte; manager solo sus locales', () => {
    const otro = { ...usd('ot', 'aprobado', 5, 300), movement_type: 'egreso_otro' } as unknown as CashMovement
    const pagos = [pago('c1', 'A1', 'local-a'), usd('u1', 'aprobado', 50), usd('u2', 'aprobado', 20, 9000), otro, usd('aj', 'aprobado', 99, 0, 'local-b')]
    const dm = datos('manager', pagos)
    expect(totalPagadoMonedas(dm, 'A1')).toEqual({ crc: 10000, usd: 70 })
    expect(totalPagadoMonedas(dm, 'A1').crc).toBe(agendaDe(dm, sup('A1'), '2026-12-19')!.totalPaid)
    expect(totalPagadoMonedas(datos('owner', pagos), 'A1')).toEqual({ crc: 10000, usd: 169 })
  })
})
