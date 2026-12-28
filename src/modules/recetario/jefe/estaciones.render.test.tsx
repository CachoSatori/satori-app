// @vitest-environment happy-dom
// «¿Qué estación revisás?»: Cocina y Sushi comparten la tablet y no se mezclan. Contra la base de mentira de la 292. Todo ficticio.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import RecetasRevisar from './RecetasRevisar'
import { RESPUESTA_292 } from './fixture292.testutil'
import { servidor292, tablet } from './servidor292.testutil'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
type Cambio = Record<string, unknown>
/** Una ficha por área pedida, mezcladas; el nombre dice de dónde es («01 sushi»). */
function mundo(areas: (string | null)[], cambios: Record<number, Cambio> = {}) {
  const c = structuredClone(RESPUESTA_292) as unknown as { fichas: Cambio[] }
  const base = c.fichas[1]
  c.fichas = areas.map((area, i) => ({ ...structuredClone(base), id: ID(1000 + i), nombre: `${String(i).padStart(2, '0')} ${area ?? 'nada'}`, area, venta_pct: 0, ...cambios[i] }))
  return c
}
const MEZCLA = Array.from({ length: 16 }, (_, i) => (i % 2 ? 'sushi' : 'cocina'))   // 8 y 8, intercaladas
let u: ReturnType<typeof userEvent.setup>
beforeEach(() => { localStorage.clear(); u = userEvent.setup() })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

type T = ReturnType<typeof tablet>
const montar = (t: T, area: 'cocina' | 'barra' = 'cocina') => { cleanup(); render(<RecetasRevisar fuente={t.fuente} area={area} onSalir={() => {}} />) }
const elegir = async (n: string) => { await screen.findByTestId('rj-estacion'); await u.click(screen.getByRole('button', { name: n })) }
const nombres = () => screen.queryAllByTestId('rj-fila').map(b => b.querySelector('.rj-fila-nombre')!.textContent)
const boton = (n: RegExp) => within(screen.getByTestId('rj-estaciones')).getByRole('button', { name: n })
const avance = () => screen.getByTestId('rj-avance').textContent
const enviar = async (S: ReturnType<typeof servidor292>) => {
  const n = S.enviados.length
  await u.click(screen.getByTestId('rj-enviar'))
  await waitFor(() => expect(S.enviados).toHaveLength(n + 1))
}

