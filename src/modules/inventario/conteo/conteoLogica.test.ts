// Inventario C2 · lógica pura del conteo. Datos e ids ficticios.
import { porAutor } from './conteoLogica'
import { describe, expect, it } from 'vitest'
import { candidatosAgregar, conProductoAgregado,
  NO_HAY, VACIO, ajustarALista, armarEnvio, conNuevoValor, estadoLugar, fechaLarga, leerTecleado, mover, textoEstado,
  parsearCatalogo, eranKilos, pendienteDe, pideGramos, subsDeRol, valorDesde, coincide, buscarEnLugar, buscarEnOtros,
  type CatalogoConteo, type LugarConteo, type ProductoConteo, type ValorLinea,
} from './conteoLogica'

const P = (id: string, extra: Partial<ProductoConteo> = {}): ProductoConteo =>
  ({ id, nombre: `Producto ${id}`, unidad: 'ud', orden: 1, ...extra })
const LUGAR: LugarConteo = { id: 'L1', nombre: 'Estante A', orden: 1, envio: null,
  productos: [P('a'), P('b'), P('c', { unidad: 'g' })] }
const v = (cantidad: number | null, extra: Partial<ValorLinea> = {}): ValorLinea => ({ ...VACIO, cantidad, ...extra })

describe('catálogo: lista blanca (nunca stock, costo ni proveedor)', () => {
  it('copia solo nombre, unidad y orden aunque el servidor mande más (ni la banda: mig 247)', () => {
    const c = parsearCatalogo({
      local: 'local-ficticio', area: 'barra', hoy: '2026-12-08', fecha_conteo: '2026-12-07', abierta: true,
      stock: 999, costo: 123,
      empleados: [{ id: 'e1', nombre: 'Ana P.', salario: 1 }],
      lugares: [{ id: 'L1', nombre: 'Estante', orden: 1, envio: null, costo_total: 5,
        productos: [{ id: 'p1', nombre: 'Ron', unidad: 'botella', orden: 1, banda_min: 1, banda_max: 9,
          stock: 77, costo: 4500, costo_manual: 4500, proveedor: 'Distribuidora Ficticia', cuenta_pl: 'x' }] }],
    })!
    const texto = JSON.stringify(c)
    for (const prohibido of ['stock', 'costo', 'proveedor', 'cuenta_pl', 'salario', '4500', 'Distribuidora', 'banda']) {
      expect(texto).not.toContain(prohibido)
    }
    expect(Object.keys(c.lugares[0].productos[0]).sort()).toEqual(['id', 'nombre', 'orden', 'unidad'])
  })
  it('ilegible → null', () => {
    expect(parsearCatalogo(null)).toBeNull()
    expect(parsearCatalogo({ local: 'x', area: 'bodega', fecha_conteo: '2026-12-07' })).toBeNull()
  })
})

describe('teclado', () => {
  it('vacío o ilegible es null (vacío no es cero); coma decimal', () => {
    expect(leerTecleado('')).toBeNull()
    expect(leerTecleado(',')).toBeNull()
    expect(leerTecleado('abc')).toBeNull()
    expect(leerTecleado('0')).toBe(0)
    expect(leerTecleado('2,5')).toBe(2.5)
  })
  it('botella abierta: cerradas + fracción', () => {
    expect(valorDesde('3', 0.5)).toMatchObject({ cantidad: 3.5, cerradas: 3, fraccion: 0.5 })
    expect(valorDesde('', 0.25)).toMatchObject({ cantidad: 0.25, cerradas: 0, fraccion: 0.25 })
    expect(valorDesde('', null)).toEqual(VACIO)
  })
})

