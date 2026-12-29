// @vitest-environment happy-dom
// Recetario PR 7 · «Ligar lo que se vende» en pantalla, contra una base de mentira que se porta como la 298 (lote con id
// del cliente, «repetido», vínculos con id). Datos ficticios. Muerden: lo que «se parece» no viene marcado · doble toque,
// corte de red y dos personas no ligan de más · deshacer dice lo que quedó · un manager no deshace lo de otro.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { saludCruda } from '../salud/saludFicticia.testutil'
import { parsearSalud } from '../salud/saludLogica'
import { parsearDeshecho, parsearLote, parsearVinculos } from './ventaLogica'

type FilaMandada = Record<string, unknown> & { codigo: string; destino: string }
const B = vi.hoisted(() => ({
  codigos: [] as { codigo: string; nombre: string; pct: number; vendidos: number }[],
  vinculos: new Map<string, { id: string; destino: string; lote?: string }>(),
  /** Vínculos con fecha futura: código → desde. */
  futuros: new Map<string, string>(),
  fichas: [] as { id: string; nombre: string; area: string; tipo: string }[],
  preparaciones: [] as { id: string; nombre: string; area: string; tipo: string }[],
  /** Si está, la lectura de Salud espera a que se resuelva. */
  esperas: [] as Promise<void>[],
  falla: false,
  /** Si está, ligar espera (la respuesta tarda). */
  tarda: null as null | Promise<void>,
  lotes: new Map<string, { filas: unknown[]; yo: boolean; res?: object }>(),
  /** Corre justo antes de la N-ésima lectura de vínculos (cuenta hacia atrás). */
  antesDeLeer: null as null | { en: number; f: () => void },
  mandados: [] as { lote: string; filas: unknown[] }[],
  /** null = contesta; 'antes' = se corta y no entró; 'despues' = entró y se perdió la respuesta. */
  corte: null as null | 'antes' | 'despues',
  rechazar: new Map<string, string>(),
  n: 0,
  deshacer: vi.fn(),
}))
vi.mock('../../../shared/api/recetarioVinculos', () => {
  const red = { ok: false, error: 'Sin señal: probá de nuevo cuando vuelva.', red: true }
  return {
    leerSalud: async () => {
      if (B.falla) return red
      const sin = B.codigos.filter(c => !B.vinculos.has(c.codigo))
      const con = B.codigos.filter(c => B.vinculos.has(c.codigo)).reduce((s, c) => s + c.pct, 0)
      await B.esperas.shift()
      return { ok: true, dato: parsearSalud({ ...saludCruda({ sin_decidir: { codigos: sin.length, frena: 1 - con, items: sin } }, { con_decision: con }), codigos_vendidos: B.codigos.length }) }
    },
    leerVendidos: async () => null,
    leerVinculos: async () => { if (B.antesDeLeer && --B.antesDeLeer.en === 0) B.antesDeLeer.f(); return { ok: true, dato: parsearVinculos({
      local: 'l', hoy: '2026-12-23', codigos: [...[...B.vinculos].map(([codigo, x]) => ({ id: x.id, codigo, destino: x.destino, desde: null as string | null, lote: x.lote })),
        ...[...B.futuros].map(([codigo, desde]) => ({ id: `futuro-${codigo}`, codigo, destino: 'receta', desde, lote: 'otro' }))]
        .map(x => ({ ...x, receta: 'Plato A', porciones: 1, nombre_pos: x.codigo, nombre_pos_hoy: x.codigo, cambio_de_nombre: false })),
      lotes: [...B.lotes].map(([id, l]) => ({ id, tipo: 'venta', hecho_en: '2026-12-23T10:00:00Z', yo: l.yo, ligados: l.filas.length })),
    }) } },
    leerCandidatos: async () => ({ ok: true, dato: {
      fichas: B.fichas, preparaciones: B.preparaciones,
      productos: [{ id: 'px', nombre: 'Gaseosa Ficticia 330 ml', unidad: 'botella', area: 'barra', base: 'ml', contenido: 330 }],
    } }),
    ligarVenta: async (lote: string, _l: string, filas: FilaMandada[]) => {
      B.mandados.push({ lote, filas })
      if (B.corte === 'antes') return red
      await B.tarda
      const previo = B.lotes.get(lote)?.res
      if (previo) return { ok: true, dato: parsearLote({ ...previo, repetido: true }) }   // como la 298: lo del primer envío
      const repetido = B.lotes.has(lote)
      const res = filas.map((f, i) => {
        const motivo = B.rechazar.get(f.codigo)
        if (motivo) return { i: i + 1, codigo: f.codigo, resultado: 'rechazado', motivo }
        const antes = B.vinculos.get(f.codigo)
        if (!repetido) B.vinculos.set(f.codigo, { id: `v${++B.n}`, destino: f.destino === 'no_gasta' ? 'no_gasta' : 'receta', lote })
        return { i: i + 1, codigo: f.codigo, resultado: 'ligado', anteriores: antes ? [antes.id] : [] }
      })
      const bien = res.filter(r => r.resultado === 'ligado')
      const dato = { lote, ligados: bien.length, ya_estaban: 0, rechazados: res.length - bien.length, repetido, filas: res }
      if (!repetido) B.lotes.set(lote, { filas: bien, yo: true, res: dato })
      if (B.corte === 'despues' && !repetido) return red   // se pierde solo la primera respuesta
      return { ok: true, dato: parsearLote(dato) }
    },
    deshacerVinculos: (l: string) => B.deshacer(l),
  }
})
import LigarVenta, { VIGILAR_CADA_MS } from './LigarVenta'
import { olvidarBorradores } from './borrador'
import { anotarEnvio } from '../envio/enElAparato'

