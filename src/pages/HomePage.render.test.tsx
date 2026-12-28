// @vitest-environment happy-dom
//
// Rediseño B4, en el DOM: frase, 3 números, «Para hacer hoy» y el estado «todo en orden».
// La base está simulada (solo lecturas); los datos son ficticios.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, waitFor, within, fireEvent } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'

let role = 'owner'
let perfilId = 'p1'
// Compras P1 (2-dic): estas pruebas cubren los avisos de stock tal como vuelven cuando «📊 Stock» salga de pausa.
// Con Stock en pausa (lo de hoy), lo cubre `shared/layout/pendientes.pausa.test.ts`.
const pausa = vi.hoisted(() => ({ stock: false }))
// 307: conteos sin cerrar por el jefe del área
const conteos = vi.hoisted(() => ({ lista: [] as unknown[], falla: false }))
const PEDIR = vi.hoisted(() => ({ pedidosDeHoy: vi.fn(async (): Promise<unknown> => []), pedidosDeHoyGuardados: () => null }))
vi.mock('../shared/api/invQuePedir', () => PEDIR)   // 310
vi.mock('../shared/api/invCierre', () => ({ cierresPendientes: async () => { if (conteos.falla) throw new Error('sin conexión'); return conteos.lista } }))
vi.mock('../shared/pantallasPausa', async (orig) => {
  const real = await orig<typeof import('../shared/pantallasPausa')>()
  return { ...real, get STOCK_EN_PAUSA() { return pausa.stock } }
})
// Mig 274: la tarjeta de facturas sueltas tiene su propia prueba (FacturasSueltasInicio.render.test.tsx); acá no lee la base.
// E5: avisan «nada»; una tarjeta que nunca avisa deja el Inicio en «Revisando el día…» (HomePage.orden.test.tsx).
vi.mock('./FacturasSueltasInicio', async () => ({ FacturasSueltasInicio: (await import('./tarjetaDePrueba')).TarjetaSinNada }))
vi.mock('./RecetasParaPublicarInicio', async () => ({ RecetasParaPublicarInicio: (await import('./tarjetaDePrueba')).TarjetaSinNada }))   // Recetario PR 5: su propia prueba
vi.mock('../shared/hooks/useAuth', () => ({
  useAuth: () => ({
    profile: { id: perfilId, role, is_active: true, full_name: 'Persona Ficticia' },
    signOut: vi.fn(),
  }),
}))

// Respuestas por tabla: { data, count, error }. Cualquier cadena de filtros devuelve lo mismo.
let tablas: Record<string, { data?: unknown; count?: number; error?: unknown }> = {}
const lecturas: string[] = []   // tablas que se pidieron a `supabase.from`
const rpcs: Array<[string, Record<string, unknown>]> = []
let rpcFalla = false
let baseCaida = false   // `supabase.from` explota: `fetchHomeStatus` falla entero
vi.mock('../shared/api/supabase', () => {
  const cadena = (t: string): unknown => {
    const r = tablas[t]?.error
      ? { data: null, count: null, error: tablas[t].error }
      : { data: tablas[t]?.data ?? null, count: tablas[t]?.count ?? 0, error: null }
    const p: Record<string, unknown> = {
      then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(r).then(ok, ko),
    }
    return new Proxy(p, { get: (o, k) => (k in o ? o[k as string] : () => cadena(t)) })
  }
  return { supabase: {
    from: (t: string) => {
      if (baseCaida) throw new Error('sin conexión')
      lecturas.push(t)
      return cadena(t)
    },
    // mig 220: «Visto» en la base. `rpcFalla` simula que la base no responde.
    rpc: (fn: string, args: Record<string, unknown>) => {
      rpcs.push([fn, args])
      return Promise.resolve(rpcFalla ? { data: null, error: { message: 'sin conexión' } } : { data: args.p_hasta, error: null })
    },
  } }
})

let alertaDias: string[] = []
let cierresFalla = false
let jornadasFalla = false
let cierresLecturas = 0
let cierresEnEspera: Promise<void> | null = null   // la alerta tarda hasta que se resuelva
vi.mock('../shared/api/cash', () => ({
  getCierresDia: async () => {
    cierresLecturas++
    if (cierresEnEspera) await cierresEnEspera
    if (cierresFalla) throw new Error('sin conexión')
    return []
  },
  getAllCashMovements: async () => [],
  getCashSessions: async () => alertaDias.map((f, i) => ({ id: `s${i}`, status: 'open', session_date: f, cajero_name: null })),
}))
vi.mock('../shared/api/jornadasConVentas', () => ({
  getJornadasConVentas: async () => { if (jornadasFalla) throw new Error('sin conexión'); return [] },
}))

let clubFalla = false
let clubExcepciones = 0
let clubAlertas: unknown[] = []
let clubAlertasFalla = false
let clubAlertasLecturas = 0
let clubAlertasLocalPedido: unknown = 'sin llamar'
let clubLocalActual: string | null = null
vi.mock('../shared/api/club', () => ({
  asegurarLocalParaRol: async () => {},   // 170: el manager lee solo un local suyo
  getExcepcionesAbiertas: async () => { if (clubFalla) throw new Error('sin conexión'); return clubExcepciones },
  getAlertasInicio: async (local?: string | null) => {
    clubAlertasLecturas++; clubAlertasLocalPedido = local
    if (clubAlertasFalla) throw new Error('sin conexión'); return clubAlertas
  },
  localActual: () => clubLocalActual,
  getCumpleProximos: async () => ({ activo: false, socios: [] }),   // mig 173: su propia prueba (cumple.test.tsx)
  getCumplesEnviados: async () => [],
}))

