// @vitest-environment happy-dom
// Inventario C2 · habilitar de nuevo el aparato: lo trabado por credencial sale solo (mismo id) y la credencial vieja
// solo se pisa si la nueva quedó guardada. Datos e ids ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import './sinFrenoToques.testutil'

const H = vi.hoisted(() => ({
  aparatoActivar: vi.fn(), aparatoCatalogo: vi.fn(), aparatoEnviar: vi.fn(), aparatoVezPasada: vi.fn(),
}))
vi.mock('../../../shared/api/invConteo', () => H)
// 269: la encuesta de ubicación (botón del inicio y link #encuesta)
const E = vi.hoisted(() => ({ encuestaAbrir: vi.fn(), encuestaResponder: vi.fn(), encuestaEnviar: vi.fn() }))
vi.mock('../../../shared/api/invEncuesta', () => E)
// 270: «Lugares y orden» (botón del inicio y link #lugares, solo en Satori Conteo)
const L = vi.hoisted(() => ({
  lugaresAparatoLeer: vi.fn(), lugarAparatoGuardar: vi.fn(), lugaresAparatoOrdenar: vi.fn(), lugarAparatoBaja: vi.fn(),
  lugarAparatoOrdenar: vi.fn(), lugarAparatoSacar: vi.fn(),
}))
vi.mock('../../../shared/api/invLugaresAparato', () => L)
// 280: «Recetas · lo que falta» (botón del inicio, solo prendida y con preguntas del área)
const RC = vi.hoisted(() => ({ recetasAbrir: vi.fn(), recetasResponder: vi.fn(), recetasSaltar: vi.fn() }))
vi.mock('../../../shared/api/recetasEncuesta', () => RC)
// 307: cierre del jefe. Por defecto, una base sin la 307 (nada cambia en estas pruebas)
const CI = vi.hoisted(() => ({ aparatoCierreVer: vi.fn(async () => ({ ok: false, falta: true, error: 'x' })), aparatoCierreCerrar: vi.fn(), cierreCorreo: vi.fn() }))
vi.mock('../../../shared/api/invCierre', () => CI)
// Recetario PR 4 (292): «Recetas por revisar». Por defecto sin jefe marcado: no cuenta (los totales de abajo no cambian)
const RJ = vi.hoisted(() => ({ jefeFichas: vi.fn(), jefeGuardar: vi.fn(), jefeEnviar: vi.fn() }))
vi.mock('../../../shared/api/recetarioJefe', () => RJ)
// Recetario PR 8 (298): «Preguntas de gerencia». Por defecto, la base de hoy: la tablet no tiene permiso y no cuenta nada
const PG = vi.hoisted(() => ({ jefePreguntas: vi.fn(), jefeResponder: vi.fn() }))
vi.mock('../../../shared/api/recetarioPreguntas', () => PG)
// la escritura de la credencial nueva puede fallar (storage lleno o privado): se simula en el módulo del aparato
const G = vi.hoisted(() => ({ fallaGuardar: false }))
vi.mock('./almacenAparato', async orig => {
  const m = await orig<typeof import('./almacenAparato')>()
  return { ...m, guardarCredencial: (c: Parameters<typeof m.guardarCredencial>[0]) => (G.fallaGuardar ? false : m.guardarCredencial(c)) }
})
import ConteoAparato from './ConteoAparato'
import { CLAVE_COLA, TEXTO_POR_CREDENCIAL, type ItemCola } from './colaConteo'

const VIEJA = { credencial: 'v'.repeat(64), local: 'local-ficticio', areas: ['barra'], nombre: 'Tablet', vence_en: '2027-01-01' }
const TRABADO: ItemCola = {
  id: '00000000-0000-4000-8000-0000000000c1', modo: 'aparato', local: 'local-ficticio', area: 'barra', fecha_catalogo: '2026-12-07',
  creado_en: 'x', intentos: 1, estado: 'rechazado', por_credencial: true, motivo: TEXTO_POR_CREDENCIAL,
  envio: { id: '00000000-0000-4000-8000-0000000000c1', lugar_id: 'L1', empleado_id: 'e1', tipo: 'completo', enviado_en: '2026-12-07T13:00:00Z',
    lineas: [{ producto_id: 'p1', cantidad: 3, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: false }] },
}
const CAT = { ok: true, data: { local: 'local-ficticio', area: 'barra', hoy: '2026-12-07', fecha_conteo: '2026-12-07', abierta: true,
  empleados: [{ id: 'e1', nombre: 'Ana P.' }], lugares: [{ id: 'L1', nombre: 'Estante', orden: 1, envio: null, productos: [] }] } }

