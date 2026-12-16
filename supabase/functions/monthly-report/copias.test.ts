// Copia al contador SOLO en la quincena (pedido del dueño, 16-dic-2026): secreto opcional VENTAS_DIA_CC_EMAIL.
// Datos ficticios.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { ccDelPeriodo, copiasDe, cuerpoResend, logCopias, SECRETO_COPIAS } from './destinatario.ts'

const PRINCIPAL = 'reportes@ejemplo.test'
const CONTADOR = 'contador@ejemplo.test'
const OTRO = 'auditor@ejemplo.test'
const DESDE = 'Satori <remitente@ejemplo.test>'

function cuerpo(periodo: string, valor: string | undefined) {
  const c = copiasDe(valor, PRINCIPAL)
  return { c, b: cuerpoResend(DESDE, PRINCIPAL, ccDelPeriodo(periodo, c.copias), 'Asunto', '<p>x</p>'), log: logCopias(valor, c) }
}

describe('monthly-report: copia al contador', () => {
  it('mismo secreto que ventas-dia-contador', () => expect(SECRETO_COPIAS).toBe('VENTAS_DIA_CC_EMAIL'))
  it('quincena con el secreto → contador en cc', () => {
    const { b, log } = cuerpo('quincena', CONTADOR)
    expect(b).toEqual({ from: DESDE, to: [PRINCIPAL], cc: [CONTADOR], subject: 'Asunto', html: '<p>x</p>' })
    expect(log).toBeNull()
  })
  it('mensual con el secreto → sin cc (el mensual no cambia)', () => {
    expect('cc' in cuerpo('mes', CONTADOR).b).toBe(false)
  })
  it('quincena sin el secreto → solo el principal, log sin_configurar', () => {
    const { b, log } = cuerpo('quincena', undefined)
    expect('cc' in b).toBe(false)
    expect(log).toMatchObject({ estado: 'sin_configurar' })
  })
  it('quincena con valor inválido → solo el principal, log sin la dirección', () => {
    const { b, log } = cuerpo('quincena', 'no-es-correo')
    expect('cc' in b).toBe(false)
    expect(log).toMatchObject({ estado: 'sin_copias_validas', invalidas: 1 })
    expect(JSON.stringify(log)).not.toContain('no-es-correo')
  })
  it('quincena con el mismo correo que el principal → no se duplica', () => {
    expect('cc' in cuerpo('quincena', ` ${PRINCIPAL.toUpperCase()} `).b).toBe(false)
  })
  it('quincena con una lista → todas las válidas, sin repetir', () => {
    expect(cuerpo('quincena', `${CONTADOR},${OTRO}, ${CONTADOR}`).b.cc).toEqual([CONTADOR, OTRO])
  })
})

describe('guarda estática de index.ts (copias)', () => {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'index.ts'), 'utf8')
  const codigo = src.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n')
  it('el cc sale de ccDelPeriodo con el período del plan y va en los dos envíos', () => {
    expect(codigo).toMatch(/const COPIAS\s+= copiasDe\(CC_CRUDO, TO_EMAIL\)/)
    expect(codigo).toMatch(/const cc = ccDelPeriodo\(plan\.periodo, COPIAS\.copias\)/)
    expect(codigo).toMatch(/await send\(plan\.asuntoVentas, html, cc\)/)
    expect(codigo).toMatch(/await send\(plan\.asuntoPropinas, html, cc\)/)
    expect(codigo).toMatch(/JSON\.stringify\(cuerpoResend\(FROM_EMAIL, TO_EMAIL, cc, subject, html\)\)/)
  })
  it('el error de Resend va al log solo con status y código, sin su cuerpo (podría traer direcciones)', () => {
    expect(codigo).not.toMatch(/Resend: \$\{JSON\.stringify/)
    expect(codigo).toMatch(/throw new Error\(`Resend: HTTP \$\{res\.status\} \$\{String\(d\.name \?\? ''\)\.replace\(\/\[\^a-z_\]\/gi, ''\)\.slice\(0, 40\)\}`\.trim\(\)\)/)
  })
})
