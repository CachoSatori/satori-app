// @vitest-environment happy-dom
// 267 · ronda 2 (verificador + dueño, 14-dic). Render real con una «base» en memoria que fusiona como la 267.
//   A1: al abrir un lugar, lo que vino de la base NO va al borrador: si otro aparato lo corrige (12 → 3), este muestra 3
//       y no vuelve a mandar su 12.  A2: en «+ Sumar» no está «No hay (0)».  A3: un parcial guardado no vuelve a salir
//       desde el borrador (prod 14-dic, 14:30), y un borrador del formato viejo no tapa lo que ya está en la base.
//   B1: lo contado siempre se ve (al volver a entrar y tras cerrar y abrir la app, con y sin señal).  B2: un solo botón
//       «Guardar y seguir → <siguiente>».  B3: «Terminar conteo de <área>» con confirmación.  B4: estado por lugar.
// Datos e ids ficticios.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import './sinFrenoToques.testutil'
import { ConteoFlujo, RECONTEO_A_MEDIAS, type FuenteConteo } from './ConteoFlujo'
import { almacenMemoria, type AlmacenCola } from './colaConteo'
import { servidorFalso } from './servidorFalso.testutil'

const CRUDO = {
  local: 'local-ficticio', area: 'barra', hoy: '2026-12-14', fecha_conteo: '2026-12-14', abierta: true,
  empleados: [{ id: 'e1', nombre: 'Ana P.' }],
  lugares: [
    { id: 'L1', nombre: 'Heladera ficticia', orden: 1, envio: null, productos: [
      { id: 'p1', nombre: 'Ron ficticio', unidad: 'botella', orden: 1 },
      { id: 'p2', nombre: 'Vino ficticio', unidad: 'botella', orden: 2 },
      { id: 'p3', nombre: 'Jugo ficticio', unidad: 'botella', orden: 3 }] },
    { id: 'L2', nombre: 'Bodega ficticia', orden: 2, envio: null, productos: [
      { id: 'p4', nombre: 'Agua ficticia', unidad: 'botella', orden: 1 },
      { id: 'p5', nombre: 'Soda ficticia', unidad: 'botella', orden: 2 }] },
    { id: 'L3', nombre: 'Repisa ficticia', orden: 3, envio: null, productos: [
      { id: 'p6', nombre: 'Licor ficticio', unidad: 'botella', orden: 1 }] },
  ],
}

let srv: ReturnType<typeof servidorFalso>
let n: number
let reloj: number
function fuente(almacen: AlmacenCola = almacenMemoria()): FuenteConteo {
  return {
    modo: 'aparato', local: 'local-ficticio', areas: ['barra'], almacen, cadaMs: 0,
    catalogo: () => srv.catalogo(),
    vezPasada: async () => ({ ok: true, data: { fuera: false, fecha: null, cantidad: null } }),
    enviar: i => srv.enviar(i),
    nuevoId: () => `00000000-0000-4000-8267-${String(++n).padStart(12, '0')}`,
    // cada envío, un minuto después del anterior (el orden importa para A3)
    ahora: () => new Date(Date.UTC(2026, 11, 14, 19, reloj++)),
  }
}
const u = () => userEvent.setup()
async function entrar(us: ReturnType<typeof userEvent.setup>, lugar = /Heladera ficticia/) {
  const ana = screen.queryByRole('button', { name: 'Ana P.' }) ?? await screen.findByRole('button', { name: 'Ana P.' }).catch(() => null)
  if (ana) await us.click(ana)
  await us.click(await screen.findByRole('button', { name: lugar })); await screen.findByTestId('pantalla-lugar')
}
async function teclear(us: ReturnType<typeof userEvent.setup>, t: string) {
  for (const d of t) await us.click(screen.getByRole('button', { name: d }))
}
async function contar(us: ReturnType<typeof userEvent.setup>, prod: string, t: string) {
  await us.click(screen.getByTestId(`prod-${prod}`))
  await us.click(screen.getByRole('button', { name: 'borrar' }))
  await us.click(screen.getByRole('button', { name: 'borrar' }))
  await us.click(screen.getByRole('button', { name: 'borrar' }))
  await teclear(us, t)
  await us.click(screen.getByRole('button', { name: 'Listo ›' }))
}
const guardar = (us: ReturnType<typeof userEvent.setup>) => us.click(screen.getByTestId('guardar-seguir'))
const valor = (p: string) => screen.getByTestId(`valor-${p}`).textContent ?? ''

