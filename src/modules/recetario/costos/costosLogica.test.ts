// «Costos» (PR 9): la regla que manda (un incompleto nunca se lee como completo), las listas y los textos, contra la respuesta
// real de la función; y la cuenta a mano de PASE-309 rehecha con el motor puro de R1 (logica/explosion.ts): tres cuentas
// independientes (a mano, SQL y TypeScript) dan lo mismo.
import { describe, expect, it } from 'vitest'
import { costoFicha, type Catalogo, type CostoInsumo, type LineaReceta } from '../logica/explosion'
import { aCostoInsumo, costoPromedioInsumo } from '../logica/promedio'
import { cerradaTexto, conversionTexto, costoProducto, costoTexto, deDonde, faltaTexto, filasDe, parsearCostos, pct, sinCompararTexto, subioTexto, tocadasPor } from './costosLogica'
import { RESPUESTA_309 as R } from './respuesta309.testutil'

const c = parsearCostos(R.lista)!
const fila = (cod: string) => c.filas.find(f => f.codigo === cod)!

describe('Costos · un incompleto nunca se muestra como completo', () => {
  it('G01: «al menos», sin %, sin margen, y dice qué falta', () => {
    const g = fila('G01')
    expect([g.completo, g.costo, g.pctCosto, g.margen, g.subio]).toEqual([false, null, null, null, false])
    expect(costoTexto(g)).toBe('al menos ₡800')
    expect(g.faltan.map(faltaTexto)).toEqual(['falta decir con qué producto se hace «Ingrediente Ficticio I9 309»'])
  })
  it('sin nada que sumar dice «—», nunca ₡0', () => expect(costoTexto(fila('G06'))).toBe('—'))
  it('una duda del jefe sin contestar, líneas de Drive sin cargar y un rinde que no son porciones: incompleta, con su motivo', () => {
    const que = (cod: string) => { const f = fila(cod); return [costoTexto(f), f.pctCosto, f.margen, ...f.faltan.map(faltaTexto)] }
    expect(que('H01')).toEqual(['al menos ₡800', null, null, 'quedó una duda del jefe sin cerrar en «Ficha Ficticia H01 309»: No sé: «Ingrediente X»'])
    expect(que('H08')).toEqual(['al menos ₡800', null, null, 'no entró a «Ficha Ficticia H08 309» la línea 2: «Línea ficticia» (de la ficha de Drive)'])
    expect(que('H13')).toEqual(['—', null, null, '«Ficha Ficticia H13 309» rinde 2 unidades: ¿cuántas porciones salen?'])
  })
  it('una duda trae con qué cerrarla; cerrada, quién y qué día; una respuesta desconocida no se muestra', () => {
    expect(fila('H01').faltan[0]).toMatchObject({ id: fila('H01').recetaId, clave: expect.stringMatching(/^jefe:/) })
    expect(fila('G01').faltan[0].clave).toBeNull()
    expect([c.cierraDudas, parsearCostos(R.h08_manager)!.cierraDudas]).toEqual([true, false])
    const d = parsearCostos(R.h01_cerrada)!.fichas[0].cerradas
    expect(d.map(cerradaTexto)).toEqual(['«No lleva», Ficticio CO, 23-dic'])
    const rara = { ...R.h01_cerrada, fichas: [{ ...R.h01_cerrada.fichas[0], cerradas: [{ cierre: 'x', respuesta: 'quizas' }] }] }
    expect(parsearCostos(rara)!.fichas[0].cerradas).toEqual([])
  })
  it('el manager ve qué línea de Drive falta, no su texto', () =>
    expect(faltaTexto(parsearCostos(R.h08_manager)!.filas[0].faltan[0])).toBe('no entró a «Ficha Ficticia H08 309» la línea 2 (de la ficha de Drive)'))
  it('aunque la respuesta venga mal (incompleto con costo, % y margen, o completo con algo que falta), se queda sin total', () => {
    const base = { codigo: 'X', receta_id: 'r', costo: 900, pct_costo: 0.3, margen: 2100, subio: true, al_menos: 900 }
    for (const mala of [{ ...base, estado: 'incompleto', faltan: [] }, { ...base, estado: 'completo', faltan: [{ tipo: 'sin_publicar', nombre: 'Y' }] }, { ...base, estado: 'completo', costo: null, faltan: [] }]) {
      const f = parsearCostos({ local: 'l', fecha: '2026-12-23', filas: [mala] })!.filas[0]
      expect([f.completo, f.costo, f.pctCosto, f.margen, f.subio]).toEqual([false, null, null, null, false])
      expect(costoTexto(f)).toBe('al menos ₡900')
    }
  })
  it('una respuesta que no es la esperada no se lee como «no hay platos»', () => {
    for (const x of [null, {}, [], 'x', { local: 'l', fecha: 'f' }]) expect(parsearCostos(x)).toBeNull()
  })
})

