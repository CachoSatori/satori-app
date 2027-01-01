// Propinas: hasta las 06:00 CR se propone ayer si a ayer le falta ESE turno.
import { it, expect } from 'vitest'
import { fechaPropuesta } from './fechaPropuesta'
import { relojCaja } from '../../shared/utils/jornada'
import type { TipSession } from '../../shared/types/database'

const t = (session_date: string, shift_type: string, location_id = 'santa-teresa') => ({ session_date, shift_type, location_id } as unknown as TipSession)
const f = (hora: string, turno: 'AM' | 'PM', sessions: TipSession[] = [], dia = '2027-01-01') =>
  fechaPropuesta({ reloj: relojCaja(new Date(`${dia}T${hora}:00-06:00`)), turno, sessions })

it.each([['00:30', '2026-12-31'], ['05:59', '2026-12-31'], ['06:00', '2027-01-01'], ['12:00', '2027-01-01']])('%s sin la Noche de ayer → %s', (h, esperada) =>
  expect(f(h, 'PM', [t('2026-12-31', 'AM')])).toBe(esperada))
it('ayer ya tiene ese turno → hoy', () => expect(f('00:30', 'PM', [t('2026-12-31', 'PM')])).toBe('2027-01-01'))
it('ese turno en otro local no cuenta', () => expect(f('00:30', 'PM', [t('2026-12-31', 'PM', 'nosara')])).toBe('2026-12-31'))
it('fin de mes', () => expect(f('00:30', 'PM', [], '2026-12-01')).toBe('2026-11-30'))