beforeEach(() => { srv = servidorFalso(CRUDO); n = 0; reloj = 0; localStorage.clear() })
afterEach(() => cleanup())

describe('A1 · lo que vino de la base no se guarda como tecleado en este aparato', () => {
  it('otro aparato corrige 12 → 3: al volver a entrar se ve 3 y el próximo «Guardar» NO manda el 12 viejo', async () => {
    srv.corregirDesdeOtro('L1', 'p1', 12, '2026-12-14T19:00:00Z')
    const us = u()
    const f = fuente()
    render(<ConteoFlujo fuente={f} />)
    await entrar(us)
    expect(valor('p1')).toMatch(/^12/)
    // solo se mira; se vuelve a Lugares
    await us.click(screen.getByRole('button', { name: '‹ Lugares' }))
    expect(localStorage.getItem('inv.conteo.borrador:aparato:local-ficticio:L1:2026-12-14')).toBeNull()
    srv.corregirDesdeOtro('L1', 'p1', 3, '2026-12-14T19:30:00Z')       // otro aparato lo corrige
    cleanup()
    render(<ConteoFlujo fuente={f} />)
    await entrar(us)
    expect(valor('p1')).toMatch(/^3/)
    // se corrige OTRO producto: el envío lleva solo ese
    await contar(us, 'p2', '7')
    await guardar(us)
    await waitFor(() => expect(srv.recibidos).toHaveLength(1))
    expect(srv.recibidos[0].envio.lineas.map(l => l.producto_id)).toEqual(['p2'])
    expect(srv.vigentes.get('L1')!.lineas.get('p1')!.cantidad).toBe(3)
  })
})

describe('A2 · en «+ Sumar» no está «No hay (0)»', () => {
  it('sumando no aparece; tocando el producto (reemplazar) sí', async () => {
    srv.corregirDesdeOtro('L1', 'p1', 12, '2026-12-14T19:00:00Z')
    const us = u()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(us)
    await us.click(screen.getByTestId('sumar-p1'))
    expect(screen.getByTestId('suma-vista')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'No hay (0)' })).toBeNull()
    await us.click(screen.getByTestId('prod-p1'))
    expect(screen.queryByTestId('suma-vista')).toBeNull()
    expect(screen.getByRole('button', { name: 'No hay (0)' })).toBeTruthy()
  })
})

describe('A3 · lo ya guardado no vuelve a salir viejo', () => {
  it('después de «Guardar» el borrador queda vacío: volver a entrar y guardar no reenvía nada (prod 14-dic, 14:30)', async () => {
    const us = u()
    const f = fuente()
    render(<ConteoFlujo fuente={f} />)
    await entrar(us)
    await contar(us, 'p2', '5')
    await guardar(us)
    await waitFor(() => expect(srv.recibidos).toHaveLength(1))
    expect(localStorage.getItem('inv.conteo.borrador:aparato:local-ficticio:L1:2026-12-14')).toBeNull()
    // otro aparato corrige p2 después; esta tablet vuelve a entrar y toca «Guardar»
    srv.corregirDesdeOtro('L1', 'p2', 54, '2026-12-14T19:30:00Z')
    cleanup()
    render(<ConteoFlujo fuente={f} />)
    await entrar(us)
    expect(valor('p2')).toMatch(/^54/)
    await guardar(us)
    await screen.findByText('Bodega ficticia', { selector: '.cnt-area' })
    expect(srv.recibidos).toHaveLength(1)
    expect(srv.vigentes.get('L1')!.lineas.get('p2')!.cantidad).toBe(54)
  })

  it('un borrador del formato VIEJO (de antes de la 267) no tapa lo que ya está en la base', async () => {
    srv.corregirDesdeOtro('L1', 'p2', 54, '2026-12-14T19:30:00Z')
    localStorage.setItem('inv.conteo.borrador:aparato:local-ficticio:L1:2026-12-14', JSON.stringify({ empleado_id: 'e1',
      valores: { p2: { cantidad: 0.5, cerradas: 0, fraccion: 0.5, gramos_confirmado: false, fuera: false, fuera_confirmado: false } },
      actualizado: '2026-12-14T19:42:00Z' }))
    const us = u()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(us)
    expect(valor('p2')).toMatch(/^54/)
    await guardar(us)
    await screen.findByText('Bodega ficticia', { selector: '.cnt-area' })
    expect(srv.recibidos).toHaveLength(0)
  })

  it('un borrador del formato nuevo (tecleado acá y sin guardar) sí gana y viaja', async () => {
    srv.corregirDesdeOtro('L1', 'p2', 54, '2026-12-14T19:00:00Z')
    localStorage.setItem('inv.conteo.borrador:aparato:local-ficticio:L1:2026-12-14', JSON.stringify({ empleado_id: 'e1', v: 2,
      valores: { p2: { cantidad: 20, cerradas: null, fraccion: null, gramos_confirmado: false, fuera: false, fuera_confirmado: false } },
      actualizado: '2026-12-14T19:42:00Z' }))
    const us = u()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(us)
    expect(valor('p2')).toMatch(/^20/)
    await guardar(us)
    await waitFor(() => expect(srv.recibidos).toHaveLength(1))
    expect(srv.recibidos[0].envio.lineas).toEqual([expect.objectContaining({ producto_id: 'p2', cantidad: 20 })])
  })
})

