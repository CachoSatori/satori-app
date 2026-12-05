// Hallazgo 297: qué cambios de proveedores avisan en el Inicio y cómo se dicen (datos ficticios).
import { describe, it, expect } from 'vitest'
import { cambiosParaAvisar, textoCambio, veCambiosProveedores, vistoHastaAlMarcar, vistoMasNuevo, type FilaBitacoraProveedor } from './cambiosProveedores'

const ahora = new Date('2026-11-17T21:00:00Z')
let sig = 1
const f = (o: Partial<FilaBitacoraProveedor>): FilaBitacoraProveedor => ({
  id: sig++, en: '2026-11-17T15:00:00Z', proveedor: 'P', columna: 'name', antes: 'A', despues: 'B', por: 'u', rol: 'cajero', ...o,
})

describe('cambiosParaAvisar', () => {
  it('solo name/aliases de roles que no son owner ni sistema, en 7 días, más nuevos que «Visto», del más nuevo al más viejo', () => {
    const filas = [
      f({ en: '2026-11-16T10:00:00Z', rol: 'manager' }),
      f({ en: '2026-11-17T10:00:00Z', columna: 'aliases' }),
      f({ rol: 'owner' }), f({ rol: 'sistema' }), f({ columna: 'cuenta_iban' }),
      f({ en: '2026-11-10T20:59:59Z' }),   // apenas fuera de los 7 días
      f({ en: '2026-11-10T21:00:00Z', rol: 'contador' }),   // justo en el borde: entra
    ]
    expect(cambiosParaAvisar(filas, null, ahora).map(x => x.en)).toEqual(
      ['2026-11-17T10:00:00Z', '2026-11-16T10:00:00Z', '2026-11-10T21:00:00Z'])
    expect(cambiosParaAvisar(filas, '2026-11-16T10:00:00Z', ahora).map(x => x.en)).toEqual(['2026-11-17T10:00:00Z'])
    expect(cambiosParaAvisar(filas, '2026-11-17T10:00:00Z', ahora)).toEqual([])
  })
})

describe('cambiosParaAvisar · desempate estable (R06)', () => {
  it('mismo instante: el de id mayor primero, sin importar el orden en que llegan', () => {
    const a = f({ id: 7 }), b = f({ id: 9 }), c = f({ id: 8 })
    expect(cambiosParaAvisar([a, b, c], null, ahora).map(x => x.id)).toEqual([9, 8, 7])
    expect(cambiosParaAvisar([c, a, b], null, ahora).map(x => x.id)).toEqual([9, 8, 7])
  })
})

describe('vistoMasNuevo', () => {
  it('el más nuevo de los dos; null = nunca', () => {
    expect(vistoMasNuevo(null, null)).toBeNull()
    expect(vistoMasNuevo('2026-11-17T15:00:00Z', null)).toBe('2026-11-17T15:00:00Z')
    expect(vistoMasNuevo(null, '2026-11-17T15:00:00Z')).toBe('2026-11-17T15:00:00Z')
    expect(vistoMasNuevo('2026-11-16T15:00:00Z', '2026-11-17T15:00:00+00:00')).toBe('2026-11-17T15:00:00+00:00')
    expect(vistoMasNuevo('2026-11-18T15:00:00Z', '2026-11-17T15:00:00Z')).toBe('2026-11-18T15:00:00Z')
  })
})

describe('textoCambio', () => {
  it('nombre de → a', () => expect(textoCambio(f({}))).toBe('Nombre: «A» → «B»'))
  it('alias sumado y quitado', () => {
    expect(textoCambio(f({ columna: 'aliases', antes: '["X", "Y"]', despues: '["Y", "Z", "W"]' })))
      .toBe('Sumó los alias «Z», «W» · Quitó el alias «X»')
    expect(textoCambio(f({ columna: 'aliases', antes: null, despues: '["Z"]' }))).toBe('Sumó el alias «Z»')
  })
})

describe('veCambiosProveedores', () => {
  it('solo owner y contador (los que leen la bitácora)', () => {
    expect(['owner', 'contador', 'manager', 'cajero', 'salonero', ''].map(veCambiosProveedores))
      .toEqual([true, true, false, false, false, false])
  })
})

// Grok 325: con más de 50, «Visto» no puede esconder los que no se mostraron
describe('vistoHastaAlMarcar', () => {
  const en = (m: number) => new Date(Date.UTC(2026, 10, 17, 15, m)).toISOString()
  it('sin más: el más nuevo mostrado (lleguen en el orden que lleguen)', () => {
    expect(vistoHastaAlMarcar([{ en: en(3) }, { en: en(9) }, { en: en(1) }], false, null)).toBe(en(9))
  })
  it('con más: el más nuevo mostrado ANTERIOR al primero que quedó afuera (con un cambio así, el siguiente vuelve a salir)', () => {
    const mostrados = Array.from({ length: 50 }, (_, i) => ({ en: en(i) }))
    const hasta = vistoHastaAlMarcar(mostrados, true, en(50))
    expect(hasta).toBe(en(49))
    // lo que relee el Inicio después: estrictamente más nuevo que «visto» → el que quedó afuera aparece
    expect(new Date(en(50)).getTime()).toBeGreaterThan(new Date(hasta as string).getTime())
  })
  it('con más y empate en el borde: no marca el instante del que quedó afuera', () => {
    const mostrados = [...Array.from({ length: 48 }, (_, i) => ({ en: en(i) })), { en: en(48) }, { en: en(48) }]
    expect(vistoHastaAlMarcar(mostrados, true, en(48))).toBe(en(47))
  })
  it('con más y todo en el mismo instante que el siguiente: no marca nada', () => {
    expect(vistoHastaAlMarcar([{ en: en(5) }, { en: en(5) }], true, en(5))).toBeNull()
  })
})
