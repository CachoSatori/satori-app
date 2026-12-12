// Mig 262 — regla por proveedor de las fotos: agrupar, contar y el texto de la confirmación. Datos ficticios.
import { describe, expect, it } from 'vitest'
import { agruparFotos, lineasDelProveedor, NO_COMPRA, textoConfirmar, textoRegla } from './reglaFoto'

const f = (doc: string, item: number, sup: string | null, loc = 'local-a', estado = 'recibo_sin_fe') => ({
  location_id: loc, document_id: doc, indice: 0, item, estado, supplier_id: sup, proveedor_ficha: sup ? `Ficha ${sup}` : null, proveedor: `Lectura ${doc}`,
})
const cuentas = [{ id: 'entretenimiento', nombre: 'Entretenimiento' }, { id: 'envios', nombre: 'Envíos' }]

describe('agruparFotos', () => {
  it('junta por local + proveedor, en el orden de la primera aparición, y usa el nombre de la ficha', () => {
    const g = agruparFotos([f('d1', 0, 'A'), f('d2', 0, 'B'), f('d1', 1, 'A'), f('d3', 0, 'A', 'local-b')])
    expect(g.map(x => [x.clave, x.fotos.length, x.proveedor])).toEqual([
      ['local-a|A', 2, 'Ficha A'], ['local-a|B', 1, 'Ficha B'], ['local-b|A', 1, 'Ficha A']])
  })
  it('sin proveedor del pago (base vieja o foto suelta): cada línea sola, con el nombre leído', () => {
    const g = agruparFotos([f('d1', 0, null), f('d1', 1, null)])
    expect(g.length).toBe(2)
    expect(g[0].supplier_id).toBeNull()
    expect(g[0].proveedor).toBe('Lectura d1')
  })
})

describe('lineasDelProveedor', () => {
  it('cuenta las «recibo sin FE» del proveedor en ESE local; nunca las que esperan FE (lo que resuelve la base)', () => {
    const fotos = [f('d1', 0, 'A'), f('d1', 1, 'A'), f('d2', 0, 'B'), f('d3', 0, 'A', 'local-b'), f('d4', 0, 'A', 'local-a', 'falta_fe_vencida')]
    expect(lineasDelProveedor(fotos, 'local-a', 'A')).toBe(2)
    expect(lineasDelProveedor(fotos, 'local-b', 'A')).toBe(1)
    expect(lineasDelProveedor(fotos, 'local-a', 'C')).toBe(0)
  })
})

describe('textos', () => {
  it('la confirmación dice cuántas líneas, a dónde y que se puede deshacer', () => {
    const t = textoConfirmar('Músicos ficticios', 17, 'entretenimiento', cuentas)
    expect(t).toMatch(/^¿Todo lo de Músicos ficticios va a Entretenimiento\?/)
    expect(t).toContain('Se resuelven ya 17 líneas de foto')
    expect(t).toContain('se puede deshacer')
    expect(textoConfirmar('Planilla ficticia', 1, NO_COMPRA, cuentas)).toMatch(/no es compra[\s\S]*1 línea de foto[\s\S]*no entran a costos ni a inventario/)
  })
  it('la regla vigente se lee en una línea', () => {
    expect(textoRegla({ proveedor: 'Envíos ficticios', destino: 'cuenta', cuenta: 'envios', lineas: 13 }, cuentas)).toBe('Envíos ficticios → Envíos · 13 líneas')
    expect(textoRegla({ proveedor: 'Planilla', destino: 'no_compra', cuenta: null, lineas: 1 }, cuentas)).toBe('Planilla → No es compra (planilla: no entra a costos) · 1 línea')
  })
})
