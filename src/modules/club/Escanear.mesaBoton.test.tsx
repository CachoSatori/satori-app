// @vitest-environment happy-dom
// Mejora 4, parte 1 · leer, tocar la mesa, confirmar. La grilla no junta pedidos, lo que viaja a la base es lo de siempre (se
// mira en `supabase.rpc`), el doble toque no registra dos veces, «Me equivoqué de mesa» no registra nada, y sin datos del PoS
// se dice. La cámara abre sola y se apaga al minuto. Datos ficticios.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react'

const db = vi.hoisted(() => ({ rpc: vi.fn() }))
const lector = vi.hoisted(() => ({ montados: 0, leer: null as null | ((t: string) => void), falla: null as null | ((m: string) => void) }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'cajero', full_name: 'Prueba' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {
  rpc: (fn: string, args: unknown) => db.rpc(fn, args),
  from: () => ({ select: () => ({ order: async () => ({ error: null, data: [{ location_id: 'santa-teresa', club_activo: true, tarjeta_manual_activa: true, tarjeta_manual_tope_dia: 12 }] }) }) }),
} }))
vi.mock('./LectorQR', async () => {
  const { useEffect } = await import('react')
  return { default: function Lector({ onDetectar, onFalla }: { onDetectar: (t: string) => void; onFalla?: (m: string) => void }) {
    useEffect(() => { lector.montados++; return () => { lector.montados-- } }, [])
    useEffect(() => { lector.leer = onDetectar; lector.falla = onFalla ?? null })
    return <div>cámara abierta</div>
  } }
})

import Escanear, { CAMARA_SIN_USO_MS } from './Escanear'
import { SelectorMesa } from './SelectorMesa'
import { elegirLocal } from '../../shared/api/club'

type R = { data: unknown; error: unknown }
const ped = (pedido: string, area: string | null, mesa: string | null, pax: number | null = 2, total = 1000) =>
  ({ pedido, clave: `pedido:20260101:${pedido}`, area, mesa, salonero: `Salonero ${pedido}`, total_crc: total, pax, actualizado: '2026-01-01T18:00:00Z' })
/** 24 abiertos: dos en la mesa 7 del área M, la 3 en dos áreas, uno en mesa «0» y uno sin mesa. */
const PEDIDOS = [...Array.from({ length: 18 }, (_, i) => ped(String(i + 1), 'M', String(i + 1), (i % 6) + 1)),
  ped('19', 'M', '7', 4, 91200), ped('20', '3', '3'), ped('21', '3', '4'), ped('22', '3', '8'), ped('23', 'M', '0', null), ped('24', 'M', null)]
const VISITA = { visita_id: 'v1', socio: 'Ana Ejemplo', estado: 'aplica', porcentaje: 15, cortesias: [], texto: '15 % LC', avisos: [], repetida: false, promo: 'LC' }
let resp: Record<string, (a: Record<string, unknown>) => R | Promise<R>>
const enviados = (fn: string) => db.rpc.mock.calls.filter(c => c[0] === fn).map(c => c[1] as Record<string, unknown>)
const REGISTROS = ['club_socio_visita', 'club_cupon_usar', 'club_tarjeta_manual', 'club_canje', 'club_canje_aprobado']
const registros = () => REGISTROS.flatMap(enviados)
const CONFIRMAR = /^Confirmar( · \d+ personas?)?$/
const boton = (t: string | RegExp = CONFIRMAR) => screen.getByText(t).closest('button') as HTMLButtonElement
const listo = (t: string | RegExp = CONFIRMAR) => waitFor(() => expect(boton(t).disabled).toBe(false))
const mesas = () => screen.queryAllByLabelText(/^(Mesa|Pedido) \S+, /)

async function leer(codigo: string) {
  render(<Escanear />)
  await waitFor(() => expect(lector.leer).toBeTruthy())   // el efecto del lector corre después de pintarse
  act(() => lector.leer!(codigo))
}
const tocar = async (nombre: RegExp) => fireEvent.click(await screen.findByLabelText(nombre))

