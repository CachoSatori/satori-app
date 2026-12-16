// Orquestación sin red: dry_run arma todo y NO manda; la corrida real manda UN correo con los dos
// adjuntos; sin destinatario no lee ni manda; parámetros inválidos → 400; la respuesta no trae plata.
import { describe, it, expect, vi } from 'vitest'
vi.mock('../../../src/shared/api/supabase', () => ({ supabase: null }))
import * as app from '../../../src/modules/ventas/ventasDiaContadorPuro'
import { procesar, marcaCR, type Dependencias } from './proceso.ts'
import type { Correo } from './correo.ts'
import type { LogicaApp } from './detalle.ts'
import { diasFicticios } from './pruebas.fixtures.ts'
import { armarPropinas, ERROR_LOCAL, type Propinas } from './propinas.ts'

function deps(over: Partial<Dependencias> = {}) {
  const enviados: Correo[] = []
  const lecturas: Array<{ rango: { desde: string; hasta: string }; local: string }> = []
  const d: Dependencias = {
    logica: app as unknown as LogicaApp,
    leerDias: async (rango, local) => { lecturas.push({ rango, local }); return diasFicticios(['2026-11-02', '2026-11-09']) },
    leerPropinas: async (rango) => armarPropinas(
      [{ id: 's1', session_date: '2026-11-02', pool_total_crc: 1000 }],
      [{ session_id: 's1', employee_id: 'e1', payout_crc: 1000, hours_worked: 6, covered_role: null }],
      [{ id: 'e1', full_name: 'Ana Ficticia', role: 'salonero', is_active: true }], rango),
    enviar: async (c) => { enviados.push(c) },
    hayDestinatario: true,
    ahora: new Date('2026-11-16T13:00:00Z'),   // el cron del 16, 07:00 CR
    ...over,
  }
  return { d, enviados, lecturas }
}

