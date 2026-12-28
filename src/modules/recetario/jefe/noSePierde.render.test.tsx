// @vitest-environment happy-dom
// Recetario PR 4 · lo que el jefe confirma no se pierde, no se invierte ni pisa lo de otro sin avisar (verificación
// independiente de 433402ed, hallazgos 1 a 5 y 7 a 11). Contra una base con las reglas de la 292. Todo ficticio.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import RecetasRevisar from './RecetasRevisar'
import { RESPUESTA_292 } from './fixture292.testutil'
import { servidor292, tablet, yaEligio } from './servidor292.testutil'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = ID(10); const B = ID(30); const P = ID(40); const Q = ID(41)
type U = ReturnType<typeof userEvent.setup>
type T = ReturnType<typeof tablet>
let u: U
beforeEach(() => { localStorage.clear(); u = userEvent.setup() })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const montar = (t: T) => { yaEligio(t.fuente); return render(<RecetasRevisar fuente={t.fuente} area="cocina" onSalir={() => {}} />) }
/** Cierra la app y la vuelve a abrir (la misma tablet). */
const reabrir = (t: T) => { cleanup(); montar(t) }
/** La memoria de cada tablet va aparte. */
function memoria() {
  const m = new Map<string, Record<string, string>>()
  let actual = 'uno'
  return (otra: string) => {
    m.set(actual, Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)!])))
    cleanup(); localStorage.clear(); actual = otra
    for (const [k, v] of Object.entries(m.get(otra) ?? {})) localStorage.setItem(k, v)
  }
}
const filas = () => screen.findAllByTestId('rj-fila')
const fila = async (n: RegExp) => {
  const hay = () => screen.queryAllByTestId('rj-fila').find(b => n.test(b.textContent ?? ''))
  await screen.findByTestId('rj-lista')
  if (!hay()) await u.click(screen.getByTestId('rj-ver-aparte'))   // las que no están escritas van aparte
  return hay()!
}
const abrir = async (n: RegExp) => { await u.click(await fila(n)); await screen.findByTestId('rj-ficha-nombre') }
const boton = (n: RegExp | string) => screen.getByRole('button', { name: n })
const enviar = () => u.click(screen.getByTestId('rj-enviar'))
/** Cambia la primera línea (cantidad) de la ficha abierta. */
async function ponerPrimera(cifras: string) {
  await u.click(screen.getAllByTestId('rj-linea')[0])
  for (const c of cifras) await u.click(boton(c))
  await u.click(screen.getByTestId('rj-listo'))
  const seguro = screen.queryByRole('button', { name: /^Sí, son/ }); if (seguro) await u.click(seguro)
}
const primera = () => screen.getAllByTestId('rj-linea')[0].textContent
const cantidades = (c: unknown) => (c as { lineas: { cantidad: number }[] }).lineas.map(l => l.cantidad)
const CON_PREP = () => {
  const c = structuredClone(RESPUESTA_292) as { fichas: object[]; preparaciones: object[] }
  c.fichas.push({ id: Q, nombre: 'Preparación Q', tipo: 'preparacion', area: 'cocina', venta_pct: 2, estado: 'sin_escribir', fuente_version: null,
    lineas: [], rinde: null, pasos: [], cuidado: [], alergenos: null, huecos: [], afuera: [], respuestas: [], revision: null })
  return c
}

