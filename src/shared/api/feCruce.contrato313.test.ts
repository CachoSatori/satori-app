// Mig 313 — confirmar un pago mira solo a su proveedor. Frena:
//   · que alguien cambie fe_conciliacion en una migración nueva y no rehaga la copia parcial (seguiría dando bien, por la red, pero lento);
//   · que la 313 toque lo que cambia la 308, o que cambie algo de «Confirmar» fuera de qué lee;
//   · que la vuelta atrás no devuelva la 264 letra por letra.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const RAIZ = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(RAIZ, r), 'utf8')
const m313 = leer('supabase/migrations/313_fe_confirmar_rapido.sql'), m264 = leer('supabase/migrations/264_fe_pago_exacta_1a1.sql'), atras = leer('scripts/sql/313_rollback.sql')
const cuerpo = (s: string, fn: string) => { const i = s.indexOf(`function public.${fn}(`); return s.slice(s.indexOf('$function$', i), s.indexOf('$function$;', i)) }

/** Migraciones después de la 313 que cambian fe_conciliacion sin rehacer _fe_conciliacion_de. */
const sinRehacer = (migs: { archivo: string; sql: string }[]) => migs
  .filter(m => Number(m.archivo.slice(0, 3)) > 313 && /function\s+public\.fe_conciliacion\s*\(/i.test(m.sql.replace(/--.*$/gm, '').replace(/(revoke|grant|comment|alter)[^;]*;/gi, '')))
  .filter(m => !m.sql.includes('public._fe_conciliacion_de(')).map(m => m.archivo)

describe('mig 313', () => {
  it('quien cambia fe_conciliacion rehace la parcial (y la huella de su red)', () => {
    const dir = path.join(RAIZ, 'supabase/migrations')
    expect(sinRehacer(fs.readdirSync(dir).filter(f => f.endsWith('.sql')).map(f => ({ archivo: f, sql: leer(`supabase/migrations/${f}`) })))).toEqual([])
    const mala = { archivo: '320_x.sql', sql: 'create or replace function public.fe_conciliacion(p text) returns jsonb' }
    expect(sinRehacer([mala, { ...mala, archivo: '273_x.sql' }, { ...mala, sql: mala.sql + ' public._fe_conciliacion_de(' }])).toEqual(['320_x.sql'])
  })
  it('«Confirmar» es el de la 264 salvo qué cruce lee', () => {
    const nuevo = cuerpo(m313, 'fe_pago_exacta_confirmar').replace(/ {2}-- 313:.*\n/, '')
      .replace('_fe_pago_exactas(v_m.location_id, public._fe_conciliacion_proveedores(v_m.location_id, array[v_m.supplier_id]))', '_fe_pago_exactas(v_m.location_id)')
    expect(nuevo).toBe(cuerpo(m264, 'fe_pago_exacta_confirmar'))
    expect(cuerpo(atras, 'fe_pago_exacta_confirmar')).toBe(cuerpo(m264, 'fe_pago_exacta_confirmar'))
  })
  it('no reemplaza lo de la 308 ni el cruce entero, y no escribe pagos', () => {
    const reemplaza = [...m313.matchAll(/^create (?:or replace )?function public\.(\w+)/gm)].map(m => m[1])
    expect(reemplaza).toEqual(['_fe_conciliacion_proveedores', 'fe_pago_exacta_confirmar'])
    expect(m313).not.toMatch(/(insert into|update|delete from)\s+public\.cash_movements/i)
    expect(m313).toMatch(/\nbegin;\n[\s\S]*\ncommit;\n$/)
  })
})