// Ventas: del PoS (16-nov). `ventasFalla` simula que la lectura del PoS se cae; `ventasPorDia` son
// los días que devuelve (DiaData ficticios).
let ventasFalla = false
let ventasPorDia: Record<string, unknown> = {}
let ventasRangos: Array<[string, string]> = []
vi.mock('../modules/ventas/ventasFuente', () => ({
  restarDias: (f: string, n: number) => {
    const [y, m, d] = f.split('-').map(Number)
    return new Date(Date.UTC(y, m - 1, d - n)).toISOString().slice(0, 10)
  },
  ventasDelRango: async (desde: string, hasta: string) => {
    ventasRangos.push([desde, hasta])
    if (ventasFalla) throw new Error('sin conexión')
    return { dias: Object.fromEntries(Object.entries(ventasPorDia).filter(([f]) => f >= desde && f <= hasta)), pm: {} }
  },
}))

import HomePage from './HomePage'
import { fi } from '../shared/utils'
import { olvidarAlertaInicio } from './alertaInicio'

// E5: las tarjetas secundarias son filas; con contenido, se abren al tocarlas.
const filaDe = (titulo: string) => screen.getByText(titulo, { selector: '.inicio-fila-titulo' }).closest('.inicio-fila') as HTMLElement
const abrirFila = (titulo: string) => {
  const b = screen.queryByText(titulo, { selector: '.inicio-fila-titulo' })?.closest('button')
  if (b?.getAttribute('aria-expanded') === 'false') fireEvent.click(b)
}

function montar() {
  return render(<MemoryRouter><HomePage /></MemoryRouter>)
}

// 16-nov: estas pruebas dependían del día real. Los lunes el Inicio suma «Semana» y «Todo en orden» no sale, y CI (en UTC)
// cae en lunes desde el domingo 18:00 CR. Se fija la fecha a un martes a media tarde CR; solo Date, así los timers
// reales de waitFor siguen andando.
afterEach(() => { vi.useRealTimers() })
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-17T21:00:00Z'))   // martes 17-nov 15:00 CR

  cleanup()
  role = 'owner'
  perfilId = 'p1'
  conteos.lista = []; conteos.falla = false
  rpcs.length = 0
  rpcFalla = false
  tablas = { sops: { count: 7 } }
  ventasFalla = false
  ventasPorDia = {}
  ventasRangos = []
  alertaDias = []
  cierresFalla = false
  jornadasFalla = false
  baseCaida = false
  pausa.stock = false
  lecturas.length = 0
  cierresLecturas = 0
  cierresEnEspera = null
  clubFalla = false
  clubExcepciones = 0
  clubAlertas = []
  clubAlertasFalla = false
  clubAlertasLecturas = 0
  clubAlertasLocalPedido = 'sin llamar'
  clubLocalActual = null
  olvidarAlertaInicio()
  sessionStorage.clear()
  localStorage.clear()
})

describe('Inicio · qué pedir hoy (310)', () => {
  beforeEach(() => { PEDIR.pedidosDeHoy.mockReset(); PEDIR.pedidosDeHoy.mockResolvedValue([]) })
  const HOY = [{ local: 'l-1', nombreLocal: 'Local 1', hoy: '2026-11-17', proveedores: [{ id: 's1', nombre: 'Prov uno' }, { id: 's2', nombre: 'Prov dos' }] }]
  const clave = 'inv.quepedir.copiado.v1:p1:l-1:s1'
  const copiar = (hoy = '2026-11-17') => localStorage.setItem(clave, JSON.stringify({ hoy, en: Date.parse(`${hoy}T16:15:00Z`), mandado: null }))
  it.each(['owner', 'manager', 'contador'])('%s: lo copiado no desaparece: pregunta si se mandó; con un toque se da por hecho', async rol => {
    role = rol; PEDIR.pedidosDeHoy.mockResolvedValueOnce(HOY); copiar(); montar()
    expect(await screen.findByText('Pedir a 1 proveedor')).toBeTruthy()
    expect(screen.getByText('Pedido de Prov uno: copiado a las 10:15 · ¿lo mandaste?').closest('button')!.textContent).toContain('Se ve solo en este teléfono')
    fireEvent.click(screen.getByRole('button', { name: 'Sí, lo mandé' }))
    expect(screen.queryByText(/¿lo mandaste\?/)).toBeNull()
    expect(screen.getByText('Pedir a 1 proveedor').closest('button')!.textContent).toContain('Prov dos · 1 dado por mandado en este teléfono')
  })
  it('«No, volver a pedir» lo devuelve a los que faltan', async () => {
    PEDIR.pedidosDeHoy.mockResolvedValueOnce(HOY); copiar(); montar()
    fireEvent.click(await screen.findByRole('button', { name: 'No, volver a pedir' }))
    expect(screen.getByText('Pedir a 2 proveedores')).toBeTruthy(); expect(localStorage.getItem(clave)).toBeNull()
  })
  it('lo copiado ayer no cuenta hoy', async () => {
    PEDIR.pedidosDeHoy.mockResolvedValueOnce(HOY); copiar('2026-11-16'); montar()
    expect(await screen.findByText('Pedir a 2 proveedores')).toBeTruthy(); expect(screen.queryByText(/¿lo mandaste/)).toBeNull()
  })
  it('abierto de un día para el otro: al volver a la app relee, y lo de ayer no se muestra mientras tanto', async () => {
    role = 'contador'; PEDIR.pedidosDeHoy.mockResolvedValueOnce(HOY); montar(); await screen.findByText('Pedir a 2 proveedores')
    let llega: (x: unknown) => void = () => {}
    PEDIR.pedidosDeHoy.mockImplementationOnce(() => new Promise(r => { llega = r }))
    vi.setSystemTime(new Date('2026-11-18T14:00:00Z')); fireEvent(document, new Event('visibilitychange'))
    await waitFor(() => expect(screen.queryByText('Pedir a 2 proveedores')).toBeNull())
    await waitFor(() => expect(PEDIR.pedidosDeHoy).toHaveBeenCalledTimes(2))
    llega([{ ...HOY[0], hoy: '2026-11-18', proveedores: [HOY[0].proveedores[0]] }])
    expect(await screen.findByText('Pedir a 1 proveedor')).toBeTruthy()
  })
  it('mientras no se leyó no dice «Todo en orden»; si falla, lo dice', async () => {
    let falla = () => {}
    PEDIR.pedidosDeHoy.mockImplementationOnce(() => new Promise((_, ko) => { falla = () => ko(new Error('sin señal')) }))
    role = 'contador'   // sin otras lecturas pesadas detrás en la fila: lo único que falta es esta
    montar()
    await waitFor(() => expect(PEDIR.pedidosDeHoy).toHaveBeenCalled()); await new Promise(r => setTimeout(r, 400))
    expect(screen.queryByText('Todo en orden.')).toBeNull(); expect(screen.getByText('Revisando el día…')).toBeTruthy()
    falla()
    expect(await screen.findByText('No se pudo comprobar a quién toca pedirle hoy.')).toBeTruthy()
  })
  it('un rol sin gestión no lo pide', async () => {
    role = 'barman'; PEDIR.pedidosDeHoy.mockClear(); montar()
    await new Promise(r => setTimeout(r, 50)); expect(PEDIR.pedidosDeHoy).not.toHaveBeenCalled()
  })
})