describe('B1 · lo ya contado siempre se ve', () => {
  it('al salir y volver a entrar, y tras cerrar y abrir la app (con señal)', async () => {
    const us = u()
    const f = fuente()
    render(<ConteoFlujo fuente={f} />)
    await entrar(us)
    await contar(us, 'p1', '4')
    await contar(us, 'p3', '9')
    await guardar(us)                                     // → Bodega
    await screen.findByText('Bodega ficticia', { selector: '.cnt-area' })
    await us.click(screen.getByRole('button', { name: '‹ Lugares' }))
    await entrar(us)
    expect(valor('p1')).toMatch(/^4/)
    expect(valor('p3')).toMatch(/^9/)
    cleanup()
    render(<ConteoFlujo fuente={f} />)                    // «cerrar y abrir la app»
    await entrar(us)
    expect(valor('p1')).toMatch(/^4/)
    expect(valor('p3')).toMatch(/^9/)
  })

  it('sin señal: lo guardado queda en la cola y se ve al volver a entrar y tras cerrar y abrir la app', async () => {
    const us = u()
    const alm = almacenMemoria()
    render(<ConteoFlujo fuente={fuente(alm)} />)
    await entrar(us)
    srv.senal(false)
    await contar(us, 'p1', '4')
    await guardar(us)
    await screen.findByText('Bodega ficticia', { selector: '.cnt-area' })
    expect(alm.leer()).toHaveLength(1)
    await us.click(screen.getByRole('button', { name: '‹ Lugares' }))
    expect(screen.getByTestId('esperando-L1')).toBeTruthy()
    await entrar(us)
    expect(valor('p1')).toMatch(/^4/)
    cleanup()
    render(<ConteoFlujo fuente={fuente(alm)} />)          // sin señal, con la lista guardada en el aparato
    await entrar(us)
    expect(valor('p1')).toMatch(/^4/)
  })
})

