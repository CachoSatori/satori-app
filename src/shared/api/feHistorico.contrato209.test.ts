// Mig 209 — facturas electrónicas HISTÓRICAS (antes del corte) solo para precios y costos. Lee la migración y frena:
//   · que el corte se escriba en más de un lugar (un literal de fecha en las funciones, o el corte de la base distinto del
//     FE_DESDE por defecto del script de correo);
//   · que la 209 reemplace las funciones de la 207 desde otra versión (R13: la guarda tiene el md5 de la 207) o que la
//     vuelta atrás no deje los cuerpos de la 207 tal cual;
//   · que la 209 escriba la Caja, la Bandeja o F1, o deje el corte escribible por la API;
//   · que el cruce, la decisión a mano o el pago agrupado dejen de mirar el corte.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sql = leer('supabase/migrations/209_fe_historico_costos.sql')
const sql207 = leer('supabase/migrations/207_fe_cruce_bandeja.sql')
const rollback = leer('scripts/sql/209_rollback.sql')
const correo = leer('scripts/apps-script/fe-correo/Codigo.gs')
const sinComentarios = (s: string) => s.replace(/--.*$/gm, '')
const codigo = sinComentarios(sql)
const sinCommentOn = (s: string) => s.replace(/comment on [\s\S]*?';\n/g, '')
const plano = (s: string) => s.replace(/\s+/g, ' ')
const md5 = (s: string) => createHash('md5').update(s.replace(/\s/g, '')).digest('hex')
const REEMPLAZADAS = ['fe_conciliacion', 'fe_cruce_resolver', 'fe_pago_grupo_confirmar']

/** nombre → cuerpo ($function$ … $function$) de cada función del texto */
function cuerpos(texto: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of texto.matchAll(/create (?:or replace )?function public\.(\w+)\([\s\S]*?as \$function\$([\s\S]*?)\$function\$;/g)) out[m[1]] = m[2]
  return out
}
const c207 = cuerpos(sql207)
const c209 = cuerpos(sql)

describe('mig 209 — el corte vive en UN lugar', () => {
  it('el único literal de fecha del código es el valor inicial de fe_ajustes (2026-11-30 00:00 hora CR)', () => {
    expect([...sinCommentOn(codigo).matchAll(/\d{4}-\d{2}-\d{2}/g)].map(m => m[0])).toEqual(['2026-11-30'])
    expect(plano(codigo)).toContain("insert into public.fe_ajustes (id, corte_historico) values (true, timestamptz '2026-11-30 00:00:00-06');")
  })
  it('fe_ajustes es de UNA fila (pk boolean = true) y fe_corte_historico() la lee', () => {
    expect(plano(codigo)).toContain('id boolean primary key default true check (id)')
    expect(plano(c209.fe_corte_historico)).toContain('select a.corte_historico from public.fe_ajustes a where a.id')
  })
  it('las 3 funciones miran el corte por fe_corte_historico(), nunca con una fecha escrita', () => {
    for (const f of REEMPLAZADAS) {
      expect(c209[f], f).toBeTruthy()
      expect(c209[f], f).not.toMatch(/\d{4}-\d{2}-\d{2}/)
      expect(c209[f], f).toContain('public.fe_corte_historico()')
    }
    expect(c209.fe_es_historico).toContain('public.fe_corte_historico()')
  })
  it('el FE_DESDE por defecto del script de correo es el mismo día del corte (lo nuevo entra al cruce)', () => {
    expect(correo).toContain("var DESDE_POR_DEFECTO = '2026/11/30';")
  })
})

describe('mig 209 — qué mira el corte', () => {
  it('fe_conciliacion: los comprobantes del período se filtran por emisión (o recepción) ≥ corte, leído UNA vez', () => {
    expect(c209.fe_conciliacion).toContain('v_corte timestamptz := public.fe_corte_historico();')
    expect(c209.fe_conciliacion).toContain('and coalesce(c.fecha_emision, c.recibido_en) >= v_corte\n')
    expect(c209.fe_conciliacion.match(/public\.fe_corte_historico\(\)/g)).toHaveLength(1)
  })
  it('una nota nueva de una factura histórica sale con su tipo (no «Para revisar») y el motivo', () => {
    expect(c209.fe_conciliacion).toContain('when hr.hist then c1.tipo')
    expect(c209.fe_conciliacion).toContain("then 'nota de una factura histórica (anterior al corte): no entra al cruce'")
  })
  it('resolver a mano y agrupar en un pago se frenan en la base', () => {
    expect(plano(c209.fe_cruce_resolver)).toContain('if coalesce(v_c.fecha_emision, v_c.recibido_en) < public.fe_corte_historico() then raise exception')
    expect(plano(c209.fe_pago_grupo_confirmar)).toContain('and coalesce(c.fecha_emision, c.recibido_en) >= public.fe_corte_historico()')
  })
  it('la regla de fe_es_historico es la misma (emisión, o recepción si falta; el corte cuenta como nuevo)', () => {
    expect(plano(c209.fe_es_historico)).toContain('select coalesce(p_fecha_emision, p_recibido_en) < public.fe_corte_historico();')
  })
  it('fuera de los cambios marcados «209», los 3 cuerpos son los de la 207 (sacando lo agregado, queda la 207 letra por letra)', () => {
    const agregado: Record<string, [string, string][]> = {
      fe_conciliacion: [
        ['  v_corte timestamptz := public.fe_corte_historico();   -- 209: el corte se lee UNA vez (fe_ajustes)\n', ''],
        ['       -- 209: lo emitido ANTES del corte es histórico (solo precios y costos): no entra al cruce, a la cola ni a los pagos\n'
          + '       and coalesce(c.fecha_emision, c.recibido_en) >= v_corte\n', ''],
        ['                when hr.hist then c1.tipo   -- 209: nota de una factura histórica: no se manda a revisar\n', ''],
        ["                when nc.fact_id is null and c1.clase not in ('otra_empresa', 'personal') and c1.hacienda is distinct from 'rechazado' and hr.hist\n"
          + "                  then 'nota de una factura histórica (anterior al corte): no entra al cruce'\n", ''],
        ['      -- 209: ¿la factura a la que apunta la nota es histórica?\n'
          + '      left join lateral (select true as hist from public.fe_comprobantes h\n'
          + '                          where h.clave = c1.ref_clave and coalesce(h.fecha_emision, h.recibido_en) < v_corte) hr on true\n', ''],
      ],
      fe_cruce_resolver: [
        ['  -- 209: un histórico (emitido antes del corte) solo cuenta para precios y costos\n'
          + '  if coalesce(v_c.fecha_emision, v_c.recibido_en) < public.fe_corte_historico() then\n'
          + "    raise exception 'Ese comprobante es histórico (anterior al corte): solo cuenta para precios y costos, no se cruza' using errcode = '22023';\n"
          + '  end if;\n', ''],
      ],
      fe_pago_grupo_confirmar: [
        ['       and coalesce(c.fecha_emision, c.recibido_en) >= public.fe_corte_historico()   -- 209: un histórico no se agrupa en un pago\n', ''],
        ['(rechazada, reclasificada, para revisar o histórica)', '(rechazada, reclasificada o para revisar)'],
      ],
    }
    for (const f of REEMPLAZADAS) {
      let a = c209[f]
      for (const [viejo, nuevo] of agregado[f]) {
        expect(a.split(viejo).length - 1, `${f}: ${viejo.slice(0, 50)}`).toBe(1)
        a = a.replace(viejo, nuevo)
      }
      expect(a, f).toBe(c207[f])
    }
  })
})

describe('mig 209 — R13 y vuelta atrás', () => {
  it('la guarda tiene el md5 de los 3 cuerpos de la 207 (lo que reemplaza)', () => {
    for (const f of REEMPLAZADAS) expect(plano(sql)).toContain(`('${f}', '${md5(c207[f])}')`)
  })
  it('la vuelta atrás deja los 3 cuerpos EXACTAMENTE como la 207 y saca lo nuevo', () => {
    const rb = cuerpos(rollback)
    for (const f of REEMPLAZADAS) expect(md5(rb[f]), f).toBe(md5(c207[f]))
    expect(rollback).toContain('drop table if exists public.fe_ajustes;')
    expect(rollback).toContain('drop function if exists public.fe_corte_historico();')
    expect(rollback).toContain('drop function if exists public.fe_es_historico(timestamptz, timestamptz);')
    const fueraDeCuerpos = sinComentarios(rollback).replace(/\$function\$[\s\S]*?\$function\$/g, '')
    expect(fueraDeCuerpos).not.toMatch(/fe_comprobantes|fe_lineas|documents|cash_movements|delete from/)
  })
})

describe('mig 209 — solo lectura sobre la Caja, la Bandeja y F1; el corte no se escribe por la API', () => {
  it('ninguna escritura sobre cash_movements, documents ni tablas de F1/F2', () => {
    for (const t of ['cash_movements', 'documents', 'fe_comprobantes', 'fe_lineas', 'fe_respuestas', 'fe_emisores_conocidos',
      'fe_cruces', 'fe_pago_grupos', 'fe_clasificaciones', 'suppliers']) {
      const fuera = codigo.replace(/\$function\$[\s\S]*?\$function\$/g, '')   // las 3 de la 207 escriben fe_cruces/fe_pago_grupos como antes
      expect(fuera, `escribe ${t}`).not.toMatch(new RegExp(`(insert\\s+into|update|delete\\s+from)\\s+public\\.${t}\\b`, 'i'))
      expect(codigo, `cambia ${t}`).not.toMatch(new RegExp(`alter\\s+table\\s+public\\.${t}\\b`, 'i'))
    }
  })
  it('a authenticated: solo leer fe_ajustes y ejecutar; nada para anon; definer con search_path fijo', () => {
    const grants = [...codigo.matchAll(/grant ([^;]+) to authenticated;/g)].map(m => plano(m[1]))
    expect(grants).toEqual([
      'select on table public.fe_ajustes',
      'execute on function public.fe_corte_historico()',
      'execute on function public.fe_es_historico(timestamptz, timestamptz)',
      'execute on function public.fe_conciliacion(text, integer)',
      'execute on function public.fe_cruce_resolver(uuid, text, uuid, integer, text)',
      'execute on function public.fe_pago_grupo_confirmar(uuid, uuid[])',
    ])
    expect(codigo).not.toMatch(/to\s+(anon|public)\s*;/)
    expect(codigo).not.toMatch(/create policy \w+ on public\.fe_ajustes\s+for (insert|update|delete|all)/)
    for (const m of codigo.matchAll(/create (?:or replace )?function public\.(\w+)\(([\s\S]*?)\$function\$/g)) {
      expect(m[2], m[1]).toContain('set search_path = public, pg_temp')
    }
  })
})
