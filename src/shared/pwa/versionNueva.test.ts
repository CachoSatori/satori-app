// R47: lógica del aviso «Hay una versión nueva de la app». Sin SW real: el navegador entra por DepsDetector.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { fijarRelojCR, soltarRelojCR } from '../../test/relojCR.testutil'
import { readFileSync } from 'node:fs'
import {
  crearDetectorVersion, esMadrugadaCR, QUIETO_MS, ESPACIO_MIN_MS, ESPERA_ACTIVACION_MS, MAX_REINTENTOS, MSG_SKIP_WAITING,
  type DepsDetector, type RegistroLike, type SwLike,
} from './versionNueva'

function sw(state = 'installed'): SwLike & { msgs: unknown[]; fire: (s: string) => void } {
  const fns: (() => void)[] = []
  const o = {
    state, msgs: [] as unknown[],
    postMessage(m: unknown) { o.msgs.push(m) },
    addEventListener(_t: 'statechange', fn: () => void) { fns.push(fn) },
    fire(s: string) { o.state = s; fns.forEach(f => f()) },
  }
  return o
}

function armar(over: Partial<DepsDetector> = {}) {
  const reg: RegistroLike & { onFound?: () => void } = {
    waiting: null, installing: null,
    update: vi.fn(async () => undefined),
    addEventListener(_t: 'updatefound', fn: () => void) { reg.onFound = fn },
  }
  let cc: (() => void) | null = null
  const tareas: { fn: () => void; ms: number }[] = []
  const t = { now: 1_000_000 }
  const deps: DepsDetector = {
    registro: async () => reg,
    hayControlador: () => true,
    onControllerChange: fn => { cc = fn },
    commitDesplegado: async () => 'abc1234',
    commitActual: 'abc1234',
    enLinea: () => true,
    recargar: vi.fn(),
    ahora: () => t.now,
    programar: (fn, ms) => { tareas.push({ fn, ms }) },
    ultimoToque: () => -Infinity,
    ...over,
  }
  const det = crearDetectorVersion(deps)
  return { det, reg, deps, tareas, t, controllerChange: () => cc?.() }
}

