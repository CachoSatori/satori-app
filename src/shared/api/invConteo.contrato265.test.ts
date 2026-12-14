// 265 · agregar desde el aparato: contrato estático de la migración, su vuelta atrás y el cliente.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parsearPendientes } from './invConteo'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const m265 = leer('supabase/migrations/265_inv_conteo_agregar_aparato.sql')
const rb = leer('scripts/sql/265_rollback.sql')
const m251 = leer('supabase/migrations/251_inv_ubicar_productos.sql')
const tramo = (txt: string, desde: string, hasta: string) => { const i = txt.indexOf(desde); return txt.slice(i, txt.indexOf(hasta, i)) }

describe('265 · migración', () => {
  it('una transacción, guarda de md5 de las dos que reemplaza, sin cash_movements ni pg_net', () => {
    const sinComentarios = m265.split('\n').filter(l => !l.trim().startsWith('--')).join('\n')
    expect(sinComentarios.trim().startsWith('begin;')).toBe(true)
    expect(sinComentarios.trim().endsWith('commit;')).toBe(true)
    expect(m265).toContain("'6abcb0d574973731ed74ab9e9673ac42'")
    expect(m265).toContain("'f5f137c3ae0a1d5e5867d8a6bf2f350c'")
    expect(sinComentarios).not.toMatch(/cash_movements|pg_net|net\.http/)
  })
  it('las funciones del aparato son security definer con search_path fijo y validan la credencial con _inv_aparato', () => {
    for (const f of ['inv_aparato_productos', 'inv_aparato_agregar']) {
      const cuerpo = tramo(m265, `create function public.${f}(`, 'end $$;')
      expect(cuerpo, f).toContain('security definer set search_path = public, pg_temp')
      expect(cuerpo, f).toContain('public._inv_aparato(p_credencial)')
      expect(cuerpo, f).not.toMatch(/costo|stock|proveedor|precio/)
    }
    expect(tramo(m265, 'do $permisos265$', 'end $permisos265$')).toMatch(/revoke all on function %s from public'/)
  })
  it('la vuelta atrás trae inv_ubicar_pendientes e inv_ubicar con el texto EXACTO de la 251 (el md5 vuelve igual)', () => {
    for (const [ini, fin] of [['function public.inv_ubicar_pendientes(', '-- «Buscar producto»'], ['function public.inv_ubicar(p_local', '-- ── 5. Deshacer']]) {
      const de251 = tramo(m251, `create ${ini}`, fin).trim()
      const deRb = tramo(rb, `create or replace ${ini}`, ini.includes('pendientes') ? 'create or replace function public.inv_ubicar(' : "delete from public.inv_ubicar_propuestas where fuente = 'aparato';").trim()
      expect(deRb).toBe(de251.replace('create function', 'create or replace function'))
    }
  })
})

describe('265 · «por confirmar» con lo agregado en el conteo', () => {
  it('fuente aparato con quién, aparato y cuándo; las otras fuentes como antes', () => {
    const p = parsearPendientes({ puede: true, lugares: [], sin_ubicar: [], por_confirmar: [
      { producto_id: 'a', nombre: 'Ron ficticio', unidad: 'botella', lugar_id: 'L1', fuente: 'aparato', agregado_por: 'Ana F.', aparato: 'Tablet ficticia', agregado_en: '2026-12-14T12:00:00Z', ya_en: [] },
      { producto_id: 'b', nombre: 'Gin ficticio', unidad: 'botella', lugar_id: 'L1', fuente: 'planilla', ya_en: [] },
      { producto_id: 'c', nombre: 'Vodka ficticio', unidad: 'botella', lugar_id: 'L1', fuente: 'otra', ya_en: [] },
    ] })
    expect(p.porConfirmar.map(x => x.fuente)).toEqual(['aparato', 'planilla', 'planilla'])
    expect(p.porConfirmar[0].agregado).toEqual({ por: 'Ana F.', aparato: 'Tablet ficticia', en: '2026-12-14T12:00:00Z' })
    expect(p.porConfirmar[1].agregado).toBeUndefined()
  })
})