describe('Inicio (B4)', () => {
  it('owner sin pendientes: «Todo en orden.», Daruma y los 3 números', async () => {
    montar()
    await waitFor(() => expect(screen.getByText('Todo en orden.')).toBeTruthy())
    expect(screen.getByText('Todo en orden')).toBeTruthy()
    for (const t of ['Venta de hoy', 'Propinas del día', 'Caja de hoy']) expect(screen.getByText(t)).toBeTruthy()
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('owner con movimientos por revisar y un turno viejo: lista con píldoras, lo malo primero', async () => {
    tablas.cash_movements = { data: [], count: 3 }
    alertaDias = ['2026-01-05']
    montar()
    await waitFor(() => expect(screen.getByText('Hay 2 cosas para resolver hoy.')).toBeTruthy())
    const items = within(screen.getByRole('list')).getAllByRole('button')
    expect(items.map(b => b.textContent)).toEqual([
      expect.stringContaining('1 turno abierto'),
      expect.stringContaining('3 por revisar'),
    ])
    expect(screen.queryByText('Todo en orden')).toBeNull()
  })

  it('contador: no carga la alerta de cierres (como en Caja) y ve igual sus pendientes', async () => {
    role = 'contador'
    tablas.cash_movements = { data: [], count: 2 }
    alertaDias = ['2026-01-05']
    montar()
    await waitFor(() => expect(screen.getByText('Hay una cosa para resolver hoy.')).toBeTruthy())
    expect(screen.getByText('2 por revisar')).toBeTruthy()
    expect(screen.queryByText(/turno abierto/)).toBeNull()
  })

  it('roles de operación: solo la grilla, sin frase ni números', async () => {
    role = 'barman'
    montar()
    expect(screen.getByText('Tus módulos')).toBeTruthy()
    expect(screen.queryByText('Para hacer hoy')).toBeNull()
    expect(screen.queryByText('Venta de hoy')).toBeNull()
    expect(screen.getByText('Mi Rendimiento')).toBeTruthy()
  })
})

// B5: cada falla de lectura se ve en pantalla; nunca «Todo en orden» ni el Daruma.
describe('Inicio · etiqueta «provisorio» en los pendientes de stock (P4, 27-nov)', () => {
  const nota = () => screen.queryByRole('note', { name: 'Provisorio · no usar para decidir' })

  it('con «sin stock» y «stock bajo» en «Para hacer hoy»: una etiqueta debajo de la lista, los pendientes siguen', async () => {
    tablas.ingredients = { data: [{ current_stock: 0, min_stock: 1 }, { current_stock: 1, min_stock: 2 }] }
    montar()
    await waitFor(() => expect(screen.getByText('1 sin stock')).toBeTruthy())
    expect(screen.getByText('1 stock bajo')).toBeTruthy()
    const n = nota()
    expect(n).toBeTruthy()
    expect(within(n!).getByText('Los números de stock se rehacen desde cero con las facturas electrónicas y los conteos.')).toBeTruthy()
    expect(screen.getByRole('list').nextElementSibling).toBe(n)
  })

  it('solo «stock bajo» también la lleva', async () => {
    tablas.ingredients = { data: [{ current_stock: 1, min_stock: 2 }] }
    montar()
    await waitFor(() => expect(screen.getByText('1 stock bajo')).toBeTruthy())
    expect(nota()).toBeTruthy()
  })

  it('sin pendientes de stock (otros sí): no hay etiqueta', async () => {
    tablas.cash_movements = { data: [], count: 3 }
    montar()
    await waitFor(() => expect(screen.getByText('3 por revisar')).toBeTruthy())
    expect(nota()).toBeNull()
  })
})

describe('Inicio (B5) · si una lectura falla', () => {
  const FRASE = 'No se pudo comprobar todo — revisá Caja.'
  const sinOrden = () => {
    expect(screen.queryByText('Todo en orden')).toBeNull()
    expect(screen.queryByText('Todo en orden.')).toBeNull()
    expect(document.querySelector('.inicio-en-orden')).toBeNull()
  }
  const avisoACaja = () => {
    const boton = screen.getByText('sin comprobar', { selector: '.inicio-pendiente .pildora' }).closest('button')
    expect(boton?.textContent).toContain('Revisar Caja')
  }

  it.each([
    ['tip_sessions'], ['cash_sessions'], ['cash_movements'], ['sops'], ['ingredients'],
    ['ventas del PoS'], ['ventas_metas'],
  ])('falla la lectura de %s: frase de error y «sin comprobar»', async (tabla) => {
    if (tabla === 'ventas del PoS') ventasFalla = true
    else tablas[tabla] = { error: { message: 'falló' } }
    montar()
    await waitFor(() => expect(screen.getByText(FRASE)).toBeTruthy())
    avisoACaja()
    sinOrden()
  })

  it('procedimientos que no se pudieron leer no salen como «sin contenido»', async () => {
    tablas.sops = { error: { message: 'falló' } }
    montar()
    await waitFor(() => expect(screen.getByText(FRASE)).toBeTruthy())
    expect(screen.queryByText('sin contenido')).toBeNull()
  })

  it('la venta del día que no se pudo leer muestra «—» y la píldora, no «Sin datos hoy»', async () => {
    ventasFalla = true
    montar()
    await waitFor(() => expect(screen.getByText(FRASE)).toBeTruthy())
    expect(screen.queryByText('Sin datos hoy')).toBeNull()
    expect(screen.getAllByText('sin comprobar', { selector: '.inicio-cifra-sub .pildora' })).toHaveLength(1)
  })

  it('falla la alerta de cierres (cierres del día)', async () => {
    cierresFalla = true
    montar()
    await waitFor(() => expect(screen.getByText(FRASE)).toBeTruthy())
    avisoACaja()
    sinOrden()
  })

  it('falla la lectura de jornadas con ventas del PoS', async () => {
    jornadasFalla = true
    montar()
    await waitFor(() => expect(screen.getByText(FRASE)).toBeTruthy())
    sinOrden()
  })

  it('falla todo el día: «No se pudo cargar el día.», no «Revisando el día…» para siempre', async () => {
    baseCaida = true
    montar()
    await waitFor(() => expect(screen.getByText('No se pudo cargar el día.')).toBeTruthy())
    expect(screen.queryByText('Revisando el día…')).toBeNull()
    expect(screen.queryByText('Cargando…')).toBeNull()
    avisoACaja()
    sinOrden()
  })

  it('contador: una falla también le cambia la frase', async () => {
    role = 'contador'
    tablas.cash_movements = { error: { message: 'falló' } }
    montar()
    await waitFor(() => expect(screen.getByText(FRASE)).toBeTruthy())
    sinOrden()
  })
})

describe('Inicio (307) · el jefe no cerró el conteo', () => {
  it('sale en «Para hacer hoy», con el área, el local y la fecha', async () => {
    conteos.lista = [{ local: 'l', localNombre: 'Local Ficticio', area: 'cocina', fecha: '2026-11-16', que: 'sin_cerrar', reabierto: false }]
    montar()
    const b = await screen.findByRole('button', { name: /Cocina no cerró el conteo/ })
    expect(b.textContent).toMatch(/Local Ficticio, conteo del (lunes )?16 .*noviembre.*sin cerrar/i)
  })
  it('si no se pudo leer, no dice «Todo en orden»', async () => {
    conteos.falla = true
    montar()
    await waitFor(() => expect(screen.getByText(/No se pudo comprobar todo/)).toBeTruthy())
    expect(screen.queryByText('Todo en orden.')).toBeNull()
  })
})

// B5 · auditoría 197 (DECISIONES 11-nov 15:55): la alerta se lee una vez por sesión.
describe('Inicio (B5) · alerta de días sin cierre una vez por sesión', () => {
  it('la segunda visita al Inicio reusa la alerta: no la vuelve a leer', async () => {
    const { unmount } = montar()
    await waitFor(() => expect(screen.getByText('Todo en orden.')).toBeTruthy())
    expect(cierresLecturas).toBe(1)
    unmount()
    montar()
    await waitFor(() => expect(screen.getByText('Todo en orden.')).toBeTruthy())
    expect(cierresLecturas).toBe(1)
  })

  it('si la lectura falló no se guarda: la próxima visita reintenta', async () => {
    cierresFalla = true
    const { unmount } = montar()
    await waitFor(() => expect(screen.getByText('No se pudo comprobar todo — revisá Caja.')).toBeTruthy())
    unmount()
    cierresFalla = false
    montar()
    await waitFor(() => expect(screen.getByText('Todo en orden.')).toBeTruthy())
    expect(cierresLecturas).toBe(2)
  })

  it('mientras llega la alerta, los otros pendientes ya se ven (y nada de «Todo en orden»)', async () => {
    let soltar = () => {}
    cierresEnEspera = new Promise<void>(r => { soltar = r })
    tablas.cash_movements = { data: [], count: 3 }
    montar()
    await waitFor(() => expect(screen.getByText('3 por revisar')).toBeTruthy())
    expect(screen.getByText('Revisando los días sin cierre…')).toBeTruthy()
    soltar()
    await waitFor(() => expect(screen.queryByText('Revisando los días sin cierre…')).toBeNull())
    expect(screen.getByText('Hay una cosa para resolver hoy.')).toBeTruthy()
  })

  it('sin otros pendientes, no dice «Todo en orden» hasta que llega la alerta', async () => {
    let soltar = () => {}
    cierresEnEspera = new Promise<void>(r => { soltar = r })
    montar()
    await waitFor(() => expect(screen.getByText('Venta de hoy')).toBeTruthy())
    await new Promise(r => setTimeout(r, 20))
    expect(screen.getByText('Revisando el día…')).toBeTruthy()
    expect(screen.queryByText('Todo en orden')).toBeNull()
    soltar()
    await waitFor(() => expect(screen.getByText('Todo en orden.')).toBeTruthy())
  })
})

// Pase a producción (auditoría 208): la lectura de excepciones del Club también cuenta.
describe('Inicio · Club (pase a producción)', () => {
  it('owner: si falla la lectura del Club, nunca «Todo en orden»; sale «sin comprobar»', async () => {
    clubFalla = true
    montar()
    await waitFor(() => expect(screen.getByText('No se pudo comprobar todo — mirá los avisos de abajo.')).toBeTruthy())
    expect(screen.queryByText('Todo en orden.')).toBeNull()
    expect(filaDe('Club').textContent).toContain('sin comprobarReintentar')
  })
  it('owner con 0 excepciones y todo bien: «Todo en orden.»', async () => {
    montar()
    await waitFor(() => expect(screen.getByText('Todo en orden.')).toBeTruthy())
  })
  it('owner con excepciones abiertas: sale «Revisar las excepciones del Club»', async () => {
    clubExcepciones = 2
    montar()
    await waitFor(() => expect(screen.getByText('Revisar las excepciones del Club')).toBeTruthy())
    expect(screen.queryByText('Todo en orden.')).toBeNull()
  })
  it('contador: la lectura del Club no le afecta (no ve el Club)', async () => {
    role = 'contador'
    clubFalla = true
    montar()
    await waitFor(() => expect(screen.getByText('Todo en orden.')).toBeTruthy())
  })
})

// 164 (SPEC-club-v2 ítem 10, B6): «Club · Para revisar hoy». Datos ficticios.
function Destino() {
  const l = useLocation()
  return <p>destino {l.pathname}{l.search}</p>
}
function montarConRutas() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/club" element={<Destino />} />
        <Route path="/mi-cuenta" element={<Destino />} />
      </Routes>
    </MemoryRouter>)
}
const bloque = () => { abrirFila('Club'); return screen.getByRole('region', { name: 'Para revisar hoy' }) }

