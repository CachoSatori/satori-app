// Mig 332 · Lógica de «Se cuenta». Datos ficticios.
import { describe, expect, it } from 'vitest'
import { decididaDe, motivoValido, parsearFijado, parsearFrecuencias, textoFijado, textoProxima } from './frecuenciaLogica'

const d = (frecuencia: string, desde: string) => ({ frecuencia, desde, motivo: 'm', en: '2026-12-29T15:00:00Z', por: 'Persona ficticia' })

describe('frecuenciaLogica', () => {
  it('sin nada guardado es semanal; si hay un cambio por venir, manda ese', () => {
    const f = parsearFrecuencias({ puede_cambiar: true, productos: [{ producto_id: 'a', ahora: d('mensual', '2026-12-01'), proxima: d('nunca', '2027-01-01') },
      { producto_id: 'b', ahora: d('mensual', '2026-12-01'), proxima: null }] })
    expect([decididaDe(f.productos.get('a')), decididaDe(f.productos.get('b')), decididaDe(f.productos.get('zz'))]).toEqual(['nunca', 'mensual', 'semanal'])
    expect(textoProxima(f.productos.get('a'))).toBe('Desde el viernes 1 de enero; hasta entonces, mensual')
    expect(textoProxima(f.productos.get('b'))).toBe('')
  })
  it('una respuesta rara no da permiso ni inventa una frecuencia', () => {
    expect(parsearFrecuencias(null)).toEqual({ puedeCambiar: false, productos: new Map() })
    expect(parsearFrecuencias({ puede_cambiar: 'si', productos: [{ producto_id: 'a', ahora: d('diaria', '2027-01-01') }, 3] }))
      .toEqual({ puedeCambiar: false, productos: new Map([['a', { ahora: null, proxima: null }]]) })
  })
  it('después de guardar dice cuántos y desde cuándo; con dos fechas o dos locales, junta', () => {
    const uno = parsearFijado({ cambiados: 1, ya_estaban: 0, desde: [{ fecha: '2027-01-01', productos: 1 }] })
    const dos = parsearFijado({ cambiados: 3, ya_estaban: 2, desde: [{ fecha: '2027-01-04', productos: 1 }, { fecha: '2027-01-01', productos: 2 }] })
    expect(textoFijado('mensual', [uno])).toBe('Listo, quedó anotado: 1 producto en «Mensual», desde el viernes 1 de enero. Todavía hay que contar todo: la tablet lo sigue pidiendo.')
    expect(textoFijado('nunca', [uno, dos])).toBe('Listo, quedó anotado: 4 productos en «No se cuenta», 3 desde el viernes 1 de enero y 1 desde el lunes 4 de enero. 2 ya estaban así. Todavía hay que contar todo: la tablet lo sigue pidiendo.')
    expect(textoFijado('semanal', [parsearFijado({ cambiados: 0, ya_estaban: 5, desde: [] })])).toBe('Nada que cambiar: los 5 ya estaban en «Semanal». Todavía hay que contar todo: la tablet lo sigue pidiendo.')
  })
  it('el motivo va de 3 a 200 letras, sin contar los espacios de los costados (igual que la base)', () => {
    expect(['  ab ', 'abc', 'x'.repeat(200), 'x'.repeat(201), ''].map(motivoValido)).toEqual([false, true, true, false, false])
  })
})
