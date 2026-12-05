// Contrato TS ↔ SQL de la mig 225 (ítem 40): las funciones que llama feCruce.ts existen con esos parámetros, sin
// anon, y las claves que lee leerRegistro las arma fe_saldos_registro. Además: ninguna función de la 225 escribe
// cash_movements (I5) y el lector no inventa montos.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { leerRegistro } from './feCruce'

const MIG = readFileSync(new URL('../../../supabase/migrations/225_fe_saldos_registro.sql', import.meta.url), 'utf8')
const API = readFileSync(new URL('./feCruce.ts', import.meta.url), 'utf8')

describe('contrato 225', () => {
  for (const [fn, params] of [
    ['fe_saldos_registro', ['p_local']], ['fe_saldo_abrir', ['p_nota', 'p_factura', 'p_texto']],
    ['fe_saldo_cerrar', ['p_credito', 'p_motivo', 'p_texto']], ['fe_saldo_reabrir', ['p_credito', 'p_texto']],
    ['fe_saldo_confirmar', ['p_credito', 'p_texto']],
  ] as const) {
    it(`${fn}: existe con (${params.join(', ')}), solo authenticated`, () => {
      const m = MIG.match(new RegExp(`create function public\\.${fn}\\(([^)]*)\\)`))
      expect(m, fn).not.toBeNull()
      for (const p of params) {
        expect(m![1], `${fn}.${p}`).toContain(p)
        expect(API, `feCruce llama ${fn} con ${p}`).toMatch(new RegExp(`rpc\\('${fn}', \\{[^}]*${p}`))
      }
      expect(MIG).toMatch(new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public, anon, authenticated;`))
      expect(MIG).toMatch(new RegExp(`grant execute on function public\\.${fn}\\([^)]*\\) to authenticated;`))
    })
  }
  it('las claves que lee leerRegistro las arma la base', () => {
    for (const k of ['detectados', 'en_caja', 'factura_id', 'nota_id', 'notas', 'monto', 'origen', 'estado', 'nota_clave_fin',
                     'aplicado', 'saldo', 'aplicaciones', 'cerrado_motivo', 'cerrado_nota', 'proveedor', 'revisar_motivo'])
      expect(MIG, k).toContain(`'${k}'`)
  })
  it('I5: ninguna función de la 225 escribe cash_movements', () => {
    expect(MIG).not.toMatch(/(insert\s+into|update|delete\s+from)\s+(public\.)?cash_movements/i)
  })
  it('el lector descarta lo que no entiende y nunca inventa un monto', () => {
    const r = leerRegistro({
      detectados: [
        { factura_id: 'f', nota_id: 'n', monto: 4000, origen: 'nc_posterior', estado: 'por_abrir', notas: ['n'] },
        { factura_id: 'f', nota_id: 'n2', monto: 'x', origen: 'nc_posterior', estado: 'por_abrir' },
        { factura_id: 'f', nota_id: 'n3', monto: 10, origen: 'otro', estado: 'por_abrir' },
        { factura_id: 'f', nota_id: 'n4', monto: 10, origen: 'dif_pago', estado: 'raro' },
      ],
      en_caja: [{ id: 'c', monto: 100, saldo: 0, cerrado_motivo: 'descontado' }, { id: 'c2', monto: null, saldo: 1 }],
    })
    expect(r.detectados.map(d => d.nota_id)).toEqual(['n'])
    expect(r.en_caja).toHaveLength(1)
    expect(r.en_caja[0]).toMatchObject({ id: 'c', saldo: 0, aplicado: 0, cerrado_motivo: 'descontado' })
    expect(leerRegistro(null)).toEqual({ detectados: [], en_caja: [] })
  })
  it('ronda 3 (345): «a revisar» se lee; un motivo raro igual cuenta como «a revisar» (nunca se da por bueno)', () => {
    const r = leerRegistro({ en_caja: [{ id: 'a', monto: 1, saldo: 1 }, { id: 'b', monto: 1, saldo: 1, revisar_motivo: 'pago_borrado' },
                                       { id: 'c', monto: 1, saldo: 1, revisar_motivo: 'otro' },
                                       { id: 'd', monto: 1, saldo: 1, revisar_motivo: 'vinculo_cambio' }] })
    expect(r.en_caja.map(c => c.revisar_motivo)).toEqual([null, 'pago_borrado', 'pago_cambio', 'vinculo_cambio'])
  })
  it('ronda 4 (H1): los motivos de «a revisar» de la base son los que entiende la pantalla', () => {
    const m = MIG.match(/revisar_motivo in \(([^)]*)\)/)
    expect(m).not.toBeNull()
    expect(m![1]).toContain("'vinculo_cambio'")
    expect(API).toContain("'vinculo_cambio'")
  })
  it('ronda 4 (H1): los triggers de vínculo solo escriben supplier_credits (I5)', () => {
    const cuerpo = MIG.slice(MIG.indexOf('create function public._fe_saldo_marcar('), MIG.indexOf('create trigger trg_fe_saldo_vinculo_clasif'))
    expect(cuerpo).toContain('update public.supplier_credits')
    expect(cuerpo).not.toMatch(/(insert\s+into|update|delete\s+from)\s+(public\.)?(cash_movements|documents|fe_)/i)
  })
  it('ronda 3: los triggers nuevos sobre cash_movements solo escriben supplier_credits (I5)', () => {
    const cuerpo = MIG.slice(MIG.indexOf('create function public._caja_pago_fe_revisar()'), MIG.indexOf('create trigger trg_caja_pago_fe_revisar'))
    expect(cuerpo).toContain('update public.supplier_credits')
    expect(cuerpo).not.toMatch(/cash_movements/)
  })
})
