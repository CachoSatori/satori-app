// @vitest-environment happy-dom
// 326 · «Comida del personal y cortesías» entera, desde el inicio de Satori Conteo: toques contados, preguntas, sin señal, anular y lo que la tablet no
// muestra. La base es de mentira (`BD`) y hace lo mismo que la 326 con los ids. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { FRENO } from './frenoToques'
import type { ItemFuera } from './colaFuera'

type F = Record<string, unknown>
const BD = vi.hoisted(() => ({ filas: new Map<string, Record<string, unknown>>(), senal: true, falta: false, jefes: [{ id: 'j1', nombre: 'Jefa F.' }], ultima: null as unknown, pos: [] as unknown[], sinDetalle: [] as Record<string, unknown>[], rechazo: null as null | { motivo: string; credencial?: boolean }, llamadas: [] as string[] }))
const CAT = vi.hoisted(() => ({ local: 'l', area: 'cocina', hoy: '2026-12-09', fecha_conteo: '2026-12-07', abierta: true, empleados: [{ id: 'e1', nombre: 'Cuenta A.' }], lugares: [{ id: 'L1', nombre: 'Cámara 1', orden: 1, envio: null, productos: [{ id: 'p1', nombre: 'Fruta A', unidad: 'ud', orden: 1 }] }] }))
const H = vi.hoisted(() => ({ aparatoCatalogo: vi.fn(async () => ({ ok: false, error: 'x' } as unknown)), aparatoEnviar: vi.fn(), aparatoVezPasada: vi.fn(), aparatoActivar: vi.fn() }))
vi.mock('../../../shared/api/invConteo', () => H)
vi.mock('../../../shared/api/invEncuesta', () => ({ encuestaAbrir: vi.fn(async () => ({ ok: false, error: 'x' })) }))
vi.mock('../../../shared/api/invLugaresAparato', () => ({}))
vi.mock('../../../shared/api/recetasEncuesta', () => ({ recetasAbrir: vi.fn(async () => ({ ok: false, error: 'x' })) }))
vi.mock('../../../shared/api/invCierre', () => ({ aparatoCierreVer: vi.fn(async () => ({ ok: false, falta: true, error: 'x' })) }))
vi.mock('../../../shared/api/recetarioJefe', () => ({ jefeFichas: vi.fn(async () => ({ ok: false, error: 'x' })) }))
vi.mock('../../../shared/api/invFuera', () => {
  const fuente = (modo: string, local: string, areas: string[]) => ({
    modo, local, areas,
    leer: async (area: string, emp: string | null) => {
      if (BD.falta) return { ok: false, falta: true, error: 'x' }
      if (!BD.senal) return { ok: false, red: true, error: 'x' }
      const jefe = emp ?? (BD.jefes.length === 1 ? BD.jefes[0].id : null)
      const base = { area, hoy: diaYTurno(Date.now()).dia, turno: 'x', ahora: new Date().toISOString(), jefes: BD.jefes, jefe }
      return { ok: true, data: !jefe ? base : { ...base, comidas: [{ id: 'c1', nombre: 'Comida del día A' }], platos: [{ id: 'r1', nombre: 'Plato A' }, { id: 'r2', nombre: 'Plato B' }], productos: [{ id: 'p1', nombre: 'Fruta A', unidad: 'ud' }], ultima: BD.ultima,
        anotado: [...BD.filas.values()].filter(f => f.motivo !== 'sin_comida'), sin_comida: [...BD.filas.values()].find(f => f.motivo === 'sin_comida' && !f.anulada && f.dia === diaYTurno(Date.now()).dia)?.id ?? null, pos: BD.pos, sin_detalle: BD.sinDetalle.filter(x => ![...BD.filas.values()].some(f => f.factura === x.factura && !f.anulada)) } }
    },
    anotar: async (x: ItemFuera) => {
      if (!BD.senal) return { tipo: 'red' }
      BD.llamadas.push(`anotar ${x.id}`)
      if (BD.rechazo) return { tipo: 'rechazo', ...BD.rechazo }
      if (!BD.filas.has(x.id) && x.corrige) { const v = BD.filas.get(x.corrige); if (!v || v.anulada) return { tipo: 'rechazo', motivo: 'Esa anotación ya estaba anulada.' }; BD.filas.set(x.corrige, { ...v, anulada: true }) }
      const t = diaYTurno(Date.parse(x.anotada_en))
      if (x.motivo === 'personal') for (const [k, f] of BD.filas) if (f.motivo === 'sin_comida' && f.dia === t.dia) BD.filas.set(k, { ...f, anulada: true })
      if (!BD.filas.has(x.id)) BD.filas.set(x.id, { id: x.id, motivo: x.motivo, receta_id: x.receta, producto_id: x.producto, nombre: x.nombre, cantidad: x.cantidad, unidad: x.unidad, por_que: x.porQue, nota: x.nota, factura: x.factura, del_pos: !!x.factura, dia_pedido: x.dia, empleado: x.empleado,
        ...(x.anoche ? { dia: menosDias(t.dia, 1), turno: 'noche' } : t), momento: x.anotada_en, anulada: false })
      return { tipo: 'ok' }
    },
    anular: async (_a: string, _e: string, id: string) => {
      if (!BD.senal) return { tipo: 'red' }
      BD.llamadas.push(`anular ${id}`); const f = BD.filas.get(id); if (!f) return { tipo: 'rechazo', motivo: 'Esa anotación no es de este local y área.' }
      BD.filas.set(id, { ...f, anulada: true }); return { tipo: 'ok' }
    },
    comidaNueva: async (_a: string, _e: string, id: string, nombre: string) => (BD.senal ? { ok: true, id, nombre } : { ok: false, error: 'Para crear una comida nueva hace falta señal.' }),
  })
  return { fueraAparato: (_c: string, l: string, a: string[]) => fuente('aparato', l, a), fueraGerencia: (l: string, a: string[]) => fuente('gerencia', l, a) }
})
import ConteoAparato from './ConteoAparato'
import { diaYTurno, menosDias } from './fueraLogica'

