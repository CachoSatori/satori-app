// Abrir la Caja Diaria contra una base falsa con llave primaria: fechas permitidas y cruces entre dos aparatos.
import { describe, it, expect } from 'vitest'
import {
  abrirCaja, idCajaDiaria, AperturaDesactualizada, MSG_DOS_A_LA_VEZ, MSG_FECHA_APERTURA, MSG_NO_SE_SABE, MSG_QUEDARON_DOS,
  type DatosApertura, type PuertoApertura,
} from './aperturaCaja'
import type { CashSession } from '../../shared/types/database'

const ST = 'santa-teresa', HOY = '2027-01-01', AYER = '2026-12-31'
type Fila = CashSession & { location_id: string }
const datos = (session_date: string, opened_by = 'u1'): DatosApertura => ({
  session_date, shift_type: 'Día', opened_by, cajero_name: 'Caja Test', initial_cash_crc: 0, initial_cash_usd: 0, initial_suppliers_crc: 1000,
})
const ahora = () => new Date('2027-01-01T06:30:00Z')   // 00:30 CR del 1-ene

function base(filas: Partial<Fila>[] = [], cierres: { local: string; fecha: string }[] = []) {
  const db = { filas: filas as Fila[], cierres, movs: new Set<string>() }
  const puerto = (paso: () => Promise<void> = async () => {}): PuertoApertura => ({
    leerCajas: async (l, f) => { await paso(); return db.filas.filter(x => x.location_id === l && (x.status === 'open' || x.session_date === f)).map(x => ({ ...x })) },
    tieneCierreCompleto: async (l, f) => { await paso(); return db.cierres.some(c => c.local === l && c.fecha === f) },
    insertar: async (id, l, d) => {
      await paso()
      if (db.filas.some(x => x.id === id)) return 'choque'
      const fila = { ...d, id, location_id: l, status: 'open' } as unknown as Fila
      db.filas.push(fila); return fila
    },
    leerPorId: async id => { await paso(); return db.filas.find(x => x.id === id) ?? null },
    tieneMovimientos: async id => { await paso(); return db.movs.has(id) },
    borrar: async id => { await paso(); db.filas = db.filas.filter(x => x.id !== id) },
  })
  const abiertas = () => db.filas.filter(x => x.status === 'open')
  return { db, puerto, abiertas }
}

describe('fechas', () => {
  it.each([HOY, AYER])('abre %s', async f => {
    const b = base()
    expect((await abrirCaja(b.puerto(), ST, datos(f), ahora)).session_date).toBe(f)
    expect(b.abiertas()).toHaveLength(1)
  })
  it.each(['2026-12-30', '2027-01-02', '2026-01-01', ''])('rechaza «%s» y no crea nada', async f => {
    const b = base()
    await expect(abrirCaja(b.puerto(), ST, datos(f), ahora)).rejects.toThrow(MSG_FECHA_APERTURA)
    expect(b.db.filas).toHaveLength(0)
  })
  it('ayer con caja cerrada, con cierre completo, o cualquier caja abierta → no abre', async () => {
    for (const b of [
      base([{ id: 'a', session_date: AYER, status: 'closed', location_id: ST }]),
      base([], [{ local: ST, fecha: AYER }]),
      base([{ id: 'a', session_date: AYER, status: 'open', location_id: ST }]),
      base([{ id: 'a', session_date: HOY, status: 'open', location_id: ST }]),
      base([{ id: 'a', session_date: '2026-12-20', status: 'open', location_id: ST }]),
    ]) {
      const antes = b.db.filas.length
      await expect(abrirCaja(b.puerto(), ST, datos(AYER), ahora)).rejects.toBeInstanceOf(AperturaDesactualizada)
      expect(b.db.filas).toHaveLength(antes)
    }
  })
  it('lo de otro local no frena', async () => {
    const b = base([{ id: 'n', session_date: AYER, status: 'open', location_id: 'nosara' }], [{ local: 'nosara', fecha: AYER }])
    await abrirCaja(b.puerto(), ST, datos(AYER), ahora)
    expect(b.abiertas()).toHaveLength(2)
  })
  it('el id de una caja a la que se le corrigió la fecha no traba ese día', async () => {
    const b = base([{ id: await idCajaDiaria(ST, HOY), session_date: AYER, status: 'closed', location_id: ST }])
    expect((await abrirCaja(b.puerto(), ST, datos(HOY), ahora)).session_date).toBe(HOY)
  })
})