describe('1 · sin señal se reintenta LO QUE CONFIRMÓ, no otra cosa', () => {
  it('«No lo hacemos más» sin señal: al reabrir y tocar Enviar sale «No lo hacemos más»', async () => {
    const S = servidor292(); const t = tablet(S)
    montar(t); await abrir(/Plato B/)
    t.senal = 'sin'
    await u.click(boton('No lo hacemos más')); await u.click(boton('Sí, no lo hacemos más'))
    await screen.findByText(/quedó guardado en esta tablet/)
    reabrir(t); await screen.findByText(/es la lista guardada/)
    expect((await fila(/Plato B/)).textContent).toMatch(/Sin enviar/)
    await abrir(/Plato B/)
    t.senal = 'bien'
    await enviar()
    await waitFor(() => expect(S.enviados).toHaveLength(1))
    expect(S.abierta(B)).toMatchObject({ estado: 'enviada', accion: 'no_se_hace_mas' })
  })
  it.each([['Ya no se usa', 'no_se_hace_mas'], ['Está escrita en otro lado: se la paso al dueño', 'pasar_al_dueno']])(
    '«%s» en una preparación sin escribir: el botón de enviar queda prendido y manda eso', async (texto, accion) => {
      const S = servidor292(CON_PREP()); const t = tablet(S)
      montar(t); await abrir(/Preparación Q/)
      t.senal = 'sin'; await u.click(boton(texto)); await screen.findByText(/quedó guardado en esta tablet/)
      reabrir(t); await abrir(/Preparación Q/)
      expect((screen.getByTestId('rj-enviar') as HTMLButtonElement).disabled).toBe(false)
      t.senal = 'bien'; await enviar()
      await waitFor(() => expect(S.abierta(Q)).toMatchObject({ estado: 'enviada', accion }))
    })
  it('«Se compra hecha» sin señal conserva la medida elegida', async () => {
    const S = servidor292(CON_PREP()); const t = tablet(S)
    montar(t); await abrir(/Preparación Q/)
    t.senal = 'sin'; await u.click(boton('Se compra hecha')); await u.click(boton('Por volumen')); await screen.findByText(/quedó guardado/)
    reabrir(t); await abrir(/Preparación Q/); t.senal = 'bien'; await enviar()
    await waitFor(() => expect(S.abierta(Q)).toMatchObject({ estado: 'enviada', accion: 'se_compra_hecha', cont: { rinde: { cantidad: 1000, unidad: 'ml' } } }))
  })
  it('«Cambié de idea» vuelve a la ficha con lo corregido, y entonces sí sale «Así lo hacemos»', async () => {
    const S = servidor292(); const t = tablet(S)
    montar(t); await abrir(/Plato B/); await ponerPrimera('12')
    t.senal = 'sin'; await u.click(boton('No lo hacemos más')); await u.click(boton('Sí, no lo hacemos más')); await screen.findByText(/quedó guardado/)
    await u.click(boton('Cambié de idea'))
    expect(primera()).toMatch(/12 g/)
    t.senal = 'bien'; await enviar()
    await waitFor(() => expect(S.abierta(B)).toMatchObject({ estado: 'enviada', accion: 'asi_lo_hacemos' }))
    expect(cantidades(S.abierta(B)!.cont)).toEqual([12, 1, 5])
  })
})

