// Recetario PR 4 · respuesta de `recetario_jefe_fichas` (292) para el ejemplo de §2.1. Todo ficticio; las claves de plata
// están a propósito (la base NUNCA las manda) para probar la lista blanca.
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

/** La respuesta de la 292 para el ejemplo de §2.1, con claves de plata que la base NUNCA manda (para probar la lista blanca). */
export const RESPUESTA_292 = {
  local: 'local-ficticio', area: 'cocina',
  jefes: [{ id: ID(1), nombre: 'Ana P.' }],
  resumen: { fichas: 2, publicadas: 0, enviadas: 0, falta_pct: 41, costo_total: 99999 },
  fichas: [
    {
      id: ID(10), nombre: 'Plato A', tipo: 'plato', area: 'cocina', venta_pct: 4.2, estado: 'por_revisar', fuente_version: ID(11),
      fuente_publicada: false, costo: 1665, precio: 6500, proveedor: 'Proveedor ficticio',
      lineas: [
        { orden: 0, insumo_id: ID(20), insumo: 'Ingrediente uno', unidad_base: 'g', subreceta_id: null, subreceta: null, cantidad: 120, unidad: 'g', nota: null, costo_linea: 960 },
        { orden: 1, insumo_id: ID(21), insumo: 'Ingrediente dos', unidad_base: 'ml', subreceta_id: null, subreceta: null, cantidad: 30, unidad: 'ml', nota: 'a ₡ 2 625 la botella' },
      ],
      rinde: { cantidad: 1, unidad: 'porcion' },
      pasos: ['Primer paso de la ficha', 'Comprar a ₡ 8 000 el kilo', 'Segundo paso'], cuidado: ['Mantener a menos de 5 °C', 'El costo sube en verano'],
      alergenos: null,
      huecos: [
        { tipo: 'insumo_fuera_glosario', linea: 2, detalle: 'insumo fuera del glosario' },
        { tipo: 'unidad_desconocida', linea: 3, detalle: 'unidad: cdas colmadas' },
      ],
      afuera: [
        { orden: 2, texto: 'salsa de la casa', insumo: 'salsa de la casa', sub: null, cantidad: 40, unidad: 'g' },
        { orden: 3, texto: 'Ingrediente cuatro', insumo: 'Ingrediente cuatro', sub: null, cantidad: 2, unidad: 'cdas colmadas' },
      ],
      respuestas: [], revision: null,
    },
    {
      id: ID(30), nombre: 'Plato B', tipo: 'plato', area: 'cocina', venta_pct: 3.1, estado: 'por_revisar', fuente_version: ID(31),
      lineas: [{ orden: 0, insumo_id: ID(22), insumo: 'Ingrediente cuatro', unidad_base: 'g', cantidad: 10, unidad: 'g' },
        { orden: 1, insumo_id: ID(22), insumo: 'Ingrediente cuatro', unidad_base: 'g', cantidad: 1, unidad: 'kg' },
        { orden: 2, insumo_id: ID(22), insumo: 'Ingrediente cuatro', unidad_base: 'g', cantidad: 5, unidad: 'g' }],
      rinde: { cantidad: 1, unidad: 'porcion' }, pasos: [], cuidado: [], alergenos: null, huecos: [], afuera: [], respuestas: [], revision: null,
    },
  ],
  insumos: [
    { id: ID(20), nombre: 'Ingrediente uno', unidad_base: 'g' }, { id: ID(21), nombre: 'Ingrediente dos', unidad_base: 'ml' },
    { id: ID(22), nombre: 'Ingrediente cuatro', unidad_base: 'g' }, { id: ID(23), nombre: 'Ingrediente nueve', unidad_base: 'g' },
  ],
  preparaciones: [{ id: ID(40), nombre: 'Salsa de la casa P', area: 'cocina', publicada: false }],
}

