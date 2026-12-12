// proveedor-consulta-cedula (Proveedores PR 2): contrato con la respuesta grabada FICTICIA, orden de fuentes, ritmo,
// rol y privacidad de los logs. Datos FICTICIOS. Los nombres de campos de Hacienda no se confirmaron con una llamada real.
import { describe, it, expect, vi } from 'vitest'
import {
  ENFRIAMIENTO_429_MS, TIMEOUT_MS, TOPE_POR_HORA, VIGENCIA_NO_EXISTE_MS, VIGENCIA_OK_MS,
  cacheVigente, cedulaHacienda, crearEstado, estadoInscripcion, filaDeHacienda, procesar,
  type Deps, type FilaCache,
} from './logica.ts'
import { CED_FICTICIA, NOMBRE_FICTICIO, RESPUESTA_NO_INSCRITO, RESPUESTA_OK } from './hacienda.ejemplo.ts'

const T0 = Date.parse('2026-12-10T18:00:00Z')
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function armar(over: Partial<Deps> = {}, rol = 'owner') {
  let reloj = T0
  const logs: Record<string, unknown>[] = []
  const escritas: FilaCache[] = []
  const deps: Deps = {
    ahora: () => reloj,
    rolActivo: vi.fn(async () => rol),
    esReceptor: vi.fn(async () => false),
    proveedor: vi.fn(async () => null),
    emisorFe: vi.fn(async () => null),
    leerCache: vi.fn(async () => null),
    escribirCache: vi.fn(async (f: FilaCache) => { escritas.push(f) }),
    fetch: vi.fn(async () => json(200, RESPUESTA_OK)),
    log: (d) => { logs.push(d) },
    ...over,
  }
  return { deps, logs, escritas, avanzar: (ms: number) => { reloj += ms } }
}
const pedir = (deps: Deps, ritmo = crearEstado(), cedula: unknown = CED_FICTICIA, uid = 'u-1') => procesar(deps, ritmo, uid, { cedula })

describe('cedulaHacienda: solo cédula completa', () => {
  it('9 a 12 dígitos (con espacios, puntos o guiones al escribir)', () => {
    expect(cedulaHacienda('3-101-000099')).toBe('3101000099')
    expect(cedulaHacienda('100000001')).toBe('100000001')
    expect(cedulaHacienda('100000000001')).toBe('100000000001')
  })
  it('fuera de rango, letras o vacío → null', () => {
    for (const v of ['10000000', '1000000000001', 'A10000000', '', null, undefined, {}, '3101 00009x']) expect(cedulaHacienda(v)).toBeNull()
  })
})

describe('contrato con la respuesta grabada ficticia', () => {
  it('lee nombre, tipo, régimen, situación y actividades', () => {
    const f = filaDeHacienda(CED_FICTICIA, RESPUESTA_OK, T0)!
    expect(f).toMatchObject({ cedula: CED_FICTICIA, resultado: 'ok', nombre: NOMBRE_FICTICIO, tipo_identificacion: '02',
      regimen: 'Régimen General', situacion: 'Inscrito' })
    expect(f.actividades).toHaveLength(2)
    expect(f.actividades?.[0]).toEqual({ codigo: '000001', descripcion: 'ACTIVIDAD FICTICIA PRINCIPAL', estado: 'A', tipo: 'P' })
  })
  it('sin nombre o con un formato inesperado → null (no se guarda)', () => {
    expect(filaDeHacienda(CED_FICTICIA, { ...RESPUESTA_OK, nombre: '  ' }, T0)).toBeNull()
    expect(filaDeHacienda(CED_FICTICIA, 'texto', T0)).toBeNull()
    expect(filaDeHacienda(CED_FICTICIA, { ...RESPUESTA_OK, tipoIdentificacion: 'X' }, T0)?.tipo_identificacion).toBeNull()
  })
  it('inscrito / no inscrito', () => {
    expect(estadoInscripcion('Inscrito')).toBe('inscrito')
    expect(estadoInscripcion('Inscrito de Oficio')).toBe('inscrito')
    expect(estadoInscripcion('No inscrito')).toBe('no_inscrito')
    expect(estadoInscripcion(null)).toBeNull()
  })
})

