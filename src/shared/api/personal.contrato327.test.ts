// Contrato con la 327 (estático: lee la migración y el cliente): cada rpc existe con esos argumentos; toda escritura pasa por el portón; lo que
// falta y los detalles tienen palabras; el encargado no recibe lo del dueño; no toca caja ni propinas; no trae valores de decreto.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
const R = vi.hoisted(() => ({ pedidos: [] as [string, Record<string, unknown>][] }))
vi.mock('./supabase', () => ({ supabase: { rpc: (fn: string, args: Record<string, unknown>) => { R.pedidos.push([fn, args]); return { abortSignal: async () => ({ data: {}, error: null }) } } } }))
import { confirmarBanco, corregirBaja, crearFicha, guardarTarifa, marcarCasilla, resolverBaja } from './personal'
import { modulosPara } from '../layout/modulos'
import { FALTA, PUESTOS } from '../../modules/personal/logica'

const raiz = path.resolve(__dirname, '../../..')
const sql = fs.readFileSync(path.join(raiz, 'supabase/migrations/327_personal_ficha.sql'), 'utf8')
const cliente = fs.readFileSync(path.join(raiz, 'src/shared/api/personal.ts'), 'utf8')
const cuerpo = (fn: string) => { const i = sql.indexOf(`function public.${fn}(`); return sql.slice(i, sql.indexOf('$$;', i)) }