describe('cada estación ve solo las suyas', () => {
  it('pregunta una vez, lo recuerda en la tablet y se cambia con un toque', async () => {
    const t = tablet(servidor292(mundo(MEZCLA)))
    montar(t)
    await screen.findByText('¿Qué estación revisás?')
    expect(nombres()).toEqual([])
    await elegir('Sushi')
    expect(nombres()).toEqual(['01 sushi', '03 sushi', '05 sushi', '07 sushi', '09 sushi'])
    expect(avance()).toMatch(/^Revisaste 0 de 8 · 0 de 8 platos/)
    expect(screen.getByRole('heading', { name: 'Recetas de Sushi' })).toBeTruthy()
    montar(t)
    await screen.findByTestId('rj-lista')   // no vuelve a preguntar
    expect(nombres()[0]).toBe('01 sushi')
    await u.click(boton(/^Cocina$/))
    expect(nombres()).toEqual(['00 cocina', '02 cocina', '04 cocina', '06 cocina', '08 cocina'])
    await u.click(screen.getByTestId('rj-toda'))
    expect(nombres()).toHaveLength(8)
    expect(nombres().every(n => n!.endsWith('cocina'))).toBe(true)
  })
  it('las 5 de Sushi no descuentan de las de Cocina, y «Listo por hoy» es de cada una', async () => {
    const S = servidor292(mundo(MEZCLA)); const t = tablet(S)
    montar(t); await elegir('Sushi')
    await u.click(screen.getAllByTestId('rj-fila')[0])
    for (let i = 1; i < 5; i++) { await enviar(S); await screen.findByText(`Enviada al dueño. Sigue: 0${2 * i + 1} sushi.`) }
    await enviar(S)
    expect((await screen.findByTestId('rj-hoy')).textContent).toMatch(/Listo por hoy/)
    expect(avance()).toMatch(/^Revisaste 5 de 8/)
    await u.click(boton(/^Cocina$/))
    expect(screen.getByTestId('rj-hoy').textContent).toMatch(/Hoy: 5 recetas\. Unos? /)
    expect(screen.getByTestId('rj-hoy').textContent).not.toMatch(/Listo por hoy|Ya mandaste/)
    expect(nombres()).toHaveLength(5)
    expect(avance()).toMatch(/^Revisaste 0 de 8/)
    await u.click(boton(/^Sushi$/))
    expect(screen.getByTestId('rj-hoy').textContent).toMatch(/Listo por hoy/)
    await u.click(screen.getByRole('button', { name: 'Seguir con 3 más' }))
    expect(nombres()).toEqual(['11 sushi', '13 sushi', '15 sushi'])
  })
  it('un plato de Sushi que lleva algo de Cocina no está completo hasta que Cocina lo mande', async () => {
    const sub = { orden: 0, subreceta_id: ID(1000), subreceta: '00 cocina', sub_publicada: false, cantidad: 10, unidad: 'g' }
    const S = servidor292(mundo(['cocina', 'sushi', 'sushi'], { 0: { tipo: 'preparacion' }, 1: { lineas: [sub] } }))
    S.base.preparaciones.push({ id: ID(1000), nombre: '00 cocina' })
    S.poner(ID(1001), 'enviada', { cont: { lineas: [{ subreceta_id: ID(1000), cantidad: 10, unidad: 'g' }], dudas: [] } })
    const t = tablet(S)
    montar(t); await elegir('Sushi')
    expect(avance()).toMatch(/^Revisaste 1 de 2 · 0 de 2 platos/)
    S.poner(ID(1000), 'enviada')
    montar(t); await screen.findByTestId('rj-lista')
    expect(avance()).toMatch(/^Revisaste 1 de 2 · 1 de 2 platos/)
  })
})

it('al cambiar de estación se vuelve a «Por revisar» y a las 5 de hoy, sin lo buscado ni lo desplegado', async () => {
  const vacia = { tipo: 'preparacion', estado: 'sin_escribir', fuente_version: null, lineas: [], rinde: null }
  montar(tablet(servidor292(mundo(MEZCLA, { 14: vacia, 15: vacia })))); await elegir('Cocina')
  const limpia = (n: string) => {
    expect(screen.getByRole('button', { name: /^Por revisar/ }).getAttribute('aria-pressed')).toBe('true')
    expect((screen.getByLabelText('Buscar receta') as HTMLInputElement).value).toBe('')
    expect(within(screen.getByTestId('rj-hoy')).getAllByTestId('rj-fila')).toHaveLength(5)
    expect(nombres().every(x => x!.endsWith(n))).toBe(true)
  }
  await u.click(screen.getByTestId('rj-toda')); expect(nombres()).toHaveLength(8)
  await u.click(boton(/^Sushi$/)); limpia('sushi')
  await u.click(screen.getByRole('button', { name: /^Enviadas/ }))
  await u.click(boton(/^Cocina$/)); limpia('cocina')
  await u.type(screen.getByLabelText('Buscar receta'), 'o')
  await u.click(boton(/^Sushi$/)); limpia('sushi')
  await u.click(screen.getByTestId('rj-ver-aparte')); expect(nombres()).toHaveLength(6)
  await u.click(boton(/^Cocina$/)); limpia('cocina')
})