describe('orden de fuentes', () => {
  it('1 · proveedor existente: no mira FE, caché ni Hacienda', async () => {
    const { deps } = armar({ proveedor: vi.fn(async () => ({ nombre: 'PROVEEDOR FICTICIO SA', tipo: '02' })) })
    const r = await pedir(deps)
    expect(r.body).toMatchObject({ estado: 'ok', fuente: 'proveedor', nombre: 'PROVEEDOR FICTICIO SA' })
    expect(deps.emisorFe).not.toHaveBeenCalled(); expect(deps.leerCache).not.toHaveBeenCalled(); expect(deps.fetch).not.toHaveBeenCalled()
  })
  it('2 · FE recibidas: no mira caché ni Hacienda', async () => {
    const { deps } = armar({ emisorFe: vi.fn(async () => ({ nombre: 'EMISOR FICTICIO SA', tipo: '02' })) })
    expect((await pedir(deps)).body).toMatchObject({ fuente: 'fe', nombre: 'EMISOR FICTICIO SA' })
    expect(deps.leerCache).not.toHaveBeenCalled(); expect(deps.fetch).not.toHaveBeenCalled()
  })
  it('3 · caché vigente («ok» < 30 días): no llama a Hacienda', async () => {
    const fila = { ...filaDeHacienda(CED_FICTICIA, RESPUESTA_OK, T0 - VIGENCIA_OK_MS + 60_000)! }
    const { deps } = armar({ leerCache: vi.fn(async () => fila) })
    expect((await pedir(deps)).body).toMatchObject({ estado: 'ok', fuente: 'cache', nombre: NOMBRE_FICTICIO })
    expect(deps.fetch).not.toHaveBeenCalled()
  })
  it('caché vencida: «ok» a los 30 días, «no existe» a las 24 h → vuelve a Hacienda', async () => {
    const ok = filaDeHacienda(CED_FICTICIA, RESPUESTA_OK, T0 - VIGENCIA_OK_MS)!
    expect(cacheVigente(ok, T0)).toBe(false)
    const no: FilaCache = { ...ok, resultado: 'no_existe', nombre: null, consultado_en: new Date(T0 - VIGENCIA_NO_EXISTE_MS + 60_000).toISOString() }
    expect(cacheVigente(no, T0)).toBe(true)
    expect(cacheVigente({ ...no, consultado_en: new Date(T0 - VIGENCIA_NO_EXISTE_MS).toISOString() }, T0)).toBe(false)
    const { deps } = armar({ leerCache: vi.fn(async () => ok) })
    expect((await pedir(deps)).body).toMatchObject({ fuente: 'hacienda' })
    expect(deps.fetch).toHaveBeenCalledTimes(1)
  })
  it('4 · Hacienda: guarda la caché y responde', async () => {
    const { deps, escritas } = armar()
    const r = await pedir(deps)
    expect(r).toMatchObject({ status: 200, body: { estado: 'ok', fuente: 'hacienda', nombre: NOMBRE_FICTICIO, tipo: '02' } })
    expect(escritas).toHaveLength(1)
    expect(escritas[0]).toMatchObject({ cedula: CED_FICTICIA, resultado: 'ok' })
    expect(vi.mocked(deps.fetch).mock.calls[0][0]).toBe(`https://api.hacienda.go.cr/fe/ae?identificacion=${CED_FICTICIA}`)
  })
  it('la cédula de un receptor (nuestra sociedad) no se consulta', async () => {
    const { deps } = armar({ esReceptor: vi.fn(async () => true) })
    expect((await pedir(deps)).body).toMatchObject({ estado: 'propia' })
    expect(deps.proveedor).not.toHaveBeenCalled(); expect(deps.fetch).not.toHaveBeenCalled()
  })
})

