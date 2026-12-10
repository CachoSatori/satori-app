// ─────────────────────────────────────────────────────────────────────────────────────────────
//  proveedor-consulta-cedula · lógica PURA (Proveedores PR 2, SPEC-modulo-proveedores §5).
//  Sin red ni Deno: index.ts le pasa las dependencias (base, fetch, reloj, log) y las pruebas (vitest) las simulan.
//
//  Qué hace: dada una cédula COMPLETA (9 a 12 dígitos), devuelve la razón social y el tipo de identificación, buscando en
//  este orden y parando en la primera que la tenga:
//    1. proveedor existente (suppliers.cedula);
//    2. FE recibidas (fe_comprobantes: nombre y nombre comercial del emisor);
//    3. caché `hacienda_contribuyentes` (mig 245): vigente 30 días si es «ok», 24 h si es «no existe»;
//    4. la API pública de Hacienda `GET /fe/ae?identificacion=<cédula>` (sin llave).
//  La cédula de un receptor (`fe_receptores`, nuestra sociedad) no se consulta: «propia».
//
//  Ritmo (pasarse del límite de Hacienda bloquea la IP 10 minutos):
//    · solo con cédula completa; lo demás es 400 sin consultar;
//    · tope por usuario de 30 consultas A HACIENDA por hora (ventana deslizante);
//    · un 429 no se reintenta y apaga las consultas a Hacienda 10 minutos (las fuentes 1–3 siguen);
//    · timeout corto: si Hacienda no contesta en TIMEOUT_MS, «sin dato» (la función responde en menos de 3 s).
//  ⚠️ El tope y el enfriamiento viven en la memoria del isolate de la Edge: Supabase puede levantar varios y reciclarlos,
//  así que es un freno de buena fe, no una garantía. Uno firme necesita una tabla (esquema, con firma): pendiente.
//
//  Respuesta: a todos, razón social y tipo. Régimen y estado (inscrito / no inscrito), solo a owner y contador.
//  Privacidad: ningún nombre ni cédula en los logs ni en los mensajes de error (los logs llevan etapa, estado HTTP y ms).
// ─────────────────────────────────────────────────────────────────────────────────────────────

export const ROLES_PERMITIDOS = ['owner', 'contador', 'manager', 'cajero'] as const
export const ROLES_GERENCIA = ['owner', 'contador'] as const

export const HACIENDA_URL = 'https://api.hacienda.go.cr/fe/ae'
export const TIMEOUT_MS = 2000
export const TOPE_POR_HORA = 30
export const VENTANA_MS = 60 * 60 * 1000
export const ENFRIAMIENTO_429_MS = 10 * 60 * 1000
export const VIGENCIA_OK_MS = 30 * 24 * 60 * 60 * 1000
export const VIGENCIA_NO_EXISTE_MS = 24 * 60 * 60 * 1000
const MAX_ACTIVIDADES = 30

export type Fuente = 'proveedor' | 'fe' | 'cache' | 'hacienda'
export type Estado = 'ok' | 'no_existe' | 'sin_dato' | 'limite' | 'propia'

/** Lo que la Edge escribe en `hacienda_contribuyentes` (mig 245; los checks de la tabla son los mismos). */
export interface FilaCache {
  cedula: string
  resultado: 'ok' | 'no_existe'
  nombre: string | null
  tipo_identificacion: string | null
  regimen: string | null
  situacion: string | null
  actividades: { codigo: string; descripcion: string | null; estado: string | null; tipo: string | null }[] | null
  consultado_en: string
}

export interface Identidad { nombre: string; tipo: string | null }