describe('Inicio · Club · Para revisar hoy (164)', () => {
  it('owner con cero datos: «Nada para revisar», sin lista', async () => {
    montar()
    await waitFor(() => expect(filaDe('Club').textContent).toMatch(/^Clubnada/))
    expect(within(filaDe('Club')).queryByRole('button')).toBeNull()
  })
  it('manager ve los 4 avisos, cada uno con qué pasó, el umbral y adónde ir', async () => {
    role = 'manager'
    clubAlertas = [
      { tipo: 'ANFITRION_24H', ref: 'a1', cantidad: 7, umbral: 5, fecha: '2001-03-01T12:00:00Z',
        detalle: { miembro_id: 'm-1', miembro: 'Anfitrion Ficticio', tipo_miembro: 'referente' } },
      { tipo: 'MISMO_USUARIO', ref: 'b1', cantidad: 3, umbral: 2, fecha: '2001-03-01T12:00:00Z',
        detalle: { miembro_id: 'm-2', miembro: 'Socio Ficticio', que: 'socio', usuario: 'Cajero Ficticio', dias: 3 } },
      { tipo: 'VISITAS_SIN_FACTURA', ref: 'c1', cantidad: 2, umbral: 0, fecha: '2001-03-01T12:00:00Z', detalle: {} },
      { tipo: 'CANJE_SIN_CODIGO', ref: 'd1', cantidad: 1, umbral: 0, fecha: '2001-03-01T12:00:00Z', detalle: { dias: 30 } },
    ]
    montar()
    await waitFor(() => expect(within(bloque()).getAllByRole('listitem')).toHaveLength(4))
    const b = within(bloque())
    expect(b.getByText('Anfitrion Ficticio sumó 7 visitas con cupón o tarjeta en 24 horas')).toBeTruthy()
    expect(b.getByText(/el aviso salta con más de 5/)).toBeTruthy()
    expect(b.getByText('Cajero Ficticio registró al socio Socio Ficticio 3 veces en 3 días')).toBeTruthy()
    expect(b.getByText('2 visitas de socio sin factura (ayer y hoy)')).toBeTruthy()
    expect(b.getByText('1 canje sin código sin resolver')).toBeTruthy()
    expect(b.getByText('7 en 24 h')).toBeTruthy()
  })
  it('tocar un aviso lleva a la pantalla donde se revisa (ficha del anfitrión; Excepciones filtradas)', async () => {
    clubAlertas = [
      { tipo: 'ANFITRION_24H', ref: 'a1', cantidad: 6, umbral: 5, fecha: '2001-03-01T12:00:00Z',
        detalle: { miembro_id: 'm-1', miembro: 'Anfitrion Ficticio', tipo_miembro: 'equipo' } },
    ]
    montarConRutas()
    await waitFor(() => expect(screen.getByText(/Anfitrion Ficticio \(equipo\) sumó 6 visitas/)).toBeTruthy())
    screen.getByText(/Anfitrion Ficticio \(equipo\) sumó 6 visitas/).closest('button')!.click()
    await waitFor(() => expect(screen.getByText('destino /club?vista=miembros&miembro=m-1')).toBeTruthy())
  })
  it('canjes sin código → Excepciones con el tipo elegido', async () => {
    clubAlertas = [{ tipo: 'CANJE_SIN_CODIGO', ref: 'd1', cantidad: 2, umbral: 0, fecha: '2001-03-01T12:00:00Z', detalle: {} }]
    montarConRutas()
    await waitFor(() => expect(screen.getByText('2 canjes sin código sin resolver')).toBeTruthy())
    screen.getByText('2 canjes sin código sin resolver').closest('button')!.click()
    await waitFor(() => expect(screen.getByText('destino /club?vista=excepciones&tipo=CANJE_SIN_CODIGO')).toBeTruthy())
  })
  it('si falla la lectura: «sin comprobar», nunca «Nada para revisar»', async () => {
    clubAlertasFalla = true
    montar()
    await waitFor(() => expect(filaDe('Club').textContent).toContain('sin comprobarReintentar'))
    expect(screen.queryByText('Nada para revisar en el Club (ayer y hoy).')).toBeNull()
  })
  it('contador, cajero y salonero: no ven el bloque ni lo leen', async () => {
    for (const r of ['contador', 'cajero', 'salonero']) {
      cleanup(); sessionStorage.clear(); role = r; clubAlertasLecturas = 0
      montar()
      await new Promise(res => setTimeout(res, 20))
      expect(screen.queryByRole('region', { name: 'Para revisar hoy' })).toBeNull()
      expect(clubAlertasLecturas).toBe(0)
    }
  })
})