const ENC_VACIA = { local: 'local-ficticio', area: 'barra', productos: [], lugares: [], empleados: [{ id: 'e1', nombre: 'Ana P.' }], borrador: [] }
const ENC_DOS = { ...ENC_VACIA, productos: [{ id: 'p1', nombre: 'Licor ficticio', unidad: 'botella', contenido: 750, unidadBase: 'ml', presentaciones: null },
  { id: 'p2', nombre: 'Limón ficticio', unidad: 'ud', contenido: null, unidadBase: null, presentaciones: null }] }

const REC = { local: 'local-ficticio', area: 'barra', activa: true, faltan: 1, destrabaPct: 30,
  preguntas: [{ id: 'q1', receta: 'Trago ficticio', recetaTipo: 'plato', tipo: 'rinde', texto: '¿Cuánto rinde esta receta?', contexto: null,
    opciones: [], admite: ['cantidad', 'no_se'], unidadFamilia: null, estado: 'pendiente', ventaPct: 30 }],
  jefes: [{ id: 'e1', nombre: 'Ana P.' }], insumos: [] }

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem(CLAVE_COLA, JSON.stringify([TRABADO]))
  H.aparatoActivar.mockResolvedValue({ ok: true, data: { credencial: 'n'.repeat(64), local: 'local-ficticio', areas: ['barra'], nombre: 'Tablet', vence_en: '2027-06-01' } })
  H.aparatoCatalogo.mockResolvedValue(CAT)
  H.aparatoEnviar.mockResolvedValue({ tipo: 'ok', repetido: false, tipo_guardado: 'completo' })
  E.encuestaAbrir.mockResolvedValue({ ok: true, data: ENC_VACIA })
  RC.recetasAbrir.mockResolvedValue({ ok: true, data: { ...REC, activa: false } })
  RJ.jefeFichas.mockResolvedValue({ ok: true, data: { local: 'local-ficticio', area: 'barra', jefes: [], fichas: null, resumen: null, insumos: [], preparaciones: [] } })
  PG.jefePreguntas.mockResolvedValue({ ok: false, error: 'x', noDisponible: true })
})
afterEach(() => { cleanup(); G.fallaGuardar = false; vi.clearAllMocks() })

describe('ConteoAparato · habilitar de nuevo', () => {
  it('lo rechazado por credencial vuelve a pendiente y sale solo, con el MISMO id', async () => {
    const u = userEvent.setup()
    render(<ConteoAparato />)
    await u.type(screen.getByLabelText('Código'), 'K7PQ3MZX')
    await u.click(screen.getByRole('button', { name: 'Habilitar' }))
    await waitFor(() => expect(H.aparatoEnviar).toHaveBeenCalledTimes(1))
    expect(H.aparatoEnviar).toHaveBeenCalledWith('n'.repeat(64), expect.objectContaining({ id: TRABADO.id }))
    await waitFor(() => expect(JSON.parse(localStorage.getItem(CLAVE_COLA) ?? '[]')).toEqual([]))
  })

  it('si la credencial nueva no se puede guardar, la vieja queda y nada se reactiva', async () => {
    localStorage.setItem('inv.aparato.credencial.v1', JSON.stringify(VIEJA))
    H.aparatoCatalogo.mockResolvedValue({ ok: false, code: '42501', error: 'Este aparato no está habilitado: avisá al gerente.' })
    G.fallaGuardar = true
    const u = userEvent.setup()
    render(<ConteoAparato />)
    await u.click(await screen.findByRole('button', { name: 'Tengo un código nuevo' }))
    await u.type(screen.getByLabelText('Código'), 'K7PQ3MZX')
    await u.click(screen.getByRole('button', { name: 'Habilitar' }))
    expect(await screen.findByText(/no deja guardar la habilitación/)).toBeTruthy()
    expect(JSON.parse(localStorage.getItem('inv.aparato.credencial.v1')!).credencial).toBe(VIEJA.credencial)
    expect(JSON.parse(localStorage.getItem(CLAVE_COLA)!)[0].estado).toBe('rechazado')
    expect(H.aparatoEnviar).not.toHaveBeenCalled()
  })
})


