// @vitest-environment happy-dom
// 316 · «Anotar merma» entera, desde el inicio de Satori Conteo: toques contados, preguntas, sin señal, deshacer, anular y lo que la tablet no muestra.
// La base es de mentira (`BD`) y hace lo mismo que la 316 con los ids. Datos ficticios.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { FRENO } from './frenoToques'
import type { ItemMerma } from './colaMerma'

const BD = vi.hoisted(() => ({ filas: new Map<string, Record<string, unknown>>(), senal: true, falta: false, siempre: ['p1'] as string[], rechazo: null as null | { motivo: string; credencial?: boolean }, intentos: [] as string[], anular: null as null | { motivo: string }, otras: [] as Record<string, unknown>[] }))
const H = vi.hoisted(() => ({ aparatoCatalogo: vi.fn(), aparatoEnviar: vi.fn(async () => ({ tipo: 'ok' })), aparatoVezPasada: vi.fn(), aparatoActivar: vi.fn() }))
vi.mock('../../../shared/api/invConteo', () => H)
vi.mock('../../../shared/api/invEncuesta', () => ({ encuestaAbrir: vi.fn(async () => ({ ok: false, error: 'x' })) }))
vi.mock('../../../shared/api/invLugaresAparato', () => ({}))
vi.mock('../../../shared/api/recetasEncuesta', () => ({ recetasAbrir: vi.fn(async () => ({ ok: false, error: 'x' })) }))
vi.mock('../../../shared/api/invCierre', () => ({ aparatoCierreVer: vi.fn(async () => ({ ok: false, falta: true, error: 'x' })) }))
vi.mock('../../../shared/api/invDudas', () => ({}))
vi.mock('../../../shared/api/recetarioJefe', () => ({ jefeFichas: vi.fn(async () => ({ ok: false, error: 'x' })) }))
vi.mock('../../../shared/api/invMermas', async () => {
  const { parsearMermaHoy } = await import('./mermaLogica')
  return {
    aparatoMermaHoy: vi.fn(async () => (BD.falta ? { ok: false, falta: true, error: 'x' } : !BD.senal ? { ok: false, red: true, error: 'x' }
      : { ok: true, data: parsearMermaHoy({ disponible: true, hoy: todayCR(), ahora: new Date().toISOString(), siempre: BD.siempre, mermas: [...BD.filas.values(), ...BD.otras] }) })),
    aparatoMermaAnotar: vi.fn(async (_c: string, x: ItemMerma) => {
      if (!BD.senal) return { tipo: 'red' }
      BD.intentos.push(x.id)
      if (BD.rechazo) return { tipo: 'rechazo', ...BD.rechazo }
      if (!BD.filas.has(x.id)) BD.filas.set(x.id, { id: x.id, producto_id: x.producto, nombre: x.nombre, cantidad: x.cantidad, unidad: x.unidad, tecleado: x.enKilos ? x.tecleado : null, tecleado_unidad: x.enKilos ? 'kg' : null, motivo: x.motivo, nota: x.nota, momento: x.anotada_en, dia: dateCR(x.anotada_en), anulada: false, quien: x.empleado })
      return { tipo: 'ok', cantidad: x.cantidad, momento: x.anotada_en }
    }),
    aparatoMermaAnular: vi.fn(async (_c: string, _a: string, _e: string, id: string, motivo: string) => {
      if (!BD.senal) return { tipo: 'red' }
      if (BD.anular) return { tipo: 'rechazo', ...BD.anular }
      const f = BD.filas.get(id) ?? BD.otras.find(y => y.id === id); if (!f) return { tipo: 'no_esta' }
      if (f.dia !== todayCR()) return { tipo: 'rechazo', motivo: 'Es de ayer: solo la anula el jefe de Cocina.' }
      BD.filas.set(id, { ...BD.filas.get(id), anulada: true, motivo_anular: motivo }); return { tipo: 'ok' }
    }),
  }
})
import ConteoAparato from './ConteoAparato'
import { OLVIDA_MS } from './MermaAparato'
import { dateCR, todayCR } from '../../../shared/utils'
import { aparatoMermaAnotar, aparatoMermaAnular, aparatoMermaHoy } from '../../../shared/api/invMermas'

const CAT = { local: 'l', area: 'cocina', hoy: '2026-12-09', fecha_conteo: '2026-12-07', abierta: true, empleados: [{ id: 'e1', nombre: 'Nombre A.' }, { id: 'e2', nombre: 'Nombre B.' }], lugares: [
  { id: 'L1', nombre: 'Cámara 1', orden: 1, envio: null, productos: [{ id: 'p1', nombre: 'Pescado A', unidad: 'g', orden: 1 }, { id: 'p2', nombre: 'Aguacate', unidad: 'ud', orden: 2 }] },
  { id: 'L2', nombre: 'Seco', orden: 2, envio: null, productos: [{ id: 'p3', nombre: 'Arroz', unidad: 'ud', orden: 1, unidad_base: 'g', contenido_base: 5000 }, { id: 'p4', nombre: 'Salsa B', unidad: 'galon', orden: 2 }] }] }
