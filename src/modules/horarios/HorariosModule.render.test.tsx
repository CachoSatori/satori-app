// @vitest-environment happy-dom
// Horarios · la pantalla entera contra una base de mentira que guarda versiones y contesta como la 324 (choque, falta_motivo, cambio, red
// cortada). Cuida: los toques de copiar y publicar (≤ 12), que dos aparatos no se pisen callados, que sin señal no se pierda nada, que una
// publicada pida motivo y que el personal no tenga ni un botón de armar.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { aplicarOps } from './logica'
import type { Op, ResultadoOp, Turno, Vista } from './tipos'

const OTRA = '2027-01-11'
const L = '2027-01-04', PREVIA = '2026-12-28'
const H = vi.hoisted(() => ({ rol: 'manager', red: true, base: null as unknown, motivos: [] as (string | null)[], publicado: [] as unknown[], idb: new Map<string, unknown>(), pedidos: 0, lunes: [] as string[], espera: null as Promise<void> | null, sinAcceso: false }))
const B = () => H.base as Vista

vi.mock('../../shared/hooks/useAuth', () => { const p: Record<string, object> = {}; return { useAuth: () => ({ profile: (p[H.rol] ??= { id: `u-${H.rol}`, role: H.rol }) }) } })
vi.mock('../../shared/offline/idb', () => ({ STORES: { cache: 'cache' }, idbGet: async (_: string, k: string) => structuredClone(H.idb.get(k)), idbPut: async (_: string, v: unknown, k: string) => { H.idb.set(k, structuredClone(v)) }, idbDelete: async (_: string, k: string) => { H.idb.delete(k) }, idbKeys: async () => [...H.idb.keys()] }))
vi.mock('../inventario/useAngosto', () => ({ useAngosto: () => true }))
vi.mock('./Plantillas', () => ({ default: () => <p>plantillas</p> }))
vi.mock('../../shared/api/horarios', () => {
  const CORTE = { ok: false, red: true, error: 'Sin señal: probá de nuevo cuando vuelva.' }
  const con = async <T,>(f: () => T) => { H.pedidos++; return H.red ? f() : CORTE }
  const foto = () => structuredClone(H.base)
  return {
    localesDeHorarios: async () => [{ id: 'uno', nombre: 'Local Uno' }],
    leerCurva: () => con(() => ({ ok: true, dato: { semanas: 8, dias: { 1: { 12: 20, 18: 25, 19: 30, 20: 25 } } } })),
    leerSemana: (_: string, lunes: string | null) => con(() => ({ ok: true, dato: lunes === OTRA ? { ...(foto() as Vista), lunes: OTRA, semana: null, turnos: [] } : foto() })),
    armarSemana: () => con(() => {
      const v = B()
      v.semana = { estado: 'borrador', temporada: 'alta', revision: 1, publicada_en: null, cambiada_en: null }
      v.turnos = SEMANA(); v.turnos[1].empleado_id = null
      return { ok: true, dato: { ...(foto() as Vista), vaciados: [{ nombre: 'Beto Ficticio', por: 'baja', dia: L, puesto: 'Salón', entrada: '16:00', salida: '22:00' }] } }
    }),
    editarSemana: async (_u: string, _: string, lunes: string, ops: Op[], motivo: string | null) => { await H.espera; return con(() => {
      H.lunes.push(lunes)
      if (H.sinAcceso) return { ok: false, red: false, error: 'No tenés acceso a ese local.' }
      const v = B()
      if (v.semana!.estado === 'publicada' && !motivo) return { ok: false, red: false, error: 'Falta', detalle: 'falta_motivo' }
      H.motivos.push(motivo)
      const resultados: ResultadoOp[] = ops.map(o => {
        const t = v.turnos.find(x => x.id === o.turno) as (Turno & { ultimo?: string }) | undefined
        if (t && t.version !== o.base && t.ultimo !== o.tras) return { op: o.op, turno: o.turno, estado: 'choque', por: null }
        v.turnos = aplicarOps(v.turnos, [o]).map(x => (x.id === o.turno ? { ...x, version: (t?.version ?? 0) + 1, ultimo: o.op, por: 'Vos' } : x))
        return { op: o.op, turno: o.turno, estado: 'ok', por: null }
      })
      if (resultados.some(r => r.estado === 'ok')) v.semana!.revision!++
      return { ok: true, dato: { ...(foto() as Vista), resultados } }
    }) },
    publicarSemana: (_: string, __: string, revision: number, motivo: string | null) => con(() => {
      const v = B()
      if (revision !== v.semana!.revision) return { ok: false, red: false, error: 'Alguien cambió la semana mientras la mirabas: revisala antes de publicar.', detalle: 'cambio' }
      H.publicado.push(motivo); v.semana = { ...v.semana!, estado: 'publicada', publicada_en: '2027-01-02T05:30:00Z' }
      return { ok: true, dato: foto() }
    }),
  }
})
import HorariosModule from './HorariosModule'
import { olvidarMemoria } from './colas'
import EnvioHorarios, { HorariosSinMandar } from './EnvioHorarios'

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
const abrir = (url = '/horarios') => { toques = 0; return render(<MemoryRouter initialEntries={[url]}><HorariosModule /></MemoryRouter>) }
const celda = async (dia: string, horas: string) => (await within(await screen.findByRole('region', { name: dia })).findByText(horas)).closest('button')!
const elegir = async (dia: string, horas: string, quien: string) => { tocar(await celda(dia, horas)); tocar(within(await screen.findByRole('dialog')).getByText(quien)) }
/** El Inicio (u otra pantalla) con la app abierta: el envío de fondo y el renglón de lo que falta. */
const otraPantalla = () => render(<MemoryRouter><EnvioHorarios /><HorariosSinMandar /></MemoryRouter>)
/** «Publicar» de la hoja se habilita cuando ya se guardó lo propio. */
const publicarYa = async (n: string | RegExp = 'Publicar') => { const b = await waitFor(() => { const x = hoja().getByRole('button', { name: n }) as HTMLButtonElement; expect(x.disabled).toBe(false); return x }); tocar(b) }
const hoja = () => within(screen.getByRole('dialog'))

