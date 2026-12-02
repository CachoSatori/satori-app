// «Productos»: la regla guardada reproduce SU llave (si no, «Cambiar» crearía una regla nueva con otra llave y dejaría
// la vieja vigente). Simula lo que guarda inv_linea_resolver (208): código y CABYS recortados, detalle_norm = _inv_norm,
// unidad = _inv_norm(unidad de la llave). Datos ficticios.
import { describe, expect, it } from 'vitest'
import { filtrarProductos, lineaDeRegla, textoConfirmacion, vistaCompra, type Asociacion } from './productosAsociaciones'
import { llave, normalizar, unidadLlave } from './sugerencias'

function guardada(codigo: string | null, cabys: string | null, detalle: string | null, unidad: string | null, unidadComercial: string | null): Asociacion {
  const u = unidadLlave(unidad, unidadComercial)
  const t = (s: string | null) => (s && s.trim() ? s.trim() : null)
  return { id: 'r', location_id: 'local-a', proveedor: '999', llave: llave(codigo, cabys, detalle, u), codigo_comercial: t(codigo), cabys: t(cabys),
           detalle_norm: normalizar(detalle), unidad: normalizar(u) ?? 's/u', producto_id: 'p', factor: 1, creado_en: '', creado_rol: 'owner' }
}

describe('lineaDeRegla', () => {
  it.each([
    ['con código', ' AB-1 ', null, 'RON  Coco LT', 'Unid', null],
    ['sin código, con CABYS y acentos', null, ' 2208 ', '  Limón   ÁCIDO ', 'Kg', 'Caja'],
    ['sin código ni CABYS', '', '', 'Ñame', null, null],
    ['sin detalle', null, null, null, 'L', null],
  ])('%s: la llave se reproduce', (_n, codigo, cabys, detalle, unidad, uc) => {
    const a = guardada(codigo, cabys, detalle, unidad, uc)
    const l = lineaDeRegla(a)
    expect(l).not.toBeNull()
    expect(llave(l!.codigo, l!.cabys, l!.detalle, normalizar(l!.unidad) ?? 's/u')).toBe(a.llave)
  })
  it('llave que no se reproduce → null', () => {
    expect(lineaDeRegla({ ...guardada('X', null, 'a', 'Kg', null), llave: 'c|Y|kg' })).toBeNull()
  })
})

describe('filtrarProductos y textoConfirmacion', () => {
  it('todas las palabras, sin acentos ni mayúsculas', () => {
    const l = [{ nombre: 'Limón ácido' }, { nombre: 'Ron de coco' }, { nombre: 'Coco rallado' }]
    expect(filtrarProductos(l, 'COCO').map(x => x.nombre)).toEqual(['Ron de coco', 'Coco rallado'])
    expect(filtrarProductos(l, 'acido limon').map(x => x.nombre)).toEqual(['Limón ácido'])
    expect(filtrarProductos(l, '  ')).toHaveLength(3)
  })
  it('N, X e Y en la confirmación', () => {
    expect(textoConfirmacion(3, { nombre: 'A', factor: 0.75 }, { tipo: 'producto', nombre: 'B', factor: 1000 }))
      .toContain('Las 3 compras de esta línea pasan de «A» (× 0,75) a «B» (× 1000) y se recalcula el costo')
    expect(textoConfirmacion(1, { nombre: 'A', factor: 1 }, { tipo: 'cuenta', nombre: 'Servicios' })).toContain('La 1 compra de esta línea pasa de «A» (× 1) a la cuenta «Servicios»')
    expect(textoConfirmacion(0, { nombre: 'A', factor: 1 }, { tipo: 'producto', nombre: 'B', factor: 1 })).toContain('no tiene compras contadas todavía')
  })
})

describe('vistaCompra (212)', () => {
  it('devolución (NC) con su etiqueta; compra de factura anulada: tachada con la nota; el resto igual', () => {
    expect(vistaCompra({ tipo: 'nc', estado: 'vigente', motivo_estado: null })).toEqual({ etiqueta: 'Devolución (NC)', tachada: false, nota: null })
    expect(vistaCompra({ tipo: 'compra', estado: 'reemplazado', motivo_estado: 'anulada_nc:0000000102' }))
      .toEqual({ etiqueta: null, tachada: true, nota: 'No cuenta: la factura se anuló con la nota …0102' })
    expect(vistaCompra({ tipo: 'compra', estado: 'vigente', motivo_estado: 'volvio' })).toEqual({ etiqueta: null, tachada: false, nota: null })
    expect(vistaCompra({ estado: 'reemplazado', motivo_estado: 'fuera' }).tachada).toBe(false)
  })
})
