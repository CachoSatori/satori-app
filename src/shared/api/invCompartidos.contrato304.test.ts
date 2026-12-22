// Contrato con la mig 304 (estático: lee la migración y el cliente): nombres y argumentos, quién lee y quién marca, y las
// claves que la pantalla espera.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const raiz = path.resolve(__dirname, '../../..')
const sql = fs.readFileSync(path.join(raiz, 'supabase/migrations/304_producto_dos_areas.sql'), 'utf8')
const cliente = fs.readFileSync(path.join(raiz, 'src/shared/api/invCompartidos.ts'), 'utf8')
const cuerpo = (fn: string) => new RegExp(`create or replace function public\\.${fn}\\(([^)]*)\\)[\\s\\S]*?\\nend \\$\\$;`).exec(sql)

describe('contrato 304 — productos que se cuentan en Barra y en Cocina', () => {
  it('las dos rpc del cliente existen en la 304 con esos argumentos, y no lee tablas directo', () => {
    const llamadas = [...cliente.matchAll(/\.rpc\('(\w+)',\s*\{([^}]*)\}/g)]
    expect(llamadas.map(l => l[1]).sort()).toEqual(['inv_compartidos_lista', 'inv_producto_compartir'])
    for (const l of llamadas) {
      expect([...l[2].matchAll(/(p_\w+)\s*:/g)].map(x => x[1])).toEqual((cuerpo(l[1])?.[1] ?? '').split(',').map(a => a.trim().split(/\s+/)[0]))
    }
    expect(cliente).not.toMatch(/\.from\(/)
  })
  it('la lista: solo gerencia del local, sin anon, sin cantidades ni costos; marca solo el owner', () => {
    const lista = cuerpo('inv_compartidos_lista')?.[0] ?? ''
    expect(lista).toContain('if not public._inv_conteo_gerencia(p_local) then')
    expect(lista).not.toMatch(/cantidad|costo|proveedor/i)
    expect(sql).toMatch(/revoke all on function public\.inv_compartidos_lista\(text\) from public, anon;/)
    expect(cuerpo('inv_producto_compartir')?.[0]).toContain("is distinct from 'owner'")
  })
  it('las claves que lee la pantalla salen de la migración', () => {
    for (const k of ['producto_id', 'marcado', 'juntos_desde', 'juntos_hasta', 'lugares']) expect(cuerpo('inv_compartidos_lista')?.[0]).toContain(`'${k}'`)
    for (const k of ['compartidos', 'compartido', 'se_gasto_crc', 'con_consumo']) expect(cuerpo('inv_consumo_real')?.[0]).toContain(`'${k}'`)
    for (const k of ['compartido', 'contado_aca']) expect(cuerpo('inv_stock')?.[0]).toContain(`'${k}'`)
  })
})