describe('quién revisa al cambiar de estación', () => {
  const dos = (areas = MEZCLA) => ({ ...mundo(areas), jefes: [{ id: ID(1), nombre: 'Ana P.' }, { id: ID(2), nombre: 'Beto R.' }] })
  const soy = async (n: string) => { await screen.findByText('¿Quién revisa?'); await u.click(screen.getByRole('button', { name: n })) }
  it('con dos jefes pregunta antes de mostrar la lista, y lo enviado queda a nombre de quien contestó', async () => {
    const S = servidor292(dos()); montar(tablet(S))
    await soy('Ana P.'); await elegir('Cocina')   // la primera vez recién dijo quién es: no repite
    await screen.findByTestId('rj-lista')
    await u.click(boton(/^Sushi$/))
    expect(screen.queryByTestId('rj-lista')).toBeNull()
    expect(nombres()).toEqual([])
    await soy('Beto R.')
    await screen.findByTestId('rj-lista')
    expect(nombres()[0]).toBe('01 sushi')
    expect(screen.getByText(/^Revisa:/).textContent).toMatch(/Beto R\./)
    await u.click(screen.getAllByTestId('rj-fila')[0]); await enviar(S)
    expect(S.abierta(ID(1001))?.empezo).toBe('Beto R.')
  })
  it('«Pasar a Cocina» también pregunta', async () => {
    const S = servidor292(dos(['cocina', 'sushi'])); S.poner(ID(1001), 'enviada')
    montar(tablet(S)); await soy('Ana P.'); await elegir('Sushi')
    await u.click(await screen.findByTestId('rj-pasar'))
    await soy('Beto R.'); await screen.findByTestId('rj-lista')
    expect(nombres()).toEqual(['00 cocina'])
  })
  const quienRevisa = () => screen.getByText(/^Revisa:/).textContent
  /** Ana abre con señal (queda la lista guardada y ella como última) y se corta. */
  const conAnaSinSenal = async () => {
    const S = servidor292(dos()); const t = tablet(S)
    montar(t); await soy('Ana P.'); await elegir('Cocina'); await screen.findByTestId('rj-lista')
    t.senal = 'sin'
    return { S, t }
  }
  it('sin señal también pregunta: al abrir, al cambiar de estación y al salir de la pregunta y volver', async () => {
    const { S, t } = await conAnaSinSenal()
    montar(t); await soy('Ana P.'); await screen.findByText(/es la lista guardada/)
    await u.click(boton(/^Sushi$/)); await screen.findByText('¿Quién revisa?')
    montar(t)   // salió sin contestar y volvió a entrar
    await soy('Beto R.'); await screen.findByTestId('rj-lista')
    expect(quienRevisa()).toMatch(/Beto R\./)
    t.senal = 'bien'
    await u.click(screen.getAllByTestId('rj-fila')[0]); await enviar(S)
    expect(S.abierta(ID(1001))?.empezo).toBe('Beto R.')
  })
  it('sin señal, «Cambiar» pregunta', async () => {
    await conAnaSinSenal()
    await u.click(screen.getByRole('button', { name: 'Cambiar' })); await soy('Beto R.')
    await screen.findByText(/es la lista guardada/)
    expect(quienRevisa()).toMatch(/Beto R\./)
  })
  it('sin señal y sin estación guardada: primero quién, después la estación', async () => {
    const { t } = await conAnaSinSenal()
    localStorage.removeItem('rec.jefe.estacion:aparato:tablet:local-ficticio:cocina')
    montar(t); await soy('Beto R.'); await elegir('Sushi')
    expect(quienRevisa()).toMatch(/Beto R\./)
    expect(nombres()[0]).toBe('01 sushi')
  })
  it('sin señal y con un solo jefe, entra directo', async () => {
    const t = tablet(servidor292(mundo(MEZCLA)))
    montar(t); await elegir('Cocina'); t.senal = 'sin'
    montar(t); await screen.findByText(/es la lista guardada/)
    expect(quienRevisa()).toMatch(/Ana P\./)
  })
  it('con un solo jefe no pregunta nada', async () => {
    montar(tablet(servidor292(mundo(MEZCLA)))); await elegir('Cocina')
    await u.click(boton(/^Sushi$/))
    expect(screen.queryByTestId('rj-quien')).toBeNull()
    expect(nombres()[0]).toBe('01 sushi')
  })
})