const nada = () => {}
const abrir = async (rol = 'owner') => {
  render(<LigarVenta local="l" rol={rol} usuario="u" onOcupado={nada} onVolver={nada} />)
  await screen.findByTestId('con-decision')
}
const boton = () => screen.getByTestId('ligar') as HTMLButtonElement
const marca = (c: string) => within(screen.getByTestId(`fila-${c}`)).getByRole('checkbox') as HTMLInputElement
const mandados = () => B.mandados.map(m => m.filas.map(f => (f as FilaMandada).codigo))
const duda = () => screen.getByTestId('envio-en-duda').textContent
const enDuda = (n: string) => within(screen.getByTestId('envio-en-duda')).getByRole('button', { name: n }) as HTMLButtonElement
// El primer envío (códigos 1 y 4) «se corta»; `llega` lo hace entrar después, como un pedido que quedó en el camino. Igual
// que la 298: reemplaza lo que haya en ese código y su id vale una sola vez.
async function cortado() {
  await abrir()
  B.corte = 'antes'
  fireEvent.click(boton())
  await waitFor(() => expect(duda()).toContain('No entraron'))
  B.corte = null
  const viejo = B.mandados[0]
  const llega = () => {
    if (B.lotes.has(viejo.lote)) return
    const res = (viejo.filas as FilaMandada[]).map((f, i) => {
      const antes = B.vinculos.get(f.codigo)
      B.vinculos.set(f.codigo, { id: `v${++B.n}`, destino: 'receta', lote: viejo.lote })
      return { i: i + 1, codigo: f.codigo, resultado: 'ligado', anteriores: antes ? [antes.id] : [] }
    })
    B.lotes.set(viejo.lote, { filas: res, yo: true, res: { lote: viejo.lote, ligados: res.length, filas: res } })
  }
  return { viejo, llega }
}
/** Con «Otra», deja un código en otra ficha. */
const elegirOtra = (nombre: string) => {
  fireEvent.click(screen.getByRole('button', { name: `Otra: ${nombre}` }))
  fireEvent.click(screen.getByText('Buscar otra ficha…'))
  fireEvent.click(screen.getByRole('button', { name: /Plato Bonito/ }))
}
const cancelar = async () => {
  fireEvent.click(enDuda('Cancelar el envío'))
  await waitFor(() => expect(boton().textContent).toContain('Ligar'))
}
beforeEach(() => {
  localStorage.clear()
  B.codigos = [
    { codigo: '1', nombre: 'PLATO A', pct: 0.4, vendidos: 10 }, { codigo: '2', nombre: 'PLATO BONITO GRANDE', pct: 0.3, vendidos: 5 },
    { codigo: '3', nombre: 'GASEOSA FICTICIA', pct: 0.2, vendidos: 9 }, { codigo: '4', nombre: 'PERSONAS', pct: 0, vendidos: 99 }, { codigo: '5', nombre: 'ALGO NUEVO', pct: 0.1, vendidos: 1 },
  ]
  B.vinculos.clear(); B.lotes.clear(); B.rechazar.clear(); B.futuros.clear(); B.mandados = []; B.corte = null; B.esperas = []; B.falla = false; B.antesDeLeer = null; B.tarda = null; B.preparaciones = []; olvidarBorradores()
  B.fichas = [{ id: 'fa', nombre: 'Plato A', area: 'cocina', tipo: 'plato' }, { id: 'fb', nombre: 'Plato Bonito', area: 'cocina', tipo: 'plato' }]; B.n = 0; B.deshacer.mockReset()
})
afterEach(cleanup)

describe('qué viene marcado', () => {
  it('sin ventas no dice que todo tiene su decisión; con todo ligado, sí. El título es el del renglón', async () => {
    B.vinculos = new Map(B.codigos.map((c, i) => [c.codigo, { id: `v${i}`, destino: 'receta', lote: 'x' }])); await abrir()
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Confirmar qué receta es cada cosa que se vende'); expect(document.body.textContent).toContain('ya tiene su decisión')
    cleanup(); B.vinculos.clear(); B.codigos = []; await abrir()
    expect(document.body.textContent).toContain('no se puede saber si falta algo'); expect(document.body.textContent).not.toContain('ya tiene su decisión')
  })
  it('solo «mismo nombre» y «no gasta producto»; un toque los liga en UN lote y dice cuánto subió', async () => {
    await abrir()
    expect(['1', '2', '3', '4', '5'].map(c => marca(c).checked)).toEqual([true, false, false, true, false])
    expect(boton().textContent).toBe('Ligar los 2 marcados · 40 % de la venta')
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('2 ligados. La venta con decisión pasó de 0 % a 40 %.'))
    expect(mandados()).toEqual([['1', '4']])
    expect(screen.queryByTestId('fila-1')).toBeNull()
  })
  it('«Sí» marca la parecida y la que se vende tal cual, que va con su producto y cuánto lleva', async () => {
    await abrir()
    fireEvent.click(screen.getByRole('button', { name: 'Sí: PLATO BONITO GRANDE' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sí: GASEOSA FICTICIA' }))
    expect(B.mandados).toEqual([])
    expect(boton().textContent).toBe('Ligar los 4 marcados · 90 % de la venta')
    fireEvent.click(boton())
    await waitFor(() => expect(B.mandados.length).toBe(1))
    expect(B.mandados[0].filas).toContainEqual({ codigo: '3', destino: 'tal_cual', porciones: 1, producto_id: 'px', cantidad: 330, unidad: 'ml' })
  })
  it('«Decidir ▾»: pedir la ficha a Barra, y «Decidir después» no liga', async () => {
    await abrir()
    fireEvent.click(screen.getByRole('button', { name: 'Otra: ALGO NUEVO' }))
    fireEvent.click(screen.getByText(/pedirla a Cocina/)); fireEvent.click(screen.getByRole('button', { name: 'Barra' }))
    expect(marca('5').checked).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Otra: PLATO A' }))
    fireEvent.click(screen.getByText('Decidir después'))
    fireEvent.click(boton())
    await waitFor(() => expect(B.mandados.length).toBe(1))
    expect(B.mandados[0].filas).toEqual([{ codigo: '5', destino: 'pedir_ficha', porciones: 1, area: 'barra' }, { codigo: '4', destino: 'no_gasta', porciones: 1 }])
  })
  it('lo que la base rechaza queda en la lista, sin marcar y con su motivo', async () => {
    B.rechazar.set('1', 'ficha_no_existe')
    await abrir()
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('detalles').textContent).toContain('PLATO A: esa ficha ya no está en uso'))
    expect(marca('1').checked).toBe(false)
  })
  it.each([['otra_persona_esta_ligando_ese_ingrediente', 'fa'], ['ficha_no_existe', 'nueva-a']])('rechazada por «%s»: al marcarla de nuevo va %s', async (motivo, ficha) => {
    B.rechazar.set('1', motivo)
    await abrir()
    B.fichas = [{ id: 'nueva-a', nombre: 'Plato A', area: 'cocina', tipo: 'plato' }]
    fireEvent.click(boton())
    await screen.findByTestId('detalles')
    fireEvent.click(marca('1'))
    fireEvent.click(boton())
    await waitFor(() => expect(B.mandados.length).toBe(2))
    expect(B.mandados[1].filas[0]).toMatchObject({ codigo: '1', receta_id: ficha })
  })
})

