// 339 · qué toca hoy: qué fecha vale, qué entra en la cuenta y qué nunca falta. Datos ficticios.
// `muestras339.json`: lo que contestó de verdad la base (Postgres local con la 338 y la 339) a la tablet y al jefe en el mismo momento; se rehace con
// `scripts/sql/339_pruebas.py --muestras`. La cuenta de la tablet tiene que dar lo mismo que el cierre.
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { guardarCatalogo, leerCatalogo } from './almacenAparato'
import { parsearVer, pendientesDe, textosNoTocaba } from './cierreLogica'
import { armarCierre, armarEnvio, conProductoAgregado, contadosDe, fechaLarga, lugarACiegas, NO_HAY, parsearCatalogo, sinResponder, VACIO, valoresIniciales, type CatalogoConteo, type ProductoConteo } from './conteoLogica'
import { fechaVigente, gruposDe, parsearNoTocan, textoOtroDia, textoTitulo, totalDe } from './tocaLogica'

const M = '2027-02-01'
const prod = (id: string, orden: number) => ({ id, nombre: `Prod ${id}`, unidad: 'ud', orden })
const crudo = (extra: Record<string, unknown> = {}) => ({
  local: 'l', area: 'cocina', hoy: '2027-01-04', fecha_conteo: '2027-01-04', abierta: true, acepta_no_esta: true, empleados: [],
  no_tocan: [{ fecha: '2027-01-04', productos: [{ id: 'm', nunca: false, proxima: M }, { id: 'n', nunca: true, proxima: null }] }, { fecha: '2027-01-11', productos: [{ id: 'm', nunca: false, proxima: M }] }],
  lugares: [{ id: 'A', nombre: 'Mesada', orden: 1, envio: null, productos: [prod('p', 1), prod('m', 2), prod('n', 3), prod('q', 4)] }], ...extra })
const cat = (extra?: Record<string, unknown>, hoy?: string): CatalogoConteo => parsearCatalogo(crudo(extra), hoy)!
const num = (n: number) => ({ ...VACIO, cantidad: n })

describe('la tablet cuenta lo mismo que el cierre (respuestas reales de la base)', () => {
  const muestras = JSON.parse(fs.readFileSync(path.join(__dirname, 'muestras339.json'), 'utf8')) as { caso: string; lista: Record<string, unknown>; cierre: unknown }[]
  it('hay de lunes, de día 1, con reconteo, sin reglas y con la regla cambiada ese día', () => { expect(muestras.map(m => m.caso)).toHaveLength(13) })
  it.each(muestras.map(m => [m.caso, m] as const))('%s', (_caso, m) => {
    const c = parsearCatalogo(m.lista)!, r = parsearVer(m.cierre).resumen
    const cuentas = c.lugares.map(l => { const v = valoresIniciales(l, null); return { l, v, total: totalDe(l, v), contados: contadosDe(l, v), libre: totalDe(l, v) === 0 && !l.envio } })
    expect(cuentas.filter(x => x.libre).map(x => x.l.nombre)).toEqual(r.noTocaba?.lugares ?? [])
    const van = cuentas.filter(x => !x.libre)
    expect(van.map(x => x.l.id)).toEqual(r.lugares.map(l => l.id))
    for (const x of van) {
      const b = r.lugares.find(l => l.id === x.l.id)!
      // lo que «no está acá» y toca, la tablet lo cuenta como respondido (302) y el cierre lo saca del total: la diferencia es esa, en los dos números
      const no = b.salen.filter(n => !b.salenSinFaltar?.includes(n)).length, quedan = x.l.productos.filter(p => !p.no_toca && x.v[p.id]?.no_esta && b.quedan.some(q => q.nombre === p.nombre)).length
      expect({ total: x.total, contados: x.contados }, x.l.nombre).toEqual({ total: b.total + (['listo', 'a_medias'].includes(b.estado) ? no : 0), contados: b.contados + no + quedan })
      if (!x.l.envio?.pedido) expect(sinResponder(x.l, x.v).map(p => p.nombre)).toEqual(b.faltan.filter(n => !b.quedan.some(q => q.nombre === n)))
    }
  })
})