describe('contrato 327 — personal', () => {
  const enSql = [...sql.matchAll(/create function public\.(per_\w+)\(([^)]*)\)/g)].map(x => ({ fn: x[1], args: x[2].split(',').map(a => a.trim().split(/\s+/)[0]) }))
  it('cada rpc del cliente existe con esos argumentos, y están las diecisiete', () => {
    const llamadas = [...cliente.matchAll(/rpc<[^(]*>\('(\w+)',\s*\{([^}]*)\}/g)].map(x => ({ fn: x[1], args: [...x[2].matchAll(/(p_\w+)\s*:/g)].map(y => y[1]) }))
    expect(enSql).toHaveLength(17)
    expect(llamadas.map(x => x.fn).sort()).toEqual(enSql.map(x => x.fn).sort())
    for (const { fn, args } of llamadas) expect(args, fn).toEqual(enSql.find(x => x.fn === fn)!.args)
  })
  it('toda función que escribe pasa por el portón; lo del dueño lo pide así', () => {
    const lecturas = ['per_lista', 'per_ficha', 'per_minimos'], abiertas = ['per_alta', 'per_datos_guardar', 'per_volver', 'per_baja_pedir', 'per_baja_corregir']
    expect(cuerpo('per_baja_resolver')).toContain("public._per_porton(p_local, p_ficha, p_que in ('confirmar', 'rechazar'))")
    for (const { fn } of enSql.filter(x => !lecturas.includes(x.fn) && x.fn !== 'per_baja_resolver')) {
      expect(cuerpo(fn), fn).toMatch(abiertas.includes(fn) ? /public\._per_porton\(p_local, (null|p_ficha), false\)/ : /public\._per_porton\(p_local, (null|p_ficha), true\)/)
    }
  })
  it('la regla sobre uno mismo vive en un solo lugar, y toda función que toca una baja o un estado activo la llama apenas pasa el portón', () => {
    const REGLA = { per_alta: 'abrir', per_baja: 'dar', per_baja_pedir: 'pedir', per_baja_resolver: 'p_que', per_baja_corregir: 'corregir', per_volver: 'volver', per_unir: 'juntar' } as Record<string, string>
    const tocan = enSql.map(x => x.fn).filter(fn => /insert into public\.(per_contratos|per_bajas_pedidas|per_ficha_empleados)|update public\.(per_bajas_pedidas|per_ficha_empleados|employees)|set salida|_per_(confirmar|cerrar)_baja/.test(cuerpo(fn)))
    expect(tocan.sort()).toEqual(Object.keys(REGLA).sort())
    for (const fn of tocan) expect(cuerpo(fn), fn).toContain(`public._per_sobre_si(${REGLA[fn] === 'p_que' ? 'p_que' : `'${REGLA[fn]}'`},`)
    expect(sql.match(/en tu propia ficha esto lo hace otra persona/g)).toHaveLength(1)
  })
  it('cada cosa que puede faltar y cada detalle tienen palabras', () => {
    const faltan = [...cuerpo('_per_faltan').matchAll(/\(-?\d+, '(\w+)'/g)].map(x => x[1])
    expect([...faltan, 'ficha'].sort()).toEqual(Object.keys(FALTA).sort())
    for (const d of new Set([...sql.matchAll(/detail = '(\w+)'/g)].map(x => x[1]))) expect(cliente, d).toContain(`'${d}'`)
  })
  it('los puestos de la pantalla son los que acepta la base', () => {
    for (const fn of ['per_alta', 'per_minimo_guardar']) expect(cuerpo(fn)).toContain(`(${PUESTOS.map(p => `'${p}'`).join(', ')})`)
  })
  it('cada valor llega en SU argumento: hora, fijo, desde, versión, y si la cuenta vale o no', async () => {
    R.pedidos = []
    await guardarTarifa('f', 'l', 7, 1500, 200000, '2027-01-16', 'p')
    await crearFicha('l', { ficha: 'f', nombre: 'n', rol: 'r', ingreso: 'i', empleado: 'e', telefono: 't', documento: 'd', porHora: 1500, fijo: 200000 }, true)
    await confirmarBanco('f', 'l', 'c', false); await confirmarBanco('f', 'l', 'c', true)
    expect(R.pedidos).toEqual([
      ['per_tarifa_guardar', { p_ficha: 'f', p_local: 'l', p_version: 7, p_por_hora: 1500, p_fijo: 200000, p_desde: '2027-01-16', p_puesto: 'p' }],
      ['per_alta', { p_local: 'l', p_ficha: 'f', p_nombre: 'n', p_rol: 'r', p_ingreso: 'i', p_empleado: 'e', p_telefono: 't', p_documento: 'd', p_por_hora: 1500, p_fijo: 200000, p_otra_persona: true }],
      ['per_banco_confirmar', { p_ficha: 'f', p_local: 'l', p_cuenta: 'c', p_vale: false }], ['per_banco_confirmar', { p_ficha: 'f', p_local: 'l', p_cuenta: 'c', p_vale: true }]])
  })
  it('resolver una baja manda lo que se tocó', async () => {
    R.pedidos = []
    for (const q of ['confirmar', 'rechazar', 'retirar', 'cerrar'] as const) await resolverBaja('f', 'l', 'p', q, 'r')
    expect(R.pedidos.map(x => x[1])).toEqual(['confirmar', 'rechazar', 'retirar', 'cerrar'].map(q => ({ p_ficha: 'f', p_local: 'l', p_pedido: 'p', p_que: q, p_respuesta: 'r' })))
  })
  it('corregir una baja manda la fecha y el motivo en su lugar', async () => {
    R.pedidos = []; await corregirBaja('f', 'l', 'p', '2027-01-15', 'm')
    expect(R.pedidos).toEqual([['per_baja_corregir', { p_ficha: 'f', p_local: 'l', p_pedido: 'p', p_salida: '2027-01-15', p_motivo: 'm' }]])
  })
  it('cada casilla marca la suya', async () => {
    R.pedidos = []
    for (const q of ['documento', 'seguro', 'caja'] as const) await marcarCasilla('f', 'l', q, null)
    expect(R.pedidos.map(x => x[1].p_que)).toEqual(['documento', 'seguro', 'caja'])
  })
  it('la ruta /empleados deja entrar a los mismos roles que ven la tarjeta, y a nadie más', () => {
    const app = fs.readFileSync(path.join(raiz, 'src/App.tsx'), 'utf8'), ruta = app.split('\n').find(l => l.includes('path="/empleados"'))!
    const roles = /<PrivateRoute roles=\{\[([^\]]*)\]\}><PersonalModule/.exec(ruta)?.[1].split(',').map(r => r.replace(/'/g, '').trim())
    const conTarjeta = ['owner', 'contador', 'manager', 'cajero', 'salonero', 'barman', 'barback', 'runner', 'cocina', 'proveedor'].filter(r => modulosPara(r).some(m => m.path === '/empleados'))
    expect(roles?.sort()).toEqual(conTarjeta.sort()); expect(conTarjeta).toEqual(['contador', 'manager', 'owner'])
  })
  it('toda función que escribe tapa el detalle de lo que frene la tabla (traería la fila entera)', () => {
    for (const { fn } of enSql.filter(x => !['per_lista', 'per_ficha', 'per_minimos'].includes(x.fn))) expect(cuerpo(fn), fn).toContain('exception when integrity_constraint_violation then raise')
  })
  it('no toca caja, propinas ni perfiles, no siembra mínimos y a employees no le agrega nada', () => {
    expect(sql).not.toMatch(/(insert into|update|delete from|alter table) public\.(cash_|tip_|profiles)/i)
    expect(sql).not.toMatch(/alter table public\.employees/i)
    expect(sql).not.toMatch(/create or replace function/i)
    expect([...sql.matchAll(/insert into public\.(\w+)/g)].filter(x => x[1] === 'salarios_minimos')).toHaveLength(1)   // la de per_minimo_guardar
  })
  it('el cliente no guarda la ficha en el aparato', () => { expect(cliente).not.toMatch(/localStorage|idb|sessionStorage/i) })
})
