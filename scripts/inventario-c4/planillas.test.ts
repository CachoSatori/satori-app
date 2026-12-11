// Lector C4 con planillas FICTICIAS (repo público: ningún dato real). Las reales se corren con correr.test.ts.
import { describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import {
  armarPlan, armarPropuestas, claseUnidad, coincideExacto, fechaCelda, leerCatalogo, leerConteosGerencia, leerPlanillaVieja, mapearProductos, mesDeHoja,
  unirFuentes, type ProductoApp,
} from './planillas'

const libro = (hojas: Record<string, unknown[][]>) => {
  const wb = XLSX.utils.book_new()
  for (const [n, aoa] of Object.entries(hojas)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), n)
  return wb
}
const serial = (iso: string) => (Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 86400000
const CAB = ['ID', 'Activo', 'Categoría', 'Grupo', 'Producto', 'Unidad', 'Proveedor', 'Costo', 'Mínimo', 'Par', 'Estante', 'Heladera', 'Notas']
const fila = (id: string, act: string, nombre: string, uni: string, est: string, hel: string) => [id, act, 'x', 'x', nombre, uni, null, null, null, null, est, hel, null]
const PRODUCTOS = [['Productos (copia)'], [], [], CAB,
  fila('FIC-001', 'Sí', 'Ron Uno', 'Botella', 'Sí', ''),
  fila('FIC-002', 'Sí', 'Cola Dos', 'Unidad', 'Sí', 'Sí'),
  fila('FIC-003', 'Sí', 'Ron Tres 7', 'Botella', '', 'Sí'),
  fila('FIC-004', 'No', 'Viejo Cuatro', 'Botella', 'Sí', ''),
  fila('FIC-005', 'Sí', 'Jugo', 'Unidad', 'Sí', ''),
  fila('FIC-006', 'Sí', 'Harina Seis', 'g', 'Sí', '')]
const APP: ProductoApp[] = [
  { id: 'a1', nombre: 'Ron Uno 750 ml', unidad: 'botella', area: 'barra', activo: true },
  { id: 'a2', nombre: 'Cola Dos 350 ml', unidad: 'ud', area: 'general', activo: true },
  { id: 'a3', nombre: 'Ron Tres 12', unidad: 'botella', area: 'barra', activo: true },   // 7 ≠ 12: no es
  { id: 'a5', nombre: 'Jugo 1 L', unidad: 'ud', area: 'barra', activo: true },
  { id: 'a5b', nombre: 'Jugo 2 L', unidad: 'ud', area: 'barra', activo: true },             // «Jugo»: ambiguo (solo cambia la medida)
  { id: 'a6', nombre: 'Harina Seis 1 kg', unidad: 'ud', area: 'barra', activo: true },        // g ≠ ud: no
  { id: 'ac', nombre: 'Ron Uno', unidad: 'botella', area: 'cocina', activo: true },   // otra área
]
const cat = () => leerCatalogo(libro({ Productos: PRODUCTOS }), 'barra', 'arch-g')

describe('catálogo de la gerencia', () => {
  it('lugares entre «Par» y «Notas», en su orden; «Sí» por lugar; activo', () => {
    const c = cat()
    expect(c.lugares).toEqual(['Estante', 'Heladera'])
    expect(c.productos.map(p => [p.id, p.fila, p.activo, p.lugares.join('+')])).toEqual([
      ['FIC-001', 5, true, 'Estante'], ['FIC-002', 6, true, 'Estante+Heladera'], ['FIC-003', 7, true, 'Heladera'],
      ['FIC-004', 8, false, 'Estante'], ['FIC-005', 9, true, 'Estante'], ['FIC-006', 10, true, 'Estante']])
  })
})

describe('mapeo: no se adivina', () => {
  const m = mapearProductos(cat().productos, APP)
  it('solo el único candidato con las mismas palabras y números de los dos lados, de un área admitida y la misma clase de unidad', () => {
    expect([...m.mapa.entries()]).toEqual([['barra|FIC-001', 'a1'], ['barra|FIC-002', 'a2']])
  })
  it('lo demás va a «sin mapear» con su motivo; el inactivo ni se mira', () => {
    expect(m.sinMapear.map(s => [s.id, s.motivo]).sort()).toEqual([
      ['FIC-003', 'sin_candidato'], ['FIC-005', 'ambiguo'], ['FIC-006', 'unidad_distinta']])
    expect(m.inactivos).toBe(1)
  })
  it('dos productos de las planillas que caen en el mismo de la app: ninguno (compartido)', () => {
    const otro = { ...cat().productos[0], area: 'cocina' as const, id: 'COC-001', nombre: 'Cola Dos', unidad: 'Ud' }
    const mm = mapearProductos([...cat().productos, otro], APP)
    expect(mm.mapa.has('barra|FIC-002')).toBe(false)
    expect(mm.sinMapear.filter(s => s.motivo === 'compartido').map(s => s.id).sort()).toEqual(['COC-001', 'FIC-002'])
  })
  it('coincideExacto y claseUnidad', () => {
    expect(coincideExacto('Marca 0', 'Marca 0.0 330 ml')).toBe(true)
    expect(coincideExacto('Flor 7', 'Flor 12')).toBe(false)
    expect(coincideExacto('', 'x')).toBe(false)
    expect([claseUnidad('Botella'), claseUnidad('ud'), claseUnidad('g'), claseUnidad('Lt'), claseUnidad('raro')]).toEqual(['pieza', 'pieza', 'g', 'litro', null])
  })
})

// Mapeo firmado por el jefe (planilla de revisión, 11-dic): manda sobre el automático pero con las mismas guardas.
describe('mapeo manual (lo que firmó el jefe)', () => {
  const man = (pares: [string, string | null][]) => mapearProductos(cat().productos, APP, new Map(pares))
  it('asigna lo que el exacto no podía y lo marca como del jefe', () => {
    const m = man([['barra|FIC-003', 'a3'], ['barra|FIC-005', 'a5']])
    expect(m.mapa.get('barra|FIC-003')).toBe('a3')
    expect(m.mapa.get('barra|FIC-005')).toBe('a5')
    expect([...m.manuales].sort()).toEqual(['barra|FIC-003', 'barra|FIC-005'])
    expect(m.mapa.get('barra|FIC-001')).toBe('a1')
  })
  it('null rechaza un par automático', () => {
    const m = man([['barra|FIC-001', null]])
    expect(m.mapa.has('barra|FIC-001')).toBe(false)
    expect(m.sinMapear.find(s => s.id === 'FIC-001')?.motivo).toBe('rechazado_por_jefe')
  })
  it.each([
    ['otra clase de unidad (g → ud)', 'barra|FIC-006', 'a6'],
    ['área que no lo admite (barra → cocina)', 'barra|FIC-001', 'ac'],
    ['id que no está entre los activos', 'barra|FIC-003', 'no-existe'],
  ])('manual inválido: %s', (_t, k, v) => {
    const m = man([[k, v]])
    expect(m.mapa.has(k)).toBe(false)
    expect(m.sinMapear.find(s => `barra|${s.id}` === k)?.motivo).toBe('manual_invalido')
  })
  it('manual al mismo producto que otro: compartido, ninguno entra', () => {
    const m = man([['barra|FIC-005', 'a1']])
    expect(m.mapa.has('barra|FIC-001')).toBe(false)
    expect(m.mapa.has('barra|FIC-005')).toBe(false)
    expect(m.manuales.size).toBe(0)
  })
})

// Ronda 2 (verificador independiente, 11-dic): el mapeo de un solo lado asignaba a una variante más específica. Lo dudoso
// va a «sin mapear», nunca a un producto parecido. Datos ficticios.
describe('mapeo de los dos lados: lo dudoso no se asigna', () => {
  const prod = (id: string, nombre: string, unidad = 'Unidad') =>
    ({ area: 'barra' as const, id, fila: 1, nombre, unidad, activo: true, lugares: ['Estante'] })
  const app = (id: string, nombre: string, unidad = 'ud', area = 'barra'): ProductoApp => ({ id, nombre, unidad, area, activo: true })
  const caso = (planilla: string, apps: ProductoApp[], unidad = 'Unidad') => {
    const m = mapearProductos([prod('FIC-1', planilla, unidad)], apps)
    return m.mapa.get('barra|FIC-1') ?? m.sinMapear[0]?.motivo
  }
  it.each([
    // los seis del verificador
    ['Vodka Smirnoff 750', 'sin_candidato', [app('x', 'Vodka Smirnoff 1000 ml')]],
    ['Limón', 'sin_candidato', [app('x', 'Limón', 'ud', 'cocina')]],
    ['Naranja', 'n', [app('j', 'Jugo de naranja', 'L'), app('n', 'Naranja')]],
    ['Leche', 'sin_candidato', [app('x', 'Leche de coco')]],
    ['Salsa soya', 'sin_candidato', [app('x', 'Salsa soya baja en sodio')]],
    ['Ron', 'sin_candidato', [app('x', 'Ron Flor de Caña 7 años')]],
    // tres propios: al revés (la planilla es la más específica), número que no es medida, y la variante de más
    ['Leche de coco', 'sin_candidato', [app('x', 'Leche')]],
    ['Ron Flor 7', 'sin_candidato', [app('x', 'Ron Flor 7 12')]],
    ['Cerveza Marca', 'a', [app('a', 'Cerveza Marca'), app('b', 'Cerveza Marca Light')]],
  ] as [string, string, ProductoApp[]][])('«%s» → %s', (planilla, esperado, apps) => {
    expect(caso(planilla, apps)).toBe(esperado)
  })
  it('la medida de la app no estorba; acentos y plurales tampoco', () => {
    expect(caso('Vodka Smirnoff 750', [app('x', 'Vodka Smirnoff 750 ml')])).toBe('x')
    expect(caso('Limones', [app('x', 'Limón 1 kg')])).toBe('x')
  })
})

const CONTEOS = (filas: unknown[][]) => [['Conteos'], ['…'], [], ['Fecha del conteo', 'Enviado', 'Quién', 'Lugar', 'ID', 'Producto', 'Cantidad', 'Estado'], ...filas]
const c = (f: string, lugar: string, id: string, n: number | null, estado: string | null = null) => [serial(f), 'x', 'Ficticio', lugar, id, 'x', n, estado]

describe('conteos y plan', () => {
  const g = leerConteosGerencia(libro({ Conteos: CONTEOS([
    c('2026-12-07', 'Estante', 'FIC-001', 3), c('2026-12-07', 'Estante', 'FIC-002', 0), c('2026-12-07', 'Heladera', 'FIC-002', 4),
    c('2026-12-07', 'Estante', 'FIC-001', 99, 'Prueba'),
    c('2026-12-01', 'Estante', 'FIC-001', 2), c('2026-12-01', 'Estante', 'FIC-002', null), c('2026-12-01', 'Heladera', 'FIC-002', 1),
    c('2026-11-30', 'Estante', 'FIC-001', 1), c('2026-11-30', 'Estante', 'FIC-002', 1), c('2026-11-30', 'Heladera', 'FIC-002', 1),
    c('2026-11-30', 'Heladera', 'FIC-001', 5),
  ]) }), cat(), 'arch-g')
  const m = mapearProductos(cat().productos, APP)
  const { plan, resumen } = armarPlan('p-fic', cat(), g, m)

  it('«Prueba» no cuenta; fechas leídas del número de serie', () => {
    expect(g.omitidos).toEqual({ filas_prueba: 1 })
    expect(fechaCelda(serial('2026-12-07'))).toBe('2026-12-07')
  })
  it('lugares y orden de la planilla, solo con productos mapeados', () => {
    expect(plan.lugares.map(l => [l.nombre, l.orden, l.productos.map(p => plan.productos[p.p])])).toEqual([
      ['Estante', 10, ['a1', 'a2']], ['Heladera', 20, ['a2']]])
    expect(plan.lugares[0].productos[0].origen).toBe('arch-g|Productos|R5|Estante')
  })
  it('vacío no es cero: el Estante del 1-dic no entra; el 30-nov no entra entero (FIC-001 con número en la Heladera)', () => {
    expect(plan.envios.map(e => `${plan.lugares[e.l].nombre}|${e.f}`)).toEqual(['Heladera|2026-12-01', 'Estante|2026-12-07', 'Heladera|2026-12-07'])
    expect(resumen).toMatchObject({ conteos_completos: 3, conteos_parciales: 1, conteos_fecha_con_fuera: 2, fechas_con_fuera: 1 })
    expect(plan.envios[1].x).toEqual([[0, 3, 5, 7], [1, 0, 6, 7]])
  })
  it('repetible: dos corridas dan el mismo plan', () => {
    const otra = armarPlan('p-fic', cat(), leerConteosGerencia(libro({ Conteos: CONTEOS([]) }), cat(), 'arch-g'), m)
    expect(otra.plan.lugares).toEqual(plan.lugares)
    expect(JSON.stringify(armarPlan('p-fic', cat(), g, m).plan)).toBe(JSON.stringify(plan))
  })
})

describe('planilla vieja', () => {
  const bloque = (fecha: string, n1: number | null, n2: number | null) => ({ fecha, filas: [[`SEMANA X - FECHA ${fecha}`], ['PRODUCTO', 'CANTIDADES'],
    ['GRUPO', 'ESTANTE', 'HELADERA', 'TOTALES'], ['RON UNO ', n1, null, n1], ['COLA DOS', n2, 1, null], ['NO EXISTE', 7, null, 7]] })
  const hoja = (...bs: ReturnType<typeof bloque>[]) => {
    const filas: unknown[][] = [[], [], [], [], [], []]
    bs.forEach((b, k) => b.filas.forEach((f, i) => { f.forEach((v, j) => { filas[i][k * 5 + j] = v }) }))
    return filas
  }
  const wb = libro({
    'MARZO': hoja(bloque('2/3', 1, 2), bloque('9/3', 3, 4), bloque('16/4', 5, 6)),
    'MITAD DE MARZO': hoja(bloque('9/3', 3, 4), bloque('2/3', 9, 9)),
    'Proveedores': [['x']],
  })
  const v = leerPlanillaVieja(wb, cat(), 'arch-v', 2026)
  it('fecha del mes de la hoja; repetida igual una vez; repetida distinta ninguna', () => {
    expect([...new Set(v.obs.map(o => o.fecha))]).toEqual(['2026-03-09'])
    expect(v.omitidos).toMatchObject({ bloques_fecha_de_otro_mes: 1, bloques_repetidos_iguales: 1, bloques_fecha_repetida_distinta: 2, hojas_sin_mes: 1 })
    expect(v.omitidos.filas_con_numero_sin_producto).toBeGreaterThan(0)
    expect(mesDeHoja('ULTIMA SEP')).toBe(9)
  })
  it('la gerencia manda en una fecha que tiene', () => {
    const g = leerConteosGerencia(libro({ Conteos: CONTEOS([c('2026-03-09', 'Estante', 'FIC-001', 1)]) }), cat(), 'arch-g')
    const u = unirFuentes([g, v])
    expect(u.obs.every(o => o.archivo === 'arch-g')).toBe(true)
    expect(u.omitidos.fechas_ya_en_otra_fuente).toBe(1)
  })
})

describe('sugerencias para «Ubicar productos» (251)', () => {
  const m = mapearProductos(cat().productos, APP)
  const p = armarPropuestas('loc', cat(), m)
  it('cada «sin mapear» con parecido va en sus lugares de la planilla, con su parecido más alto y el origen del lugar de la 249', () => {
    expect(p).toMatchObject({ version: 1, local: 'loc', area: 'barra' })
    for (const x of p.propuestas) {
      const s = m.sinMapear.find(y => x.origen.startsWith(`arch-g|Productos|R${y.fila}|`))!
      expect(x.producto_id).toBe(s.parecidos[0].id)
      expect(x.lugar_origen).toBe(`arch-g|Productos|lugar|${x.origen.split('|')[3]}`)
      expect(x.nombre).toBe(s.nombre)
    }
    expect(p.propuestas.map(x => x.origen.split('|').slice(2, 4).join(' '))).toEqual(
      m.sinMapear.filter(s => s.parecidos.length && !['a1', 'a2'].includes(s.parecidos[0].id))
        .flatMap(s => cat().productos.find(c => c.id === s.id)!.lugares.map(l => `R${s.fila} ${l}`)))
    expect(p.propuestas.length).toBeGreaterThan(0)
  })
  it('no propone un parecido que ya quedó mapeado (ya lo ubicó la 249) ni otra área; repetible', () => {
    expect(p.propuestas.some(x => x.producto_id === 'a1' || x.producto_id === 'a2' || x.producto_id === 'ac')).toBe(false)
    expect(armarPropuestas('loc', cat(), m)).toEqual(p)
    expect(armarPropuestas('loc', { ...cat(), area: 'cocina' }, m).propuestas).toEqual([])
    // un «sin mapear» cuyo mejor parecido (a1) ya quedó mapeado a otra fila: no se propone; con otro parecido, sí
    const s3 = m.sinMapear.find(x => x.id === 'FIC-003')!
    const con = (id: string) => armarPropuestas('loc', cat(), { ...m, sinMapear: [{ ...s3, parecidos: [{ id, nombre: 'x', similitud: 0.9 }] }] }).propuestas
    expect(con('a1')).toEqual([])
    expect(con('a3').map(x => x.producto_id)).toEqual(['a3'])
  })
})