describe('ConteoAparato · encuesta de ubicación (269)', () => {
  beforeEach(() => { localStorage.setItem('inv.aparato.credencial.v1', JSON.stringify(VIEJA)); localStorage.removeItem(CLAVE_COLA) })
  afterEach(() => history.replaceState(null, '', '/'))

  it('con productos sin lugar en el área: «Pendientes del jefe (2)» → «Ubicar productos nuevos (2)» abre la encuesta', async () => {
    E.encuestaAbrir.mockResolvedValue({ ok: true, data: ENC_DOS })
    const u = userEvent.setup()
    render(<ConteoAparato />)
    await u.click(await screen.findByRole('button', { name: 'Pendientes del jefe (2)' }))
    await u.click(await screen.findByRole('button', { name: 'Ubicar productos nuevos (2)' }))
    expect(E.encuestaAbrir).toHaveBeenCalledWith(VIEJA.credencial, 'barra')
    await u.click(await screen.findByRole('button', { name: 'Ana P.' }))
    expect(screen.getByTestId('producto-nombre').textContent).toBe('Licor ficticio')
    expect(screen.getByTestId('avance').textContent).toBe('1 de 2')
  })

  it('sin productos sin lugar (y recetas apagada): la entrada no aparece', async () => {
    render(<ConteoAparato />)
    await waitFor(() => expect(E.encuestaAbrir).toHaveBeenCalled())
    await screen.findByText('¿Quién cuenta?')
    expect(screen.queryByTestId('botones-pendientes')).toBeNull()
  })

  it('link directo /conteo/#encuesta abre la encuesta del área del aparato', async () => {
    history.replaceState(null, '', '/conteo/#encuesta')
    E.encuestaAbrir.mockResolvedValue({ ok: true, data: ENC_DOS })
    render(<ConteoAparato propia />)
    expect(await screen.findByRole('heading', { name: 'Ubicar productos · Barra' })).toBeTruthy()
  })
})

describe('ConteoAparato · Lugares y orden (270)', () => {
  beforeEach(() => {
    localStorage.setItem('inv.aparato.credencial.v1', JSON.stringify(VIEJA))
    localStorage.removeItem(CLAVE_COLA)
    history.replaceState(null, '', '/conteo/')
    L.lugaresAparatoLeer.mockResolvedValue({ ok: true, data: { local: 'local-ficticio', area: 'barra', lugares: [
      { id: 'L1', nombre: 'Estante', orden: 1, conteoAbierto: false, productos: [] }] } })
  })

  it('en Satori Conteo: «Lugares y orden» en el inicio → ¿Quién sos? → lee los lugares con el nombre elegido', async () => {
    const u = userEvent.setup()
    render(<ConteoAparato propia />)
    await u.click(await screen.findByTestId('boton-lugares'))
    await u.click(await screen.findByRole('button', { name: 'Ana P.' }))
    await waitFor(() => expect(L.lugaresAparatoLeer).toHaveBeenCalledWith(VIEJA.credencial, 'barra', 'e1'))
    expect(await screen.findByRole('button', { name: 'Estante' })).toBeTruthy()
    // «Salir» vuelve al inicio del conteo
    await u.click(screen.getByRole('button', { name: 'Salir' }))
    expect(await screen.findByTestId('boton-lugares')).toBeTruthy()
  })

  it('la app completa (/aparato/conteo) no muestra el botón ni abre #lugares', async () => {
    history.replaceState(null, '', '/aparato/conteo#lugares')
    render(<ConteoAparato />)
    await waitFor(() => expect(H.aparatoCatalogo).toHaveBeenCalled())
    expect(screen.queryByTestId('boton-lugares')).toBeNull()
    expect(screen.queryByTestId('lugares-quien')).toBeNull()
  })

  it('link directo /conteo/#lugares abre «¿Quién sos?» del área del aparato', async () => {
    history.replaceState(null, '', '/conteo/#lugares')
    render(<ConteoAparato propia />)
    expect(await screen.findByRole('heading', { name: 'Lugares y orden · Barra' })).toBeTruthy()
    expect(screen.getByText('¿Quién sos?')).toBeTruthy()
  })
})