describe('Costos · listas', () => {
  it('más vendidos, más caros (sin incompletos), subieron, incompletos y sin ligar', () => {
    const cod = (l: Parameters<typeof filasDe>[1]) => filasDe(c, l).map(f => f.codigo)
    expect(cod('vendidos')).toHaveLength(12)
    expect(cod('vendidos')[0]).toBe('F01')
    expect(cod('caros')).toEqual(['F14', 'F08', 'F01', 'F03', 'F04', 'F06M', 'F09'])
    expect(cod('subieron')).toEqual(['F14', 'F08', 'F01', 'F06M'])
    expect(cod('incompletos').sort()).toEqual(['G01', 'G06', 'H01', 'H08', 'H13'])
    expect(filasDe(c, 'sin_ligar').map(f => f.costo)).toEqual([35])
  })
  it('«Verlos»: lo que se vende y lleva el ingrediente que subió; una ficha sin ligar no cuenta', () => {
    expect(tocadasPor(c, c.subas[0].ingredienteId).map(f => f.codigo).sort()).toEqual(['F01', 'F06M', 'F08', 'F09', 'F14', 'G01', 'H01', 'H08', 'H13'])
    expect(tocadasPor(c, 'otro')).toEqual([])
  })
})

describe('Costos · lo que no se puede comparar', () => {
  it('dice cuántos y por qué; si todo se compara, nada', () => {
    expect(sinCompararTexto(c)).toBe('5 de 12 no se pueden comparar con hace 30 días: 5 porque están incompletos.')
    const con = { ...c, filas: c.filas.map(f => (f.codigo === 'F04' ? { ...f, sinAntes: ['X'], costoAntes: null } : f)) }
    expect(sinCompararTexto(con)).toBe('6 de 12 no se pueden comparar con hace 30 días: 5 porque están incompletos y 1 porque no se sabe cuánto costaba algo que lleva.')
    expect(sinCompararTexto({ ...c, filas: c.filas.filter(f => f.completo) })).toBeNull()
  })
})

describe('Costos · de dónde sale cada colón', () => {
  const f01 = parsearCostos(R.f01)!.fichas, f = (k: string) => f01.find(x => x.nombre.includes(` ${k} `))!
  const l = (k: string, i: number) => f(k).lineas[i]
  it('F01, línea por línea', () => {
    expect(deDonde(l('F01', 0))).toEqual(['Producto Ficticio P1 · ₡8.000 por paquete (trae 1000 g) · promedio de 2 compras en 90 días (20 paquetes) · falta revisar cuánto se aprovecha'.replace('1000', new Intl.NumberFormat('es-CR').format(1000)), 'sale a ₡8 cada g que llega al plato'])
    expect(deDonde(l('F01', 2), f('P'))).toEqual(['su tanda cuesta ₡4.727 y rinde 900 g'])
    expect(deDonde(l('F01', 3))[0]).toContain('1 compra en 90 días (5 paquetes) · se aprovecha el 80 %')
    expect(deDonde(l('F01', 4))).toEqual(['no se costea'])
    expect(deDonde(l('Q', 0))[0], 'la conversión, para rehacer la cuenta').toContain(`(6 paquetes) · 1 litro pesa ${new Intl.NumberFormat('es-CR').format(1030)} g`)
    expect(deDonde(l('P', 0))[2]).toBe(`promedio según lo comprado: ₡${new Intl.NumberFormat('es-CR').format(7.72)} cada g que llega al plato`)
  })
  it('agua: ₡0 por decisión; un ingrediente sin producto lo dice', () => {
    expect(deDonde(parsearCostos(R.f02)!.fichas[0].lineas[1])).toEqual(['no se compra: ₡0 por decisión'])
    expect(deDonde(parsearCostos(R.g01)!.fichas[0].lineas[1])).toEqual(['falta decir con qué producto se hace «Ingrediente Ficticio I9 309»'])
  })
  it('la conversión en palabras, en las seis combinaciones; con la misma medida no hay', () => {
    const n = (x: number) => new Intl.NumberFormat('es-CR').format(x)
    expect([conversionTexto(1.03, 'g', 'ml'), conversionTexto(1.25, 'ml', 'g'), conversionTexto(50, 'g', 'ud'), conversionTexto(0.02, 'ud', 'g'), conversionTexto(330, 'ml', 'ud'), conversionTexto(0.01, 'ud', 'ml'), conversionTexto(1, 'g', 'g')])
      .toEqual([`1 litro pesa ${n(1030)} g`, '1 litro pesa 800 g', '1 unidad pesa 50 g', '1 unidad pesa 50 g', '1 unidad tiene 330 ml', '1 unidad tiene 100 ml', null])
  })
  it('textos: por kilo lo que se lleva en gramos, % sin decimales, cada motivo con sus palabras', () => {
    expect(costoProducto(8.234567, 'g')).toBe('₡8.235 por kilo')
    expect(costoProducto(2625, 'botella')).toBe('₡2.625 por botella')
    expect([pct(0.33), pct(0.004), pct(0)]).toEqual(['33 %', 'menos de 1 %', '0 %'])
    expect(subioTexto(fila('F01'))).toBe('subió 7 %')
    const tipos = ['sin_publicar', 'preparacion_sin_rinde', 'preparacion_otra_medida', 'sin_porciones', 'duda_del_jefe', 'linea_sin_cargar', 'nada_se_costea', 'costo_a_mano_posterior', 'ciclo', 'muchos_niveles', 'ingrediente_sin_producto', 'producto_sin_contenido',
      'producto_inactivo', 'cambio_de_medida', 'falta_conversion', 'producto_sin_costo']
    const textos = tipos.map(tipo => faltaTexto({ tipo, nombre: 'N', ingrediente: 'I' }))
    expect(new Set(textos).size).toBe(tipos.length)
    expect(textos).not.toContain(faltaTexto({ tipo: 'otro', nombre: 'N', ingrediente: 'I' }))
  })
})