describe('Hacienda caída, 404 y 429', () => {
  it('timeout: «sin dato» en menos de 3 s, sin guardar', async () => {
    const { deps, escritas } = armar({ fetch: vi.fn((_u: string, init: { signal: AbortSignal }) =>
      new Promise<Response>((_, rej) => init.signal.addEventListener('abort', () => rej(new Error('abort'))))) })
    const t = performance.now()
    const r = await pedir(deps)
    const ms = performance.now() - t
    expect(r.body).toMatchObject({ estado: 'sin_dato' })
    expect(ms).toBeLessThan(3000)
    expect(ms).toBeGreaterThanOrEqual(TIMEOUT_MS - 50)
    expect(escritas).toHaveLength(0)
  })
  it('un fetch que ignora el abort igual corta a tiempo', async () => {
    const { deps } = armar({ fetch: vi.fn(() => new Promise<Response>(() => {})) })
    const t = performance.now()
    expect((await pedir(deps)).body).toMatchObject({ estado: 'sin_dato' })
    expect(performance.now() - t).toBeLessThan(3000)
  })
  it('caída de red o 500: «sin dato», sin guardar', async () => {
    for (const f of [vi.fn(async () => { throw new Error('red') }), vi.fn(async () => json(503, {}))]) {
      const { deps, escritas } = armar({ fetch: f as unknown as Deps['fetch'] })
      expect((await pedir(deps)).body).toMatchObject({ estado: 'sin_dato' })
      expect(escritas).toHaveLength(0)
    }
  })
  it('404: «no existe», y se guarda (vence a las 24 h)', async () => {
    const { deps, escritas } = armar({ fetch: vi.fn(async () => json(404, {})) })
    expect((await pedir(deps)).body).toMatchObject({ estado: 'no_existe', fuente: 'hacienda', nombre: null })
    expect(escritas[0]).toMatchObject({ resultado: 'no_existe', nombre: null })
  })
  it('429: no reintenta, no guarda y apaga Hacienda 10 minutos para todos', async () => {
    const { deps, escritas, avanzar } = armar({ fetch: vi.fn(async () => json(429, {})) })
    const ritmo = crearEstado()
    expect((await pedir(deps, ritmo)).body).toMatchObject({ estado: 'limite' })
    expect(deps.fetch).toHaveBeenCalledTimes(1)
    expect(escritas).toHaveLength(0)
    expect((await pedir(deps, ritmo, '100000002', 'otro-usuario')).body).toMatchObject({ estado: 'limite' })
    expect(deps.fetch).toHaveBeenCalledTimes(1)
    avanzar(ENFRIAMIENTO_429_MS)
    await pedir(deps, ritmo)
    expect(deps.fetch).toHaveBeenCalledTimes(2)
  })
})

describe('ritmo por usuario', () => {
  it(`tope de ${TOPE_POR_HORA} consultas a Hacienda por hora; el resto de los usuarios sigue`, async () => {
    const { deps, avanzar } = armar({ fetch: vi.fn(async () => json(404, {})) })
    const ritmo = crearEstado()
    for (let i = 0; i < TOPE_POR_HORA; i++) expect((await pedir(deps, ritmo)).status).toBe(200)
    const r = await pedir(deps, ritmo)
    expect(r).toMatchObject({ status: 429, body: { code: 'tope_usuario' } })
    expect(deps.fetch).toHaveBeenCalledTimes(TOPE_POR_HORA)
    expect((await pedir(deps, ritmo, CED_FICTICIA, 'u-2')).status).toBe(200)
    avanzar(60 * 60 * 1000)
    expect((await pedir(deps, ritmo)).status).toBe(200)
  })
  it('lo que sale de proveedor, FE o caché no gasta cupo', async () => {
    const { deps } = armar({ proveedor: vi.fn(async () => ({ nombre: 'PROVEEDOR FICTICIO SA', tipo: null })) })
    const ritmo = crearEstado()
    for (let i = 0; i < TOPE_POR_HORA + 5; i++) expect((await pedir(deps, ritmo)).status).toBe(200)
  })
  it('cédula fuera de 9–12 dígitos: 400 y no consulta nada', async () => {
    const { deps } = armar()
    for (const c of ['12345678', '1234567890123', 'ABC123456', '']) {
      expect(await pedir(deps, crearEstado(), c)).toMatchObject({ status: 400, body: { code: 'cedula_incompleta' } })
    }
    expect(deps.proveedor).not.toHaveBeenCalled(); expect(deps.leerCache).not.toHaveBeenCalled(); expect(deps.fetch).not.toHaveBeenCalled()
  })
})