describe('detector de versión nueva (R47)', () => {
  it('sin versión nueva no hay aviso', async () => {
    const { det } = armar()
    await det.revisar(true)
    expect(det.getSnapshot().hayNueva).toBe(false)
  })

  it('SW nuevo en espera al abrir → aviso, y NO recarga sola', async () => {
    const { det, reg, deps } = armar()
    const w = sw(); reg.waiting = w
    await det.revisar(true)
    expect(det.getSnapshot().hayNueva).toBe(true)
    expect(deps.recargar).not.toHaveBeenCalled()
    expect(w.msgs).toEqual([])   // no se activa solo: espera el toque
  })

  it('el SW nuevo termina de instalarse con la app abierta → aviso', async () => {
    const { det, reg } = armar()
    await det.revisar(true)
    const nuevo = sw('installing')
    reg.installing = nuevo
    reg.onFound!()
    reg.waiting = nuevo
    nuevo.fire('installed')
    expect(det.getSnapshot().hayNueva).toBe(true)
  })

  it('primera instalación (sin controlador) no avisa', async () => {
    const { det, reg } = armar({ hayControlador: () => false })
    reg.waiting = sw()
    await det.revisar(true)
    expect(det.getSnapshot().hayNueva).toBe(false)
  })

  it('volver a primer plano revisa de nuevo (respeta el espacio mínimo)', async () => {
    const { det, reg, t } = armar()
    await det.revisar(true)
    expect(reg.update).toHaveBeenCalledTimes(1)
    t.now += 5_000
    await det.revisar()                        // foco + visibilidad seguidos: no repite
    expect(reg.update).toHaveBeenCalledTimes(1)
    t.now += ESPACIO_MIN_MS
    reg.waiting = sw()
    await det.revisar()
    expect(reg.update).toHaveBeenCalledTimes(2)
    expect(det.getSnapshot().hayNueva).toBe(true)
  })

  it('sin conexión no revisa ni avisa', async () => {
    const commit = vi.fn(async () => 'otro999')
    const { det, reg } = armar({ enLinea: () => false, commitDesplegado: commit })
    reg.waiting = sw()
    await det.revisar(true)
    expect(reg.update).not.toHaveBeenCalled()
    expect(commit).not.toHaveBeenCalled()
    expect(det.getSnapshot().hayNueva).toBe(false)
  })

  it('version.json distinto pero sw.js aún viejo (CDN) → reintenta hasta que aparece el SW en espera', async () => {
    const { det, reg, tareas } = armar({ commitDesplegado: async () => 'nuevo77' })
    await det.revisar(true)
    expect(det.getSnapshot().hayNueva).toBe(false)
    expect(tareas).toHaveLength(1)
    tareas.shift()!.fn()
    await vi.waitFor(() => expect(reg.update).toHaveBeenCalledTimes(2))
    reg.waiting = sw()
    await vi.waitFor(() => expect(tareas).toHaveLength(1))
    tareas.shift()!.fn()
    await vi.waitFor(() => expect(det.getSnapshot().hayNueva).toBe(true))
    expect(tareas).toHaveLength(0)
  })

  it('los reintentos tienen tope', async () => {
    const { det, tareas } = armar({ commitDesplegado: async () => 'nuevo77' })
    await det.revisar(true)
    let n = 0
    while (tareas.length && n < 100) { tareas.shift()!.fn(); n++; await new Promise(r => setTimeout(r, 0)) }
    expect(n).toBe(MAX_REINTENTOS)
  })

  it('version.json ilegible o sin red → no avisa ni rompe', async () => {
    const { det, tareas } = armar({ commitDesplegado: async () => { throw new Error('offline') } })
    await expect(det.revisar(true)).resolves.toBeUndefined()
    expect(det.getSnapshot().hayNueva).toBe(false)
    expect(tareas).toHaveLength(0)
  })

  it('«Actualizar» activa el SW en espera y recarga UNA vez al tomar control', async () => {
    const { det, reg, deps, tareas, controllerChange } = armar()
    const w = sw(); reg.waiting = w
    await det.revisar(true)
    await det.actualizar()
    expect(w.msgs).toEqual([MSG_SKIP_WAITING])
    expect(det.getSnapshot().actualizando).toBe(true)
    controllerChange()
    expect(deps.recargar).toHaveBeenCalledTimes(1)
    // el respaldo por si no llega controllerchange no recarga dos veces
    expect(tareas.find(x => x.ms === ESPERA_ACTIVACION_MS)).toBeTruthy()
    tareas.forEach(x => x.fn())
    expect(deps.recargar).toHaveBeenCalledTimes(1)
  })

  it('«Actualizar»: recarga cuando el SW nuevo queda «activated» aunque no llegue controllerchange', async () => {
    const { det, reg, deps } = armar()
    const w = sw(); reg.waiting = w
    await det.actualizar()
    w.fire('activating')
    expect(deps.recargar).not.toHaveBeenCalled()
    w.fire('activated')
    expect(deps.recargar).toHaveBeenCalledTimes(1)
  })

  it('el respaldo espera lo suficiente (no recarga antes de que el SW viejo se suelte)', () => {
    expect(ESPERA_ACTIVACION_MS).toBeGreaterThanOrEqual(20_000)
  })

  it('«Actualizar» sin controllerchange → recarga por el respaldo', async () => {
    const { det, reg, deps, tareas } = armar()
    reg.waiting = sw()
    await det.actualizar()
    expect(deps.recargar).not.toHaveBeenCalled()
    tareas.find(x => x.ms === ESPERA_ACTIVACION_MS)!.fn()
    expect(deps.recargar).toHaveBeenCalledTimes(1)
  })

  it('controllerchange que esta página no pidió (otra pestaña actualizó) → aviso, no recarga', async () => {
    const { det, deps, controllerChange } = armar()
    controllerChange()
    expect(deps.recargar).not.toHaveBeenCalled()
    expect(det.getSnapshot().hayNueva).toBe(true)
  })

  it('primera toma de control (no había SW) no avisa ni recarga', () => {
    const { det, deps, controllerChange } = armar({ hayControlador: () => false })
    controllerChange()
    expect(deps.recargar).not.toHaveBeenCalled()
    expect(det.getSnapshot().hayNueva).toBe(false)
  })
})

