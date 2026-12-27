import { describe, expect, it } from 'vitest'
import { almacenMemoria, anularEnCola, encolar, mandarFuera, reactivarFuera, type ItemFuera, type ResultadoFuera } from './colaFuera'

const it1 = (id: string, x: Partial<ItemFuera> = {}): ItemFuera => ({ id, area: 'cocina', empleado: 'j', motivo: 'personal', receta: 'r', producto: null, nombre: 'Plato A', unidad: 'porcion', cantidad: 1, porQue: null, nota: null, factura: null, codigo: null, dia: null, anotada_en: '2026-12-09T18:00:00Z', intentos: 0, ...x })
const con = (...xs: ItemFuera[]) => { const a = almacenMemoria(); for (const x of xs) encolar(a, x); return a }
const base = (rs: Record<string, ResultadoFuera> = {}, z: ResultadoFuera = { tipo: 'ok' }) => { const l: string[] = []; return { l, anotar: async (x: ItemFuera) => { l.push(x.id); return rs[x.id] ?? { tipo: 'ok' as const } }, anular: async (_a: unknown, _e: unknown, id: string) => { l.push(`-${id}`); return z } } }
describe('la cola', () => {
  it('sale en orden; sin señal se frena y queda todo; un rechazo no traba a las demás', async () => {
    const a = con(it1('1'), it1('2'), it1('3')); const b = base({ 1: { tipo: 'rechazo', motivo: 'no' }, 3: { tipo: 'red' } })
    expect(await mandarFuera(a, b)).toMatchObject({ sinSenal: true, salieron: [{ id: '2' }] }); expect(b.l).toEqual(['1', '2', '3']); expect(a.leer().map(x => [x.id, x.rechazo, x.intentos])).toEqual([['1', 'no', 1], ['3', undefined, 1]])
  })
  it('encolar dos veces lo mismo es uno solo', () => { const a = con(it1('1')); encolar(a, it1('1')); expect(a.leer()).toHaveLength(1) })
  it('anulada mientras salía: se anula en la base', async () => { const a = con(it1('1')); const b = base(); const m = { ...b, anotar: async (x: ItemFuera) => { anularEnCola(a, x.id); return b.anotar(x) } }; await mandarFuera(a, m); expect(b.l).toEqual(['1', '-1']); expect(a.leer()).toEqual([]) })
  it('no entró y ya no la querían: no queda nada; entró y no se pudo anular: se dice', async () => {
    const a = con(it1('1', { intentos: 1, anular: true }), it1('2', { intentos: 1, anular: true })); await mandarFuera(a, base({ 1: { tipo: 'rechazo', motivo: 'no' } }, { tipo: 'rechazo', motivo: 'tarde' })); expect(a.leer()).toMatchObject([{ id: '2', anular: true, rechazo: 'tarde' }])
  })
  it('lo que esperaba que habiliten la tablet vuelve a salir', async () => { const a = con(it1('1')); await mandarFuera(a, base({ 1: { tipo: 'rechazo', motivo: 'x', credencial: true } })); expect(a.leer()[0].porCredencial).toBe(true); reactivarFuera(a); await mandarFuera(a, base()); expect(a.leer()).toEqual([]) })
  it('anular algo que ya salió no lo encuentra acá', () => { expect(anularEnCola(con(), '1')).toBe(false) })
})
