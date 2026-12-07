// Fixture FICTICIO de la medición base (PR 1 ola 1). Proveedores P1–P3, locales «local-a» y «local-b», sin montos reales.
import type { DatosIngesta, LineaIngesta, ProductoIngesta } from './medirIngesta'

const A = 'local-a', B = 'local-b'
const lin = (loc: string, prov: string, n: number, detalle: string, o: Partial<LineaIngesta> = {}): LineaIngesta => ({
  location_id: loc, proveedor: prov, numero_linea: n, codigo: null, cabys: '2399999000000', detalle, unidad: 'Unid', unidad_comercial: null,
  cantidad: 1, precio_unitario: 1000, descuento: null, subtotal: 1000, monto_total: 1000, impuesto_tarifa: 13, impuesto_monto: 130, total_linea: 1130,
  veces: 1, llave: `d|${n}`, tipo_cambio: 1, ...o,
})
const art = (loc: string, id: string, nombre: string, unidad: string, categoria: string, unidad_base: ProductoIngesta['unidad_base'] = null,
  contenido_base: number | null = null, contenido_origen: string | null = null): ProductoIngesta =>
  ({ id, location_id: loc, nombre, unidad, area: 'cocina', categoria, cuenta_pl: categoria, unidad_base, contenido_base, contenido_origen })
const regla = (codigo: string, unidad: string, producto_id: string, factor: number) =>
  ({ location_id: A, proveedor: 'P1', llave: `c|${codigo}|${unidad}`, codigo_comercial: codigo, cabys: '2399999000000', unidad, producto_id, factor })

export const BASE_FICTICIO: DatosIngesta = {
  productos: [
    art(A, 'pV', 'Vino tinto 750 ml', 'botella', 'vinos', 'ml', 750, 'factura'),
    art(A, 'pCe', 'Cerveza nacional 350 ml', 'botella', 'cervezas', 'ml', 350, 'factura'),
    art(A, 'pSk', 'Sake de mesa', 'botella', 'vinos', 'g', 1000, 'manual'),          // (d) líquida en g
    art(A, 'pA', 'Arroz', 'g', 'alimentos', 'g', 1, 'medida'),
    art(A, 'pSo', 'Salsa de soya', 'botella', 'alimentos', 'ml', 500, 'manual'),     // (d) alimento en ml
    art(A, 'pSv', 'Servilleta', 'ud', 'insumos', null, null, 'no_aplica'),           // (c) no va en recetas
    art(A, 'pAl', 'Alga para rollos', 'paquete', 'alimentos'),                       // (c) sin unidad base
    art(A, 'pE1', 'Edamame 1lb', 'ud', 'alimentos'),                                 // (g) tres con el mismo nombreNuevo → 3 pares
    art(A, 'pE2', 'Edamame 1 lb', 'ud', 'alimentos'),
    art(A, 'pE3', 'EDAMAME 1LB', 'ud', 'alimentos'),
    art(B, 'pLi', 'Limón', 'ud', 'alimentos', 'ud', 1, 'habitual'),
  ],
  reglas: [
    regla('V1', 'caja', 'pV', 1),   // (f) regla de empaque con factor 1
    regla('V1', 'cj', 'pV', 12),    // (h) V1: caja · cj · (línea) cja → el alias de caja las une en una
    regla('A1', 'kg', 'pA', 1000),  // (h) A1: kg · (línea) saco → no las une
  ],
  reglasCuenta: [{ location_id: A, proveedor: 'P2', llave: 'c|S1|unid', cuenta_pl: 'servicios', creado_en: '2026-12-01T00:00:00Z' }],
  emisores: [], ultimo: {}, cuentaServicios: 'servicios',
  lineas: [
    lin(A, 'P1', 1, 'VINO TINTO 750ML', { codigo: 'V1', unidad_comercial: 'caja', llave: 'c|V1|caja', veces: 2 }),  // (a) regla de producto
    lin(A, 'P1', 2, 'VINO TINTO 750ML', { codigo: 'V1', unidad_comercial: 'CJA', llave: 'c|V1|cja' }),            // (h) sin regla
    lin(A, 'P1', 3, 'ARROZ 50LB', { codigo: 'A1', unidad_comercial: 'saco', llave: 'c|A1|saco' }),
    lin(A, 'P2', 4, 'SERVICIO FICTICIO', { codigo: 'S1', llave: 'c|S1|unid', veces: 3 }),                           // (a) regla de cuenta
    lin(A, 'P1', 5, 'REFRESCO COLA 12OZ', { cabys: '2449999000000', veces: 3 }),                                    // (e) oz con contenido
    lin(A, 'P1', 6, 'BEBIDA ONZAS VARIAS'),                                                                          // (e) oz sin contenido
    lin(A, 'P1', 7, 'ACEITE 1GL 3785 ML', { veces: 2 }),                                                             // (e) gl con contenido
    lin(A, 'P1', 8, 'SALSA DE SOYA 1 GL'),                                                                           // (e) gl sin contenido
    lin(A, 'P1', 9, 'SERVILLETA', { unidad_comercial: 'cj', cabys: '3219399000000' }),                               // (f) empaque con factor 1
    lin(A, 'P1', 11, 'ARROZ'),                                                                                       // (b) incompleta: Unid → g sin factor
    lin(B, 'P3', 10, 'LIMON', { veces: 4 }),                                                                         // local B: entra en lote
  ],
}
