// Recetario PR 4 · lógica de la pantalla del jefe. Datos, nombres e ids ficticios; ningún monto real.
import { describe, expect, it } from 'vitest'
import {
  baseUnidad, contenido, faltan, lineaLista, muyLejos, nombreCorto, pareceMonto, parsearDatosJefe, porRevisar, procedencia,
  revisionInicial, sinMonto, sugerencias, UNIDADES_POR_MEDIDA, UNIDADES_RINDE, unidadesDe, unidadPreferida, type FichaJefe,
} from './jefeLogica'
import type { BaseInsumo } from '../logica/unidades'
import { RESPUESTA_292 } from './fixture292.testutil'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

describe('lista blanca: la tablet nunca recibe plata (RC-7)', () => {
  it('lo parseado no trae costo, precio, proveedor ni montos, aunque la respuesta los tuviera', () => {
    const d = parsearDatosJefe(RESPUESTA_292)!
    const s = JSON.stringify(d)
    for (const clave of ['costo', 'precio', 'proveedor', '1665', '6500', '99999', '960', '₡']) expect(s).not.toContain(clave)
  })
  it('el texto libre con montos no se muestra (pasos, cuidados y notas de Drive)', () => {
    const f = parsearDatosJefe(RESPUESTA_292)!.fichas![0]
    expect(f.pasos).toEqual(['Primer paso de la ficha', 'Segundo paso'])
    expect(f.cuidado).toEqual(['Mantener a menos de 5 °C'])
    expect(f.pasosOcultos).toBe(2)
    expect(f.lineas[1].nota).toBeNull()
  })
  it.each([
    ['₡1 500 el kilo', true], ['vale 1500 colones', true], ['el costo del kilo', true], ['precio de lista', true], ['$5 la caja', true],
    ['5 USD', true], ['US$ 3', true], ['Cocinar 5 minutos', false], ['Mantener a menos de 5 °C', false], ['Cortar en 4 partes', false],
  ])('pareceMonto(%s) = %s', (t, esperado) => { expect(pareceMonto(t)).toBe(esperado) })
  it('sinMonto deja pasar lo que no habla de plata', () => { expect(sinMonto('Batir 2 minutos')).toBe('Batir 2 minutos'); expect(sinMonto('₡ 3')).toBeNull() })
  it('sin jefe elegido, fichas = null (las recetas no llegan)', () => {
    expect(parsearDatosJefe({ ...RESPUESTA_292, fichas: null })!.fichas).toBeNull()
  })
})

describe('unidades: solo las de la medida del ingrediente', () => {
  it.each(['g', 'ml', 'ud'] as BaseInsumo[])('para %s se ofrecen solo unidades de esa medida', m => {
    const u = unidadesDe(m)
    expect(u.length).toBeGreaterThan(0)
    for (const x of u) expect(baseUnidad(x)).toBe(m)
  })
  it('nunca se ofrecen las que no costean (dash, pizca) como unidad de cantidad', () => {
    for (const m of Object.keys(UNIDADES_POR_MEDIDA) as BaseInsumo[]) expect(UNIDADES_POR_MEDIDA[m]).not.toContain('dash')
    expect(UNIDADES_RINDE.every(u => baseUnidad(u) !== null)).toBe(true)
  })
  it('una línea de un ingrediente en g con ml no está lista (no puede quedar una unidad que no costea)', () => {
    const l = { k: 'x', ref: { tipo: 'insumo' as const, id: ID(20), nombre: 'Uno', medida: 'g' as const }, cantidad: 20, unidad: 'ml' as const,
      noLleva: false, noSe: false, hueco: null, dicho: null, deEncuesta: false, antes: null, nota: null }
    expect(lineaLista(l)).toBe(false)
    expect(lineaLista({ ...l, unidad: 'kg' })).toBe(true)
  })
  it('la unidad que viene elegida es la que más se usa para ese ingrediente en las otras fichas', () => {
    const d = parsearDatosJefe(RESPUESTA_292)!
    expect(unidadPreferida(ID(22), 'g', d.fichas!)).toBe('g')
    expect(unidadPreferida(ID(99), 'ml', d.fichas!)).toBe('ml')
  })
})