// Verificador #183: varios locales y el canje sin código que no sale dos veces.
describe('Inicio · Club · Para revisar hoy · locales y duplicados (164)', () => {
  const canje = (cantidad: number, local: string) => ({ tipo: 'CANJE_SIN_CODIGO', ref: `d:${local}`, cantidad, umbral: 0,
    fecha: '2001-03-01T12:00:00Z', detalle: { local, local_nombre: `Local ${local}`, multilocal: false } })
  it('pide las alertas SIN local (todos los encendidos que ve), no el elegido en el aparato', async () => {
    clubLocalActual = 'local-a'
    montar()
    await waitFor(() => expect(screen.getByText('Nada para revisar en el Club (ayer y hoy).')).toBeTruthy())
    expect(clubAlertasLocalPedido).toBeNull()
  })
  it('dos locales: cada aviso dice su local', async () => {
    clubAlertas = [{ tipo: 'VISITAS_SIN_FACTURA', ref: 'c:b', cantidad: 1, umbral: 0, fecha: '2001-03-01T12:00:00Z',
      detalle: { local: 'local-b', local_nombre: 'Local Bee', multilocal: true } }]
    montar()
    await waitFor(() => expect(screen.getByText('Local Bee · 1 visita de socio sin factura (ayer y hoy)')).toBeTruthy())
  })
  it('el canje sin código del bloque no se cuenta otra vez en «Revisar las excepciones del Club»', async () => {
    clubExcepciones = 1
    clubAlertas = [canje(1, 'local-a')]
    montar()
    await waitFor(() => expect(screen.getByText('1 canje sin código sin resolver')).toBeTruthy())
    await waitFor(() => expect(screen.getByText('Sin pendientes urgentes. Hay 1 tema para ver abajo.')).toBeTruthy())
    expect(screen.queryByText('Revisar las excepciones del Club')).toBeNull()
  })
  it('las demás excepciones siguen: 3 abiertas − 1 canje del bloque = «2 excepciones»', async () => {
    clubExcepciones = 3
    clubLocalActual = 'local-a'
    clubAlertas = [canje(1, 'local-a'), canje(5, 'local-b')]   // el de otro local no se descuenta
    montar()
    await waitFor(() => expect(screen.getByText('Revisar las excepciones del Club')).toBeTruthy())
    expect(screen.getByText('2 excepciones')).toBeTruthy()
  })
})