const cred = (areas = ['cocina']) => localStorage.setItem('inv.aparato.credencial.v1', JSON.stringify({ credencial: 'v'.repeat(64), local: 'l', areas, nombre: 'Tablet', vence_en: '2027-01-01' }))
let toques = 0
const tocar = async (x: HTMLElement | string | RegExp) => { toques++; await act(async () => { fireEvent.click(x instanceof HTMLElement ? x : screen.getByRole('button', { name: x })) }) }
const pasar = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const abrir = async () => { const r = render(<ConteoAparato propia />); await pasar(0); return r }
const senal = async (hay: boolean) => { BD.senal = hay; Object.defineProperty(navigator, 'onLine', { value: hay, configurable: true }); await act(async () => { window.dispatchEvent(new Event(hay ? 'online' : 'offline')) }); await pasar(0) }
const cuantos = async (v: string) => { await act(async () => { fireEvent.change(screen.getByLabelText('Cuánto'), { target: { value: v } }) }) }
const cola = (): ItemFuera[] => JSON.parse(localStorage.getItem('inv.fuera.cola.v1:l') ?? '[]')
const filas = (): F[] => [...BD.filas.values()]
const entrar = async () => { await abrir(); await tocar('Comida del personal y cortesías') }
const hoy = () => screen.getByTestId('fuera-hoy').textContent
const AYER = { receta_id: 'c1', producto_id: null, nombre: 'Comida del día A', cantidad: 14, unidad: 'porcion', dia: '2026-12-08', turno: 'mediodia' }

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-09T18:30:00Z')); localStorage.clear(); toques = 0; Object.assign(FRENO, { asentar: 0, doble: 0, pausa: 0 })      // 12:30 en Costa Rica
  Object.assign(BD, { senal: true, falta: false, jefes: [{ id: 'j1', nombre: 'Jefa F.' }], ultima: AYER, pos: [], sinDetalle: [], rechazo: null, llamadas: [] }); BD.filas.clear(); cred()
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
})
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('la comida del turno', () => {
  it('3 toques desde el inicio: la entrada → «Igual que ayer» → «Listo»', async () => {
    await abrir(); await tocar('Comida del personal y cortesías'); await tocar(/^Igual que ayer/); await tocar('Listo')
    expect(toques).toBe(3)
    expect(filas()).toMatchObject([{ motivo: 'personal', receta_id: 'c1', cantidad: 14, unidad: 'porcion', empleado: 'j1', dia: '2026-12-09', turno: 'mediodia' }])
    expect(cola()).toEqual([]); expect(screen.getByTestId('fuera').textContent).toContain('Anotado: 14 porciones de «Comida del día A» · comida del personal.')
    expect(hoy()).toContain('«Comida del día A» · 14 porciones · comida del personal · mediodía')
  })
  it('otra cantidad, otro plato, un producto', async () => {
    await entrar(); await tocar(/^Igual que ayer/); await tocar('Uno menos'); await tocar('Listo')
    await tocar('Un plato de la carta'); await tocar('Plato A'); await cuantos('2,5'); await tocar('Listo')
    await tocar('Un producto'); await tocar('Fruta A'); await tocar('Uno más'); await tocar('Listo')
    expect(filas().map(f => [f.nombre, f.cantidad, f.unidad])).toEqual([['Comida del día A', 13, 'porcion'], ['Plato A', 2.5, 'porcion'], ['Fruta A', 2, 'ud']])
  })
  it('vacío o cero no se puede; en el mismo turno pregunta si es otra vez', async () => {
    await entrar(); await tocar(/^Igual que ayer/); await cuantos(''); expect((screen.getByRole('button', { name: 'Listo' }) as HTMLButtonElement).disabled).toBe(true)
    await cuantos('14'); await tocar('Listo'); await tocar(/^Igual que ayer/); await tocar('Listo')
    expect(screen.getByTestId('fuera-pregunta').textContent).toContain('En este turno ya se anotó para el personal: 14 porciones de «Comida del día A». ¿Es otra vez?')
    await tocar('No, es la misma'); expect(filas()).toHaveLength(1)
    await tocar(/^Igual que ayer/); await tocar('Listo'); await tocar('Sí, es otra'); expect(filas()).toHaveLength(2)
  })
  it('una cantidad rara pregunta; «Corregir» no anota', async () => {
    await entrar(); await tocar(/^Igual que ayer/); await cuantos('140'); await tocar('Listo')
    expect(screen.getByTestId('fuera-pregunta').textContent).toContain('¿Seguro que son 140 porciones?'); await tocar('Corregir'); expect(filas()).toHaveLength(0)
    expect((screen.getByLabelText('Cuánto') as HTMLInputElement).value).toBe('140')
  })
  it('una comida nueva se escribe una vez y ya se anota', async () => {
    BD.ultima = null; await entrar(); expect(screen.queryByTestId('fuera-igual')).toBeNull()
    await tocar('+ Una comida nueva'); await act(async () => { fireEvent.change(screen.getByLabelText('¿Cómo se llama la comida?'), { target: { value: 'Comida del día B' } }) }); await tocar('Crear'); await tocar('Listo')
    expect(filas()).toMatchObject([{ nombre: 'Comida del día B', cantidad: 10 }])
  })
  it('a la noche, lo último es lo del mediodía; pasada la medianoche sigue siendo la noche de ayer', async () => {
    await entrar(); await tocar(/^Igual que ayer/); await tocar('Listo'); vi.setSystemTime(new Date('2026-12-10T02:00:00Z')); await pasar(60_000)
    expect(screen.getByTestId('fuera-igual').textContent).toContain('Igual que al mediodía')
    vi.setSystemTime(new Date('2026-12-10T07:00:00Z')); await pasar(60_000); expect(screen.getByRole('heading', { level: 2 }).textContent).toContain('hoy, mié 9-dic')
  })
})

