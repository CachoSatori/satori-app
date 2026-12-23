// Respuestas ficticias de `inv_que_pedir` (mig 310) para las pruebas de pantalla: la misma forma que manda la base.
import casosJson from '../../../../scripts/sql/310_casos.json'

export interface Caso { caso: string; producto: string; unidad: string; factor: number; suelto: boolean; hay: number | null; palabra: string; motivo?: string; pedir: number | null; aviso: string | null; pantalla: string }
export const CASOS = casosJson.casos as unknown as Caso[]

export const productoBase = (x: Record<string, unknown> = {}) => ({
  producto_id: 'p-a', nombre: 'Producto A', nombre_proveedor: 'PRODUCTO A FRESCO', unidad: 'g', factor: 1000, suelto: true, palabra: 'aproximado', motivo: null,
  fuente: 'compras', ultima: { fecha: '2026-12-11', cantidad: 8300 }, recientes: [], pedir: null, aviso: null, rango: null, cuenta: null, antes: null, despues: null, ...x,
})
export const cuentaBase = (hay: number, x: Record<string, unknown> = {}) => ({
  comprado_28: 320000, dias_compra_28: 8, personas_28: 3200, uso: 100, variacion: 0.1, cubre: 10000, colchon_dias: 1, colchon: 10000, vida_util_dias: 2, tope: 20000, antes_de_llegar: 0,
  hay, sirve: hay, queda: hay, sugerido: Math.max(0, 20000 - hay), ...x,
})
export const pedidoBase = (productos: unknown[], x: Record<string, unknown> = {}) => ({
  local: 'local-ficticio', nombre_local: 'Local Ficticio', hoy: '2026-12-14', proveedor: { supplier_id: 's1', nombre: 'Proveedor de prueba 1', dias: [1, 2], demora: 1 },
  pide: '2026-12-14', llega: '2026-12-15', llega_siguiente: '2026-12-16', dias_cubre: 2,
  personas: [{ fecha: '2026-12-14', personas: 100 }, { fecha: '2026-12-15', personas: 98.5 }], ventas_al_dia: true, vida_util_dias: 2, vinos_afuera: 0, de_otro: [], productos, ...x,
})
