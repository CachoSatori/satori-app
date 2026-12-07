// Corpus FICTICIO amplio para la regresión de la cascada (AUD-286 / AUD-296): detalles × unidad de la factura ×
// unidad comercial × tres caminos de la cascada (nombre, CABYS, código) sobre un catálogo fijo. Lo usa
// `sugerencias.regresion.test.ts` contra la línea base `sugerencias.regresion.base.json` (generada con main 215a63c4).
// Nada de acá es real: proveedores 999…, CABYS de relleno y nombres inventados.
import { createHash } from 'node:crypto'
import type { ProductoCat } from './costos'
import type { Contexto, LineaFe, ReglaProducto } from './sugerencias'

export const DETALLES: readonly string[] = [
  // presentaciones con medida (los casos de AUD-286)
  'VINO FICTICIO TINTO 375ML', 'Vino Ficticio Tinto 750 ml', 'VINO FICTICIO TINTO 1.5L', 'Vino ficticio tinto',
  'Leche entera 1000 ml', 'Leche entera 1 L', 'LECHE ENTERA 2L', 'Leche entera 1/2 galón',
  'Ron Ficticio 1.75L', 'RON FICTICIO 750ML', 'Ron ficticio 1 lt',
  'Harina 25 kg', 'HARINA 50 LB', 'Harina 1 1/2 kg', 'Harina',
  'Aceite vegetal 1 gal', 'Aceite vegetal 18L', 'ACEITE VEGETAL 3785 ML',
  'Salsa soya 355 ml', 'Salsa soya 12 x 355 ml', 'Salsa soya 1L', 'Salsa soya 6x1L',
  'Detergente 5 gal', 'Detergente 18925 ml',
  // sin medida o con empaque solo
  'SALMON  FRESCO', 'Salmón fresco 2kg', 'Limones mandarina', 'LECHE DE COCO', 'Queso crema philadelphia', 'Queso crema 1kg',
  'Cerveza 330ML 1X24', 'Cerveza lata 473 ml caja x 24', 'Cerveza 5,2% 355ml 1x6', 'Cerveza',
  'Pimienta negra 8 oz', 'Pimienta negra 1/4 lb x 12', 'Pimienta negra',
  'Servilletas paq 100', 'Huevos 30 und', 'Huevos', 'Tornillo 14X4"', 'Tornillo 14X4', 'Arroz p/sushi 50lb', 'Arroz para sushi',
  'Cajas 4x6', 'Azúcar 1.000 g', 'Pack 350 ml y 473 ml', 'Cebolla 2kg 3kg', 'Producto sin contenido', 'Nori 50 hojas',
  // ronda 2 del #482 (al final, para no mover los casos de antes): un código de modelo que el nombre limpio quita
  'Huevos 77A2',
]
export const UNIDADES_FE: readonly (string | null)[] = ['Unid', 'Kg', 'L', 'Oz', 'Gal', null]
export const UNIDADES_COMERCIALES: readonly (string | null)[] = [null, 'BOT', 'CJ']
export type Camino = 'nombre' | 'cabys' | 'codigo'
export const CAMINOS: readonly Camino[] = ['nombre', 'cabys', 'codigo']

const prod = (id: string, nombre: string, unidad: string): ProductoCat =>
  ({ id, location_id: 'local-a', nombre, unidad, area: 'cocina', categoria: 'alimentos', cuenta_pl: 'alimentos' })
export const CATALOGO: readonly ProductoCat[] = [
  prod('p00', 'Vino Ficticio Tinto 750 ml', 'botella'), prod('p01', 'Leche entera 1 L', 'litro'), prod('p02', 'Salmón fresco', 'g'),
  prod('p03', 'Cerveza', 'ud'), prod('p04', 'Harina 25 kg', 'g'), prod('p05', 'Pimienta negra', 'g'),
  prod('p06', 'Aceite vegetal 1 gal', 'galon'), prod('p07', 'Ron Ficticio 1.75 L', 'botella'), prod('p08', 'Queso crema', 'g'),
  prod('p09', 'Servilletas', 'ud'), prod('p10', 'Arroz para sushi', 'g'), prod('p11', 'Salsa soya 355 ml', 'botella'),
  prod('p12', 'Huevos', 'ud'), prod('p13', 'Tornillo', 'ud'), prod('p14', 'Detergente 5 gal', 'litro'),
]
const cabysDe = (i: number) => `24211111111${String(i).padStart(2, '0')}`
const regla = (i: number, o: Partial<ReglaProducto>): ReglaProducto =>
  ({ location_id: 'local-a', proveedor: '999000000001', llave: `x${i}`, codigo_comercial: null, cabys: null, unidad: 'unid', producto_id: CATALOGO[i].id, factor: 1, ...o })
const CTX: Record<Camino, Contexto> = {
  nombre: { productos: CATALOGO, reglas: [], reglasCuenta: [] },
  cabys: { productos: CATALOGO, reglas: CATALOGO.map((_, i) => regla(i, { proveedor: '999000000002', cabys: cabysDe(i) })), reglasCuenta: [] },
  codigo: { productos: CATALOGO, reglas: CATALOGO.map((_, i) => regla(i, { codigo_comercial: `P-${i}` })), reglasCuenta: [] },
}

export interface Caso { id: string; linea: LineaFe; ctx: Contexto; camino: Camino }
/** Todos los casos, en orden fijo. El id es estable: «detalle|unidad|uc|camino». */
export function casos(): Caso[] {
  const out: Caso[] = []
  DETALLES.forEach((detalle, d) => {
    // el producto «apuntado» por CABYS o código: el mismo para todas las variantes del detalle (mezcla parecidos y no)
    const j = d % CATALOGO.length
    for (const unidad of UNIDADES_FE) for (const uc of UNIDADES_COMERCIALES) for (const camino of CAMINOS) {
      const linea: LineaFe = {
        location_id: 'local-a', proveedor: '999000000001', numero_linea: 1,
        codigo: camino === 'codigo' ? `P-${j}` : null, cabys: camino === 'cabys' ? cabysDe(j) : null, detalle,
        unidad, unidad_comercial: uc, cantidad: 2, precio_unitario: 5000, descuento: null, subtotal: 10000, monto_total: 10000,
        impuesto_tarifa: 13, impuesto_monto: 1300, total_linea: 11300,
      }
      out.push({ id: `${detalle}|${unidad ?? '-'}|${uc ?? '-'}|${camino}`, linea, ctx: CTX[camino], camino })
    }
  })
  return out
}
/** Huella corta y estable de un valor (JSON con claves ordenadas). */
export function huella(v: unknown): string {
  const orden = (x: unknown): unknown => Array.isArray(x) ? x.map(orden)
    : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x as object).sort().map(k => [k, orden((x as Record<string, unknown>)[k])])) : x
  // la «h» delante: 8 dígitos seguidos en la base parecerían un teléfono al escaneo de privacidad
  return 'h' + createHash('sha1').update(JSON.stringify(orden(v))).digest('hex').slice(0, 10)
}