describe('cortesías', () => {
  it('decir qué fue una que el PoS no dice: 2 toques, con lo de la última vez primero, y sale de la lista', async () => {
    BD.sinDetalle = [{ factura: 'F-1', codigo: 'K', nombre: 'CORTESIA', cantidad: 2, dia: '2026-12-08', antes: 'r2' }]
    await entrar(); await tocar(/^Cortesía \(1 sin decir qué fue\)/); toques = 0
    await tocar(/Decir qué fue/); expect(within(screen.getByTestId('fuera')).getAllByRole('button', { name: /^Plato/ })[0].textContent).toBe('Plato B la última vez fue esto'); await tocar(/^Plato B/)
    expect(toques).toBe(2); expect(filas()).toMatchObject([{ motivo: 'cortesia', receta_id: 'r2', cantidad: 2, factura: 'F-1', por_que: null }]); expect(screen.queryByTestId('fuera-sin-detalle')).toBeNull()
  })
  it('la que no pasó por el PoS pide por qué; «Otro» pide contarlo', async () => {
    await entrar(); await tocar('Cortesía'); await tocar('Plato A'); const listo = () => screen.getByRole('button', { name: 'Listo' }) as HTMLButtonElement
    expect(listo().disabled).toBe(true); await tocar('Otro…'); expect(listo().disabled).toBe(true)
    await act(async () => { fireEvent.change(screen.getByLabelText('Contá qué pasó, sin nombres'), { target: { value: ' un cumpleaños ' } }) }); await tocar('Listo')
    expect(filas()).toMatchObject([{ motivo: 'cortesia', por_que: 'otro', nota: 'un cumpleaños' }]); expect(hoy()).toContain('cortesía: un cumpleaños')
  })
  it('lo que el PoS ya marcó está a la vista, sin botón, y si se anota lo mismo pregunta (caso 31)', async () => {
    BD.pos = [{ nombre: 'Plato A', receta_id: 'r1', cantidad: 2, momento: '2026-12-09T18:00:00Z' }]
    await entrar(); expect(hoy()).toContain('Cortesía · «Plato A» × 2 · la marcó el PoS, 12:00'); expect(within(screen.getByTestId('fuera-hoy')).queryByRole('button')).toBeNull()
    await tocar('Cortesía'); await tocar('Plato A'); await tocar('Invitación de la casa'); await tocar('Listo')
    expect(screen.getByTestId('fuera-pregunta').textContent).toContain('El PoS ya marcó hoy 2 porciones de «Plato A» sin cobrar. ¿Esto es aparte?'); await tocar('No, es la misma'); expect(filas()).toHaveLength(0)
  })
})