it('el aviso se trae a la vista: con la lista bajada, el resultado y «Deshacer» quedarían arriba sin verse', async () => {
  const ver = vi.fn()
  const antes = Element.prototype.scrollIntoView
  Element.prototype.scrollIntoView = ver
  try {
    await abrir()
    expect(ver).not.toHaveBeenCalled()
    fireEvent.click(boton())
    await waitFor(() => expect(ver).toHaveBeenCalled())
  } finally { Element.prototype.scrollIntoView = antes }
})

describe('no se liga de más', () => {
  it('dos toques seguidos: una sola llamada', async () => {
    await abrir()
    act(() => { boton().click(); boton().click() })
    await screen.findByTestId('aviso')
    expect(B.mandados.length).toBe(1)
  })
  it('se corta y no entró: lo dice en plural, y «Mandar de nuevo» manda lo mismo con el MISMO id', async () => {
    await abrir()
    B.corte = 'antes'
    fireEvent.click(boton())
    await waitFor(() => expect(duda()).toContain('No entraron los 2 que mandaste. Mandalos de nuevo tal cual, o cancelá el envío para cambiarlos.'))
    B.corte = null
    fireEvent.click(enDuda('Mandar de nuevo'))
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('2 ligados'))
    expect(B.mandados.length).toBe(2)
    expect(B.mandados[1]).toEqual(B.mandados[0])
    expect(screen.queryByTestId('envio-en-duda')).toBeNull()
  })
  it('se corta pero entró: lo encuentra en los lotes, repite el MISMO id para saber qué pasó y no liga dos veces', async () => {
    await abrir()
    B.corte = 'despues'
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('Lo que mandaste sí llegó. 2 ligados.'))
    expect(within(screen.getByTestId('aviso')).getByRole('button', { name: 'Deshacer' })).toBeTruthy()
    expect(new Set(B.mandados.map(m => m.lote)).size).toBe(1)
    expect(B.n).toBe(2)
    expect(screen.queryByTestId('nota')).toBeNull()   // lo propio no se cuenta como de otra persona
  })
  it('otra persona decidió uno mientras tanto: ese no se manda, el resto sí, y se dice cuál', async () => {
    await abrir()
    B.vinculos.set('1', { id: 'de-otro', destino: 'receta' })
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('detalles').textContent).toContain('Otra persona acaba de decidir este código, y no se tocó: PLATO A.'))
    expect(mandados()).toEqual([['4']])
    expect(B.vinculos.get('1')!.id).toBe('de-otro')
  })
  it('se perdió la respuesta y la base había rechazado: dice cuál quedó sin ligar; con 0 ligados no es un aviso de éxito', async () => {
    for (const c of ['1', '4']) B.rechazar.set(c, 'ficha_no_existe')
    await abrir()
    B.corte = 'despues'
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('No se ligó ninguno (abajo, por qué)'))
    expect(screen.getByTestId('aviso').className).toContain('error')
    expect(screen.getByTestId('detalles').textContent).toContain('PLATO A: esa ficha ya no está en uso')
    expect(within(screen.getByTestId('aviso')).queryByRole('button', { name: 'Deshacer' })).toBeNull()
  })
  it('vuelve la señal y se toca a la vez: no se cruzan ni explota', async () => {
    await cortado()
    const fallas: unknown[] = []
    const anotar = (e: unknown) => { fallas.push(e) }
    process.on('unhandledRejection', anotar)
    act(() => { window.dispatchEvent(new Event('online')); enDuda('Mandar de nuevo').click() })
    expect(duda()).toContain('Comprobando si entraron')
    await waitFor(() => expect(duda()).toContain('No entraron'))
    expect(B.mandados.length).toBe(1)
    process.off('unhandledRejection', anotar)
    expect(fallas).toEqual([])
  })
  it('sin señal no se liga', async () => {
    await abrir()
    act(() => { window.dispatchEvent(new Event('offline')) })
    expect(boton().disabled).toBe(true)
    expect(screen.getByText(/Sin señal: ves la última lista/)).toBeTruthy()
    act(() => { window.dispatchEvent(new Event('online')) })
  })
})

