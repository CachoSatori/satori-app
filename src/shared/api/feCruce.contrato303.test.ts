// Mig 303 — unir una factura a su pago no la descruza de su foto. Frena que la 303 cambie de fe_conciliacion (273) algo más que esa
// condición, que la guarda o la huella no sean las de esos cuerpos, y que la vuelta atrás no devuelva la 273 letra por letra.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const leer = (r: string) => fs.readFileSync(path.resolve(__dirname, '../../..', r), 'utf8')
const funcion = (s: string) => { const i = s.indexOf('create or replace function public.fe_conciliacion('); return s.slice(i, s.indexOf('$function$;', i)) }
const md5 = (f: string) => createHash('md5').update(f.slice(f.indexOf('$function$') + 10).replace(/\s/g, '')).digest('hex')
const m303 = leer('supabase/migrations/303_fe_grupo_conserva_foto.sql'), atras = leer('scripts/sql/303_rollback.sql')
const f273 = funcion(leer('supabase/migrations/273_fe_cruce_monto_del_pago.sql')), f303 = funcion(m303)

describe('mig 303', () => {
  it('es la 273 más una condición: el grupo excluye solo la foto de otro pago vivo', () => {
    const a = f273.split('\n'), b = f303.split('\n')
    const i = b.findIndex((l, n) => l !== a[n])
    expect([a[i], ...b.slice(i, i + 4).filter(l => !l.trim().startsWith('--'))].map(l => l.trim())).toEqual([
      'and gv.cash_movement_id is distinct from d2.mov)',
      'and gv.cash_movement_id is distinct from d2.mov',
      "and d2.mov is not null and d2.pstatus is distinct from 'rechazado')",
    ])
    expect(b.slice(i + 4)).toEqual(a.slice(i + 1))
  })
  it('guarda = la 273, huella = la 303, y la vuelta atrás al revés', () => {
    expect([...m303.matchAll(/is distinct from '([0-9a-f]{32})'/g)].map(x => x[1])).toEqual([md5(f273), md5(f303)])
    expect([...atras.matchAll(/is distinct from '([0-9a-f]{32})'/g)].map(x => x[1])).toEqual([md5(f303)])
    expect(funcion(atras)).toBe(f273)
  })
})