describe('sin señal', () => {
  it('se abre con lo guardado, se anota, se ve «sin enviar» y sale una sola vez al volver', async () => {
    const r = await abrir(); r.unmount(); await senal(false)
    await entrar(); await tocar(/^Igual que ayer/); await tocar('Listo')
    expect(cola()).toHaveLength(1); expect(hoy()).toContain('sin enviar'); expect(screen.getByTestId('fuera').textContent).toContain('Sin señal: queda guardado en esta tablet')
    cleanup(); await abrir(); expect(screen.getByTestId('botones-fuera').textContent).toContain('Una anotación sin enviar.')      // cerró la app y la volvió a abrir
    await senal(true); await pasar(100); expect(cola()).toEqual([]); expect(filas()).toHaveLength(1); expect(BD.llamadas).toHaveLength(1)
  })
  it('al otro día, sin señal, «Igual que ayer» es lo que anotó esta tablet', async () => {
    const r = await abrir(); r.unmount(); await senal(false); await entrar(); await tocar('Un plato de la carta'); await tocar('Plato B'); await cuantos('9'); await tocar('Listo')
    vi.setSystemTime(new Date('2026-12-10T18:30:00Z')); await pasar(60_000); expect(screen.getByTestId('fuera-igual').textContent).toBe('Igual que ayer«Plato B» · 9 porciones')
  })
  it('anular lo que nunca salió no llega a la base; anular lo que no se sabe si llegó, manda y anula: queda una sola, anulada', async () => {
    const r = await abrir(); r.unmount(); await senal(false); await entrar(); await tocar(/^Igual que ayer/); await tocar('Listo'); await tocar('Deshacer'); expect(cola()).toEqual([])
    await tocar(/^Igual que ayer/); await tocar('Listo'); const [x] = cola(); localStorage.setItem('inv.fuera.cola.v1:l', JSON.stringify([{ ...x, intentos: 1 }]))
    await tocar('Deshacer'); expect(cola()).toMatchObject([{ anular: true }]); await senal(true); await pasar(100)
    expect(BD.llamadas).toEqual([`anotar ${x.id}`, `anular ${x.id}`]); expect(filas()).toMatchObject([{ anulada: true }]); expect(cola()).toEqual([])
  })
  it('una tablet que nunca abrió con señal no inventa la lista', async () => { await senal(false); await abrir(); expect(screen.queryByTestId('botones-fuera')).toBeNull() })
})