describe('ConteoAparato · recetas: lo que falta (280)', () => {
  beforeEach(() => { localStorage.setItem('inv.aparato.credencial.v1', JSON.stringify(VIEJA)); localStorage.removeItem(CLAVE_COLA) })

  it('prendida y con preguntas: «Recetas · lo que falta (1)» abre la encuesta del área', async () => {
    RC.recetasAbrir.mockResolvedValue({ ok: true, data: REC })
    const u = userEvent.setup()
    render(<ConteoAparato />)
    await u.click(await screen.findByRole('button', { name: 'Pendientes del jefe (1)' }))
    await u.click(await screen.findByRole('button', { name: 'Recetas · lo que falta (1)' }))
    expect(RC.recetasAbrir).toHaveBeenCalledWith(VIEJA.credencial, 'barra')
    expect(await screen.findByTestId('recetas-pregunta')).toBeTruthy()
    expect(screen.getByText('Recetas · lo que falta · Barra')).toBeTruthy()
    expect(screen.getByTestId('contador').textContent).toBe('Faltan 1 · destraba 30 % de la venta')
  })

  it('apagada (interruptor del owner) aunque tenga preguntas: no cuenta y la entrada no aparece', async () => {
    RC.recetasAbrir.mockResolvedValue({ ok: true, data: { ...REC, activa: false, faltan: 5 } })
    render(<ConteoAparato />)
    await waitFor(() => expect(RC.recetasAbrir).toHaveBeenCalled())
    await screen.findByText('¿Quién cuenta?')
    expect(screen.queryByTestId('botones-pendientes')).toBeNull()
  })
})

