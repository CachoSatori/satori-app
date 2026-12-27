// @vitest-environment happy-dom
// Horarios · la pantalla entera contra una base de mentira que guarda versiones y contesta como la 324 (choque, falta_motivo, cambio, red
// cortada). Cuida: los toques de copiar y publicar (≤ 12), que dos aparatos no se pisen callados, que sin señal no se pierda nada, que una
// publicada pida motivo y que el personal no tenga ni un botón de armar.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { aplicarOps } from './logica'
import type { Op, ResultadoOp, Turno, Vista } from './tipos'

const L = '2027-01-04', PREVIA = '2026-12-28'
const H = vi.hoisted(() => ({ rol: 'manager', red: true, base: null as unknown, motivos: [] as (string | null)[], publicado: [] as unknown[], idb: new Map<string, unknown>(), pedidos: 0 }))
const B = () => H.base as Vista

vi.mock('../../shared/hooks/useAuth', () => { const p: Record<string, object> = {}; return { useAuth: () => ({ profile: (p[H.rol] ??= { id: `u-${H.rol}`, role: H.rol }) }) } })
vi.mock('../../shared/offline/idb', () => ({ STORES: { cache: 'cache' }, idbGet: async (_: string, k: string) => structuredClone(H.idb.get(k)), idbPut: async (_: string, v: unknown, k: string) => { H.idb.set(k, structuredClone(v)) }, idbDelete: async (_: string, k: string) => { H.idb.delete(k) } }))
vi.mock('../inventario/useAngosto', () => ({ useAngosto: () => true }))
vi.mock('./Plantillas', () => ({ default: () => <p>plantillas</p> }))
vi.mock('../../shared/api/horarios', () => {
  const CORTE = { ok: false, red: true, error: 'Sin señal: probá de nuevo cuando vuelva.' }
  const con = async <T,>(f: () => T) => { H.pedidos++; return H.red ? f() : CORTE }
  const foto = () => structuredClone(H.base)
  return {
    localesDeHorarios: async () => [{ id: 'uno', nombre: 'Local Uno' }],
    leerCurva: () => con(() => ({ ok: true, dato: { semanas: 8, dias: { 1: { 12: 20, 18: 25, 19: 30, 20: 25 } } } })),
    leerSemana: () => con(() => ({ ok: true, dato: foto() })),
    armarSemana: () => con(() => {
      const v = B()
      v.semana = { estado: 'borrador', temporada: 'alta', revision: 1, publicada_en: null, cambiada_en: null }
      v.turnos = SEMANA(); v.turnos[1].empleado_id = null
      return { ok: true, dato: { ...(foto() as Vista), vaciados: [{ nombre: 'Beto Ficticio', por: 'baja', dia: L, puesto: 'Salón', entrada: '16:00', salida: '22:00' }] } }
    }),
    editarSemana: (_: string, __: string, ops: Op[], motivo: string | null) => con(() => {
      const v = B()
      if (v.semana!.estado === 'publicada' && !motivo) return { ok: false, red: false, error: 'Falta', detalle: 'falta_motivo' }
      H.motivos.push(motivo)
      const resultados: ResultadoOp[] = ops.map(o => {
        const t = v.turnos.find(x => x.id === o.turno) as (Turno & { ultimo?: string }) | undefined
        if (t && t.version !== o.base && t.ultimo !== o.tras) return { op: o.op, turno: o.turno, estado: 'choque', por: null }
        v.turnos = aplicarOps(v.turnos, [o]).map(x => (x.id === o.turno ? { ...x, version: (t?.version ?? 0) + 1, ultimo: o.op, por: 'Vos' } : x))
        return { op: o.op, turno: o.turno, estado: 'ok', por: null }
      })
      v.semana!.revision!++
      return { ok: true, dato: { ...(foto() as Vista), resultados } }
    }),
    publicarSemana: (_: string, __: string, revision: number, motivo: string | null) => con(() => {
      const v = B()
      if (revision !== v.semana!.revision) return { ok: false, red: false, error: 'Alguien cambió la semana mientras la mirabas: revisala antes de publicar.', detalle: 'cambio' }
      H.publicado.push(motivo); v.semana = { ...v.semana!, estado: 'publicada', publicada_en: '2027-01-02T05:30:00Z' }
      return { ok: true, dato: foto() }
    }),
  }
})
import HorariosModule from './HorariosModule'

const t = (id: string, dia: string, h: string, empleado_id: string | null): Turno => ({ id, dia, puesto_id: 'salon', entrada: h.slice(0, 5), salida: h.slice(6), tipo: 'normal', plaza: 1, empleado_id, version: 1 })
const SEMANA = () => [t('a', L, '11:00-16:00', 'ana'), t('b', L, '16:00-22:00', 'beto'), t('c', '2027-01-05', '16:00-22:00', 'ana'), t('d', '2027-01-06', '16:00-22:00', 'ana')]
const nueva = (x: Partial<Vista> = {}): Vista => ({
  local: 'uno', lunes: L, hoy: '2027-01-01', acceso: 'edita', semana: null, turnos: [], puestos: [{ id: 'salon', area: 'salon', nombre: 'Salón', orden: 1 }],
  personas: [{ id: 'ana', nombre: 'Ana Ficticia', puestos: ['salon'] }, { id: 'beto', nombre: 'Beto Ficticio', puestos: ['salon'] }, { id: 'caro', nombre: 'Caro Ficticia', puestos: ['salon'] }],
  limites: { max_turnos: 6, max_dobles: 1 }, fuera: [], anterior: { lunes: PREVIA }, cambios: [], ...x,
})
const BORRADOR = { estado: 'borrador' as const, temporada: 'alta' as const, revision: 5, publicada_en: null, cambiada_en: null }