describe('es de anoche', () => {
  it('al anotar: un toque más, y va a la noche de ayer', async () => {
    await entrar(); await tocar(/^Igual que ayer/); expect(screen.getByRole('button', { name: 'De hoy' }).getAttribute('aria-pressed')).toBe('true'); await tocar('De anoche'); await tocar('Listo')
    expect(filas()).toMatchObject([{ dia: '2026-12-08', turno: 'noche' }]); expect(screen.getByTestId('fuera').textContent).toContain('· de anoche.')
    await tocar(/^Igual que ayer/); await tocar('Listo'); expect(filas()).toHaveLength(2); expect(filas()[1]).toMatchObject({ dia: '2026-12-09' })      // la siguiente no se queda en «anoche», y no es la misma
  })
  it('después: «Es de anoche» deja una sola viva; «Es de hoy» la vuelve', async () => {
    await entrar(); await tocar(/^Igual que ayer/); await tocar('Listo'); await tocar('Es de anoche')
    expect(filas().map(f => [f.dia, f.anulada])).toEqual([['2026-12-09', true], ['2026-12-08', false]]); expect(hoy()).toMatch(/Ayer.*«Comida del día A» · 14 porciones · comida del personal · noche/)
    await tocar('Es de hoy'); expect(filas().filter(f => !f.anulada)).toMatchObject([{ dia: '2026-12-09', turno: 'mediodia', cantidad: 14 }])
  })
  it('sin señal: si nunca salió, cambia la misma; si no se sabe, sale la primera y después la que la reemplaza', async () => {
    const r = await abrir(); r.unmount(); await senal(false); await entrar(); await tocar(/^Igual que ayer/); await tocar('Listo'); await tocar('Es de anoche'); expect(cola()).toHaveLength(1)
    const [x] = cola(); localStorage.setItem('inv.fuera.cola.v1:l', JSON.stringify([{ ...x, intentos: 1 }])); await tocar('Es de hoy'); expect(cola()).toMatchObject([{ id: x.id, anoche: true }, { corrige: x.id, anoche: false }])
    expect(within(screen.getByTestId('fuera-hoy')).getAllByText(/14 porciones/)).toHaveLength(1); await senal(true); await pasar(100); expect(filas().map(f => [f.dia, f.anulada])).toEqual([['2026-12-08', true], ['2026-12-09', false]]); expect(cola()).toEqual([])
  })
  it('a la noche no se ofrece al anotar', async () => { vi.setSystemTime(new Date('2026-12-10T02:00:00Z')); await entrar(); await tocar(/^Igual que ayer/); expect(screen.queryByRole('button', { name: 'De anoche' })).toBeNull() })
})