describe.each(['cocina', 'barra'] as const)('lo que otra persona dejó sin enviar · %s', area => {
  const ANA = 'Ana P.'; const BETO = 'Beto R.'
  const CLAVE = `rec.jefe.rev:aparato:tablet:local-ficticio:${area}:${ID(1000)}`
  const entrar = async (t: T, n: string) => {
    montar(t, area); await screen.findByText('¿Quién revisa?'); await u.click(screen.getByRole('button', { name: n })); await screen.findByTestId('rj-lista')
  }
  const abrir = async () => { await u.click(screen.getAllByTestId('rj-fila')[0]); await screen.findByTestId('rj-enviar') }
  /** Ana toca Enviar (o «No lo hacemos más») sin señal; vuelve la señal y entra Beto. */
  const dejaAna = async (antes?: () => void, noSeHace = false) => {
    const S = servidor292({ ...mundo([area, area]), jefes: [{ id: ID(1), nombre: ANA }, { id: ID(2), nombre: BETO }] }); const t = tablet(S)
    if (area === 'cocina') localStorage.setItem('rec.jefe.estacion:aparato:tablet:local-ficticio:cocina', '"cocina"')
    await entrar(t, ANA); await abrir()
    t.senal = 'sin'
    if (noSeHace) { await u.click(screen.getByRole('button', { name: 'No lo hacemos más' })); await u.click(screen.getByRole('button', { name: 'Sí, no lo hacemos más' })) }
    else await u.click(screen.getByTestId('rj-enviar'))
    await screen.findByText(/quedó guardado en esta tablet/)
    expect(JSON.parse(localStorage.getItem(CLAVE)!)).toMatchObject({ estado: 'sin_enviar', por: ID(1) })
    t.senal = 'bien'; antes?.()
    await entrar(t, BETO); await abrir()
    return S
  }
  const deQuien = (S: ReturnType<typeof servidor292>) => S.abierta(ID(1000))?.empezo
  const corregir = async () => { await u.click(screen.getAllByTestId('rj-linea')[0]); await u.click(screen.getByRole('button', { name: 'No lleva' })) }

  it.each([false, true])('sin tocar nada sale a nombre de quien lo dejó, y la ficha lo dice (no se hace más: %s)', async noSeHace => {
    const S = await dejaAna(undefined, noSeHace)
    expect(screen.getByTestId('rj-lo-dejo').textContent).toMatch(/^Lo dejó Ana P\. sin enviar/)
    await enviar(S)
    expect(deQuien(S)).toBe(ANA)
  })
  it('corregida por la otra persona, sale a nombre de quien corrigió', async () => {
    const S = await dejaAna()
    await corregir()
    expect(screen.queryByTestId('rj-lo-dejo')).toBeNull()
    await enviar(S)
    expect(deQuien(S)).toBe(BETO)
  })
  it('con otra acción, sale a nombre de quien la eligió', async () => {
    const S = await dejaAna()
    await u.click(screen.getByRole('button', { name: 'No lo hacemos más' })); await u.click(screen.getByRole('button', { name: 'Sí, no lo hacemos más' }))
    await waitFor(() => expect(S.enviados).toHaveLength(1))
    expect(deQuien(S)).toBe(BETO)
  })
  it('si quien lo dejó ya no es jefe (aunque la lista de la pantalla sea vieja), sale a nombre de quien está', async () => {
    const S = await dejaAna()
    ;(S.base as unknown as { jefes: { id: string }[] }).jefes = [{ id: ID(2), nombre: BETO } as { id: string }]
    await enviar(S)
    expect(deQuien(S)).toBe(BETO)
  })
  it('lo guardado antes, sin nombre, se manda como hasta ahora', async () => {
    const S = await dejaAna(() => { const g = JSON.parse(localStorage.getItem(CLAVE)!); delete g.por; localStorage.setItem(CLAVE, JSON.stringify(g)) })
    expect(screen.queryByTestId('rj-lo-dejo')).toBeNull()
    await enviar(S)
    expect(deQuien(S)).toBe(BETO)
  })
  it('si la base cambió y la otra persona elige «Seguir con lo mío», sale a su nombre', async () => {
    const S = await dejaAna()
    S.publicar(ID(1000), 77)
    await u.click(screen.getByTestId('rj-enviar'))
    await u.click(await screen.findByRole('button', { name: /^Seguir con lo mío/ })); await enviar(S)
    expect(deQuien(S)).toBe(BETO)
  })
})