export interface Deps {
  ahora(): number
  /** Rol del perfil ACTIVO del usuario (null si no hay perfil activo). */
  rolActivo(uid: string): Promise<string | null>
  esReceptor(cedula: string): Promise<boolean>
  proveedor(cedula: string): Promise<Identidad | null>
  emisorFe(cedula: string): Promise<Identidad | null>
  leerCache(cedula: string): Promise<FilaCache | null>
  escribirCache(fila: FilaCache): Promise<void>
  fetch(url: string, init: { signal: AbortSignal; headers: Record<string, string> }): Promise<Response>
  /** Log estructurado. Nunca recibe nombre ni cédula (lo prueba logica.test.ts). */
  log(datos: Record<string, unknown>): void
}

/** Estado del isolate: consultas a Hacienda por usuario y enfriamiento tras un 429. */
export interface EstadoRitmo { porUsuario: Map<string, number[]>; enfriadoHasta: number }
export const crearEstado = (): EstadoRitmo => ({ porUsuario: new Map(), enfriadoHasta: 0 })

export interface Respuesta { status: number; body: Record<string, unknown> }

// ── Piezas puras ─────────────────────────────────────────────────────────────────────────────

/** Cédula de Hacienda: solo dígitos (se aceptan espacios, puntos y guiones al escribir), de 9 a 12. Si no, null. */
export function cedulaHacienda(v: unknown): string | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null
  const s = String(v).trim()
  if (!/^[0-9 .-]+$/.test(s)) return null
  const d = s.replace(/[ .-]/g, '')
  return /^[0-9]{9,12}$/.test(d) ? d : null
}

const texto = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null
  const t = v.replace(/\s+/g, ' ').trim()
  return t ? t.slice(0, max) : null
}

/** ¿La fila de caché sirve todavía? «ok» 30 días; «no existe» 24 h. Una fecha ilegible o del futuro no sirve. */
export function cacheVigente(f: FilaCache | null, ahora: number): boolean {
  if (!f) return false
  const t = Date.parse(f.consultado_en)
  if (!Number.isFinite(t) || t > ahora + 60_000) return false
  const edad = ahora - t
  return f.resultado === 'ok' ? edad < VIGENCIA_OK_MS : edad < VIGENCIA_NO_EXISTE_MS
}

/** «Inscrito», «Inscrito de oficio» → inscrito; cualquier otro estado conocido → no_inscrito; sin dato → null. */
export function estadoInscripcion(situacion: string | null): 'inscrito' | 'no_inscrito' | null {
  if (!situacion) return null
  return /^inscrit/i.test(situacion.trim()) ? 'inscrito' : 'no_inscrito'
}

/**
 * Respuesta 200 de /fe/ae → fila de caché. Campos que se leen (NO confirmados con una llamada real: el proxy de la sesión
 * no deja salir a api.hacienda.go.cr; ver hacienda.ejemplo.ts): `nombre`, `tipoIdentificacion`, `regimen.descripcion`,
 * `situacion.estado`, `actividades[].{codigo, descripcion, estado, tipo}`. Sin nombre → null (formato inesperado: no se guarda).
 */
export function filaDeHacienda(cedula: string, json: unknown, ahora: number): FilaCache | null {
  if (!json || typeof json !== 'object') return null
  const j = json as Record<string, unknown>
  const nombre = texto(j.nombre, 300)
  if (!nombre) return null
  const tipo = typeof j.tipoIdentificacion === 'string' && /^[0-9]{2}$/.test(j.tipoIdentificacion.trim()) ? j.tipoIdentificacion.trim() : null
  const reg = j.regimen && typeof j.regimen === 'object' ? (j.regimen as Record<string, unknown>).descripcion : j.regimen
  const sit = j.situacion && typeof j.situacion === 'object' ? (j.situacion as Record<string, unknown>).estado : j.situacion
  const acts = Array.isArray(j.actividades)
    ? j.actividades.slice(0, MAX_ACTIVIDADES).flatMap(a => {
        if (!a || typeof a !== 'object') return []
        const x = a as Record<string, unknown>
        const codigo = texto(x.codigo == null ? null : String(x.codigo), 20)
        return codigo ? [{ codigo, descripcion: texto(x.descripcion, 300), estado: texto(x.estado, 20), tipo: texto(x.tipo, 20) }] : []
      })
    : null
  return {
    cedula, resultado: 'ok', nombre, tipo_identificacion: tipo,
    regimen: texto(reg, 200), situacion: texto(sit, 200), actividades: acts,
    consultado_en: new Date(ahora).toISOString(),
  }
}