describe('qué fecha vale', () => {
  const f = [{ fecha: '2027-05-31', productos: [] }, { fecha: '2027-06-01', productos: [] }]
  it.each([['2027-05-31', '2027-05-31'], ['2027-06-01', '2027-06-01'], ['2027-06-02', '2027-06-01'], ['2027-06-03', null]])('hoy %s: %s', (hoy, vale) => { expect(fechaVigente(f, '2027-05-31', hoy)).toBe(vale) })
  it('si la base mandó una sola, vale esa; si no mandó la del conteo, no se sabe', () => {
    expect(fechaVigente(f.slice(0, 1), '2027-05-31', '2027-06-01')).toBe('2027-05-31')
    expect(fechaVigente(f.slice(1), '2027-05-31', '2027-05-31')).toBeNull()
  })
  it('con señal manda la fecha de la base, aunque el reloj de la tablet esté mal', () => { expect(cat().fecha_que_toca).toBe('2027-01-04') })
})

describe('la lista guardada, sin señal', () => {
  beforeEach(() => { const m = new Map<string, string>(); vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) }, removeItem: (k: string) => { m.delete(k) } }); vi.useFakeTimers({ toFake: ['Date'] }) })
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })
  const lunes31 = { hoy: '2027-05-31', fecha_conteo: '2027-05-31', no_tocan: [
    { fecha: '2027-05-31', productos: [{ id: 'm', nunca: false, proxima: '2027-06-01' }, { id: 'n', nunca: true, proxima: null }] }, { fecha: '2027-06-01', productos: [{ id: 'n', nunca: true, proxima: null }] }] }
  const faltanA = (iso: string) => { vi.setSystemTime(new Date(iso)); const c = leerCatalogo('aparato', 'l', 'cocina')!; return `${c.fecha_que_toca ?? 'todo'}: ${sinResponder(c.lugares[0], {}).map(p => p.id).join('')}` }
  it('del lunes 31 al día 1 cambia sola a la medianoche de Costa Rica, no a la de UTC, y pide los de una vez al mes', () => {
    guardarCatalogo('aparato', cat(lunes31))
    expect(faltanA('2027-06-01T05:30:00Z')).toBe('2027-05-31: pq')      // lunes 31, 23:30 en Costa Rica
    expect(faltanA('2027-06-01T06:00:00Z')).toBe('2027-06-01: pmq')     // martes 1, 00:00
    expect(faltanA('2027-06-10T12:00:00Z')).toBe('todo: pmnq')          // más allá de lo que dijo la base: se pide todo, como siempre
    expect(faltanA('2027-05-01T12:00:00Z')).toBe('2027-05-31: pq')      // reloj atrasado: no vuelve atrás
  })
  it('guardar y leer no cambia nada, y la marca no se cree de lo guardado', () => {
    vi.setSystemTime(new Date('2027-01-04T14:00:00Z')); guardarCatalogo('aparato', cat()); expect(leerCatalogo('aparato', 'l', 'cocina')).toEqual(cat())
    guardarCatalogo('aparato', { ...cat(), no_tocan: undefined }); expect(sinResponder(leerCatalogo('aparato', 'l', 'cocina')!.lugares[0], {})).toHaveLength(4)
  })
})

describe('sin reglas (o con una base sin la 339): lo de siempre', () => {
  it('la lista leída no trae nada nuevo', () => {
    const c = cat({ no_tocan: undefined })
    expect(Object.keys(c)).toEqual(['local', 'area', 'hoy', 'fecha_conteo', 'abierta', 'acepta_no_esta', 'empleados', 'lugares'])
    expect(c.lugares[0].productos).toEqual(crudo().lugares[0].productos)
    expect([totalDe(c.lugares[0], {}), sinResponder(c.lugares[0], {}).length]).toEqual([4, 4])
  })
  it.each([[null], ['x'], [[]], [[{ fecha: 'mañana', productos: [{ id: 'm' }] }]], [{ m: true }]])('una clave ilegible (%j) no esconde nada', x => {
    expect(parsearNoTocan(x)).toBeUndefined(); expect(sinResponder(cat({ no_tocan: x }).lugares[0], {})).toHaveLength(4)
  })
})