describe('ronda 3', () => {
  it('sin señal, «Es de anoche» y después «Anular»: sale tachado y «sin enviar», y con señal la original queda anulada', async () => {
    await entrar(); await tocar(/^Igual que ayer/); await tocar('Listo'); const id = String(filas()[0].id); await senal(false)
    await tocar('Es de anoche'); await tocar('Anular'); await tocar('Sí, anular')
    expect(cola()).toMatchObject([{ id, soloAnular: true }]); const f = screen.getByTestId(`fuera-${id}`); expect(f.className).toBe('anulada'); expect(f.textContent).toContain('sin enviar')
    await senal(true); expect(filas()).toMatchObject([{ id, anulada: true }]); expect(cola()).toEqual([]); expect(screen.getByTestId(`fuera-${id}`).textContent).not.toContain('sin enviar')
  })
  it('«Hoy no hubo comida»: un toque; se deshace; y anotar una comida la reemplaza', async () => {
    await entrar(); toques = 0; await tocar('Hoy no hubo comida'); expect(toques).toBe(1); expect(filas()).toMatchObject([{ motivo: 'sin_comida', anulada: false }])
    expect(screen.queryByRole('button', { name: 'Hoy no hubo comida' })).toBeNull(); expect(screen.getByTestId('fuera-hoy').textContent).toContain('Nada todavía.')
    await tocar('Deshacer'); expect(filas()).toMatchObject([{ anulada: true }]); await tocar('Hoy no hubo comida'); expect(filas().filter(f => !f.anulada)).toHaveLength(1)
    await tocar(/^Igual que ayer/); await tocar('Listo'); expect(filas().filter(f => !f.anulada)).toMatchObject([{ motivo: 'personal' }]); expect(screen.queryByTestId('fuera-no-hubo')).toBeNull(); expect(screen.queryByRole('button', { name: 'Hoy no hubo comida' })).toBeNull()
  })
  it('sin señal queda guardado y se dice; no va a «Cortesía»', async () => {
    const x = await abrir(); x.unmount(); await senal(false); await entrar(); await tocar('Hoy no hubo comida')
    expect(cola()).toMatchObject([{ motivo: 'sin_comida', receta: null, producto: null, cantidad: 0 }]); expect(screen.getByTestId('fuera-no-hubo').textContent).toContain('sale solo cuando vuelva'); expect(screen.getByTestId('fuera-hoy').textContent).toContain('Nada todavía.')
    await senal(true); expect(filas()).toMatchObject([{ motivo: 'sin_comida' }]); await tocar(/^Cortesía/); expect(screen.queryByTestId('fuera-no-hubo')).toBeNull()
  })
  it('Barra no lo dice', async () => { cred(['barra']); await entrar(); expect(screen.queryByRole('button', { name: 'Hoy no hubo comida' })).toBeNull() })
})

describe('no estorba al que cuenta', () => {
  it('con un lugar abierto el botón no está; y al abrirlo desde el inicio, el conteo sigue montado, con el nombre y lo tecleado', async () => {
    H.aparatoCatalogo.mockResolvedValue({ ok: true, data: CAT }); await abrir(); await tocar('Cuenta A.'); expect(screen.getByTestId('botones-fuera')).toBeTruthy()
    await tocar(/Cámara 1/); expect(screen.queryByTestId('botones-fuera')).toBeNull()
    await tocar('‹ Lugares'); await tocar('Comida del personal y cortesías'); await tocar('Volver al inicio')
    expect(screen.queryByText('¿Quién cuenta?')).toBeNull(); expect(document.body.textContent).toContain('Cuenta: Cuenta A.')
  })
})