describe('un envío sin respuesta queda fijo hasta saber si entró', () => {
  it('sus filas no se tocan y no se manda nada más; el resto se puede elegir', async () => {
    await cortado()
    expect(marca('1').disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Otra: PLATO A' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByTestId('fila-1').textContent).toContain('mandado, falta saber si entró')
    fireEvent.click(screen.getByRole('button', { name: 'Sí: PLATO BONITO GRANDE' }))
    expect(marca('2').checked).toBe(true)
    expect(boton().textContent).toContain('Ligar el marcado')
    expect(boton().disabled).toBe(true)
    fireEvent.click(boton())
    expect(B.mandados.length).toBe(1)
  })
  it('una fila fija no cambia de decisión aunque al releer la sugerencia sea otra', async () => {
    const { viejo } = await cortado()
    B.fichas = [{ id: 'nueva-a', nombre: 'Plato A', area: 'cocina', tipo: 'plato' }]
    fireEvent.click(enDuda('Mandar de nuevo'))
    await waitFor(() => expect(B.mandados.length).toBe(2))
    expect(B.mandados[1]).toEqual(viejo)
    expect(viejo.filas[0]).toMatchObject({ receta_id: 'fa' })
  })
  it('viejo primero: «Mandar de nuevo» lo reconoce, no liga dos veces y lo elegido aparte sigue ahí', async () => {
    const { llega } = await cortado()
    fireEvent.click(screen.getByRole('button', { name: 'Sí: PLATO BONITO GRANDE' }))
    llega()
    fireEvent.click(enDuda('Mandar de nuevo'))
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('Lo que mandaste sí llegó. 2 ligados'))
    expect(document.body.textContent).not.toContain('Otra persona')
    expect([B.n, marca('2').checked]).toEqual([2, true])
  })
  it('durante: entra entre la comprobación y el reintento, y tampoco liga dos veces', async () => {
    const { llega } = await cortado()
    let soltar = () => {}
    B.tarda = new Promise<void>(ok => { soltar = ok })
    fireEvent.click(enDuda('Mandar de nuevo'))
    await waitFor(() => expect(B.mandados.length).toBe(2))
    llega()
    await act(async () => { soltar() })
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('sí llegó. 2 ligados'))
    expect(B.n).toBe(2)
  })
  it('nuevo primero: el viejo que llega después no cambia nada (mismo id)', async () => {
    const { viejo, llega } = await cortado()
    fireEvent.click(enDuda('Mandar de nuevo'))
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('2 ligados'))
    llega()
    expect(B.mandados[1].lote).toBe(viejo.lote)
    expect(B.n).toBe(2)
  })
  it('dos cortes seguidos: sigue fijo, con el mismo id', async () => {
    const { viejo } = await cortado()
    B.corte = 'antes'
    fireEvent.click(enDuda('Mandar de nuevo'))
    await waitFor(() => expect(B.mandados.length).toBe(2))
    await waitFor(() => expect(duda()).toContain('No entraron'))
    B.corte = null
    fireEvent.click(enDuda('Mandar de nuevo'))
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('2 ligados'))
    expect(B.mandados.map(m => m.lote)).toEqual([viejo.lote, viejo.lote, viejo.lote])
  })
  it('no se puede ni comprobar: ofrece solo «Comprobar ahora», y cuando se puede, sale', async () => {
    await abrir()
    B.corte = 'antes'
    B.antesDeLeer = { en: 1, f: () => { B.falla = true } }
    fireEvent.click(boton())
    await waitFor(() => expect(duda()).toContain('todavía no se sabe si entraron los 2 que mandaste. Quedan fijos'))
    expect(within(screen.getByTestId('envio-en-duda')).getAllByRole('button').map(b => b.textContent)).toEqual(['Comprobar ahora'])
    B.falla = false; B.corte = null
    fireEvent.click(enDuda('Comprobar ahora'))
    await waitFor(() => expect(enDuda('Cancelar el envío')).toBeTruthy())
    await cancelar()
    expect(marca('1').disabled).toBe(false)
  })
  it('salir y volver con la duda: sigue fijo; si entró mientras tanto, lo cuenta; no lo suma a «sin mandar»', async () => {
    const { llega } = await cortado()
    cleanup()
    await abrir()
    await waitFor(() => expect(duda()).toContain('No entraron'))
    expect(marca('1').disabled).toBe(true)
    expect(screen.queryByTestId('retomadas')).toBeNull()
    cleanup(); llega()
    await abrir()
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('sí llegó. 2 ligados'))
    expect(screen.queryByTestId('envio-en-duda')).toBeNull()
  })
  it('se ligó y falló la relectura: un solo cartel, que dice que entró; al releer no lo toma por ajeno', async () => {
    await abrir()
    let soltar = () => {}
    B.tarda = new Promise<void>(ok => { soltar = ok })
    fireEvent.click(boton())
    await waitFor(() => expect(B.mandados.length).toBe(1))
    B.falla = true
    await act(async () => { soltar() })
    const unSolo = () => {
      expect(screen.getByTestId('aviso').textContent).toContain('2 ligados. Falta releer la lista: hasta entonces quedan fijos.')
      expect(screen.queryByTestId('envio-en-duda')).toBeNull()
      expect(document.body.textContent).not.toMatch(/no se sabe si|Lo que ves es la última lista/)
    }
    await waitFor(unSolo)
    expect(marca('1').disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Releer la lista' }))   // vuelve a fallar: sigue sabiéndose que entró
    await waitFor(() => expect(screen.getByRole('button', { name: 'Releer la lista' })).toBeTruthy())
    unSolo()
    B.falla = false
    fireEvent.click(screen.getByRole('button', { name: 'Releer la lista' }))
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('sí llegó. 2 ligados'))
    expect(screen.queryByTestId('fila-1')).toBeNull()
    expect(document.body.textContent).not.toMatch(/Otra persona|cambió mientras tanto/)
  })
  it('otra persona ligó lo mismo mientras estaba en duda: no se manda de nuevo encima, y se sale cancelando', async () => {
    await cortado()
    B.vinculos.set('1', { id: 'ajeno', destino: 'receta', lote: 'de-otra' })
    fireEvent.click(enDuda('Mandar de nuevo'))
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('No se mandó de nuevo: mientras tanto cambió 1.'))
    expect([B.mandados.length, B.vinculos.get('1')!.id]).toEqual([1, 'ajeno'])
    await cancelar()
    expect(screen.queryByTestId('envio-en-duda')).toBeNull()
    fireEvent.click(boton())
    await waitFor(() => expect(B.mandados.length).toBe(2))
    expect([mandados()[1], B.vinculos.get('1')!.id]).toEqual([['4'], 'ajeno'])
  })
  it('N2 · lo nuestro entró y otra persona lo cambió antes de comprobar: dice que vale lo suyo, no solo «ligado»', async () => {
    const { llega } = await cortado()
    llega()
    B.vinculos.set('1', { id: 'ajeno', destino: 'no_gasta', lote: 'de-otra' })
    B.lotes.set('de-otra', { filas: [1], yo: false })
    act(() => { window.dispatchEvent(new Event('online')) })
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('Ojo: 1 ya cambió después'))
    expect(screen.getByTestId('detalles').textContent).toContain('1: se ligó, pero después otra persona lo cambió. Ahora vale: no gasta producto.')
  })
})

