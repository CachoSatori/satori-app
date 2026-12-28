// @vitest-environment happy-dom
// 331 (dueño, 28-dic): la «Tarjeta vieja» se revisa solo si tiene algo raro; se ve el motivo y quién la dio por buena.
import { readFileSync } from 'node:fs'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import type { Excepcion } from '../../shared/api/club'

const exc = vi.hoisted(() => ({ lista: [] as unknown[] }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'manager', full_name: 'Prueba' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/club', async orig => ({
  ...(await orig<typeof import('../../shared/api/club')>()),
  getExcepciones: async () => exc.lista,
  getAlertasPrioritarias: async () => [],
}))

import Excepciones from './Excepciones'
import { PCT_BENEFICIO } from './beneficioCaja'

const NOTA = 'La dio por buena la app, no una persona: factura cerrada, con descuento del 10 % y sin nada raro.'
const tarjeta = (ref: string, detalle: Record<string, unknown>, mas: Partial<Excepcion> = {}): Excepcion => ({
  tipo: 'TARJETA_MANUAL', ref, fecha: '2026-12-20T20:00:00Z', factura: `pedido ${ref}`, certeza: 'exacta',
  detalle: { miembro: `Anfitrión ${ref}`, personas: 2, registradores: ['u9'], fuera_del_periodo: false, ...detalle },
  resuelta: false, nota: null, resuelta_en: null, ...mas,
} as unknown as Excepcion)
const buena = tarjeta('B', { motivos: [], revisada_por_app: true, mesa_personas: 4, visita_personas: 2 }, { resuelta: true, nota: NOTA })
const sql = readFileSync('supabase/migrations/331_club_tarjeta_vieja_rara.sql', 'utf8')
const codigos = () => [...new Set([...sql
  .matchAll(/^--\s{3}([a-z_0-9]+)\s{2,}\S/gm)].map(m => m[1]))]

beforeEach(cleanup)

describe('Excepciones · Tarjeta vieja (331)', () => {
  it('la rara dice todos sus motivos en palabras, sin abrirla', async () => {
    exc.lista = [tarjeta('R', { motivos: ['sin_descuento', 'personas_de_mas'], mesa_personas: 1, visita_personas: 5 })]
    render(<Excepciones />)
    expect(await screen.findByText('La factura no tiene descuento')).toBeTruthy()
    expect(screen.getByText('Hay más personas registradas que en la mesa')).toBeTruthy()
    fireEvent.click(screen.getByText('Tarjeta vieja', { selector: 'strong' }))
    expect(screen.getByText('Personas en la mesa (PoS)').nextSibling?.textContent).toBe('1')
    expect(screen.getByText('Personas del Club en esa mesa').nextSibling?.textContent).toBe('5')
    expect(screen.getByText('Resolver con nota')).toBeTruthy()
  })
  it('la que dio por buena la app no está en la lista; se cuenta aparte y no parece revisada por una persona', async () => {
    exc.lista = [buena]
    render(<Excepciones />)
    expect(await screen.findByText(/la app dio por buenas sola.*: 1\. No las revisó una persona/)).toBeTruthy()
    expect(screen.queryByText('Tarjeta vieja', { selector: 'strong' })).toBeNull()
    fireEvent.click(screen.getByLabelText('Ver resueltas'))
    expect(screen.getByText('la dio por buena la app')).toBeTruthy()
    expect(screen.queryByText('resuelta')).toBeNull()
    fireEvent.click(screen.getByText('Tarjeta vieja', { selector: 'strong' }))
    expect(screen.getByRole('status').textContent).toContain('no una persona')
    expect(screen.queryByText(/Resuelta el/)).toBeNull()
    expect(screen.queryByText('Resolver con nota')).toBeNull()
  })
  it('la que revisó una persona sigue diciendo quién y cuándo', async () => {
    exc.lista = [tarjeta('P', { motivos: [], resuelta_por: 'Persona Ficticia' }, { resuelta: true, nota: 'la vi', resuelta_en: '2026-12-21T20:00:00Z' })]
    render(<Excepciones />)
    fireEvent.click(await screen.findByLabelText('Ver resueltas'))
    fireEvent.click(screen.getByText('Tarjeta vieja', { selector: 'strong' }))
    expect(screen.getByText(/Resuelta el .* por Persona Ficticia: la vi/)).toBeTruthy()
    expect(screen.queryByText('la dio por buena la app')).toBeNull()
  })
  it('una rara de antes del período se ve y lo dice', async () => {
    exc.lista = [tarjeta('V', { motivos: ['factura_anulada'], fuera_del_periodo: true })]
    render(<Excepciones />)
    expect(await screen.findByText('de otra fecha, sin revisar')).toBeTruthy()
    expect(screen.getByText('La factura está anulada en el PoS')).toBeTruthy()
  })
  it('cada código de la base tiene su texto, y uno desconocido no se calla', async () => {
    expect(codigos()).toHaveLength(9)
    exc.lista = [...codigos().map(c => tarjeta(c, { motivos: [c] })), tarjeta('Z', { motivos: ['codigo_nuevo'] })]
    render(<Excepciones />)
    expect(await screen.findAllByText('Algo no se pudo comprobar')).toHaveLength(1)
  })
  it('el 10 % está fijo en el código: el de la base es el que la caja lee en pantalla', () => {
    expect(sql.match(/c_pct\s+constant numeric := (\d+);/)?.[1]).toBe(PCT_BENEFICIO.tarjeta)
    expect(sql).toContain(NOTA)
  })
  it('un descuento de otro porcentaje lo dice', async () => {
    exc.lista = [tarjeta('D', { motivos: ['descuento_no_es_10'], mesa_personas: 4, visita_personas: 2 })]
    render(<Excepciones />)
    expect(await screen.findByText('El descuento no es del 10 %')).toBeTruthy()
  })
  it('mientras falta el cierre de caja no se puede resolver', async () => {
    exc.lista = [tarjeta('F', { motivos: ['falta_cierre'] })]
    render(<Excepciones />)
    fireEvent.click(await screen.findByText('Tarjeta vieja', { selector: 'strong' }))
    expect(screen.getByRole('status').textContent).toContain('después del cierre de caja')
    expect(screen.queryByText('Resolver con nota')).toBeNull()
  })
  it('con la base sin la 331 (sin motivos) se revisa como antes', async () => {
    exc.lista = [tarjeta('A', { fuera_del_periodo: undefined })]
    render(<Excepciones />)
    fireEvent.click(await screen.findByText('Tarjeta vieja', { selector: 'strong' }))
    expect(screen.getByText('Resolver con nota')).toBeTruthy()
    expect(screen.queryByText('Personas en la mesa (PoS)')).toBeNull()
  })
})