// Decisión del dueño (10-dic): de 03:00 a 05:00 hora CR, un equipo que nadie toca se actualiza solo.
// 03:00 CR = 09:00 UTC. La máquina de la prueba corre en UTC: la franja tiene que salir de la hora CR, no de la del equipo.
const CR = (hhmm: string) => Date.parse(`2026-12-11T${hhmm}:00-06:00`)
describe.each([
  { hora: '02:59', sola: false },
  { hora: '03:00', sola: true },
  { hora: '04:59', sola: true },
  { hora: '05:00', sola: false },
])('madrugada CR · $hora (máquina en UTC)', ({ hora, sola }) => {
  const tzAntes = process.env.TZ
  beforeAll(() => { process.env.TZ = 'UTC'; fijarRelojCR(new Date(CR(hora)).toISOString()) })
  afterAll(() => { soltarRelojCR(); process.env.TZ = tzAntes })

  it(`esMadrugadaCR → ${sola}`, () => {
    expect(new Date().getUTCHours()).toBe(Number(hora.slice(0, 2)) + 6)   // el reloj de la máquina dice otra hora
    expect(esMadrugadaCR(Date.now())).toBe(sola)
  })

  it(`versión esperando y nadie tocó → ${sola ? 'se activa y recarga sola' : 'solo el aviso'}`, async () => {
    const { det, reg, deps, controllerChange } = armar({ ahora: () => Date.now() })
    const w = sw(); reg.waiting = w
    await det.revisar(true)
    expect(det.getSnapshot().hayNueva).toBe(true)
    expect(w.msgs).toEqual(sola ? [MSG_SKIP_WAITING] : [])
    controllerChange()
    expect(deps.recargar).toHaveBeenCalledTimes(sola ? 1 : 0)
  })

  it('alguien tocó el equipo hace menos de QUIETO_MS → nunca recarga sola', async () => {
    const { det, reg, deps } = armar({ ahora: () => Date.now(), ultimoToque: () => Date.now() - QUIETO_MS + 1 })
    const w = sw(); reg.waiting = w
    await det.revisar(true)
    expect(w.msgs).toEqual([])
    expect(deps.recargar).not.toHaveBeenCalled()
  })
})

describe('madrugada: la versión llega de día y el equipo queda abierto', () => {
  it('la revisión periódica de las 03:10 CR la activa sin toque (y sin red)', async () => {
    const t = { now: CR('22:00') }
    let red = true
    const { det, reg, deps, controllerChange } = armar({ ahora: () => t.now, enLinea: () => red })
    const w = sw(); reg.waiting = w
    await det.revisar(true)
    expect(det.getSnapshot().hayNueva).toBe(true)
    expect(w.msgs).toEqual([])
    t.now = Date.parse('2026-12-12T03:10:00-06:00')   // la madrugada siguiente
    red = false
    await det.revisar()
    await vi.waitFor(() => expect(w.msgs).toEqual([MSG_SKIP_WAITING]))
    controllerChange()
    expect(deps.recargar).toHaveBeenCalledTimes(1)
  })
})

describe('configuración del SW (R47)', () => {
  const cfg = readFileSync(new URL('../../../vite.config.ts', import.meta.url), 'utf8')
  it('el SW nuevo espera: skipWaiting false y registerType prompt (autoUpdate lo fuerza a true)', () => {
    expect(cfg).toMatch(/skipWaiting:\s*false/)
    expect(cfg).toMatch(/registerType:\s*'prompt'/)
  })
  it('main.tsx no recarga sola en controllerchange (la recarga vive en el detector, tras el toque)', () => {
    const main = readFileSync(new URL('../../main.tsx', import.meta.url), 'utf8')
    expect(main).not.toMatch(/controllerchange/)
    expect(main).not.toMatch(/SKIP_WAITING/)
    expect(main).toMatch(/iniciarAvisoVersion\(/)
  })
})
