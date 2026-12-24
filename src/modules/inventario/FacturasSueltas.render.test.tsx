// @vitest-environment happy-dom
//
// Mig 274: lista «Facturas sueltas». Grupos y orden, «Más tarde» con su texto, «No es de Satori / descartar» con motivo
// («Otro» pide nota), el manager no descarta un emisor que no conocemos, «Resueltas (30 días)» con «Deshacer», selector de
// local para quien ve más de uno. La base está simulada; datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

let role = 'owner'
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role, is_active: true, full_name: 'Persona Ficticia' } }) }))
vi.mock('../../shared/api/locales', () => ({
  getLocalesCorreo: async () => [
    { id: 'local-a', name: 'Local Ficticio A', is_active: true, correo_base: null },
    { id: 'local-b', name: 'Local Ficticio B', is_active: true, correo_base: null },
  ],
}))

type Llamada = { fn: string; args: Record<string, unknown> }
const H = vi.hoisted(() => ({ llamadas: [] as Llamada[], locales: ['local-a', 'local-b'] as string[], respuestas: {} as Record<string, unknown> }))
const lista = (abiertas: unknown[], resueltas: unknown[] = []) => ({ hoy: '2026-12-16', local: 'local-a', desde: '2026-12-02', abiertas, resueltas })
const fila = (id: string, caso: string, dias: number, extra: Record<string, unknown> = {}) => ({
  id, caso, emisor_nombre: `Emisor ${id}`, emisor_cedula: '310100099900', consecutivo: `000${id}`, clave_fin: null,
  fecha_emision: `2026-12-${String(16 - dias).padStart(2, '0')}`, moneda: 'CRC', total: 12500, dias, veces_pospuesta: 0,
  puede_descartar: true, ...extra,
})
vi.mock('../../shared/api/supabase', () => ({
  supabase: {
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      H.llamadas.push({ fn, args })
      if (fn === 'mis_locales_estricto') return { data: H.locales, error: null }
      const r = H.respuestas[fn]
      return r && typeof r === 'object' && 'error' in (r as object) ? r : { data: r ?? null, error: null }
    }),
  },
}))
import FacturasSueltas from './FacturasSueltas'

const pantalla = () => render(<MemoryRouter><FacturasSueltas /></MemoryRouter>)

beforeEach(() => {
  role = 'owner'; H.llamadas = []; H.locales = ['local-a', 'local-b']; localStorage.clear()
  H.respuestas = {
    fe_sueltas: lista([fila('e1', 'emisor', 0), fila('a1', 'sin_foto', 4, { veces_pospuesta: 2 }), fila('a2', 'sin_foto', 9)],
      [{ decision_id: 'd1', id: 'x1', caso: 'sin_foto', accion: 'descartar', motivo: 'repetida', nota: 'Copia', por_nombre: 'Persona Ficticia',
         en: '2026-12-15T15:00:00Z', emisor_nombre: 'Emisor x1', fecha_emision: '2026-12-10', moneda: 'CRC', total: 5000, puede_deshacer: true }]),
  }
})
afterEach(() => cleanup())

