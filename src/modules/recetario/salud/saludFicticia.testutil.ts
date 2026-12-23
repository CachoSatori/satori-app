// La respuesta de `inv_recetas_salud` (298) con datos ficticios: las mismas claves que arma la migración.
export function saludCruda(x: Record<string, unknown> = {}, metrica: Record<string, unknown> = {}) {
  return {
    local: 'local-ficticio', hoy: '2026-12-23', dias: 30, desde: '2026-11-23', hasta: '2026-12-22', codigos_vendidos: 5,
    metrica: { con_decision: 0, con_ficha_publicada: 0, con_costo_confiable: 0, consumo_cubierto: null, consumo_cubierto_motivo: 'x', meta: 0.8, ...metrica },
    grupos: {
      sin_decidir: { codigos: 0, frena: 0, items: [] }, ingredientes_sin_producto: { cuantos: 0, frena: 0, items: [] },
      fichas_con_el_jefe: { cuantas: 0, frena: 0, items: [] }, fichas_para_publicar: { cuantas: 0, frena: 0 },
      datos_que_faltan: { cuantos: 0, frena: 0, items: [] }, aprovechamiento_sin_revisar: { cuantos: 0, items: [] },
      preguntas_al_jefe: { pendientes: 0, respondidas_sin_usar: 0 }, cambio_de_nombre: [], subieron_de_costo: null, subieron_de_costo_motivo: 'PR 9', ...x,
    },
  }
}
export const GRUPOS_LLENOS = {
  sin_decidir: { codigos: 3, frena: 0.19, items: [{ codigo: '1', nombre: 'PLATO A', pct: 0.1, vendidos: 4 }] },
  ingredientes_sin_producto: { cuantos: 2, frena: 0.25, items: [{ insumo_id: 'i1', nombre: 'Ingrediente Uno', unidad_base: 'g', frena: 0.2, codigos: 2 }] },
  fichas_con_el_jefe: { cuantas: 1, frena: 0.3, items: [{ receta_id: 'r1', nombre: 'Preparación P', area: 'cocina', tipo: 'preparacion', frena: 0.3 }] },
  datos_que_faltan: { cuantos: 1, frena: 0.06, items: [{ tipo: 'producto_sin_contenido', clave: 'p1', producto_id: 'p1', insumo_id: null, receta_id: null, nombre: 'Producto X', insumo: null, frena: 0.06 }] },
  aprovechamiento_sin_revisar: { cuantos: 1, items: [{ insumo_id: 'i1', nombre: 'Ingrediente Uno', pct_venta: 0.2 }] },
  cambio_de_nombre: [{ codigo: '7', antes: 'ANTES', ahora: 'AHORA' }],
}