describe('«muy distinto» (lo dice el servidor) y «¿Son gramos?»', () => {
  it('sin el «fuera» del servidor no hay nada que confirmar, por grande que sea el número', () => {
    expect(pendienteDe(v(5000), P('x'))).toBeNull()
    expect(pendienteDe(v(5000, { fuera: true }), P('x'))).toBe('fuera')
  })
  it('gramos: solo unidad g con un número chico (¿contó en kilos?)', () => {
    expect(pideGramos(v(2), 'g')).toBe(true)
    expect(pideGramos(v(2), 'ud')).toBe(false)
    expect(pideGramos(v(850), 'g')).toBe(false)
    expect(pideGramos(v(0), 'g')).toBe(false)
    expect(eranKilos(v(2.5))).toMatchObject({ cantidad: 2500, gramos_confirmado: true })
    expect(pideGramos(v(2, { gramos_confirmado: true }), 'g')).toBe(false)
  })
  it('cambiar el número borra el «fuera» del servidor y el «Sí, son N»', () => {
    expect(conNuevoValor(v(30, { fuera: true, fuera_confirmado: true }), v(31))).toMatchObject({ fuera: false, fuera_confirmado: false })
    expect(conNuevoValor(v(30, { fuera: true, fuera_confirmado: true }), v(30))).toMatchObject({ fuera: true, fuera_confirmado: true })
    expect(conNuevoValor(v(30, { fuera: true }), v(30))).toMatchObject({ fuera: true, fuera_confirmado: false })
  })
  it('pendiente: gramos antes que banda', () => {
    expect(pendienteDe(v(5, { fuera: true }), P('x', { unidad: 'g' }))).toBe('gramos')
    expect(pendienteDe(v(50, { fuera: true }), P('x'))).toBe('fuera')
    expect(pendienteDe(v(50, { fuera: true, fuera_confirmado: true }), P('x'))).toBeNull()
  })
})

describe('armarEnvio', () => {
  const base = { id: 'id-1', lugar: LUGAR, empleado_id: 'e1', enviado_en: '2026-12-07T14:00:00.000Z' }
  it('VACÍO NO ES CERO: lo vacío no viaja; «No hay (0)» sí', () => {
    const r = armarEnvio({ ...base, tipo: 'parcial', valores: { a: v(5), b: VACIO, c: NO_HAY } })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.envio.lineas.map(l => [l.producto_id, l.cantidad])).toEqual([['a', 5], ['c', 0]])
    expect(r.envio.lineas.some(l => l.producto_id === 'b')).toBe(false)
  })
  it('completo con vacíos no sale (pide «No hay (0)»)', () => {
    const r = armarEnvio({ ...base, tipo: 'completo', valores: { a: v(5) } })
    expect(r).toMatchObject({ ok: false, motivo: 'faltan', productos: ['b', 'c'] })
  })
  it('fuera de banda sin confirmar no sale, ni parcial ni completo', () => {
    for (const tipo of ['parcial', 'completo'] as const) {
      const r = armarEnvio({ ...base, tipo, valores: { a: v(40, { fuera: true }), b: v(1), c: v(100) } })
      expect(r).toMatchObject({ ok: false, motivo: 'pendientes', productos: ['a'] })
    }
    const ok = armarEnvio({ ...base, tipo: 'completo', valores: { a: v(40, { fuera: true, fuera_confirmado: true }), b: v(1), c: v(100) } })
    expect(ok.ok && ok.envio.lineas[0]).toMatchObject({ producto_id: 'a', cantidad: 40, fuera_confirmado: true })
    // lo que viaja no lleva el «fuera» (lo recalcula el servidor)
    expect(ok.ok && Object.keys(ok.envio.lineas[0])).not.toContain('fuera')
  })
  it('«¿Son gramos?» sin responder no sale', () => {
    expect(armarEnvio({ ...base, tipo: 'parcial', valores: { c: v(3) } })).toMatchObject({ ok: false, motivo: 'pendientes' })
  })
  it('sin nombre o sin ninguna línea no sale; no lleva fecha de conteo (la pone la base)', () => {
    expect(armarEnvio({ ...base, empleado_id: null, tipo: 'parcial', valores: { a: v(5) } })).toMatchObject({ ok: false, motivo: 'sin_nombre' })
    expect(armarEnvio({ ...base, tipo: 'parcial', valores: {} })).toMatchObject({ ok: false, motivo: 'sin_lineas' })
    const r = armarEnvio({ ...base, tipo: 'parcial', valores: { a: v(5) } })
    expect(r.ok && Object.keys(r.envio).sort()).toEqual(['empleado_id', 'enviado_en', 'id', 'lineas', 'lugar_id', 'tipo'])
  })
})