describe('274 · lista de facturas sueltas', () => {
  it('dos grupos, primero «sin foto» y la más vieja primero; fila con fecha, «hace N días», total y «pospuesta N veces»', async () => {
    pantalla()
    const sinFoto = await screen.findByText('Sin foto, 3 días o más (2)')
    const g1 = sinFoto.closest('section') as HTMLElement
    expect(within(g1).getAllByRole('row').slice(1).map(r => r.getAttribute('data-fe'))).toEqual(['a2', 'a1'])
    expect(within(g1).getByText('hace 9 días')).toBeTruthy()
    expect(within(g1).getByText('pospuesta 2 veces')).toBeTruthy()
    expect(within(g1).getAllByText('₡12.500')).toHaveLength(2)
    expect(screen.getByText('No conocemos al emisor (1)')).toBeTruthy()
    expect(H.llamadas.find(l => l.fn === 'fe_sueltas')?.args).toEqual({ p_local: 'local-a' })
  })
  it('owner elige el local: cambia la lectura', async () => {
    pantalla()
    const sel = await screen.findByRole('combobox', { name: 'Local' })
    fireEvent.change(sel, { target: { value: 'local-b' } })
    await waitFor(() => expect(H.llamadas.filter(l => l.fn === 'fe_sueltas').map(l => l.args.p_local)).toEqual(['local-a', 'local-b']))
  })
  it('manager con un solo local: sin selector, ve su local', async () => {
    role = 'manager'; H.locales = ['local-b']
    pantalla()
    expect(await screen.findByText('Local: Local Ficticio B')).toBeTruthy()
    expect(screen.queryByRole('combobox', { name: 'Local' })).toBeNull()
    await waitFor(() => expect(H.llamadas.find(l => l.fn === 'fe_sueltas')?.args).toEqual({ p_local: 'local-b' }))
  })
  it('usuario sin local: lo dice y no lee la lista', async () => {
    role = 'manager'; H.locales = []
    pantalla()
    expect(await screen.findByText(/No tenés un local asignado/)).toBeTruthy()
    expect(H.llamadas.some(l => l.fn === 'fe_sueltas')).toBe(false)
  })
  it('«Más tarde» → «Te la vuelvo a mostrar el …» y relee', async () => {
    H.respuestas.fe_suelta_posponer = { resultado: 'pospuesta', hasta: '2026-12-19' }
    pantalla()
    const fila1 = (await screen.findByText('Emisor a1')).closest('tr') as HTMLElement
    fireEvent.click(within(fila1).getByRole('button', { name: 'Más tarde' }))
    expect(await screen.findByText('Te la vuelvo a mostrar el 19 Dic 2026.')).toBeTruthy()
    expect(H.llamadas.find(l => l.fn === 'fe_suelta_posponer')?.args).toEqual({ p_comprobante: 'a1' })
    expect(H.llamadas.filter(l => l.fn === 'fe_sueltas')).toHaveLength(2)
  })
  it('Descartar: «Otro» sin nota no deja; con nota manda motivo y nota y dice «Descartada…»', async () => {
    H.respuestas.fe_suelta_descartar = { resultado: 'descartada', caso: 'sin_foto' }
    pantalla()
    const fila1 = (await screen.findByText('Emisor a2')).closest('tr') as HTMLElement
    fireEvent.click(within(fila1).getByRole('button', { name: 'No es de Satori / descartar' }))
    const dlg = screen.getByRole('dialog', { name: 'Descartar factura' })
    fireEvent.click(within(dlg).getByLabelText('Otro'))
    expect((within(dlg).getByRole('button', { name: 'Descartar' }) as HTMLButtonElement).disabled).toBe(true)
    expect(within(dlg).getByRole('alert').textContent).toMatch(/3 letras/)
    fireEvent.change(within(dlg).getByLabelText('Nota'), { target: { value: 'Era de la casa vecina' } })
    fireEvent.click(within(dlg).getByRole('button', { name: 'Descartar' }))
    expect(await screen.findByText('Descartada. Se puede deshacer desde "Resueltas".')).toBeTruthy()
    expect(H.llamadas.find(l => l.fn === 'fe_suelta_descartar')?.args).toEqual({ p_comprobante: 'a2', p_motivo: 'otro', p_nota: 'Era de la casa vecina' })
  })
  it('manager: un emisor que no conocemos no se descarta desde acá (solo «Más tarde»)', async () => {
    role = 'manager'
    H.respuestas.fe_sueltas = lista([fila('e1', 'emisor', 0, { puede_descartar: false })])
    pantalla()
    const f = (await screen.findByText('Emisor e1')).closest('tr') as HTMLElement
    expect(within(f).queryByRole('button', { name: 'No es de Satori / descartar' })).toBeNull()
    expect(within(f).getByText('Lo descartan el dueño o el contador')).toBeTruthy()
    expect(within(f).getByRole('button', { name: 'Más tarde' })).toBeTruthy()
  })
  it('«Resueltas (30 días)» con «Deshacer»; un error de la base se muestra', async () => {
    H.respuestas.fe_suelta_deshacer = { error: { code: '42501', message: 'x' } }
    pantalla()
    const res = (await screen.findByText('Resueltas (30 días) (1)')).closest('section') as HTMLElement
    expect(within(res).getByText('Descartada: Repetida')).toBeTruthy()
    fireEvent.click(within(res).getByRole('button', { name: 'Deshacer' }))
    expect(await screen.findByText(/No tenés permiso/)).toBeTruthy()
    expect(H.llamadas.find(l => l.fn === 'fe_suelta_deshacer')?.args).toEqual({ p_decision: 'd1' })
  })
  it('288 · «Deshacer» de algo ya deshecho en otra pantalla dice «Ya estaba deshecha…»; «ya_no_estaba» y «listo» dicen lo suyo', async () => {
    const casos: Array<[string, string]> = [
      ['ya_estaba', 'Ya estaba deshecha (en el Cruce o en otra pantalla).'],
      ['ya_no_estaba', 'Ya se había cambiado en el Cruce: la quité de «Resueltas».'],
      ['deshecha', 'Listo: volvió a la lista.'],
    ]
    for (const [resultado, texto] of casos) {
      H.respuestas.fe_suelta_deshacer = { resultado }
      pantalla()
      const res = (await screen.findByText('Resueltas (30 días) (1)')).closest('section') as HTMLElement
      fireEvent.click(within(res).getByRole('button', { name: 'Deshacer' }))
      expect(await screen.findByText(texto)).toBeTruthy()
      cleanup()
    }
  })
  it('308: las de un proveedor «sin factura física» van en su grupo, con su línea y el rojo una semana después de la espera', async () => {
    H.respuestas.fe_sueltas = lista([fila('a1', 'sin_foto', 4),
      fila('f1', 'sin_foto', 33, { sin_papel: true, dias_aviso: 30 }), fila('f2', 'sin_foto', 40, { sin_papel: true, dias_aviso: 30 })])
    pantalla()
    const g = (await screen.findByText('Sin factura física y sin pago (2)')).closest('section') as HTMLElement
    expect(g.getAttribute('data-grupo')).toBe('sin_pago')
    expect(within(g).getAllByRole('row').slice(1).map(r => r.getAttribute('data-fe'))).toEqual(['f2', 'f1'])
    expect(within(g).getAllByText('Se paga sin factura física: avisa a los 30 días sin pago unido')).toHaveLength(2)
    expect((within(g).getByText('hace 40 días') as HTMLElement).style.color).toBe('var(--c-laca)')   // 40 > 30 + 7
    expect((within(g).getByText('hace 33 días') as HTMLElement).style.color).not.toBe('var(--c-laca)')
    expect(within(g).getAllByRole('button', { name: 'Más tarde' })).toHaveLength(2)
    expect(screen.getByText('Sin foto, 3 días o más (1)')).toBeTruthy()
  })
  it('sin sueltas: lo dice', async () => {
    H.respuestas.fe_sueltas = lista([])
    pantalla()
    expect(await screen.findByText('No hay facturas sueltas en este local.')).toBeTruthy()
  })
})