describe('2 · dos tablets, la misma ficha: nunca se pisa sin mostrar', () => {
  const beto = { lineas: [{ insumo_id: ID(22), cantidad: 77, unidad: 'g' }], rinde: { cantidad: 1, unidad: 'porcion' }, dudas: [] }
  it('la otra ya la envió y esta tiene la lista vieja: muestra las dos versiones y no manda nada', async () => {
    const S = servidor292(); const t = tablet(S)
    montar(t); await abrir(/Plato B/); await ponerPrimera('12')
    S.poner(B, 'enviada', { cont: beto })
    await enviar()
    expect((await screen.findByTestId('rj-conflicto')).textContent).toMatch(/La empezó Beto R\. y ya la envió/)
    expect(screen.getByTestId('rj-version-ahora').textContent).toMatch(/77 g/)
    expect(screen.getByTestId('rj-version-mia').textContent).toMatch(/12 g/)
    expect(S.guardados).toHaveLength(0)
    expect(cantidades(S.abierta(B)!.cont)).toEqual([77])
  })
  it('se adelantó entre la lectura y el guardado (otra_abierta): tampoco pisa', async () => {
    const S = servidor292(); const t = tablet(S)
    montar(t); await abrir(/Plato B/); await ponerPrimera('12')
    S.antesDeGuardar = () => { S.poner(B, 'enviada', { cont: beto }) }
    await enviar()
    expect((await screen.findByTestId('rj-conflicto')).textContent).toMatch(/La empezó Beto R\./)
    expect(S.guardados).toHaveLength(1)
    expect(cantidades(S.abierta(B)!.cont)).toEqual([77]); expect(S.abierta(B)!.estado).toBe('enviada')
  })
  it('seguían la misma revisión y la otra la cambió después: también se muestra', async () => {
    const S = servidor292(); const t = tablet(S)
    const p = S.poner(B, 'abierta', { cont: { ...beto, lineas: [{ insumo_id: ID(22), cantidad: 70, unidad: 'g' }] } })
    montar(t); await abrir(/Plato B/); expect(screen.getByTestId('rj-empezo').textContent).toMatch(/La empezó Beto R\./)
    await ponerPrimera('60')
    S.cambiar(p, { cont: beto })
    await enviar()
    await screen.findByTestId('rj-conflicto')
    expect(cantidades(p.cont)).toEqual([77])
  })
  it('«Seguir con lo mío» manda lo propio sobre esa revisión; «Dejar lo que hay» borra lo propio', async () => {
    const S = servidor292(); const t = tablet(S)
    montar(t); await abrir(/Plato B/); await ponerPrimera('12')
    const p = S.poner(B, 'enviada', { cont: beto })
    await enviar(); await screen.findByTestId('rj-conflicto')
    await u.click(boton('Seguir con lo mío')); expect(S.guardados).toHaveLength(0)
    await enviar()
    await waitFor(() => expect(cantidades(p.cont)).toEqual([12, 1, 5]))
    expect(p.estado).toBe('enviada')
    // y al revés
    cleanup(); localStorage.clear(); const S2 = servidor292(); const t2 = tablet(S2)
    montar(t2); await abrir(/Plato B/); await ponerPrimera('12'); S2.poner(B, 'enviada', { cont: beto }); await enviar(); await screen.findByTestId('rj-conflicto')
    await u.click(boton(/^Dejar lo que hay/))
    expect(primera()).toMatch(/77 g/)
    expect(Object.keys(localStorage).filter(k => k.startsWith('rec.jefe.rev:'))).toHaveLength(0)
  })
})

describe('3 · un borrador viejo no tapa lo publicado', () => {
  it('publicaron una versión nueva: al abrir muestra las dos, y nada sale hasta elegir', async () => {
    const S = servidor292(); const t = tablet(S)
    montar(t); await abrir(/Plato B/); await ponerPrimera('12')
    S.publicar(B, 90)
    reabrir(t)
    expect((await fila(/Plato B/)).textContent).toMatch(/Cambió: elegí cuál vale/)
    await abrir(/Plato B/)
    expect(screen.getByTestId('rj-conflicto').textContent).toMatch(/Publicaron una versión de esta ficha/)
    expect(screen.getByTestId('rj-version-ahora').textContent).toMatch(/90 g/)
    await u.click(boton(/^Dejar lo que hay/))
    expect(screen.getByTestId('rj-ficha-estado').textContent).toBe('Publicada')
    await u.click(screen.getByTestId('rj-cambio-algo'))
    expect(primera()).toMatch(/90 g/)
    await enviar()
    await waitFor(() => expect(S.enviados).toHaveLength(1))
    expect(cantidades(S.guardados[0].cont)).toEqual([90, 1, 5])
  })
  it('sin haber visto la versión nueva (lista vieja), Enviar tampoco la pisa', async () => {
    const S = servidor292(); const t = tablet(S)
    montar(t); await abrir(/Plato B/); await ponerPrimera('12')
    S.publicar(B, 90); await enviar()
    await screen.findByTestId('rj-conflicto'); expect(S.guardados).toHaveLength(0)
  })
  it('el importador cambió el borrador sin cambiarle el id: también se nota', async () => {
    const S = servidor292(); const t = tablet(S)
    montar(t); await abrir(/Plato B/); await ponerPrimera('12')
    ;(S.base.fichas[1].lineas as { cantidad: number }[])[1].cantidad = 9
    reabrir(t); await abrir(/Plato B/)
    expect(screen.getByTestId('rj-conflicto').textContent).toMatch(/La ficha cambió/)
  })
})

