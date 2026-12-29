// Mig 304 · producto que se cuenta en Barra y en Cocina: la cuenta del detalle, los textos y los frenos. Datos ficticios.
import { describe, expect, it } from 'vitest'
import { avisoSacar, compartidosEntre, frenoCompartir, parsearCompartidos, saleDelArea, type Compartido } from './compartidosLogica'
import { faltaContar, faltaLaOtra, fechasDistintas, parsearConsumo, textoCobertura, textoFaltaContar, textoMotivo } from './consumoLogica'
import { armarDetalle, estadoStock, parsearStock } from './revisionLogica'

const B = { id: 'LB', nombre: 'Heladera', area: 'barra' as const }
const C = { id: 'LC', nombre: 'Cámara', area: 'cocina' as const }
const comp = (x: Partial<Compartido> = {}): Compartido =>
  ({ productoId: 'fr', nombre: 'Fruta ficticia', marcado: true, lugares: [B, C], juntosDesde: '2026-12-08', juntosHasta: null, ...x })

describe('detalle de un lugar: un compartido no hace cuenta', () => {
  const linea = (cantidad: number) => ({ producto_id: 'fr', cantidad, gramos_confirmado: false, fuera_banda: false, fuera_confirmado: false, contado_en: null })
  const detalle = (compartidos: ReadonlySet<string>) => armarDetalle({
    productos: [{ id: 'fr', nombre: 'Fruta ficticia', unidad: 'kg' }], fecha: '2026-12-14', fechaPrevia: '2026-12-07', lineas: [linea(3)], lineasPrevias: [linea(5)],
    movimientos: [{ producto_id: 'fr', cantidad: 20, tipo: 'compra', estado: 'vigente', fecha: '2026-12-09', recibido_en: null }],
    lugaresPorProducto: new Map([['fr', 1]]), compartidos,
  })[0]
  it('con un solo lugar en esta área daría 5 + 20 − 3 = 22, con TODA la compra; compartido es «—»', () => {
    expect(detalle(new Set()).consumo).toBe(22)
    expect(detalle(new Set(['fr']))).toMatchObject({ consumo: null, compartido: true, contado: 3, vezPasada: 5 })
  })
  it('mira las fechas: compartido si en algún día del período estuvo en las dos, aunque hoy ya no', () => {
    const entre = (c: Compartido) => compartidosEntre([c], '2026-12-07', '2026-12-14').has('fr')
    expect(entre(comp())).toBe(true)
    expect(entre(comp({ juntosDesde: '2026-11-01', juntosHasta: '2026-12-07', marcado: false, lugares: [B] }))).toBe(true)
    expect(entre(comp({ juntosDesde: '2026-11-01', juntosHasta: '2026-12-06' }))).toBe(false)
    expect(entre(comp({ juntosDesde: '2026-12-15' }))).toBe(false)
    expect(entre(comp({ juntosDesde: null }))).toBe(false)          // marcado, pero nunca estuvo en las dos
  })
})

describe('catálogo: por qué el interruptor está apagado', () => {
  const general = { area: 'general', activo: true }
  it('general sin marcar: se puede; de Cocina o inactivo: no, con el motivo', () => {
    expect(frenoCompartir(general, null)).toBeNull()
    expect(frenoCompartir({ area: 'cocina', activo: true }, null)).toMatch(/tiene que ser «General»/)
    expect(frenoCompartir({ area: 'general', activo: false }, null)).toMatch(/inactivo/)
  })
  it('desmarcar con lugares en las dos: no, y los nombra; con lugares en una sola, sí (aunque ya no sea general)', () => {
    expect(frenoCompartir(general, comp())).toMatch(/Heladera \(Barra\), Cámara \(Cocina\).*Primero sacalo de una/)
    expect(frenoCompartir(general, comp({ lugares: [B] }))).toBeNull()
    expect(frenoCompartir({ area: 'barra', activo: true }, comp({ lugares: [B] }))).toBeNull()
  })
})

describe('sacar un compartido de un área', () => {
  it('avisa solo si deja el área y sigue en la otra', () => {
    expect(saleDelArea([B, C], 'barra', [])).toBe(true)
    expect(saleDelArea([B, { ...B, id: 'LB2' }, C], 'barra', ['LB2'])).toBe(false)
    expect(saleDelArea([B], 'barra', [])).toBe(false)
    expect(avisoSacar('barra')).toMatch(/lo que queda en Barra cuenta como gastado\. Primero contá o pasá lo que queda/)
  })
  it('lista blanca: sin id o con un área desconocida no pasa', () => {
    expect(parsearCompartidos([{ nombre: 'x' }, { producto_id: 'a', marcado: true, lugares: [{ id: '1', nombre: 'n', area: 'salon' }] }]))
      .toEqual([{ productoId: 'a', nombre: '', marcado: true, lugares: [], juntosDesde: null, juntosHasta: null }])
  })
})