it('corregida sin tocar «Enviar»: la fila dice lo mismo que cuenta el botón; la ficha de Sushi se titula de Sushi', async () => {
  montar(tablet(servidor292(mundo(MEZCLA)))); await elegir('Sushi')
  await u.click(screen.getAllByTestId('rj-fila')[0])
  expect(screen.getByTestId('rj-ficha-nombre').textContent).toBe('01 sushi · plato de Sushi')
  await u.click(screen.getAllByTestId('rj-linea')[0])
  await u.click(screen.getByRole('button', { name: 'No lleva' }))
  await u.click(screen.getByRole('button', { name: '‹ Recetas' }))
  await screen.findByTestId('rj-lista')
  expect(screen.getAllByTestId('rj-fila')[0].textContent).toMatch(/Corregida, sin enviar ›$/)
  await u.click(boton(/^Cocina$/))
  expect(boton(/^Sushi · 1 sin enviar$/)).toBeTruthy()
  await u.click(screen.getAllByTestId('rj-fila')[0])
  expect(screen.getByTestId('rj-ficha-nombre').textContent).toBe('00 cocina · plato de Cocina')
})

describe('no se pierde ninguna', () => {
  it('sin estación o con una que no se reconoce: sale en Cocina, marcada; la suma de las dos es el total', async () => {
    const areas = ['cocina', 'sushi', null, '', 'postres', 'sushi', 'barra']
    montar(tablet(servidor292(mundo(areas))))
    await elegir('Cocina')
    const cocina = nombres()
    expect(cocina).toEqual(['00 cocina', '02 nada', '03 ', '04 postres', '06 barra'].map(n => n.trimEnd() === '03' ? expect.stringMatching(/^03/) : n))
    expect(screen.getByTestId('rj-sin-estacion').textContent).toMatch(/^4 recetas no dicen de qué estación son: salen acá, en Cocina/)
    expect(screen.getAllByTestId('rj-fila').filter(b => /plato · sin estación/.test(b.textContent!))).toHaveLength(4)
    await u.click(boton(/^Sushi$/))
    const sushi = nombres()
    expect(sushi).toEqual(['01 sushi', '05 sushi'])
    expect(screen.queryByTestId('rj-sin-estacion')).toBeNull()
    expect(new Set([...cocina, ...sushi]).size).toBe(areas.length)
  })
  it('lo anotado sin señal sigue ahí al ir y volver, y la otra estación lo avisa', async () => {
    const S = servidor292(mundo(MEZCLA)); const t = tablet(S)
    montar(t); await elegir('Sushi')
    t.senal = 'sin'
    await u.click(screen.getAllByTestId('rj-fila')[0])
    await u.click(screen.getByTestId('rj-enviar'))
    await screen.findByText(/quedó guardado en esta tablet/)
    await u.click(screen.getByRole('button', { name: '‹ Recetas' }))
    await u.click(await screen.findByRole('button', { name: 'Cocina' }))
    expect(boton(/^Sushi · 1 sin enviar$/)).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/ya no está en tu lista/)
    t.senal = 'bien'
    montar(t); await screen.findByTestId('rj-lista')   // con señal y desde Cocina: tampoco lo da por suelto
    expect(screen.queryByTestId('rj-sueltas')).toBeNull()
    await u.click(boton(/^Sushi · 1 sin enviar$/))
    expect(screen.getAllByTestId('rj-fila')[0].textContent).toMatch(/01 sushi.*Sin enviar/)
    await u.click(screen.getAllByTestId('rj-fila')[0]); await enviar(S)
    expect(S.abierta(ID(1001))?.estado).toBe('enviada')
  })
  it('una estación sin nada por revisar lo dice y ofrece la otra; sin nada en ninguna, no ofrece', async () => {
    const S = servidor292(mundo(['cocina', 'sushi', 'cocina'])); const t = tablet(S)
    S.poner(ID(1001), 'enviada')
    montar(t); await elegir('Sushi')
    expect(screen.getByTestId('rj-estacion-lista').textContent).toMatch(/No quedan recetas por revisar en Sushi/)
    await u.click(screen.getByRole('button', { name: 'Pasar a Cocina (2 por revisar)' }))
    expect(nombres()).toEqual(['00 cocina', '02 cocina'])
    S.poner(ID(1000), 'enviada'); S.poner(ID(1002), 'enviada')
    montar(t); await screen.findByTestId('rj-lista')
    expect(screen.getByTestId('rj-estacion-lista').textContent).toBe('No quedan recetas por revisar en Cocina. ¡Gracias! En Sushi tampoco.')
    expect(screen.queryByTestId('rj-pasar')).toBeNull()
  })
  it('buscar una que es de la otra estación lo dice', async () => {
    montar(tablet(servidor292(mundo(MEZCLA)))); await elegir('Cocina')
    await u.type(screen.getByLabelText('Buscar receta'), '03 sushi')
    expect(screen.getByTestId('rj-lista').textContent).toMatch(/Acá no hay ninguna con ese nombre\. En Sushi sí\./)
  })
})