// ── la cuenta a mano de docs/pases/PASE-309 §«10 fichas», con el motor de R1 ──
const L = (t: string): LineaReceta[] => t.split(', ').map(x => { const [q, n, u] = x.split(' '); return { ...(q[0] === '@' ? { subreceta_id: q.slice(1) } : { insumo_id: q }), cantidad: n === '-' ? null : Number(n), unidad: u } })
const REC: [string, string, number, string][] = [
  ['Q', 'I5 400 g', 500, 'g'], ['P', 'I3 600 g, @Q 30 g', 900, 'g'], ['R', 'I2 500 ml, IA 500 ml', 1, 'l'], ['S', 'I3 500 g', 10, 'porcion'],
  ['N4', 'I1 100 g', 100, 'g'], ['N3', '@N4 50 g', 100, 'g'], ['N2', '@N3 50 g', 100, 'g'], ['N1', '@N2 50 g', 100, 'g'],
  ['F01', 'I1 120 g, I2 30 ml, @P 40 g, I4 15 g, I6 - a_gusto', 1, 'porcion'], ['F02', 'I2 1.5 oz, IA 100 ml, I2 1 dash', 1, 'porcion'], ['F03', 'I3 200 g', 1, 'porcion'], ['F04', 'I7 100 g, I6 1 ud', 1, 'porcion'],
  ['F05', 'I6 1 ud', 1, 'porcion'], ['F06', 'I1 1 kg', 8, 'porcion'], ['F07', '@R 2 cda, I1 50 g', 1, 'porcion'], ['F08', 'I1 0.25 kg, I5 10 g', 1, 'porcion'], ['F09', '@N1 100 g', 1, 'porcion'], ['F10', '@S 2 porcion, I6 3 ud', 1, 'porcion'],
]
const cat: Catalogo = {
  recetas: Object.fromEntries(REC.map(([id, t, n, u]) => [id, { id, rinde_cantidad: n, rinde_unidad: u, lineas: L(t) }])),
  insumos: Object.fromEntries((['I1:g', 'I2:ml', 'I3:g', 'I4:g', 'I5:g', 'I6:ud', 'I7:g', 'IA:ml']).map(x => x.split(':')).map(([id, b]) => [id, { id, unidad_base: b as 'g' }])),
}
// ₡ por unidad base YA LIMPIA: costo de una unidad de stock ÷ lo que da
const costos: Record<string, CostoInsumo> = {
  I1: { costo_base: (10 * 7000 + 10 * 9000) / 20 / 1000 }, I2: { costo_base: 2625 / 750 }, I4: { costo_base: 32000 / 800 }, I5: { costo_base: 4120 / 1030 }, I6: { costo_base: 700 }, I7: { costo_base: 2 }, IA: { costo_base: 1e-12 },
  I3: aCostoInsumo(costoPromedioInsumo([{ costo_base: 6000 / 760, cantidad_base_comprada: 30 * 760 }, { costo_base: 5000 / 700, cantidad_base_comprada: 10 * 700 }]))!,
}
describe('Costos · las 10 fichas de la cuenta a mano', () => {
  it.each([['F01', 1875.08], ['F02', 157.5], ['F03', 1543.62], ['F04', 900], ['F05', 700], ['F06', 1000], ['F07', 452.5], ['F08', 2040], ['F09', 100], ['F10', 2871.81]])('%s = ₡%d', (id, esperado) => {
    const r = costoFicha(cat, costos, id, 1)
    expect(r.ok && r.estado).toBe('completo')
    if (r.ok && r.estado === 'completo') expect(Math.abs(r.total - esperado) / esperado).toBeLessThan(0.0001)
  })
})
