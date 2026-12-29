// @vitest-environment happy-dom
// 339 · la tablet pide solo lo que toca: lunes, día 1, sin reglas, sin señal, regla que cambia con algo tecleado y reconteo a ciegas. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import './sinFrenoToques.testutil'
import { ConteoFlujo, type FuenteConteo } from './ConteoFlujo'
import { almacenMemoria } from './colaConteo'
import { guardarBorrador, guardarCatalogo, leerBorrador } from './almacenAparato'
import { NO_HAY, parsearCatalogo, VACIO } from './conteoLogica'
import { servidorFalso } from './servidorFalso.testutil'
import { parsearVer } from './cierreLogica'
import { CerrarConteo } from './CerrarConteo'

const F1 = '2027-02-01'
const no = (id: string, nunca = false, proxima: string | null = nunca ? null : F1) => ({ id, nunca, proxima })
const p = (id: string, orden: number) => ({ id, nombre: `Prod ${id}`, unidad: 'botella', orden })
const LUNES = [{ fecha: '2027-01-04', productos: [no('m'), no('m2'), no('b'), no('n', true)] }, { fecha: '2027-01-11', productos: [no('m'), no('m2'), no('b'), no('n', true)] }]
const crudo = (extra: Record<string, unknown> = {}) => ({
  local: 'l', area: 'cocina', hoy: '2027-01-04', fecha_conteo: '2027-01-04', abierta: true, acepta_no_esta: true, empleados: [{ id: 'e', nombre: 'Ana P.' }], no_tocan: LUNES as unknown,
  lugares: [{ id: 'A', nombre: 'Mesada', orden: 1, envio: null, productos: [p('p', 1), p('m', 2), p('n', 3), p('q', 4), p('m2', 5)] }, { id: 'B', nombre: 'Bodega', orden: 2, envio: null, productos: [p('b', 1)] },
    { id: 'C', nombre: 'Cámara', orden: 3, envio: null, productos: [p('s', 1)] }], ...extra })
type U = ReturnType<typeof userEvent.setup>
function montar(extra: Record<string, unknown> = {}, masFuente: Partial<FuenteConteo> = {}) {
  const c = crudo(extra), srv = servidorFalso(c as never)
  let n = 0
  const u = userEvent.setup()
  const fuente: FuenteConteo = { modo: 'aparato', local: 'l', areas: ['cocina'], almacen: almacenMemoria(), cadaMs: 0, esperaListaMs: 50, catalogo: srv.catalogo, enviar: srv.enviar,
    vezPasada: async () => ({ ok: true, data: { fuera: false, fecha: null, cantidad: null } }), nuevoId: () => `id${++n}`, ahora: () => new Date(), ...masFuente }
  return { u, srv, c, ...render(<ConteoFlujo fuente={fuente} />) }
}
const releer = async () => { await act(async () => { window.dispatchEvent(new Event('online')); await new Promise(r => setTimeout(r, 20)) }) }
const boton = (name: string | RegExp) => screen.getByRole('button', { name })
const entrar = async (u: U) => { await u.click(await screen.findByRole('button', { name: 'Ana P.' })) }
const abrir = async (u: U, lugar: RegExp) => { await u.click(boton(lugar)); await screen.findByTestId('pantalla-lugar') }
const teclear = async (u: U, x: string) => { for (const d of x) await u.click(boton(d)) }
const renglones = () => [...document.querySelectorAll('[data-testid^="renglon-"]')].map(x => x.getAttribute('data-testid')!.slice(8))
const titulo = () => screen.getByTestId('titulo-conteo').textContent
const lineas = (srv: ReturnType<typeof servidorFalso>) => srv.recibidos.map(i => [i.envio.lugar_id, i.envio.tipo, ...i.envio.lineas.map(l => `${l.producto_id}=${l.cantidad}`)].join(' '))