describe('qué se cuenta, qué falta y qué se manda', () => {
  const l = cat().lugares[0]
  it('faltan solo los que tocan; lo de otro día y lo que no se cuenta, no', () => { expect(sinResponder(l, { p: num(1) }).map(p => p.id)).toEqual(['q']); expect(totalDe(l, {})).toBe(2) })
  it('un número de otro día suma; el de uno que no se cuenta, no; un «no está» de otro día, tampoco', () => {
    expect([totalDe(l, { m: num(0) }), contadosDe(l, { m: num(0) })]).toEqual([3, 1])
    expect([totalDe(l, { n: num(5) }), contadosDe(l, { n: num(5) })]).toEqual([2, 0])
    expect([totalDe(l, { m: { ...VACIO, no_esta: true } }), contadosDe(l, { m: { ...VACIO, no_esta: true } })]).toEqual([2, 0])
  })
  it('lo que no toca nunca se manda como 0: ni en «completo», ni al terminar, ni a medias', () => {
    const base = { id: 'x', lugar: l, empleado_id: 'e', enviado_en: 'y' }, valores = { p: num(1), q: NO_HAY }
    const c = armarEnvio({ ...base, tipo: 'completo', valores }), t = armarCierre({ ...base, valores })
    for (const r of [c, t]) expect(r.ok && r.envio?.lineas.map(x => [x.producto_id, x.cantidad])).toEqual([['p', 1], ['q', 0]])
    const conM = armarCierre({ ...base, valores: { ...valores, m: num(3), n: num(2) } }); expect(conM.ok && conM.envio?.lineas.map(x => x.producto_id)).toEqual(['p', 'm', 'n', 'q'])   // lo tecleado sí sale
  })
  it('un reconteo pide lo pedido, toque o no; el total no dice si había número', () => {
    expect(lugarACiegas(l, { pedido: 'r', productos: ['m', 'n'] }).productos.some(p => p.no_toca)).toBe(false)
    const ped = { ...l, envio: { tipo: 'parcial', aprobado: false, reconteo: true, reconteo_motivo: '', pedido: { id: 'r', motivo: '', productos: ['m', 'n'], contados: 0, tapados: ['m', 'n'] } } }
    expect(totalDe(ped, {})).toBe(3)
  })
  it('un producto agregado en el momento toma su marca de la misma lista', () => {
    const c = cat({ lugares: [{ id: 'A', nombre: 'Mesada', orden: 1, envio: null, productos: [prod('p', 1)] }] }), agregar = (id: string) => conProductoAgregado(c, 'A', prod(id, 9) as ProductoConteo).lugares[0]
    expect([totalDe(agregar('m'), {}), totalDe(agregar('z'), {})]).toEqual([1, 2])
  })
  it('los grupos, en el orden de siempre; lo que ya no se cuenta y tiene número queda a la vista', () => {
    const ids = (x: ProductoConteo[]) => x.map(p => p.id).join(''), g = gruposDe(l, id => id === 'n'), h = gruposDe(l, () => false)
    expect([ids(g.tocan), ids(g.otroDia), ids(g.sobran), ids(g.nunca)]).toEqual(['pq', 'm', 'n', '']); expect([ids(h.sobran), ids(h.nunca)]).toEqual(['', 'n'])
  })
})

describe('textos', () => {
  const x = (proxima: string | null) => ({ ...prod('a', 1), no_toca: { nunca: false, proxima } })
  it('hoy no se cuentan', () => {
    expect(textoOtroDia([x(M), x(M)], fechaLarga)).toBe('Hoy no se cuentan 2: tocan el lunes 1 de febrero')
    expect(textoOtroDia([x(M)], fechaLarga)).toBe('Hoy no se cuenta 1: toca el lunes 1 de febrero')
    expect(textoOtroDia([x(M), x('2027-01-18'), x(M)], fechaLarga)).toBe('Hoy no se cuentan 3: 1 toca el lunes 18 de enero y 2 tocan el lunes 1 de febrero')
    expect(textoOtroDia([x(null)], fechaLarga)).toBe('Hoy no se cuenta 1')
  })
  it('el título', () => { expect([textoTitulo('2027-01-04', 63), textoTitulo('2027-02-01', 66), textoTitulo('2027-01-04', 1)]).toEqual(['Conteo del lunes · 63 productos', 'Conteo de fin de mes · 66 productos', 'Conteo del lunes · 1 producto']) })
  it('el cierre dice lo que no tocaba, y un «no está acá» que no tocaba no falta', () => {
    const v = parsearVer({ resumen: { total: 1, no_tocaban: 2, proximo_mensual: M, lugares_no_tocan: ['Bodega', 'Cava'], lugares: [{ id: 'A', nombre: 'Mesada', estado: 'sin_contar', total: 1, faltan: ['Prod p'], salen: [{ nombre: 'Prod m', no_tocaba: true }, { nombre: 'Prod q' }] }] } }).resumen
    expect(textosNoTocaba(v)).toEqual(['2 productos no tocaban y no faltan: se cuentan el lunes 1 de febrero.', 'No había nada que contar en Bodega y Cava.'])
    expect(pendientesDe(v.lugares[0])).toEqual(['Prod p', 'Prod q (dijeron que no está acá)'])
    expect(textosNoTocaba(parsearVer({ resumen: {} }).resumen)).toEqual([]); expect(parsearVer({ resumen: {} }).resumen).not.toHaveProperty('noTocaba')
  })
})