let toques = 0
const tocar = (e: Element) => { toques++; fireEvent.click(e) }
const abrir = () => { toques = 0; return render(<MemoryRouter initialEntries={['/horarios']}><HorariosModule /></MemoryRouter>) }
const celda = async (dia: string, horas: string) => (await within(await screen.findByRole('region', { name: dia })).findByText(horas)).closest('button')!
const elegir = async (dia: string, horas: string, quien: string) => { tocar(await celda(dia, horas)); tocar(within(await screen.findByRole('dialog')).getByText(quien)) }
const hoja = () => within(screen.getByRole('dialog'))

beforeEach(() => { H.rol = 'manager'; H.red = true; H.base = nueva(); H.motivos = []; H.publicado = []; H.idb.clear() })
afterEach(cleanup)

describe('armar y publicar', () => {
  it('copiar la semana y publicarla con 3 cambios: 9 toques acá (10 desde el Inicio), y avisa quién quedó afuera', async () => {
    abrir()
    tocar(await screen.findByRole('button', { name: /^Copiar la semana 28 dic–3 ene/ }))
    expect(await screen.findByText(/Beto está de baja/)).toBeTruthy()
    await elegir('lun 4', '16–22', 'Caro')
    await elegir('mar 5', '16–22', 'Caro')
    await elegir('mié 6', '16–22', 'Beto')
    tocar(screen.getByRole('button', { name: 'Publicar' }))
    tocar(hoja().getByRole('button', { name: 'Publicar' }))
    expect(await screen.findByText(/ya la ve el equipo/)).toBeTruthy()
    expect(toques).toBe(9)
    expect(B().turnos.map(x => x.empleado_id)).toEqual(['ana', 'caro', 'caro', 'beto'])
    expect(H.publicado).toEqual([null])
  })
  it('la misma persona en varios días de la fila: un toque por día más uno', async () => {
    H.base = nueva({ semana: { ...BORRADOR }, turnos: SEMANA().map(x => ({ ...x, empleado_id: null })) })
    abrir()
    tocar(await celda('lun 4', '16–22'))
    tocar(hoja().getByRole('button', { name: 'mar 5' })); tocar(hoja().getByRole('button', { name: 'mié 6' })); tocar(hoja().getByText('Caro'))
    await waitFor(() => expect(B().turnos.filter(x => x.empleado_id === 'caro').map(x => x.id)).toEqual(['b', 'c', 'd']))
  })
  it('quien ya está a esa hora no se puede poner; «Pasar acá» lo mueve', async () => {
    H.base = nueva({ semana: { ...BORRADOR }, turnos: [t('a', L, '16:00-22:00', 'ana'), t('b', L, '18:00-23:00', null)] })
    abrir()
    tocar(await celda('lun 4', '18–23'))
    expect(hoja().getByText(/ya está 16–22/)).toBeTruthy()
    tocar(hoja().getByText('Pasar acá'))
    await waitFor(() => expect(B().turnos.map(x => x.empleado_id)).toEqual([null, 'ana']))
  })
  it('con 7 turnos, publicar pide motivo y lo manda', async () => {
    H.base = nueva({ semana: { ...BORRADOR }, turnos: [0, 1, 2, 3, 4, 5, 6].map(i => t(`x${i}`, `2027-01-${String(4 + i).padStart(2, '0')}`, '11:00-16:00', 'ana')) })
    abrir()
    tocar(await screen.findByRole('button', { name: 'Publicar' }))
    expect(hoja().getByText('Ana: 7 turnos (máximo 6)')).toBeTruthy()
    const b = hoja().getByRole('button', { name: 'Publicar igual' }) as HTMLButtonElement
    expect(b.disabled).toBe(true)
    tocar(hoja().getByRole('button', { name: 'Semana pico' })); tocar(b)
    await waitFor(() => expect(H.publicado).toEqual(['Semana pico']))
  })
})