beforeEach(() => {
  sessionStorage.clear(); lector.montados = 0; lector.leer = null; lector.falla = null; elegirLocal('santa-teresa')
  resp = {
    club_resolver: a => ({ error: null, data: a.p_texto === 'SQCK2K7MA' ? { tipo: 'socio', datos: { id: 's1', nombre: 'Ana Ejemplo', persona_estado: 'activo', estado: 'activo', desde: '2026-01-01T12:00:00Z', alta_por: 'auto', provisional_hasta: null, es_anfitrion: false } }
      : a.p_texto === 'PRBACDEFGH' ? { tipo: 'cupon', datos: { codigo: 'PRBACDEFGH', estado: 'vigente', vence_en: '2026-12-30T06:00:00Z', usado_en: null, referente_id: 'm1', referente: 'Lucía Ejemplo', referente_estado: 'activo' } }
      : { tipo: 'referente', datos: { id: 'm1', nombre: 'Lucía Ejemplo', tipo_miembro: 'referente', negocio: null, estado: 'activo', personas: 6, creditos: 1, personas_proximo: 3, personas_por_credito: 6, valor_credito_crc: 1000,
        canjeado_hoy: 0, canje_min: 1, canje_paso: 0.5, max_creditos_por_visita: 2, tarjeta_manual_activa: true, sin_creditos: false, personas_mes: 0 } } }),
    club_pedidos_abiertos: () => ({ data: PEDIDOS, error: null }),
    club_facturas_recientes: () => ({ data: [{ numero_factura: '900', hora: '2026-01-01T18:00:00Z', total_crc: 1000, mesa: '7', pedido: '7' }], error: null }),
    club_socio_visita: () => ({ data: VISITA, error: null }),
    club_cupon_usar: () => ({ data: [{ miembro_id: 'm1', personas: 8, creditos: 1, pendientes: 0 }], error: null }),
    club_tarjeta_manual: () => ({ data: [{ personas: 8, creditos: 1 }], error: null }),
  }
  db.rpc.mockReset().mockImplementation(async (fn: string, a: Record<string, unknown>) => (await resp[fn]?.(a)) ?? { data: [], error: null })
})
afterEach(() => { vi.useRealTimers(); elegirLocal(null) })

