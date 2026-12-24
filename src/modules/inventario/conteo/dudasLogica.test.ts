// 314 · textos exactos de la spec §3.1 y lista blanca del parser. Datos ficticios.
import { describe, expect, it } from 'vitest'
import { CAUSAS, TEXTO_CAUSA, diaCorto, parsearDudas, parsearDudasGerencia, textoCeros, textoDuda, textoEstadoDuda, textoSerie, textoSinContestar, tituloBloque, tituloDuda, type Duda, type DudaGerencia } from './dudasLogica'

const cruda = { id: 'd1', clase: 'subio', huella: 'h', producto_id: 'p', nombre: 'Cerveza B', unidad: 'botella', lugar_id: null, lugar: null, en_lugar: null, habia: 43, entro: 0, quedo: 65,
  serie: [['2026-12-01', 57], ['2026-12-07', 44], ['2026-12-14', 43]], lugares: ['L1'], compra_antes: null, causa: null, cantidad: null, otro_producto: null, contesto: null, contestada_en: null }
const leer = (x: object) => parsearDudas({ disponible: true, fecha: '2026-12-21', anterior: '2026-12-14', ceros: 0, dudas: [{ ...cruda, ...x }] })
const texto = (x: object, hoy = '2026-12-21') => { const v = leer(x); return textoDuda(v.dudas[0], v, hoy) }

describe('textos exactos', () => {
  it('subió', () => {
    expect(texto({})).toBe('Pasó de 43 a 65 botellas. No encontramos compras entre el lun 14 y hoy.')
    expect(textoSerie(leer({}).dudas[0], '2026-12-21', '2026-12-21')).toBe('Últimos conteos: 57 · 44 · 43 · hoy 65')
    expect(tituloDuda(leer({}).dudas[0])).toBe('subió')
  })
  it('subió, con una compra de antes (C2)', () => {
    expect(texto({ habia: 5, quedo: 9, unidad: 'ud', compra_antes: { cantidad: 6, fecha: '2026-12-02' } })).toBe('Pasó de 5 a 9. Hay una compra de 6 del mié 2, anterior al conteo pasado. ¿Llegó después?')
  })
  it('subió, y lo comprado no alcanza: no dice que no hubo compras', () => {
    expect(texto({ entro: 4 })).toBe('Pasó de 43 a 65 botellas. Encontramos compras por 4 entre el lun 14 y hoy.')
  })
  it('bajó', () => {
    expect(texto({ clase: 'bajo', habia: 22, quedo: 2 })).toBe('Pasó de 22 a 2 botellas y no hubo compras.')
    expect(texto({ clase: 'bajo', habia: 4, quedo: 1 })).toBe('Pasó de 4 a 1 botella y no hubo compras.')
  })
  it('lugar sin número', () => {
    const x = { clase: 'lugar_sin_numero', lugar: 'Heladera', lugar_id: 'L1', habia: 4, quedo: null, serie: null }
    expect(texto(x)).toBe('El lun 14 había 4 acá. Hoy este lugar no tiene número.')
    expect(texto({ ...x, habia: 1450, unidad: 'g' })).toBe('El lun 14 había 1450 g acá. Hoy este lugar no tiene número.')
    expect(tituloDuda(leer(x).dudas[0])).toBe('Heladera')
  })
  it('título, ceros y al cerrar', () => {
    expect(tituloBloque(5)).toBe('Para mirar antes de cerrar · 5')
    expect(textoCeros(30)).toBe('30 productos que la vez pasada estaban en cero siguen sin número.')
    expect(textoSinContestar(3)).toBe('Quedan 3 sin contestar. Se cierra igual y te quedan en Pendientes del jefe.')
  })
  it('si se cierra otro día no dice «hoy»; de otro mes, dice el mes', () => {
    expect(texto({}, '2026-12-22')).toBe('Pasó de 43 a 65 botellas. No encontramos compras entre el lun 14 y el lun 21.')
    expect(diaCorto('2026-12-28', '2027-01-04')).toBe('lun 28-dic')
  })
  it('las respuestas, en su orden: si bajó, las dos primeras cambian', () => {
    expect(CAUSAS.subio.map(c => TEXTO_CAUSA[c])).toEqual(['Llegó mercadería', 'El número de antes estaba mal', 'Es otro producto', 'Se cuenta en otra unidad', 'No sé'])
    expect(CAUSAS.bajo.slice(0, 2).map(c => TEXTO_CAUSA[c])).toEqual(['Se usó o se vendió', 'Se rompió o se tiró'])
  })
  it('nunca «falta», «sobra» ni «pérdida»', () => {
    const todo = [texto({}), texto({ clase: 'bajo' }), texto({ entro: 4 }), texto({ compra_antes: { cantidad: 1, fecha: '2026-12-02' } }), texto({ clase: 'lugar_sin_numero' }), textoCeros(2), textoSinContestar(2), ...Object.values(TEXTO_CAUSA)].join(' ')
    expect(todo).not.toMatch(/falta|sobra|p[eé]rdida|₡/i)
  })
})

describe('lista blanca', () => {
  it('aunque la base mandara plata o proveedor, no entran', () => {
    const v = leer({ costo: 900, costo_crc: 900, proveedor: 'Ficticio SA', compra_antes: { cantidad: 6, fecha: '2026-12-02', proveedor: 'Ficticio SA', costo: 1 } })
    expect(JSON.stringify(v)).not.toMatch(/900|Ficticio|costo|proveedor/)
  })
  it('una clase que la app no conoce no se muestra; una respuesta rara, tampoco', () => {
    expect(leer({ clase: 'de_mas' }).dudas).toEqual([])
    expect(leer({ causa: 'otra' }).dudas[0].causa).toBeNull()
    expect(parsearDudas(null)).toEqual({ disponible: false, fecha: '', anterior: null, ceros: 0, dudas: [] })
  })
})

describe('gerencia', () => {
  const g = (x: object) => textoEstadoDuda(parsearDudasGerencia({ aplica: true, dudas: [{ ...cruda, estado: 'abierta', vista: true, para_motivo: null, resuelta_como: null, ahora: null, ...x }] }).dudas[0] as DudaGerencia)
  it('dice cómo quedó cada una', () => {
    expect(g({ estado: 'resuelta', resuelta_como: 'reconteo', ahora: 45 })).toBe('Se recontó: de 65 a 45.')
    expect(g({ estado: 'resuelta', resuelta_como: 'reconteo', clase: 'lugar_sin_numero', quedo: null, ahora: null })).toBe('Se resolvió: dijeron que no está acá.')
    expect(g({ estado: 'resuelta', resuelta_como: 'compra' })).toMatch(/se cargó una compra/)
    expect(g({})).toBe('Sin contestar.')
    expect(g({ vista: false })).toMatch(/todavía no le salió al jefe/)
    expect(g({ para_motivo: 'nunca_comprado', vista: false })).toMatch(/No se le pregunta al jefe/)
    expect(g({ causa: 'llego', estado: 'contestada' })).toBe('')
  })
})
export type { Duda }
