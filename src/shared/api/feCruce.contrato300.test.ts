// Mig 300 — las exactas se unen solas. Frena:
//   · que la pantalla deje de usar la función que une, o que una falla de esa la deje sin cruce;
//   · que la base mande un tipo o motivo que la app no conoce (los avisos de pago repetido se perderían callados);
//   · que la 300 abra una interna, pierda la guarda, o que la vuelta atrás no devuelva fe_pago_exactas letra por letra.
import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sb = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock('./supabase', () => ({ supabase: sb }))
import { getCruceAlDia } from './feCruce'
import { parsearPagoExactas, parsearUnionesApp, sugerirPagoAgrupado, textoOtroPago, textoPagoSuelto, type Conciliacion } from '../fe/cruce'

const leer = (r: string) => fs.readFileSync(path.resolve(__dirname, '../../..', r), 'utf8')
const m300 = leer('supabase/migrations/300_fe_exactas_solas.sql'), m264 = leer('supabase/migrations/264_fe_pago_exacta_1a1.sql'), atras = leer('scripts/sql/300_rollback.sql')
const cuerpo = (s: string, fn: string) => { const i = s.indexOf(`function public.${fn}(`); return s.slice(s.indexOf('$function$', i), s.indexOf('$function$;', i)) }

const par = (o: object) => ({ movimiento: 'm2', comprobante: 'f1', moneda: 'CRC', monto: 7700, esperado: 7700, dias: 2, fecha_pago: '2026-12-10', fecha_fe: '2026-12-08', n_pagos: 2, ...o })
const cruce = { hoy: '2026-12-21', rol: 'owner', comprobantes: [], recepciones: [] }

describe('getCruceAlDia', () => {
  beforeEach(() => { sb.rpc.mockReset() })
  it('une y lee en UNA llamada', async () => {
    sb.rpc.mockResolvedValue({ data: { cruce, pares: [par({ tipo: 'exacta' })], grupos_app: [{ movimiento: 'm1', comprobante: 'f1' }], soltadas: [] }, error: null })
    const r = await getCruceAlDia(null)
    expect(sb.rpc.mock.calls).toEqual([['fe_pago_exactas_unir', { p_local: null }]])
    expect(r.ok && r.data.app.has('m1') && r.data.exactas?.get('m2')?.tipo).toBe('exacta')
  })
  it('«releer»: vuelve a llamar hasta tener el cruce, con tope', async () => {
    sb.rpc.mockResolvedValueOnce({ data: { releer: true, unidas: 0, soltadas_ahora: 1 }, error: null }).mockResolvedValueOnce({ data: { releer: true, unidas: 1 }, error: null })
      .mockResolvedValueOnce({ data: { cruce, pares: [], error_unir: '55P03' }, error: null })
    const r = await getCruceAlDia(null)
    expect(sb.rpc.mock.calls.map(c => c[0])).toEqual(Array(3).fill('fe_pago_exactas_unir'))
    expect(r.ok && r.data.errorUnir).toBe('55P03')
    sb.rpc.mockReset(); sb.rpc.mockImplementation(async (fn: string) => ({ data: fn === 'fe_pago_exactas_unir' ? { releer: true } : { cruce, pares: [] }, error: null }))
    const n = await getCruceAlDia(null)
    expect(sb.rpc.mock.calls.length).toBe(7)
    expect(n.ok && n.data.errorUnir).toBeNull()
  })
  it('si no puede unir, lee como la 264; si tampoco, el cruce solo; si nada, el error', async () => {
    const falla = { data: null, error: { code: 'PGRST202' } }
    sb.rpc.mockResolvedValueOnce(falla).mockResolvedValueOnce({ data: { cruce, pares: [par({ tipo: 'ya_unida', otro_monto: 7700 })] }, error: null })
    const a = await getCruceAlDia('x')
    expect(sb.rpc.mock.calls[1]).toEqual(['fe_pago_exactas', { p_local: 'x', p_con_cruce: true }])
    expect(a.ok && a.data.exactas?.get('m2')?.tipo).toBe('ya_unida')
    expect(a.ok && a.data.errorUnir).toBe('sin respuesta')
    sb.rpc.mockReset(); sb.rpc.mockResolvedValueOnce(falla).mockResolvedValueOnce(falla).mockResolvedValueOnce({ data: cruce, error: null })
    const b = await getCruceAlDia(null)
    expect(b.ok && b.data.exactas === null && b.data.conc.hoy).toBe('2026-12-21')
    sb.rpc.mockReset(); sb.rpc.mockResolvedValue(falla)
    expect((await getCruceAlDia(null)).ok).toBe(false)
  })
})