describe('4 · lo enviado se recuerda', () => {
  it('sin señal después de enviar: figura «Enviada» con lo que mandó, y reenviar no deshace la corrección', async () => {
    const S = servidor292(); const t = tablet(S)
    montar(t); await abrir(/Plato B/); await ponerPrimera('12'); await enviar()
    await screen.findByText(/Enviada al dueño/)
    t.senal = 'sin'; reabrir(t); await screen.findByText(/es la lista guardada/)
    expect((await filas()).some(b => /Plato B/.test(b.textContent ?? ''))).toBe(false)
    await u.click(boton('Enviadas 1')); await abrir(/Plato B/)
    expect(primera()).toMatch(/12 g/)
    t.senal = 'bien'; await enviar(); await screen.findByText(/Ya estaba enviada/)
    expect(cantidades(S.abierta(B)!.cont)).toEqual([12, 1, 5]); expect(S.abierta(B)!.estado).toBe('enviada')
  })
  it('se perdió la respuesta de guardar o de enviar: reconoce lo suyo, manda lo mismo y no se da por conflicto', async () => {
    for (const senal of ['pierde_guardar', 'pierde_enviar'] as const) {
      cleanup(); localStorage.clear()
      const S = servidor292(); const t = tablet(S)
      montar(t); await abrir(/Plato B/); await ponerPrimera('12')
      t.senal = senal; await enviar(); await screen.findByText(/quedó guardado en esta tablet/)
      t.senal = 'bien'; reabrir(t)
      if (senal === 'pierde_guardar') { await abrir(/Plato B/); await enviar(); await screen.findByText(/Enviada al dueño/) }
      else await waitFor(() => expect(boton('Enviadas 1')).toBeTruthy())
      expect(S.props).toHaveLength(1)
      expect(S.abierta(B)!.estado).toBe('enviada'); expect(cantidades(S.abierta(B)!.cont)).toEqual([12, 1, 5])
    }
  })
  it('devuelta, corregida y vuelta a enviar: sin señal ya no dice «Te la devolvieron»', async () => {
    const S = servidor292(); const t = tablet(S); S.poner(B, 'devuelta', { accion: 'no_se_hace_mas', motivo: 'sí la hacemos' })
    montar(t); await abrir(/Plato B/); await ponerPrimera('12'); await enviar(); await screen.findByText(/Enviada al dueño/)
    t.senal = 'sin'; reabrir(t); await u.click(await screen.findByRole('button', { name: 'Enviadas 1' })); await abrir(/Plato B/)
    expect(screen.getByTestId('rj-ya-enviada')).toBeTruthy(); expect(screen.queryByText(/Te la devolvieron/)).toBeNull()
  })
  it('con señal manda la base: si el dueño la devolvió, lo guardado como «enviada» no lo tapa', async () => {
    const S = servidor292(); const t = tablet(S)
    montar(t); await abrir(/Plato B/); await ponerPrimera('12'); await enviar(); await screen.findByText(/Enviada al dueño/)
    S.cambiar(S.abierta(B)!, { estado: 'devuelta', motivo: 'revisar la salsa' })
    reabrir(t)
    expect((await fila(/Plato B/)).textContent).toMatch(/Te la devolvieron: «revisar la salsa»/)
  })
})

describe('5 · el dueño devuelve un «No lo hacemos más»', () => {
  it('la ficha abre con sus ingredientes, no vacía', async () => {
    const S = servidor292(); S.poner(B, 'devuelta', { accion: 'no_se_hace_mas', motivo: 'sí la hacemos' })
    montar(tablet(S)); await abrir(/Plato B/)
    expect(screen.getAllByTestId('rj-linea')).toHaveLength(3)
    expect(screen.getByText(/Te la devolvieron: «sí la hacemos»/)).toBeTruthy()
  })
  it('una preparación sin escribir devuelta vuelve a preguntar «¿Cómo es?»', async () => {
    const S = servidor292(CON_PREP()); S.poner(Q, 'devuelta', { accion: 'pasar_al_dueno' })
    montar(tablet(S)); await abrir(/Preparación Q/)
    expect(screen.getByTestId('rj-sin-escribir')).toBeTruthy()
  })
})

