// «Decile»: la frase para el cliente dice solo lo que la base contestó para ese registro, en «usted». Datos ficticios.
import { describe, it, expect } from 'vitest'
import type { QueAplicar } from '../../shared/api/club'
import { decileReferido, decileSocio } from './decile'

const res = (o: Partial<QueAplicar>): QueAplicar => ({ visita_id: 'v1', socio: 'Ana Ejemplo', estado: 'aplica', porcentaje: 15, cortesias: [],
  texto: '', avisos: [], repetida: false, promo: 'LC', ...o })
const cort = (nombre: string) => ({ id: nombre, codigo: '1', nombre, motivo: 'promo' })
const es = (o: Partial<QueAplicar>) => decileSocio(res(o), 'Ana Ejemplo').es

describe('decileSocio', () => {
  it.each<[string, Partial<QueAplicar>, string]>([
    ['descuento', {}, 'Gracias por venir, Ana. Hoy tiene 15 % de descuento.'],
    ['descuento y cortesía', { cortesias: [cort('Té frío')] }, 'Gracias por venir, Ana. Hoy tiene 15 % de descuento y una cortesía de la casa: Té frío.'],
    ['solo cortesías', { porcentaje: 0, cortesias: [cort('Té frío'), cort('Postre')] }, 'Gracias por venir, Ana. Hoy tiene 2 cortesías de la casa: Té frío y Postre.'],
    ['cortesía sin configurar: solo el descuento', { estado: 'pendiente_configuracion' }, 'Gracias por venir, Ana. Hoy tiene 15 % de descuento.'],
    ['primera vez', { primera_vez: true }, 'Gracias por venir, Ana. Ya quedó activa su cuenta del Local Club. Hoy tiene 15 % de descuento.'],
    ['ya lo usó', { visita_id: null, estado: 'ya_uso_hoy', porcentaje: 0, comida: 'almuerzo', vuelve: 'Vuelve a tenerlo en la cena, desde las 16:00.' },
      'Gracias por venir, Ana. Hoy ya usó su beneficio del almuerzo. Vuelve a tenerlo en la cena, desde las 16:00.'],
    ['va como invitado', { estado: 'como_invitado', porcentaje: 0 }, 'Gracias por venir, Ana. En esta cuenta ya hay un beneficio de socio, y se aplica una sola vez.'],
    ['paga con créditos', { estado: 'paga_con_creditos', porcentaje: 0 }, 'Gracias por venir, Ana. Esta cuenta se paga con créditos, así que no lleva descuento.'],
    ['sin promoción', { estado: 'sin_promocion', porcentaje: 0 }, 'Gracias por venir, Ana. En este momento no hay un beneficio vigente para socios.'],
    ['un estado que no conoce', { estado: 'otro' as QueAplicar['estado'] }, 'Gracias por venir, Ana.'],
  ])('%s', (_n, o, frase) => { expect(es(o)).toBe(frase) })

  it('sin beneficio no promete descuento ni cortesía, aunque la respuesta traiga un %', () => {
    for (const estado of ['ya_uso_hoy', 'como_invitado', 'paga_con_creditos', 'sin_promocion'] as const)
      expect(es({ estado, porcentaje: 15, cortesias: [cort('Té frío')] })).not.toMatch(/Hoy tiene|15 %|Té frío/)
  })
  it('nunca tutea ni vosea al cliente ni promete la próxima visita', () => {
    const todas = [...(['aplica', 'ya_uso_hoy', 'como_invitado', 'paga_con_creditos', 'sin_promocion'] as const).map(estado => es({ estado })),
      decileReferido('Lucía Ejemplo', '10').es]
    for (const t of todas) expect(t).not.toMatch(/\b(vos|tu|tus|tenés|tienes|usaste|te)\b|próxima/i)
  })
})

it('cupón y tarjeta: quién lo recomendó y el mismo % que se aplica', () => {
  expect(decileReferido('Lucía Ejemplo', '10')).toEqual({ en: 'Thank you for coming! Lucía Ejemplo recommended us, and today you have 10% off.',
    es: '¡Gracias por venir! Nos recomendó Lucía Ejemplo y hoy tiene 10 % de descuento.' })
})