describe('ConteoAparato · Pendientes del jefe (recetas + ubicación en una entrada)', () => {
  beforeEach(() => { localStorage.setItem('inv.aparato.credencial.v1', JSON.stringify(VIEJA)); localStorage.removeItem(CLAVE_COLA) })
  const enPantalla = () => screen.getByTestId('pendientes-jefe')

  it('las dos con algo: UNA entrada con el total; adentro recetas primero y ubicación después', async () => {
    RC.recetasAbrir.mockResolvedValue({ ok: true, data: REC })
    E.encuestaAbrir.mockResolvedValue({ ok: true, data: ENC_DOS })
    const u = userEvent.setup()
    render(<ConteoAparato />)
    await u.click(await screen.findByRole('button', { name: 'Pendientes del jefe (3)' }))
    expect(screen.getByRole('heading', { name: 'Pendientes del jefe · Barra' })).toBeTruthy()
    const botones = [...enPantalla().querySelectorAll('button')].map(b => b.textContent)
    expect(botones).toEqual(['Recetas · lo que falta (1)', 'Ubicar productos nuevos (2)', 'Volver al inicio'])
    expect(screen.getByTestId('pendientes-nota').textContent).toMatch(/después ubicar los productos nuevos/)
  })

  it('en el inicio ya no están los botones sueltos de cada lista', async () => {
    RC.recetasAbrir.mockResolvedValue({ ok: true, data: REC })
    E.encuestaAbrir.mockResolvedValue({ ok: true, data: ENC_DOS })
    render(<ConteoAparato />)
    await screen.findByRole('button', { name: 'Pendientes del jefe (3)' })
    expect(screen.queryByRole('button', { name: /Recetas · lo que falta/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Ubicar productos nuevos/ })).toBeNull()
  })

  it('recetas apagada: adentro solo ubicación', async () => {
    E.encuestaAbrir.mockResolvedValue({ ok: true, data: ENC_DOS })
    const u = userEvent.setup()
    render(<ConteoAparato />)
    await u.click(await screen.findByRole('button', { name: 'Pendientes del jefe (2)' }))
    await screen.findByTestId('pendientes-jefe')
    expect(screen.queryByTestId('pendiente-recetas')).toBeNull()
    expect(screen.getByTestId('pendiente-ubicacion').textContent).toBe('Ubicar productos nuevos (2)')
  })

  it('sin productos sin lugar: adentro solo recetas', async () => {
    RC.recetasAbrir.mockResolvedValue({ ok: true, data: REC })
    const u = userEvent.setup()
    render(<ConteoAparato />)
    await u.click(await screen.findByRole('button', { name: 'Pendientes del jefe (1)' }))
    await screen.findByTestId('pendientes-jefe')
    expect(screen.queryByTestId('pendiente-ubicacion')).toBeNull()
    expect(screen.getByTestId('pendiente-recetas').textContent).toBe('Recetas · lo que falta (1)')
  })

  it('salir de recetas vuelve a «Pendientes del jefe» (sigue ubicación); «Volver al inicio» vuelve al conteo', async () => {
    RC.recetasAbrir.mockResolvedValue({ ok: true, data: REC })
    E.encuestaAbrir.mockResolvedValue({ ok: true, data: ENC_DOS })
    const u = userEvent.setup()
    render(<ConteoAparato />)
    await u.click(await screen.findByRole('button', { name: 'Pendientes del jefe (3)' }))
    await u.click(await screen.findByTestId('pendiente-recetas'))
    await u.click(await screen.findByRole('button', { name: 'Salir' }))
    expect(await screen.findByTestId('pendiente-ubicacion')).toBeTruthy()
    await u.click(screen.getByRole('button', { name: 'Volver al inicio' }))
    expect(await screen.findByRole('button', { name: 'Pendientes del jefe (3)' })).toBeTruthy()
    expect(screen.queryByTestId('pendientes-jefe')).toBeNull()
  })

  it('aparato con dos áreas: una entrada por área con algo, con el nombre del área', async () => {
    localStorage.setItem('inv.aparato.credencial.v1', JSON.stringify({ ...VIEJA, areas: ['barra', 'cocina'] }))
    RC.recetasAbrir.mockImplementation(async (_c: string, a: string) => ({ ok: true, data: a === 'cocina' ? { ...REC, area: 'cocina', faltan: 4 } : { ...REC, activa: false } }))
    render(<ConteoAparato />)
    expect(await screen.findByRole('button', { name: 'Pendientes del jefe de Cocina (4)' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Pendientes del jefe de Barra/ })).toBeNull()
  })

  it('la nota «Primero las recetas…» sale solo si recetas está visible', async () => {
    E.encuestaAbrir.mockResolvedValue({ ok: true, data: ENC_DOS })
    const u = userEvent.setup()
    render(<ConteoAparato />)
    await u.click(await screen.findByRole('button', { name: 'Pendientes del jefe (2)' }))
    await screen.findByTestId('pendiente-ubicacion')
    expect(screen.queryByTestId('pendientes-nota')).toBeNull()
    cleanup()
    RC.recetasAbrir.mockResolvedValue({ ok: true, data: REC })
    render(<ConteoAparato />)
    await u.click(await screen.findByRole('button', { name: 'Pendientes del jefe (3)' }))
    expect((await screen.findByTestId('pendientes-nota')).textContent).toMatch(/^Primero las recetas/)
  })

  it('sin señal al abrir la pantalla: «Sin señal, probá de nuevo» (nunca «No quedan pendientes») y «Probar de nuevo» recarga', async () => {
    E.encuestaAbrir.mockResolvedValueOnce({ ok: true, data: ENC_DOS })
      .mockResolvedValueOnce({ ok: false, code: 'red', error: 'sin red' })
    const u = userEvent.setup()
    render(<ConteoAparato />)
    await u.click(await screen.findByRole('button', { name: 'Pendientes del jefe (2)' }))
    expect(await screen.findByText('Sin señal, probá de nuevo.')).toBeTruthy()
    expect(screen.queryByText(/No quedan pendientes/)).toBeNull()
    E.encuestaAbrir.mockResolvedValue({ ok: true, data: ENC_DOS })
    await u.click(screen.getByTestId('pendientes-reintentar'))
    expect(await screen.findByTestId('pendiente-ubicacion')).toBeTruthy()
    expect(screen.queryByText('Sin señal, probá de nuevo.')).toBeNull()
  })

  it('si la lectura se cae (promesa rechazada) tampoco dice «No quedan pendientes»', async () => {
    RC.recetasAbrir.mockResolvedValueOnce({ ok: true, data: REC }).mockRejectedValueOnce(new Error('offline'))
    const u = userEvent.setup()
    render(<ConteoAparato />)
    await u.click(await screen.findByRole('button', { name: 'Pendientes del jefe (1)' }))
    expect(await screen.findByText('Sin señal, probá de nuevo.')).toBeTruthy()
    expect(screen.queryByText(/No quedan pendientes/)).toBeNull()
  })
})