describe('7 · en la tablet no queda ningún texto con montos', () => {
  it('lo guardado no trae lo que la pantalla oculta (ni claves de plata)', async () => {
    montar(tablet(servidor292())); await filas()
    const todo = Object.keys(localStorage).map(k => localStorage.getItem(k)).join('\n')
    expect(todo).toContain('Primer paso de la ficha')
    for (const x of ['₡', 'costo sube', '1665', '6500', '99999', 'Proveedor ficticio']) expect(todo).not.toContain(x)
  })
})

describe('8 · revocar el aparato y separar por usuario', () => {
  it('aparato revocado al leer: se borra todo lo guardado y se dice qué quedó sin enviar', async () => {
    const S = servidor292(); const t = tablet(S)
    montar(t); await abrir(/Plato B/); await ponerPrimera('12')
    t.revocada = true; reabrir(t)
    await screen.findByText(/ya no está habilitado/)
    expect(Object.keys(localStorage).filter(k => k.startsWith('rec.jefe.'))).toEqual([])
    expect(t.perdidas).toEqual(['Plato B'])
  })
  it('aparato revocado al enviar: se borra, se cierra la ficha y no se vuelve a guardar', async () => {
    const S = servidor292(); const t = tablet(S)
    montar(t); await abrir(/Plato B/); t.revocada = true; await enviar()
    await screen.findByTestId('rj-error')
    expect(Object.keys(localStorage).filter(k => k.startsWith('rec.jefe.'))).toEqual([])
  })
  it('otro usuario en la misma computadora no ve ni manda lo del primero', async () => {
    const S = servidor292(); const uno = tablet(S, 'sesion', 'usuario-1'); const dos = tablet(S, 'sesion', 'usuario-2')
    montar(uno); await abrir(/Plato B/); await ponerPrimera('12')
    cleanup(); dos.senal = 'sin'; montar(dos)
    await screen.findByText(/todavía no tiene las recetas guardadas/)
    dos.senal = 'bien'; reabrir(dos); await abrir(/Plato B/)
    expect(primera()).toMatch(/10 g/)
  })
})

describe('9 · un ingrediente nuevo pregunta su medida', () => {
  it('agregado con «+»: por volumen ofrece ml y litro, y sale con esa medida', async () => {
    const S = servidor292(); montar(tablet(S)); await abrir(/Plato B/)
    await u.click(screen.getByTestId('rj-agregar'))
    await u.type(screen.getByRole('searchbox', { name: 'Buscar otro' }), 'Jugo ficticio')
    await u.click(boton(/Es un ingrediente nuevo/)); await u.click(boton(/Por volumen/))
    expect(within(screen.getByTestId('rj-unidades')).getAllByRole('button').map(b => b.textContent)).toEqual(['ml', 'litro', 'oz', 'cda', 'cdta'])
    await u.click(boton('3')); await u.click(screen.getByTestId('rj-listo')); await enviar()
    await waitFor(() => expect(S.enviados).toHaveLength(1))
    expect((S.guardados[0].cont as { lineas: unknown[] }).lineas[3]).toEqual({ insumo_nuevo: { nombre: 'Jugo ficticio', unidad_base: 'ml' }, cantidad: 3, unidad: 'ml' })
  })
  it('en un renglón que ya trae 40 g no pregunta de más', async () => {
    montar(tablet(servidor292())); await abrir(/Plato A/)
    await u.click(screen.getAllByTestId('rj-linea').find(b => /salsa de la casa/.test(b.textContent ?? ''))!)
    await u.click(boton(/Es un ingrediente nuevo/))
    expect(screen.queryByTestId('rj-hoja-medida')).toBeNull()
    expect(screen.getAllByTestId('rj-linea').some(b => /salsa de la casa.*40 g/.test(b.textContent ?? ''))).toBe(true)
  })
})