describe('La mesa es el botón', () => {
  it('24 pedidos abiertos son 24 botones, y cada uno se llama por su mesa', async () => {
    await leer('SQCK2K7MA')
    await screen.findByLabelText('Mesa 1, Salón, pedido 1, del 01/01, 1 persona, Salonero 1, ₡1.000')
    expect(mesas()).toHaveLength(24)
    expect(screen.getByLabelText(/^Pedido 23, .*sin número de mesa, sin personas cargadas/)).toBeTruthy()
    expect(screen.getByLabelText(/^Pedido 24, .*sin número de mesa/)).toBeTruthy()
  })

  it('dos pedidos en la misma mesa: dos botones con su número y su monto, y viaja el que se tocó', async () => {
    await leer('PRBACDEFGH')
    const uno = await screen.findByLabelText(/^Mesa 7, Salón, pedido 7,/), otro = screen.getByLabelText(/^Mesa 7, Salón, pedido 19,/)
    expect(uno.textContent).toContain('Pedido 7'); expect(otro.textContent).toContain('Pedido 19'); expect(otro.textContent).toContain('₡91.200')
    expect(screen.getByLabelText(/^Mesa 6, /).textContent).not.toContain('Pedido')
    fireEvent.click(otro)
    expect(screen.getByText('Mesa 7 · Salón')).toBeTruthy()
    expect(screen.getByText('En esta mesa hay 2 pedidos abiertos: este es el 19.')).toBeTruthy()
    await listo(); fireEvent.click(boton())
    await screen.findByText('Listo · Mesa 7 · Salón · pedido 19')
    expect(enviados('club_cupon_usar')).toEqual([{ p_codigo: 'PRBACDEFGH', p_personas: 4, p_factura: null, p_op: expect.stringMatching(/^[0-9a-f-]{36}$/),
      p_pos: { modo: 'pedido', pedido: '19', clave: 'pedido:20260101:19' } }])
  })

  it.each([['socio', 'SQCK2K7MA'], ['tarjeta vieja', 'ABCDEFGH']])('%s · «Listo» dice el pedido si la mesa tenía dos', async (_n, codigo) => {
    await leer(codigo); await tocar(/^Mesa 7, Salón, pedido 19,/); await listo(); fireEvent.click(boton())
    await screen.findByText('Listo · Mesa 7 · Salón · pedido 19')
  })

  it('el botón dice cuántas personas se acreditan, en cupón y tarjeta; el socio, como siempre', async () => {
    for (const codigo of ['PRBACDEFGH', 'ABCDEFGH']) {
      await leer(codigo); await tocar(/^Mesa 2,/)                      // 2 personas en el PoS
      expect(screen.getByText('Confirmar · 2 personas')).toBeTruthy()
      fireEvent.click(screen.getByLabelText('Una persona menos'))
      expect(screen.getByText('Confirmar · 1 persona')).toBeTruthy()
      fireEvent.change(screen.getByLabelText('Personas'), { target: { value: '' } })
      expect(boton().textContent).toBe('Confirmar')                    // sin número todavía no se puede
      cleanup()
    }
    await leer('SQCK2K7MA'); await tocar(/^Mesa 2,/)
    expect(boton().textContent).toBe('Confirmar')
  })

  it('la misma mesa en dos áreas: la confirmación dice cuál es', async () => {
    await leer('SQCK2K7MA'); await tocar(/^Mesa 3, Barra,/)
    expect(screen.getByText('También está abierta la Mesa 3 · Salón: esta es la Mesa 3 · Barra.')).toBeTruthy()
  })

  it.each([['socio', 'SQCK2K7MA'], ['cupón', 'PRBACDEFGH'], ['tarjeta vieja', 'ABCDEFGH']])(
    '%s · la misma mesa en Salón y Barra: el botón, la confirmación y «Listo» dicen el área', async (_n, codigo) => {
      await leer(codigo)
      expect((await screen.findByLabelText(/^Mesa 3, Salón,/)).textContent).toContain('Salón')
      expect(screen.getByLabelText(/^Mesa 5,/).textContent).not.toContain('Salón')      // sin otra igual, alcanza con el título del sector
      await tocar(/^Mesa 3, Barra,/)
      expect(screen.getByText('Mesa 3 · Barra')).toBeTruthy()
      await listo(); fireEvent.click(boton())
      await screen.findByText('Listo · Mesa 3 · Barra')
    })
  it('Salón va arriba de Barra', async () => {
    await leer('SQCK2K7MA'); await screen.findByLabelText(/^Mesa 1,/)
    expect(screen.getAllByRole('region').map(x => x.getAttribute('aria-label'))).toEqual(['Salón', 'Barra', 'Sin número de mesa'])
  })
  it('socio: mientras se registra no se puede cerrar ni escanear otro (nadie vería qué aplicar)', async () => {
    let soltar: () => void = () => {}
    resp.club_socio_visita = () => new Promise<R>(res => { soltar = () => res({ data: VISITA, error: null }) })
    await leer('SQCK2K7MA'); await tocar(/^Mesa 5,/); await listo(); fireEvent.click(boton())
    await screen.findByText('Registrando…')
    expect((screen.getByLabelText('Cerrar') as HTMLButtonElement).disabled).toBe(true)
    expect(boton('Escanear otro').disabled).toBe(true)
    await act(async () => { soltar() })
    await screen.findByText('15 % LC')
    expect(boton('Escanear otro').disabled).toBe(false)
  })

  // Tras un corte no se sabe si quedó: cambiar de mesa y reintentar con la misma operación devolvería lo de la primera.
  const cortar = () => { throw new TypeError('Failed to fetch') }
  it('canje, corte al confirmar: la mesa queda fija', async () => {
    const base = resp.club_resolver
    resp.club_resolver = async a => { const r = await base({ ...a, p_texto: 'ABCDEFGH' }) as { data: { datos: object } }
      return { error: null, data: { tipo: 'canje', datos: { ...r.data.datos, codigo_canje: 'K7P2QX', codigo_estado: 'vigente', codigo_vence_en: '2099-01-01T00:00:00Z' } } } }
    resp.club_canje = cortar
    await leer('K7P2QX'); fireEvent.click(await screen.findByLabelText(/^1 crédito/)); await tocar(/^Mesa 5,/)
    fireEvent.click(screen.getByText('Continuar')); await listo(); fireEvent.click(boton())
    await screen.findByText(/Sin conexión/)
    expect(boton('Me equivoqué de mesa').disabled).toBe(true)
  })
  it('descuento de empleado, corte al registrar: la mesa queda fija', async () => {
    db.rpc.mockImplementation(async (fn: string) => { if (fn === 'club_pedidos_abiertos') return { data: PEDIDOS, error: null }
      if (/registrar/.test(fn)) return cortar(); return { data: { empleado_id: 'e1', nombre: 'Empleado Ficticio' }, error: null } })
    await leer(`SATORI-EMP:${'cd'.repeat(16)}`); await tocar(/^Mesa 5,/)
    await listo('Registrar descuento de empleado'); fireEvent.click(boton('Registrar descuento de empleado'))
    await screen.findByText(/Sin conexión/)
    expect(boton('Me equivoqué de mesa').disabled).toBe(true)
  })

  it('socio: mesa y Confirmar (2 toques); viaja lo mismo que con la lista, y antes no adelanta ningún %', async () => {
    await leer('SQCK2K7MA'); await tocar(/^Mesa 5,/)
    expect(screen.getByText('Al confirmar te decimos qué aplicar')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/\d+ %/)
    await listo(); fireEvent.click(boton())
    await screen.findByText('Listo · Mesa 5 · Salón')
    expect(screen.getByText('15 % LC')).toBeTruthy()
    expect(screen.getByText('«Gracias por venir, Ana. Hoy tiene 15 % de descuento.»')).toBeTruthy()
    expect(enviados('club_socio_visita')).toEqual([{ p_miembro: 's1', p_op: expect.stringMatching(/^[0-9a-f-]{36}$/), p_location: 'santa-teresa',
      p_pos: { modo: 'pedido', pedido: '5', clave: 'pedido:20260101:5' } }])
  })

  it.each([['socio', 'SQCK2K7MA'], ['cupón', 'PRBACDEFGH'], ['tarjeta vieja', 'ABCDEFGH']])(
    '%s · «Me equivoqué de mesa»: vuelve a la grilla sin haber registrado nada, y viaja solo la segunda', async (_n, codigo) => {
      await leer(codigo); await tocar(/^Mesa 5,/)
      fireEvent.click(screen.getByText('Me equivoqué de mesa'))
      await screen.findByLabelText(/^Mesa 5,/)
      expect(screen.queryByText(CONFIRMAR)).toBeNull()
      expect(registros()).toEqual([])
      await tocar(/^Mesa 6,/); await listo(); fireEvent.click(boton())
      await screen.findByText('Listo · Mesa 6 · Salón')
      expect(registros().map(r => (r.p_pos as { pedido: string }).pedido)).toEqual(['6'])
    })

  it.each([['socio', 'SQCK2K7MA'], ['cupón', 'PRBACDEFGH'], ['tarjeta vieja', 'ABCDEFGH']])(
    '%s · doble toque: en la mesa no confirma, en «Confirmar» registra una vez', async (_n, codigo) => {
      await leer(codigo); await tocar(/^Mesa 5,/)
      expect(boton().disabled).toBe(true)
      expect((boton().closest('[style*="pointer-events: none"]'))).toBeTruthy()   // tampoco «−», ni «Me equivoqué de mesa»
      fireEvent.click(boton())
      expect(registros()).toEqual([])
      await listo()
      expect((boton().closest('[style*="pointer-events: none"]'))).toBeNull()
      const b = boton()
      act(() => { b.click(); b.click() })
      await screen.findByText('Listo · Mesa 5 · Salón')
      expect(registros()).toHaveLength(1)
    })

  it.each([['socio', 'SQCK2K7MA'], ['cupón', 'PRBACDEFGH']])('%s · la mesa se cobró mientras se elegía: no quedó, y ofrece la factura', async (_n, codigo) => {
    const cerrada = () => ({ data: null, error: { code: 'P0001', message: 'El pedido 5 ya no está abierto: elegí la factura de la lista' } })
    const bien = { ...resp }
    resp.club_socio_visita = cerrada; resp.club_cupon_usar = cerrada
    await leer(codigo); await tocar(/^Mesa 5,/); await listo(); fireEvent.click(boton())
    expect(await screen.findByText('No quedó registrado')).toBeTruthy()
    expect(screen.getByText(/ya no está abierto/)).toBeTruthy()
    expect(screen.queryByText(CONFIRMAR)).toBeNull(); expect(screen.queryByText('Revisar y volver a confirmar')).toBeNull()
    resp.club_socio_visita = bien.club_socio_visita; resp.club_cupon_usar = bien.club_cupon_usar
    fireEvent.click(screen.getByText('Elegir la factura'))
    fireEvent.click(await screen.findByText(/₡1\.000 · Mesa 7/))
    if (codigo === 'PRBACDEFGH') fireEvent.change(screen.getByLabelText('Personas'), { target: { value: '2' } })
    await listo(); fireEvent.click(boton())
    await screen.findByText('Listo · Mesa 7')
    const [a, b] = registros()
    expect(b.p_pos).toEqual({ modo: 'factura', numero_factura: '900' })
    expect(b.p_op).not.toBe(a.p_op)
  })

  it('socio sin señal al confirmar: no dice que falló, la mesa queda fija y el reintento es la MISMA operación', async () => {
    let cortada = true
    resp.club_socio_visita = () => { if (cortada) throw new TypeError('Failed to fetch'); return { data: VISITA, error: null } }
    await leer('SQCK2K7MA'); await tocar(/^Mesa 5,/); await listo(); fireEvent.click(boton())
    expect(await screen.findByText('No sabemos si quedó registrado')).toBeTruthy()
    expect(boton('Me equivoqué de mesa').disabled).toBe(true)
    cortada = false
    await listo('Reintentar'); fireEvent.click(boton('Reintentar'))
    await screen.findByText('Listo · Mesa 5 · Salón')
    const [a, b] = enviados('club_socio_visita')
    expect(b).toEqual(a)
  })

  it('socio: un error sin código de la base también es duda; el rechazo probado deja cambiar, con otra operación', async () => {
    const errores: R[] = [{ data: null, error: { message: 'An invalid response was received from the upstream server' } }, { data: null, error: { code: 'P0001', message: 'Pedido no válido: elegilo de la lista' } }]
    resp.club_socio_visita = () => errores.shift() ?? { data: VISITA, error: null }
    await leer('SQCK2K7MA'); await tocar(/^Mesa 5,/); await listo(); fireEvent.click(boton())
    await screen.findByText('No sabemos si quedó registrado')
    fireEvent.click(boton('Reintentar'))
    await screen.findByText('No quedó registrado')
    fireEvent.click(screen.getByText('Me equivoqué de mesa'))
    await tocar(/^Mesa 6,/); await listo(); fireEvent.click(boton())
    await screen.findByText('Listo · Mesa 6 · Salón')
    const op = enviados('club_socio_visita').map(e => e.p_op)
    expect(op[1]).toBe(op[0]); expect(op[2]).not.toBe(op[0])
  })

  it('socio que ya no lo es: «Cobrá la cuenta normal» y nada para confirmar', async () => {
    resp.club_socio_visita = () => ({ data: null, error: { code: 'P0001', message: 'No es socio activo: seguí con la cuenta normal, sin beneficio' } })
    await leer('SQCK2K7MA'); await tocar(/^Mesa 5,/); await listo(); fireEvent.click(boton())
    expect(await screen.findByText('Cobrá la cuenta normal')).toBeTruthy()
    expect(screen.queryByText(CONFIRMAR)).toBeNull()
    expect(boton('Me equivoqué de mesa').disabled).toBe(true)
  })
})