describe('ConteoAparato · «Recetas por revisar» (Recetario PR 4) dentro de «Pendientes del jefe»', () => {
  const FICHA = { id: 'r1', nombre: 'Plato ficticio', tipo: 'plato', area: 'cocina', ventaPct: 4, estado: 'por_revisar', fuenteVersion: 'v1',
    lineas: [], rinde: null, pasos: [], cuidado: [], pasosOcultos: 0, alergenosPorConfirmar: true, huecos: [], afuera: [], respuestas: [], revision: null }
  beforeEach(() => {
    localStorage.setItem('inv.aparato.credencial.v1', JSON.stringify(VIEJA)); localStorage.removeItem(CLAVE_COLA)
    window.history.replaceState(null, '', '/conteo/')
  })
  const CON_JEFE = { local: 'local-ficticio', area: 'barra', jefes: [{ id: 'e1', nombre: 'Ana P.' }], fichas: null, resumen: null, insumos: [], preparaciones: [] }
  it('con un jefe: cuenta sus fichas, va primero y abre la pantalla de revisar', async () => {
    localStorage.setItem('inv.aparato.credencial.v1', JSON.stringify(VIEJA))
    RJ.jefeFichas.mockImplementation(async (_l: unknown, _a: unknown, emp: string | null) => ({ ok: true,
      data: emp ? { ...CON_JEFE, fichas: [FICHA, { ...FICHA, id: 'r2', nombre: 'Otro ficticio' }], resumen: { fichas: 2, publicadas: 0, enviadas: 0, faltaPct: 8 } } : CON_JEFE }))
    const u = userEvent.setup()
    render(<ConteoAparato propia />)
    await u.click(await screen.findByRole('button', { name: 'Pendientes del jefe (2)' }))
    await u.click(await screen.findByRole('button', { name: 'Recetas por revisar (2)' }))
    expect(await screen.findByTestId('rj-lista')).toBeTruthy()
    expect(screen.getAllByTestId('rj-fila')).toHaveLength(2)
  })
  it('con varios jefes: la entrada aparece sin número (no se reciben recetas hasta elegir quién revisa)', async () => {
    localStorage.setItem('inv.aparato.credencial.v1', JSON.stringify(VIEJA))
    RJ.jefeFichas.mockResolvedValue({ ok: true, data: { ...CON_JEFE, jefes: [{ id: 'e1', nombre: 'Ana P.' }, { id: 'e2', nombre: 'Beto R.' }] } })
    const u = userEvent.setup()
    render(<ConteoAparato propia />)
    await u.click(await screen.findByRole('button', { name: 'Pendientes del jefe' }))
    expect(await screen.findByRole('button', { name: 'Recetas por revisar' })).toBeTruthy()
    expect(RJ.jefeFichas.mock.calls.every(c => c[2] === null)).toBe(true)
  })
  // ── sin señal y revocación (verificación de 433402ed, hallazgos 6 y 8) ──
  const BIEN = async (_l: unknown, _a: unknown, emp: string | null) => ({ ok: true,
    data: emp ? { ...CON_JEFE, fichas: [FICHA, { ...FICHA, id: 'r2', nombre: 'Otro ficticio' }], resumen: { fichas: 2, publicadas: 0, enviadas: 0, faltaPct: 8 } } : CON_JEFE })
  const RED = { ok: false, code: 'red', error: 'Sin señal.', red: true }
  const abrirYCorregir = async () => {
    RJ.jefeFichas.mockImplementation(BIEN)
    const u = userEvent.setup()
    render(<ConteoAparato propia />)
    await u.click(await screen.findByRole('button', { name: 'Pendientes del jefe (2)' }))
    await u.click(await screen.findByRole('button', { name: 'Recetas por revisar (2)' }))
    await u.click((await screen.findAllByTestId('rj-fila'))[0])
    await u.click(await screen.findByTestId('rj-agregar'))
    await u.click(await screen.findByRole('button', { name: 'Cerrar' }))
    return u
  }
  it('sin señal, desde el inicio se llega a las recetas guardadas', async () => {
    await abrirYCorregir(); cleanup()
    RJ.jefeFichas.mockResolvedValue(RED); RC.recetasAbrir.mockResolvedValue(RED); E.encuestaAbrir.mockResolvedValue(RED); H.aparatoCatalogo.mockResolvedValue(RED)
    const u = userEvent.setup()
    render(<ConteoAparato propia />)
    await u.click(await screen.findByRole('button', { name: 'Pendientes del jefe (2)' }))
    await u.click(await screen.findByRole('button', { name: 'Recetas por revisar (2)' }))
    expect(await screen.findByText(/es la lista guardada/)).toBeTruthy()
    expect(screen.getAllByTestId('rj-fila')).toHaveLength(2)
  })
  it('sin señal y sin nada guardado, la entrada no aparece', async () => {
    RJ.jefeFichas.mockResolvedValue(RED)
    render(<ConteoAparato propia />)
    await waitFor(() => expect(RJ.jefeFichas).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: /Pendientes del jefe/ })).toBeNull()
  })
  it('al revocar el aparato (lo dice el catálogo) se borran las recetas guardadas y se nombra lo que quedó sin enviar', async () => {
    const u = await abrirYCorregir()
    // «No lo hacemos más» sin señal: queda sin enviar
    RJ.jefeFichas.mockResolvedValue(RED)
    await u.click(screen.getByRole('button', { name: 'No lo hacemos más' })); await u.click(screen.getByRole('button', { name: 'Sí, no lo hacemos más' }))
    await screen.findByText(/quedó guardado en esta tablet/)
    cleanup()
    localStorage.setItem('rec.jefe.rev:sesion:usuario-1:local-ficticio:barra:r9', '{}')
    H.aparatoCatalogo.mockResolvedValue({ ok: false, code: '42501', error: 'Este aparato no está habilitado: avisá al gerente.' })
    render(<ConteoAparato propia />)
    expect(await screen.findByText(/Quedaron sin enviar: Otro ficticio\./)).toBeTruthy()
    // lo de la tablet se fue; lo de un usuario con sesión en el mismo navegador no es de la tablet
    expect(Object.keys(localStorage).filter(k => k.startsWith('rec.jefe.'))).toEqual(['rec.jefe.rev:sesion:usuario-1:local-ficticio:barra:r9'])
  })
})