/** ¿Puede este usuario consultar a Hacienda ahora? Si puede, anota la consulta. */
export function tomarCupo(e: EstadoRitmo, uid: string, ahora: number): boolean {
  const vivas = (e.porUsuario.get(uid) ?? []).filter(t => ahora - t < VENTANA_MS)
  if (vivas.length >= TOPE_POR_HORA) { e.porUsuario.set(uid, vivas); return false }
  vivas.push(ahora)
  e.porUsuario.set(uid, vivas)
  return true
}

/** Respuesta según el rol: régimen y estado solo a owner y contador. */
export function armarRespuesta(
  rol: string, estado: Estado, fuente: Fuente | null, cedula: string,
  datos: { nombre?: string | null; tipo?: string | null; regimen?: string | null; situacion?: string | null } = {},
): Record<string, unknown> {
  const r: Record<string, unknown> = { estado, fuente, cedula, nombre: datos.nombre ?? null, tipo: datos.tipo ?? null }
  if ((ROLES_GERENCIA as readonly string[]).includes(rol) && (fuente === 'cache' || fuente === 'hacienda') && estado === 'ok') {
    r.regimen = datos.regimen ?? null
    r.inscripcion = estadoInscripcion(datos.situacion ?? null)
  }
  return r
}

// ── Consulta a Hacienda ──────────────────────────────────────────────────────────────────────

type ResultadoHacienda =
  | { tipo: 'ok'; fila: FilaCache }
  | { tipo: 'no_existe' }
  | { tipo: 'limite' }
  | { tipo: 'sin_dato'; motivo: string; http?: number }

/** UNA llamada, sin reintentos, cortada a TIMEOUT_MS (incluida la lectura del cuerpo). */
export async function consultarHacienda(deps: Deps, cedula: string): Promise<ResultadoHacienda> {
  const ctl = new AbortController()
  const t0 = deps.ahora()
  let timer: ReturnType<typeof setTimeout> | undefined
  const corte = new Promise<'corte'>(res => { timer = setTimeout(() => { ctl.abort(); res('corte') }, TIMEOUT_MS) })
  try {
    const llamada = (async (): Promise<ResultadoHacienda> => {
      const res = await deps.fetch(`${HACIENDA_URL}?identificacion=${cedula}`, { signal: ctl.signal, headers: { Accept: 'application/json' } })
      if (res.status === 429) return { tipo: 'limite' }
      if (res.status === 404) return { tipo: 'no_existe' }
      if (!res.ok) return { tipo: 'sin_dato', motivo: 'http', http: res.status }
      const fila = filaDeHacienda(cedula, await res.json().catch(() => null), deps.ahora())
      return fila ? { tipo: 'ok', fila } : { tipo: 'sin_dato', motivo: 'formato', http: res.status }
    })().catch((): ResultadoHacienda => ({ tipo: 'sin_dato', motivo: ctl.signal.aborted ? 'timeout' : 'red' }))
    const r = await Promise.race([llamada, corte])
    return r === 'corte' ? { tipo: 'sin_dato', motivo: 'timeout' } : r
  } finally {
    clearTimeout(timer)
    deps.log({ etapa: 'hacienda', ms: deps.ahora() - t0 })
  }
}

// ── Orquestación ─────────────────────────────────────────────────────────────────────────────

const falla = (status: number, code: string, error: string): Respuesta => ({ status, body: { code, error } })

