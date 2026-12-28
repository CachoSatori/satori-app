// Recetario → «Para publicar» · lógica pura. Datos ficticios (forma de `recetario_propuestas` de la 292).
// Mordida: si `marcadaPorDefecto` deja entrar marcada una revisión con aviso, cae «una con aviso NO viene marcada».
import { describe, expect, it } from 'vitest'
import {
  avisoTexto, comparar, fraseDeshacer, fraseLote, marcadaPorDefecto, parsearDeshacer, parsearPropuestas,
  parsearResultadoLote, pideSacarDeUso, resultadoTexto, resumenCambios, esPublicable, estaMarcada,
  firmaLote, vistasDe, armarMarcas, conLoQueLleva, idSiguiente, llevaTexto, porToque, proximaTanda, sinMandarTexto, nombresTexto, trabaDeshacer, trabaPropia, type Eleccion,
} from './publicarLogica'

import { propuestaCruda } from './propuestasFicticias.testutil'

const lista = (props: unknown[]) => ({ local: 'santa-teresa', puede_publicar: true, propuestas: props, lotes: [] })

describe('parsear', () => {
  it('lee la forma de la 292 y descarta filas ilegibles', () => {
    const r = parsearPropuestas(lista([propuestaCruda(), { id: 'x', estado: 'rara' }]))!
    expect(r.propuestas).toHaveLength(1)
    const p = r.propuestas[0]
    expect(p).toMatchObject({ nombre: 'Plato A', aparato: 'Tablet de prueba', quien: 'Jefe Ficticio', ventaPct: 4.2, sinAntes: false })
    expect(p.rindeAntes).toBe(p.rindeAhora)
    expect(parsearPropuestas({})).toBeNull()
  })
  it('sin «antes» (preparación sin escribir) es ficha nueva', () => {
    const p = parsearPropuestas(lista([propuestaCruda({ antes: [] })]))!.propuestas[0]
    expect(p.sinAntes).toBe(true)
    expect(resumenCambios(p)).toBe('ficha nueva')
  })
})

describe('qué viene marcado (§2.2)', () => {
  const de = (over: Record<string, unknown>) => parsearPropuestas(lista([propuestaCruda(over)]))!.propuestas[0]
  it('una enviada sin avisos viene marcada', () => {
    expect(marcadaPorDefecto(de({}))).toBe(true)
  })
  it('una con aviso NO viene marcada (prueba que muerde)', () => {
    for (const a of [{ tipo: 'dudas', detalle: 1 }, { tipo: 'sub_sin_publicar', detalle: 'Preparación P' },
                     { tipo: 'cambio_grande', detalle: 'Ingrediente uno', antes: { cantidad: 120, unidad: 'g' }, ahora: { cantidad: 12, unidad: 'g' } },
                     { tipo: 'insumo_nuevo', detalle: 'Ingrediente nuevo' }, { tipo: 'cambio_en_drive' }]) {
      expect(marcadaPorDefecto(de({ avisos: [a] })), a.tipo).toBe(false)
    }
  })
  it('«No se hace más» y «Pasar al dueño» no se publican ni vienen marcadas; piden «Sacar de uso»', () => {
    for (const accion of ['no_se_hace_mas', 'pasar_al_dueno']) {
      const p = de({ accion, avisos: [] })
      expect(esPublicable(p)).toBe(false)
      expect(marcadaPorDefecto(p)).toBe(false)
      expect(pideSacarDeUso(p)).toBe(true)
    }
    expect(pideSacarDeUso(de({}))).toBe(false)
  })
  it('lo que no está enviado no viene marcado', () => {
    for (const estado of ['abierta', 'devuelta', 'publicada', 'descartada']) expect(marcadaPorDefecto(de({ estado }))).toBe(false)
  })
})

describe('comparar y resumir', () => {
  it('marca lo agregado, lo sacado y lo igual', () => {
    const p = parsearPropuestas(lista([propuestaCruda()]))!.propuestas[0]
    const f = comparar(p)
    expect(f.map(x => [x.nombre, x.cambio])).toEqual([['Ingrediente uno', 'igual'], ['Ingrediente dos', 'nueva'], ['Preparación R', 'sacada']])
    expect(resumenCambios(p)).toBe('2 cambios')
    const igual = parsearPropuestas(lista([propuestaCruda({ ahora: { lineas: propuestaCruda().antes, rinde: { cantidad: 1, unidad: 'porcion' } } })]))!.propuestas[0]
    expect(resumenCambios(igual)).toBe('igual a la ficha')
  })
})

