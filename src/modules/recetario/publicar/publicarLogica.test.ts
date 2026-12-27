// Recetario → «Para publicar» · lógica pura. Datos ficticios (forma de `recetario_propuestas` de la 292).
// Mordida: si `marcadaPorDefecto` deja entrar marcada una revisión con aviso, cae «una con aviso NO viene marcada».
import { describe, expect, it } from 'vitest'
import {
  avisoTexto, comparar, fraseDeshacer, fraseLote, marcadaPorDefecto, parsearDeshacer, parsearPropuestas,
  parsearResultadoLote, pideSacarDeUso, resultadoTexto, resumenCambios, esPublicable, estaMarcada,
  firmaLote, vistasDe,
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

describe('publicar un combo (312): el motivo se entiende y se puede reintentar', () => {
  const fila = (resultado: string, detalle: string | null) => parsearResultadoLote({ lote: 'l1', publicadas: 0, filas: [{ propuesta: 'p1', resultado, detalle }] })!.filas[0]
  it('dos personas a la vez: «tocá Publicar de nuevo»', () => {
    const f = fila('ocupado', '40P01: deadlock detected')
    expect(resultadoTexto(f.resultado, f.detalle)).toEqual({ ok: false, texto: expect.stringMatching(/al mismo tiempo.*de nuevo/) })
  })
  it('un motivo de la base escrito para leer se muestra; uno crudo, no', () => {
    const a = fila('error', '22023: Sub-recetas: ciclo (máximo 4 niveles, sin ciclos)')
    expect(resultadoTexto(a.resultado, a.detalle).texto).toBe('No se publicó: Sub-recetas: ciclo (máximo 4 niveles, sin ciclos)')
    // 321: la frase entera, sin el envoltorio de la 246 (guardar la manda con el paréntesis; publicar, sin él)
    const frase = 'desde el 10/01/2027, la ficha «Ficha B» terminaría adentro de sí misma: «Ficha B» → «Ficha A» → «Ficha B»'
    for (const d of [frase, `Sub-recetas: ${frase}`, `Sub-recetas: ${frase} (máximo 4 niveles, sin ciclos)`]) {
      const c = fila('error', `22023: ${d}`)
      expect(resultadoTexto(c.resultado, c.detalle).texto).toBe(`No se publicó: ${frase}`)
    }
    const b = fila('error', '23505: duplicate key value')
    expect(b.detalle).toBeUndefined()
    expect(resultadoTexto(b.resultado, b.detalle).texto).not.toMatch(/duplicate/)
  })
})