beforeEach(() => { H.rol = 'manager'; H.red = true; H.base = nueva(); H.motivos = []; H.publicado = []; H.lunes = []; H.espera = null; H.sinAcceso = false; H.idb.clear(); olvidarMemoria() })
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
    await publicarYa()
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
    await publicarYa()
    expect(await screen.findByText(/Alguien cambió la semana/)).toBeTruthy()
    expect(H.publicado).toEqual([])
  })
})

describe('publicar con lo propio sin resolver', () => {
  beforeEach(() => { H.base = nueva({ semana: { ...BORRADOR }, turnos: SEMANA() }) })
  it('con un cambio en camino espera; si ese cambio choca, no publica hasta resolverlo', async () => {
    abrir()
    await celda('lun 4', '16–22')
    B().turnos[1] = { ...B().turnos[1], empleado_id: 'ana', version: 2, por: 'Olga Ficticia' }; B().semana!.revision!++
    let soltar = () => {}
    H.espera = new Promise<void>(r => { soltar = r })
    await elegir('lun 4', '16–22', 'Caro')
    tocar(screen.getByRole('button', { name: 'Publicar' }))
    expect((hoja().getByRole('button', { name: 'Guardando tus cambios…' }) as HTMLButtonElement).disabled).toBe(true)
    soltar(); H.espera = null
    expect(await hoja().findByText('Un cambio tuyo no entró.')).toBeTruthy()
    const b = hoja().getByRole('button', { name: /^Publicar/ }) as HTMLButtonElement
    expect(b.disabled).toBe(true); fireEvent.click(b)
    expect(H.publicado).toEqual([])
    // cerrar y volver a abrir no alcanza: sigue sin resolver
    tocar(hoja().getByRole('button', { name: 'Cerrar' })); tocar(screen.getByRole('button', { name: 'Publicar' }))
    expect((hoja().getByRole('button', { name: /^Publicar/ }) as HTMLButtonElement).disabled).toBe(true)
    tocar(hoja().getByRole('button', { name: 'Cerrar' }))
    tocar(await screen.findByRole('button', { name: 'Dejar como está' }))
    tocar(screen.getByRole('button', { name: 'Publicar' }))
    await publicarYa()
    await waitFor(() => expect(H.publicado).toEqual([null]))
  })
  it('si con la hoja abierta llega algo de otra persona, hay que mirarlo antes', async () => {
    abrir()
    tocar(await screen.findByRole('button', { name: 'Publicar' }))
    B().turnos[2].empleado_id = 'caro'; B().semana!.revision!++
    window.dispatchEvent(new Event('online'))
    expect(await hoja().findByText('Otra persona cambió la semana recién.')).toBeTruthy()
    expect((hoja().getByRole('button', { name: 'Publicar' }) as HTMLButtonElement).disabled).toBe(true)
    tocar(hoja().getByRole('button', { name: 'Cerrar' })); tocar(screen.getByRole('button', { name: 'Publicar' }))
    await publicarYa()
    await waitFor(() => expect(H.publicado).toEqual([null]))
  })
})