describe('10 · con la memoria llena dice la verdad', () => {
  it('sin señal y sin lugar: dice que NO quedó guardado, y mientras la app siga abierta no se pierde', async () => {
    const S = servidor292(); const t = tablet(S)
    montar(t); await abrir(/Plato B/)
    const real = localStorage
    vi.stubGlobal('localStorage', { get length() { return real.length }, key: (i: number) => real.key(i), getItem: (k: string) => real.getItem(k),
      removeItem: (k: string) => real.removeItem(k), clear: () => real.clear(), setItem: () => { throw new Error('QuotaExceededError') } })
    t.senal = 'sin'; await u.click(boton('No lo hacemos más')); await u.click(boton('Sí, no lo hacemos más'))
    expect(await screen.findByText(/NO quedó guardado/)).toBeTruthy()
    expect(screen.queryByText(/quedó guardado en esta tablet/)).toBeNull()
    await u.click(boton('‹ Recetas')); await abrir(/Plato B/)
    expect(screen.getByText(/NO quedó guardado/)).toBeTruthy()
    t.senal = 'bien'; await enviar()
    await waitFor(() => expect(S.abierta(B)).toMatchObject({ estado: 'enviada', accion: 'no_se_hace_mas' }))
  })
})

describe('11 · una preparación ofrece primero la medida de su rinde', () => {
  it('rinde en ml: viene elegido ml; en gramos se puede, y lo avisa', async () => {
    const c = CON_PREP(); (c.fichas[2] as Record<string, unknown>).id = P
    Object.assign(c.fichas[2], { nombre: 'Salsa de la casa P', estado: 'por_revisar', fuente_version: ID(44), rinde: { cantidad: 900, unidad: 'ml' } })
    const S = servidor292(c); montar(tablet(S)); await abrir(/Plato B/)
    await u.click(screen.getByTestId('rj-agregar'))
    await u.type(screen.getByRole('searchbox', { name: 'Buscar otro' }), 'salsa'); await u.click(boton(/Salsa de la casa P/))
    const unidades = within(screen.getByTestId('rj-unidades')).getAllByRole('button')
    expect(unidades.map(b => b.textContent).slice(0, 2)).toEqual(['ml', 'litro'])
    expect(unidades[0].getAttribute('aria-pressed')).toBe('true')
    await u.click(boton('g'))
    expect(screen.getByTestId('rj-nota-medida').textContent).toMatch(/rinde en volumen.*equivalencia/)
    await u.click(boton('4')); await u.click(screen.getByTestId('rj-listo')); await enviar()
    await waitFor(() => expect((S.guardados[0]?.cont as { lineas: unknown[] } | undefined)?.lineas[3]).toEqual({ subreceta_id: P, cantidad: 4, unidad: 'g' }))
  })
})

describe('nada desaparece en silencio', () => {
  it('una ficha corregida que ya no está en la lista se nombra', async () => {
    const S = servidor292(); const t = tablet(S)
    montar(t); await abrir(/Plato A/); await ponerPrimera('130')
    S.base.fichas.shift(); reabrir(t)
    expect((await screen.findByTestId('rj-sueltas')).textContent).toMatch(/Plato A/)
    await u.click(boton('Entendido, borrarlo'))
    await waitFor(() => expect(screen.queryByTestId('rj-sueltas')).toBeNull())
  })
  it('dos tablets de verdad: Ana envía, Beto (lista vieja) ve lo de Ana y decide', async () => {
    const S = servidor292(); const ana = tablet(S); const beto = tablet(S); const ir = memoria()
    montar(beto); await abrir(/Plato B/); await ponerPrimera('20')
    ir('dos'); montar(ana); await abrir(/Plato B/); await ponerPrimera('12'); await enviar(); await screen.findByText(/Enviada al dueño/)
    ir('uno'); beto.senal = 'sin'; montar(beto); await abrir(/Plato B/); beto.senal = 'bien'; await enviar()
    expect((await screen.findByTestId('rj-conflicto')).textContent).toMatch(/La empezó Ana P\. y ya la envió/)
    expect(cantidades(S.abierta(B)!.cont)).toEqual([12, 1, 5])
    expect(A).not.toBe(B)
  })
})
