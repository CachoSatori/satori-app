import { describe, expect, it } from 'vitest'
import { almacenMemoria, anularEnCola, cambiarTurno, descartar, encolar, mandarFuera, reactivarFuera, type ItemFuera, type ResultadoFuera } from './colaFuera'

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

describe('anular una corrección («Es de anoche») anula también la original', () => {
  it('la corrección nunca salió y la original está en la base: se pide anular la original, sin anotar nada', async () => {
    const a = con(it1('2', { corrige: '1', anoche: true })); expect(anularEnCola(a, '2')).toBe(true); expect(a.leer()).toMatchObject([{ id: '1', soloAnular: true, anular: true }])
    const b = base(); await mandarFuera(a, b); expect(b.l).toEqual(['-1']); expect(a.leer()).toEqual([])
  })
  it('la original sigue en la cola: se anula ahí', () => { const a = con(it1('1', { intentos: 1 }), it1('2', { corrige: '1' })); anularEnCola(a, '2'); expect(a.leer()).toMatchObject([{ id: '1', anular: true }]) })
  it('la corrección salió y la base no la aceptó: queda la original, y se anula en la misma vuelta', async () => {
    const a = con(it1('2', { corrige: '1', intentos: 1 })); anularEnCola(a, '2'); const b = base({ 2: { tipo: 'rechazo', motivo: 'no' } }); await mandarFuera(a, b); expect(b.l).toEqual(['2', '-1']); expect(a.leer()).toEqual([])
  })
  // Una base de mentira con las reglas de la 326, pedidos y respuestas que se pierden, y toques al azar. Al final, con señal, vive exactamente lo que se quiso.
  it('al azar, 4 000 veces: lo anulado termina anulado y lo demás, una sola vez y en su turno', async () => {
    let sem = 7; const azar = () => { sem = (sem * 1103515245 + 12345) % 2147483648; return sem / 2147483648 }
    for (let v = 0; v < 4000; v++) {
      const filas = new Map<string, { viva: boolean; anoche: boolean; cosa: number }>(); const a = almacenMemoria(); let n = 0; let pierde = 0.5
      const quiero = new Map<number, boolean | null>()      // cosa → de anoche; null = anulada
      const cual = new Map<number, string>()                // cosa → el id que se ve en la pantalla
      const red = async (f: () => ResultadoFuera): Promise<ResultadoFuera> => { if (azar() < pierde) return { tipo: 'red' }; const r = f(); return azar() < pierde ? { tipo: 'red' } : r }
      const m = {
        anotar: (x: ItemFuera) => red(() => {
          if (filas.has(x.id)) return { tipo: 'ok' }
          if (x.corrige) { const o = filas.get(x.corrige); if (!o?.viva) return { tipo: 'rechazo', motivo: 'ya estaba anulada' }; o.viva = false }
          filas.set(x.id, { viva: true, anoche: !!x.anoche, cosa: x.cantidad }); return { tipo: 'ok' }
        }),
        anular: (_a: unknown, _e: unknown, id: string) => red(() => { const f = filas.get(id); if (!f) return { tipo: 'rechazo', motivo: 'no es de acá' }; f.viva = false; return { tipo: 'ok' } }),
      }
      const paso = async (cosa: number) => {
        const t = azar()
        if (!cual.has(cosa)) { const id = `i${++n}`; cual.set(cosa, id); quiero.set(cosa, false); encolar(a, it1(id, { cantidad: cosa })) }
        else if (quiero.get(cosa) !== null && t < 0.5) { const id = cual.get(cosa)!; const w = !quiero.get(cosa); quiero.set(cosa, w); if (!cambiarTurno(a, id, w)) { const z = `i${++n}`; cual.set(cosa, z); encolar(a, it1(z, { cantidad: cosa, corrige: id, anoche: w })) } }
        else if (quiero.get(cosa) !== null && t < 0.75) { const id = cual.get(cosa)!; quiero.set(cosa, null); if (!anularEnCola(a, id)) { const f = filas.get(id); if (f) f.viva = false } }
      }
      for (let i = 0; i < 9; i++) { await paso(1 + Math.floor(azar() * 2)); if (azar() < 0.5) await mandarFuera(a, m) }
      pierde = 0; for (let i = 0; i < 4; i++) await mandarFuera(a, m)
      const ve = [...filas.values()].filter(f => f.viva).map(f => `${f.cosa}:${f.anoche}`).sort(); const va = [...quiero].filter(([, w]) => w !== null).map(([c, w]) => `${c}:${w}`).sort()
      expect({ v, ve, cola: a.leer().map(x => [x.id, x.rechazo]) }).toEqual({ v, ve: va, cola: [] })
    }
  })
  it('descartar una rechazada no toca la original', async () => { const a = con(it1('2', { corrige: '1' })); await mandarFuera(a, base({ 2: { tipo: 'rechazo', motivo: 'no' } })); descartar(a, '2'); expect(a.leer()).toEqual([]) })
})
