// Inventario C2 · lo guardado en el aparato también pasa por la lista blanca: aunque el storage tenga stock, costo o
// proveedor (servidor viejo, alguien que lo tocó a mano), leerlo no los devuelve. Datos ficticios.
import { afterEach, describe, expect, it } from 'vitest'
import { leerCatalogo } from './almacenAparato'

const mem = new Map<string, string>()
globalThis.localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v) },
  removeItem: (k: string) => { mem.delete(k) }, clear: () => mem.clear(), key: () => null, length: 0 } as Storage
afterEach(() => mem.clear())

describe('almacenAparato · catálogo guardado', () => {
  it('leerCatalogo devuelve solo los campos permitidos', () => {
    mem.set('inv.conteo.catalogo:aparato:local-ficticio:barra', JSON.stringify({
      local: 'local-ficticio', area: 'barra', hoy: '2026-12-07', fecha_conteo: '2026-12-07', abierta: true, stock_total: 5,
      empleados: [{ id: 'e1', nombre: 'Ana P.', salario: 1 }],
      lugares: [{ id: 'L1', nombre: 'Estante', orden: 1, envio: null, costo: 3,
        productos: [{ id: 'p1', nombre: 'Ron', unidad: 'botella', orden: 1, banda_min: 1, banda_max: 9, stock: 77, costo: 4500, proveedor: 'Distribuidora Ficticia' }] }],
    }))
    const c = leerCatalogo('aparato', 'local-ficticio', 'barra')
    expect(c?.lugares[0].productos[0].nombre).toBe('Ron')
    const texto = JSON.stringify(c)
    for (const x of ['stock', 'costo', 'proveedor', 'salario', '4500', 'Distribuidora']) expect(texto).not.toContain(x)
  })
  it('basura en el storage → null', () => {
    mem.set('inv.conteo.catalogo:aparato:local-ficticio:barra', '{no es json')
    expect(leerCatalogo('aparato', 'local-ficticio', 'barra')).toBeNull()
  })
})
