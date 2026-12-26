// @vitest-environment happy-dom
//
// En vivo · durante el servicio (rediseño de usabilidad, dic-2026, PR 7): un refresco no cierra ni mueve nada; si falla o el PoS
// se cae, se avisa como en «Hoy, en vivo» y lo que se veía sigue; las secciones, los locales y las jornadas.
import type { ReactElement } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SnapshotEnVivo } from './ventasEnVivoTypes'

vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
type Pedido = { local: string; fecha?: string; ok: (s: SnapshotEnVivo) => void; mal: (e: Error) => void }
const h = vi.hoisted(() => ({ pedidos: [] as unknown[], contestar: null as null | ((l: string, f?: string) => unknown) }))
const pedidos = h.pedidos as Pedido[]
vi.mock('./ventasEnVivoDatos', async importOriginal => ({
  ...await importOriginal<typeof import('./ventasEnVivoDatos')>(),
  getSnapshotEnVivo: vi.fn((local: string, fecha?: string) => new Promise((ok, mal) => {
    h.pedidos.push({ local, fecha, ok, mal })
    const r = h.contestar?.(local, fecha)
    if (r instanceof Error) mal(r)
    else if (r) ok(r)
  })),
}))

import VentasEnVivo from './VentasEnVivo'
import ResumenHoy from './ResumenHoy'
import { TOPE_PEDIDO_MS } from './useSnapshotEnVivo'
import { pantallaDe } from './barraVentas.testutil'
import { armarSnapshot, detallarMesasAbiertas, resumirAbiertoEstimado } from './ventasEnVivoDatos'
import { fi } from './ventasUtils'
import type { MesaAbiertaRow, TicketNdfConId } from '../../shared/api/posNdf'

const HOY = '2026-11-11'
const T: TicketNdfConId = {
  id: 'h1', numero_factura: 'h1', estado: 'C', fecha_registra: `${HOY}T12:00:00-06:00`, fecha_cierra: null, cajero_login: '111',
  canal: 'salon', mesa: null, salonero_login: '026', registrado_por: 'salonero', turno: 'manana', con_servicio: true,
  servicio_crc: 0, total_crc: 45_200, valor_servido_crc: 40_000, iva_crc: 0, regalia_crc: 0, descuento_crc: 0,
  clase_ingreso: 'cobrada', pax: 2, pax_nativo: 2, pax_articulo: 2, pax_alerta: 'ok',
}
const mesa = (n: string): MesaAbiertaRow => ({
  clave: `pedido:${n}`, numero_factura: null, id_pedido: n, mesa: n, salonero_login: '026', canal: 'salon', pax: 2, pax_alerta: 'ok',
  updated_at: `${HOY}T14:00:00-06:00`, monto_estimado_crc: 18_450, pax_pedido: 2, items_valor: 3,
  detalle_productos: [{ nombre: 'ROLL FICTICIO', cantidad: 2 }] as never,
})
/** Lo que se lee en este momento del reloj. */
function snap({ cobrado = 40_000, mesas = ['4'], fecha = HOY, local = 'santa-teresa', enServicio = true, frescura = {} as object | null } = {}): SnapshotEnVivo {
  const ahora = new Date()
  const base = armarSnapshot({
    local: local as never, fecha, ahora, enServicio, tickets: cobrado > 0 ? [T] : [], comparables: [],
    lineas: [{ ticket_id: 'h1', codigo_producto: '1', nombre: 'ROLL', cantidad: 1, monto: cobrado, familia: 3, usuario_registra: null }],
    provisionales: [], lineasProvisionales: [], nombres: { '026': 'PERSONA UNO' },
  })
  if (!enServicio) return base
  const detalle = detallarMesasAbiertas(mesas.map(mesa), { '026': 'PERSONA UNO' }, true, fecha)
  return {
    ...base, mesasAbiertas: detalle.length, paxAbierto: detalle.length * 2, mesasDetalle: detalle, mesasJornadaAnterior: 0,
    abiertasPorSalonero: [], abiertoEstimado: resumirAbiertoEstimado(detalle), tiempoAbiertaConfiable: true,
    frescura: frescura === null ? undefined : { ultimoPollAt: new Date(ahora.getTime() - 40_000).toISOString(), minutos: 0, desactualizado: false, error: null, ...frescura },
  }
}
const pasar = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const boton = (name: string | RegExp) => screen.getByRole('button', { name })
const tocar = (name: string | RegExp) => fireEvent.click(boton(name))
const abierta = (n: string) => boton(n).getAttribute('aria-expanded') === 'true'
const texto = (sel: string) => document.querySelector(sel)?.textContent ?? null
const pildora = () => texto('[data-bloque="ahora"] .est-pildora')
const cobrado = () => texto('[data-hoy="cobrado"] .est-cifra-val')
const SECCIONES = ['Mesas abiertas', 'Por turno', 'Ritmo por hora', 'Saloneros', 'Qué se vendió hoy', 'Canales y caja', 'Calidad del pax']

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(`${HOY}T21:30:00Z`))   // 15:30 en Costa Rica
  h.pedidos.length = 0
  h.contestar = (l, f) => snap({ local: l, fecha: f ?? HOY, enServicio: !f })
  pantallaDe(1280)
})
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('lo principal a la vista, el resto en secciones', () => {
  it('abren «Ahora», «Contra la misma hora» y las mesas; las otras seis, cerradas y sin montar', async () => {
    render(<VentasEnVivo />)
    await pasar(0)
    expect([...document.querySelectorAll('.vt-envivo h2')].map(e => e.querySelector('b')?.textContent ?? e.textContent)).toEqual(['Ahora', 'Contra la misma hora', ...SECCIONES])
    expect(SECCIONES.filter(abierta)).toEqual(['Mesas abiertas'])
    expect(document.querySelectorAll('.vt-seccion-cuerpo')).toHaveLength(1)
  })
  it('abrir las secciones no consulta nada', async () => {
    render(<VentasEnVivo />)
    await pasar(0)
    SECCIONES.slice(1).forEach(tocar)
    await pasar(1_000)
    expect(document.querySelectorAll('.vt-seccion-cuerpo')).toHaveLength(7)
    expect(pedidos).toHaveLength(1)
  })
})

