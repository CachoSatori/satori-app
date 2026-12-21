// Datos ficticios con la forma de `recetario_propuestas` (mig 292), para las pruebas del PR 5.
const I1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const I2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2'
const S1 = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc3'

export function propuestaCruda(over: Record<string, unknown> = {}) {
  return {
    id: 'p-1', receta: { id: 'r-1', nombre: 'Plato A', area: 'cocina', tipo: 'plato' }, venta_pct: 4.2, estado: 'enviada',
    accion: 'asi_lo_hacemos', quien: 'Jefe Ficticio', aparato: 'Tablet de prueba', enviado_en: '2026-12-21T16:12:00Z',
    actualizado_en: '2026-12-21T16:12:00Z', motivo_devolucion: null, requiere_tipo_cambio: false,
    antes: [{ orden: 0, insumo_id: I1, insumo: 'Ingrediente uno', cantidad: 120, unidad: 'g' },
            { orden: 1, subreceta_id: S1, subreceta: 'Preparación R', sub_publicada: true, cantidad: 10, unidad: 'g' }],
    rinde_antes: { cantidad: 1, unidad: 'porcion' },
    ahora: { lineas: [{ orden: 0, insumo_id: I1, insumo: 'Ingrediente uno', cantidad: 120, unidad: 'g' },
                      { orden: 1, insumo_id: I2, insumo: 'Ingrediente dos', cantidad: 30, unidad: 'ml' }],
             rinde: { cantidad: 1, unidad: 'porcion' }, dudas: [] },
    avisos: [],
    ...over,
  }
}
