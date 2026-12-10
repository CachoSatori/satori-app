// Inventario C2 · /conteo en pausa: solo el owner con «Ver pantallas en pausa» en algún local. Ids ficticios.
import { afterEach, describe, expect, it } from 'vitest'
import { conteoVisible } from './conteoVisible'
import { guardarVerPausa } from '../../../shared/pantallasPausa'

const mem = new Map<string, string>()
globalThis.localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v) },
  removeItem: (k: string) => { mem.delete(k) }, clear: () => mem.clear(), key: () => null, length: 0 } as Storage
afterEach(() => mem.clear())

describe('conteoVisible (pausa)', () => {
  it('owner sin interruptor: no; con el interruptor en un local: sí', () => {
    expect(conteoVisible('owner', 'u1', ['local-a'])).toBe(false)
    guardarVerPausa('owner', 'u1', 'local-a', true)
    expect(conteoVisible('owner', 'u1', ['local-a', 'local-b'])).toBe(true)
  })
  it('otro rol con la marca puesta a mano: no (el interruptor es solo del owner); proveedor nunca', () => {
    mem.set('inv.pausa.ver:u2:local-a', '1')
    for (const rol of ['manager', 'barman', 'cocina', 'contador', 'salonero', 'proveedor']) expect(conteoVisible(rol, 'u2', ['local-a'])).toBe(false)
  })
})