beforeEach(() => { localStorage.clear(); vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-04T14:00:00Z') }) })
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('un lunes', () => {
  it('título, solo lo que toca, y lo demás plegado con la fecha en que toca', async () => {
    const { u } = montar(); await entrar(u)
    expect(titulo()).toBe('Conteo del lunes · 3 productos'); expect(screen.getByText('Lunes 4 de enero')).toBeTruthy()
    await abrir(u, /Mesada/)
    expect(renglones()).toEqual(['p', 'q'])
    expect(screen.getByTestId('hoy-no').textContent).toContain('Hoy no se cuentan 2: tocan el lunes 1 de febrero.')
    await u.click(boton(/Hoy no se cuentan 2/)); expect(renglones()).toEqual(['p', 'q', 'm', 'm2'])
    expect(within(screen.getByTestId('hoy-no')).queryByRole('button', { name: /No hay|No está/ })).toBeNull()      // vacío no falta: no pide respuesta
    expect(document.body.textContent).not.toMatch(/Prod n|frecuencia|ancla|parcial/i)
  })
  it('se termina sin lo que no toca, y eso no viaja (ni como 0)', async () => {
    const { u, srv } = montar(); await entrar(u); await abrir(u, /Mesada/)
    await teclear(u, '5'); await u.click(boton('Listo ›')); await teclear(u, '3'); await u.click(boton('Listo ›'))
    expect(boton(/Guardar y seguir → Cámara/)).toBeTruthy()      // Bodega no tiene nada hoy: no se pasa por ahí
    await u.click(screen.getByTestId('guardar-seguir')); await waitFor(() => expect(screen.getByText('Cámara')).toBeTruthy()); await screen.findByTestId('prod-s')
    await teclear(u, '1'); await u.click(screen.getByTestId('guardar-seguir'))
    expect((await screen.findByTestId('estado-A')).textContent).toBe('Guardado (2 de 2)')
    await u.click(boton(/^Terminar conteo/)); expect(screen.getByTestId('terminar-resumen').textContent).toBe('Contados 2 de 2 lugares.')
    expect(screen.getByTestId('terminar-libres').textContent).toBe('Hoy no toca nada en Bodega: no falta.'); expect(screen.queryByTestId('sin-responder')).toBeNull()
    expect(document.body.textContent).not.toMatch(/sin contar|sin cantidad/)
    await u.click(boton('Sí, terminé')); await waitFor(() => expect(srv.vigentes.get('A')?.tipo).toBe('completo'))
    expect(lineas(srv)).toEqual(['A parcial p=5 q=3', 'C parcial s=1', 'A completo', 'C completo'])
  })
  it('contar uno que hoy no tocaba vale: suma en el lugar y en el título, y sale', async () => {
    const { u, srv } = montar(); await entrar(u); await abrir(u, /Mesada/)
    await u.click(boton(/Hoy no se cuentan 2/)); await u.click(screen.getByTestId('prod-m')); await teclear(u, '7'); await u.click(boton('Listo ›'))
    expect(screen.getByTestId('hoy-no').textContent).toContain('Hoy no se cuenta 1: toca el lunes 1 de febrero.'); expect(screen.getByTestId('hoy-no').textContent).toContain('1 que no tocaba ya está anotado.')
    await u.click(screen.getByTestId('guardar-seguir'))      // empezó el lugar: pide lo que toca, nunca m2 ni n
    expect([...document.querySelectorAll('[data-testid^="falta-"]')].map(x => x.getAttribute('data-testid'))).toEqual(['falta-p', 'falta-q'])
    await u.click(boton(/guardar a medias/)); await screen.findByTestId('prod-s'); await u.click(boton('‹ Lugares'))
    expect((await screen.findByTestId('estado-A')).textContent).toBe('Guardado (1 de 3)'); expect(titulo()).toBe('Conteo del lunes · 4 productos'); expect(lineas(srv)).toEqual(['A parcial m=7'])
  })
  it('un lugar donde hoy no toca nada se nombra en una línea y se puede contar igual', async () => {
    const { u, srv } = montar(); await entrar(u)
    expect(screen.queryByTestId('estado-B')).toBeNull(); await u.click(boton(/Hoy no toca nada en Bodega\./)); await abrir(u, /Bodega.*Contar igual/)
    expect(screen.getByTestId('nada-hoy').textContent).toContain('Hoy no toca contar nada acá'); expect(renglones()).toEqual(['b'])
    await u.click(screen.getByTestId('prod-b')); await teclear(u, '2'); await u.click(screen.getByTestId('guardar-seguir')); await waitFor(() => expect(lineas(srv)).toEqual(['B parcial b=2']))
    await screen.findByTestId('prod-s'); await u.click(boton('‹ Lugares')); expect((await screen.findByTestId('estado-B')).textContent).toBe('Guardado (1 de 1)')
  })
  it('al terminar con algo sin responder, pide solo lo que toca', async () => {
    const { u } = montar(); await entrar(u); await abrir(u, /Mesada/); await teclear(u, '5'); await u.click(screen.getByTestId('guardar-seguir')); await u.click(boton(/guardar a medias/)); await screen.findByTestId('prod-s'); await u.click(boton('‹ Lugares'))
    await u.click(await screen.findByRole('button', { name: /^Terminar conteo/ })); expect([...document.querySelectorAll('[data-testid^="falta-"]')].map(x => x.getAttribute('data-testid'))).toEqual(['falta-q'])
    expect(screen.getByTestId('terminar-A').textContent).toBe('Mesada: Guardado (1 de 2) · 1 sin cantidad'); expect((boton('Sí, terminé') as HTMLButtonElement).disabled).toBe(true)
  })
  it('con un lugar ya aprobado no se dice un total que podría no ser el del cierre', async () => {
    const { u, srv } = montar(); await entrar(u); expect(titulo()).toBe('Conteo del lunes · 3 productos')
    srv.vigentes.set('A', { tipo: 'completo', lineas: new Map(), aprobado: true }); await releer()
    await waitFor(() => expect(titulo()).toBe('Conteo del lunes')); expect(boton(/Mesada/).textContent).toBe('MesadaAprobado: no se vuelve a contar')
  })
  it('buscando: lo de otro día sale marcado y se abre; lo que no se cuenta lo dice', async () => {
    const { u } = montar(); await entrar(u); await abrir(u, /Mesada/); await u.click(boton(/Buscar producto/))
    await u.type(screen.getByRole('searchbox'), 'prod n'); expect(screen.getByTestId('buscador-resumen').textContent).toBe('Prod n: no se cuenta.')
    await u.clear(screen.getByRole('searchbox')); await u.type(screen.getByRole('searchbox'), 'm2'); expect(screen.getByTestId('prod-m2').textContent).toContain('hoy no toca')
    await u.click(screen.getByTestId('prod-m2')); expect(renglones()).toEqual(['p', 'q', 'm', 'm2'])      // se abrió lo plegado, con el producto a la vista
  })
})

describe('el día 1', () => {
  it('toca todo menos lo que no se cuenta, en su orden y sin nada plegado', async () => {
    const { u } = montar({ hoy: F1, fecha_conteo: F1, no_tocan: [{ fecha: F1, productos: [no('n', true)] }, { fecha: '2027-02-08', productos: LUNES[1].productos }] }); await entrar(u)
    expect(titulo()).toBe('Conteo de fin de mes · 6 productos'); expect(screen.queryByTestId('lugares-no-tocan')).toBeNull(); expect(screen.getByTestId('estado-B').textContent).toBe('Sin contar')
    await abrir(u, /Mesada/); expect(renglones()).toEqual(['p', 'm', 'q', 'm2']); expect(screen.queryByTestId('hoy-no')).toBeNull()
  })
})

describe('sin reglas o con una base vieja', () => {
  it('nada de lo nuevo aparece y se pide todo', async () => {
    const { u } = montar({ no_tocan: undefined }); await entrar(u)
    expect(screen.getByText('Conteo de apertura · Lunes 4 de enero')).toBeTruthy(); expect(screen.queryByTestId('titulo-conteo')).toBeNull()
    expect(document.body.textContent).toContain('1 productos'); await abrir(u, /Mesada/); expect(renglones()).toEqual(['p', 'm', 'n', 'q', 'm2']); expect(document.body.textContent).not.toMatch(/hoy no/i)
  })
})

describe('sin señal', () => {
  const lunes31 = { hoy: '2027-05-31', fecha_conteo: '2027-05-31', no_tocan: [{ fecha: '2027-05-31', productos: [no('m', false, '2027-06-01'), no('m2', false, '2027-06-01'), no('b', false, '2027-06-01'), no('n', true)] }, { fecha: '2027-06-01', productos: [no('n', true)] }] }
  it('con la lista del lunes 31, el martes 1 pide también los de una vez al mes', async () => {
    guardarCatalogo('aparato', parsearCatalogo(crudo(lunes31))!); vi.setSystemTime(new Date('2027-06-01T12:00:00Z'))
    const m = montar(lunes31); m.srv.senal(false); await entrar(m.u)
    expect(titulo()).toBe('Conteo de fin de mes · 6 productos'); await abrir(m.u, /Mesada/); expect(renglones()).toEqual(['p', 'm', 'q', 'm2']); expect(screen.getByText('Cocina · Martes 1 de junio')).toBeTruthy()
  })
  it('con la lista del domingo, el lunes sigue sin abrir (ya era así): no se empeora ni se pierde lo tecleado', async () => {
    const domingo = { hoy: '2027-01-10', abierta: false }
    const v = { empleado_id: 'e', valores: { p: { ...VACIO, cantidad: 4 } }, actualizado: '', v: 2 as const }; guardarBorrador('aparato', 'l', 'A', '2027-01-04', v)
    guardarCatalogo('aparato', parsearCatalogo(crudo(domingo))!); vi.setSystemTime(new Date('2027-01-11T12:00:00Z'))
    for (const no_tocan of [undefined, LUNES]) {
      guardarCatalogo('aparato', parsearCatalogo(crudo({ ...domingo, no_tocan }))!); const m = montar(domingo); m.srv.senal(false); await entrar(m.u)
      expect(screen.getByText('Este conteo no está abierto.')).toBeTruthy(); expect((boton(/Mesada/) as HTMLButtonElement).disabled).toBe(true)
      expect(screen.getByTestId('no-entraron').textContent).toContain('Prod p: 4'); cleanup()
    }
    expect(leerBorrador('aparato', 'l', 'A', '2027-01-04')).toEqual(v)
  })
  it('un borrador del conteo anterior no se borra al cambiar la fecha', async () => {
    const v = { empleado_id: 'e', valores: { m: { ...VACIO, cantidad: 4 } }, actualizado: '', v: 2 as const }; guardarBorrador('aparato', 'l', 'A', '2026-12-28', v)
    const { u } = montar(); await entrar(u); await abrir(u, /Mesada/); await teclear(u, '5'); await u.click(screen.getByTestId('guardar-seguir'))
    expect(leerBorrador('aparato', 'l', 'A', '2026-12-28')).toEqual(v)
  })
})

describe('la regla cambia con algo tecleado', () => {
  it('con el lugar abierto: el número sigue a la vista y sale, aunque ya no se cuente', async () => {
    const { u, c, srv } = montar(); await entrar(u); await abrir(u, /Mesada/); await teclear(u, '5')
    c.no_tocan = LUNES.map(f => ({ ...f, productos: [...f.productos, no('p', true)] })); await releer()
    await waitFor(() => expect(screen.getByTestId('sobran').textContent).toContain('Prod p')); expect(screen.getByTestId('valor-p').textContent).toContain('5')
    await u.click(screen.getByTestId('prod-q')); expect(screen.getByTestId('valor-p').textContent).toContain('5'); await teclear(u, '2')
    await u.click(screen.getByTestId('guardar-seguir')); await waitFor(() => expect(lineas(srv)).toEqual(['A parcial p=5 q=2']))
  })
  it('con la app cerrada: el borrador de un lugar donde ya no toca nada no se esconde', async () => {
    guardarBorrador('aparato', 'l', 'B', '2027-01-04', { empleado_id: 'e', valores: { b: NO_HAY }, actualizado: '', v: 2 })
    const { u } = montar({ no_tocan: LUNES.map(f => ({ ...f, productos: [no('b', true)] })) }); await entrar(u)
    expect(screen.getByTestId('estado-B').textContent).toBe('Hoy no toca nada'); await abrir(u, /Bodega/); expect(screen.getByTestId('valor-b').textContent).toContain('0')
  })
  it('un lugar terminado al que le vuelve a tocar algo lo dice y se puede completar', async () => {
    const { u, c, srv } = montar(); await srv.enviar({ id: 'z', envio: { id: 'z', lugar_id: 'A', empleado_id: 'e', tipo: 'completo', enviado_en: '2027-01-04T13:00:00Z', lineas: ['p', 'q'].map(x => ({ producto_id: x, cantidad: 1, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: false })) } } as never)
    await entrar(u); await waitFor(() => expect(screen.getByTestId('estado-A').textContent).toBe('Terminado')); expect(screen.queryByTestId('volvio-A')).toBeNull()
    c.no_tocan = LUNES.map((f, i) => (i === 0 ? { ...f, productos: [no('m2'), no('b'), no('n', true)] } : f)); await releer()
    await waitFor(() => expect(screen.getByTestId('estado-A').textContent).toBe('Guardado (2 de 3)')); expect(screen.getByTestId('volvio-A').textContent).toBe('Cambió lo que se cuenta hoy: falta contar Prod m.')
    await abrir(u, /Mesada/); expect(renglones()).toContain('m')
  })
})

describe('reconteo a ciegas (323)', () => {
  it.each(['m', 'n'])('pedir recontar %s: la tablet ve lo mismo si antes hubo número, «no está» o nada', async q => {
    const fotos: string[] = []
    for (const como of ['num', 'no', 'nada']) {
      localStorage.clear()
      const { u, srv, container } = montar(), linea = (x: string, cantidad: number) => ({ producto_id: x, cantidad, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: false })
      await srv.enviar({ id: 'z', envio: { id: 'z', lugar_id: 'A', empleado_id: 'e', tipo: 'completo', enviado_en: '2027-01-04T13:00:00Z', lineas: [linea('p', 1), linea('q', 2), ...(como === 'num' ? [linea(q, 77)] : [])], ...(como === 'no' ? { no_esta: [q] } : {}) } } as never)
      srv.pedir('A', [q]); await releer(); await entrar(u); await waitFor(() => expect(screen.getByTestId('estado-A').textContent).toBe('↺ Volver a contar')); let foto = container.innerHTML
      await abrir(u, /Mesada/); expect(renglones()).toEqual([q]); expect(screen.getByTestId('reconteo-a-ciegas')).toBeTruthy(); foto += container.innerHTML; await u.click(boton('‹ Lugares')); foto += container.innerHTML
      expect(foto).not.toMatch(/77|ya está anotado|ya no se cuenta/i); fotos.push(foto); cleanup()
    }
    expect(fotos[1]).toBe(fotos[0]); expect(fotos[2]).toBe(fotos[0])
  })
})

it('«Cerrar conteo» dice lo que no tocaba, con los números de la base', async () => {
  const ver = parsearVer({ disponible: true, fecha: '2027-01-04', huella: 'h', se_puede_contar: true, jefes: [{ id: 'e', nombre: 'Ana P.' }], resumen: { total: 66, contados: 66, lugares_total: 1, lugares_contados: 1, no_tocaban: 12, proximo_mensual: F1, lugares_no_tocan: ['Bodega'],
    aparte: [], lugares: [{ id: 'A', nombre: 'Mesada', estado: 'listo', total: 66, contados: 66, faltan: [] }] } })
  render(<CerrarConteo area="cocina" fuente={{ ver: async () => ({ ok: true, data: ver }), cerrar: async () => ({ ok: false, error: '' }), correo: async () => true }} empleado="e" nuevoId={() => 'i'} mandar={async () => ({ cola: [], rechazados: [], borradores: [] })} marcas={new Set()} onMarcas={() => {}} onCerrado={() => {}} onVolver={() => {}} />)
  expect((await screen.findByTestId('cierre-cuenta')).textContent).toContain('66 de 66 productos')
  expect(screen.getAllByTestId('cierre-no-tocaba').map(x => x.textContent)).toEqual(['12 productos no tocaban y no faltan: se cuentan el lunes 1 de febrero.', 'No había nada que contar en Bodega.'])
  expect(boton('Cerrar conteo')).toBeTruthy(); expect(screen.getByText('Está todo contado.')).toBeTruthy()
})