describe('el almacenamiento del navegador', () => {
  it('con algo ilegible guardado, vuelve a preguntar', async () => {
    localStorage.setItem('rec.jefe.estacion:aparato:tablet:local-ficticio:cocina', '"parrilla"')
    const t = tablet(servidor292(mundo(MEZCLA)))
    montar(t); await screen.findByTestId('rj-estacion')
    localStorage.setItem('rec.jefe.estacion:aparato:tablet:local-ficticio:cocina', '{roto')
    montar(t); await screen.findByTestId('rj-estacion')
  })
  it('si falla al leer y al guardar, se trabaja igual y la próxima vez pregunta de nuevo', async () => {
    const falla = () => { throw new Error('bloqueado') }
    vi.stubGlobal('localStorage', { getItem: falla, setItem: falla, removeItem: falla, key: falla, clear: falla, get length(): number { throw new Error('bloqueado') } })
    try {
      const S = servidor292(mundo(MEZCLA)); const t = tablet(S)
      montar(t); await elegir('Sushi')
      expect(nombres()).toHaveLength(5)
      await u.click(boton(/^Cocina$/))
      expect(nombres()[0]).toBe('00 cocina')
      await u.click(screen.getAllByTestId('rj-fila')[0]); await enviar(S)
      montar(t); await screen.findByTestId('rj-estacion')
    } finally { vi.unstubAllGlobals() }
  })
})

it('Barra no pregunta, no muestra estaciones y ve todas', async () => {
  montar(tablet(servidor292(mundo(['barra', 'barra', 'barra', '']))), 'barra')
  await screen.findByTestId('rj-lista')
  expect(screen.queryByTestId('rj-estacion')).toBeNull()
  expect(screen.queryByTestId('rj-estaciones')).toBeNull()
  expect(nombres()).toHaveLength(4)
  expect(document.body.textContent).not.toMatch(/estación|Sushi/i)
  expect(Object.keys(localStorage).filter(k => k.includes('estacion'))).toEqual([])
})
