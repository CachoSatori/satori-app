// @vitest-environment happy-dom
// 267 · ronda 3 (verificador, 14-dic). Render real contra una «base» en memoria que decide «más nuevo» como la 267.
//   1. Reloj del aparato corrido ±5 min: la cola manda `reloj_aparato` (reloj del aparato AL MANDAR) y la base usa la hora
//      del servidor menos lo que el dato esperó en el aparato. Ni una tablet adelantada pisa una corrección de otro, ni
//      una atrasada pierde la suya.
//   2. Nada se descarta en silencio: lo que la base no guardó («descartadas») se avisa con el producto y «había un dato
//      más nuevo», y el aviso sigue tras cerrar y abrir la app hasta «Entendido».
//   3. Offline: si la cola del aparato no guardó la línea, el borrador NO se vacía (ni en «Guardar y seguir» ni en
//      «Terminar conteo») y se avisa.
// Datos e ids ficticios.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import './sinFrenoToques.testutil'
import { ConteoFlujo, NO_SE_GUARDO_EN_APARATO, type FuenteConteo } from './ConteoFlujo'
import { almacenMemoria, type AlmacenCola } from './colaConteo'
import { servidorFalso } from './servidorFalso.testutil'

const CRUDO = {
  local: 'local-ficticio', area: 'barra', hoy: '2026-12-14', fecha_conteo: '2026-12-14', abierta: true,
  empleados: [{ id: 'e1', nombre: 'Ana P.' }],
  lugares: [
    { id: 'L1', nombre: 'Heladera ficticia', orden: 1, envio: null, productos: [
      { id: 'p1', nombre: 'Ron ficticio', unidad: 'botella', orden: 1 },
      { id: 'p2', nombre: 'Vino ficticio', unidad: 'botella', orden: 2 }] },
    { id: 'L2', nombre: 'Bodega ficticia', orden: 2, envio: null, productos: [
      { id: 'p4', nombre: 'Agua ficticia', unidad: 'botella', orden: 1 }] },
  ],
}
const MIN = 60_000
const BORRADOR_L1 = 'inv.conteo.borrador:aparato:local-ficticio:L1:2026-12-14'

let srv: ReturnType<typeof servidorFalso>
let n: number
/** Hora «real» (la del servidor), en ms. El aparato la ve corrida `corrido` ms. */
let real: number
const hora = (hhmm: string) => Date.parse(`2026-12-14T${hhmm}:00-06:00`)
function pasa(hhmm: string) { real = hora(hhmm); srv.relojServidor(new Date(real).toISOString()) }
function fuente(corrido: number, almacen: AlmacenCola = almacenMemoria()): FuenteConteo {
  return {
    modo: 'aparato', local: 'local-ficticio', areas: ['barra'], almacen, cadaMs: 0,
    catalogo: () => srv.catalogo(),
    vezPasada: async () => ({ ok: true, data: { fuera: false, fecha: null, cantidad: null } }),
    enviar: i => srv.enviar(i),
    nuevoId: () => `00000000-0000-4000-8267-${String(++n).padStart(12, '0')}`,
    ahora: () => new Date(real + corrido),
  }
}
const u = () => userEvent.setup()
async function entrar(us: ReturnType<typeof userEvent.setup>, lugar = /Heladera ficticia/) {
  const ana = screen.queryByRole('button', { name: 'Ana P.' }) ?? await screen.findByRole('button', { name: 'Ana P.' }).catch(() => null)
  if (ana) await us.click(ana)
  await us.click(await screen.findByRole('button', { name: lugar })); await screen.findByTestId('pantalla-lugar')
}
async function contar(us: ReturnType<typeof userEvent.setup>, prod: string, t: string) {
  await us.click(screen.getByTestId(`prod-${prod}`))
  for (let i = 0; i < 3; i++) await us.click(screen.getByRole('button', { name: 'borrar' }))
  for (const d of t) await us.click(screen.getByRole('button', { name: d }))
  await us.click(screen.getByRole('button', { name: 'Listo ›' }))
}
const guardar = (us: ReturnType<typeof userEvent.setup>) => us.click(screen.getByTestId('guardar-seguir'))
const cantidad = (lugar: string, p: string) => srv.vigentes.get(lugar)?.lineas.get(p)?.cantidad

beforeEach(() => { srv = servidorFalso(CRUDO); n = 0; pasa('19:00'); localStorage.clear() })
afterEach(() => cleanup())