it('el foco no sale de la hoja con Tab, para adelante ni para atrás', async () => {
  H.base = nueva({ semana: { ...BORRADOR }, turnos: SEMANA() })
  abrir()
  tocar(await celda('lun 4', '16–22'))
  const d = screen.getByRole('dialog'), xs = [...d.querySelectorAll('button')].filter(b => !b.disabled)
  xs[xs.length - 1].focus(); fireEvent.keyDown(document.activeElement!, { key: 'Tab' })
  expect(document.activeElement).toBe(xs[0])
  fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true })
  expect(document.activeElement).toBe(xs[xs.length - 1])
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
    olvidarMemoria()
    abrir()   // sin señal todavía: sale lo guardado, con lo pendiente encima
    expect((await celda('lun 4', '16–22')).textContent).toContain('Ana')
    expect(B().turnos[1].empleado_id).toBe('beto')
    H.red = true; window.dispatchEvent(new Event('online'))
    await waitFor(() => expect(B().turnos[1].empleado_id).toBe('ana'))
    await waitFor(() => expect([...H.idb.keys()].filter(k => k.startsWith('hor:cola'))).toEqual([]))
  })
  it('vuelve la señal con OTRA pantalla abierta: se manda igual, y mientras tanto el Inicio lo dice', async () => {
    const r = abrir(); await celda('lun 4', '16–22')
    H.red = false
    await elegir('lun 4', '16–22', 'Caro')
    r.unmount()
    otraPantalla()
    expect((await screen.findByRole('status')).textContent).toMatch(/semana del 4 ene:.*1 cambio sin mandar\. Se manda solo/)
    expect(B().turnos[1].empleado_id).toBe('beto')
    H.red = true; window.dispatchEvent(new Event('online'))
    await waitFor(() => expect(B().turnos[1].empleado_id).toBe('caro'))
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
  })
  it('al abrir la app en otra semana, o en el Inicio, se manda lo que quedó de la primera', async () => {
    const r = abrir(); await celda('lun 4', '16–22')
    H.red = false
    await elegir('lun 4', '16–22', 'Caro')
    await waitFor(() => expect(H.idb.has(`hor:cola:u-manager:uno:${L}`)).toBe(true))
    r.unmount(); olvidarMemoria(); H.red = true
    render(<MemoryRouter initialEntries={[`/horarios?semana=${OTRA}`]}><EnvioHorarios /><HorariosModule /></MemoryRouter>)
    await waitFor(() => expect(B().turnos[1].empleado_id).toBe('caro'))
    expect(H.lunes).toEqual([L])
  })
  it('si al mandarse de fondo choca, no se pierde: el Inicio dice que hay que resolverlo y la semana lo muestra', async () => {
    const r = abrir(); await celda('lun 4', '16–22')
    H.red = false
    await elegir('lun 4', '16–22', 'Caro')
    r.unmount()
    B().turnos[1] = { ...B().turnos[1], empleado_id: 'ana', version: 2, por: 'Olga Ficticia' }; B().semana!.revision!++
    H.red = true
    const o = otraPantalla()
    expect(await screen.findByText(/1 cambio tuyo no entró: hay que resolverlo/)).toBeTruthy()
    o.unmount(); olvidarMemoria()   // se cerró la app
    abrir()
    expect(await screen.findByText(/Olga Ficticia cambió Salón 16–22 del lun 4: ahora está Ana/)).toBeTruthy()
    expect(B().turnos[1].empleado_id).toBe('ana')
  })
  it('lo de un local al que ya no se entra se puede descartar desde el Inicio: pregunta, dice qué se pierde y no vuelve', async () => {
    const r = abrir(); await celda('lun 4', '16–22')
    H.red = false
    await elegir('lun 4', '16–22', 'Caro')
    r.unmount()
    const o = otraPantalla()
    await screen.findByText(/1 cambio sin mandar/)
    expect(screen.queryByRole('button', { name: 'Descartar' })).toBeNull()   // sin señal no se ofrece: se manda solo
    H.red = true; H.sinAcceso = true; window.dispatchEvent(new Event('online'))
    tocar(await screen.findByRole('button', { name: 'Descartar' }))
    expect(await screen.findByText('Salón 16–22 del lun 4: Caro Ficticia')).toBeTruthy()
    expect(screen.getByText(/No se puede deshacer/)).toBeTruthy()
    tocar(screen.getByRole('button', { name: 'No, dejarlo' }))
    expect(H.idb.has(`hor:cola:u-manager:uno:${L}`)).toBe(true)
    tocar(await screen.findByRole('button', { name: 'Descartar' }))
    await screen.findByText(/Se pierde esto/)
    tocar(screen.getByRole('button', { name: 'Descartar' }))
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
    await waitFor(() => expect(H.idb.has(`hor:cola:u-manager:uno:${L}`)).toBe(false))
    o.unmount(); olvidarMemoria(); otraPantalla()   // se cerró y se volvió a abrir la app
    await new Promise(x => setTimeout(x, 30))
    expect(screen.queryByRole('status')).toBeNull()
  })
  it('un salonero en el mismo aparato ni manda ni ve lo pendiente de la gerencia', async () => {
    const r = abrir(); await celda('lun 4', '16–22')
    H.red = false; await elegir('lun 4', '16–22', 'Caro'); await screen.findByText('1 sin mandar'); r.unmount()
    H.rol = 'salonero'; H.red = true
    otraPantalla(); window.dispatchEvent(new Event('online'))
    await new Promise(x => setTimeout(x, 30))
    expect([B().turnos[1].empleado_id, screen.queryByRole('status')]).toEqual(['beto', null])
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
  it('si el cambio pasa una regla, el motivo la nombra; en el historial queda escrita', async () => {
    const seis = [0, 1, 2, 3, 4, 5].map(i => t(`x${i}`, `2027-01-${String(4 + i).padStart(2, '0')}`, '11:00-16:00', 'ana'))
    H.base = nueva({ semana: { ...PUB }, turnos: [...seis, t('z', '2027-01-10', '11:00-16:00', null)], cambios: [{ accion: 'cambiar', antes: null, despues: { dia: L, puesto: 'Salón', entrada: '11:00', salida: '16:00', tipo: 'normal', empleado: 'Ana' }, avisos: [{ nombre: 'Ana Ficticia', regla: 'turnos', valor: 8, max: 6 }], motivo: 'x', por: 'Vos', en: '2027-01-02T05:30:00Z' }].slice(0, 1).map(c => ({ ...c, antes: c.despues })) as Vista['cambios'] })
    abrir()
    await elegir('dom 10', '11–16', 'Ana')
    expect(hoja().getByText('Ana: 7 turnos (máximo 6)')).toBeTruthy()
    tocar(hoja().getByRole('button', { name: 'Cerrar' }))
    await elegir('dom 10', '11–16', 'Caro')
    expect(hoja().queryByText(/máximo 6/)).toBeNull()
    tocar(hoja().getByRole('button', { name: 'Cerrar' })); tocar(screen.getByRole('button', { name: 'Historial (1)' }))
    expect(hoja().getByText('Pasa la regla: Ana Ficticia, 8 turnos (máximo 6)')).toBeTruthy()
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