describe('cerrar la app con un envío en duda', () => {
  const cerrarLaApp = () => { cleanup(); olvidarBorradores() }
  const enAparato = () => Object.keys(localStorage).filter(k => k.startsWith('satori.envio|'))
  it('se anota ANTES de mandar, sin nombres; con la respuesta se borra', async () => {
    await abrir()
    let soltar = () => {}
    B.tarda = new Promise<void>(ok => { soltar = ok })
    fireEvent.click(boton())
    await waitFor(() => expect(B.mandados.length).toBe(1))
    expect(enAparato()).toEqual([`satori.envio|venta|u|l|${B.mandados[0].lote}`])
    expect(localStorage.getItem(enAparato()[0])).not.toMatch(/plato|personas/i)
    await act(async () => { soltar() })
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('2 ligados'))
    expect(enAparato()).toEqual([])
  })
  it('al volver, sus filas están fijas con lo que se mandó, se comprueba solo y se puede mandar lo mismo', async () => {
    await abrir()
    elegirOtra('PLATO A')
    B.corte = 'antes'
    fireEvent.click(boton())
    await waitFor(() => expect(duda()).toContain('No entraron'))
    B.corte = null
    cerrarLaApp()
    await abrir()
    await waitFor(() => expect(duda()).toContain('No entraron los 2'))
    expect([marca('1').disabled, marca('1').checked, boton().disabled]).toEqual([true, true, true])
    expect(screen.getByTestId('fila-1').textContent).toContain('Plato Bonito')
    fireEvent.click(enDuda('Mandar de nuevo'))
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('2 ligados'))
    expect(B.mandados[1]).toEqual(B.mandados[0])
  })
  it('si entró con la app cerrada, lo dice al volver', async () => {
    const { llega } = await cortado()
    cerrarLaApp(); llega()
    await abrir()
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('Lo que mandaste sí llegó. 2 ligados'))
    expect(document.body.textContent).not.toContain('cambió mientras tanto')
  })
  it('cerrar, volver, cancelar, ligar otra cosa y que el viejo la pise: se entera', async () => {
    const { llega } = await cortado()
    cerrarLaApp()
    await abrir()
    await waitFor(() => expect(duda()).toContain('No entraron'))
    await cancelar()
    elegirOtra('PLATO A')
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('2 ligados'))
    llega()
    cerrarLaApp()
    await abrir()
    expect(screen.getByTestId('tardio').textContent).toContain('Quedó ligado: 1, 4.')
  })
  it('otra persona ligó lo mismo con la app cerrada: tampoco se manda encima', async () => {
    await cortado()
    cerrarLaApp()
    B.vinculos.set('4', { id: 'ajeno', destino: 'receta', lote: 'de-otra' })
    await abrir()
    await waitFor(() => expect(duda()).toContain('No entraron'))
    fireEvent.click(enDuda('Mandar de nuevo'))
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('mientras tanto cambió 4.'))
    expect(B.mandados.length).toBe(1)
  })
  it('entra otra cuenta: no ve la duda ajena ni la borra; al volver la primera, sigue', async () => {
    const { viejo } = await cortado()
    cleanup()
    render(<LigarVenta local="l" rol="owner" usuario="otra" onOcupado={nada} onVolver={nada} />)
    await screen.findByTestId('con-decision')
    expect(screen.queryByTestId('envio-en-duda')).toBeNull()
    expect(marca('1').disabled).toBe(false)
    fireEvent.click(marca('1'))   // guarda algo suyo
    cleanup()
    await abrir()
    await waitFor(() => expect(duda()).toContain('No entraron'))
    expect(enAparato()).toEqual([`satori.envio|venta|u|l|${viejo.lote}`])
  })
  it('cambio de algo ya ligado: al volver y cancelar, lo elegido sigue (se compara con lo que había al mandarlo)', async () => {
    B.vinculos.set('9', { id: 'v9', destino: 'no_gasta' })
    B.codigos = []
    const aDecididos = () => fireEvent.click(screen.getByRole('button', { name: /Ya decididos/ }))
    await abrir()
    aDecididos()
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar: 9' }))
    fireEvent.click(screen.getByText('Buscar otra ficha…'))
    fireEvent.click(screen.getByRole('button', { name: /Plato Bonito/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Desde ese día' }))
    B.corte = 'antes'
    fireEvent.click(boton())
    await waitFor(() => expect(duda()).toContain('No entró el que mandaste'))
    B.corte = null
    cerrarLaApp()
    await abrir()
    await waitFor(() => expect(duda()).toContain('No entró el que mandaste'))
    aDecididos()
    expect(screen.getByTestId('cambio').textContent).toContain('mandado, falta saber si entró')
    fireEvent.click(enDuda('Cancelar el envío'))
    await waitFor(() => expect(screen.queryByTestId('envio-en-duda')).toBeNull())
    await waitFor(() => expect(boton().disabled).toBe(false))
    expect(screen.queryByTestId('nota')).toBeNull()
    expect(screen.getByTestId('cambio').textContent).toContain('Plato Bonito')
  })
  it('dos pestañas: resolver el de una deja anotado el de la otra', async () => {
    await cortado()
    anotarEnvio('venta', 'u', 'l', 'otra-pestana', Date.now() + 1, { filas: [{ codigo: '5', destino: 'no_gasta', porciones: 1 }], lista: 'sinDecidir', visto: [] })
    fireEvent.click(enDuda('Mandar de nuevo'))
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('2 ligados'))
    expect(enAparato()).toEqual(['satori.envio|venta|u|l|otra-pestana'])
  })
  it('dos pestañas: lo de una no borra lo anotado por la otra, y al volver están las dos', async () => {
    const { viejo } = await cortado()
    anotarEnvio('venta', 'u', 'l', 'otra-pestana', Date.now() + 1, { filas: [{ codigo: '5', destino: 'no_gasta', porciones: 1 }], lista: 'sinDecidir', visto: [] })
    await cancelar()
    expect(enAparato().sort()).toEqual([`satori.envio|venta|u|l|${viejo.lote}`, 'satori.envio|venta|u|l|otra-pestana'].sort())
    cerrarLaApp()
    anotarEnvio('venta', 'u', 'l', 'tercera', Date.now() + 2, { filas: [{ codigo: '2', destino: 'no_gasta', porciones: 1 }], lista: 'sinDecidir', visto: [] })
    await abrir()
    await waitFor(() => expect(duda()).toContain('No entró el que mandaste'))
    expect(['1', '2', '5'].map(c => marca(c).disabled)).toEqual([false, true, true])
    fireEvent.click(enDuda('Cancelar el envío'))
    await waitFor(() => expect(marca('5').disabled).toBe(false))
    expect(marca('2').disabled).toBe(true)   // la otra sigue en duda: se resuelve después
    expect(duda()).toContain('el que mandaste')
  })
})