describe('rol', () => {
  it('owner y contador ven régimen e inscripción', async () => {
    for (const rol of ['owner', 'contador']) {
      const { deps } = armar({ fetch: vi.fn(async () => json(200, RESPUESTA_NO_INSCRITO)) }, rol)
      expect((await pedir(deps)).body).toMatchObject({ regimen: 'Régimen General', inscripcion: 'no_inscrito' })
    }
  })
  it('manager y cajero: razón social y tipo, sin régimen ni estado (tampoco desde la caché)', async () => {
    const fila = filaDeHacienda(CED_FICTICIA, RESPUESTA_OK, T0)!
    for (const rol of ['manager', 'cajero']) {
      for (const over of [{}, { leerCache: vi.fn(async () => fila) }]) {
        const { deps } = armar(over, rol)
        const b = (await pedir(deps)).body
        expect(b).toMatchObject({ estado: 'ok', nombre: NOMBRE_FICTICIO, tipo: '02' })
        expect(b).not.toHaveProperty('regimen'); expect(b).not.toHaveProperty('inscripcion')
        expect(JSON.stringify(b)).not.toMatch(/Régimen|Inscrito/)
      }
    }
  })
  it('otro rol o sin perfil activo: 403 sin consultar', async () => {
    for (const rol of ['salonero', 'proveedor', null]) {
      const { deps } = armar({ rolActivo: vi.fn(async () => rol) })
      expect((await pedir(deps)).status).toBe(403)
      expect(deps.proveedor).not.toHaveBeenCalled(); expect(deps.fetch).not.toHaveBeenCalled()
    }
  })
})

describe('privacidad: ningún nombre ni cédula en logs ni en errores', () => {
  it('en cada camino', async () => {
    const caminos: Partial<Deps>[] = [
      {}, { fetch: vi.fn(async () => json(404, {})) }, { fetch: vi.fn(async () => json(429, {})) },
      { fetch: vi.fn(async () => json(500, {})) }, { fetch: vi.fn(async () => { throw new Error(`falló ${CED_FICTICIA}`) }) },
      { leerCache: vi.fn(async () => { throw new Error(`cache ${CED_FICTICIA}`) }) },
      { escribirCache: vi.fn(async () => { throw new Error(`no ${NOMBRE_FICTICIO}`) }) },
      { proveedor: vi.fn(async () => { throw new Error(`prov ${CED_FICTICIA}`) }) },
    ]
    for (const c of caminos) {
      const { deps, logs } = armar(c)
      const r = await pedir(deps)
      const texto = JSON.stringify(logs)
      expect(texto).not.toContain(CED_FICTICIA)
      expect(texto).not.toContain('DISTRIBUIDORA')
      if (r.status >= 400) expect(JSON.stringify(r.body)).not.toContain(CED_FICTICIA)
    }
    const { deps, logs } = armar()
    await pedir(deps, crearEstado(), '12345678')
    expect(JSON.stringify(logs)).not.toContain('12345678')
  })
})
