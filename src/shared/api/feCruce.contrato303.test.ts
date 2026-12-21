// Mig 303 — unir una factura a su pago no la descruza de su foto, solo si no hay duda. Frena que la 303 cambie de fe_conciliacion (273) algo más
// que esa regla, que la guarda o la huella no sean las de esos cuerpos, y que la vuelta atrás no devuelva la 273 letra por letra.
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
  it('es la 273 más la regla: sin cand_l y sin la excepción, letra por letra', () => {
    let f = f303
    const quitar = (viejo: string, nuevo: string) => { expect(f.split(viejo).length, viejo).toBe(2); f = f.replace(viejo, nuevo) }
    quitar('  -- 303: cand_l = la regla 2 SIN mirar los pagos de grupo, con cuántas fotos calzan con la factura y cuántas facturas con la foto\n  cand_l as (', '  cand_f as (')
    quitar('           d2.mov, d2.pstatus, count(*) over (partition by f.id) as n_fotos, count(*) over (partition by d2.document_id, d2.idx) as n_facturas,   -- 303\n', '')
    quitar(`  ),
  cand_f as (
    select l.cid, l.document_id, l.idx, l.total, l.f_rec, l.created_at, l.por_pago, l.rev, l.dif, l.dist, l.exacta, l.ign
      from cand_l l
     where
`, '')
    f = f.replace(/^ *-- (303 \(regla|sin ninguna duda|o menos\), no calza|queda como en la 273|ella no une).*\n/gm, '')
    quitar(`           not exists (select 1 from public.fe_pago_grupos gv where gv.vigente and gv.comprobante_id = l.cid
                         and gv.cash_movement_id is distinct from l.mov
                         and not (gv.origen is distinct from 'exacta_auto' and (l.mov is null or l.pstatus is not distinct from 'rechazado') and l.created_at <= gv.confirmado_en
                                  and l.exacta and l.n_facturas = 1 and l.n_fotos = 1))
`, `       and not exists (select 1 from public.fe_pago_grupos gv where gv.vigente and gv.comprobante_id = f.id
                         and gv.cash_movement_id is distinct from d2.mov)
`)
    expect(f).toBe(f273)
  })
  it('guarda = la 273, huella = la 303, y la vuelta atrás al revés', () => {
    expect([...m303.matchAll(/is distinct from '([0-9a-f]{32})'/g)].map(x => x[1])).toEqual([md5(f273), md5(f303)])
    expect([...atras.matchAll(/is distinct from '([0-9a-f]{32})'/g)].map(x => x[1])).toEqual([md5(f303)])
    expect(funcion(atras)).toBe(f273)
  })
})
