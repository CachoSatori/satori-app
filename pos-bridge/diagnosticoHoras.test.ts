import { describe, it, expect } from 'vitest'

import { assertSoloSelect } from './sqlGuard.ts'
import { HORAS_D0, correrD0, lineaD0, sqlColumnasD0, sqlConteoD0, veredictoD0, type FilaD0 } from './diagnosticoHoras.ts'
import type { Queryable } from './consulta.ts'

const TODAS = new Set<string>([...HORAS_D0, 'Estado'])
const fila = (over: Partial<FilaD0> = {}): FilaD0 => ({
  mes: '2024-01', lineas: 100, anuladas: 3, registra: 100, envia: 98, preparando: 0, prepara: 60, sirve: 0,
  preparando_distinta: 0, sirve_distinta: 0, centinela_1900: 0, ...over,
})

describe('D0 · SQL', () => {
  it('las dos consultas pasan el candado de solo lectura y no piden filas', () => {
    for (const sql of [sqlColumnasD0(), sqlConteoD0('FAC_PedidosDet', TODAS), sqlConteoD0('FAC_PedidosDetApp', TODAS)]) {
      expect(() => assertSoloSelect(sql)).not.toThrow()
      expect(sql).not.toMatch(/select\s+\*/i)
    }
  })

  it('solo conteos: no lee montos, nombres, logins, productos ni pedidos', () => {
    const sql = sqlConteoD0('FAC_PedidosDet', TODAS)
    expect(sql).not.toMatch(/Monto|Precio|Nombre|Login|Usuario|Producto|NumeroPedido|Cantidad|Descuento/i)
    // cada columna de salida es un mes, un COUNT o un SUM(CASE…)
    expect(sql).toContain('COUNT(*) AS lineas')
    for (const c of ['registra', 'envia', 'preparando', 'prepara', 'sirve']) expect(sql).toMatch(new RegExp(`THEN 1 ELSE 0 END\\) AS ${c}\\b`))
  })

  it('cuenta preparando/sirve distintas de registra, desde 2024-01, por mes', () => {
    const sql = sqlConteoD0('FAC_PedidosDet', TODAS)
    expect(sql).toContain('d.[FechaPreparando] <> d.[FechaRegistra]')
    expect(sql).toContain('d.[FechaSirve] <> d.[FechaRegistra]')
    expect(sql).toContain("d.[FechaRegistra] >= '20240101'")
    expect(sql).toContain('CONVERT(char(7), d.[FechaRegistra], 120)')
    expect(sql).toContain('FROM [dbo].[FAC_PedidosDet] d')
  })

  it('una columna que no existe NO se consulta (sale NULL = «ausente»); sin FechaRegistra no hay consulta', () => {
    const sql = sqlConteoD0('FAC_PedidosDetApp', new Set(['FechaRegistra', 'FechaEnvia']))
    expect(sql).not.toContain('FechaPreparando')
    expect(sql).not.toContain('FechaSirve')
    expect(sql).toContain('NULL AS preparando')
    expect(sql).toContain('NULL AS sirve_distinta')
    expect(() => assertSoloSelect(sql)).not.toThrow()
    expect(() => sqlConteoD0('FAC_PedidosDet', new Set(['FechaSirve']))).toThrow(/sin FechaRegistra/)
  })
})

describe('D0 · salida y veredicto', () => {
  it('la línea por mes es solo números (o «ausente»)', () => {
    const l = lineaD0('FAC_PedidosDet', fila({ sirve: null }))
    expect(l).toBe('D0 FAC_PedidosDet 2024-01 lineas=100 anuladas=3 registra=100 envia=98 preparando=0 prepara=60 sirve=ausente preparando_distinta=0 sirve_distinta=0 centinela_1900=0')
  })

  it('veredicto: vacía → dato; ausente → dato; llena → si prod sigue en null, código', () => {
    expect(veredictoD0('T', TODAS, [fila(), fila({ mes: '2024-02' })])).toContain('preparando: existe y está VACÍA')
    expect(veredictoD0('T', new Set(['FechaRegistra']), [fila()])).toContain('sirve: la COLUMNA NO EXISTE')
    expect(veredictoD0('T', TODAS, [fila({ sirve: 40 })])).toContain('sirve: el PoS la llena en 40 de 100 líneas')
  })

  it('correrD0: cada SELECT pasa el candado; tabla sin columnas de hora → se saltea; termina con FIN', async () => {
    const sqls: string[] = []
    const conn: Queryable = {
      async query<T>(sql: string): Promise<{ rows: T[] }> {
        assertSoloSelect(sql); sqls.push(sql)
        if (sql.includes('INFORMATION_SCHEMA')) {
          return { rows: [...HORAS_D0, 'Estado'].map((c) => ({ tabla: 'FAC_PedidosDet', columna: c, tipo: c === 'Estado' ? 'char' : 'datetime' })) as T[] }
        }
        return { rows: [fila()] as T[] }
      },
    }
    const log: string[] = []
    await correrD0(conn, (s) => log.push(s))
    expect(sqls).toHaveLength(2)
    expect(log[0]).toBe('D0 COLUMNAS FAC_PedidosDet FechaRegistra:datetime,FechaEnvia:datetime,FechaPreparando:datetime,FechaPrepara:datetime,FechaSirve:datetime,Estado:char')
    expect(log).toContain('D0 COLUMNAS FAC_PedidosDetApp TABLA-SIN-COLUMNAS-DE-HORA')
    expect(log.some((l) => l.startsWith('D0 SALTEADA FAC_PedidosDetApp'))).toBe(true)
    expect(log[log.length - 1]).toBe('D0 FIN · solo conteos · nada enviado')
  })
})
