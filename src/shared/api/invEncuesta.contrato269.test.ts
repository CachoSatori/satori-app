// Encuesta de ubicación · contrato con la mig 269 (estático: lee la migración y el cliente).
//   · cada rpc del cliente existe en la 269 con exactamente esos argumentos;
//   · al aparato (anon) se le abren SOLO las tres de la encuesta; la de la gerencia, solo authenticated;
//   · la tabla nueva no tiene políticas ni grants (anon y authenticated no la ven: solo por funciones);
//   · ninguna función de la 269 escribe inv_producto_lugar, inv_ubicar_propuestas, inv_productos ni cash_movements;
//   · la lista no manda stock, costo ni proveedor.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sql = leer('supabase/migrations/269_inv_encuesta_ubicacion.sql')
const cliente = leer('src/shared/api/invEncuesta.ts')
const sinComentarios = sql.split('\n').filter(l => !l.trim().startsWith('--')).join('\n')

function firmas(): Map<string, string[]> {
  const m = new Map<string, string[]>()
  for (const x of sql.matchAll(/create (?:or replace )?function public\.(\w+)\(([^)]*)\)/g)) {
    m.set(x[1], x[2].split(',').map(a => a.trim().split(/\s+/)[0]).filter(Boolean))
  }
  return m
}

describe('contrato 269 — encuesta de ubicación', () => {
  it('cada rpc del cliente existe en la 269 con esos argumentos', () => {
    const f = firmas()
    const ll = [...cliente.matchAll(/rpc\('(\w+)',\s*\{([^}]*)\}/g)].map(x => ({ fn: x[1], args: [...x[2].matchAll(/(p_\w+)\s*:/g)].map(y => y[1]) }))
    expect(ll.map(x => x.fn).sort()).toEqual(['inv_encuesta_enviar', 'inv_encuesta_responder', 'inv_encuesta_ubicacion'])
    for (const { fn, args } of ll) expect(args, fn).toEqual(f.get(fn))
  })

  it('anon: solo las tres del aparato (con la credencial como llave); la gerencia, solo authenticated', () => {
    const i = sql.indexOf('do $permisos269$')
    const b = sql.slice(i, sql.indexOf('end $permisos269$', i))
    const bloqueAnon = b.slice(b.indexOf('las del aparato'), b.indexOf('to anon, authenticated') + 30)
    expect([...bloqueAnon.matchAll(/'public\.(\w+)\(/g)].map(x => x[1]).sort())
      .toEqual(['inv_encuesta_enviar', 'inv_encuesta_responder', 'inv_encuesta_ubicacion'])
    expect(b).toMatch(/revoke all on function public\.inv_encuesta_propuestas\(text,text\) from public, anon/)
    expect(b).toMatch(/grant execute on function public\.inv_encuesta_propuestas\(text,text\) to authenticated'/)
    expect(b).toMatch(/_inv_encuesta_productos[^\n]*\n[^\n]*revoke all on function %s from public, anon, authenticated/)
  })

  it('la tabla: RLS sin políticas ni grants', () => {
    expect(sinComentarios).toMatch(/alter table public\.inv_ubicacion_propuestas enable row level security/)
    expect(sinComentarios).toMatch(/revoke all on table public\.inv_ubicacion_propuestas from public, anon, authenticated/)
    expect(sinComentarios).not.toMatch(/create policy/i)
    expect(sinComentarios).not.toMatch(/grant [^;]* on table public\.inv_ubicacion_propuestas/i)
  })

  it('NO aplica nada: no escribe inv_producto_lugar, inv_ubicar_propuestas, inv_productos ni cash_movements', () => {
    expect(sinComentarios).not.toMatch(/(insert\s+into|update|delete\s+from)\s+public\.(inv_producto_lugar|inv_ubicar_propuestas|inv_productos|cash_movements)\b/i)
    expect(sinComentarios).not.toMatch(/inv_ubicar\s*\(/)
    expect(sinComentarios).not.toMatch(/pg_net|net\.http/)
  })

  it('presentación: configuración por fila (sin políticas ni grants) y la respuesta solo en la propuesta', () => {
    expect(sinComentarios).toMatch(/create table public\.inv_encuesta_presentacion/)
    expect(sinComentarios).toMatch(/revoke all on table public\.inv_encuesta_presentacion from public, anon, authenticated/)
    expect(sinComentarios).not.toMatch(/grant [^;]* on table public\.inv_encuesta_presentacion/i)
    expect(sinComentarios).toMatch(/elsif not \(v_pres = any \(v_opciones\)\) then/)
  })

  it('ventana de compras: viene de inv_encuesta_config (por local), no de un número fijo en la función', () => {
    expect(sinComentarios).toMatch(/create table public\.inv_encuesta_config/)
    expect(sinComentarios).toMatch(/revoke all on table public\.inv_encuesta_config from public, anon, authenticated/)
    const i = sql.indexOf('create function public._inv_encuesta_productos')
    const cuerpo = sql.slice(i, sql.indexOf('$$;', i))
    expect(cuerpo).toMatch(/k\.dias_compra/)
    expect(cuerpo).toMatch(/m\.tipo = 'compra'/)
    expect(cuerpo).toMatch(/m\.estado = 'vigente'/)
    expect(cuerpo).not.toMatch(/\b90\b|interval/)
  })

  // (16-dic, menor de #554) «hoy» de la ventana es el día de Costa Rica: con current_date (UTC en la base) o now()::date,
  // de 18:00 a 24:00 CR la ventana corría un día y entraba o salía un producto comprado justo en el borde.
  it('ventana de compras: «hoy» es el día CR (America/Costa_Rica), nunca current_date ni now()::date', () => {
    const i = sql.indexOf('create function public._inv_encuesta_productos')
    const cuerpo = sql.slice(i, sql.indexOf('$$;', i)).split('\n').filter(l => !l.trim().startsWith('--')).join('\n')
    const ventana = cuerpo.match(/m\.fecha\s*>=\s*([^\n]+?)\s*-\s*k\.dias_compra/)
    expect(ventana, 'la ventana m.fecha >= <hoy> - k.dias_compra').not.toBeNull()
    expect(ventana![1].replace(/\s+/g, ' ')).toMatch(/^\(now\(\) at time zone 'America\/Costa_Rica'\)::date$|^public\._inv_hoy_cr\(\)$/)
    expect(cuerpo).not.toMatch(/current_date|now\(\)::date|localtimestamp|current_timestamp::date/i)
  })

  it('la lista de productos solo manda id, nombre, unidad y contenido', () => {
    const i = sql.indexOf('create function public.inv_encuesta_ubicacion')
    const cuerpo = sql.slice(i, sql.indexOf('end $$;', i))
    const productos = cuerpo.slice(cuerpo.indexOf("'productos'"), cuerpo.indexOf("'lugares'"))
    expect([...productos.matchAll(/'(\w+)', (?:p\.|\(select to_jsonb\(c\.opciones\))/g)].map(x => x[1]).sort()).toEqual(['contenido', 'id', 'nombre', 'presentaciones', 'unidad', 'unidad_base'])
    expect(cuerpo).not.toMatch(/costo|stock|proveedor|precio|cuenta_pl/)
  })
})