describe('consumo: lo que falta, por área y lugar', () => {
  const c = parsearConsumo({ area: 'barra', desde: '2026-11-30', hasta: '2026-12-01', fechas: [{ fecha: '2026-12-01', lugares: 1, sirven: 1 }, { fecha: '2026-11-30', lugares: 1, sirven: 1 }, { fecha: '2026-11-23', lugares: 1, sirven: 1 }],
    productos: [
      { producto_id: 'fr', compartido: true, motivo: 'falta_b', faltan_hasta: [{ lugar: 'Cámara', estado: 'sin_contar', area: 'cocina' }] },
      { producto_id: 'mg', compartido: true, motivo: 'falta_b', faltan_hasta: [{ lugar: 'Cámara', estado: 'sin_contar', area: 'cocina' }, { lugar: 'Cámara', estado: 'sin_contar', area: 'barra' }] },
      { producto_id: 'ro', motivo: 'falta_b', faltan_hasta: [{ lugar: 'Cámara', estado: 'sin_contar' }] },
    ] })
  it('dos lugares con el mismo nombre en áreas distintas no se suman; el de esta área va primero', () => {
    const f = faltaContar(c, 'hasta', 'barra')
    expect(f).toEqual([{ area: 'barra', lugar: 'Cámara', productos: 2 }, { area: 'cocina', lugar: 'Cámara', productos: 2 }])
    expect(textoFaltaContar(f, 'barra')).toBe('Barra: «Cámara» (2) — Cocina: «Cámara» (2)')
    expect(textoFaltaContar(f.slice(0, 1), 'barra')).toBe('«Cámara» (2)')       // sin la otra área, como siempre
  })
  it('la fila dice qué lugar falta y de qué área', () => {
    expect(textoMotivo(c.productos[0], x => x, c.desde, c.hasta)).toBe('sin dato el 2026-12-01: «Cámara» (Cocina) no se contó')
    expect(textoMotivo(c.productos[2], x => x, c.desde, c.hasta)).toBe('sin dato el 2026-12-01: «Cámara» no se contó')
  })
  it('cada área contó en otra fecha: lo dice con las fechas y ofrece las que tienen las dos', () => {
    const f = (...xs: string[]) => xs.map(fecha => ({ fecha, lugares: 1, sirven: 1 }))
    expect(faltaLaOtra(c, 'barra')).toBe(true)
    expect(faltaLaOtra({ productos: [c.productos[2]] }, 'barra')).toBe(false)
    expect(fechasDistintas(c, 'barra', f('2026-11-30', '2026-11-23'), x => x))
      .toBe('Barra contó el 2026-12-01; Cocina no contó ese día (su conteo más cercano es el 2026-11-30). Para los compartidos, elegí fechas que tengan las dos: 2026-11-30 · 2026-11-23.')
    expect(fechasDistintas(c, 'barra', f('2026-12-01', '2026-11-30'), x => x)).toBeNull()
    expect(fechasDistintas(c, 'barra', [], x => x)).toMatch(/Cocina no contó ese día ni ningún otro.*cuando las dos áreas cuentan el mismo día/)
  })
  it('sugiere solo fechas contadas y aprobadas en las dos áreas', () => {
    const x = { ...c, fechas: [{ fecha: '2026-12-01', lugares: 1, sirven: 1 }, { fecha: '2026-11-30', lugares: 2, sirven: 1 }, { fecha: '2026-11-23', lugares: 1, sirven: 1 }, { fecha: '2026-11-16', lugares: 1, sirven: 1 }, { fecha: '2026-11-09', lugares: 1, sirven: 1 }, { fecha: '2026-11-02', lugares: 1, sirven: 0 }] }
    const otra = [['2026-11-30', 1, 1], ['2026-11-23', 1, 0], ['2026-11-16', 2, 2], ['2026-11-09', 1, 1], ['2026-11-02', 1, 1]].map(([fecha, lugares, sirven]) => ({ fecha: String(fecha), lugares: Number(lugares), sirven: Number(sirven) }))
    expect(fechasDistintas(x, 'barra', otra, y => y)).toMatch(/elegí fechas que tengan las dos: 2026-11-16 · 2026-11-09\.$/)
  })
  it('«todavía no se contaba» no cuenta como lugar que falta de la otra área', () => {
    const p = { ...c.productos[0], faltanHasta: [], faltanDesde: [{ lugar: 'Cámara', estado: 'todavia_no' as const, area: 'cocina' as const }] }
    expect(faltaLaOtra({ productos: [p] }, 'barra')).toBe(false)
    expect(faltaContar({ productos: [p] }, 'desde', 'barra')).toEqual([])
  })
  it('la cobertura aclara que los compartidos no suman', () => {
    expect(textoCobertura(c.cobertura, 2)).toMatch(/incluye 2 compartidos, que no suman en el total del área/)
    expect(textoCobertura(c.cobertura)).not.toMatch(/compartido/)
  })
})

describe('stock: «Compartido», no «sin regla»', () => {
  const [f] = parsearStock({ productos: [{ producto_id: 'fr', nombre: 'Fruta ficticia', unidad: 'kg', ancla: '2026-12-07', conteo: 4, flujos: 20, stock: null, sin_regla: 0, compartido: true, contado_aca: 4 }] }).productos
  it('estado propio y lo contado acá; sin compartir, los estados de siempre', () => {
    expect(estadoStock(f)).toBe('compartido')
    expect(f.contado_aca).toBe(4)
    expect(estadoStock({ ...f, compartido: false })).toBe('sin_regla')
  })
})
