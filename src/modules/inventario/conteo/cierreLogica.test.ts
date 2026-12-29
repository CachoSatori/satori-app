// El plazo y «falta cerrar»: lo que dice la pantalla es lo que hace la base (307 y 244).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { faltaCerrar, parsearVer, textoPlazo, ultimoDia } from './cierreLogica'

const SQL = (f: string) => readFileSync(join(__dirname, '../../../../supabase/migrations', f), 'utf8').replace(/\s+/g, ' ')
/** Las dos reglas de la base, en JS: la fecha de conteo de un día (244) y si todavía se puede contar esa fecha (307). */
const mas = (f: string, n: number) => { const d = new Date(`${f}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const fechaConteo = (dia: string) => { const w = (new Date(`${dia}T00:00:00Z`).getUTCDay() + 6) % 7; return [mas(dia, -w), `${dia.slice(0, 8)}01`].sort()[1] }
const contable = (fecha: string, hoy: string) => fechaConteo(hoy) === fecha && hoy <= mas(fecha, 1)

describe('plazo', () => {
  it('la base sigue diciendo lo mismo', () => {
    expect(SQL('307_conteo_cierre_jefe.sql')).toContain('select public._inv_conteo_fecha(public._inv_hoy_cr()) = p_fecha and public._inv_hoy_cr() <= p_fecha + 1')
    expect(SQL('244_inv_conteo_esquema.sql')).toContain("select greatest(p_dia - (extract(isodow from p_dia)::int - 1), date_trunc('month', p_dia)::date)")
  })
  it('el último día es el último en que la base deja contar, en cada conteo de dos años', () => {
    for (let d = '2026-01-01'; d < '2028-01-01'; d = mas(d, 1)) {
      if (fechaConteo(d) !== d) continue
      const u = ultimoDia(d)
      expect([d, contable(d, u), contable(d, mas(u, 1))]).toEqual([d, true, false])
    }
    expect(ultimoDia('2026-12-28')).toBe('2026-12-29')
    expect(ultimoDia('2026-11-01')).toBe('2026-11-01')      // domingo 1: el lunes ya empieza otro
    expect(ultimoDia('2026-08-31')).toBe('2026-08-31')      // lunes 31: el 1 ya empieza otro
  })
  it('lo dice en el momento justo; vencido, se cierra igual con lo que hay', () => {
    expect(textoPlazo('2026-12-28', '2026-12-28')).toMatch(/hasta mañana, martes 29 de diciembre, a la medianoche/)
    expect(textoPlazo('2026-12-28', '2026-12-29')).toMatch(/hasta hoy a la medianoche/)
    expect(textoPlazo('2026-12-28', '2026-12-30')).toMatch(/venció el martes 29 de diciembre\. Cerralo con lo que hay/)
  })
})

it('falta cerrar: solo con todos los lugares mandados, sin cierre y si queda algo que valga por cerrar', () => {
  const v = (estados: string[], cierre: object | null = null) => faltaCerrar(parsearVer({ disponible: true, cierre, resumen: { lugares: estados.map((estado, i) => ({ id: `${i}`, estado, faltan: ['a'] })) } }))
  expect(v(['listo', 'a_medias'])).toEqual({ lugares: 2, sinNumero: 2 })
  expect(v(['listo', 'vale'])).not.toBeNull()
  for (const e of ['sin_contar', 'reconteo', 'vale_reconteo']) expect(v(['listo', e])).toBeNull()
  expect(v(['vale', 'vale'])).toBeNull()
  expect(v([])).toBeNull()
  expect(v(['listo'], { id: 'c' })).toBeNull()
  expect(v(['listo'], { id: 'c', reabierto: { en: 'x' } })).not.toBeNull()
})