export async function procesar(deps: Deps, ritmo: EstadoRitmo, uid: string, body: unknown): Promise<Respuesta> {
  const rol = await deps.rolActivo(uid)
  if (!rol || !(ROLES_PERMITIDOS as readonly string[]).includes(rol)) {
    return falla(403, 'no_autorizado', 'Consultar cédulas lo hacen el dueño, el contador, el encargado o el cajero')
  }
  const cedula = cedulaHacienda(body && typeof body === 'object' ? (body as Record<string, unknown>).cedula : null)
  if (!cedula) return falla(400, 'cedula_incompleta', 'La cédula lleva de 9 a 12 dígitos')

  if (await deps.esReceptor(cedula)) return { status: 200, body: armarRespuesta(rol, 'propia', null, cedula) }

  // 1 · 2: lo que ya tenemos.
  const prov = await deps.proveedor(cedula).catch(() => { deps.log({ etapa: 'proveedor', error: true }); return null })
  if (prov) return { status: 200, body: armarRespuesta(rol, 'ok', 'proveedor', cedula, prov) }
  const fe = await deps.emisorFe(cedula).catch(() => { deps.log({ etapa: 'fe', error: true }); return null })
  if (fe) return { status: 200, body: armarRespuesta(rol, 'ok', 'fe', cedula, fe) }

  // 3: caché vigente.
  const ahora = deps.ahora()
  const cache = await deps.leerCache(cedula).catch(() => { deps.log({ etapa: 'cache_leer', error: true }); return null })
  if (cacheVigente(cache, ahora)) {
    const c = cache as FilaCache
    if (c.resultado === 'no_existe') return { status: 200, body: armarRespuesta(rol, 'no_existe', 'cache', cedula) }
    return { status: 200, body: armarRespuesta(rol, 'ok', 'cache', cedula,
      { nombre: c.nombre, tipo: c.tipo_identificacion, regimen: c.regimen, situacion: c.situacion }) }
  }

  // 4: Hacienda, con ritmo.
  if (ahora < ritmo.enfriadoHasta) {
    deps.log({ etapa: 'ritmo', motivo: 'enfriamiento_429' })
    return { status: 200, body: armarRespuesta(rol, 'limite', null, cedula) }
  }
  if (!tomarCupo(ritmo, uid, ahora)) {
    deps.log({ etapa: 'ritmo', motivo: 'tope_usuario' })
    return { status: 429, body: { code: 'tope_usuario', error: `Llegaste al tope de ${TOPE_POR_HORA} consultas por hora. Probá más tarde o seguí sin el dato de Hacienda.` } }
  }

  const r = await consultarHacienda(deps, cedula)
  if (r.tipo === 'limite') {
    ritmo.enfriadoHasta = deps.ahora() + ENFRIAMIENTO_429_MS
    deps.log({ etapa: 'hacienda', http: 429 })
    return { status: 200, body: armarRespuesta(rol, 'limite', null, cedula) }
  }
  if (r.tipo === 'sin_dato') {
    deps.log({ etapa: 'hacienda', motivo: r.motivo, http: r.http ?? null })
    return { status: 200, body: armarRespuesta(rol, 'sin_dato', null, cedula) }
  }
  const fila: FilaCache = r.tipo === 'ok' ? r.fila : {
    cedula, resultado: 'no_existe', nombre: null, tipo_identificacion: null, regimen: null, situacion: null, actividades: null,
    consultado_en: new Date(deps.ahora()).toISOString(),
  }
  await deps.escribirCache(fila).catch(() => deps.log({ etapa: 'cache_escribir', error: true }))
  if (fila.resultado === 'no_existe') return { status: 200, body: armarRespuesta(rol, 'no_existe', 'hacienda', cedula) }
  return { status: 200, body: armarRespuesta(rol, 'ok', 'hacienda', cedula,
    { nombre: fila.nombre, tipo: fila.tipo_identificacion, regimen: fila.regimen, situacion: fila.situacion }) }
}