describe('sin respuesta al crear', () => {
  const conFalla = (b: ReturnType<typeof base>, entro: boolean, leer: 'ok' | 'cae') => {
    const p = b.puerto()
    return { ...p,
      insertar: async (id: string, l: string, d: DatosApertura) => { if (entro) await p.insertar(id, l, d); throw new Error('timeout') },
      leerPorId: leer === 'ok' ? p.leerPorId : async () => { throw new Error('sin red') } }
  }
  it('entró igual → la devuelve, sin crear otra', async () => {
    const b = base()
    expect((await abrirCaja(conFalla(b, true, 'ok'), ST, datos(AYER), ahora)).session_date).toBe(AYER)
    expect(b.abiertas()).toHaveLength(1)
  })
  it('no entró → el error', async () => {
    await expect(abrirCaja(conFalla(base(), false, 'ok'), ST, datos(AYER), ahora)).rejects.toThrow('timeout')
  })
  it('no se puede saber → lo dice', async () => {
    await expect(abrirCaja(conFalla(base(), true, 'cae'), ST, datos(AYER), ahora)).rejects.toThrow(MSG_NO_SE_SABE)
  })
})

// Todos los cruces: cada consulta espera turno y el orden de los turnos se recorre entero (2 aparatos).
describe('dos aparatos a la vez: nunca quedan dos abiertas', () => {
  async function correr(orden: number, fA: string, fB: string) {
    const b = base()
    const cola: Array<Array<() => void>> = [[], []]
    const puerto = (i: number) => b.puerto(() => new Promise<void>(r => { cola[i].push(r) }))
    const fin = [false, false]
    const res = [fA, fB].map((f, i) => abrirCaja(puerto(i), ST, datos(f, `u${i}`), ahora)
      .then(() => 'ok', (e: Error) => e.message).finally(() => { fin[i] = true }))
    for (let paso = 0; !(fin[0] && fin[1]); paso++) {
      for (let k = 0; k < 5; k++) await new Promise(r => setImmediate(r))   // que cada uno llegue a su próxima consulta
      const quiere = (orden >> paso) & 1
      const i = cola[quiere].length ? quiere : 1 - quiere
      cola[i].shift()?.()
    }
    return { abiertas: b.abiertas(), res: await Promise.all(res) }
  }
  it.each([['ayer y hoy', AYER, HOY], ['los dos ayer', AYER, AYER]])('%s, 256 órdenes', async (_c, fA, fB) => {
    let conUna = 0, conCero = 0
    for (let o = 0; o < 256; o++) {
      const { abiertas, res } = await correr(o, fA, fB)
      expect(abiertas.length, `orden ${o}: ${res.join(' | ')}`).toBeLessThanOrEqual(1)
      expect(res.filter(x => x === 'ok')).toHaveLength(abiertas.length)   // a nadie se le dice «abierta» si no quedó
      if (abiertas.length) conUna++; else { conCero++; expect(res).toEqual([MSG_DOS_A_LA_VEZ, MSG_DOS_A_LA_VEZ]) }
    }
    expect(conUna).toBeGreaterThan(0)
    if (fA === fB) expect(conCero).toBe(0); else expect(conCero).toBeGreaterThan(0)
  }, 60_000)
  it('si la propia ya tiene movimientos no se borra: se avisa que quedaron dos', async () => {
    const b = base()
    const p = b.puerto()
    const conOtra = { ...p, insertar: async (id: string, l: string, d: DatosApertura) => {
      const r = await p.insertar(id, l, d)
      b.db.movs.add(id); b.db.filas.push({ id: 'otra', session_date: HOY, status: 'open', location_id: ST } as Fila)
      return r
    } }
    await expect(abrirCaja(conOtra, ST, datos(AYER), ahora)).rejects.toThrow(MSG_QUEDARON_DOS)
    expect(b.abiertas()).toHaveLength(2)
  })
})
