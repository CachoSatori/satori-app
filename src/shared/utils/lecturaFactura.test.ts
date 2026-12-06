// (5-dic) Chequeos de la lectura: clave FE (formato y coincidencia con lo leído) y aviso de calidad. Datos ficticios.
import { describe, it, expect } from 'vitest'
import { revisarClaveFE, avisoClaveFE, avisoLectura, msgSinLectura } from './lecturaFactura'

// 506 · 20-06-26 · cédula 3101000000 (12 con ceros) · consecutivo 001 00001 01 0000000123 · situación 1 · seguridad
const CLAVE = '506' + '200626' + '003101000000' + '00100001010000000123' + '1' + '00000001'
const base = { clave_fe: CLAVE, fecha: '2026-06-20', proveedor_cedula: '3-101-000000', numero_documento: '00100001010000000123' }

describe('revisarClaveFE', () => {
  it('la clave de prueba tiene 50 dígitos', () => { expect(CLAVE).toHaveLength(50) })

  it('sin clave → null (nada que revisar)', () => {
    expect(revisarClaveFE({ ...base, clave_fe: null })).toBeNull()
    expect(revisarClaveFE({ ...base, clave_fe: '  ' })).toBeNull()
    expect(revisarClaveFE(null)).toBeNull()
  })

  it('clave coherente con lo leído → sin motivos', () => {
    expect(revisarClaveFE(base)).toEqual([])
    expect(avisoClaveFE(base)).toBeNull()
  })

  it('tolera espacios y guiones de la lectura', () => {
    expect(revisarClaveFE({ ...base, clave_fe: CLAVE.replace(/(\d{10})/g, '$1 ') })).toEqual([])
  })

  it('largo distinto de 50 → «largo» (y no compara lo demás)', () => {
    expect(revisarClaveFE({ ...base, clave_fe: CLAVE.slice(0, 49) })).toEqual(['largo'])
    expect(revisarClaveFE({ ...base, clave_fe: CLAVE + '1' })).toEqual(['largo'])
  })

  it('no empieza con 506 → «pais»', () => {
    expect(revisarClaveFE({ ...base, clave_fe: '507' + CLAVE.slice(3) })).toEqual(['pais'])
  })

  it('letras en la clave → «formato»', () => {
    expect(revisarClaveFE({ ...base, clave_fe: CLAVE.slice(0, 49) + 'O' })).toEqual(['formato', 'largo'])
  })

  it('fecha dentro de la clave imposible → «fecha_invalida»', () => {
    const mala = CLAVE.slice(0, 3) + '320626' + CLAVE.slice(9)
    expect(revisarClaveFE({ ...base, clave_fe: mala })).toEqual(['fecha_invalida'])
  })

  it('fecha leída distinta → «fecha»; se compara contra fecha_leida (la `fecha` ya viene de la clave)', () => {
    expect(revisarClaveFE({ ...base, fecha: '2026-06-21' })).toEqual(['fecha'])
    expect(revisarClaveFE({ ...base, fecha: '2026-06-20', fecha_leida: '2026-06-18' })).toEqual(['fecha'])
    expect(revisarClaveFE({ ...base, fecha: '2026-06-20', fecha_leida: null })).toEqual([])   // no se leyó fecha
  })

  it('(ronda 2) fecha leída que no es ISO → no se compara ni se marca', () => {
    expect(revisarClaveFE({ ...base, fecha_leida: '21/06/2026' })).toEqual([])
    expect(revisarClaveFE({ ...base, fecha_leida: '2026-02-30' })).toEqual([])
    expect(revisarClaveFE({ ...base, fecha_leida: 'junio' })).toEqual([])
  })

  it('(ronda 2) con el aviso de fecha ya a la vista, «Revisar clave» no repite la fecha (el resto sí)', () => {
    const ex = { ...base, fecha_leida: '2026-06-18' }
    expect(avisoClaveFE(ex)).toBe('Revisar clave: la fecha de la clave no coincide con la fecha leída.')
    expect(avisoClaveFE(ex, { fechaYaAvisada: true })).toBeNull()
    expect(avisoClaveFE({ ...ex, proveedor_cedula: '9' }, { fechaYaAvisada: true }))
      .toBe('Revisar clave: la cédula de la clave no coincide con la cédula leída.')
  })

  it('día y mes invertidos en la lectura no es error de clave', () => {
    const clave = CLAVE.slice(0, 3) + '091126' + CLAVE.slice(9)   // 9-nov-26
    expect(revisarClaveFE({ ...base, clave_fe: clave, fecha: '2026-09-11' })).toEqual([])
  })

  it('cédula distinta → «cedula»; sin cédula leída no se compara', () => {
    expect(revisarClaveFE({ ...base, proveedor_cedula: '3-101-000001' })).toEqual(['cedula'])
    expect(revisarClaveFE({ ...base, proveedor_cedula: '1234567890123' })).toEqual(['cedula'])
    expect(revisarClaveFE({ ...base, proveedor_cedula: null })).toEqual([])
  })

  it('consecutivo: 20 dígitos exactos; número corto contra los últimos 10', () => {
    expect(revisarClaveFE({ ...base, numero_documento: '00100001010000000124' })).toEqual(['consecutivo'])
    expect(revisarClaveFE({ ...base, numero_documento: '123' })).toEqual([])
    expect(revisarClaveFE({ ...base, numero_documento: '0000000123' })).toEqual([])
    expect(revisarClaveFE({ ...base, numero_documento: '124' })).toEqual(['consecutivo'])
    expect(revisarClaveFE({ ...base, numero_documento: '00200001010000000123' })).toEqual(['consecutivo'])
    expect(revisarClaveFE({ ...base, numero_documento: null })).toEqual([])
  })

  it('varios motivos juntos, en texto para la pantalla', () => {
    expect(avisoClaveFE({ ...base, proveedor_cedula: '9', numero_documento: '9' }))
      .toBe('Revisar clave: la cédula de la clave no coincide con la cédula leída; el consecutivo de la clave no coincide con el número leído.')
  })
})

describe('avisoLectura', () => {
  it('requiere_revision con confianza alta → «Requiere revisión», no «Confianza baja»', () => {
    const t = avisoLectura({ confianza: 0.95, requiere_revision: true })
    expect(t).toMatch(/^Requiere revisión — /)
    expect(t).not.toMatch(/Confianza baja/)
  })
  it('confianza baja sin requiere_revision → «Confianza baja»', () => {
    expect(avisoLectura({ confianza: 0.3 })).toMatch(/^Confianza baja — /)
  })
  it('las dos cosas → lo dice con las dos', () => {
    expect(avisoLectura({ confianza: 0.3, requiere_revision: true })).toMatch(/^Requiere revisión y la confianza es baja/)
  })
  it('borde: 0.5 no es baja; sin confianza cuenta como baja', () => {
    expect(avisoLectura({ confianza: 0.5 })).toBeNull()
    expect(avisoLectura({ confianza: 0.49 })).toMatch(/Confianza baja/)
    expect(avisoLectura({})).toMatch(/Confianza baja/)
    expect(avisoLectura(null)).toBeNull()
  })
})

describe('msgSinLectura (Caja y Bandeja, el mismo texto)', () => {
  it('distingue falla de «no vio factura» y dice que no se guardó nada', () => {
    expect(msgSinLectura(true)).toContain('falló la lectura')
    expect(msgSinLectura(false)).toContain('La IA no encontró una factura')
    for (const f of [true, false]) expect(msgSinLectura(f)).toContain('No se guardó nada todavía')
  })
})