describe('1 · el reloj del aparato no decide qué dato es más nuevo', () => {
  it('tablet ADELANTADA 5 min, sin señal: su envío viejo NO pisa la corrección que otro aparato hizo después, y lo avisa', async () => {
    const us = u()
    const f = fuente(+5 * MIN)
    render(<ConteoFlujo fuente={f} />)
    await entrar(us)
    srv.senal(false)
    await contar(us, 'p1', '5')                       // 19:00 real (la tablet dice 19:05)
    await guardar(us)
    await screen.findByText('Bodega ficticia', { selector: '.cnt-area' })
    srv.corregirDesdeOtro('L1', 'p1', 3, new Date(hora('19:03')).toISOString())   // otro aparato, 19:03 real
    pasa('19:10')
    srv.senal(true)
    await us.click(screen.getByRole('button', { name: 'Probar ahora' }))
    await screen.findByTestId(/^descarte-/)
    // cada intento lleva el reloj del aparato AL MANDAR: el último, 19:15 en la tablet (no el de cuando se guardó)
    expect(srv.recibidos.at(-1)!.envio.reloj_aparato).toBe(new Date(hora('19:15')).toISOString())
    expect(cantidad('L1', 'p1')).toBe(3)
    const aviso = await screen.findByTestId('descarte-00000000-0000-4000-8267-000000000001')
    expect(aviso.textContent).toMatch(/Heladera ficticia: una respuesta no se guardó: había un dato más nuevo/)
    expect(within(aviso).getByText('Ron ficticio').closest('li')!.textContent).toBe('Ron ficticio: había un dato más nuevo.')
  })

  it('aparato ATRASADO 5 min, en línea: su corrección (posterior) SÍ pisa la de otro aparato, sin aviso', async () => {
    srv.corregirDesdeOtro('L1', 'p1', 12, new Date(hora('18:59')).toISOString())
    const us = u()
    render(<ConteoFlujo fuente={fuente(-5 * MIN)} />)
    await entrar(us)
    await contar(us, 'p1', '3')                       // 19:00 real (el aparato dice 18:55)
    await guardar(us)
    await waitFor(() => expect(srv.recibidos).toHaveLength(1))
    expect(cantidad('L1', 'p1')).toBe(3)
    expect(screen.queryByText(/había un dato más nuevo/)).toBeNull()
  })

  it('aparato ATRASADO 5 min, sin señal: lo de la cola llega tarde y no pisa lo más nuevo (también avisa)', async () => {
    const us = u()
    render(<ConteoFlujo fuente={fuente(-5 * MIN)} />)
    await entrar(us)
    srv.senal(false)
    await contar(us, 'p2', '8')                       // 19:00 real (el aparato dice 18:55)
    await guardar(us)
    await screen.findByText('Bodega ficticia', { selector: '.cnt-area' })
    srv.corregirDesdeOtro('L1', 'p2', 2, new Date(hora('19:02')).toISOString())
    pasa('19:20')
    srv.senal(true)
    await us.click(screen.getByRole('button', { name: 'Probar ahora' }))
    await screen.findByTestId(/^descarte-/)
    expect(cantidad('L1', 'p2')).toBe(2)
  })
})

describe('2 · nada se descarta en silencio', () => {
  it('el aviso sigue al cerrar y abrir la app, y se va con «Entendido»', async () => {
    const us = u()
    const alm = almacenMemoria()
    const f = fuente(+5 * MIN, alm)
    render(<ConteoFlujo fuente={f} />)
    await entrar(us)
    srv.senal(false)
    await contar(us, 'p1', '5')
    await guardar(us)
    await screen.findByText('Bodega ficticia', { selector: '.cnt-area' })
    srv.corregirDesdeOtro('L1', 'p1', 3, new Date(hora('19:03')).toISOString())
    pasa('19:10')
    srv.senal(true)
    await us.click(screen.getByRole('button', { name: 'Probar ahora' }))
    await screen.findByText('Ron ficticio')
    cleanup()
    render(<ConteoFlujo fuente={f} />)
    const aviso = await screen.findByTestId(/^descarte-/)
    expect(aviso.textContent).toMatch(/había un dato más nuevo/)
    await us.click(within(aviso).getByRole('button', { name: 'Entendido' }))
    expect(screen.queryByTestId(/^descarte-/)).toBeNull()
    cleanup()
    render(<ConteoFlujo fuente={f} />)
    await screen.findByRole('button', { name: 'Ana P.' })
    expect(screen.queryByTestId(/^descarte-/)).toBeNull()
  })
})

/** Una cola que no guarda nada (almacenamiento lleno o bloqueado): `guardar` falla callado, como localStorage lleno. */
const colaQueNoGuarda = (): AlmacenCola => ({ leer: () => [], guardar: () => { /* QuotaExceeded tragado */ } })

describe('3 · offline: el borrador se vacía solo si la línea quedó en la cola', () => {
  it('«Guardar y seguir» con la cola sin guardar: el borrador queda, se sigue en el lugar y se avisa', async () => {
    const us = u()
    render(<ConteoFlujo fuente={fuente(0, colaQueNoGuarda())} />)
    await entrar(us)
    await contar(us, 'p1', '4')
    await guardar(us)
    expect(await screen.findByText(NO_SE_GUARDO_EN_APARATO)).toBeTruthy()
    expect(screen.getByTestId('pantalla-lugar')).toBeTruthy()
    expect(screen.getByText('Heladera ficticia', { selector: '.cnt-area' })).toBeTruthy()
    expect(JSON.parse(localStorage.getItem(BORRADOR_L1)!).valores.p1.cantidad).toBe(4)
    expect((screen.getByTestId('guardar-seguir') as HTMLButtonElement).disabled).toBe(false)
  })

  it('«Terminar conteo» con la cola sin guardar: el borrador queda y el área NO queda terminada', async () => {
    const us = u()
    render(<ConteoFlujo fuente={fuente(0, colaQueNoGuarda())} />)
    await entrar(us)
    await contar(us, 'p1', '4')
    await us.click(screen.getByRole('button', { name: '‹ Lugares' }))
    await us.click(await screen.findByRole('button', { name: 'Terminar conteo de Barra' }))
    await us.click(screen.getByRole('button', { name: 'Sí, terminé' }))
    expect(await screen.findByText(NO_SE_GUARDO_EN_APARATO)).toBeTruthy()
    expect(JSON.parse(localStorage.getItem(BORRADOR_L1)!).valores.p1.cantidad).toBe(4)
    expect(screen.queryByText('Conteo de Barra terminado hoy en este aparato.')).toBeNull()
  })
})