describe('cancelar un envío que igual puede llegar', () => {
  it('cancelar suelta las filas y lo nuevo va con otro id', async () => {
    const { viejo } = await cortado()
    await cancelar()
    elegirOtra('PLATO A')
    fireEvent.click(boton())
    await waitFor(() => expect(B.mandados.length).toBe(2))
    expect(B.mandados[1].lote).not.toBe(viejo.lote)
    expect(B.mandados[1].filas[0]).toMatchObject({ codigo: '1', receta_id: 'fb' })
  })
  it('el cancelado entra antes de mandar lo nuevo: no se pisa a ciegas; lo elegido después sigue marcado, a la vista', async () => {
    const { llega } = await cortado()
    await cancelar()
    elegirOtra('PLATO A')
    llega()
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('tardio').textContent).toContain('Quedó ligado: 1, 4. Lo que elegiste después sigue marcado en «Ya decididos».'))
    expect(B.mandados.length).toBe(1)
    expect(document.body.textContent).not.toContain('Otra persona')
    fireEvent.click(screen.getByRole('button', { name: /Ya decididos/ }))
    expect(screen.getByTestId('cambio').textContent).toContain('Plato Bonito')
    fireEvent.click(boton())
    await waitFor(() => expect(B.mandados.length).toBe(2))
    expect(B.mandados[1].filas).toEqual([expect.objectContaining({ codigo: '1', receta_id: 'fb' })])
  })
  it('entra justo en el medio: queda lo nuevo y dice que el otro era el cancelado, no de otra persona', async () => {
    const { llega } = await cortado()
    await cancelar()
    elegirOtra('PLATO A')
    let soltar = () => {}
    B.tarda = new Promise<void>(ok => { soltar = ok })
    fireEvent.click(boton())
    await waitFor(() => expect(B.mandados.length).toBe(2))
    llega()
    await act(async () => { soltar() })
    await waitFor(() => expect(screen.getByTestId('detalles').textContent).toContain('Justo antes había llegado el envío que cancelaste'))
    expect(screen.getByTestId('detalles').textContent).not.toContain('Otra persona')
    expect(B.vinculos.get('1')!.lote).toBe(B.mandados[1].lote)
  })
  /** Cancela, liga otra cosa y recién ahí entra el viejo, que pisa lo nuevo. */
  async function pisado() {
    const { viejo, llega } = await cortado()
    await cancelar()
    elegirOtra('PLATO A')
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('2 ligados'))
    llega()
    return viejo
  }
  it('N1 · entra después de lo nuevo: la pantalla se entera sola y ofrece «Deshacer» ese lote', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      const viejo = await pisado()
      expect(screen.queryByTestId('tardio')).toBeNull()
      await act(async () => { await vi.advanceTimersByTimeAsync(VIGILAR_CADA_MS) })
      await waitFor(() => expect(screen.getByTestId('tardio').textContent).toContain('Llegó tarde el envío que habías cancelado. Quedó ligado: 1, 4.'))
      expect(screen.queryByTestId('aviso')).toBeNull()   // el «2 ligados» de lo nuevo ya no es cierto
      B.deshacer.mockResolvedValue({ ok: true, dato: parsearDeshecho({ deshechos: 2, quedaron: [] }) })
      fireEvent.click(within(screen.getByTestId('tardio')).getByRole('button', { name: 'Deshacer' }))
      await waitFor(() => expect(B.deshacer).toHaveBeenCalledWith(viejo.lote))
    } finally { vi.useRealTimers() }
  })
  it('N1 · se cerró la app antes de que entrara: al volver lo dice igual, y «Entendido» lo saca', async () => {
    await pisado()
    cleanup(); olvidarBorradores()
    await abrir()
    expect(screen.getByTestId('tardio').textContent).toContain('Quedó ligado: 1, 4.')
    fireEvent.click(within(screen.getByTestId('tardio')).getByRole('button', { name: 'Entendido' }))
    cleanup(); olvidarBorradores()
    await abrir()
    expect(screen.queryByTestId('tardio')).toBeNull()
  })
  it('«Deshacer» el tardío no pierde lo elegido después: vuelve a «Sin decidir», marcado', async () => {
    const { viejo, llega } = await cortado()
    await cancelar()
    elegirOtra('PLATO A')
    llega()
    fireEvent.click(boton())
    await screen.findByTestId('tardio')
    B.deshacer.mockImplementation(async () => { B.vinculos.clear(); B.lotes.delete(viejo.lote); return { ok: true, dato: parsearDeshecho({ deshechos: 2, quedaron: [] }) } })
    fireEvent.click(within(screen.getByTestId('tardio')).getByRole('button', { name: 'Deshacer' }))
    await waitFor(() => expect(marca('1').checked).toBe(true))
    expect(screen.getByTestId('fila-1').textContent).toContain('Plato Bonito')
  })
})