const cred = (areas = ['cocina']) => localStorage.setItem('inv.aparato.credencial.v1', JSON.stringify({ credencial: 'v'.repeat(64), local: 'l', areas, nombre: 'Tablet', vence_en: '2027-01-01' }))
let toques = 0
const tocar = async (x: HTMLElement | string) => { toques++; await act(async () => { fireEvent.click(typeof x === 'string' ? screen.getByRole('button', { name: x }) : x) }) }
const teclear = async (n: string) => { const antes = toques; for (const c of n) await tocar(c === ',' ? 'coma' : c); toques = antes }   // el número se cuenta aparte
const pasar = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const abrir = async () => { const r = render(<ConteoAparato propia />); await pasar(0); return r }
const senal = async (hay: boolean) => { BD.senal = hay; Object.defineProperty(navigator, 'onLine', { value: hay, configurable: true }); await act(async () => { window.dispatchEvent(new Event(hay ? 'online' : 'offline')) }); await pasar(0) }
const merma = () => within(screen.getByTestId('merma'))
const entrar = async () => { await abrir(); await tocar('Anotar merma'); await tocar(merma().getByRole('button', { name: 'Nombre A.' })) }
const cola = (): ItemMerma[] => JSON.parse(localStorage.getItem('inv.merma.cola.v1:l') ?? '[]')

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-09T16:12:00Z')); localStorage.clear(); toques = 0; Object.assign(FRENO, { asentar: 0, doble: 0, pausa: 0 })
  Object.assign(BD, { senal: true, falta: false, siempre: ['p1'], rechazo: null, intentos: [], anular: null, otras: [] }); BD.filas.clear()
  H.aparatoCatalogo.mockImplementation(async (_c: string, area: string) => (BD.senal ? { ok: true, data: { ...CAT, area } } : { ok: false, red: true, error: 'x' })); cred()
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
})
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('anotar', () => {
  it('4 toques más el número la primera, 2 más el número la siguiente; dice qué quedó y sale sola', async () => {
    await abrir(); await tocar('Anotar merma')
    expect(merma().getByText('Merma · Cocina · hoy, mié 9-dic')).toBeTruthy(); expect(merma().getByText('¿Quién anota?')).toBeTruthy()
    await tocar(merma().getByRole('button', { name: 'Nombre A.' }))
    await tocar(within(screen.getByTestId('merma-siempre')).getByRole('button', { name: 'Pescado A' })); await teclear('800'); await tocar('Se venció o se puso feo')
    expect(toques).toBe(4); expect(screen.getByTestId('merma-hecho').textContent).toContain('Anotado: 800 g de Pescado A · se venció o se puso feo.')
    await tocar(within(screen.getByTestId('merma-siempre')).getByRole('button', { name: 'Pescado A' })); await teclear('300'); await tocar('Se cayó o se rompió')
    expect(toques).toBe(6); expect(BD.filas.size).toBe(0)
    await pasar(8100); expect([...BD.filas.values()].map(f => [f.cantidad, f.motivo])).toEqual([[800, 'se_vencio'], [300, 'se_cayo']]); expect(cola()).toEqual([])
    expect(merma().getByText('Anotado hoy · 2')).toBeTruthy()
  })
  it('sin número no se puede guardar', async () => { await entrar(); await tocar('Pescado A'); expect((screen.getByRole('button', { name: 'Se cayó o se rompió' }) as HTMLButtonElement).disabled).toBe(true); expect(merma().getByText(/Primero poné cuánto/)).toBeTruthy() })
  it('doble toque en el motivo: una sola', async () => {
    await entrar(); Object.assign(FRENO, { asentar: 400, doble: 350, pausa: 600 }); await pasar(700)
    await tocar('Pescado A'); await pasar(700); await teclear('800'); const b = screen.getByRole('button', { name: 'Se cayó o se rompió' })
    await act(async () => { fireEvent.click(b); fireEvent.click(b) }); expect(cola()).toHaveLength(1)
  })
  it('«5» en gramos: pregunta, y «5 kg» guarda 5000 g tecleados como 5 kg', async () => {
    await entrar(); await tocar('Pescado A'); await teclear('5'); await tocar('Se cayó o se rompió')
    expect(screen.getByTestId('merma-pregunta').textContent).toContain('¿Son 5 gramos o 5 kilos?'); expect(cola()).toEqual([])
    await tocar('5 kg'); expect(cola()).toMatchObject([{ tecleado: 5, enKilos: true, cantidad: 5000, unidad: 'g' }]); expect(screen.getByTestId('merma-hecho').textContent).toContain('Anotado: 5 kg de Pescado A')
  })
  it('por unidad con contenido, en kilos: divide por el contenido; sin contenido no se ofrece', async () => {
    await entrar(); await tocar('Seco'); await tocar('Arroz'); await tocar('kg'); await teclear('1'); await tocar('Se cayó o se rompió'); expect(cola()).toMatchObject([{ tecleado: 1, enKilos: true, cantidad: 0.2, unidad: 'ud' }])
    await tocar('‹ Lugares'); await tocar('Cámara 1'); await tocar('Aguacate'); expect(screen.queryByRole('button', { name: 'kg' })).toBeNull(); expect(screen.getByRole('button', { name: '½' })).toBeTruthy()
  })
  it('número raro: «Corregir» no guarda; «Sí», sí', async () => {
    await entrar(); await tocar('Seco'); await tocar('Salsa B'); await teclear('24'); await tocar('Se cayó o se rompió'); expect(screen.getByTestId('merma-pregunta').textContent).toContain('¿Seguro que son 24 galones?')
    await tocar('Corregir'); expect(cola()).toEqual([]); await tocar('Se cayó o se rompió'); await tocar('Sí'); expect(cola()).toHaveLength(1)
  })
  it('repetida a los 3 minutos: «No, era esa» no guarda; «Sí, es otra», sí. También si la anotó otra tablet', async () => {
    BD.otras = [{ id: 'x9', producto_id: 'p2', nombre: 'Aguacate', cantidad: 2, unidad: 'ud', motivo: 'se_cayo', momento: '2026-12-09T16:09:00Z', dia: '2026-12-09', anulada: false }]
    await entrar(); await tocar('Cámara 1'); await tocar('Aguacate'); await teclear('2'); await tocar('Se cayó o se rompió')
    expect(screen.getByTestId('merma-pregunta').textContent).toContain('Hace 3 min ya se anotaron 2 ud de este producto. ¿Es otra?')
    await tocar('No, era esa'); expect(cola()).toEqual([]); await tocar('Aguacate'); await teclear('2'); await tocar('Se cayó o se rompió'); await tocar('Sí, es otra'); expect(cola()).toHaveLength(1)
  })
  it('«Otro…» pide qué pasó', async () => {
    await entrar(); await tocar('Pescado A'); await teclear('800'); await tocar('Otro…'); expect((screen.getByRole('button', { name: 'Anotar' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Contá en pocas palabras qué pasó.'), { target: { value: ' se mojó ' } }); await tocar('Anotar'); expect(cola()).toMatchObject([{ motivo: 'otro', nota: 'se mojó' }])
  })
  it('lo buscado que no está: dice por qué', async () => { await entrar(); fireEvent.change(screen.getByLabelText('Buscar'), { target: { value: 'zzz' } }); expect(screen.getByTestId('merma-no-esta').textContent).toContain('Solo se anota lo que se cuenta'); fireEvent.change(screen.getByLabelText('Buscar'), { target: { value: 'agua' } }); expect(merma().getByRole('button', { name: 'Aguacate' })).toBeTruthy() })
  it('la tablet no pudo guardar: lo dice y no borra lo tecleado', async () => {
    await entrar(); await tocar('Pescado A'); await teclear('800'); const ls = globalThis.localStorage
    vi.stubGlobal('localStorage', { getItem: (k: string) => ls.getItem(k), setItem: () => { throw new Error('lleno') }, removeItem: () => undefined }); await tocar('Se cayó o se rompió'); vi.unstubAllGlobals()
    expect(merma().getByText(/Esta tablet no la pudo guardar/)).toBeTruthy(); expect(screen.getByTestId('merma-numero').textContent).toBe('800 g'); expect(screen.queryByTestId('merma-hecho')).toBeNull()
  })
})

describe('deshacer y anular', () => {
  it('«Deshacer» en los 8 segundos: nunca llega a la base', async () => { await entrar(); await tocar('Pescado A'); await teclear('800'); await tocar('Se cayó o se rompió'); await pasar(5000); await tocar('Deshacer'); await pasar(60_000); expect(BD.intentos).toEqual([]); expect(cola()).toEqual([]); expect(merma().getByText('Anotado hoy · 0')).toBeTruthy() })
  it('una que ya salió: dos toques, con motivo; queda a la vista, tachada', async () => {
    await entrar(); await tocar('Pescado A'); await teclear('800'); await tocar('Se cayó o se rompió'); await pasar(8100); toques = 0
    await tocar('Anular'); expect(screen.getByText('¿Anular esta merma?')).toBeTruthy(); await tocar('Me equivoqué de cantidad'); expect(toques).toBe(2)
    expect(vi.mocked(aparatoMermaAnular).mock.lastCall?.slice(1)).toEqual(['cocina', 'e1', [...BD.filas.keys()][0], 'cantidad'])
    expect(merma().getByText('Anulada. Queda a la vista, tachada.')).toBeTruthy(); expect(screen.getByTestId('merma-hoy').querySelector('s')?.textContent).toContain('Pescado A · 800 g'); expect(merma().getByText('Anotado hoy · 0')).toBeTruthy()
  })
  it('si no le toca, lo dice la base; sin señal, también se dice', async () => {
    BD.otras = [{ id: 'x9', producto_id: 'p2', nombre: 'Aguacate', cantidad: 2, unidad: 'ud', motivo: 'se_cayo', momento: '2026-12-09T14:09:00Z', dia: '2026-12-09', anulada: false }]; BD.anular = { motivo: 'Solo la anula quien la anotó o el jefe de Cocina.' }
    await entrar(); await tocar('Anular'); await tocar('No era merma'); expect(merma().getByText('Solo la anula quien la anotó o el jefe de Cocina.')).toBeTruthy()
    BD.anular = null; BD.senal = false; await tocar('Anular'); await tocar('No era merma'); expect(merma().getByText(/No hubo respuesta. Fijate si hay señal/)).toBeTruthy()
  })
})

describe('sin señal', () => {
  it('guarda, lo dice, sobrevive a cerrar la app y sale sola al volver, una sola vez', async () => {
    await entrar(); await senal(false); await tocar('Pescado A'); await teclear('800'); await tocar('Se cayó o se rompió')
    expect(screen.getByTestId('merma-hecho').textContent).toContain('Sin señal: quedó guardada en esta tablet y sale sola cuando vuelva.'); await pasar(40_000)
    expect(screen.getByTestId('merma-hoy').textContent).toContain('falta mandar'); expect(BD.intentos).toEqual([]); cleanup()
    await abrir(); expect(cola()).toHaveLength(1); await tocar('Anotar merma'); await tocar(merma().getByRole('button', { name: 'Nombre B.' })); expect(screen.getByTestId('merma-hoy').textContent).toContain('ves solo lo que anotó esta tablet')
    await senal(true); await pasar(100); expect(BD.filas.size).toBe(1); expect(cola()).toEqual([]); await pasar(60_000); expect(BD.intentos).toHaveLength(1)
  })
  it('sin red ni se intenta: «Deshacer», minutos después, la saca y nunca llega a la base', async () => {
    vi.mocked(aparatoMermaAnotar).mockClear()
    await entrar(); await senal(false); await tocar('Pescado A'); await teclear('800'); await tocar('Se cayó o se rompió'); await pasar(100_000); expect(aparatoMermaAnotar).not.toHaveBeenCalled()
    await tocar('Deshacer'); expect(merma().getByText('Listo: no queda anotada.')).toBeTruthy(); await senal(true); await pasar(60_000); expect(aparatoMermaAnotar).not.toHaveBeenCalled(); expect(BD.filas.size).toBe(0)
  })
  it('se perdió la respuesta: reintenta el mismo id y queda una', async () => {
    const real = vi.mocked(aparatoMermaAnotar).getMockImplementation()!
    vi.mocked(aparatoMermaAnotar).mockImplementationOnce(async (...x) => { await real(...x); return { tipo: 'red' } })
    await entrar(); await tocar('Pescado A'); await teclear('800'); await tocar('Se cayó o se rompió'); await pasar(8100); expect(cola()).toHaveLength(1); await pasar(30_000); expect(cola()).toEqual([]); expect(BD.filas.size).toBe(1); expect(BD.intentos).toHaveLength(2); expect(new Set(BD.intentos).size).toBe(1)
  })
  it('primera vez sin señal y sin lista', async () => { await senal(false); await abrir(); await tocar('Anotar merma'); expect(merma().getByText('Sin señal y sin la lista guardada en esta tablet: conectate una vez.')).toBeTruthy() })
  it('rechazada: se ve en el inicio y adentro, con el motivo', async () => {
    BD.rechazo = { motivo: 'Ese producto ya no se cuenta en Cocina: avisale al jefe.' }; await entrar(); await tocar('Pescado A'); await teclear('800'); await tocar('Se cayó o se rompió'); await pasar(8100)
    expect(merma().getByText('Ese producto ya no se cuenta en Cocina: avisale al jefe.')).toBeTruthy(); await tocar(merma().getByRole('button', { name: 'Volver al inicio' })); expect(screen.getByText('Una merma no se guardó.')).toBeTruthy()
    BD.rechazo = null; await tocar('Anotar merma'); await tocar(merma().getByRole('button', { name: 'Nombre A.' })); await tocar('Mandar de nuevo'); await pasar(100); expect(BD.filas.size).toBe(1)
  })
})

describe('tablet abierta de un día para el otro, y con otras tablets', () => {
  const una = async () => { await entrar(); await tocar('Pescado A'); await teclear('800'); await tocar('Se cayó o se rompió'); await pasar(8100) }
  const salir = () => tocar(merma().getByRole('button', { name: 'Volver al inicio' }))
  const otra = (id: string, momento: string) => ({ id, producto_id: 'p2', nombre: 'Aguacate', cantidad: 2, unidad: 'ud', motivo: 'se_cayo', momento, dia: dateCR(momento), anulada: false })
  it('al otro día abre con la fecha de hoy y lo de ayer bajo «Ayer»; también sin señal', async () => {
    await una(); await salir(); vi.setSystemTime(new Date('2026-12-10T14:00:00Z')); await senal(false); await tocar('Anotar merma'); expect(merma().getByText('Merma · Cocina · hoy, jue 10-dic')).toBeTruthy()
    await tocar(merma().getByRole('button', { name: 'Nombre A.' })); expect(merma().getByText('Anotado hoy · 0')).toBeTruthy()
    await senal(true); await pasar(100); expect(merma().getByText('Anotado hoy · 0')).toBeTruthy(); expect(merma().getByText('Ayer')).toBeTruthy()
  })
  it('al abrir ya cambió el día, antes de que la base conteste', async () => {
    await una(); await salir(); vi.setSystemTime(new Date('2026-12-10T14:00:00Z')); vi.mocked(aparatoMermaHoy).mockImplementationOnce(() => new Promise(() => undefined)); await tocar('Anotar merma'); await pasar(0)
    expect(merma().getByText('Merma · Cocina · hoy, jue 10-dic')).toBeTruthy()
  })
  it('lee al abrir: lo de otra tablet se ve y pregunta si es la misma', async () => {
    await abrir(); BD.otras = [otra('x9', '2026-12-09T16:11:00Z')]; await tocar('Anotar merma'); await tocar(merma().getByRole('button', { name: 'Nombre A.' })); await pasar(0); expect(screen.getByTestId('merma-x9')).toBeTruthy()
    await tocar('Cámara 1'); await tocar('Aguacate'); await teclear('2'); await tocar('Se cayó o se rompió'); expect(screen.getByTestId('merma-pregunta').textContent).toContain('ya se anotaron 2 ud')
  })
  it('con la pantalla abierta: al volver a mirarla y cada minuto, y nunca sin parar', async () => {
    await entrar(); await pasar(100); vi.mocked(aparatoMermaHoy).mockClear(); await pasar(1000); expect(aparatoMermaHoy).not.toHaveBeenCalled()
    BD.otras = [otra('x1', '2026-12-09T16:11:00Z')]; await act(async () => { document.dispatchEvent(new Event('visibilitychange')) }); await pasar(0); expect(screen.getByTestId('merma-x1')).toBeTruthy()
    BD.otras = [...BD.otras, otra('x2', '2026-12-09T16:11:30Z')]; await pasar(60_000); expect(screen.getByTestId('merma-x2')).toBeTruthy(); expect(vi.mocked(aparatoMermaHoy).mock.calls.length).toBeLessThanOrEqual(3)
  })
  it('una respuesta vieja que llega tarde no pisa la anulación', async () => {
    await una(); let soltar = () => undefined as void; const vieja = [...BD.filas.values()].map(f => ({ ...f }))
    const { parsearMermaHoy } = await import('./mermaLogica')
    vi.mocked(aparatoMermaHoy).mockImplementationOnce(() => new Promise(ok => { soltar = () => ok({ ok: true, data: parsearMermaHoy({ disponible: true, hoy: '2026-12-09', ahora: new Date().toISOString(), siempre: [], mermas: vieja }) }) }))
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) }); await tocar('Anular'); await tocar('No era merma'); await act(async () => { soltar() }); await pasar(0)
    expect(screen.getByTestId('merma-hoy').querySelector('s')).toBeTruthy()
  })
})

describe('«Deshacer» no afirma lo que no sabe', () => {
  const perdida = async (llega: boolean) => {       // hay red pero no contesta: se intentó y no se sabe
    const real = vi.mocked(aparatoMermaAnotar).getMockImplementation()!; vi.mocked(aparatoMermaAnotar).mockImplementationOnce(async (...x) => { if (llega) await real(...x); return { tipo: 'red' } })
    await entrar(); await tocar('Pescado A'); await teclear('800'); await tocar('Se cayó o se rompió'); await pasar(8100); BD.senal = false; await tocar('Deshacer')
    expect(merma().queryByText('Listo: no queda anotada.')).toBeNull(); expect(merma().getByText(/no se sabe si llegó. Queda «falta deshacer»/)).toBeTruthy(); expect(screen.getByTestId('merma-hoy').textContent).toContain('falta deshacer')
  }
  it('había llegado y vuelve la señal el mismo día: queda anulada', async () => { await perdida(true); BD.senal = true; await pasar(30_000); expect([...BD.filas.values()]).toMatchObject([{ anulada: true }]); expect(cola()).toEqual([])
    expect(merma().queryByText(/falta deshacer/)).toBeNull(); expect(merma().getByText('Listo: había llegado y quedó anulada.')).toBeTruthy() })
  it('no había llegado y vuelve el mismo día: el aviso también cambia', async () => { await perdida(false); BD.senal = true; await pasar(95_000); expect(cola()).toEqual([]); expect(merma().queryByText(/falta deshacer/)).toBeNull(); expect(merma().getByText('Listo: ya no queda anotada.')).toBeTruthy() })
  it('no había llegado y la señal vuelve al otro día: no entra nunca', async () => { await perdida(false); vi.setSystemTime(new Date('2026-12-10T14:00:00Z')); BD.senal = true; await pasar(30_000); expect(BD.filas.size).toBe(0); expect(cola()).toEqual([]) })
  it('había llegado y vuelve al otro día: dice que quedó anotada y quién la anula, y el aviso se puede quitar', async () => {
    await perdida(true); await tocar(merma().getByRole('button', { name: 'Volver al inicio' })); expect(screen.getByText('Una merma falta deshacer.')).toBeTruthy()
    vi.setSystemTime(new Date('2026-12-10T14:00:00Z')); BD.senal = true; await pasar(30_000); expect(screen.getByText('Una merma quedó anotada y no se pudo deshacer.')).toBeTruthy(); expect(screen.queryByText(/no se guardó/)).toBeNull()
    await tocar('Anotar merma'); await tocar(merma().getByRole('button', { name: 'Nombre A.' })); expect(merma().getByText('Quedó anotada y no se pudo deshacer: 800 g de Pescado A.')).toBeTruthy(); expect(merma().getByText('Es de ayer: solo la anula el jefe de Cocina.')).toBeTruthy()
    await tocar('Entendido'); await tocar(merma().getByRole('button', { name: 'Volver al inicio' })); expect(screen.queryByText(/no se pudo deshacer/)).toBeNull(); expect(cola()).toEqual([])
  })
})

describe('ninguna se pierde callada', () => {
  it('el inicio dice cuántas faltan mandar', async () => {
    await entrar(); await senal(false); await tocar('Pescado A'); await teclear('800'); await tocar('Se cayó o se rompió'); await tocar('Pescado A'); await teclear('300'); await tocar('Se cayó o se rompió'); await tocar(merma().getByRole('button', { name: 'Volver al inicio' }))
    expect(screen.getByText('2 mermas faltan mandar.')).toBeTruthy(); await senal(true); await pasar(9000); expect(screen.queryByText(/faltan? mandar/)).toBeNull(); expect(BD.filas.size).toBe(2)
  })
  it('«Descartar» pide confirmar', async () => {
    BD.rechazo = { motivo: 'Esta tablet ya anotó 200 mermas hoy: avisale al encargado.' }; await entrar(); await tocar('Pescado A'); await teclear('800'); await tocar('Se cayó o se rompió'); await pasar(8100); expect(merma().getByText(/ya anotó 200 mermas hoy/)).toBeTruthy()
    await tocar('Descartar'); expect(cola()).toHaveLength(1); await tocar('No'); expect(cola()).toHaveLength(1); await tocar('Descartar'); await tocar('Sí, descartar'); expect(cola()).toEqual([])
  })
  it('tablet sin habilitar: afuera y adentro dicen lo mismo; al habilitarla con un código nuevo, sale', async () => {
    BD.rechazo = { motivo: 'Este aparato no está habilitado: avisá al gerente.', credencial: true }; await entrar(); await tocar('Pescado A'); await teclear('800'); await tocar('Se cayó o se rompió'); await pasar(8100); expect(merma().getByText(/Falta mandar: 800 g/)).toBeTruthy(); expect(screen.queryByRole('button', { name: 'Descartar' })).toBeNull()
    H.aparatoCatalogo.mockResolvedValue({ ok: false, code: '42501', error: 'Este aparato no está habilitado: avisá al gerente.' }); cleanup(); await abrir();
    expect(screen.getByText('Una merma espera que habiliten esta tablet.')).toBeTruthy(); expect(screen.queryByText(/no se guardó/)).toBeNull()
    BD.rechazo = null; H.aparatoActivar.mockResolvedValue({ ok: true, data: { credencial: 'n'.repeat(64), local: 'l', areas: ['cocina'], nombre: 'Tablet', vence_en: '2027-01-01' } })
    await tocar('Tengo un código nuevo'); fireEvent.change(screen.getByLabelText('Código'), { target: { value: 'ABCD2345' } }); await tocar('Habilitar'); await pasar(100); expect(BD.filas.size).toBe(1); expect(cola()).toEqual([])
  })
  it('dos avisos de señal seguidos: una corrida a la vez, cada merma sale una vez', async () => {
    await entrar(); await senal(false); await tocar('Pescado A'); await teclear('800'); await tocar('Se cayó o se rompió'); await pasar(9000)
    const real = vi.mocked(aparatoMermaAnotar).getMockImplementation()!; vi.mocked(aparatoMermaAnotar).mockImplementationOnce(async (...x) => { await new Promise(ok => setTimeout(ok, 500)); return real(...x) })
    vi.mocked(aparatoMermaAnotar).mockClear(); await senal(true); await senal(true); await pasar(2000); expect(aparatoMermaAnotar).toHaveBeenCalledTimes(1); expect(BD.filas.size).toBe(1)
  })
})

describe('cada uno anota con su nombre', () => {
  const quien = () => merma().queryByText('¿Quién anota?')
  const mirar = async (v: 'hidden' | 'visible') => { Object.defineProperty(document, 'visibilityState', { value: v, configurable: true }); await act(async () => { document.dispatchEvent(new Event('visibilitychange')) }) }
  const aMedias = async () => { await entrar(); await tocar('Pescado A'); await teclear('800') }
  /** Pasó el tiempo y ningún reloj corrió: la tablet estaba dormida. */
  const dormida = (ms: number) => vi.setSystemTime(Date.now() + ms)
  const dedo = (x: HTMLElement) => act(async () => { fireEvent.pointerDown(x) })
  it('a los 2 minutos sin tocar vuelve a preguntar, sin perder el producto ni el número; la merma lleva el nombre nuevo', async () => {
    await aMedias(); await dedo(screen.getByTestId('merma-numero')); await pasar(119_000); expect(quien()).toBeNull(); await pasar(1500); expect(quien()).toBeTruthy()
    expect(screen.getByTestId('merma-a-medias').textContent).toContain('800 g de Pescado A'); await tocar(merma().getByRole('button', { name: 'Nombre B.' }))
    expect(screen.getByTestId('merma-numero').textContent).toBe('800 g'); expect(screen.getByTestId('merma-nombre').textContent).toBe('Anota: Nombre B.'); await tocar('Se cayó o se rompió'); expect(cola()).toMatchObject([{ empleado: 'e2', tecleado: 800 }])
  })
  it('mientras se toca o se escribe, no', async () => {
    await aMedias(); for (let i = 0; i < 3; i++) { await pasar(100_000); await dedo(screen.getByTestId('merma-numero')) } expect(quien()).toBeNull()
    await tocar('Otro…'); for (let i = 0; i < 3; i++) { await pasar(100_000); fireEvent.input(screen.getByLabelText('Contá en pocas palabras qué pasó.'), { target: { value: `se mojó ${i}` } }) } expect(quien()).toBeNull()
    await pasar(121_000); await tocar(merma().getByRole('button', { name: 'Nombre B.' })); expect((screen.getByLabelText('Contá en pocas palabras qué pasó.') as HTMLInputElement).value).toBe('se mojó 2')
  })
  it('pantalla apagada u otra app: al volver pregunta si pasó el tiempo, aunque el reloj no haya corrido; si no pasó, no', async () => {
    await aMedias(); await mirar('hidden'); dormida(60_000); await mirar('visible'); expect(quien()).toBeNull(); await mirar('hidden'); dormida(61_000); await mirar('visible'); expect(quien()).toBeTruthy()
  })
  it('la tablet despierta sin avisar y el primer toque es el motivo: no guarda con el nombre de antes', async () => {
    await aMedias(); dormida(OLVIDA_MS); await tocar('Se cayó o se rompió'); expect(cola()).toEqual([]); expect(quien()).toBeTruthy()
    await tocar(merma().getByRole('button', { name: 'Nombre A.' })); dormida(OLVIDA_MS); await dedo(screen.getByRole('button', { name: 'Se cayó o se rompió' })); expect(quien()).toBeTruthy(); expect(cola()).toEqual([])
  })
  it('tampoco anula con el nombre de antes', async () => {
    BD.otras = [{ id: 'x9', producto_id: 'p2', nombre: 'Aguacate', cantidad: 2, unidad: 'ud', motivo: 'se_cayo', momento: '2026-12-09T14:09:00Z', dia: '2026-12-09', anulada: false }]
    await entrar(); await tocar('Anular'); vi.mocked(aparatoMermaAnular).mockClear(); dormida(OLVIDA_MS); await tocar('No era merma'); expect(aparatoMermaAnular).not.toHaveBeenCalled(); expect(quien()).toBeTruthy()
  })
  it('el nombre está junto al teclado, en «Otro…» y en la pregunta; «cambiar» no pierde lo tecleado', async () => {
    await entrar(); await tocar('Pescado A'); await teclear('5'); const p = within(screen.getByTestId('merma-panel')); expect(p.getByText('Nombre A.')).toBeTruthy()
    await tocar('Otro…'); expect(p.getByText('Nombre A.')).toBeTruthy(); await tocar('Volver'); await tocar('Se cayó o se rompió'); expect(screen.getByTestId('merma-pregunta')).toBeTruthy(); expect(p.getByText('Nombre A.')).toBeTruthy()
    await tocar(p.getByRole('button', { name: 'cambiar' })); await tocar(merma().getByRole('button', { name: 'Nombre B.' })); await tocar('5 g'); expect(cola()).toMatchObject([{ empleado: 'e2', cantidad: 5 }])
  })
  it('el nombre de quien cuenta no se toca', async () => {
    await abrir(); await tocar(screen.getAllByRole('button', { name: 'Nombre B.' })[0]); await tocar('Anotar merma'); await tocar(merma().getByRole('button', { name: 'Nombre A.' })); await pasar(300_000); expect(quien()).toBeTruthy()
    await tocar(merma().getByRole('button', { name: 'Volver al inicio' })); expect(screen.queryByText('¿Quién cuenta?')).toBeNull(); expect(screen.getByText('Cuenta:', { exact: false }).textContent).toContain('Nombre B.')
  })
})

it('en el celular, si el teclado queda fuera de la vista al elegir, la pantalla va hasta él; si está a la vista, no se mueve', async () => {
  const ir = vi.fn(); const top = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect'); HTMLElement.prototype.scrollIntoView = ir
  await entrar(); top.mockReturnValue({ top: -900 } as DOMRect); await tocar('Pescado A'); expect(ir).toHaveBeenCalledTimes(1); expect(ir.mock.contexts[0]).toBe(screen.getByTestId('merma-panel'))
  ir.mockClear(); top.mockReturnValue({ top: 20 } as DOMRect); await tocar('Cámara 1'); await tocar('Aguacate'); expect(ir).not.toHaveBeenCalled(); top.mockRestore()
})

it('lista larga en la tablet: el teclado acompaña al bajar y el aviso no se le pone encima (se midió en navegador con 110 productos)', () => {
  const ancho = /@media \(min-width: 768px\) \{\n {2}\.cnt\.mer[\s\S]*?\n\}/.exec(readFileSync(join(__dirname, 'conteo.css'), 'utf8'))![0]
  expect(ancho).toMatch(/\.mer-panel \{ position: sticky; top: [^;]+; max-height: calc\(100vh/); expect(ancho).toMatch(/\.mer-aviso \{ margin-right: calc\(var\(--mer-teclado\)/)
})

describe('el inicio y lo que no se muestra', () => {
  it('base sin la 316, o área sin habilitar: no hay botón', async () => { BD.falta = true; await abrir(); expect(screen.queryByText('Anotar merma')).toBeNull() })
  it('con las dos áreas, un botón por área: sigue siendo un toque', async () => { cred(['barra', 'cocina']); await abrir(); expect(within(screen.getByTestId('botones-merma')).getAllByRole('button').map(b => b.textContent)).toEqual(['Anotar merma de Barra', 'Anotar merma de Cocina']) })
  it('nunca quién anotó, ni plata, ni las palabras que acusan', async () => {
    await entrar(); await tocar('Pescado A'); await teclear('800'); await tocar('Se cayó o se rompió'); await pasar(8100)
    expect(screen.getByTestId('merma-hoy').textContent).not.toMatch(/Nombre|e1/); expect(screen.getByTestId('merma').textContent).not.toMatch(/₡|costo|proveedor|pérdida|faltante|robo/i)
    expect(screen.getByTestId('merma').textContent).toContain('El recorte de limpieza no se anota: ya está en la receta. La comida del personal y las cortesías tampoco van acá.')
  })
  it('quien estaba contando vuelve al mismo lugar', async () => {
    await abrir(); const nombre = screen.getAllByRole('button', { name: 'Nombre B.' })[0]; await tocar(nombre); await tocar(screen.getByText('Seco')); await pasar(100); expect(screen.getByText('Salsa B')).toBeTruthy()
    await tocar('Anotar merma'); await tocar(merma().getByRole('button', { name: 'Volver al inicio' })); expect(screen.queryByText('¿Quién cuenta?')).toBeNull(); expect(screen.getByText('Salsa B')).toBeTruthy()
  })
})