describe('procesar', () => {
  it('dry_run: arma y responde el resumen, sin mandar', async () => {
    const { d, enviados, lecturas } = deps()
    const r = await procesar({ dry_run: true }, d)
    expect(r.status).toBe(200)
    expect(enviados).toEqual([])
    expect(lecturas).toEqual([{ rango: { desde: '2026-11-01', hasta: '2026-11-15' }, local: 'santa-teresa' }])
    expect(r.body).toMatchObject({ ok: true, dry_run: true, enviado: false, quincena: '2026-11-1', dias: 15, dias_con_ventas: 2, fuente: 'pos' })
    const adj = (r.body as { adjuntos: Array<{ archivo: string; bytes: number; sha256: string }> }).adjuntos
    expect(adj.map(a => a.archivo)).toEqual(['satori_ventas_dia_santa-teresa_2026-11-1.xlsx', 'satori_ventas_dia_santa-teresa_2026-11-1.csv', 'satori_propinas_santa-teresa_2026-11-1.xlsx'])
    for (const a of adj) { expect(a.bytes).toBeGreaterThan(100); expect(a.sha256).toMatch(/^[0-9a-f]{64}$/) }
  })

  it('dry_run funciona aunque falte el destinatario (no manda)', async () => {
    const { d } = deps({ hayDestinatario: false })
    expect((await procesar({ dry_run: true }, d)).status).toBe(200)
  })

  it('corrida real: UN correo con asunto, totales en el cuerpo y los tres adjuntos (ventas xlsx/csv + propinas)', async () => {
    const { d, enviados } = deps({ ahora: new Date('2026-12-01T13:00:00Z') })
    const r = await procesar({}, d)
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ enviado: true, quincena: '2026-11-2', desde: '2026-11-16', hasta: '2026-11-30', dias: 15 })
    expect(enviados.length).toBe(1)
    const c = enviados[0]
    expect(c.subject).toMatch(/^Satori · Ventas por día 16–30 de noviembre de 2026 · Santa Teresa · neta ₡[\d.]+$/)
    expect(c.html).toContain('Venta neta')
    expect(c.attachments.map(a => a.filename)).toEqual(['satori_ventas_dia_santa-teresa_2026-11-2.xlsx', 'satori_ventas_dia_santa-teresa_2026-11-2.csv', 'satori_propinas_santa-teresa_2026-11-2.xlsx'])
    // Quincena 2 sin turnos en el fixture (el turno es del 2): el correo lo dice y el Excel va vacío.
    expect(c.html).toContain('sin turnos cerrados en la quincena')
    expect(r.body).toMatchObject({ propinas: { estado: 'ok', turnos: 0, personas: 0 } })
    // El CSV adjunto, decodificado, empieza con BOM y el encabezado.
    const csv = new TextDecoder('utf-8', { ignoreBOM: true }).decode(Uint8Array.from(atob(c.attachments[1].content), ch => ch.charCodeAt(0)))
    expect(csv.startsWith('\uFEFF#,Fecha,Día,Venta bruta')).toBe(true)
  })

  it('propinas: con turnos el correo nombra el adjunto (sin nombres en el cuerpo); la respuesta solo trae conteos', async () => {
    const { d, enviados } = deps()
    const r = await procesar({}, d)
    expect(r.body).toMatchObject({ propinas: { estado: 'ok', turnos: 1, personas: 1, cuadra_con_pozo: true, sin_dato: 0 } })
    expect(enviados[0].html).toContain('satori_propinas_santa-teresa_2026-11-1.xlsx')
    expect(enviados[0].html).not.toContain('Ana Ficticia')
    expect(JSON.stringify(r.body)).not.toContain('Ana Ficticia')
  })

  it('propinas que fallan: el correo de ventas sale igual, sin ese adjunto, y la respuesta lo dice', async () => {
    const { d, enviados } = deps({ leerPropinas: async () => { throw new Error('lectura tip_entries: caída') } })
    const r = await procesar({}, d)
    expect(r.status).toBe(200)
    expect(enviados[0].attachments.map(a => a.filename)).toHaveLength(2)
    expect(enviados[0].html).toContain('no se pudo armar el Excel')
    expect(r.body).toMatchObject({ propinas: { estado: 'error_lectura' } })
  })

  it('Excel de propinas que no se arma: el correo sale con los adjuntos de ventas y una línea de aviso', async () => {
    const roto = { filas: [{ nombre: 'X', baja: false, turnos: 1, dias: 1, horas: 1, porRol: null, total: 1 }], roles: ['salonero'],
      turnos: 1, pagado: 1, pozo: 1, pozoSinDato: 0, sinDato: 0 } as unknown as Propinas
    const { d, enviados } = deps({ leerPropinas: async () => roto })
    const r = await procesar({}, d)
    expect(r.status).toBe(200)
    expect(enviados[0].attachments.map(a => a.filename)).toEqual(['satori_ventas_dia_santa-teresa_2026-11-1.xlsx', 'satori_ventas_dia_santa-teresa_2026-11-1.csv'])
    expect(enviados[0].html).toContain('no se pudo armar el Excel')
    expect(r.body).toMatchObject({ propinas: { estado: 'error_armado' } })
  })

  it('rótulo del error: solo «local sin coincidencia» es error_local; una caída al leer locations es de lectura', async () => {
    const con = (msg: string) => deps({ leerPropinas: async () => { throw new Error(msg) } }).d
    expect((await procesar({}, con(ERROR_LOCAL))).body).toMatchObject({ propinas: { estado: 'error_local' } })
    expect((await procesar({}, con('lectura locations: canceling statement (local timeout)'))).body).toMatchObject({ propinas: { estado: 'error_lectura' } })
  })

  it('sin destinatario (corrida real): 500 y no lee ni manda', async () => {
    const { d, enviados, lecturas } = deps({ hayDestinatario: false })
    const r = await procesar({}, d)
    expect(r).toMatchObject({ status: 500, body: { code: 'falta_destinatario' } })
    expect(enviados.length + lecturas.length).toBe(0)
  })

  it('parámetros inválidos → 400 sin leer', async () => {
    const { d, lecturas } = deps()
    for (const b of [null, [], 'x', { dry_run: 'si' }, { local: 'Santa Teresa' }, { local: 3 }, { quincena: '2026-11' }, { quincena: '2026-11-2' }]) {
      expect((await procesar(b, d)).status).toBe(400)
    }
    expect(lecturas).toEqual([])
  })

  it('otro local y una quincena pasada se pueden pedir', async () => {
    const { d, lecturas } = deps()
    const r = await procesar({ dry_run: true, local: 'nosara', quincena: '2026-10-2' }, d)
    expect(r.status).toBe(200)
    expect(lecturas[0]).toEqual({ rango: { desde: '2026-10-16', hasta: '2026-10-31' }, local: 'nosara' })
  })

  it('la respuesta no trae montos (SEC-02): ningún número de plata del correo aparece', async () => {
    const { d, enviados } = deps()
    const r = await procesar({}, d)
    const json = JSON.stringify(r.body)
    const neta = enviados[0].subject.match(/neta ₡([\d.]+)/)![1].replace(/\./g, '')
    expect(json).not.toContain(neta)
    expect(json).not.toMatch(/₡/)
  })

  it('marcaCR: hora de Costa Rica sin toLocaleString', () => {
    expect(marcaCR(new Date('2026-12-01T05:30:00Z'))).toBe('2026-11-30 23:30')
  })
})