describe('lista vieja, estado, orden, fecha, subpestañas', () => {
  it('ajustarALista deja solo los productos que siguen en el lugar, mismo id', () => {
    const r = armarEnvio({ id: 'id-9', lugar: LUGAR, empleado_id: 'e1', tipo: 'parcial', enviado_en: 'x', valores: { a: v(5), b: v(2) } })
    if (!r.ok) throw new Error('no armó')
    const n = ajustarALista(r.envio, { ...LUGAR, productos: [LUGAR.productos[1]] })!
    expect(n.id).toBe('id-9')
    expect(n.lineas.map(l => l.producto_id)).toEqual(['b'])
    expect(ajustarALista(r.envio, undefined)).toBeNull()
  })
  it('estado del lugar (B4: sin contar / guardado N de M / terminado; los avisos ganan)', () => {
    const o = { rechazado: false, contados: 0 }
    expect(estadoLugar(LUGAR, o)).toBe('sin_contar')
    expect(estadoLugar(LUGAR, { ...o, contados: 1, pendiente: true })).toBe('guardado')
    expect(textoEstado('guardado', 1, 2)).toBe('Guardado (1 de 2)')
    const env = { tipo: 'completo', aprobado: false, reconteo: false, reconteo_motivo: null }
    expect(estadoLugar({ ...LUGAR, envio: env }, { ...o, contados: 2 })).toBe('terminado')
    // completo en la base pero con una corrección todavía sin guardar: guardado
    expect(estadoLugar({ ...LUGAR, envio: env }, { ...o, contados: 2, pendiente: true })).toBe('guardado')
    expect(estadoLugar({ ...LUGAR, envio: { ...env, tipo: 'parcial' } }, { ...o, contados: 1 })).toBe('guardado')
    expect(estadoLugar(LUGAR, { ...o, contados: 2, terminadoEnCola: true })).toBe('terminado')
    // 254: aprobado = no se vuelve a contar; con reconteo pedido, «volver a contar» (aunque esté aprobado)
    expect(estadoLugar({ ...LUGAR, envio: { ...env, aprobado: true } }, o)).toBe('aprobado')
    expect(estadoLugar({ ...LUGAR, envio: { ...env, aprobado: true, reconteo: true, reconteo_motivo: 'faltó un estante' } }, o)).toBe('reconteo')
    expect(estadoLugar(LUGAR, { ...o, contados: 1, rechazado: true })).toBe('rechazado')
    expect(estadoLugar(LUGAR, { ...o, contados: 1, aConfirmar: true })).toBe('a_confirmar')
  })
  it('mover', () => {
    expect(mover(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a'])
    expect(mover(['a', 'b'], 0, 5)).toEqual(['a', 'b'])
  })
  it('fecha larga sin zona', () => { expect(fechaLarga('2026-12-07')).toBe('Lunes 7 de diciembre') })
  it('Aparatos y Áreas solo owner y manager', () => {
    expect(subsDeRol('owner')).toEqual(['contar', 'lugares', 'aparatos', 'areas', 'revision'])
    expect(subsDeRol('barman')).toEqual(['contar', 'lugares'])
    // 254: el contador lee, no cuenta
    expect(subsDeRol('contador')).toEqual(['lugares', 'revision'])
    expect(subsDeRol('barback')).toEqual(['contar', 'lugares'])
    expect(subsDeRol('manager')).toContain('revision')
  })
})

describe('buscador del lugar (14-dic)', () => {
  const p = (id: string, nombre: string) => ({ id, nombre, unidad: 'botella', orden: 1 })
  const cat: CatalogoConteo = {
    local: 'l', area: 'barra', hoy: '2026-12-14', fecha_conteo: '2026-12-14', abierta: true, empleados: [],
    lugares: [
      { id: 'A', nombre: 'Estante A', orden: 1, envio: null, productos: [p('1', 'Cerveza Pilsen'), p('2', 'Tequila Don Julio')] },
      { id: 'B', nombre: 'Cámara', orden: 2, envio: null, productos: [p('3', 'Jalapeño en lata'), p('1', 'Cerveza Pilsen')] },
    ],
  }
  it('sin tildes ni mayúsculas, por palabras parciales en cualquier orden', () => {
    expect(coincide('Cerveza Pilsen', 'pils')).toBe(true)
    expect(coincide('Tequila Don Julio', 'don jul')).toBe(true)
    expect(coincide('Tequila Don Julio', 'JULIO  don')).toBe(true)
    expect(coincide('Jalapeño en lata', 'jalapeno')).toBe(true)
    expect(coincide('Café molido', 'CAFE')).toBe(true)
    expect(coincide('Tequila Don Julio', 'don pils')).toBe(false)
    expect(coincide('Cerveza Pilsen', '   ')).toBe(false)
  })
  it('en este lugar, en el orden de la estantería; en otros, sin repetir lo que ya está acá', () => {
    expect(buscarEnLugar(cat.lugares[0], 'e').map(x => x.id)).toEqual(['1', '2'])
    expect(buscarEnOtros(cat, 'A', 'jalap')).toEqual([{ producto: cat.lugares[1].productos[0], lugar: 'Cámara' }])
    expect(buscarEnOtros(cat, 'A', 'pilsen')).toEqual([])
    expect(buscarEnOtros(cat, 'B', 'don')).toEqual([{ producto: cat.lugares[0].productos[1], lugar: 'Estante A' }])
  })
})

describe('265 · agregar el producto que falta', () => {
  const lugar = { id: 'L1', nombre: 'Estante', orden: 1, envio: null, productos: [{ id: 'a', nombre: 'Ron ficticio', unidad: 'botella', orden: 1 }] }
  it('candidatos: coinciden con lo buscado y NO están en el lugar', () => {
    const area = [{ id: 'a', nombre: 'Ron ficticio' }, { id: 'b', nombre: 'Ron añejo ficticio' }, { id: 'c', nombre: 'Gin ficticio' }]
    expect(candidatosAgregar(area, lugar, 'ron').map(p => p.id)).toEqual(['b'])
    expect(candidatosAgregar(area, lugar, 'anejo').map(p => p.id)).toEqual(['b'])
  })
  it('conProductoAgregado: al final del lugar, una sola vez, sin tocar los otros', () => {
    const c = { local: 'x', area: 'barra' as const, hoy: '', fecha_conteo: '2026-12-14', abierta: true, empleados: [],
      lugares: [lugar, { ...lugar, id: 'L2', productos: [] }] }
    const n = conProductoAgregado(c, 'L1', { id: 'b', nombre: 'Ron añejo ficticio', unidad: 'botella', orden: 0 })
    expect(n.lugares[0].productos.map(p => [p.id, p.orden])).toEqual([['a', 1], ['b', 2]])
    expect(n.lugares[1].productos).toEqual([])
    expect(conProductoAgregado(n, 'L1', { id: 'b', nombre: 'Ron añejo ficticio', unidad: 'botella', orden: 9 })).toEqual(n)
  })
})


describe('porAutor: un envío por persona', () => {
  const linea = (producto_id: string) => ({ producto_id, cantidad: 1, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: false })
  const envio = { id: 'x', lugar_id: 'L', empleado_id: 'yo', tipo: 'completo' as const, enviado_en: 'h', lineas: [linea('a'), linea('b'), linea('c')], no_esta: ['d'] }
  const partir = (m: Record<string, string>, entero?: boolean) => porAutor(envio, p => m[p] ?? null, () => 'n', entero)
  it('lo de otra persona sale antes, a medias y a su nombre; el completo cierra', () => {
    const r = partir({ a: 'ana', d: 'ana' })
    expect(r.map(e => [e.id, e.empleado_id, e.tipo, e.lineas.map(l => l.producto_id), e.no_esta])).toEqual([['n', 'ana', 'parcial', ['a'], ['d']], ['x', 'yo', 'completo', ['b', 'c'], undefined]])
  })
  it('todo de una persona: un envío, a su nombre', () => { expect(partir({ a: 'ana', b: 'ana', c: 'ana', d: 'ana' }).map(e => [e.id, e.empleado_id, e.tipo])).toEqual([['x', 'ana', 'completo']]) })
  it('el reconteo de un aprobado no se parte: la base lo rechazaría', () => { expect(partir({ a: 'ana' }, true)).toEqual([envio]) })
  it('sin respuestas queda como está', () => { const v = { ...envio, lineas: [], no_esta: undefined }; expect(porAutor(v, () => 'ana', () => 'n')).toEqual([v]) })
})
