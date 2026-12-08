// Mig 239 — medidor «Cobertura de fotos»: lectura de la respuesta, totales, porcentajes y ventana (datos ficticios).
import { describe, expect, it } from 'vitest'
import { CAMPOS_SEMANA, parsearCobertura, pct, totalCobertura, ultimoDia, validarVentana, ventanaPorDefecto } from './cobertura'

const fila = (semana: string, extra: Record<string, unknown> = {}) =>
  ({ semana, ...Object.fromEntries(CAMPOS_SEMANA.map(c => [c, 1])), ...extra })

describe('parsearCobertura', () => {
  it('lee las semanas, ordena y descarta lo que no es una semana', () => {
    const r = parsearCobertura([fila('2026-11-09'), fila('2026-11-02', { docs: '7', a_docs: null }), { semana: 'x' }, null, 3])
    expect(r.map(s => s.semana)).toEqual(['2026-11-02', '2026-11-09'])
    expect(r[0].docs).toBe(7)
    expect(r[0].a_docs).toBe(0)   // nunca inventa: lo que no es número queda en 0
  })
  it('una respuesta que no es lista da lista vacía', () => {
    expect(parsearCobertura({ error: 'x' })).toEqual([])
    expect(parsearCobertura(null)).toEqual([])
  })
})

describe('totalCobertura y pct', () => {
  it('suma cada campo de todas las semanas', () => {
    const t = totalCobertura(parsearCobertura([fila('2026-11-02', { docs: 3 }), fila('2026-11-09', { docs: 4 })]))
    expect(t.docs).toBe(7)
    expect(t.b_otra_cedula).toBe(2)
  })
  it('porcentaje con un decimal y «—» sin base', () => {
    expect(pct(1, 3)).toMatch(/^33[,.]3 %$/)
    expect(pct(0, 0)).toBe('—')
  })
})

describe('ventana', () => {
  it('por defecto: desde el lunes de hace 3 semanas hasta mañana (exclusivo)', () => {
    expect(ventanaPorDefecto('2026-12-08')).toEqual({ desde: '2026-11-16', hasta: '2026-12-09' })   // martes
    expect(ventanaPorDefecto('2026-12-07')).toEqual({ desde: '2026-11-16', hasta: '2026-12-08' })   // lunes
    expect(ventanaPorDefecto('2026-12-13')).toEqual({ desde: '2026-11-16', hasta: '2026-12-14' })   // domingo
    expect(ultimoDia('2026-12-01')).toBe('2026-11-30')
  })
  it('valida como la base: desde < hasta y 92 días como máximo', () => {
    expect(validarVentana('2026-11-01', '2026-11-23')).toBeNull()
    expect(validarVentana('2026-11-23', '2026-11-01')).toMatch(/después/)
    expect(validarVentana('2026-09-01', '2026-12-03')).toMatch(/92/)
    expect(validarVentana('2026-09-01', '2026-12-02')).toBeNull()
    expect(validarVentana('', '2026-12-02')).toMatch(/fechas/)
  })
})
