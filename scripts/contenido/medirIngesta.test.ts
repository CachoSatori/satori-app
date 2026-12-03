// Medición de la pieza 2 (SPEC-contenido-por-unidad §6 fila 2). En el gate corre solo con datos FICTICIOS; con
// MEDIR_INGESTA_JSON=<archivo fuera del repo> (de `extraerIngesta.sql`, prod en solo lectura) escribe los conteos reales
// en MEDIR_SALIDA (o a pantalla).
import { readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { medirIngesta, type DatosIngesta, type LineaIngesta } from './medirIngesta'

const L = 'local-a'
const linea = (n: number, detalle: string, o: Partial<LineaIngesta> = {}): LineaIngesta => ({
  location_id: L, proveedor: 'P1', numero_linea: n, codigo: `C-${n}`, cabys: '2399999000000', detalle, unidad: 'Unid', unidad_comercial: null,
  cantidad: 1, precio_unitario: 1000, descuento: null, subtotal: 1000, monto_total: 1000, impuesto_tarifa: 13, impuesto_monto: 130, total_linea: 1130,
  veces: 1, llave: `c|C-${n}|unid`, tipo_cambio: 1, ...o,
})
const regla = (n: number, producto_id: string, llave = `c|C-${n}|caja`) =>
  ({ location_id: L, proveedor: 'P1', llave, codigo_comercial: `C-${n}`, cabys: '2399999000000', unidad: 'caja', producto_id, factor: 1 })
const prod = (id: string, nombre: string, unidad: string, categoria = 'alimentos') =>
  ({ id, location_id: L, nombre, unidad, area: 'cocina', categoria, cuenta_pl: 'alimentos' })

const FICTICIO: DatosIngesta = {
  productos: [prod('pV', 'Vino tinto 750 ml', 'botella', 'vinos'), prod('pLic', 'Licor de coco', 'botella', 'licores'), prod('pLe', 'Leche entera 1 L', 'botella')],
  // la regla de la propia línea (misma llave) se saca al repetir: queda la de «otra unidad» → propone por código
  reglas: [regla(1, 'pV'), regla(1, 'pV', 'c|C-1|unid'), regla(2, 'pLic'), regla(3, 'pLe')],
  reglasCuenta: [], emisores: [], ultimo: {}, cuentaServicios: null,
  lineas: [
    linea(1, 'VINO TINTO 375ML', { veces: 2 }),           // otra presentación: AUD-286 y la guarda avisan (contenido)
    linea(2, 'RON AÑEJO 750ML', { cabys: '2419999000000' }), // nombre que no se parece: solo la guarda
    linea(3, 'LECHE ENTERA 1000 ML', { veces: 5 }),       // sin aviso, entra en lote
    linea(4, 'PRODUCTO NUEVO FICTICIO'),                  // producto nuevo (no cuenta en «a artículo existente»)
  ],
}

describe('medirIngesta (datos ficticios)', () => {
  const m = medirIngesta(FICTICIO, undefined, 1)
  it('cuenta las propuestas a artículo existente y los avisos de la guarda, con las repeticiones', () => {
    expect(m.lineas).toEqual({ total: 9, distintas: 4, aArticuloExistente: 8, distintasAArticuloExistente: 3 })
    expect(m.avisos).toMatchObject({ total: 3, otroContenido: 2, nombre: 1, ambos: 0 })
    expect(m.avisos.pct).toBe(37.5)
    expect(m.aud286).toEqual({ avisaba: 2, sinGuardaDeContenido: 0, guardaContenidoNueva: 0 })
  })
  it('el lote antes y después: sale solo el ron (el vino ya salía por AUD-286)', () => {
    expect(m.lote.salenPorGuarda).toBe(1)
    expect(m.lote.antes - m.lote.despues).toBe(1)
  })
  it('no devuelve textos: solo números', () => {
    const s = JSON.stringify(m)
    for (const l of FICTICIO.lineas) expect(s).not.toContain(l.detalle as string)
    for (const p of FICTICIO.productos) expect(s).not.toContain(p.nombre)
  })
})

describe.runIf(!!process.env.MEDIR_INGESTA_JSON)('medirIngesta (prod, solo lectura)', () => {
  it('imprime los conteos', () => {
    const d = JSON.parse(readFileSync(process.env.MEDIR_INGESTA_JSON as string, 'utf8')) as DatosIngesta
    const salida = JSON.stringify(medirIngesta(d), null, 1)
    if (process.env.MEDIR_SALIDA) writeFileSync(process.env.MEDIR_SALIDA, salida)
    else process.stdout.write(`MEDICION ${salida}\n`)
  }, 300000)
})
