// Mig 242: lectura de `fe_sin_receptor`. Sin cédula, la fila no se usa; una decisión sin id es «sin decisión»; nunca se
// inventa un número (lo raro queda en 0). Datos ficticios.
import { describe, expect, it } from 'vitest'
import { cuentaSugerida, parsearSinReceptor } from './sinReceptor'

describe('parsearSinReceptor', () => {
  it('lee emisores, decisión, cuentas y locales', () => {
    const r = parsearSinReceptor({
      rol: 'owner',
      emisores: [
        { cedula: '310100000777', nombre: 'Aseguradora ficticia', comprobantes: 3, aceptables: 2, otros_motivos: 1, lineas: 3,
          desde: '2026-06-11', hasta: '2026-11-11', monedas: ['USD', null], decision: { id: 'd1', location_id: 'local-a', cuenta: 'seguros',
          en: '2026-12-09T15:00:00Z', rol: 'owner', nota: null, gasto_vigente: true } },
        { cedula: '', nombre: 'sin cédula' },
        { cedula: '310100000778', comprobantes: 'x', decision: { location_id: 'local-a' } },
      ],
      cuentas: [{ id: 'seguros', nombre: 'Seguros' }, { nombre: 'sin id' }],
      locales: [{ id: 'local-a', nombre: 'Local A' }],
    })
    expect(r.emisores.map(e => e.cedula)).toEqual(['310100000777', '310100000778'])
    expect(r.emisores[0].decision).toEqual({ id: 'd1', location_id: 'local-a', cuenta: 'seguros', en: '2026-12-09T15:00:00Z', rol: 'owner',
                                             nota: null, gasto_vigente: true })
    expect(r.emisores[0].monedas).toEqual(['USD'])
    expect(r.emisores[1]).toMatchObject({ comprobantes: 0, aceptables: 0, decision: null, nombre: null })
    expect(r.cuentas).toEqual([{ id: 'seguros', nombre: 'Seguros' }])
    expect(r.locales).toEqual([{ id: 'local-a', nombre: 'Local A' }])
  })
  it('basura o nada: listas vacías', () => {
    expect(parsearSinReceptor(null)).toEqual({ rol: null, emisores: [], cuentas: [], locales: [] })
    expect(parsearSinReceptor({ emisores: 'x' }).emisores).toEqual([])
  })
  it('la cuenta sugerida es «seguros» solo si existe', () => {
    expect(cuentaSugerida([{ id: 'servicios' }, { id: 'seguros' }])).toBe('seguros')
    expect(cuentaSugerida([{ id: 'servicios' }])).toBe('')
  })
})