describe('dos aparatos', () => {
  beforeEach(() => { H.base = nueva({ semana: { ...BORRADOR }, turnos: SEMANA() }) })
  it('si otro cambió la misma celda, no lo pisa: muestra los dos y deja elegir', async () => {
    abrir()
    await celda('lun 4', '16–22')
    B().turnos[1] = { ...B().turnos[1], empleado_id: 'ana', version: 2, por: 'Olga Ficticia' }   // el otro aparato
    await elegir('lun 4', '16–22', 'Caro')
    expect(await screen.findByText(/Olga Ficticia cambió Salón 16–22 del lun 4: ahora está Ana/)).toBeTruthy()
    expect(screen.getByText(/Vos habías puesto a Caro/)).toBeTruthy()
    expect(B().turnos[1].empleado_id).toBe('ana')
    tocar(screen.getByRole('button', { name: 'Poner lo mío' }))
    await waitFor(() => expect(B().turnos[1].empleado_id).toBe('caro'))
    expect(screen.queryByText(/Olga Ficticia cambió/)).toBeNull()
  })
  it('no publica lo que no vio: si otro cambió la semana, vuelve a leer y lo dice', async () => {
    abrir()
    tocar(await screen.findByRole('button', { name: 'Publicar' }))
    B().turnos[2].empleado_id = 'caro'; B().semana!.revision = 9
    tocar(hoja().getByRole('button', { name: 'Publicar' }))
    expect(await screen.findByText(/Alguien cambió la semana/)).toBeTruthy()
    expect(H.publicado).toEqual([])
  })
})

describe('sin señal', () => {
  beforeEach(() => { H.base = nueva({ semana: { ...BORRADOR }, turnos: SEMANA() }) })
  it('sigue armando, no publica, guarda lo tecleado en el aparato y lo manda al volver (también si se cerró la app)', async () => {
    const r = abrir()
    await celda('lun 4', '16–22')
    H.red = false
    await elegir('lun 4', '16–22', 'Caro')
    await elegir('lun 4', '16–22', 'Ana')   // Ana está 11–16: doble, no se pisa
    expect(await screen.findByText('2 sin mandar')).toBeTruthy()
    expect((await celda('lun 4', '16–22')).textContent).toContain('Ana')
    tocar(screen.getByRole('button', { name: 'Publicar' }))
    expect((hoja().getByRole('button', { name: /^Publicar/ }) as HTMLButtonElement).disabled).toBe(true)
    r.unmount()
    abrir()   // sin señal todavía: sale lo guardado, con lo pendiente encima
    expect((await celda('lun 4', '16–22')).textContent).toContain('Ana')
    expect(B().turnos[1].empleado_id).toBe('beto')
    H.red = true; window.dispatchEvent(new Event('online'))
    await waitFor(() => expect(B().turnos[1].empleado_id).toBe('ana'))
    await waitFor(() => expect([...H.idb.keys()].filter(k => k.startsWith('hor:cola'))).toEqual([]))
  })
  it('lo guardado de la gerencia no lo ve el personal en el mismo aparato', async () => {
    const r = abrir(); await celda('lun 4', '16–22'); r.unmount()
    H.rol = 'salonero'; H.red = false
    abrir()
    expect(await screen.findByText(/sin esta semana guardada en el aparato|No se pudieron leer los locales/)).toBeTruthy()
    expect(screen.queryByText('Ana')).toBeNull()
  })
})

describe('publicada', () => {
  const PUB = { ...BORRADOR, estado: 'publicada' as const, publicada_en: '2027-01-02T05:30:00Z' }
  it('cambiar pide motivo antes de mandar nada; con uno de siempre, un toque', async () => {
    H.base = nueva({ semana: { ...PUB }, turnos: SEMANA() })
    abrir()
    await elegir('lun 4', '16–22', 'Caro')
    expect(H.motivos).toEqual([]); expect(B().turnos[1].empleado_id).toBe('beto')
    tocar(await screen.findByRole('button', { name: 'No puede venir' }))
    expect(await screen.findByText(/El equipo ya lo ve/)).toBeTruthy()
    expect([H.motivos, B().turnos[1].empleado_id]).toEqual([['No puede venir'], 'caro'])
    expect(screen.getByRole('button', { name: 'Compartir imagen' })).toBeTruthy()
  })
  it('el personal la ve sin un solo control ni dato de gerencia', async () => {
    H.rol = 'salonero'
    const v = nueva({ acceso: 'personal', semana: { estado: 'publicada', publicada_en: PUB.publicada_en, cambiada_en: null }, turnos: SEMANA(), limites: undefined, fuera: undefined, cambios: undefined, anterior: undefined })
    H.base = v
    const r = abrir()
    await screen.findByRole('region', { name: 'lun 4' })
    expect(r.container.textContent).not.toMatch(/Publicar|Plantillas|Personas|Agregar|sin cubrir|venta|\d h\b|⚠|Compartir/)
    expect(r.container.querySelectorAll('.hor-dia button')).toHaveLength(0)
  })
  it('sin publicar, el personal ve que falta y nada más; el contador mira y no arma', async () => {
    H.rol = 'salonero'; H.base = { ...nueva({ acceso: 'personal' }), anterior: undefined }
    const r = abrir()
    expect(await screen.findByText(/todavía no está publicado/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Copiar|Armar|Plantillas/ })).toBeNull()
    r.unmount()
    H.rol = 'contador'; H.base = nueva({ acceso: 'lee', semana: { ...BORRADOR }, turnos: SEMANA() })
    abrir()
    await screen.findByRole('region', { name: 'lun 4' })
    expect(screen.queryByRole('button', { name: /^Publicar|Agregar|Volver a armar/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Personas' })).toBeTruthy()
  })
})