describe('Sin mesas para mostrar: se dice', () => {
  it('sin señal: ni mesas ni facturas inventadas; «Reintentar» trae la grilla', async () => {
    resp.club_pedidos_abiertos = () => { throw new TypeError('Failed to fetch') }
    await leer('SQCK2K7MA')
    expect(await screen.findByText(/Sin conexión: no se ven las mesas ni se puede registrar\. No quedó nada registrado\./)).toBeTruthy()
    expect(mesas()).toHaveLength(0)
    expect(enviados('club_facturas_recientes')).toHaveLength(0)
    resp.club_pedidos_abiertos = () => ({ data: PEDIDOS, error: null })
    fireEvent.click(screen.getByText('Reintentar'))
    await screen.findByLabelText(/^Mesa 1,/)
  })
  it('PoS atrasado: lo dice, muestra las facturas y deja volver a las mesas', async () => {
    resp.club_pedidos_abiertos = () => ({ data: null, error: { code: 'P0001', message: 'Puente sin datos: elegí la factura' } })
    await leer('SQCK2K7MA')
    expect(await screen.findByText(/El PoS está atrasado: no se sabe qué mesas están abiertas ahora/)).toBeTruthy()
    await screen.findByText(/₡1\.000 · Mesa 7/)
    resp.club_pedidos_abiertos = () => ({ data: PEDIDOS, error: null })
    fireEvent.click(screen.getByText('Volver a las mesas'))
    await screen.findByLabelText(/^Mesa 1,/)
  })
  it('«Actualizar»: mientras lee no hay botones viejos que tocar', async () => {
    await leer('SQCK2K7MA'); await screen.findByLabelText(/^Mesa 1,/)
    let soltar: (p: unknown[]) => void = () => {}
    resp.club_pedidos_abiertos = () => new Promise<R>(res => { soltar = p => res({ data: p, error: null }) })
    fireEvent.click(screen.getByText('Actualizar'))
    expect(mesas()).toHaveLength(0)
    await waitFor(() => expect(enviados('club_pedidos_abiertos')).toHaveLength(2))
    await act(async () => { soltar([ped('30', 'M', '30')]) })
    expect(mesas()).toHaveLength(1)
  })
})

