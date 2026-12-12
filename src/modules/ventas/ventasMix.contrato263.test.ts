// Contrato de la mig 263 (clase «postre» en el mix y postres por salonero). Lee el SQL tal cual está en el repo:
//   · la lista de clases es UNA sola: la de la app (CLASES_MIX + sin_clase) = checks = puerta = catálogo = pos_ventas_mix;
//   · el arreglo de saloneros crece solo por el final y la app lo lee en ese orden;
//   · la vuelta atrás restaura EXACTAMENTE lo que la guarda espera (md5 de los cuerpos = los de la guarda: prod 12-dic);
//   · la 263 no toca pos_mi_rendimiento_equipo (la cambió la 261, PR #536) ni plata, y no lleva nombres ni códigos.
import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { CLASES_MIX, parsearVentasMix } from '../../shared/api/ventasMix'

const RAIZ = resolve(__dirname, '../../..')
const SQL = readFileSync(resolve(RAIZ, 'supabase/migrations/263_ventas_mix_postres.sql'), 'utf8')
const CODIGO = SQL.split('\n').filter(l => !l.trimStart().startsWith('--')).join('\n')
const ROLLBACK = readFileSync(resolve(RAIZ, 'scripts/sql/263_rollback.sql'), 'utf8')

const lista = (xs: readonly string[]) => xs.map(x => `'${x}'`).join(', ')
const CON_SIN_CLASE = [...CLASES_MIX, 'sin_clase']

/** Cuerpos ($…$) de cada `function public.<nombre>(` de un archivo, en orden. */
function cuerpos(txt: string): { fn: string; md5: string }[] {
  const out: { fn: string; md5: string }[] = []
  const re = /(?:create (?:or replace )?)function public\.([a-z_]+)\(([^)]*)\)[\s\S]*?\bas (\$[a-z]*\$)([\s\S]*?)\3/g
  for (const m of txt.matchAll(re)) out.push({ fn: `${m[1]}(${m[2].split(',').length})`, md5: createHash('md5').update(m[4]).digest('hex') })
  return out
}

describe('263 · una sola lista de clases', () => {
  it('la app suma «postre» al final de las clases del bloque', () => {
    expect(CLASES_MIX.at(-1)).toBe('postre')
  })
  it('checks, puerta de escritura y catálogo usan la lista de la app + sin_clase', () => {
    expect(CODIGO.match(new RegExp(`check \\(clase_mix in \\(${lista(CON_SIN_CLASE)}\\)\\)`, 'g'))).toHaveLength(2)
    expect(CODIGO).toContain(`p_clase_mix not in (${lista(CON_SIN_CLASE)})`)
    expect(CODIGO).toContain(`'clases_mix',           jsonb_build_array(${lista(CON_SIN_CLASE)})`)
  })
  it('pos_ventas_mix devuelve las mismas clases que el bloque de la app', () => {
    expect(CODIGO).toContain(`'clases', jsonb_build_array(${lista(CLASES_MIX)})`)
  })
})

describe('263 · forma de la respuesta', () => {
  it('saloneros: los 8 valores de la 255 y al final mesas con postre y unidades de postre; la app los lee en ese orden', () => {
    expect(CODIGO).toContain('sa.u_comida, sa.neta_tapa_cts, sa.neta_comida_cts, sa.mesas_con_postre, sa.u_postre)')
    const r = parsearVentasMix({ turnos: [], grupos: [], cuadre: {}, saloneros: [['971', '2030-01-14', 2, 1, 1, 5, 1, 2, 7, 9]] })
    expect(r.saloneros[0]).toMatchObject({ mesasConPostre: 7, uPostre: 9 })
  })
  it('_pos_mix_facturas suma u_postre e i_postre AL FINAL (vendidas = tipo v; incluidas = tipo i)', () => {
    const sinComentarios = CODIGO.replace(/--[^\n]*/g, '')
    expect(sinComentarios).toMatch(/neta_comida\s+numeric,\s+u_postre\s+numeric,\s+i_postre\s+numeric\s*\)/)
    expect(CODIGO).toContain("filter (where l.tipo = 'v' and l.clase = 'postre'), 0)         as u_postre")
    expect(CODIGO).toContain("filter (where l.tipo = 'i' and l.clase = 'postre'), 0)                     as i_postre")
  })
  it('N8 y N9 con la misma regla de 4 personas que N5–N7', () => {
    expect(CODIGO).toContain('case when pc.uc > 0 then pc.up / pc.uc * 10 end          as n8')
    expect(CODIGO).toContain('pc.con_postre::numeric / pc.mesas * 100                  as n9')
    expect(CODIGO).toMatch(/'equipo', \(select case when cu\.n >= p_k then/)
    expect(CODIGO).toContain("'n8', round(avg(pp.n8), 2), 'n9', round(avg(pp.n9), 1)")
  })
})

