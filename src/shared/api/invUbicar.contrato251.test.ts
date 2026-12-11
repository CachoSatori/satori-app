// Inventario · «Ubicar productos» · contrato con la mig 251 (estático: lee la migración y el cliente).
//   · cada rpc del cliente existe en la 251 con exactamente esos argumentos (nombre y orden);
//   · el cliente no llama al cargador ni a los ayudantes internos (sin EXECUTE para la API);
//   · la lectura (inv_ubicar_estado) solo arma id, nombre, unidad y lugares: ni costo, ni stock, ni proveedor;
//   · el parser de la pantalla descarta cualquier clave que no esté en su lista blanca;
//   · anon: nada.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parsearEstado } from './invUbicar'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sql = leer('supabase/migrations/251_inv_ubicar_productos.sql')
const cliente = leer('src/shared/api/invUbicar.ts')

function firmas(): Map<string, string[]> {
  const m = new Map<string, string[]>()
  for (const x of sql.matchAll(/create function public\.(\w+)\(([^)]*)\)/g)) {
    m.set(x[1], x[2].split(',').map(a => a.trim().split(/\s+/)[0]).filter(Boolean))
  }
  return m
}

describe('contrato 251 — cliente de «Ubicar productos»', () => {
  it('cada rpc del cliente existe en la 251 con esos argumentos, en ese orden', () => {
    const f = firmas()
    const ll = [...cliente.matchAll(/rpc\('(\w+)',\s*\{([^}]*)\}/g)].map(x => ({ fn: x[1], args: [...x[2].matchAll(/(p_\w+)\s*:/g)].map(y => y[1]) }))
    expect(ll.map(x => x.fn).sort()).toEqual(['inv_ubicar_decidir', 'inv_ubicar_deshacer', 'inv_ubicar_estado', 'inv_ubicar_producto'])
    for (const { fn, args } of ll) expect(args, fn).toEqual(f.get(fn))
  })

  it('las cuatro funciones del cliente son las únicas con EXECUTE para authenticated; anon nada', () => {
    const grants = [...sql.matchAll(/grant execute on function public\.(\w+)\([^)]*\) to (\w+)/g)]
    expect(grants.map(g => g[1]).sort()).toEqual(['inv_ubicar_decidir', 'inv_ubicar_deshacer', 'inv_ubicar_estado', 'inv_ubicar_producto'])
    expect(grants.every(g => g[2] === 'authenticated')).toBe(true)
    expect(sql).not.toMatch(/to anon/)
    expect(sql).toMatch(/revoke all on function public\.inv_ubicar_proponer\(text,text,jsonb\) from public, anon, authenticated/)
    expect(cliente).not.toMatch(/inv_ubicar_proponer|_inv_ubicar_/)
  })

  it('inv_ubicar_estado no arma costo, stock ni proveedor', () => {
    const i = sql.indexOf('create function public.inv_ubicar_estado')
    const cuerpo = sql.slice(i, sql.indexOf('end $$;', i))
    expect(cuerpo).not.toMatch(/costo|stock|proveedor|precio|cuenta_pl/)
    const armado = cuerpo.slice(cuerpo.indexOf('return jsonb_build_object('))
    const claves = [...armado.matchAll(/'(\w+)', /g)].map(x => x[1])
    expect(new Set(claves)).toEqual(new Set(['puede', 'lugares', 'id', 'nombre', 'por_confirmar', 'propuesta_id', 'producto_id',
      'unidad', 'lugar_id', 'lugar', 'lugar_activo', 'ya_en', 'sin_ubicar']))
  })

  it('el parser descarta lo que no está en la lista blanca (segunda llave)', () => {
    const e = parsearEstado({ puede: true, costo: 1, lugares: [{ id: 'L1', nombre: 'Estante', stock: 9 }],
      por_confirmar: [{ propuesta_id: 'u1', producto_id: 'p1', nombre: 'Ron ficticio', unidad: 'botella', lugar_id: 'L1', lugar: 'Estante',
        lugar_activo: true, ya_en: [], costo_manual: 4321, proveedor: 'X' }],
      sin_ubicar: [{ producto_id: 'p2', nombre: 'Gin ficticio', unidad: 'botella', stock: 3 }] })
    expect(JSON.stringify(e)).not.toMatch(/costo|stock|proveedor|4321/)
    expect(e.por_confirmar[0].lugar).toBe('Estante')
  })
})