describe('ingrediente repetido en la misma ficha', () => {
  const l = (cantidad: number) => ({ insumo_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', insumo: 'Ingrediente uno', cantidad, unidad: 'g' })
  const p = (antes: number[], ahora: number[]) => parsearPropuestas(lista([propuestaCruda({ antes: antes.map(l), ahora: { lineas: ahora.map(l), dudas: [] }, rinde_antes: null })]))!.propuestas[0]
  it('igual a la ficha: sin cambios, también si vienen en otro orden', () => {
    expect(resumenCambios(p([120, 10], [120, 10]))).toBe('igual a la ficha')
    expect(resumenCambios(p([120, 10], [10, 120]))).toBe('igual a la ficha')
  })
  it('sacar uno de los dos se ve; cambiar uno compara contra el suyo', () => {
    expect(comparar(p([120, 10], [120])).map(f => [f.antes, f.ahora, f.cambio])).toEqual([['120 g', '120 g', 'igual'], ['10 g', null, 'sacada']])
    expect(comparar(p([120, 10], [15, 120])).map(f => [f.antes, f.ahora, f.cambio])).toEqual([['10 g', '15 g', 'cambio'], ['120 g', '120 g', 'igual']])
  })
  it('las claves de fila son únicas (key de React)', () => {
    const f = comparar(p([120, 10, 5], [120, 10])).map(x => x.clave)
    expect(new Set(f).size).toBe(f.length)
    expect(f).toHaveLength(3)
  })
})

describe('lo que la persona marcó o desmarcó', () => {
  const de = (over: Record<string, unknown>) => parsearPropuestas(lista([propuestaCruda(over)]))!.propuestas[0]
  const V1 = '2026-12-21T16:12:00Z'
  it('desmarcada queda desmarcada, aunque la revisión cambie', () => {
    expect(estaMarcada(de({}), undefined)).toBe(true)
    expect(estaMarcada(de({}), { marca: false, version: V1 })).toBe(false)
    expect(estaMarcada(de({ actualizado_en: '2026-12-21T18:00:00Z' }), { marca: false, version: V1 })).toBe(false)
  })
  it('una con aviso marcada a mano vale solo para lo que se estaba viendo', () => {
    const avisos = [{ tipo: 'dudas', detalle: 1 }]
    expect(estaMarcada(de({ avisos }), { marca: true, version: V1 })).toBe(true)
    expect(estaMarcada(de({ avisos, actualizado_en: '2026-12-21T18:00:00Z' }), { marca: true, version: V1 })).toBe(false)
    expect(estaMarcada(de({ estado: 'devuelta' }), { marca: true, version: V1 })).toBe(false)
  })
})

describe('frase del lote', () => {
  const f = (...rs: string[]) => rs.map((resultado, i) => ({ propuesta: `p${i}`, resultado }))
  it('«ya_publicada» se cuenta aparte: no es «no se publicó»', () => {
    expect(fraseLote({ publicadas: 0, filas: f('ya_publicada', 'ya_publicada') })).toBe('2 ya estaban publicadas.')
    expect(fraseLote({ publicadas: 2, filas: f('publicada', 'sin_cambios', 'ya_publicada', 'error') }))
      .toBe('2 fichas publicadas; 1 ya estaba publicada; 1 no se publicó (abajo, por qué).')
    expect(fraseLote({ publicadas: 0, filas: f('error') })).toBe('0 fichas publicadas; 1 no se publicó (abajo, por qué).')
  })
})

describe('textos (nunca el error crudo)', () => {
  it('RC-11: explica por qué no se publicó lo que revisó quien publica', () => {
    const t = resultadoTexto('la_reviso_quien_publica')
    expect(t.ok).toBe(false)
    expect(t.texto).toMatch(/la revisaste vos/)
    expect(t.texto).not.toMatch(/la_reviso|P0|sqlstate/i)
  })
  it('299: si el jefe la reenvió, lo dice; el reintento de otra versión es otro lote', () => {
    expect(resultadoTexto('cambio_despues')).toEqual({ ok: false, texto: expect.stringMatching(/mandó de nuevo/) as string })
    const v = (f: string) => vistasDe([{ id: 'b', enviadoEn: f }, { id: 'a', enviadoEn: 'x' }], ['b', 'a', 'no-esta'])
    expect(v('1')).toEqual({ a: 'x', b: '1', 'no-esta': null })
    expect(firmaLote(v('1'), null, null)).toBe(firmaLote(v('1'), null, null))
    expect(firmaLote(v('1'), null, null)).not.toBe(firmaLote(v('2'), null, null))
  })
  it('un error desconocido no muestra el detalle de la base', () => {
    expect(resultadoTexto('error').texto).not.toMatch(/\d{5}|exception/i)
  })
  it('los avisos se leen en palabras', () => {
    expect(avisoTexto({ tipo: 'cambio_grande', detalle: 'Ingrediente uno', antes: { cantidad: 120, unidad: 'g' }, ahora: { cantidad: 12, unidad: 'g' } }))
      .toMatch(/pasó de 120 g a 12 g/)
    expect(avisoTexto({ tipo: 'dudas', detalle: 1 })).toBe('Quedó 1 duda sin responder.')
  })
  it('lote y deshacer', () => {
    const r = parsearResultadoLote({ lote: 'l-1', publicadas: 7, repetido: false,
      filas: [...Array.from({ length: 7 }, (_, i) => ({ propuesta: `p${i}`, resultado: 'publicada' })), { propuesta: 'p7', resultado: 'la_reviso_quien_publica' }] })!
    expect(fraseLote(r)).toBe('7 fichas publicadas; 1 no se publicó (abajo, por qué).')
    expect(fraseLote({ publicadas: 8, filas: r.filas.map(f => ({ ...f, resultado: 'publicada' })) })).toBe('8 fichas publicadas.')
    expect(fraseDeshacer(parsearDeshacer({ deshechos: 8, cambiados_despues: 0 })!)).toBe('8 fichas volvieron a «Para publicar».')
    expect(fraseDeshacer(parsearDeshacer({ deshechos: 5, cambiados_despues: 3 })!)).toBe('5 fichas volvieron a «Para publicar»; 3 se cambiaron después y quedaron como están.')
    expect(fraseDeshacer(parsearDeshacer({ deshechos: 0, cambiados_despues: 0, ya_deshecho: true })!)).toBe('Ese lote ya estaba deshecho.')
  })
})

describe('el plato junto con sus preparaciones, en el mismo lote', () => {
  /** Ficha `r` (revisión `p-r`) que lleva las preparaciones `subs`, todavía sin publicar. */
  const f = (r: string, subs: string[] = [], over: Record<string, unknown> = {}, otros: object[] = []) => propuestaCruda({
    id: `p-${r}`, receta: { id: r, nombre: r, area: 'cocina', tipo: subs.length ? 'plato' : 'preparacion' },
    ahora: { lineas: [...subs.map((s, orden) => ({ orden, subreceta_id: s, subreceta: s, sub_publicada: false, cantidad: 1, unidad: 'g' })),
      { orden: 9, insumo_id: 'i-1', insumo: 'Ingrediente uno', cantidad: 1, unidad: 'g' }], dudas: [] },
    avisos: [...subs.map(s => ({ tipo: 'sub_sin_publicar', detalle: s })), ...otros], ...over })
  const ps = (...x: unknown[]) => parsearPropuestas(lista(x))!.propuestas
  const nada = new Map<string, Eleccion>()
  const tocar = (l: ReturnType<typeof ps>, e: ReadonlyMap<string, Eleccion>, i: number, marca: boolean) => new Map(e).set(l[i].id, { marca, version: l[i].actualizadoEn })
  const ids = (l: ReturnType<typeof ps>, e: ReadonlyMap<string, Eleccion> = nada) => [...armarMarcas(l, e).ids].sort()

  it('viene marcado si todas van; en cadena y en cualquier orden de la lista', () => {
    expect(ids(ps(f('plato', ['salsa']), f('salsa', ['base']), f('base')))).toEqual(['p-base', 'p-plato', 'p-salsa'])
    expect(ids(ps(f('base'), f('salsa', ['base']), f('plato', ['salsa', 'base'])))).toEqual(['p-base', 'p-plato', 'p-salsa'])
  })
  it('no viene marcado si una no está en la lista, tiene otro aviso, no se publica, o el plato tiene otro aviso', () => {
    expect(ids(ps(f('plato', ['salsa'])))).toEqual([])
    expect(ids(ps(f('plato', ['salsa', 'otra']), f('salsa')))).toEqual(['p-salsa'])
    expect(ids(ps(f('plato', ['salsa']), f('salsa', [], {}, [{ tipo: 'dudas', detalle: 1 }])))).toEqual([])
    expect(ids(ps(f('plato', ['salsa']), f('salsa', [], { accion: 'pasar_al_dueno' })))).toEqual([])
    expect(ids(ps(f('plato', ['salsa'], {}, [{ tipo: 'dudas', detalle: 1 }]), f('salsa')))).toEqual(['p-salsa'])
  })
  it('dos preparaciones que se llevan entre sí no se marcan solas (ni cuelgan)', () => {
    expect(ids(ps(f('plato', ['a']), f('a', ['b']), f('b', ['a'])))).toEqual([])
  })
  it('al desmarcar una, cae toda la cadena, también lo marcado a mano: un plato no va incompleto; al volver a marcarla, vuelve', () => {
    const l = ps(f('plato', ['salsa'], {}, [{ tipo: 'dudas', detalle: 1 }]), f('salsa', ['base']), f('base'), f('suelta'))
    const aMano = tocar(l, nada, 0, true)
    expect(ids(l, nada)).toHaveLength(3)
    expect(ids(l, aMano)).toHaveLength(4)
    const sin = tocar(l, aMano, 2, false)
    expect(ids(l, sin)).toEqual(['p-suelta'])
    expect(ids(l, tocar(l, sin, 0, true))).toEqual(['p-suelta'])
    expect(ids(l, tocar(l, sin, 2, true))).toHaveLength(4)
  })
  it('el plato que se desmarcó a mano no vuelve a marcarse solo', () => {
    const l = ps(f('plato', ['salsa']), f('salsa'))
    expect(ids(l, tocar(l, nada, 0, false))).toEqual(['p-salsa'])
  })
  it('en palabras: se publica en este lote · no está marcada · el jefe todavía no la mandó', () => {
    const l = ps(f('plato', ['salsa', 'lejos']), f('salsa'), f('otro', ['salsa']))
    const txt = (e: ReadonlyMap<string, Eleccion>, id: string) => llevaTexto(armarMarcas(l, e).lleva.get(id))
    expect(txt(nada, 'p-otro')).toBe('Lleva «salsa»: se publica antes, en este mismo toque')
    expect(txt(nada, 'p-plato')).toBe('Lleva «lejos», que el jefe todavía no mandó')
    expect(txt(tocar(l, nada, 1, false), 'p-otro')).toBe('Lleva «salsa», que no está marcada')
    expect(txt(nada, 'p-salsa')).toBe('')
  })
  it('el orden: cada una sale recién cuando la base dice que está publicado todo lo que lleva', () => {
    const ids4 = ['p-plato', 'p-salsa', 'p-base', 'p-suelta']
    expect(proximaTanda(ids4, ps(f('plato', ['salsa', 'base']), f('salsa', ['base']), f('base'), f('suelta')))).toEqual(['p-base', 'p-suelta'])
    expect(proximaTanda(ids4.slice(0, 2), ps(f('plato', ['salsa']), f('salsa')))).toEqual(['p-salsa'])
    expect(proximaTanda(['p-plato'], ps(f('plato')))).toEqual(['p-plato'])
    expect(proximaTanda(['p-plato'], ps(f('plato', ['base'])))).toEqual([])   // le falta una: no sale
    expect(proximaTanda(['p-plato'], [])).toEqual([])                          // no está en lo leído: no se sabe, no sale
    expect(proximaTanda(['p-plato'], ps(f('plato', ['base'], { estado: 'publicada' })))).toEqual(['p-plato'])   // la base contesta «ya_publicada»
    const l = ps(f('plato', ['salsa', 'base']))[0]
    expect(sinMandarTexto(l, new Set(['base']))).toBe('no se publicó porque lleva «base», que no entró y «salsa», que no está publicada. Sigue en la lista.')
    expect(sinMandarTexto(undefined, new Set())).toMatch(/No se pudo leer si está completa/)
  })
  it('nunca «completa» por defecto: sin saber si la preparación está publicada, qué lleva un renglón o la lista entera, no va', () => {
    const con = (linea: unknown) => ps(f('plato', [], { ahora: { lineas: linea, dudas: [] } }))
    const sub = { subreceta_id: 's', subreceta: 'Salsa', cantidad: 1, unidad: 'g' }
    for (const mal of [[sub], [{ ...sub, sub_publicada: null }], [{ cantidad: 1, unidad: 'g' }], null, 'x']) {
      const l = con(mal)
      expect(trabaPropia(l[0]), JSON.stringify(mal)).toBe('ilegible')
      expect(ids(l)).toEqual([])
      expect(ids(l, tocar(l, nada, 0, true))).toEqual([])
      expect(proximaTanda(['p-plato'], l)).toEqual([])
    }
    expect(ids(con([{ ...sub, sub_publicada: true }]))).toEqual(['p-plato'])
  })
  it('lo que la base ya exige: sin ingredientes o preparación sin rinde no va; reventa y «se compra hecha», igual que antes', () => {
    expect(trabaPropia(ps(f('x', [], { ahora: { lineas: [], dudas: [] } }))[0])).toBe('sin_ingredientes')
    expect(trabaPropia(ps(f('x', [], { rinde_antes: null }))[0])).toBe('sin_rinde')
    const rec = (tipo: string) => ({ id: 'x', nombre: 'x', area: 'barra', tipo })
    expect(ids(ps(f('x', [], { receta: rec('reventa'), rinde_antes: null })))).toEqual(['p-x'])
    expect(ids(ps(f('x', [], { accion: 'se_compra_hecha' })))).toEqual(['p-x'])
  })
  it('un lote se reconoce por los nombres de sus fichas', () => {
    expect(nombresTexto(['A', 'B'])).toBe('A, B')
    expect(nombresTexto(['A', 'B', 'C', 'D', 'E'])).toBe('A, B, C y 2 más')
  })
  it('deshacer: no deja publicado un incompleto, ni vuelve a uno de antes; lo que ya estaba incompleto no lo frena', () => {
    const T = ['2026-12-21T10:00:00Z', '2026-12-21T11:00:00Z', '2026-12-21T12:00:00Z']
    const pub = (r: string, t: number, subs: string[] = [], over = {}) => f(r, subs, { id: `p-${r}-${t}`, estado: 'publicada', actualizado_en: T[t], requiere_tipo_cambio: true, ...over })
    const listas = (cant: number[], ...x: unknown[]) => parsearPropuestas({ ...lista(x), lotes: cant.map((publicadas, i) => ({ id: `L${i}`, hecho_en: T[i], yo: true, publicadas })) })!
    const publicada = (s: string) => ({ ahora: { lineas: [{ subreceta_id: s, subreceta: s, sub_publicada: true, cantidad: 1, unidad: 'g' }], dudas: [] } })
    // la salsa entró en un lote y el plato en otro
    const dos = listas([1, 1], pub('salsa', 0), pub('plato', 1, [], publicada('salsa')))
    expect(trabaDeshacer(dos, ['L0'])).toMatchObject({ receta: 'plato', texto: expect.stringMatching(/«plato» está publicada y lleva «salsa»/) as string })
    expect(trabaDeshacer(dos, ['L1'])).toBeNull()
    expect(trabaDeshacer(dos, ['L1', 'L0'])).toBeNull()
    // reenviada igual («sin_cambios»): las dos revisiones son la misma versión. Frena por el plato y manda al lote del plato (L1),
    // no al de la revisión repetida: deshacer ese antes deja trabado a L0 (23505)
    const plato1 = pub('plato', 1, [], publicada('salsa'))
    const igual = listas([1, 1, 1], pub('salsa', 0), plato1, pub('salsa', 2))
    for (const l of ['L0', 'L2']) expect(trabaDeshacer(igual, [l]), l).toMatchObject({ receta: 'plato', texto: expect.stringMatching(/^No se puede deshacer: «plato» está publicada y lleva «salsa»\. Deshacé primero el lote del 21-dic.*5:00.*\(«plato»\)\.$/) as string })
    expect(trabaDeshacer(igual, ['L1'])).toBeNull()
    // sin ningún plato publicado que la lleve, se deshace, aunque se haya republicado
    expect(trabaDeshacer(listas([1, 0, 1], pub('salsa', 0), pub('salsa', 2)), ['L0'])).toBeNull()
    expect(trabaDeshacer(listas([1, 0, 1], pub('salsa', 0), f('plato', ['salsa']), pub('salsa', 2)), ['L0'])).toBeNull()
    // el plato también se republicó igual: manda a la primera vez; ya retirado, no frena aunque su otra revisión diga «publicada»
    const platoDos = (vale: boolean) => listas([1, 1, 1], pub('salsa', 0), ...(vale ? [plato1] : []), pub('plato', 2, [], { ...publicada('salsa'), requiere_tipo_cambio: vale }))
    expect(trabaDeshacer(platoDos(true), ['L0'])!.texto).toMatch(/el lote del 21-dic.*5:00/)
    expect(trabaDeshacer({ ...platoDos(false), lotes: platoDos(false).lotes.filter(l => l.id !== 'L1') }, ['L0'])).toBeNull()
    // otra versión: la corrección se deshace (vuelve la de antes); la primera sigue frenada por el plato
    const otraVersion = listas([1, 1, 1], pub('salsa', 0), plato1, pub('salsa', 2, [], { ahora: { lineas: [{ insumo_id: 'i-1', insumo: 'Ingrediente uno', cantidad: 2, unidad: 'g' }], dudas: [] } }))
    expect(trabaDeshacer(otraVersion, ['L2'])).toBeNull()
    expect(trabaDeshacer(otraVersion, ['L0'])).toMatchObject({ receta: 'plato' })
    // el ingrediente que la primera vez era nuevo y después ya estaba en el glosario: es la misma versión
    const li = (x: object) => ({ ahora: { lineas: [{ insumo: 'Ajo', cantidad: 1, unidad: 'g', ...x }], dudas: [] } })
    expect(trabaDeshacer(listas([1, 1, 1], pub('salsa', 0, [], li({ insumo_nuevo: true })), plato1, pub('salsa', 2, [], li({ insumo_id: 'i-9' }))), ['L2'])).toMatchObject({ receta: 'plato' })
    // el lote del plato ya no está (más de 30 días): no manda a deshacer algo que no se ve
    expect(trabaDeshacer({ ...dos, lotes: dos.lotes.slice(0, 1) }, ['L0'])!.texto).toMatch(/ese lote ya no se puede deshacer/)
    // volvería a valer el plato de antes, incompleto
    expect(trabaDeshacer(listas([1, 1], pub('plato', 0, ['salsa']), pub('plato', 1)), ['L1'])).toMatchObject({ receta: 'salsa' })
    // también si la nueva se republicó igual: se va con el lote y vuelve la de antes
    expect(trabaDeshacer(listas([1, 1, 1], pub('plato', 0, ['salsa']), pub('plato', 1), pub('plato', 2)), ['L1'])).toMatchObject({ receta: 'salsa' })
    expect(trabaDeshacer(listas([1, 1], pub('plato', 0), pub('plato', 1)), ['L1'])).toBeNull()
    // otro que ya estaba incompleto no se toca ni frena
    expect(trabaDeshacer(listas([1, 1], pub('otro', 0, ['lejos']), pub('plato', 1)), ['L1'])).toBeNull()
    // no se sabe qué fichas son del lote
    expect(trabaDeshacer(listas([2], pub('plato', 0)), ['L0'])).toMatchObject({ receta: null, texto: expect.stringMatching(/No se pudo leer/) as string })
    // ya no está en la lista: contesta la base
    expect(trabaDeshacer(listas([]), ['L0'])).toBeNull()
  })
  it('desde la tarjeta: el plato con todo lo que lleva, en cadena', () => {
    const l = ps(f('plato', ['salsa']), f('salsa', ['base']), f('base', ['salsa']), f('suelta'))
    expect(conLoQueLleva(l, l[0]).map(p => p.recetaId)).toEqual(['plato', 'salsa', 'base'])
  })
  it('los pedidos de un toque comparten id y se agrupan, el último primero; los de otro toque no se mezclan', () => {
    const a = 'a0000000-0000-4000-a000-0000000000ff', b = idSiguiente(a)
    expect(b).toBe('a0000000-0000-4000-a000-000000000000')
    const l = (id: string, hechoEn: string) => ({ id, hechoEn, yo: true, publicadas: 1 })
    expect(porToque([l('viejo', '1'), l(a, '2'), l(b, '3'), l('b0000000-0000-4000-a000-0000000000ff', '4')]).map(g => g.map(x => x.id)))
      .toEqual([['viejo'], [b, a], ['b0000000-0000-4000-a000-0000000000ff']])
  })
})
