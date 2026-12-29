// Recetario PR 2 · consumo real por producto: lista blanca de la respuesta de la 291, textos de cada motivo, y que un
// producto de UN solo lugar dé lo mismo que la columna «Consumo» de la revisión (armarDetalle) con los mismos datos que
// la batería scripts/sql/291_pruebas.sql (V: 42 · Y: 3,5 · K1: 9). Datos e ids ficticios.
import { describe, expect, it } from 'vitest'
import { armarDetalle, type MovimientoFlujo } from './revisionLogica'
import { colonesTexto, marcasFila, parsearConsumo, textoCobertura, textoErrorConsumo, textoMotivo, type FilaConsumo } from './consumoLogica'

const fila = (p: Record<string, unknown>) => ({
  producto_id: 'p1', nombre: 'Ron ficticio', unidad: 'botella', habia: 12.5, entro: 6, quedo: 11, se_gasto: 7.5, debio: null,
  colones: 36000, costo: 4800, costo_fuente: 'promedio_90', negativo: false, motivo: 'ok', faltan_desde: [], faltan_hasta: [],
  lugares_desde: 2, lugares_hasta: 2, compras_a_confirmar: 0, sin_regla: 0, otras_areas: [], ...p,
})
const RESP = {
  local: 'local-ficticio', area: 'barra', desde: '2026-11-02', hasta: '2026-11-09', dias: 7, regla: 'x', debio_gastarse: null,
  cobertura: { productos: 2, con_total_desde: 2, con_total_hasta: 1, con_consumo: 1, negativos: 0, sin_costo: 0, parcial: true },
  se_gasto_crc: 36000, comprado_sin_lugar: { productos: 3, comprado_crc: 12000 },
  fechas: [{ fecha: '2026-11-09', lugares: 2, sirven: 1 }, { fecha: 'mal', lugares: 1, sirven: 1 }],
  productos: [fila({}), fila({ producto_id: 'p2', motivo: 'falta_b', quedo: null, se_gasto: null, colones: null,
    faltan_hasta: [{ lugar: 'Bodega', estado: 'a_medias' }, { lugar: 'X', estado: 'inventado' }], empleado: 'no debe pasar' })],
}

describe('parsearConsumo (lista blanca)', () => {
  it('lee totales, cobertura y filas; descarta fechas mal formadas y estados desconocidos', () => {
    const c = parsearConsumo(RESP)
    expect(c.desde).toBe('2026-11-02')
    expect(c.cobertura).toEqual({ productos: 2, conTotalDesde: 2, conTotalHasta: 1, conConsumo: 1, negativos: 0, sinCosto: 0, parcial: true })
    expect(c.fechas).toEqual([{ fecha: '2026-11-09', lugares: 2, sirven: 1 }])
    expect(c.productos[1].faltanHasta).toEqual([{ lugar: 'Bodega', estado: 'a_medias' }])
    expect(c.compradoSinLugar).toEqual({ productos: 3, compradoCrc: 12000 })
  })
  it('lo que no está en la lista blanca no llega a la pantalla (RC-13)', () => {
    const p = parsearConsumo(RESP).productos[1] as unknown as Record<string, unknown>
    expect('empleado' in p).toBe(false)
  })
  it('«debió gastarse» es siempre null (nunca un cero): llega con las recetas', () => {
    const c = parsearConsumo({ ...RESP, productos: [fila({ debio: 5 })] })
    expect(c.productos[0].debio).toBeNull()
  })
  it('vacío no es cero: sin dato queda null', () => {
    const c = parsearConsumo({ ...RESP, productos: [fila({ habia: null, se_gasto: '', colones: undefined })] })
    expect(c.productos[0].habia).toBeNull()
    expect(c.productos[0].seGasto).toBeNull()
    expect(c.productos[0].colones).toBeNull()
  })
})

