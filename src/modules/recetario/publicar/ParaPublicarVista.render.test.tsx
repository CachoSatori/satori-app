// @vitest-environment happy-dom
// Recetario → «Para publicar» en pantalla, por rol. Datos ficticios. Las funciones de la 292 se reemplazan por dobles;
// la lógica (qué viene marcado, textos) es la de la app.
//   · 8 sin aviso + 1 con aviso: vienen 8 marcadas; un toque = UNA llamada con las 8 y UN lote; «Deshacer» manda ese lote.
//   · RC-11: la fila que la base no publica porque la revisó quien publica se explica en palabras.
//   · «desde la tablet» (G-037 #437) · «Sacar de uso» para «No se hace más» · el manager solo mira.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { parsearPropuestas, type ListaPropuestas } from './publicarLogica'
import { propuestaCruda } from './propuestasFicticias.testutil'

const H = vi.hoisted(() => ({
  lista: null as unknown as ListaPropuestas,
  locales: (async () => ['santa-teresa']) as () => Promise<string[] | null>,
  /** null = devuelve `lista`; si no, contesta por local. */
  leer: null as null | ((local: string) => Promise<unknown>),
  lotes: 0,
  publicar: vi.fn(),
  deshacer: vi.fn(),
  devolver: vi.fn(),
  sacar: vi.fn(),
  activar: vi.fn(),
}))
vi.mock('../../../shared/api/recetarioPublicar', () => ({
  misLocales: () => H.locales(),
  leerPropuestas: async (l: string) => (H.leer ? H.leer(l) : { ok: true, dato: H.lista }),
  nuevoIdLote: () => `lote-ficticio-${++H.lotes}`,
  publicarLote: (...a: unknown[]) => H.publicar(...a),
  deshacerLote: (...a: unknown[]) => H.deshacer(...a),
  devolverPropuesta: (...a: unknown[]) => H.devolver(...a),
  sacarDeUso: (...a: unknown[]) => H.sacar(...a),
  activarEnLocal: (...a: unknown[]) => H.activar(...a),
}))

const A = vi.hoisted(() => ({ items: [] as unknown[], leer: null as null | (() => Promise<unknown>) }))
vi.mock('../../../shared/api/recetarioAlergenos', () => ({ leerAlergenos: async () => (A.leer ? A.leer() : { ok: true, dato: { puedeSumar: true, items: A.items } }) }))

import ParaPublicarVista from './ParaPublicarVista'

function armar(puede: boolean, extra: Record<string, unknown>[] = []) {
  const ocho = Array.from({ length: 8 }, (_, i) => propuestaCruda({
    id: `p${i}`, receta: { id: `r${i}`, nombre: `Plato ${String.fromCharCode(65 + i)}`, area: 'cocina', tipo: 'plato' }, venta_pct: 9 - i,
  }))
  const conAviso = propuestaCruda({ id: 'pz', receta: { id: 'rz', nombre: 'Trago T', area: 'barra', tipo: 'plato' }, venta_pct: 0.5,
    aparato: null, avisos: [{ tipo: 'dudas', detalle: 1 }] })
  return parsearPropuestas({ local: 'santa-teresa', puede_publicar: puede, propuestas: [...ocho, conAviso, ...extra], lotes: [] })!
}

