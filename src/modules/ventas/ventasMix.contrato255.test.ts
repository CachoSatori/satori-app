// Contrato de la mig 255 (A-001, mix y tapas por persona). Lee el SQL tal cual está en el repo:
//   · el mapa caja → turno del SQL es el de `jornada.ts` (CAJAS_POR_LOGIN): un turno nuevo se agrega en los dos lados;
//   · la regla de día y turno del SQL da lo mismo que `ubicarFacturas` (la de «Resumen») en los casos de la batería
//     (scripts/sql/255_pruebas.sql, caso 05): criterio 6 de la spec, del lado de la app;
//   · permisos: la API sin anon, las internas sin authenticated; ningún número de familia ni nombre de producto en la app.
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { CAJAS_POR_LOGIN } from '../../shared/ndf/jornada'
import { ubicarFacturas, type FacturaIndicador } from './indicadores'

const SQL = readFileSync(resolve(__dirname, '../../../supabase/migrations/255_ventas_mix_tapas.sql'), 'utf8')
const CODIGO = SQL.split('\n').filter(l => !l.trimStart().startsWith('--')).join('\n')
const ROLLBACK = readFileSync(resolve(__dirname, '../../../scripts/sql/255_rollback.sql'), 'utf8')

describe('255 · caja → turno', () => {
  it('el SQL usa exactamente las cajas de jornada.ts (111 mañana, 222 noche)', () => {
    const m = CODIGO.match(/case w\.caja ((?:when '[^']+' then '[^']+' )+)end as turno_caja/)
    expect(m).not.toBeNull()
    const sql = [...m![1].matchAll(/when '([^']+)' then '([^']+)'/g)].map(x => [x[1], x[2]])
    const app = Object.entries(CAJAS_POR_LOGIN).map(([login, c]) => [login, c.turno === 'manana' ? 'mañana' : 'noche'])
    expect(sql.sort()).toEqual(app.sort())
  })
})

describe('255 · día y turno de la caja = ubicarFacturas (criterio 6)', () => {
  // Los mismos casos de la batería (255_pruebas.sql): F1/F8 mañana del 14 (F8 sin caja conocida: inferida), F3 noche del 14,
  // F11 a las 00:10 del 15 en el lote cerrado de la noche → jornada 14, F7 a la 01:00 del 16 con el lote abierto → 15.
  const f = (id: string, en: string, caja: string, cierre: string | null): FacturaIndicador => ({
    id, fecha_registra: `${en}-06:00`, estado: 'C', canal: 'salon', salonero_login: '971', pax: 2, pax_articulo: 2, neta: 1000,
    cajero_login: caja, fecha_cierra: cierre ? `${cierre}-06:00` : null, total_crc: 1130,
  })
  const facturas = [
    f('F1', '2030-01-14T12:00:00', '111', '2030-01-14T16:05:00'),
    f('F8', '2030-01-14T12:30:00', '333', '2030-01-14T16:10:00'),
    f('F3', '2030-01-14T20:00:00', '222', '2030-01-15T00:30:00'),
    f('F11', '2030-01-15T00:10:00', '222', '2030-01-15T00:30:00'),
    f('F7', '2030-01-16T01:00:00', '222', null),
  ]
  it('misma jornada y turno que espera la batería del SQL', () => {
    const u = ubicarFacturas(facturas)
    const ver = (id: string) => { const x = u.get(facturas.find(y => y.id === id)!)!; return `${x.dia}|${x.turno}|${x.inferido}` }
    expect(ver('F1')).toBe('2030-01-14|mañana|false')
    expect(ver('F8')).toBe('2030-01-14|mañana|true')
    expect(ver('F3')).toBe('2030-01-14|noche|false')
    expect(ver('F11')).toBe('2030-01-14|noche|false')
    expect(ver('F7')).toBe('2030-01-15|noche|false')
  })
  it('el SQL tiene las mismas reglas: ventana −1/+2 días, lote abierto de noche antes de las 7 → día anterior, reloj 6–16', () => {
    expect(CODIGO).toContain("tk.fecha_registra >= ((p_desde - 1)::timestamp at time zone 'America/Costa_Rica')")
    expect(CODIGO).toContain("tk.fecha_registra <  ((p_hasta + 2)::timestamp at time zone 'America/Costa_Rica')")
    expect(CODIGO).toMatch(/when s\.abierto and s\.turno_caja = 'noche' and s\.hora < 7 then s\.dia_cr - 1/)
    expect(CODIGO).toMatch(/case when s\.hora between 6 and 16 then 'mañana' else 'noche' end/)
  })
})

describe('255 · permisos y forma', () => {
  it('API con EXECUTE solo para authenticated; internas sin EXECUTE para authenticated', () => {
    expect(CODIGO).toContain('revoke all on function public.pos_ventas_mix(text, date, date) from public, anon;')
    expect(CODIGO).toContain('grant execute on function public.pos_ventas_mix(text, date, date) to authenticated;')
    for (const f of ['_pos_mix_facturas(text, date, date)', '_pos_mix_tapas_equipo(text, date, date, text[], integer)']) {
      expect(CODIGO).toContain(`revoke all on function public.${f} from public, anon, authenticated;`)
      expect(CODIGO).not.toContain(`grant execute on function public.${f} to authenticated`)
    }
  })
  it('pos_ventas_mix: los permisos de la 198 (owner, manager de su local, contador)', () => {
    const i = CODIGO.indexOf('create function public.pos_ventas_mix(')
    const c = CODIGO.slice(i, CODIGO.indexOf('$function$;', i))
    expect(c).toContain("v_rol not in ('owner', 'manager', 'contador')")
    expect(c).toContain("v_rol = 'manager' and not public.puede_ver_local(p_local)")
    expect(c).toContain('security definer')
  })
  it('no escribe cash_movements ni usa pg_net', () => {
    expect(CODIGO).not.toMatch(/cash_movements|pg_net|net\.http/i)
  })
  it('la regla de 4 personas viaja en la llamada de Mi Rendimiento', () => {
    expect(CODIGO).toContain("public._pos_mix_tapas_equipo(p_local, p_desde, p_hasta, v_yo, k_min)")
    expect(CODIGO).toMatch(/'equipo', \(select case when cu\.n >= p_k then/)
  })
  it('el rollback restaura las tres funciones y saca lo nuevo', () => {
    for (const s of ['create or replace function public.pos_mi_rendimiento_equipo', 'create or replace function public.pos_catalogo_productos',
      'create or replace function public.pos_producto_ajuste_guardar(p_local text, p_codigo text, p_rinde integer, p_categoria text)',
      'drop function public.pos_ventas_mix', 'drop function public._pos_mix_facturas', 'drop column clase_mix']) {
      expect(ROLLBACK).toContain(s)
    }
  })
})

describe('255 · la app no escribe números de familia', () => {
  it('los módulos del mix no comparan familias a mano', () => {
    const dir = resolve(__dirname)
    const archivos = readdirSync(dir).filter(n => /^(mixPorPersona|MixPorPersona|MisTapas).*\.tsx?$/.test(n) && !n.includes('.test.'))
    expect(archivos.length).toBeGreaterThan(0)
    for (const n of archivos) {
      const t = readFileSync(resolve(dir, n), 'utf8')
      expect(t, n).not.toMatch(/familia\s*(===|==|in)\s*\d/)
    }
  })
})