it('una respuesta vieja que llega tarde no cambia la grilla debajo del dedo', async () => {
  const soltar: Array<(p: unknown[]) => void> = []
  resp.club_pedidos_abiertos = () => new Promise<R>(res => { soltar.push(p => res({ data: p, error: null })) })
  const set = vi.fn()
  const v = { modo: 'pedido' as const, pedido: '1', mesa: '1', total: 1000 }
  const { rerender } = render(<SelectorMesa v={v} set={set} />)          // un registro retomado: la mesa se ve antes que la lista
  fireEvent.click(screen.getByText('Me equivoqué de mesa'))
  expect(set).toHaveBeenCalledWith(null)
  rerender(<SelectorMesa v={null} set={set} />)
  await waitFor(() => expect(soltar).toHaveLength(2))
  await act(async () => { soltar[1]([ped('30', 'M', '30')]) })
  await act(async () => { soltar[0]([ped('31', 'M', '31'), ped('32', 'M', '32')]) })
  expect(mesas().map(b => b.dataset.pedido)).toEqual(['pedido:20260101:30'])
})

describe('La cámara', () => {
  it('se apaga si la app queda de fondo', async () => {
    render(<Escanear />); await screen.findByText('cámara abierta')
    const oculto = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    oculto.mockRestore()
    expect(lector.montados).toBe(0)
    expect(screen.getByText('📷 Tocá para escanear')).toBeTruthy()
  })
  const reloj = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }
  it('abre sola, se apaga al minuto sin uso y vuelve con un toque', async () => {
    render(<Escanear />); await screen.findByText('cámara abierta'); cleanup()
    vi.useFakeTimers()
    render(<Escanear />); await reloj(0)
    expect(lector.montados).toBe(1)
    await reloj(CAMARA_SIN_USO_MS - 1)
    expect(lector.montados).toBe(1)
    await reloj(1)
    expect(lector.montados).toBe(0)
    expect(CAMARA_SIN_USO_MS).toBe(60_000)
    fireEvent.click(screen.getByText('📷 Tocá para escanear')); await reloj(0)
    expect(lector.montados).toBe(1)
  })
  it('se apaga al leer y no vuelve a leer el mismo QR encima del resultado; «Escanear otro» la abre', async () => {
    await leer('PRBACDEFGH'); await tocar(/^Mesa 5,/)
    expect(lector.montados).toBe(0)
    await listo(); fireEvent.click(boton())
    await screen.findByText('Listo · Mesa 5 · Salón')
    expect(lector.montados).toBe(0)
    fireEvent.click(screen.getByText('📷 Escanear otro'))
    await screen.findByText('cámara abierta')
    expect(screen.queryByText('Listo · Mesa 5 · Salón')).toBeNull()
  })
  it('socio: «Escanear otro» cierra la ficha y vuelve con la cámara abierta', async () => {
    await leer('SQCK2K7MA'); await tocar(/^Mesa 5,/)
    fireEvent.click(screen.getByText('Escanear otro'))
    await screen.findByText('cámara abierta')
    expect(registros()).toEqual([])
  })
  it('sin permiso: lo dice y quedan el código a mano y la búsqueda', async () => {
    render(<Escanear />); await screen.findByText('cámara abierta')
    await waitFor(() => expect(lector.falla).toBeTruthy())
    act(() => lector.falla!('No se pudo abrir la cámara: revisá el permiso.'))
    expect(screen.getByText(/revisá el permiso\. Escribí el código o buscá por nombre/)).toBeTruthy()
    expect(screen.getByLabelText(/Código a mano/)).toBeTruthy(); expect(screen.getByLabelText(/Buscar referente/)).toBeTruthy()
    expect(lector.montados).toBe(0)
    fireEvent.click(screen.getByText('📷 Probar la cámara otra vez'))
    await screen.findByText('cámara abierta')
  })
  it('al anotar un socio nuevo se apaga: un QR a la vista no borra el formulario', async () => {
    render(<Escanear />); await screen.findByText('cámara abierta')
    fireEvent.click(screen.getByText(/Nuevo socio/))
    expect(lector.montados).toBe(0)
    expect(screen.getByText('Nombre y apellido')).toBeTruthy()
  })
})