// Reemplaza la ficha de un código por otra igual (otro id) y hace releer con «Deshacer» de un lote cualquiera.
async function releer() {
  B.deshacer.mockResolvedValue({ ok: true, dato: parsearDeshecho({ deshechos: 1, quedaron: [] }) })
  fireEvent.click(within(screen.getByTestId('ultimos-lotes')).getAllByRole('button', { name: 'Deshacer' })[0])
  await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('1 deshecho'))
}
describe('lo aceptado queda fijo', () => {
  const otras = () => [{ id: 'nueva-a', nombre: 'Plato A', area: 'cocina', tipo: 'plato' }, { id: 'nueva-b', nombre: 'Plato Bonito Grande Especial', area: 'cocina', tipo: 'plato' }]
  beforeEach(() => { B.lotes.set('viejo', { filas: [1], yo: true }) })
  it('«Sí» y releer con otras fichas: se liga la que se aceptó, y la que venía marcada sola se desmarca y lo dice', async () => {
    await abrir()
    fireEvent.click(screen.getByRole('button', { name: 'Sí: PLATO BONITO GRANDE' }))
    B.fichas = otras()
    await releer()
    expect([marca('1').checked, marca('2').checked]).toEqual([false, true])
    expect(screen.getByTestId('nota').textContent).toContain('La propuesta cambió al releer la lista y quedó sin marcar, para que la mires: PLATO A.')
    fireEvent.click(boton())
    await waitFor(() => expect(B.mandados.length).toBe(1))
    expect(B.mandados[0].filas.map(f => [(f as FilaMandada).codigo, (f as FilaMandada).receta_id])).toEqual([['2', 'fb'], ['4', undefined]])
  })
  it.each([
    ['la casilla', () => { fireEvent.click(marca('1')); fireEvent.click(marca('1')) }],
    ['«Marcar todos»', () => { fireEvent.click(screen.getByText('Desmarcar todos')); fireEvent.click(screen.getByText('Marcar todos')) }],
  ])('%s también fija lo que se veía', async (_n, tocar) => {
    await abrir()
    tocar()
    B.fichas = otras()
    await releer()
    fireEvent.click(boton())
    await waitFor(() => expect(B.mandados.length).toBe(1))
    expect(B.mandados[0].filas[0]).toMatchObject({ codigo: '1', receta_id: 'fa' })
  })
  it('una lectura vieja que llega tarde no repone lo que ya se ligó', async () => {
    await abrir()
    B.falla = true
    await releer()                                               // la relectura falla: queda el botón «Reintentar»
    B.falla = false
    let soltar = () => {}
    B.esperas = [new Promise<void>(ok => { soltar = ok })]
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))   // lee la lista de antes y se demora
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('2 ligados'))
    await act(async () => { soltar() })
    expect(screen.queryByTestId('fila-1')).toBeNull()
    expect(screen.getByTestId('con-decision').textContent).toBe('40 %')
  })
})

describe('salir no pierde nada', () => {
  it('lo elegido sigue al volver, y lo dice; otro usuario no lo ve', async () => {
    await abrir()
    fireEvent.click(screen.getByRole('button', { name: 'Sí: PLATO BONITO GRANDE' }))
    cleanup()
    await abrir()
    expect(marca('2').checked).toBe(true)
    expect(screen.getByTestId('retomadas').textContent).toContain('1 decisión sin mandar')
    cleanup()
    render(<LigarVenta local="l" rol="owner" usuario="otro" onOcupado={nada} onVolver={nada} />)
    await screen.findByTestId('con-decision')
    expect(marca('2').checked).toBe(false)
  })
  it('salir mientras liga: al volver comprueba si entró y lo cuenta con su «Deshacer»', async () => {
    await abrir()
    let soltar = () => {}
    B.tarda = new Promise<void>(ok => { soltar = ok })
    fireEvent.click(boton())
    await waitFor(() => expect(B.mandados.length).toBe(1))
    cleanup()
    await act(async () => { soltar() })
    B.tarda = null
    await abrir()
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('Lo que mandaste sí llegó. 2 ligados'))
    expect(B.n).toBe(2)
  })
  it('salir durante la relectura: al volver se cuenta igual lo que no se ligó', async () => {
    B.rechazar.set('1', 'ficha_no_existe')
    await abrir()
    let soltar = () => {}
    B.esperas = [new Promise<void>(ok => { soltar = ok })]
    fireEvent.click(boton())
    await waitFor(() => expect(B.esperas.length).toBe(0))   // ya ligó; está releyendo
    cleanup()
    await act(async () => { soltar() })
    await abrir()
    await waitFor(() => expect(screen.getByTestId('detalles').textContent).toContain('PLATO A: esa ficha ya no está en uso'))
    expect(B.n).toBe(1)
  })
  it('cerrar o recargar con decisiones sin mandar: pregunta el navegador', async () => {
    await abrir()
    const cerrar = () => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented }
    expect(cerrar()).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Sí: PLATO BONITO GRANDE' }))
    expect(cerrar()).toBe(true)
  })
})