describe('avisos', () => {
  const conc = { comprobantes: [], recepciones: [{ movimiento: 'm2', comprobante_id: 'f1' }] } as unknown as Conciliacion
  it('«ya_unida» manda aunque la foto del pago esté cruzada', () => {
    const ex = parsearPagoExactas({ pares: [par({ tipo: 'ya_unida', otro_fecha: '2026-12-08', otro_monto: 7700, otro_estado: 'aprobado' })] })
    expect(sugerirPagoAgrupado({ id: 'm2', supplier_id: 's' }, conc, ex)).toEqual({ tipo: 'ya_unida', id: 'f1', n: 2, otro: { fecha: '2026-12-08', monto: 7700, moneda: 'CRC', pagado: true } })
  })
  it('un tipo que no se conoce sigue siendo «empate» (así lo lee una app de antes de la 300)', () => {
    expect(parsearPagoExactas({ pares: [par({ tipo: 'nuevo' })] }).get('m2')?.tipo).toBe('empate')
  })
  it('textos', () => {
    expect(textoOtroPago('unida_con_otro', 3, { fecha: null, monto: 100, moneda: 'CRC', pagado: false })).toBe('Hay 2 pagos más por lo mismo, sin factura (₡100): revisá si está repetido.')
    const s = parsearUnionesApp({ soltadas: [{ movimiento: 'a', comprobante: 'b', motivo: 'factura_no_cuenta', pago_estado: 'aprobado' }, { movimiento: null }] }).soltadas
    expect(s.size).toBe(1)
    expect(textoPagoSuelto(s.get('a')!)).toContain('ya no cuenta')
    expect(textoPagoSuelto(s.get('a')!)).toContain('Ya está pagado')
  })
})

describe('mig 300', () => {
  it('los tipos y motivos de la base son los que lee la app', () => {
    const app = leer('src/shared/fe/cruce.ts')
    for (const t of m300.matchAll(/'tipo', '(\w+)'/g)) expect(app).toContain(`o.tipo === '${t[1]}'`)
    const motivos = /motivo_suelta in \(([^)]+)\)/.exec(m300)![1].match(/\w+/g)!.filter(m => m !== 'pago_rechazado')   // un rechazado no se muestra
    for (const m of motivos) expect(app).toContain(`'${m}'`)
  })
  it('la lectura no escribe; la que une es volatile; solo dos funciones para authenticated y ninguna para anon', () => {
    expect(cuerpo(m300, 'fe_pago_exactas')).not.toMatch(/insert|update|fe_pago_exactas_unir/)
    expect(m300).toMatch(/fe_pago_exactas_unir\(p_local text default null\)\nreturns jsonb\nlanguage plpgsql\nvolatile/)
    expect([...m300.matchAll(/grant execute on function public\.(\w+)/g)].map(x => x[1])).toEqual(['fe_pago_exactas_unir'])
    expect(m300.replace(/--[^\n]*/g, '')).not.toMatch(/to anon|on public\.cash_movements\b|cron\.|net\.|(insert into|update|delete from) public\.cash_movements/)
  })
  it('la vuelta atrás devuelve fe_pago_exactas letra por letra a la 264', () => {
    expect(cuerpo(atras, 'fe_pago_exactas')).toBe(cuerpo(m264, 'fe_pago_exactas'))
  })
})