// 15-nov (validación del dueño): cada aviso de «Para hacer hoy» lleva directo a la vista donde está lo que avisa.
describe('Inicio · los avisos llevan directo a su vista (15-nov)', () => {
  function montarDestinos() {
    return render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/club" element={<Destino />} />
          <Route path="/caja" element={<Destino />} />
        </Routes>
      </MemoryRouter>)
  }
  it('«Revisar las excepciones del Club» abre Excepciones en el local con que se contaron', async () => {
    clubExcepciones = 2
    clubLocalActual = 'local-a'
    montarDestinos()
    fireEvent.click(await screen.findByText('Revisar las excepciones del Club'))
    await waitFor(() => expect(screen.getByText('destino /club?vista=excepciones&local=local-a')).toBeTruthy())
  })
  it('«Revisar los movimientos de Caja pendientes» abre Caja en «Pendientes»', async () => {
    tablas.cash_movements = { data: [], count: 3 }
    montarDestinos()
    fireEvent.click(await screen.findByText('Revisar los movimientos de Caja pendientes'))
    await waitFor(() => expect(screen.getByText('destino /caja?vista=pendientes')).toBeTruthy())
  })
})

describe('Inicio · la venta de hoy sale del PoS (16-nov)', () => {
  const diaFicticio = (total: number, pax: number) => ({
    fileName: 'pos', uploadedAt: '2026-11-17',
    saloneros: { MESERO_FICTICIO: {
      pax, total, com: 0, beb: 0, iCom: 0, iBeb: 0, iva: 0, serv: 0, promPax: 0, promPlato: 0,
      promBebida: 0, ratioCB: 0, ratioU: 0, bebPax: 0, prods: [],
    } },
  })

  it('un día sin xls ahora tiene ventas: pide HOY (CR) al PoS y muestra la neta y el pax', async () => {
    ventasPorDia = { '2026-11-17': diaFicticio(123_000, 9) }
    montar()
    await waitFor(() => expect(screen.getByText(fi(123_000))).toBeTruthy())
    expect(screen.getByText('9 PAX')).toBeTruthy()
    expect(ventasRangos).toContainEqual(['2026-11-17', '2026-11-17'])
  })

  it('la meta del mes suma el mes del PoS (1 al 30), sin el día de otro mes', async () => {
    tablas.ventas_metas = { data: { value: { restaurante: { '2026-11': 1_000_000 } } } }
    ventasPorDia = { '2026-11-01': diaFicticio(200_000, 1), '2026-11-17': diaFicticio(300_000, 1), '2026-10-31': diaFicticio(999_000, 1) }
    montar()
    await waitFor(() => expect(screen.getByText(/meta del mes 50 %/)).toBeTruthy())
    expect(ventasRangos).toContainEqual(['2026-11-01', '2026-11-30'])
  })
})

// «Cambiar mi contraseña»: el botón del encabezado del Inicio, para cualquier rol (también los que no tienen menú).
describe('Inicio · «Contraseña» (llave)', () => {
  it.each([['owner'], ['barman']])('%s: lleva a /mi-cuenta', async (r) => {
    role = r
    montarConRutas()
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar mi contraseña' }))
    await waitFor(() => expect(screen.getByText('destino /mi-cuenta')).toBeTruthy())
  })
})