describe('textos', () => {
  const f = (p: Partial<FilaConsumo>): FilaConsumo => ({ ...parsearConsumo({ productos: [fila({})] }).productos[0], ...p })
  const dia = (iso: string) => `[${iso}]`
  it('cada motivo dice por qué', () => {
    expect(textoMotivo(f({}), dia, 'A', 'B')).toBeNull()
    expect(textoMotivo(f({ motivo: 'primer_conteo' }), dia, null, 'B')).toBe('sin dato: primer conteo, falta el anterior')
    expect(textoMotivo(f({ motivo: 'negativo', negativo: true }), dia, 'A', 'B')).toBe('⚠ revisar: falta una compra o un conteo')
    expect(textoMotivo(f({ motivo: 'falta_b', faltanHasta: [{ lugar: 'Bodega', estado: 'a_medias' }, { lugar: 'Cámara 1', estado: 'sin_aprobar' }] }), dia, 'A', 'B'))
      .toBe('sin dato el [B]: «Bodega» quedó a medias, sin aprobar · falta aprobar «Cámara 1»')
    expect(textoMotivo(f({ motivo: 'falta_a', faltanDesde: [{ lugar: 'Estante', estado: 'sin_linea' }] }), dia, 'A', 'B'))
      .toBe('sin dato el [A]: «Estante» no trae este producto')
    expect(textoMotivo(f({ motivo: 'falta_a', faltanDesde: [] }), dia, 'A', 'B')).toBe('sin dato: no estaba en ningún lugar de conteo el [A]')
    expect(textoMotivo(f({ motivo: 'sin_lugar', quedo: null }), dia, 'A', 'B')).toMatch(/^sin lugar: al contar dijeron que no está/)   // 302
    expect(textoMotivo(f({ motivo: 'sin_regla' }), dia, 'A', 'B')).toMatch(/no se sabe sumar/)
  })
  it('marcas: compras a confirmar y producto en las dos áreas', () => {
    expect(marcasFila(f({ comprasAConfirmar: 2, otrasAreas: ['cocina'] }))).toEqual(['hay 2 compras a confirmar: no se sumaron', 'también se cuenta en Cocina'])
    expect(marcasFila(f({ comprasAConfirmar: 1 }))).toEqual(['hay 1 compra a confirmar: no se sumó'])
  })
  it('colones: «—» sin dato, signo para el negativo', () => {
    expect(colonesTexto(null)).toBe('—')
    expect(colonesTexto(-1000)).toMatch(/^−₡ 1.000$|^−₡ 1 000$|^−₡ 1,000$/)
    expect(colonesTexto(0)).toBe('₡ 0')
  })
  it('cobertura y errores', () => {
    expect(textoCobertura(parsearConsumo(RESP).cobertura)).toBe('Conteo: 1 de 2 productos con los dos conteos')
    expect(textoErrorConsumo('42501', 'sin acceso')).toBe('No tenés acceso al consumo de este local.')
    expect(textoErrorConsumo('PGRST202', '')).toMatch(/todavía no está en la base/)
    expect(textoErrorConsumo('22023', 'el período va de un conteo a otro POSTERIOR')).toMatch(/posterior/)
  })
})

// Mismos números que la batería 291 (C03, C05, C06): la columna «Consumo» de la revisión da lo mismo que la 291.
describe('un producto de un solo lugar: «Consumo» de la revisión = «Se gastó» de la 291', () => {
  const mov = (producto_id: string, cantidad: number, tipo: string, estado: string, fecha: string, recibido_en: string | null = null): MovimientoFlujo =>
    ({ producto_id, cantidad, tipo, estado, fecha, recibido_en })
  const consumoRevision = (id: string, previa: number, contado: number, movimientos: MovimientoFlujo[]) =>
    armarDetalle({
      productos: [{ id, nombre: id, unidad: 'botella' }], fecha: '2026-11-09', fechaPrevia: '2026-11-02',
      lineas: [{ producto_id: id, cantidad: contado, gramos_confirmado: false, fuera_banda: false, fuera_confirmado: false, contado_en: null }],
      lineasPrevias: [{ producto_id: id, cantidad: previa, gramos_confirmado: false, fuera_banda: false, fuera_confirmado: false, contado_en: null }],
      movimientos, lugaresPorProducto: new Map([[id, 1]]), compartidos: new Set(),
    })[0].consumo
  it('V: compra del día A entra, la del día B no, «a confirmar» no suma → 42', () => {
    expect(consumoRevision('V', 48, 30, [mov('V', 24, 'compra', 'vigente', '2026-11-02'), mov('V', 10, 'compra', 'vigente', '2026-11-09'),
      mov('V', 5, 'compra', 'a_confirmar', '2026-11-04')])).toBe(42)
  })
  it('Y: NC resta y la compra recibida el 08-nov 22:00 CR entra → 3,5', () => {
    expect(consumoRevision('Y', 8, 5.5, [mov('Y', 2, 'compra', 'vigente', '2026-10-30', '2026-11-09T04:00:00Z'),
      mov('Y', -1, 'nc', 'vigente', '2026-11-04')])).toBe(3.5)
  })
  it('K1 → 9', () => {
    expect(consumoRevision('K1', 10, 4, [mov('K1', 3, 'compra', 'vigente', '2026-11-05')])).toBe(9)
  })
})