describe('anular, rechazos y permisos', () => {
  it('lo mismo, desde otra tablet en el mismo turno: lo dice en la fila', async () => {
    BD.filas.set('o', { id: 'o', motivo: 'personal', receta_id: 'c1', nombre: 'Comida del día A', cantidad: 14, unidad: 'porcion', dia: '2026-12-09', turno: 'mediodia', momento: '2026-12-09T18:00:00Z', anulada: false, repetida: true })
    await entrar(); expect(screen.getByTestId('fuera-o').textContent).toContain('Posible repetido: otra tablet, o gerencia, anotó lo mismo en este turno.')
  })
  it('se anula, no se borra: queda tachada', async () => {
    await entrar(); await tocar(/^Igual que ayer/); await tocar('Listo'); await tocar('Anular'); await tocar('No'); expect(filas()[0].anulada).toBe(false)
    await tocar('Anular'); await tocar('Sí, anular'); expect(filas()).toMatchObject([{ anulada: true }]); expect(hoy()).toContain('anulado'); expect(screen.getByTestId('fuera-hoy').querySelector('s')).toBeTruthy()
  })
  it('lo que la base rechaza queda a la vista con su motivo; descartar se confirma', async () => {
    BD.rechazo = { motivo: 'Esa ficha no es de Cocina, o ya no se usa.' }; await entrar(); await tocar(/^Igual que ayer/); await tocar('Listo')
    const caja = within(screen.getByTestId('fuera')); expect(caja.getByRole('alert').textContent).toContain('No se guardó: 14 porciones de «Comida del día A». Esa ficha no es de Cocina')
    await tocar('Descartar'); expect(cola()).toHaveLength(1); BD.rechazo = null; await tocar('No'); await tocar('Mandar de nuevo'); expect(filas()).toHaveLength(1); expect(cola()).toEqual([])
  })
  it('tablet sin habilitar: espera, no se pierde', async () => {
    BD.rechazo = { motivo: 'Este aparato no está habilitado: avisá al gerente.', credencial: true }; await entrar(); await tocar(/^Igual que ayer/); await tocar('Listo')
    expect(cola()).toMatchObject([{ porCredencial: true }]); expect(screen.queryByRole('button', { name: 'Descartar' })).toBeNull()
  })
  it('con dos jefes pregunta quién anota y va a su nombre; sin jefe marcado, o sin la 326 en la base, no hay entrada', async () => {
    BD.jefes = [{ id: 'j1', nombre: 'Jefa F.' }, { id: 'j2', nombre: 'Jefe G.' }]; await entrar(); expect(screen.queryByText('Comida del día A')).toBeNull()
    await tocar('Jefe G.'); await tocar(/^Igual que ayer/); await tocar('Listo'); expect(filas()).toMatchObject([{ empleado: 'j2' }])
    cleanup(); localStorage.clear(); cred(); BD.jefes = []; await abrir(); expect(screen.queryByTestId('botones-fuera')).toBeNull()
    cleanup(); BD.falta = true; await abrir(); expect(screen.queryByTestId('botones-fuera')).toBeNull()
  })
  it('una tablet de las dos áreas tiene un botón para cada una', async () => { cred(['cocina', 'barra']); await abrir(); expect(within(screen.getByTestId('botones-fuera')).getAllByRole('button').map(b => b.textContent)).toEqual(['Comida del personal y cortesías · Cocina', 'Comida del personal y cortesías · Barra']) })
  it('ni un colón en la pantalla ni en lo que guarda la tablet, aunque la base lo mandara', async () => {
    BD.ultima = { ...AYER, costo: 4321 }; await entrar(); await tocar(/^Igual que ayer/); expect(document.body.textContent).not.toMatch(/₡|4321|costo/i)
    expect(JSON.stringify({ ...localStorage })).toContain('Comida del día A'); expect(JSON.stringify({ ...localStorage })).not.toMatch(/4321|costo/i)
  })
})