describe('deshacer y cambiar', () => {
  it('deshacer dice lo que quedó como estaba', async () => {
    B.lotes.set('viejo', { filas: [1, 2, 3], yo: false })
    B.deshacer.mockResolvedValue({ ok: true, dato: parsearDeshecho({ deshechos: 2, quedaron: [{ i: 1, motivo: 'cambio_despues' }] }) })
    await abrir()
    fireEvent.click(within(screen.getByTestId('ultimos-lotes')).getByRole('button', { name: 'Deshacer' }))
    await waitFor(() => expect(screen.getByTestId('aviso').textContent).toContain('2 deshechos; 1 quedó como está: 1 se cambió después.'))
    expect(B.deshacer).toHaveBeenCalledWith('viejo')
  })
  it('el manager no tiene «Deshacer» en el lote de otro; en el suyo sí', async () => {
    B.lotes.set('de-otro', { filas: [1], yo: false })
    await abrir('manager')
    expect(within(screen.getByTestId('ultimos-lotes')).queryByRole('button')).toBeNull()
    cleanup()
    B.lotes.set('mio', { filas: [1], yo: true })
    await abrir('manager')
    expect(within(screen.getByTestId('ultimos-lotes')).getAllByRole('button').length).toBe(1)
  })
  it('«Ya decididos»: el cambio pide desde cuándo y manda solo ese código', async () => {
    B.vinculos.set('9', { id: 'v9', destino: 'receta' })
    await abrir()
    fireEvent.click(screen.getByRole('button', { name: /Ya decididos 1/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar: 9' }))
    fireEvent.click(screen.getByText('Buscar otra ficha…'))
    fireEvent.click(screen.getByRole('button', { name: /Plato Bonito/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Desde ese día' }))
    fireEvent.click(boton())
    await waitFor(() => expect(B.mandados.length).toBe(1))
    expect(B.mandados[0].filas).toEqual([{ codigo: '9', destino: 'receta', porciones: 1, desde: '2026-12-23', receta_id: 'fb', sugerencia: 'manual' }])
  })
  const cambiarA = () => {
    fireEvent.click(screen.getByRole('button', { name: /Ya decididos/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar: 9' }))
    fireEvent.click(screen.getByText('Buscar otra ficha…'))
    fireEvent.click(screen.getByRole('button', { name: /Plato Bonito/ }))
  }
  it('«Ya decididos»: si otra persona lo cambió, se desmarca y el segundo toque no lo pisa', async () => {
    B.vinculos.set('9', { id: 'v9', destino: 'receta' })
    await abrir()
    cambiarA()
    fireEvent.click(screen.getByRole('button', { name: 'Desde ese día' }))
    B.vinculos.set('9', { id: 'de-otro', destino: 'no_gasta' })
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('detalles').textContent).toContain('no se tocó: 9'))
    expect(screen.queryByTestId('ligar')).toBeNull()
    expect(screen.queryByTestId('cambio')).toBeNull()
    expect(B.mandados).toEqual([])
  })
  it('…y se desmarca aunque la relectura falle: no depende de volver a leer', async () => {
    B.vinculos.set('9', { id: 'v9', destino: 'receta' })
    await abrir()
    cambiarA()
    fireEvent.click(screen.getByRole('button', { name: 'Desde ese día' }))
    B.vinculos.set('9', { id: 'de-otro', destino: 'no_gasta' })
    B.falla = true
    fireEvent.click(boton())
    await waitFor(() => expect(screen.getByTestId('detalles').textContent).toContain('no se tocó: 9'))
    expect(screen.queryByTestId('cambio')).toBeNull()
  })
  it('un cambio programado: avisa antes que se da de baja, en la hoja y en la fila', async () => {
    B.vinculos.set('9', { id: 'v9', destino: 'receta' }); B.futuros.set('9', '2027-01-05')
    await abrir()
    cambiarA()
    expect(screen.getByTestId('futuros').textContent).toContain('se da de baja: Plato A · desde el 05/01/2027')
    fireEvent.click(screen.getByRole('button', { name: 'Desde ese día' }))
    expect(screen.getByTestId('cambio').textContent).toContain('se da de baja lo programado: Plato A · desde el 05/01/2027')
  })
})

it('250 filas: se dibujan y marcar una responde', async () => {
  B.codigos = Array.from({ length: 250 }, (_, i) => ({ codigo: `c${i}`, nombre: `PLATO BONITO ${i}`, pct: 0.004, vendidos: 1 }))
  await abrir()
  expect(screen.getAllByTestId(/^fila-/).length).toBe(250)
  fireEvent.click(marca('c249'))
  expect(boton().textContent).toContain('Ligar el marcado')
})

describe('la ficha existe, pero como preparación', () => {
  const NO_TIENE = /No tiene ficha: pedirla/
  beforeEach(() => { B.preparaciones = [{ id: 'fp', nombre: 'Algo Nuevo', area: 'cocina', tipo: 'preparacion' }, { id: 'fq', nombre: 'Salsa Ficticia', area: 'cocina', tipo: 'preparacion' }] })
  it('lo dice en la fila, en el menú y al buscar, y no ofrece pedir una ficha nueva', async () => {
    await abrir()
    expect(screen.getByTestId('fila-5').textContent).toContain('la ficha «Algo Nuevo» está cargada como preparación')
    expect(marca('5').disabled).toBe(true)   // a una preparación no se liga
    fireEvent.click(screen.getByRole('button', { name: /: ALGO NUEVO$/ }))
    expect(screen.getByTestId('es-preparacion').textContent).toBe('Hay una ficha «Algo Nuevo», pero está cargada como preparación: avisá al coordinador para que la pase a plato.')
    expect(screen.queryByText(NO_TIENE)).toBeNull()
    fireEvent.click(screen.getByText('Buscar otra ficha…'))
    fireEvent.change(screen.getByLabelText('Buscar ficha'), { target: { value: 'algo nuevo' } })
    expect(screen.getByTestId('es-preparacion')).toBeTruthy()
    expect(screen.getByRole('dialog').textContent).not.toMatch(/pedila/)
  })
  it('con otra ficha parecida propuesta también lo dice: la propuesta no es la que tiene ese nombre', async () => {
    B.preparaciones = [{ id: 'fp', nombre: 'Plato Bonito Grande', area: 'cocina', tipo: 'preparacion' }]
    await abrir()
    expect(screen.getByTestId('fila-2').textContent).toMatch(/→ Plato Bonito .*la ficha «Plato Bonito Grande» está cargada como preparación/)
  })
  it('otro código: al buscar una preparación dice que está; si no hay nada parecido, sigue ofreciendo pedirla', async () => {
    await abrir()
    fireEvent.click(screen.getByRole('button', { name: 'Otra: PLATO A' }))
    expect(screen.getByText(NO_TIENE)).toBeTruthy()
    fireEvent.click(screen.getByText('Buscar otra ficha…'))
    fireEvent.change(screen.getByLabelText('Buscar ficha'), { target: { value: 'salsa' } })
    expect(screen.getByRole('dialog').textContent).toContain('Hay una preparación «Salsa Ficticia»: si es esa, avisá al coordinador')
    fireEvent.change(screen.getByLabelText('Buscar ficha'), { target: { value: 'nada de esto' } })
    expect(screen.getByRole('dialog').textContent).toContain('Si no existe, volvé y pedila.')
  })
})
