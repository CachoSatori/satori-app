// Mig 214 — la cola de compras desde el corte (SPEC-bandeja-compras-ia, pieza 2). Lee la migración y frena:
//   · que la guarda (R13) no tenga el md5 del cuerpo vigente de inv_cola (212; leído también en PROD en solo lectura el
//     2-dic, ledger 212) o que la vuelta atrás no lo deje LETRA POR LETRA y no frene sobre otro cuerpo;
//   · que el cuerpo nuevo pierda una línea del de la 212 fuera de la lista de cambios A PROPÓSITO (QUITADAS);
//   · que la 214 escriba algo (es solo una función de lectura) o pierda permisos;
//   · que la app lea `historico` y la base no lo mande, o que el parser no tolere una base vieja (sin `historico`).
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parsearCola } from '../fe/costos'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sql = leer('supabase/migrations/214_inv_cola_desde_corte.sql')
const sql212 = leer('supabase/migrations/212_fe_nc_referencia.sql')
const rollback = leer('scripts/sql/214_rollback.sql')
const md5 = (s: string) => createHash('md5').update(s.replace(/\s/g, '')).digest('hex')

function cuerpos(texto: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of texto.matchAll(/create (?:or replace )?function public\.(\w+)\([\s\S]*?as \$function\$([\s\S]*?)\$function\$;/g)) out[m[1]] = m[2]
  return out
}
const nuevo = cuerpos(sql).inv_cola
const viejo = cuerpos(sql212).inv_cola
const MD5_212 = '7500926e6e3c99f26d02fa2c6e4a12dd'
const lineas = (s: string) => s.split('\n').map(l => l.trimEnd()).filter(l => l.trim() !== '')
// líneas del cuerpo de la 212 que la 214 cambia A PROPÓSITO (todo lo demás tiene que seguir)
const QUITADAS = [
  "           coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0)) as sub",
  '      from sin s group by s.loc, s.prov, s.llave',
]

describe('mig 214 — guarda (R13) y vuelta atrás', () => {
  it('el cuerpo vigente del repo (212) tiene el md5 que la guarda espera', () => {
    expect(md5(viejo)).toBe(MD5_212)
    expect(sql).toContain(`is distinct from '${MD5_212}' then`)
    expect(sql).toContain("raise exception '214: public.inv_cola no es la de la 212 (md5 distinto): se para sin tocar nada';")
  })
  it('la 214 reemplaza SOLO inv_cola y no escribe nada', () => {
    expect(Object.keys(cuerpos(sql))).toEqual(['inv_cola'])
    const codigo = sql.replace(/--.*$/gm, '')
    expect(codigo).not.toMatch(/\b(insert\s+into|update\s+public\.|delete\s+from|alter\s+table|drop\s+|create\s+table|truncate)\b/i)
    expect(md5(nuevo)).not.toBe(MD5_212)
  })
  it('la vuelta atrás deja el cuerpo de la 212 LETRA POR LETRA y frena si el vivo no es el de la 214', () => {
    expect(cuerpos(rollback).inv_cola).toBe(viejo)
    expect(rollback).toContain(`is distinct from '${md5(nuevo)}' then`)
    expect(rollback).toMatch(/^begin;$/m)
    expect(rollback).toMatch(/^commit;$/m)
    expect(rollback).toContain('comment on function public.inv_cola(text) is null;')
  })
  it('permisos: revoke de public/anon/authenticated y grant solo a authenticated; security definer con search_path', () => {
    for (const t of [sql, rollback]) {
      expect(t).toContain('revoke all on function public.inv_cola(text) from public, anon, authenticated;')
      expect(t).toContain('grant execute on function public.inv_cola(text) to authenticated;')
    }
    expect(sql).toMatch(/security definer\nset search_path = public, pg_temp\nas \$function\$/)
  })
})

describe('mig 214 — el resto del cuerpo queda igual', () => {
  it('toda línea de la 212 sigue en la 214, salvo las QUITADAS', () => {
    const n = new Set(lineas(nuevo))
    const faltan = lineas(viejo).filter(l => !n.has(l))
    expect(faltan).toEqual(QUITADAS)
  })
  it('lo nuevo: el corte con la fecha de llegada si no hay emisión, grupos desde el corte, histórico sin NC', () => {
    const p = nuevo.replace(/\s+/g, ' ')
    expect(p).toContain('coalesce(c.fecha_emision, x.recibido_en) >= v_corte as desde_corte')
    expect(p).toContain('from sin s where s.desde_corte')
    expect(p).toContain("where not s.desde_corte and s.tipo in ('factura', 'tiquete', 'factura_compra')")
    expect(p).toContain("'historico', coalesce((select jsonb_agg(h.ej || jsonb_build_object( 'location_id', h.loc, 'proveedor', h.prov, 'llave', h.llave, 'lineas', h.n, 'ultima_fecha', h.ultima_fecha)")
  })
})

describe('mig 214 — la app y la base', () => {
  it('la base manda «historico» y la app lo lee', () => {
    expect(nuevo).toContain("'historico'")
    const costos = leer('src/shared/fe/costos.ts')
    expect(costos).toContain('historico: arr(r.historico).map(grupo)')
  })
  it('base vieja (sin historico): lista vacía; con historico: mismo formato que grupos, sin antecedentes', () => {
    expect(parsearCola({ grupos: [] }).historico).toEqual([])
    const h = parsearCola({ historico: [{ location_id: 'l', proveedor: 'p', llave: 'k', lineas: 3, ultima_fecha: '2026-10-01', detalle: 'x' }] }).historico
    expect(h).toHaveLength(1)
    expect(h[0]).toMatchObject({ location_id: 'l', proveedor: 'p', llave: 'k', lineas: 3, ultima_fecha: '2026-10-01', antecedentes: [] })
  })
  it('número registrado: 214 en migraciones-reservadas.json y en la tabla de ESTADO', () => {
    const j = JSON.parse(leer('supabase/migraciones-reservadas.json'))
    expect(j.asignadas['214']).toMatchObject({ nombre: 'inv_cola_desde_corte', bloque: 'operacion2' })
    expect(leer('ESTADO.md')).toMatch(/\| 214 \|/)
  })
})