describe('263 · alcance', () => {
  it('no reemplaza pos_mi_rendimiento_equipo (la cambió la 261): solo exige que todas sus versiones sigan llamando a la interna', () => {
    expect(CODIGO).not.toMatch(/function public\.pos_mi_rendimiento_equipo/)
    expect(CODIGO).toContain("p.proname = 'pos_mi_rendimiento_equipo'")
    expect(CODIGO).toContain("p.prosrc not like '%public._pos_mix_tapas_equipo(p_local, p_desde, p_hasta, v_yo, k_min)%'")
    expect(CODIGO).not.toContain("to_regprocedure('public.pos_mi_rendimiento_equipo(text,date,date)')")
    expect(CODIGO).toContain('create or replace function public._pos_mix_tapas_equipo(p_local text, p_desde date, p_hasta date, p_yo text[], p_k integer)')
  })
  it('la carga es por local y número de familia, solo si no tenía clase; sin códigos ni nombres de productos', () => {
    expect(CODIGO).toMatch(/update public\.pos_familias f set clase_mix = 'postre'\s+where f\.local = 'santa-teresa' and f\.familia = 4 and f\.clase_mix is null;/)
    expect(CODIGO).not.toMatch(/array\['\d+'/)                                  // ningún código de producto
    expect(CODIGO.match(/insert into public\.pos_producto_ajustes/g)).toHaveLength(1)  // solo la de la puerta (por persona)
  })
  it('no toca plata ni usa pg_net; las internas siguen cerradas para la API', () => {
    expect(CODIGO).not.toMatch(/cash_movements|pg_net|net\.http|pos_ndf_tickets\s+set|update public\.pos_ndf/i)
    expect(CODIGO).toContain('revoke all on function public._pos_mix_facturas(text, date, date) from public, anon, authenticated;')
    expect(CODIGO).not.toContain('grant execute on function public._pos_mix_facturas(text, date, date) to authenticated')
  })
})

describe('263 · guarda y vuelta atrás', () => {
  const guarda = [...SQL.matchAll(/\('public\.([a-z_]+)\(([^)]*)\)',\s*'([0-9a-f]{32})'\)/g)]
    .map(m => ({ fn: `${m[1]}(${m[2].split(',').length})`, md5: m[3] }))
  it('la guarda cubre las cinco funciones que se reemplazan', () => {
    expect(guarda.map(g => g.fn).sort()).toEqual(['_pos_mix_facturas(3)', '_pos_mix_tapas_equipo(5)', 'pos_catalogo_productos(1)',
      'pos_producto_ajuste_guardar(5)', 'pos_ventas_mix(3)'])
  })
  it('el rollback deja cada cuerpo con el md5 EXACTO que la guarda espera (lo de prod antes de la 263)', () => {
    const rb = cuerpos(ROLLBACK)
    expect(rb.map(r => r.fn).sort()).toEqual(guarda.map(g => g.fn).sort())
    for (const g of guarda) expect(rb.find(r => r.fn === g.fn)?.md5, g.fn).toBe(g.md5)
  })
  it('la 263 sí cambia esos cuerpos (si quedaran iguales, la guarda no protegería nada)', () => {
    const nuevos = cuerpos(SQL)
    for (const g of guarda) expect(nuevos.find(r => r.fn === g.fn)?.md5, g.fn).not.toBe(g.md5)
  })
  it('el rollback saca «postre» de los datos antes de volver a poner los checks de la 255', () => {
    const i = ROLLBACK.indexOf("update public.pos_familias set clase_mix = null where clase_mix = 'postre';")
    const j = ROLLBACK.indexOf("alter table public.pos_familias add constraint pos_familias_clase_mix_chk")
    expect(i).toBeGreaterThan(0)
    expect(j).toBeGreaterThan(i)
    expect(ROLLBACK).toContain("where clase_mix = 'postre' and rinde_personas = 1 and categoria is null;")
    expect(ROLLBACK).not.toMatch(/function public\.pos_mi_rendimiento_equipo/)
  })
})