describe('ConteoAparato · Preguntas de gerencia (Recetario PR 8)', () => {
  beforeEach(() => { localStorage.setItem('inv.aparato.credencial.v1', JSON.stringify(VIEJA)); localStorage.removeItem(CLAVE_COLA) })
  const conPreguntas = (n: number) => PG.jefePreguntas.mockImplementation(async (_l: unknown, _a: string, emp: string | null) => ({ ok: true, data: emp
    ? { jefes: [], productos: [{ id: 'p1', nombre: 'Producto P1' }], preguntas: Array.from({ length: n }, (_, i) => ({ id: `q${i}`, tipo: 'con_que_producto', ingrediente: 'Producto', producto: null })) }
    : { jefes: [{ id: 'e1', nombre: 'Ana P.' }, { id: 'e2', nombre: 'Beto R.' }], productos: [], preguntas: null } }))

  it('la tablet sin permiso en la base, o sin preguntas: no aparece nada nuevo ni se da por falla', async () => {
    render(<ConteoAparato />)
    await waitFor(() => expect(PG.jefePreguntas).toHaveBeenCalled())
    await screen.findByText('¿Quién cuenta?')
    expect(screen.queryByTestId('botones-pendientes')).toBeNull()
    cleanup(); conPreguntas(0)
    render(<ConteoAparato />)
    await waitFor(() => expect(PG.jefePreguntas).toHaveBeenCalledWith({ credencial: VIEJA.credencial }, 'barra', 'e1'))
    await screen.findByText('¿Quién cuenta?')
    expect(screen.queryByTestId('botones-pendientes')).toBeNull()
  })
  it('sin permiso y con otra lista pendiente: «Pendientes del jefe» abre sin aviso de falla', async () => {
    E.encuestaAbrir.mockResolvedValue({ ok: true, data: ENC_DOS })
    const u = userEvent.setup()
    render(<ConteoAparato />)
    await u.click(await screen.findByRole('button', { name: 'Pendientes del jefe (2)' }))
    await screen.findByTestId('pendiente-ubicacion')
    expect(screen.queryByText(/no cargó/)).toBeNull()
    expect(screen.queryByTestId('pendiente-preguntas')).toBeNull()
  })
  it('con preguntas: suman a la entrada, y se elige quién contesta', async () => {
    conPreguntas(2)
    const u = userEvent.setup()
    render(<ConteoAparato />)
    await u.click(await screen.findByRole('button', { name: 'Pendientes del jefe (2)' }))
    await u.click(await screen.findByRole('button', { name: 'Preguntas de gerencia (2)' }))
    await u.click(await screen.findByRole('button', { name: 'Beto R.' }))
    expect(await screen.findByTestId('pg-pregunta')).toBeTruthy()
    expect(PG.jefePreguntas).toHaveBeenLastCalledWith({ credencial: VIEJA.credencial }, 'barra', 'e2')
  })
})
