// Mig 283: el portal del encargado. La lectura descarta datos raros; los textos van de «usted» (lo revisa usted.test.ts
// con todas las claves) y nunca muestran datos de clientes (el equipo es nombre de pila y tarjetas).
import { test, expect } from 'vitest'
import { leerEncargado, textosEncargado } from './encargado'
import { TEXTOS } from './i18n'

const sec = {
  negocio: 'Tienda Ficticia', rol: 'encargado', desde: '2026-12-01T00:00:00Z', mes: '2026-12', meta: 10, tarjetas: 7,
  equipo: [{ nombre: 'Carla', tarjetas: 4 }, { nombre: 'Diego', tarjetas: 3 }, { nombre: '', tarjetas: 1 }],
  invitaciones: [{ mes: '2026-11', estado: 'usada', vence_en: '2027-01-10T18:00:00Z', integrantes: 4, usada_en: '2026-12-02T20:00:00Z' },
                 { mes: '2026-10', estado: 'raro', vence_en: 'x' }],
  beneficios: [{ mes: '2026-11', puesto: 2, beneficio: 'Cena para dos', entregado_en: '2026-12-05' }],
}

test('leerEncargado: varias secciones; descarta lo raro (nombre vacío, estado desconocido, sin meta)', () => {
  const l = leerEncargado([sec, { ...sec, negocio: 'Hotel Ficticio' }, { negocio: 'X', mes: '2026-12', meta: 0, tarjetas: 1 }, null, 'x'])
  expect(l.map(s => s.negocio)).toEqual(['Tienda Ficticia', 'Hotel Ficticio'])
  expect(l[0].equipo).toEqual([{ nombre: 'Carla', tarjetas: 4 }, { nombre: 'Diego', tarjetas: 3 }])
  expect(l[0].invitaciones).toHaveLength(1)
  expect(leerEncargado({ error: 'x' })).toEqual([])
})

test('textosEncargado: avance, lo que falta y lo ganado, en español y en inglés', () => {
  const [s] = leerEncargado([sec])
  const es = textosEncargado(s, TEXTOS.es, () => '10/01/2027')
  expect(es.avance).toBe('7 de 10 tarjetas este mes')
  expect(es.meta).toContain('Faltan 3 tarjetas')
  expect(es.ganado).toEqual(['Invitación grupal de noviembre: usada (4 integrantes).', 'Sorpresa por el top 3 de noviembre: Cena para dos.'])
  const en = textosEncargado({ ...s, tarjetas: 12 }, TEXTOS.en, () => '01/10/2027')
  expect(en.meta).toBe(TEXTOS.en.enc_meta_ok)
  expect(en.llenos).toBe(10)
})

test('invitación disponible: manda a generar el código para la caja, no a mostrar el QR (ronda 2 de la 283)', () => {
  const [s] = leerEncargado([{ ...sec, invitaciones: [{ mes: '2026-12', estado: 'disponible', vence_en: '2027-02-15T18:00:00Z' }] }])
  const es = textosEncargado(s, TEXTOS.es, () => '15/02/2027').ganado[0]
  const en = textosEncargado(s, TEXTOS.en, () => '02/15/2027').ganado[0]
  expect(es).toContain('genere el código para la caja'); expect(es).not.toMatch(/\bQR\b/)
  expect(en).toContain('create the code for the register'); expect(en).not.toMatch(/\bQR\b/)
})