beforeEach(() => {
  for (const f of [H.publicar, H.deshacer, H.devolver, H.sacar, H.activar]) f.mockReset()
  H.locales = async () => ['santa-teresa']; H.leer = null; H.lotes = 0
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('Para publicar · dueño o contador', () => {
  it('manda el local de la dirección aunque otro tenga más; sin dirección o con uno ajeno, el que tiene más. Avisa cuál se ve', async () => {
    H.lista = armar(true); H.locales = async () => ['santa-teresa', 'nosara']
    H.leer = async l => ({ ok: true, dato: l === 'nosara' ? { ...H.lista as object, propuestas: [] } : H.lista })
    for (const [pide, ve] of [['nosara', 'Nosara'], [null, 'Santa Teresa'], ['ajeno', 'Santa Teresa']] as const) {
      cleanup(); const onLocal = vi.fn(); render(<ParaPublicarVista localInicial={pide} onLocal={onLocal} />)
      await waitFor(() => expect(screen.getByRole('button', { name: ve }).getAttribute('aria-pressed')).toBe('true')); expect(onLocal).toHaveBeenLastCalledWith(ve === 'Nosara' ? 'nosara' : 'santa-teresa')
    }
    fireEvent.click(screen.getByRole('button', { name: 'Nosara' })); await waitFor(() => expect(screen.getByRole('button', { name: 'Nosara' }).getAttribute('aria-pressed')).toBe('true'))
  })
  it('al abrir una ficha muestra los alérgenos conocidos y el aviso; no desmarca ni frena', async () => {
    H.lista = armar(true); A.items = [{ id: 'r0', lleva: ['mani'], nombran: null }]
    render(<ParaPublicarVista />)
    fireEvent.click(await screen.findByTestId('propuesta-p0'))
    await waitFor(() => expect(screen.getByTestId('alergenos').textContent).toBe('Lleva: maní.Ante una alergia, consultar con cocina.'))
    expect(screen.getByTestId('publicar-marcadas').textContent).toBe('Publicar las 8 marcadas')
  })
  it('los alérgenos se releen con la lista: el jefe la reenvió con uno nuevo; mientras cargan o si fallan, solo «consultar con cocina»', async () => {
    H.lista = armar(true); A.items = [{ id: 'r0', lleva: null, nombran: null }]
    H.devolver.mockResolvedValue({ ok: true, dato: true })
    render(<ParaPublicarVista />)
    const abrir = async () => { fireEvent.click(await screen.findByTestId('propuesta-p0')); await act(async () => {}) }
    const dice = () => screen.getByTestId('alergenos').textContent
    await abrir(); expect(dice()).toContain('Todavía no hay')
    let llega: (r: unknown) => void = () => {}
    A.leer = () => new Promise(r => { llega = r })
    fireEvent.click(screen.getByRole('button', { name: /^Devolver a/ })); await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Falta un ingrediente' })) })
    await abrir(); expect(dice()).toBe('Ante una alergia, consultar con cocina.')
    await act(async () => { llega({ ok: true, dato: { puedeSumar: true, items: [{ id: 'r0', lleva: null, nombran: ['crustaceos'] }] } }) })
    expect(dice()).toContain('Los textos nombran: crustáceos.')
    A.leer = async () => ({ ok: false, error: 'x' })
    fireEvent.click(screen.getByRole('button', { name: /^Devolver a/ })); await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Falta un ingrediente' })) })
    await abrir(); expect(dice()).toBe('Ante una alergia, consultar con cocina.')
    A.leer = null
  })
  it('vienen 8 marcadas; la del aviso no; un toque publica las 8 en UN lote y «Deshacer» manda ese lote', async () => {
    H.lista = armar(true)
    H.publicar.mockResolvedValue({ ok: true, dato: { lote: 'lote-ficticio-1', publicadas: 8, repetido: false,
      filas: Array.from({ length: 8 }, (_, i) => ({ propuesta: `p${i}`, resultado: 'publicada' })) } })
    H.deshacer.mockResolvedValue({ ok: true, dato: { deshechos: 8, cambiadosDespues: 0, yaDeshecho: false } })
    render(<ParaPublicarVista />)
    const boton = await screen.findByTestId('publicar-marcadas')
    expect(boton.textContent).toBe('Publicar las 8 marcadas')
    expect((screen.getByTestId('marca-pz') as HTMLInputElement).checked).toBe(false)
    for (let i = 0; i < 8; i++) expect((screen.getByTestId(`marca-p${i}`) as HTMLInputElement).checked).toBe(true)
    expect(screen.getByText('La que tiene aviso se abre aparte.')).toBeTruthy()

    fireEvent.click(boton)
    await screen.findByText('8 fichas publicadas.')
    expect(H.publicar).toHaveBeenCalledTimes(1)
    const [lote, local, ids, tipo] = H.publicar.mock.calls[0]
    expect(lote).toBe('lote-ficticio-1')
    expect(local).toBe('santa-teresa')
    expect([...(ids as string[])].sort()).toEqual(['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'])
    expect(tipo).toBeNull()

    fireEvent.click(within(screen.getByTestId('aviso')).getByText('Deshacer'))
    await screen.findByText('8 fichas volvieron a «Para publicar».')
    expect(H.deshacer).toHaveBeenCalledWith('lote-ficticio-1')
  })

  it('RC-11: la que revisó quien publica se explica en palabras, sin el código de la base', async () => {
    H.lista = armar(true)
    H.publicar.mockResolvedValue({ ok: true, dato: { lote: 'lote-ficticio-1', publicadas: 7, repetido: false,
      filas: [...Array.from({ length: 7 }, (_, i) => ({ propuesta: `p${i}`, resultado: 'publicada' })), { propuesta: 'p7', resultado: 'la_reviso_quien_publica' }] } })
    render(<ParaPublicarVista />)
    fireEvent.click(await screen.findByTestId('publicar-marcadas'))
    const filas = await screen.findByTestId('filas-lote')
    expect(filas.textContent).toMatch(/Plato H: No la publicaste porque la revisaste vos/)
    expect(filas.textContent).not.toMatch(/la_reviso/)
    // y no vuelve a venir marcada (si no, el próximo toque choca otra vez con RC-11)
    await waitFor(() => expect((screen.getByTestId('marca-p7') as HTMLInputElement).checked).toBe(false))
    expect(within(screen.getByTestId('propuesta-p7')).getByTestId('la-revisaste')).toBeTruthy()
  })

  it('299 · manda lo que se estaba viendo (la fecha tal cual vino) y la que el jefe reenvió no vuelve marcada', async () => {
    H.lista = armar(true)
    H.publicar.mockResolvedValue({ ok: true, dato: { lote: 'lote-ficticio-1', publicadas: 7, repetido: false,
      filas: [...Array.from({ length: 7 }, (_, i) => ({ propuesta: `p${i}`, resultado: 'publicada' })), { propuesta: 'p7', resultado: 'cambio_despues' }] } })
    render(<ParaPublicarVista />)
    fireEvent.click(await screen.findByTestId('publicar-marcadas'))
    const filas = await screen.findByTestId('filas-lote')
    const vistas = H.publicar.mock.calls[0][5] as Record<string, string>
    expect(Object.keys(vistas)).toEqual(['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'])
    expect(vistas.p0).toBe('2026-12-21T16:12:00Z')
    expect(filas.textContent).toMatch(/Plato H: El jefe la mandó de nuevo mientras la mirabas/)
    await waitFor(() => expect((screen.getByTestId('marca-p7') as HTMLInputElement).checked).toBe(false))
  })

  it('«desde la tablet» en la fila y en el detalle; la mandada con usuario no lo dice', async () => {
    H.lista = armar(true)
    render(<ParaPublicarVista />)
    await screen.findByTestId('publicar-marcadas')
    expect(within(screen.getByTestId('propuesta-p0')).queryByTestId('desde-tablet')).not.toBeNull()
    expect(within(screen.getByTestId('propuesta-pz')).queryByTestId('desde-tablet')).toBeNull()
    fireEvent.click(screen.getByTestId('propuesta-p0'))
    expect(screen.getByTestId('detalle-tablet').textContent).toBe('desde la tablet')
  })

  it('una ficha ya publicada pregunta «¿Qué es este cambio?» y manda la respuesta', async () => {
    H.lista = armar(true, [propuestaCruda({ id: 'pv', receta: { id: 'rv', nombre: 'Plato V', area: 'cocina', tipo: 'plato' }, requiere_tipo_cambio: true })])
    H.publicar.mockResolvedValue({ ok: true, dato: { lote: 'lote-ficticio-1', publicadas: 9, repetido: false, filas: [] } })
    render(<ParaPublicarVista />)
    fireEvent.click(await screen.findByTestId('publicar-marcadas'))
    const dlg = await screen.findByTestId('pregunta-cambio')
    expect(H.publicar).not.toHaveBeenCalled()
    fireEvent.click(within(dlg).getByText(/Corrige un error/))
    await waitFor(() => expect(H.publicar).toHaveBeenCalledTimes(1))
    expect(H.publicar.mock.calls[0][3]).toBe('corrige_error')
    expect((H.publicar.mock.calls[0][2] as string[])).toHaveLength(9)
  })

  it('«No se hace más»: no se publica; «Sacar de uso» apaga la receta en el local y cierra la revisión', async () => {
    H.lista = armar(true, [propuestaCruda({ id: 'pn', receta: { id: 'rn', nombre: 'Plato N', area: 'cocina', tipo: 'plato' },
      accion: 'no_se_hace_mas', ahora: { lineas: [], dudas: [] }, avisos: [{ tipo: 'no_se_hace_mas' }] })])
    H.sacar.mockResolvedValue({ ok: true, dato: true })
    render(<ParaPublicarVista />)
    await screen.findByTestId('publicar-marcadas')
    expect((screen.getByTestId('marca-pn') as HTMLInputElement).disabled).toBe(true)
    fireEvent.click(screen.getByTestId('propuesta-pn'))
    const det = screen.getByTestId('propuesta-detalle')
    expect(within(det).queryByText('Publicar')).toBeNull()
    fireEvent.click(within(det).getByText('Sacar de uso'))
    fireEvent.click(within(det).getByText('Sí, sacar de uso'))
    await screen.findByText(/quedó fuera de uso en Santa Teresa/)
    expect(H.sacar).toHaveBeenCalledWith('rn', 'santa-teresa', 'pn', 'Sacada de uso: el jefe dice que ya no se hace')
  })

  it('«Devolver» con un motivo de un toque', async () => {
    H.lista = armar(true)
    H.devolver.mockResolvedValue({ ok: true, dato: true })
    render(<ParaPublicarVista />)
    await screen.findByTestId('publicar-marcadas')
    fireEvent.click(screen.getByTestId('propuesta-p0'))
    fireEvent.click(screen.getByText('Devolver a Jefe Ficticio'))
    fireEvent.click(screen.getByText('Falta un ingrediente'))
    await screen.findByText(/volvió a Jefe Ficticio/)
    expect(H.devolver).toHaveBeenCalledWith('p0', 'Falta un ingrediente')
  })
})

const ficha = (id: string, nombre: string, over: Record<string, unknown> = {}) =>
  propuestaCruda({ id, receta: { id: `r-${id}`, nombre, area: 'cocina', tipo: 'plato' }, ...over })
const listaDe = (local: string, propuestas: unknown[], lotes: unknown[] = []) => parsearPropuestas({ local, puede_publicar: true, propuestas, lotes })!
const marcada = (id: string) => (screen.getByTestId(`marca-${id}`) as HTMLInputElement).checked
const RED = { ok: false, error: 'Sin señal: probá de nuevo cuando vuelva.', red: true }
const senal = (si: boolean) => {
  vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(si)
  act(() => { window.dispatchEvent(new Event(si ? 'online' : 'offline')) })
}

describe('Para publicar · cambiar de local (hallazgo 3)', () => {
  const A = () => listaDe('santa-teresa', [ficha('a1', 'Plato de A'), ficha('a2', 'Otro de A'),
    ficha('a3', 'Viejo de A', { accion: 'no_se_hace_mas', ahora: { lineas: [], dudas: [] }, avisos: [{ tipo: 'no_se_hace_mas' }] })])
  it('mientras lee el otro, y si la lectura falla, no queda nada del anterior para tocar; «Reintentar» lee el nuevo', async () => {
    H.locales = async () => ['santa-teresa', 'nosara']
    let soltar: (v: unknown) => void = () => {}
    let vez = 0
    H.leer = async l => l === 'santa-teresa' ? { ok: true, dato: A() }
      : ++vez === 1 ? RED : vez === 2 ? new Promise(r => { soltar = r }) : { ok: true, dato: listaDe('nosara', [ficha('b1', 'Plato de B')]) }
    render(<ParaPublicarVista />)
    await screen.findByTestId('propuesta-a1')
    fireEvent.click(screen.getByText('Nosara'))
    expect(screen.queryByTestId('propuesta-a1')).toBeNull()
    expect(screen.queryByTestId('publicar-marcadas')).toBeNull()
    await act(async () => soltar(RED))
    expect(await screen.findByText(/Sin señal/)).toBeTruthy()
    expect(screen.queryByText('Viejo de A')).toBeNull()
    expect(screen.queryByTestId('publicar-marcadas')).toBeNull()
    fireEvent.click(screen.getByText('Reintentar'))
    await screen.findByTestId('propuesta-b1')
  })
  it('«Sacar de uso» usa el local de los datos que se ven; con una acción en curso no se cambia de local', async () => {
    H.locales = async () => ['santa-teresa', 'nosara']
    H.leer = async l => ({ ok: true, dato: l === 'nosara' ? listaDe('nosara', [ficha('b3', 'Viejo de B', { accion: 'no_se_hace_mas', avisos: [{ tipo: 'no_se_hace_mas' }] })]) : A() })
    let soltar: (v: unknown) => void = () => {}
    H.sacar.mockReturnValue(new Promise(r => { soltar = r }))
    render(<ParaPublicarVista />)
    await screen.findByTestId('propuesta-a1')
    fireEvent.click(screen.getByText('Nosara'))
    fireEvent.click(await screen.findByTestId('propuesta-b3'))
    fireEvent.click(screen.getByText('Sacar de uso'))
    fireEvent.click(screen.getByText('Sí, sacar de uso'))
    expect(H.sacar.mock.calls[0].slice(0, 3)).toEqual(['r-b3', 'nosara', 'b3'])
    expect((screen.getByText('Santa Teresa') as HTMLButtonElement).disabled).toBe(true)
    await act(async () => soltar({ ok: true, dato: true }))
    await screen.findByText(/quedó fuera de uso en Nosara/)
    expect((screen.getByText('Santa Teresa') as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('Para publicar · se pierde la respuesta (hallazgo 4)', () => {
  const dos = [ficha('a1', 'Plato uno'), ficha('a2', 'Plato dos')]
  it('el reintento de lo mismo va con el MISMO id de lote; recién con respuesta se estrena otro', async () => {
    H.lista = listaDe('santa-teresa', dos)
    H.publicar.mockResolvedValueOnce(RED).mockResolvedValue({ ok: true, dato: { lote: 'x', publicadas: 0, repetido: false, filas: [
      { propuesta: 'a1', resultado: 'ya_publicada' }, { propuesta: 'a2', resultado: 'ya_publicada' }] } })
    render(<ParaPublicarVista />)
    fireEvent.click(await screen.findByTestId('publicar-marcadas'))
    await screen.findByText(/No llegó la respuesta/)
    fireEvent.click(screen.getByTestId('publicar-marcadas'))
    await screen.findByText('2 ya estaban publicadas.')
    expect(screen.queryByTestId('filas-lote')).toBeNull()
    await waitFor(() => expect((screen.getByTestId('publicar-marcadas') as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByTestId('publicar-marcadas'))
    await waitFor(() => expect(H.publicar).toHaveBeenCalledTimes(3))
    const ids = H.publicar.mock.calls.map(c => c[0])
    expect(ids[1]).toBe(ids[0])
    expect(ids[2]).not.toBe(ids[0])
  })
  it('si la base sí lo publicó, al volver la señal lo dice y trae «Deshacer» de ese lote', async () => {
    H.lista = listaDe('santa-teresa', dos)
    H.publicar.mockImplementation(async () => { hay = false; senal(false); return RED })
    H.deshacer.mockResolvedValue({ ok: true, dato: { deshechos: 2, cambiadosDespues: 0, yaDeshecho: false } })
    let hay = false
    H.leer = async () => (hay ? { ok: true, dato: H.lista } : RED)
    hay = true
    render(<ParaPublicarVista />)
    const boton = await screen.findByTestId('publicar-marcadas')
    fireEvent.click(boton)
    await screen.findByText(/No llegó la respuesta/)
    H.lista = listaDe('santa-teresa', dos.map(d => ({ ...d, estado: 'publicada', actualizado_en: '2026-12-21T17:00:00Z' })), [{ id: H.publicar.mock.calls[0][0], hecho_en: '2026-12-21T17:00:00Z', yo: true, publicadas: 2 }])
    hay = true
    senal(true)
    await screen.findByText('Lo que mandaste sí llegó: 2 fichas publicadas.')
    fireEvent.click(within(screen.getByTestId('aviso')).getByText('Deshacer'))
    await waitFor(() => expect(H.deshacer).toHaveBeenCalledWith(H.publicar.mock.calls[0][0]))
  })
  it('con un lote sin respuesta y otra selección: relee antes y, si aquél se publicó, no manda nada más', async () => {
    H.lista = listaDe('santa-teresa', dos)
    H.publicar.mockResolvedValue(RED)
    render(<ParaPublicarVista />)
    fireEvent.click(await screen.findByTestId('publicar-marcadas'))
    await screen.findByText(/No llegó la respuesta/)
    fireEvent.click(screen.getByTestId('marca-a2'))
    H.lista = listaDe('santa-teresa', dos.map(d => ({ ...d, estado: 'publicada' })), [{ id: H.publicar.mock.calls[0][0], hecho_en: '2026-12-21T17:00:00Z', yo: true, publicadas: 2 }])
    fireEvent.click(screen.getByTestId('publicar-marcadas'))
    await screen.findByText(/Lo que mandaste sí llegó/)
    expect(H.publicar).toHaveBeenCalledTimes(1)
  })
  it('respuesta repetida de un lote que ya deshicieron: no dice que quedó publicado', async () => {
    H.lista = listaDe('santa-teresa', dos)
    H.publicar.mockResolvedValue({ ok: true, dato: { lote: 'lote-ficticio-1', publicadas: 2, repetido: true, filas: [
      { propuesta: 'a1', resultado: 'publicada' }, { propuesta: 'a2', resultado: 'publicada' }] } })
    render(<ParaPublicarVista />)
    fireEvent.click(await screen.findByTestId('publicar-marcadas'))
    await screen.findByText(/alguien lo deshizo/)
    expect(screen.queryByText('Deshacer')).toBeNull()
  })
})

describe('Para publicar · lo que desmarcó la persona (hallazgo 5)', () => {
  it('publicar otra, devolver o deshacer no vuelve a marcar la dudosa', async () => {
    H.lista = listaDe('santa-teresa', [ficha('a1', 'Plato uno'), ficha('a2', 'Dudosa'), ficha('a3', 'Plato tres')])
    H.publicar.mockImplementation(async (lote: string) => {
      H.lista = listaDe('santa-teresa', [ficha('a1', 'Plato uno', { estado: 'publicada' }), ficha('a2', 'Dudosa'), ficha('a3', 'Plato tres')])
      return { ok: true, dato: { lote, publicadas: 1, repetido: false, filas: [{ propuesta: 'a1', resultado: 'publicada' }] } }
    })
    H.deshacer.mockResolvedValue({ ok: true, dato: { deshechos: 1, cambiadosDespues: 0, yaDeshecho: false } })
    render(<ParaPublicarVista />)
    fireEvent.click(await screen.findByTestId('marca-a2'))
    expect(marcada('a2')).toBe(false)
    fireEvent.click(screen.getByTestId('propuesta-a1'))
    fireEvent.click(within(screen.getByTestId('propuesta-detalle')).getByText('Publicar'))
    await screen.findByText('1 ficha publicada.')
    await waitFor(() => expect(screen.queryByTestId('propuesta-a1')).toBeNull())
    expect([marcada('a2'), marcada('a3')]).toEqual([false, true])
    fireEvent.click(within(screen.getByTestId('aviso')).getByText('Deshacer'))
    await screen.findByText(/volvió a «Para publicar»/)
    expect(marcada('a2')).toBe(false)
  })
})

describe('Para publicar · no se pudieron leer los locales (hallazgo 6)', () => {
  it('lo dice y deja reintentar; no le dice que no tiene local', async () => {
    let vez = 0
    H.locales = async () => (++vez === 1 ? null : ['santa-teresa'])
    H.lista = armar(true)
    render(<ParaPublicarVista />)
    await screen.findByText(/No se pudieron leer tus locales/)
    expect(screen.queryByText(/no tiene un local asignado/)).toBeNull()
    fireEvent.click(screen.getByText('Reintentar'))
    await screen.findByTestId('publicar-marcadas')
  })
  it('sin local de verdad, sigue diciendo que lo pida', async () => {
    H.locales = async () => []
    render(<ParaPublicarVista />)
    await screen.findByText(/no tiene un local asignado/)
  })
})

describe('Para publicar · cuándo no se puede tocar (hallazgo 9)', () => {
  const boton = () => screen.getByTestId('publicar-marcadas') as HTMLButtonElement
  it('sin señal: publicar deshabilitado, también en la pregunta; vuelve con la señal', async () => {
    H.lista = listaDe('santa-teresa', [ficha('a1', 'Plato uno', { requiere_tipo_cambio: true })])
    render(<ParaPublicarVista />)
    fireEvent.click(await screen.findByTestId('publicar-marcadas'))
    const dlg = await screen.findByTestId('pregunta-cambio')
    senal(false)
    expect(boton().disabled).toBe(true)
    expect((within(dlg).getByText(/Corrige un error/) as HTMLButtonElement).disabled).toBe(true)
    expect((within(dlg).getByText('La receta cambia desde') as HTMLButtonElement).disabled).toBe(true)
    expect((within(dlg).getByText('Cancelar') as HTMLButtonElement).disabled).toBe(false)
    senal(true)
    expect(boton().disabled).toBe(false)
  })
  it('mientras publica: un segundo toque no manda nada y la pregunta no se puede «Cancelar»', async () => {
    H.lista = listaDe('santa-teresa', [ficha('a1', 'Plato uno', { requiere_tipo_cambio: true })])
    let soltar: (v: unknown) => void = () => {}
    H.publicar.mockReturnValue(new Promise(r => { soltar = r }))
    render(<ParaPublicarVista />)
    fireEvent.click(await screen.findByTestId('publicar-marcadas'))
    const dlg = await screen.findByTestId('pregunta-cambio')
    fireEvent.click(within(dlg).getByText(/Corrige un error/))
    expect(boton().disabled).toBe(true)
    expect(boton().textContent).toBe('Publicando…')
    expect((within(dlg).getByText('Cancelar') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(within(dlg).getByText(/Corrige un error/))
    await waitFor(() => expect(H.publicar).toHaveBeenCalledTimes(1))
    await act(async () => soltar({ ok: true, dato: { lote: 'lote-ficticio-1', publicadas: 1, repetido: false, filas: [{ propuesta: 'a1', resultado: 'publicada' }] } }))
    await screen.findByText('1 ficha publicada.')
  })
})

describe('Para publicar · manager', () => {
  it('solo mira: sin marcas, sin «Publicar» ni «Devolver»', async () => {
    H.lista = armar(false)
    render(<ParaPublicarVista />)
    await screen.findByTestId('solo-mirar')
    expect(screen.queryByTestId('publicar-marcadas')).toBeNull()
    expect(screen.queryByTestId('marca-p0')).toBeNull()
    fireEvent.click(screen.getByTestId('propuesta-p0'))
    expect(screen.queryByText(/Devolver a/)).toBeNull()
    expect(screen.queryByText('Publicar')).toBeNull()
  })
})

describe('el plato junto con sus preparaciones', () => {
  /** Lo que la base hace al publicar: la revisión pasa a publicada con la hora del lote y su ficha cuenta como publicada para todos. */
  let hora = 0
  const guardar = (lote: string, ids: string[]) => {
    const t = `2026-12-28T10:00:${String(++hora).padStart(2, '0')}Z`
    const recetas = new Set(H.lista.propuestas.filter(p => ids.includes(p.id)).map(p => p.recetaId))
    H.lista = { ...H.lista,
      lotes: ids.length === 0 ? H.lista.lotes : [{ id: lote, hechoEn: t, yo: true, publicadas: ids.length }, ...H.lista.lotes],
      propuestas: H.lista.propuestas.map(p => ({ ...p, ...(ids.includes(p.id) ? { estado: 'publicada' as const, actualizadoEn: t } : {}),
        ahora: p.ahora.map(l => (l.subId && recetas.has(l.subId) ? { ...l, subSinPublicar: false } : l)) })) }
  }
  const lleva = (subs: string[]) => ({ ahora: { lineas: subs.map((x, orden) => ({ orden, subreceta_id: x, subreceta: `Salsa ${x}`, sub_publicada: false, cantidad: 1, unidad: 'g' })), dudas: [] },
    avisos: subs.map(x => ({ tipo: 'sub_sin_publicar', detalle: `Salsa ${x}` })) })
  const receta = (id: string, nombre: string, tipo: string) => ({ receta: { id, nombre, area: 'cocina', tipo } })
  // 40 enviadas: 22 preparaciones y 18 platos que llevan una de ellas
  const cuarenta = () => parsearPropuestas({ local: 'santa-teresa', puede_publicar: true, lotes: [], propuestas: [
    ...Array.from({ length: 18 }, (_, i) => propuestaCruda({ id: `q${i}`, ...receta(`rq${i}`, `Plato ${i}`, 'plato'), ...lleva([`s${i}`]), venta_pct: 0 })),
    ...Array.from({ length: 22 }, (_, i) => propuestaCruda({ id: `z${i}`, ...receta(`s${i}`, `Salsa s${i}`, 'preparacion'), venta_pct: 0 })),
  ] })!
  const marcada = (id: string) => (screen.getByTestId(`marca-${id}`) as HTMLInputElement).checked

  it('las 40 vienen marcadas y van en un toque, primero las salsas; al desmarcar una salsa, su plato se desmarca y lo dice', async () => {
    H.lista = cuarenta()
    H.publicar.mockImplementation(entra())
    render(<ParaPublicarVista />)
    expect((await screen.findByTestId('publicar-marcadas')).textContent).toBe('Publicar las 40 marcadas')
    expect(screen.getByTestId('lleva-q3').textContent).toBe('Lleva «Salsa s3»: se publica antes, en este mismo toque.')
    expect(screen.getByTestId('propuesta-q3').textContent).not.toMatch(/aviso|%/)
    fireEvent.click(screen.getByTestId('marca-z3'))
    expect([marcada('z3'), marcada('q3'), marcada('q4')]).toEqual([false, false, true])
    expect(screen.getByTestId('lleva-q3').textContent).toBe('Lleva «Salsa s3», que no está marcada.')
    expect(screen.getByTestId('cayeron').textContent).toBe('También se desmarcó 1 que lleva «Salsa s3».')
    expect(screen.getByText('1 espera una preparación que no va en este lote.')).toBeTruthy()
    fireEvent.click(screen.getByTestId('publicar-marcadas'))
    await screen.findByText('38 fichas publicadas.')
    const [a, b] = pedidos()
    expect(pedidos()).toHaveLength(2)
    expect([a.length, a.every(x => x.startsWith('z')), b.length, b.every(x => x.startsWith('q')), b.includes('q3')]).toEqual([21, true, 17, true, false])
    expect((screen.getByTestId('marca-q3') as HTMLInputElement).disabled).toBe(true)   // sin su salsa no se puede marcar
  })

  /** La base de mentira: cada fila entra o falla por su cuenta (como la 299) y no le importa el orden ni lo que lleva. */
  const entra = (fallan: Record<string, string> = {}) => async (lote: string, _l: string, ids: string[]) => {
    const filas = ids.map(id => ({ propuesta: id, resultado: fallan[id] ?? 'publicada' }))
    guardar(lote, filas.filter(x => x.resultado === 'publicada').map(x => x.propuesta))
    return { ok: true, dato: { lote, repetido: false, filas, publicadas: filas.filter(x => x.resultado === 'publicada').length } }
  }
  const pedidos = () => H.publicar.mock.calls.map(c => c[2] as string[])
  const tres = (extra: Record<string, unknown>[] = []) => parsearPropuestas({ local: 'santa-teresa', puede_publicar: true, lotes: [], propuestas: [
    propuestaCruda({ id: 'pl', ...receta('rpl', 'Plato 0', 'plato'), ...lleva(['sa']) }), propuestaCruda({ id: 'sa', ...receta('sa', 'Salsa sa', 'preparacion'), ...lleva(['ba']) }),
    propuestaCruda({ id: 'ba', ...receta('ba', 'Salsa ba', 'preparacion') }), ...extra] })!

  it('en cadena, un pedido por nivel; «Deshacer» va al revés: primero el plato', async () => {
    H.lista = tres()
    H.publicar.mockImplementation(entra())
    H.deshacer.mockResolvedValue({ ok: true, dato: { deshechos: 1, cambiadosDespues: 0, yaDeshecho: false } })
    render(<ParaPublicarVista />)
    fireEvent.click(await screen.findByTestId('publicar-marcadas'))
    await screen.findByText('3 fichas publicadas.')
    expect(pedidos()).toEqual([['ba'], ['sa'], ['pl']])
    const ids = H.publicar.mock.calls.map(c => c[0])
    expect(new Set(ids).size).toBe(3)
    fireEvent.click(within(screen.getByTestId('aviso')).getByText('Deshacer'))
    await screen.findByText('3 fichas volvieron a «Para publicar».')
    expect(H.deshacer.mock.calls.map(c => c[0])).toEqual([...ids].reverse())
  })
  it('si el plato no se puede deshacer porque cambió después, sus preparaciones quedan', async () => {
    H.lista = tres()
    H.publicar.mockImplementation(entra())
    H.deshacer.mockResolvedValue({ ok: true, dato: { deshechos: 0, cambiadosDespues: 1, yaDeshecho: false } })
    render(<ParaPublicarVista />)
    fireEvent.click(await screen.findByTestId('publicar-marcadas'))
    await screen.findByText('3 fichas publicadas.')
    fireEvent.click(within(screen.getByTestId('aviso')).getByText('Deshacer'))
    await screen.findByText(/Sus preparaciones quedan publicadas/)
    expect(H.deshacer).toHaveBeenCalledTimes(1)
  })
  it.each(['error', 'cambio_despues', 'la_reviso_quien_publica'])('una preparación falla (%s): lo que la lleva no se manda y dice por qué; lo demás sale', async motivo => {
    H.lista = tres([propuestaCruda({ id: 'ot', ...receta('rot', 'Plato libre', 'plato') })])
    H.publicar.mockImplementation(entra({ ba: motivo }))
    render(<ParaPublicarVista />)
    fireEvent.click(await screen.findByTestId('publicar-marcadas'))
    const filas = await screen.findByTestId('filas-lote')
    expect(pedidos().map(x => x.sort())).toEqual([['ba', 'ot']])
    expect(filas.textContent).toContain('Salsa sa: no se publicó porque lleva «Salsa ba», que no entró.')
    expect(filas.textContent).toContain('Plato 0: no se publicó porque lleva «Salsa sa», que no entró.')
    expect(screen.getByTestId('aviso').textContent).toContain('1 ficha publicada; 3 no se publicaron (abajo, por qué).')
  })
  it('se corta la señal entre las preparaciones y el plato: el plato no sale, se dice qué quedó, y el reintento va con el mismo id', async () => {
    H.lista = tres()
    H.publicar.mockImplementationOnce(entra()).mockImplementationOnce(entra()).mockImplementationOnce(async () => ({ ok: false, error: 'x', red: true })).mockImplementation(entra())
    render(<ParaPublicarVista />)
    fireEvent.click(await screen.findByTestId('publicar-marcadas'))
    await screen.findByText(/2 fichas publicadas\. Lo que las lleva no salió: No llegó la respuesta/)
    H.lista = parsearPropuestas({ local: 'santa-teresa', puede_publicar: true, lotes: [], propuestas: [propuestaCruda({ id: 'pl', ...receta('rpl', 'Plato 0', 'plato') })] })!
    act(() => { window.dispatchEvent(new Event('online')) })
    await waitFor(() => expect(screen.queryByTestId('propuesta-sa')).toBeNull())
    fireEvent.click(screen.getByTestId('publicar-marcadas'))
    await screen.findByText('1 ficha publicada.')
    expect(H.publicar.mock.calls[3][0]).toBe(H.publicar.mock.calls[2][0])
  })
  it('«Publicar» de la tarjeta manda también lo que lleva; si falta algo, no deja y dice qué', async () => {
    H.lista = tres()
    H.publicar.mockImplementation(entra())
    render(<ParaPublicarVista />)
    fireEvent.click(await screen.findByTestId('propuesta-pl'))
    const det = () => within(screen.getByTestId('propuesta-detalle'))
    fireEvent.click(screen.getByTestId('marca-sa'))
    expect((det().getByRole('button', { name: 'Publicar' }) as HTMLButtonElement).disabled).toBe(true)
    expect(det().getByTestId('detalle-lleva').textContent).toBe('Todavía no se puede publicar. Lleva «Salsa sa», que no está marcada.')
    fireEvent.click(screen.getByTestId('marca-sa'))
    fireEvent.click(det().getByRole('button', { name: 'Publicar con su preparación' }))
    await screen.findByText('3 fichas publicadas.')
    expect(pedidos()).toEqual([['ba'], ['sa'], ['pl']])
  })
  it('«Últimos lotes»: un toque es un renglón, aunque hayan sido dos pedidos', async () => {
    const L = (fin: string, hecho_en: string, publicadas: number) => ({ id: `10000000-0000-4000-a000-0000000000${fin}`, hecho_en, yo: true, publicadas })
    H.lista = parsearPropuestas({ local: 'santa-teresa', puede_publicar: true, propuestas: ['17:00:01', '17:00:01', '17:00:00', '17:00:00', '17:00:00'].map((h, i) =>
      ficha(`u${i}`, `Plato ${i}`, { estado: 'publicada', actualizado_en: `2026-12-21T${h}Z` })), lotes: [L('0b', '2026-12-21T17:00:01Z', 2), L('0a', '2026-12-21T17:00:00Z', 3)] })!
    H.deshacer.mockResolvedValue({ ok: true, dato: { deshechos: 1, cambiadosDespues: 0, yaDeshecho: false } })
    render(<ParaPublicarVista />)
    const lotes = within(await screen.findByTestId('ultimos-lotes'))
    expect(lotes.getAllByRole('listitem').map(x => x.textContent)).toEqual([expect.stringContaining('5 fichas')])
    fireEvent.click(lotes.getByText('Deshacer'))
    await waitFor(() => expect(H.deshacer.mock.calls.map(c => String(c[0]).slice(-2))).toEqual(['0b', '0a']))
  })

  // ── Decisión del dueño, 28-dic: «Plato incompleto: no se publica, ni a mano». Una prueba por camino. ──
  const sola = (over: Record<string, unknown> = {}) => propuestaCruda({ id: 'pl', ...receta('rpl', 'Plato 0', 'plato'), ...lleva(['sa']), ...over })
  const mundo = (...propuestas: unknown[]) => parsearPropuestas({ local: 'santa-teresa', puede_publicar: true, lotes: [], propuestas })!
  const conSalsa = (sub_publicada: unknown) => ({ ahora: { lineas: [{ orden: 0, subreceta_id: 'sa', subreceta: 'Salsa sa', sub_publicada, cantidad: 1, unidad: 'g' }], dudas: [] }, avisos: [] })
  const publicarDe = (id: string) => { fireEvent.click(screen.getByTestId(`propuesta-${id}`)); return within(screen.getByTestId('propuesta-detalle')).getByRole('button', { name: /^Publicar/ }) as HTMLButtonElement }

  it.each([['lote', false], ['ficha', true]])('%s: la lista que se ve es vieja y alguien deshizo la salsa: se relee, no se publica y dice cuál falta', async (_c, tarjeta) => {
    H.lista = mundo(sola(conSalsa(true)))
    H.publicar.mockImplementation(entra())
    render(<ParaPublicarVista />)
    const pie = await screen.findByTestId('publicar-marcadas')
    H.lista = mundo(sola())
    fireEvent.click(tarjeta ? publicarDe('pl') : pie)
    expect((await screen.findByTestId('filas-lote')).textContent).toBe('Plato 0: no se publicó porque lleva «Salsa sa», que no está publicada. Sigue en la lista.')
    expect(screen.getByTestId('aviso').textContent).toBe('0 fichas publicadas; 1 no se publicó (abajo, por qué).')
    expect(H.publicar).not.toHaveBeenCalled()
  })
  it('entre un pedido y el siguiente alguien deshace la salsa: el plato no sale', async () => {
    H.lista = tres()
    H.publicar.mockImplementation(async (lote: string, l: string, ids: string[]) => {
      const antes = H.lista, r = await entra()(lote, l, ids)
      if (ids[0] === 'sa') H.lista = antes
      return r
    })
    render(<ParaPublicarVista />)
    fireEvent.click(await screen.findByTestId('publicar-marcadas'))
    await screen.findByText(/2 fichas publicadas; 1 no se publicó/)
    expect(pedidos()).toEqual([['ba'], ['sa']])
  })
  it.each([['volver a publicar (deshecha)', {}], ['versión nueva', { requiere_tipo_cambio: true }]])('%s: incompleta, el botón queda apagado y un toque lleva a la que falta', async (_c, over) => {
    const ver = vi.fn()
    H.lista = mundo(sola(over))
    render(<ParaPublicarVista onVerFicha={ver} />)
    await screen.findByTestId('propuesta-pl')
    expect((screen.getByTestId('publicar-marcadas') as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByTestId('marca-pl') as HTMLInputElement).disabled).toBe(true)
    expect(publicarDe('pl').disabled).toBe(true)
    fireEvent.click(screen.getByText('Ir a «Salsa sa»'))
    expect(ver).toHaveBeenCalledWith('sa')
  })
  it('versión nueva: completa al preguntar «¿Qué es este cambio?» e incompleta al contestar: no se publica', async () => {
    H.lista = mundo(sola({ ...conSalsa(true), requiere_tipo_cambio: true }))
    render(<ParaPublicarVista />)
    fireEvent.click(await screen.findByTestId('publicar-marcadas'))
    H.lista = mundo(sola({ requiere_tipo_cambio: true }))
    fireEvent.click(within(await screen.findByTestId('pregunta-cambio')).getByText(/Corrige un error/))
    await screen.findByTestId('filas-lote')
    expect(H.publicar).not.toHaveBeenCalled()
  })
  it('si la que falta la tiene el jefe, el toque la abre en «Con el jefe»', async () => {
    H.lista = mundo(sola(), propuestaCruda({ id: 'sa', ...receta('sa', 'Salsa sa', 'preparacion'), estado: 'devuelta' }))
    render(<ParaPublicarVista />)
    await screen.findByTestId('propuesta-pl')
    publicarDe('pl')
    fireEvent.click(screen.getByText('Ir a «Salsa sa»'))
    expect(screen.getByTestId('propuesta-sa').getAttribute('aria-expanded')).toBe('true')
  })
  it('lectura caída al tocar: no publica y lo dice', async () => {
    H.lista = mundo(sola(conSalsa(true)))
    render(<ParaPublicarVista />)
    const pie = await screen.findByTestId('publicar-marcadas')
    H.leer = async () => ({ ok: false, error: 'x', red: false })
    fireEvent.click(pie)
    await screen.findByText('No se pudo comprobar si están completas, y sin eso no se publica. Probá de nuevo.')
    expect(H.publicar).not.toHaveBeenCalled()
  })
  it('releer no cuenta como haberlo visto: manda la fecha que estaba en pantalla, no la recién leída', async () => {
    const una = (enviado_en: string) => mundo(propuestaCruda({ id: 'ot', ...receta('rot', 'Plato libre', 'plato'), enviado_en }))
    H.lista = una('2026-12-21T16:12:00Z')
    H.publicar.mockImplementation(entra({ ot: 'cambio_despues' }))
    render(<ParaPublicarVista />)
    const pie = await screen.findByTestId('publicar-marcadas')
    H.lista = una('2026-12-28T09:00:00Z')
    fireEvent.click(pie)
    await screen.findByTestId('filas-lote')
    expect(H.publicar.mock.calls[0][5]).toEqual({ ot: '2026-12-21T16:12:00Z' })
  })
  it('un envío sin respuesta y la relectura también cae: sigue diciendo que pudo haberse publicado', async () => {
    H.lista = mundo(propuestaCruda({ id: 'ot', ...receta('rot', 'Plato libre', 'plato') }))
    H.publicar.mockResolvedValue(RED)
    render(<ParaPublicarVista />)
    fireEvent.click(await screen.findByTestId('publicar-marcadas'))
    await screen.findByText(/No llegó la respuesta/)
    H.leer = async () => RED
    fireEvent.click(screen.getByTestId('publicar-marcadas'))
    await waitFor(() => expect((screen.getByTestId('publicar-marcadas') as HTMLButtonElement).disabled).toBe(false))
    expect(screen.getByTestId('aviso').textContent).toMatch(/No llegó la respuesta: puede que se haya publicado o que no/)
    expect(H.publicar).toHaveBeenCalledTimes(1)
  })
  it('la base no dice si la salsa está publicada: apagado, lo dice y «Volver a leer»; leída completa, se publica', async () => {
    H.lista = mundo(sola(conSalsa(null)))
    H.publicar.mockImplementation(entra())
    render(<ParaPublicarVista />)
    await screen.findByTestId('propuesta-pl')
    expect((screen.getByTestId('marca-pl') as HTMLInputElement).disabled).toBe(true)
    expect(publicarDe('pl').disabled).toBe(true)
    expect(screen.getByTestId('detalle-traba').textContent).toContain('No se pudo leer si está completa, y sin eso no se publica.')
    H.lista = mundo(sola(conSalsa(true)))
    fireEvent.click(screen.getByText('Volver a leer'))
    await waitFor(() => expect((screen.getByTestId('publicar-marcadas') as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByTestId('publicar-marcadas'))
    await screen.findByText('1 ficha publicada.')
  })
  const PUB = (t: string) => ({ estado: 'publicada', actualizado_en: t, requiere_tipo_cambio: true })
  const [T1, T2] = ['2026-12-21T17:00:00Z', '2026-12-21T18:00:00Z']
  const dosLotes = (platoPublicado: boolean) => parsearPropuestas({ local: 'santa-teresa', puede_publicar: true,
    propuestas: [propuestaCruda({ id: 'sa', ...receta('sa', 'Salsa sa', 'preparacion'), ...PUB(T1) }), sola({ ...conSalsa(true), ...(platoPublicado ? PUB(T2) : {}) })],
    lotes: [...(platoPublicado ? [{ id: 'L2', hecho_en: T2, yo: true, publicadas: 1 }] : []), { id: 'L1', hecho_en: T1, yo: true, publicadas: 1 }] })!
  it('«Deshacer» la salsa con el plato publicado: apagado, dice por qué y lleva al plato', async () => {
    H.lista = dosLotes(true)
    render(<ParaPublicarVista />)
    const [plato, salsa] = within(await screen.findByTestId('ultimos-lotes')).getAllByRole('listitem')
    expect((within(plato).getByText('Deshacer') as HTMLButtonElement).disabled).toBe(false)
    expect((within(salsa).getByText('Deshacer') as HTMLButtonElement).disabled).toBe(true)
    expect(salsa.textContent).toMatch(/«Plato 0» está publicada y lleva «Salsa sa»\. Deshacé primero el lote del 21-dic.*12:00.*\(«Plato 0»\)/)
    expect(plato.textContent).toMatch(/12:00.*Plato 0/)   // ese lote se reconoce por la hora y la ficha
    fireEvent.click(within(salsa).getByText('Ir a verla'))
    expect(screen.getByTestId('propuesta-pl').getAttribute('aria-expanded')).toBe('true')
  })
  it.each([['otra persona publicó el plato mientras tanto', true], ['no se pudo leer', false]])('«Deshacer» relee antes: %s: no deshace', async (_c, lee) => {
    H.lista = dosLotes(false)
    render(<ParaPublicarVista />)
    const boton = within(await screen.findByTestId('ultimos-lotes')).getByText('Deshacer')
    H.lista = dosLotes(true)
    if (!lee) H.leer = async () => RED
    fireEvent.click(boton)
    await within(await screen.findByTestId('aviso')).findByText(lee ? /No se puede deshacer/ : /no se deshizo nada/)
    expect(H.deshacer).not.toHaveBeenCalled()
  })
  it('publicada antes e incompleta: sigue publicada, no frena lo demás y la reventa se publica igual', async () => {
    H.lista = mundo(sola(PUB(T1)), propuestaCruda({ id: 're', ...receta('re', 'Bebida', 'reventa'), rinde_antes: null }))
    H.publicar.mockImplementation(entra())
    render(<ParaPublicarVista />)
    fireEvent.click(await screen.findByTestId('publicar-marcadas'))
    await screen.findByText('1 ficha publicada.')
    expect(pedidos()).toEqual([['re']])
    expect(H.deshacer).not.toHaveBeenCalled()
    expect(H.lista.propuestas.find(p => p.id === 'pl')!.estado).toBe('publicada')
  })
})