describe('un refresco', () => {
  it('cada 30 s, una lectura; mirando un día cerrado, ninguna', async () => {
    render(<VentasEnVivo />)
    await pasar(90_000)
    expect(pedidos.map(p => p.fecha)).toEqual([undefined, undefined, undefined, undefined])
    tocar('Jornada anterior')
    await pasar(90_000)
    expect(pedidos.slice(4).map(p => p.fecha)).toEqual(['2026-11-10'])
  })

  it('una jornada cerrada no se relee al volver a la pantalla ni a tener conexión; la de hoy, sí', async () => {
    const volver = (...eventos: Event[]) => act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
      eventos.forEach(e => window.dispatchEvent(e))
      await vi.advanceTimersByTimeAsync(0)
    })
    render(<VentasEnVivo />)
    await pasar(0)
    tocar('Jornada anterior')
    await pasar(0)
    expect(pedidos.map(p => p.fecha)).toEqual([undefined, '2026-11-10'])
    await pasar(20 * 60_000)                      // bien pasado el tope de dato viejo
    await volver(new Event('online'))
    expect(pedidos).toHaveLength(2)
    tocar('Jornada siguiente')
    await pasar(0)
    const antes = pedidos.length
    vi.setSystemTime(Date.now() + 10 * 60_000)    // el teléfono durmió: ningún refresco en el medio
    await volver()
    expect(pedidos.slice(antes).map(p => p.fecha)).toEqual([undefined])
  })

  it.each([1280, 390])('a %i px: actualiza las cifras sin cerrar ni volver a armar nada de lo que se abrió o eligió', async w => {
    pantallaDe(w)
    render(<VentasEnVivo />)
    await pasar(0)
    SECCIONES.slice(1).forEach(tocar)
    tocar('Mesas abiertas'); tocar('Mesas abiertas')
    tocar('Cómo se calcula')
    tocar('Jornada completa')
    tocar('Por unidades'); tocar('Bebidas')
    fireEvent.click(document.querySelector('.apos-desplegar, [data-mesa] button')!)
    expect(texto('.apos-detalle-productos')).toContain('ROLL FICTICIO×2')
    const antes = [...document.querySelectorAll('.vt-seccion-cuerpo, .apos-detalle-productos, [data-bloque="ahora"], .vt-cifras-bloque')]
    expect(antes.length).toBeGreaterThan(9)

    h.contestar = () => snap({ cobrado: 55_000, mesas: ['9', '4'] })
    await pasar(30_000)
    expect(cobrado()).toBe(fi(55_000))
    expect([...document.querySelectorAll('.vt-seccion-cuerpo, .apos-detalle-productos, [data-bloque="ahora"], .vt-cifras-bloque')]).toEqual(antes)
    expect(antes.every(e => e.isConnected)).toBe(true)
    expect(boton('Jornada completa').getAttribute('aria-pressed')).toBe('true')
    expect([boton('Por unidades'), boton('Bebidas')].map(b => b.getAttribute('aria-pressed'))).toEqual(['true', 'true'])
  })

  it('si falla, lo que se veía sigue, con la hora y «Reintentar»; al volver, se va el aviso', async () => {
    render(<VentasEnVivo />)
    await pasar(0)
    tocar('Saloneros')
    h.contestar = () => new Error('Failed to fetch')
    await pasar(30_000)
    expect(screen.getByRole('alert').textContent).toBe('No se actualiza desde las 15:30. Lo que se ve es de esa hora.')
    expect([pildora(), cobrado(), abierta('Saloneros')]).toEqual(['sin actualizar', fi(40_000), true])
    h.contestar = () => snap({ cobrado: 41_000 })
    tocar('Reintentar')
    await pasar(0)
    expect(screen.queryByRole('alert')).toBeNull()
    expect([pildora(), cobrado()]).toEqual(['en servicio · recién', fi(41_000)])
  })

  it('si la red queda colgada, avisa al llegar al tope', async () => {
    render(<VentasEnVivo />)
    await pasar(0)
    h.contestar = null
    await pasar(30_000 + TOPE_PEDIDO_MS)
    expect(pildora()).toBe('sin actualizar')
    expect(cobrado()).toBe(fi(40_000))
  })

  it('un pedido viejo que llega tarde no pisa al nuevo', async () => {
    h.contestar = null
    render(<VentasEnVivo />)
    await pasar(TOPE_PEDIDO_MS)
    tocar('Reintentar')
    await act(async () => { pedidos[1].ok(snap({ cobrado: 60_000 })) })
    await act(async () => { pedidos[0].ok(snap({ cobrado: 10_000 })) })
    expect(cobrado()).toBe(fi(60_000))
    await act(async () => { pedidos[0].mal(new Error('x')) })
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('con la red mala, un solo pedido a la vez (como «Hoy, en vivo»)', () => {
  it('colgada 4 minutos: no se apilan pedidos; «Reintentar» pide enseguida', async () => {
    h.contestar = null
    render(<VentasEnVivo />)
    await pasar(4 * 60_000)
    expect(pedidos).toHaveLength(1)
    h.contestar = () => snap()
    tocar('Reintentar')
    await pasar(0)
    expect(pedidos).toHaveLength(2)
    expect(cobrado()).toBe(fi(40_000))
  })
  it('vuelve la conexión: relee sin tocar nada', async () => {
    render(<VentasEnVivo />)
    await pasar(0)
    h.contestar = null
    await pasar(3 * 60_000)
    expect([pildora(), pedidos.length]).toEqual(['sin actualizar', 2])
    h.contestar = () => snap({ cobrado: 41_000 })
    await act(async () => { window.dispatchEvent(new Event('online')) })
    await pasar(0)
    expect([pildora(), cobrado()]).toEqual(['en servicio · recién', fi(41_000)])
  })
  it.each<[string, ReactElement]>([
    ['Hoy, en vivo', <ResumenHoy local="santa-teresa" nombreLocal="Santa Teresa" N="2026-11-10" onVerEnVivo={() => {}} />],
    ['En vivo', <VentasEnVivo />],
  ])('«%s»: al salir de la pantalla se cancela el pedido que la conexión dejó programado', async (_, pantalla) => {
    const una = render(pantalla)
    await pasar(0)
    h.contestar = null
    await pasar(3 * 60_000)
    const vuelve = () => act(async () => { window.dispatchEvent(new Event('online')) })
    await vuelve()
    const van = pedidos.length
    await pasar(5_000)
    await vuelve()   // a los 5 s del anterior: queda programado para los 10
    expect(pedidos).toHaveLength(van)
    una.unmount()
    expect(vi.getTimerCount()).toBe(0)
    await pasar(20_000)
    expect(pedidos).toHaveLength(van)
  })
  it('lecturas que tardan 35 s: está en rojo lo mismo que «Hoy, en vivo»', async () => {
    const enRojo = async (pantalla: ReactElement) => {
      h.contestar = () => snap()
      const una = render(pantalla)
      await pasar(0)
      h.contestar = () => new Promise(ok => { setTimeout(() => ok(snap()), 35_000) })
      let rojo = 0
      for (let s = 0; s < 600; s++) { await pasar(1_000); if (texto('.est-pildora') === 'sin actualizar') rojo++ }
      una.unmount()
      return rojo / 600
    }
    const hoy = await enRojo(<ResumenHoy local="santa-teresa" nombreLocal="Santa Teresa" N="2026-11-10" onVerEnVivo={() => {}} />)
    const vivo = await enRojo(<VentasEnVivo />)
    expect(Math.abs(vivo - hoy)).toBeLessThan(0.01)
    expect(vivo).toBeLessThan(0.1)
  })
})

describe('lo que no se puede callar', () => {
  it('un dato viejo por el reloj, sin que nada haya fallado: dice de qué hora es', async () => {
    render(<VentasEnVivo />)
    await pasar(0)
    h.contestar = null
    vi.setSystemTime(Date.now() + 10 * 60_000)   // el aparato estuvo dormido
    await pasar(5_000)
    expect(pildora()).toBe('actualizando…')
    expect(texto('.vt-envivo')).toContain('Esto es de las 15:30.')
  })
  it('mesas de otra jornada: se avisa arriba de la lista', async () => {
    h.contestar = () => ({ ...snap(), mesasJornadaAnterior: 2 })
    render(<VentasEnVivo />)
    await pasar(0)
    expect(screen.getByRole('status').textContent).toBe('⚠ 2 mesas llevan abiertas desde una jornada anterior — revisar en el PoS')
  })
  it.each([1280, 390])('a %i px, una mesa sin total dice «sin total», nunca ₡0', async w => {
    pantallaDe(w)
    h.contestar = () => {
      const s = snap()
      return { ...s, mesasDetalle: s.mesasDetalle!.map(m => ({ ...m, montoEstimado: null })) }
    }
    render(<VentasEnVivo />)
    await pasar(0)
    const mesas = texto('[data-seccion="mesas"] .vt-seccion-cuerpo')!
    expect(mesas).toContain('sin total')
    expect(mesas).not.toContain('₡0')
  })
  it('si los turnos no suman el neto del día, el titular lo dice sin abrir la sección', async () => {
    const titular = () => texto('[data-seccion="turnos"] .vt-seccion-cab small')
    render(<VentasEnVivo />)
    await pasar(0)
    expect(titular()).not.toContain('no cuadra')
    h.contestar = () => {
      const s = snap(), [uno, ...otros] = s.turnos!.turnos
      return { ...s, turnos: { ...s.turnos!, turnos: [{ ...uno, neto: uno.neto + 1_000 }, ...otros] } }
    }
    await pasar(30_000)
    expect(titular()).toContain('⚠ no cuadra con el neto del día')
  })
  it('un refresco no cambia el salonero elegido ni el orden del ranking', async () => {
    render(<VentasEnVivo />)
    await pasar(0)
    tocar('Saloneros'); tocar('Qué se vendió hoy')
    tocar('PAX')
    const quien = () => document.querySelector<HTMLSelectElement>('.vt-de-quien select')!
    const uno = quien().options[1].value
    fireEvent.change(quien(), { target: { value: uno } })
    h.contestar = () => snap({ cobrado: 55_000 })
    await pasar(30_000)
    expect(cobrado()).toBe(fi(55_000))
    expect([quien().value, boton('PAX').getAttribute('aria-pressed')]).toEqual([uno, 'true'])
  })
  it('«Cómo se calcula» no repite mesas ni ticket promedio; las personas sentadas siguen', async () => {
    render(<VentasEnVivo />)
    await pasar(0)
    tocar('Cómo se calcula')
    const ahora = texto('[data-bloque="ahora"]')!
    expect(ahora.match(/1 mesa abierta/g)).toHaveLength(1)
    expect(ahora).toContain('1 mesa abierta · 2 pax sentados · ≈ estimado')
    expect(ahora.split(fi(40_000))).toHaveLength(2 + 1)   // «Cobrado» y «Ticket promedio», con una sola cuenta: ninguno de más
    expect(ahora).not.toContain('ticket prom.')
    expect(ahora).toContain('Mañana · almuerzo')
  })
  it.each([
    ['JWT expired', 'Puede que la sesión se haya vencido. Tocá «Reintentar»; si sigue, salí y volvé a entrar.'],
    // El portal de una red o un servidor caído contesta una página, no datos: no es la sesión.
    ['Unexpected token \'<\', "<!DOCTYPE "... is not valid JSON', 'La base no contestó. Revisá internet y tocá «Reintentar».'],
    ['Failed to fetch', 'La base no contestó. Revisá internet y tocá «Reintentar».'],
    ['canceling statement', 'Tocá «Reintentar». Si sigue, avisá a la gerencia.'],
  ])('falla la primera lectura con «%s»: dice qué hacer, sin el texto de la base', async (crudo, dice) => {
    h.contestar = () => new Error(crudo)
    render(<VentasEnVivo />)
    await pasar(0)
    const aviso = screen.getByRole('alert').textContent!
    expect(aviso).toContain('No se pudo leer lo de hoy.')
    expect(aviso).toContain(dice)
    expect(aviso).not.toContain(crudo)
  })
})

describe('avisa como «Hoy, en vivo»: las mismas reglas y textos', () => {
  const hace = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
  it.each([
    ['PoS caído, con ventas', () => snap({ frescura: { desactualizado: true, ultimoPollAt: hace(38) } })],
    ['PoS caído, sin ventas', () => snap({ cobrado: 0, mesas: [], frescura: { desactualizado: true, ultimoPollAt: hace(38) } })],
    ['la última lectura falló', () => snap({ frescura: { desactualizado: true, ultimoPollAt: hace(1), error: 'login_failed' } })],
    ['sin dato de frescura', () => snap({ frescura: null })],
    ['local sin PoS', () => snap({ cobrado: 0, mesas: [], frescura: { desactualizado: true, ultimoPollAt: null } })],
  ])('%s', async (_, armar) => {
    h.contestar = armar
    const una = render(<ResumenHoy local="santa-teresa" nombreLocal="Santa Teresa" N="2026-11-10" onVerEnVivo={() => {}} />)
    await pasar(0)
    const suyo = document.querySelector('.est-aviso')!
    const [clase, titulo, frase] = [suyo.className, suyo.querySelector('strong')!.textContent, suyo.textContent!.replace(' La meta va hasta ayer y no cambia.', '')]
    const [p, etiqueta] = [texto('.est-pildora'), texto('[data-bloque="hoy"] .est-cifra .est-etq')]
    una.unmount()
    render(<VentasEnVivo />)
    await pasar(0)
    const mio = document.querySelector('.est-aviso')!
    expect([mio.className, mio.querySelector('strong')!.textContent]).toEqual([clase, titulo])
    expect(mio.textContent!.startsWith(frase)).toBe(true)
    if (p !== 'sin PoS') expect(pildora()).toBe(p)
    if (etiqueta) expect(texto('[data-hoy="cobrado"] .est-etq')).toBe(etiqueta)
  })
  it('PoS caído sin nada leído: no dice ₡0 ni «ninguna mesa»', async () => {
    h.contestar = () => snap({ cobrado: 0, mesas: [], frescura: { desactualizado: true, ultimoPollAt: hace(38) } })
    render(<VentasEnVivo />)
    await pasar(0)
    expect(cobrado()).toBe('—')
    expect(texto('[data-seccion="mesas"]')).toContain('No se sabe si hay mesas abiertas')
    expect(texto('[data-bloque="ahora"]')).not.toMatch(/₡0|0 mesas/)
  })
  it('nada leído todavía y falla: lo dice y deja reintentar', async () => {
    h.contestar = () => new Error('Failed to fetch')
    render(<VentasEnVivo />)
    await pasar(0)
    expect(screen.getByRole('alert').textContent).toContain('No se pudo leer lo de hoy.')
    h.contestar = () => snap()
    tocar('Reintentar')
    await pasar(0)
    expect(cobrado()).toBe(fi(40_000))
  })
})

describe('el local y la jornada', () => {
  const dia = () => texto('.vt-rango-txt strong')
  it('al cambiar de local no se ve ni un momento lo del otro, y lo que llega tarde no aparece', async () => {
    const onLocal = vi.fn()
    render(<VentasEnVivo onLocal={onLocal} />)
    await pasar(0)
    h.contestar = null
    fireEvent.change(screen.getByRole('combobox', { name: 'Local' }), { target: { value: 'nosara' } })
    expect(onLocal).toHaveBeenCalledWith('nosara')
    expect(cobrado()).toBeNull()
    fireEvent.change(screen.getByRole('combobox', { name: 'Local' }), { target: { value: 'santa-teresa' } })
    await act(async () => { pedidos[1].ok(snap({ local: 'nosara', cobrado: 99_000 })) })
    expect(cobrado()).toBe(fi(40_000))
    await act(async () => { pedidos[2].ok(snap({ cobrado: 42_000 })) })
    expect(cobrado()).toBe(fi(42_000))
  })
  it('jornadas anteriores: día completo, sin mesas ni «Abierto», y las secciones siguen como estaban', async () => {
    render(<VentasEnVivo />)
    await pasar(0)
    tocar('Canales y caja')
    tocar('Jornada anterior')
    await pasar(0)
    expect([dia(), pildora(), texto('.vt-contra h2')]).toEqual(['mar 10 nov', 'servicio cerrado', 'Contra los martes anteriores'])
    expect(screen.queryByRole('button', { name: 'Mesas abiertas' })).toBeNull()
    expect(document.querySelector('[data-hoy="abierto"]')).toBeNull()
    expect(abierta('Canales y caja')).toBe(true)
    // Un día cerrado no se pone viejo.
    await pasar(10 * 60_000)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(texto('.vt-envivo')).not.toContain('Esto es de las')
    tocar('Volver a hoy')
    await pasar(0)
    expect([dia(), pildora()]).toEqual(['Hoy · mié 11 nov', 'en servicio · recién'])
  })
  it('de madrugada la jornada en curso es la de ayer; a las 7:00 empieza la nueva', async () => {
    vi.setSystemTime(new Date('2026-11-12T07:30:00Z'))   // 1:30 del 12 en Costa Rica
    render(<VentasEnVivo />)
    await pasar(0)
    expect(dia()).toBe('Jornada de ayer · mié 11 nov')
    expect((boton('Jornada siguiente') as HTMLButtonElement).disabled).toBe(true)
    vi.setSystemTime(new Date('2026-11-12T13:00:10Z'))
    h.contestar = () => snap({ fecha: '2026-11-12', cobrado: 0, mesas: [] })
    await pasar(30_000)
    expect([dia(), pildora()]).toEqual(['Hoy · jue 12 nov', 'sin ventas todavía'])
    expect(texto('[data-testid="aviso-sin-ventas"]')).toContain('Todavía no hay cuentas cobradas')
    expect(SECCIONES.filter(s => screen.queryByRole('button', { name: s }))).toEqual(['Mesas abiertas'])
  })
})