describe('B2 · dentro del lugar un solo botón: «Guardar y seguir → <siguiente>»', () => {
  it('no hay «Enviar» ni «Seguir después»; lleva al siguiente lugar y en el último vuelve a Lugares', async () => {
    const us = u()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(us)
    expect(screen.queryByRole('button', { name: 'Enviar' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Seguir después' })).toBeNull()
    expect(screen.getByTestId('guardar-seguir').textContent).toBe('Guardar y seguir → Bodega ficticia')
    await contar(us, 'p1', '2')
    await guardar(us)
    await waitFor(() => expect(srv.recibidos).toHaveLength(1))
    expect(srv.recibidos[0].envio.tipo).toBe('parcial')
    expect(await screen.findByText('Bodega ficticia', { selector: '.cnt-area' })).toBeTruthy()
    expect(screen.getByTestId('guardar-seguir').textContent).toBe('Guardar y seguir → Repisa ficticia')
    await guardar(us)                                      // sin tocar nada: solo pasa
    expect(await screen.findByText('Repisa ficticia', { selector: '.cnt-area' })).toBeTruthy()
    expect(srv.recibidos).toHaveLength(1)
    expect(screen.getByTestId('guardar-seguir').textContent).toBe('Guardar y volver a Lugares')
    await guardar(us)
    expect(await screen.findByRole('button', { name: 'Terminar conteo de Barra' })).toBeTruthy()
    // se puede volver a entrar a cualquier lugar
    await us.click(screen.getByRole('button', { name: /Heladera ficticia/ })); await screen.findByTestId('pantalla-lugar')
    expect(valor('p1')).toMatch(/^2/)
  })

  it('con un número para revisar no guarda ni pasa: lo marca', async () => {
    const us = u()
    render(<ConteoFlujo fuente={{ ...fuente(), vezPasada: async () => ({ ok: true, data: { fuera: true, fecha: null, cantidad: 6 } }) }} />)
    await entrar(us)
    await teclear(us, '40')
    await us.click(screen.getByRole('button', { name: 'Listo ›' }))
    await us.click(await screen.findByRole('button', { name: 'Corregir' }))
    await guardar(us)
    expect(screen.getByText(/para revisar/)).toBeTruthy()
    expect(screen.getByTestId('pantalla-lugar')).toBeTruthy()
    expect(srv.recibidos).toHaveLength(0)
  })
})

describe('B4 · estado por lugar en la lista', () => {
  it('sin contar / guardado (N de M) / terminado', async () => {
    const us = u()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(us)
    await contar(us, 'p1', '1')
    await guardar(us)
    await screen.findByText('Bodega ficticia', { selector: '.cnt-area' })
    await contar(us, 'p4', '1')
    await contar(us, 'p5', '0')
    await us.click(screen.getByRole('button', { name: '‹ Lugares' }))      // Bodega queda en el borrador: también cuenta
    await waitFor(() => expect(screen.getByTestId('estado-L1').textContent).toBe('Guardado (1 de 3)'))
    expect(screen.getByTestId('estado-L2').textContent).toBe('Guardado (2 de 2)')
    expect(screen.getByTestId('estado-L3').textContent).toBe('Sin contar')
    srv.vigentes.set('L3', { tipo: 'completo', lineas: new Map([['p6', { producto_id: 'p6', cantidad: 1, cerradas: null, fraccion: null,
      gramos_confirmado: false, fuera_confirmado: false, en: '2026-12-14T19:00:00Z' }]]) })
    cleanup()
    render(<ConteoFlujo fuente={fuente()} />)
    await us.click(await screen.findByRole('button', { name: 'Ana P.' }))
    expect(screen.getByTestId('estado-L3').textContent).toBe('Terminado')
  })
})

describe('B3 · «Terminar conteo de <área>» afuera, con confirmación', () => {
  it('confirmación: contados N de M, lugares sin contar y productos «sin dato» (no 0); «Volver» no manda nada', async () => {
    const us = u()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(us)
    await contar(us, 'p1', '3')
    await guardar(us)
    await screen.findByText('Bodega ficticia', { selector: '.cnt-area' })
    await us.click(screen.getByRole('button', { name: '‹ Lugares' }))
    await us.click(await screen.findByRole('button', { name: 'Terminar conteo de Barra' }))
    const c = screen.getByTestId('confirmar-terminar')
    expect(within(c).getByTestId('terminar-resumen').textContent).toBe('Contados 1 de 3 lugares.')
    expect(within(c).getByTestId('terminar-L1').textContent).toMatch(/Guardado \(1 de 3\).*2 sin cantidad/)
    expect(c.textContent).toMatch(/2 lugares sin contar: Bodega ficticia, Repisa ficticia/)
    expect(c.textContent).toMatch(/2 productos sin cantidad: quedan «sin dato», no 0/)
    await us.click(within(c).getByRole('button', { name: 'Volver' }))
    expect(screen.queryByTestId('confirmar-terminar')).toBeNull()
    expect(srv.recibidos).toHaveLength(1)
  })

  it('«Sí, terminé» manda cada lugar con algo como COMPLETO (la base completa), sin dato no viaja como 0, y el área queda terminada', async () => {
    const us = u()
    const f = fuente()
    render(<ConteoFlujo fuente={f} />)
    await entrar(us)
    await contar(us, 'p1', '3')
    await contar(us, 'p2', '4')
    await contar(us, 'p3', '5')
    await guardar(us)                                          // Heladera guardada completa (como parcial)
    await screen.findByText('Bodega ficticia', { selector: '.cnt-area' })
    await contar(us, 'p4', '6')                                // Bodega: 1 de 2, queda en el borrador
    await us.click(screen.getByRole('button', { name: '‹ Lugares' }))
    await us.click(await screen.findByRole('button', { name: 'Terminar conteo de Barra' }))
    await us.click(screen.getByRole('button', { name: 'Sí, terminé' }))
    await waitFor(() => expect(srv.recibidos).toHaveLength(3))
    const [, hel, bod] = srv.recibidos
    expect(hel.envio).toMatchObject({ lugar_id: 'L1', tipo: 'completo', lineas: [] })      // la base completa con lo guardado
    expect(bod.envio).toMatchObject({ lugar_id: 'L2', tipo: 'completo' })
    expect(bod.envio.lineas).toEqual([expect.objectContaining({ producto_id: 'p4', cantidad: 6 })])   // p5 sin dato: no viaja
    expect(srv.recibidos.some(r => r.envio.lugar_id === 'L3')).toBe(false)                          // sin contar: nada
    expect(srv.vigentes.get('L1')!.tipo).toBe('completo')
    expect(srv.vigentes.get('L2')!.tipo).toBe('parcial')
    expect(await screen.findByText('Conteo de Barra terminado. ¡Gracias!')).toBeTruthy()
    expect(screen.getByText('Conteo de Barra terminado hoy en este aparato.')).toBeTruthy()
    await waitFor(() => expect(screen.getByTestId('estado-L1').textContent).toBe('Terminado'))
    expect((screen.getByRole('button', { name: /Heladera ficticia/ }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByRole('button', { name: 'Terminar conteo de Barra' })).toBeNull()
    // sigue terminada al cerrar y abrir la app
    cleanup()
    render(<ConteoFlujo fuente={f} />)
    await us.click(await screen.findByRole('button', { name: 'Ana P.' }))
    expect(screen.getByText('Conteo de Barra terminado hoy en este aparato.')).toBeTruthy()
    expect((screen.getByRole('button', { name: /Bodega ficticia/ }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('sin señal: lo de la cola viaja dentro del completo (no se pierde) y sale al volver la señal', async () => {
    const us = u()
    const alm = almacenMemoria()
    render(<ConteoFlujo fuente={fuente(alm)} />)
    await entrar(us)
    srv.senal(false)
    await contar(us, 'p1', '3')
    await guardar(us)
    await screen.findByText('Bodega ficticia', { selector: '.cnt-area' })
    await us.click(screen.getByRole('button', { name: '‹ Lugares' }))
    await us.click(await screen.findByRole('button', { name: 'Terminar conteo de Barra' }))
    await us.click(screen.getByRole('button', { name: 'Sí, terminé' }))
    expect(await screen.findByText(/terminada en este aparato\. Sin señal/)).toBeTruthy()
    expect(alm.leer()).toEqual([expect.objectContaining({ estado: 'pendiente',
      envio: expect.objectContaining({ tipo: 'completo', lineas: [expect.objectContaining({ producto_id: 'p1', cantidad: 3 })] }) })])
    srv.senal(true)
    await us.click(screen.getByRole('button', { name: 'Probar ahora' }))
    await waitFor(() => expect(alm.leer()).toEqual([]))
    expect(srv.vigentes.get('L1')!.lineas.get('p1')!.cantidad).toBe(3)
  })

  it('reconteo de un APROBADO: «Guardar y seguir» no lo manda a medias; sale completo con «Terminar conteo»', async () => {
    const us = u()
    const conAprobado = { ...CRUDO, lugares: [{ ...CRUDO.lugares[2], envio: { tipo: 'completo', aprobado: true, reconteo: true, reconteo_motivo: 'ficticio', lineas: [] } }] }
    srv = servidorFalso(conAprobado)
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(us, /Repisa ficticia/)
    await contar(us, 'p6', '2')
    await guardar(us)
    expect(await screen.findByText(RECONTEO_A_MEDIAS)).toBeTruthy()
    expect(srv.recibidos).toHaveLength(0)
    await us.click(screen.getByRole('button', { name: 'Terminar conteo de Barra' }))
    await us.click(screen.getByRole('button', { name: 'Sí, terminé' }))
    await waitFor(() => expect(srv.recibidos).toHaveLength(1))
    expect(srv.recibidos[0].envio).toMatchObject({ tipo: 'completo', lineas: [expect.objectContaining({ producto_id: 'p6', cantidad: 2 })] })
  })
})