// Compras P1 (#428, ronda 2): con «📊 Stock» en pausa el Inicio no lee `ingredients`, no avisa stock y una falla de
// esa tabla no da «no se pudo comprobar todo».
describe('Inicio · Stock en pausa', () => {
  it.each(['owner', 'manager', 'contador'] as const)('%s: no lee ingredients y queda «Todo en orden.» aunque esa tabla falle', async r => {
    pausa.stock = true
    role = r
    tablas.ingredients = { error: { message: 'falló' } }
    montar()
    await waitFor(() => expect(screen.getByText('Todo en orden.')).toBeTruthy())
    expect(lecturas).not.toContain('ingredients')
    expect(screen.queryByText('No se pudo comprobar todo — revisá Caja.')).toBeNull()
    expect(screen.queryByText(/sin stock|stock bajo/)).toBeNull()
  })

  it('con stock en cero: tampoco hay renglón de stock ni etiqueta provisoria', async () => {
    pausa.stock = true
    tablas.ingredients = { data: [{ current_stock: 0, min_stock: 1 }] }
    montar()
    await waitFor(() => expect(screen.getByText('Todo en orden.')).toBeTruthy())
    expect(screen.queryByText('Reponer lo que se quedó sin stock')).toBeNull()
  })
})

// Hallazgo 297: «Cambios en proveedores» (owner y contador). Datos ficticios; la fecha fija es martes 17-nov 15:00 CR.
describe('Inicio · Cambios en proveedores (hallazgo 297)', () => {
  const region = () => { abrirFila('Cambios en proveedores'); return screen.queryByRole('region', { name: /Cambios en proveedores/ }) }
  let sigId = 1
  const fila = (o: Partial<Record<string, string | number | null>>) => ({
    id: sigId++, en: '2026-11-17T15:00:00Z', proveedor: 'Proveedor Ficticio', columna: 'aliases',
    antes: '["Alias Uno"]', despues: '["Alias Uno", "Alias Dos"]', por: 'u-cajero', rol: 'cajero', ...o,
  })
  const sinTarjeta = async () => {
    await waitFor(() => expect(screen.getByText('Todo en orden.')).toBeTruthy())
    await new Promise(res => setTimeout(res, 20))
    expect(region()).toBeNull()
  }
  beforeEach(() => { localStorage.clear(); sigId = 1 })
  afterEach(() => { vi.restoreAllMocks() })

  it('owner con un cambio de alias del cajero: la tarjeta sale con qué, quién y cuándo, y abre Caja → Proveedores', async () => {
    tablas.suppliers_bitacora = { data: [fila({})] }
    tablas.profiles = { data: [{ id: 'u-cajero', full_name: 'Cajero Ficticio' }] }
    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/caja" element={<Destino />} />
        </Routes>
      </MemoryRouter>)
    await waitFor(() => expect(region()).toBeTruthy())
    const r = region()!
    expect(within(r).getByText('Cambios en proveedores · 1 cambio en 7 días')).toBeTruthy()
    expect(within(r).getByText('Sumó el alias «Alias Dos»')).toBeTruthy()
    expect(within(r).getByText('Cajero Ficticio · 17 Nov 2026 09:00')).toBeTruthy()
    expect(within(r).queryByText(/ver todos en Caja/)).toBeNull()
    within(r).getByText('Proveedor Ficticio').closest('button')!.click()
    await waitFor(() => expect(screen.getByText('destino /caja?vista=proveedores')).toBeTruthy())
  })

  it('un cambio hecho por el owner (o por sistema) no la muestra', async () => {
    tablas.suppliers_bitacora = { data: [fila({ rol: 'owner', por: 'p1' }), fila({ rol: 'sistema', por: null })] }
    montar()
    await sinTarjeta()
  })

  it('un cambio de más de 7 días o de una columna de pago no la muestra', async () => {
    tablas.suppliers_bitacora = { data: [fila({ en: '2026-11-10T14:00:00Z' }), fila({ columna: 'email' })] }
    montar()
    await sinTarjeta()
  })

  it('«Visto» la saca, la guarda en la base (mig 220) y queda sacada al volver; un cambio más nuevo la vuelve a mostrar', async () => {
    tablas.suppliers_bitacora = { data: [fila({ columna: 'name', antes: 'Nombre Viejo', despues: 'Nombre Nuevo', rol: 'manager' })] }
    montar()
    await waitFor(() => expect(region()).toBeTruthy())
    expect(within(region()!).getByText('Nombre: «Nombre Viejo» → «Nombre Nuevo»')).toBeTruthy()
    fireEvent.click(within(region()!).getByText('Visto'))
    await waitFor(() => expect(region()).toBeNull())
    expect(rpcs).toEqual([['aviso_marcar_visto', { p_aviso: 'cambios_proveedores', p_hasta: '2026-11-17T15:00:00Z' }]])

    cleanup(); montar()
    await sinTarjeta()

    cleanup()
    tablas.suppliers_bitacora = { data: [fila({ en: '2026-11-17T16:00:00Z' }), fila({ columna: 'name', rol: 'manager' })] }
    montar()
    await waitFor(() => expect(region()).toBeTruthy())
    expect(within(region()!).getByText('Cambios en proveedores · 1 cambio en 7 días')).toBeTruthy()
  })

  it('el «Visto» de otro aparato (en la base) también la saca, aunque este navegador no lo tenga', async () => {
    tablas.aviso_visto = { data: { visto_hasta: '2026-11-17T15:00:00Z' } }
    tablas.suppliers_bitacora = { data: [fila({})] }
    montar()
    await sinTarjeta()
    expect(lecturas).toContain('aviso_visto')
  })

  it('si la base del «Visto» no responde: usa el de este navegador, y «Visto» igual la saca aquí', async () => {
    tablas.aviso_visto = { error: { message: 'sin conexión' } }
    rpcFalla = true
    tablas.suppliers_bitacora = { data: [fila({})] }
    montar()
    await waitFor(() => expect(region()).toBeTruthy())
    fireEvent.click(within(region()!).getByText('Visto'))
    await waitFor(() => expect(region()).toBeNull())
    cleanup(); montar()
    await sinTarjeta()
  })

  it('la marca local es de cada usuario: el «Visto» de uno no se la saca a otro en el mismo navegador', async () => {
    tablas.suppliers_bitacora = { data: [fila({})] }
    montar()
    await waitFor(() => expect(region()).toBeTruthy())
    fireEvent.click(within(region()!).getByText('Visto'))
    await waitFor(() => expect(region()).toBeNull())
    cleanup(); perfilId = 'p2'
    montar()
    await waitFor(() => expect(region()).toBeTruthy())
  })

  it('al cambiar de usuario en la misma pestaña se relee el «Visto» (key por usuario)', async () => {
    tablas.suppliers_bitacora = { data: [fila({})] }
    localStorage.setItem('satori-proveedores-visto-p1', '2026-11-17T15:00:00Z')
    const { rerender } = render(<MemoryRouter><HomePage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('Todo en orden.')).toBeTruthy())
    await new Promise(res => setTimeout(res, 20))
    expect(region()).toBeNull()
    perfilId = 'p2'
    rerender(<MemoryRouter><HomePage /></MemoryRouter>)
    await waitFor(() => expect(region()).toBeTruthy())
  })

  it('sin almacenamiento local (navegador privado, lleno): la tarjeta sale y «Visto» la saca igual', async () => {
    // happy-dom: los métodos viven en el objeto, no en Storage.prototype
    vi.spyOn(localStorage, 'getItem').mockImplementation(() => { throw new Error('bloqueado') })
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('bloqueado') })
    tablas.suppliers_bitacora = { data: [fila({})] }
    montar()
    await waitFor(() => expect(region()).toBeTruthy())
    fireEvent.click(within(region()!).getByText('Visto'))
    await waitFor(() => expect(region()).toBeNull())
    expect(rpcs).toHaveLength(1)
  })

  it('con más de 50 cambios: «50+ cambios», los 50 más viejos sin ver y «Visto trae los siguientes»; muestra 50', async () => {
    tablas.suppliers_bitacora = { data: Array.from({ length: 51 }, (_, i) => fila({ id: 100 + i })) }
    montar()
    await waitFor(() => expect(region()).toBeTruthy())
    const r = region()!
    expect(within(r).getByText('Cambios en proveedores · 50+ cambios en 7 días')).toBeTruthy()
    expect(within(r).getByText('Se muestran los 50 más viejos sin ver · «Visto» trae los siguientes · ver todos en Caja → Proveedores')).toBeTruthy()
    expect(within(r).getAllByText('Proveedor Ficticio')).toHaveLength(50)
  })

  it('Grok 325 · con más de 50, «Visto» marca antes del primero que quedó afuera (también si empata en el borde) y relee', async () => {
    // la base los da del más viejo al más nuevo; el 50.º (índice 49) y el que quedó afuera (índice 50) tienen el mismo instante
    const en = (i: number) => new Date(Date.UTC(2026, 10, 17, 10, Math.min(i, 49))).toISOString()
    tablas.suppliers_bitacora = { data: Array.from({ length: 51 }, (_, i) => fila({ id: 100 + i, en: en(i) })) }
    montar()
    await waitFor(() => expect(region()).toBeTruthy())
    const lecturasAntes = lecturas.filter(t => t === 'suppliers_bitacora').length
    fireEvent.click(within(region()!).getByText('Visto'))
    await waitFor(() => expect(rpcs).toHaveLength(1))
    // no el más nuevo mostrado (10:49, que esconde al 51.º para siempre) sino el anterior (10:48)
    expect(rpcs[0]).toEqual(['aviso_marcar_visto', { p_aviso: 'cambios_proveedores', p_hasta: en(48) }])
    await waitFor(() => expect(lecturas.filter(t => t === 'suppliers_bitacora').length).toBe(lecturasAntes + 1))
  })

  it('contador: la ve con el rol (no puede leer el nombre de otro perfil)', async () => {
    role = 'contador'
    tablas.suppliers_bitacora = { data: [fila({})] }
    montar()
    await waitFor(() => expect(region()).toBeTruthy())
    expect(within(region()!).getByText('Cajero · 17 Nov 2026 09:00')).toBeTruthy()
  })

  it('si la lectura de la bitácora falla: «sin comprobar», nunca silencio', async () => {
    tablas.suppliers_bitacora = { error: { message: 'sin conexión' } }
    montar()
    await waitFor(() => expect(filaDe('Cambios en proveedores').textContent).toContain('sin comprobarReintentar'))
  })

  it('manager y cajero: no la ven ni leen la bitácora ni el «Visto»', async () => {
    for (const r of ['manager', 'cajero']) {
      cleanup(); sessionStorage.clear(); lecturas.length = 0; role = r
      sessionStorage.setItem('satori-landed-p1', '1')   // el cajero se queda en el Inicio (no aterriza en Caja)
      tablas.suppliers_bitacora = { data: [fila({})] }
      montar()
      await waitFor(() => expect(screen.getByText(r === 'cajero' ? 'Tus módulos' : 'Módulos')).toBeTruthy())
      await new Promise(res => setTimeout(res, 20))
      expect(region()).toBeNull()
      expect(lecturas).not.toContain('suppliers_bitacora')
      expect(lecturas).not.toContain('aviso_visto')
    }
  })
})