describe('la revisión: borrador + lo que quedó afuera + la encuesta', () => {
  const d = parsearDatosJefe(RESPUESTA_292)!
  const f = d.fichas![0]
  it('el ejemplo de §2.1: dos huecos, uno «¿cuál es?» (con 40 g) y uno «¿cuánto?» (con la unidad elegida)', () => {
    const r = revisionInicial(f, d)
    expect(r.lineas).toHaveLength(4)
    const [, , cual, cuanto] = r.lineas
    expect(cual).toMatchObject({ hueco: 'cual', ref: null, cantidad: 40, unidad: 'g', nombreFicha: 'salsa de la casa' })
    expect(cuanto).toMatchObject({ hueco: 'cuanto', cantidad: null, unidad: 'g' })
    expect(cuanto.ref).toMatchObject({ tipo: 'insumo', id: ID(22) })
    expect(faltan(r, false)).toBe(2)
  })
  it('lo respondido en la encuesta aparece cargado (para confirmar)', () => {
    const conResp: FichaJefe = { ...f, respuestas: [
      { clave: 'linea:3:cantidad', tipo: 'cantidad', cantidad: 15, unidad: 'g', insumoId: null, insumo: null, opcion: null },
      { clave: 'linea:2:insumo', tipo: 'insumo', cantidad: null, unidad: null, insumoId: ID(23), insumo: 'Ingrediente nueve', opcion: null },
    ] }
    const r = revisionInicial(conResp, d)
    expect(r.lineas[3]).toMatchObject({ cantidad: 15, unidad: 'g', deEncuesta: true })
    expect(r.lineas[2]).toMatchObject({ deEncuesta: true, cantidad: 40, unidad: 'g' })
    expect(r.lineas[2].ref).toMatchObject({ id: ID(23) })
    expect(faltan(r, false)).toBe(0)
  })
  it('«No lleva» de la encuesta deja la línea afuera del contenido; «No sé», como duda', () => {
    const r = revisionInicial({ ...f, respuestas: [
      { clave: 'linea:2:insumo', tipo: 'no_lleva', cantidad: null, unidad: null, insumoId: null, insumo: null, opcion: null },
      { clave: 'linea:3:cantidad', tipo: 'no_se', cantidad: null, unidad: null, insumoId: null, insumo: null, opcion: null },
    ] }, d)
    const c = contenido(r)
    expect(c.lineas).toHaveLength(2)
    expect(c.dudas).toHaveLength(1)
  })
  it('una revisión abierta (de otro jefe) se sigue: su contenido manda', () => {
    const r = revisionInicial({ ...f, revision: { id: ID(50), estado: 'abierta', accion: 'asi_lo_hacemos', motivo: null, empezo: 'Beto R.', en: null,
      lineas: [{ insumoId: ID(20), insumo: 'Ingrediente uno', base: 'g', subId: null, sub: null, subPublicada: null, insumoNuevo: false, cantidad: 100, unidad: 'g', nota: null }],
      rinde: null, dudas: ['No sé: «algo»'] } }, d)
    expect(r.lineas).toHaveLength(2)
    expect(contenido(r)).toEqual({ lineas: [{ insumo_id: ID(20), cantidad: 100, unidad: 'g' }], rinde: null, dudas: [{ texto: 'No sé: «algo»' }] })
  })
  it('una preparación sin rinde: falta el rinde', () => {
    const r = revisionInicial({ ...f, tipo: 'preparacion', rinde: null, afuera: [], huecos: [] }, d)
    expect(faltan(r, true)).toBe(1)
  })
  it('el contenido tiene la forma de la 292 (insumo, preparación e ingrediente nuevo)', () => {
    const r = revisionInicial({ ...f, afuera: [], huecos: [] }, d)
    r.lineas.push({ k: 'p', ref: { tipo: 'sub', id: ID(40), nombre: 'P', publicada: false }, cantidad: 40, unidad: 'g', noLleva: false, noSe: false, hueco: null, dicho: null, deEncuesta: false, antes: null, nota: null })
    r.lineas.push({ k: 'n', ref: { tipo: 'nuevo', nombre: 'Algo nuevo', medida: 'ud' }, cantidad: 2, unidad: 'ud', noLleva: false, noSe: false, hueco: null, dicho: null, deEncuesta: false, antes: null, nota: null })
    expect(contenido(r).lineas.slice(2)).toEqual([
      { subreceta_id: ID(40), cantidad: 40, unidad: 'g' },
      { insumo_nuevo: { nombre: 'Algo nuevo', unidad_base: 'ud' }, cantidad: 2, unidad: 'ud' },
    ])
  })
  it('porRevisar cuenta lo que no está enviado ni publicado', () => {
    expect(porRevisar([...d.fichas!, { ...f, id: 'z', estado: 'enviada' }, { ...f, id: 'y', estado: 'publicada' }])).toBe(2)
  })
})

describe('otras reglas de la pantalla', () => {
  it('«muy lejos»: más del triple o menos de un tercio, en la misma medida', () => {
    expect(muyLejos({ cantidad: 120, unidad: 'g' }, 12, 'g')).toBe(true)
    expect(muyLejos({ cantidad: 120, unidad: 'g' }, 100, 'g')).toBe(false)
    expect(muyLejos({ cantidad: 120, unidad: 'g' }, 0.4, 'kg')).toBe(true)
    expect(muyLejos(null, 5, 'g')).toBe(false)
  })
  it('las sugerencias de «¿cuál es?» son las más parecidas', () => {
    const d = parsearDatosJefe(RESPUESTA_292)!
    expect(sugerencias('salsa de la casa', d)[0]).toMatchObject({ tipo: 'sub', id: ID(40) })
  })
  it('nombreCorto es la gemela de _inv_conteo_empleados (primer nombre + inicial)', () => {
    expect(nombreCorto('Ana Pérez Mora')).toBe('Ana P.')
    expect(nombreCorto('Beto')).toBe('Beto')
  })
  it('gerencia ve «desde la tablet» y el aviso si figura como quien la revisó (G-037 #437)', () => {
    expect(procedencia({ quien: 'Ana P.', aparato: 'Tablet de cocina' }, null, 'contador')).toMatchObject({ desdeTablet: true, texto: 'Desde la tablet «Tablet de cocina»', aviso: null })
    expect(procedencia({ quien: 'Ana P.', aparato: null }, 'Beto R.', 'contador')).toMatchObject({ desdeTablet: false, aviso: null })
    expect(procedencia({ quien: 'Ana P.', aparato: 'Tablet' }, 'Ana P.', 'contador').aviso).toMatch(/quien revisa no publica/)
    // el manager nunca publica: el aviso le dice quién lo hace
    expect(procedencia({ quien: 'Ana P.', aparato: 'Tablet' }, 'Ana P.', 'manager').aviso).toMatch(/la publica el dueño o el contador/)
    // 299: el dueño publica también lo que revisó él, así que no se le pide que lo publique otra persona
    expect(procedencia({ quien: 'Ana P.', aparato: 'Tablet' }, 'Ana P.', 'owner').aviso).toBeNull()
  })
})
