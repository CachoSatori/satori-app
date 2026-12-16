// Copia al contador (pedido del dueño, 16-dic-2026): secreto opcional VENTAS_DIA_CC_EMAIL. Datos ficticios.
import { describe, it, expect } from 'vitest'
import { copiasDe, cuerpoResend, logCopias, SECRETO_COPIAS } from './destinatario.ts'

const PRINCIPAL = 'reportes@ejemplo.test'
const CONTADOR = 'contador@ejemplo.test'
const OTRO = 'auditor@ejemplo.test'
const DESDE = 'Satori <remitente@ejemplo.test>'
const CORREO = { subject: 'Ventas', html: '<p>x</p>', attachments: [{ filename: 'a.xlsx', content: 'QQ==' }] }

function enviarCon(valor: string | undefined) {
  const c = copiasDe(valor, PRINCIPAL)
  return { c, cuerpo: cuerpoResend(DESDE, PRINCIPAL, c.copias, CORREO), log: logCopias(valor, c) }
}

describe('copia al contador (VENTAS_DIA_CC_EMAIL)', () => {
  it('el nombre del secreto es el pactado', () => {
    expect(SECRETO_COPIAS).toBe('VENTAS_DIA_CC_EMAIL')
  })
  it('con el secreto: el principal en to y el contador en cc; sin log de aviso', () => {
    const { cuerpo, log } = enviarCon(`  ${CONTADOR} `)
    expect(cuerpo.to).toEqual([PRINCIPAL])
    expect(cuerpo.cc).toEqual([CONTADOR])
    expect(cuerpo.attachments).toEqual([{ filename: 'a.xlsx', content: 'QQ==' }])
    expect(log).toBeNull()
  })
  it('sin el secreto: sale igual al principal, sin cc, y el log dice «sin_configurar»', () => {
    for (const v of [undefined, '', '   ']) {
      const { cuerpo, log } = enviarCon(v)
      expect(cuerpo.to).toEqual([PRINCIPAL])
      expect('cc' in cuerpo).toBe(false)
      expect(log).toMatchObject({ secreto: 'VENTAS_DIA_CC_EMAIL', estado: 'sin_configurar', copias: 0 })
    }
  })
  it('con valor inválido: sale igual al principal, sin cc, log claro y sin mostrar el valor', () => {
    for (const v of ['sin-arroba', 'a@b', 'x y@ejemplo.test', ';;']) {
      const { cuerpo, log } = enviarCon(v)
      expect(cuerpo.to).toEqual([PRINCIPAL])
      expect('cc' in cuerpo).toBe(false)
      expect(log).toMatchObject({ estado: 'sin_copias_validas', copias: 0, invalidas: 1 })
      expect(JSON.stringify(log)).not.toContain(v)
    }
  })
  it('con el mismo correo que el principal (aun con otras mayúsculas): no se duplica', () => {
    const { c, cuerpo, log } = enviarCon(PRINCIPAL.toUpperCase())
    expect(c).toEqual({ copias: [], invalidas: 0, repetidas: 1 })
    expect('cc' in cuerpo).toBe(false)
    expect(log).toMatchObject({ estado: 'sin_copias_validas', repetidas: 1 })
  })
  it('con una lista: todas las válidas en cc, sin repetidas ni el principal; las inválidas se descartan y se avisan', () => {
    const { c, cuerpo, log } = enviarCon(`${CONTADOR}, ${OTRO},${CONTADOR}, ${PRINCIPAL}, roto@, `)
    expect(cuerpo.to).toEqual([PRINCIPAL])
    expect(cuerpo.cc).toEqual([CONTADOR, OTRO])
    expect(c).toEqual({ copias: [CONTADOR, OTRO], invalidas: 1, repetidas: 2 })
    expect(log).toMatchObject({ estado: 'parcial', copias: 2, invalidas: 1, repetidas: 2 })
    expect(JSON.stringify(log)).not.toMatch(/@/)
  })
  it('una lista solo válida no deja log de aviso', () => {
    expect(enviarCon(`${CONTADOR},${OTRO}`).log).toBeNull()
  })
})
