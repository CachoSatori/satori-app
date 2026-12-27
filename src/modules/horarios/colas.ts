// Horarios · los cambios del borrador que todavía no llegaron a la base. Viven en el aparato (IndexedDB), uno por usuario, local y
// semana, y se mandan desde CUALQUIER pantalla con la app abierta: al entrar, al volver la señal y cada medio minuto (EnvioHorarios).
// Lo que no entró (choque o freno) también queda guardado hasta que alguien lo resuelva. Una sola puerta: la pantalla y el envío de
// fondo pasan por acá, y se manda de a uno por semana, también entre pestañas; si no, un reenvío propio parecería un choque ajeno.
// Nada sale con la sesión de otra persona: cada pedido la compara con el dueño de la cola (`editarSemana`) y, si cambió, se para.
import { editarSemana, type Detalle } from '../../shared/api/horarios'
import { idbDelete, idbGet, idbKeys, idbPut, STORES } from '../../shared/offline/idb'
import { diaCorto, horario, trasEnviar, type Tope } from './logica'
import type { Op, Turno, Vista } from './tipos'

export interface Donde { usuario: string; local: string; lunes: string }
interface Guardado { ops: Op[]; topes: Tope[] }
type Paso = (g: Guardado) => Guardado
export interface Fallo { red: boolean; error: string; /** «candado» = lo tiene otra pestaña. */ detalle?: Detalle | 'candado' }
export interface EstadoCola extends Guardado { fallo: Fallo | null; /** ¿quedó escrita en el aparato? */ guardada: boolean }

const POR_TANDA = 200
const CERO: EstadoCola = { ops: [], topes: [], fallo: null, guardada: true }
const prefijo = (usuario: string) => `hor:cola:${usuario}:`
const clave = (d: Donde) => `${prefijo(d.usuario)}${d.local}:${d.lunes}`
export const claveVista = (u: string, local: string, lunes: string | null) => `hor:vista:${u}:${local}:${lunes ?? 'inicial'}`

const estados = new Map<string, EstadoCola>(), donde = new Map<string, Donde>()
const escribiendo = new Map<string, Promise<unknown>>(), mandando = new Map<string, Promise<boolean>>()
const porEscribir = new Map<string, Paso[]>()   // lo que ya se ve y todavía no quedó en el aparato
const oyentes = new Set<() => void>(), alLlegar = new Map<string, Set<(v: Vista, propios: number) => void>>()

export const estadoDe = (d: Donde): EstadoCola => estados.get(clave(d)) ?? CERO
export const suscribir = (f: () => void) => { oyentes.add(f); return () => { oyentes.delete(f) } }
/** Avisa la semana que devolvió la base al guardar; `propios` = cuánto subió la revisión por lo nuestro. */
export function escucharVista(d: Donde, f: (v: Vista, propios: number) => void) {
  const k = clave(d), s = alLlegar.get(k) ?? new Set()
  s.add(f); alLlegar.set(k, s)
  return () => { s.delete(f) }
}
function poner(d: Donde, x: Partial<EstadoCola>) {
  const k = clave(d)
  donde.set(k, d); estados.set(k, { ...estadoDe(d), ...x })
  for (const f of oyentes) f()
}

// Un candado por nombre, también entre pestañas donde el navegador lo tiene. Con tope: una pestaña dormida puede retenerlo para siempre
export const TOPE_CANDADO_MS = 5_000
class SinCandado extends Error {}
const filas = new Map<string, Promise<unknown>>()
async function conCandado<T>(nombre: string, f: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    const corte = new AbortController(), reloj = setTimeout(() => corte.abort(), TOPE_CANDADO_MS)
    let entro = false
    try { return await (navigator.locks.request(nombre, { signal: corte.signal }, () => { entro = true; clearTimeout(reloj); return f() }) as Promise<T>) }
    catch (e) { throw entro ? e : new SinCandado() }
    finally { clearTimeout(reloj) }
  }
  const p = (filas.get(nombre) ?? Promise.resolve()).then(f, f)
  filas.set(nombre, p.catch(() => undefined))
  return p
}

const leer = async (d: Donde): Promise<Guardado> => (await idbGet<Guardado>(STORES.cache, clave(d))) ?? { ops: [], topes: [] }

/** Escribe en el aparato todo lo que falte escribir de esa semana. Si no se puede, queda anotado para la próxima: no se saltea nada. */
function escribir(d: Donde): Promise<void> {
  const k = clave(d)
  const p = conCandado(`hor-escribir-${k}`, async () => {
    const fs = porEscribir.get(k) ?? []
    if (fs.length === 0) return
    const g = fs.reduce((x, f) => f(x), await leer(d))
    await (g.ops.length || g.topes.length ? idbPut(STORES.cache, g, k) : idbDelete(STORES.cache, k))
    porEscribir.set(k, (porEscribir.get(k) ?? []).filter(f => !fs.includes(f)))
  }).then(() => poner(d, { guardada: true }), () => poner(d, { guardada: false }))
  escribiendo.set(k, p)
  return p
}

/** Un cambio a lo guardado: se ve ya, y se aplica igual sobre lo que haya en el aparato (otra pestaña pudo agregar lo suyo). */
export function modificar(d: Donde, f: Paso): Promise<void> {
  const { ops, topes } = estadoDe(d), k = clave(d)
  poner(d, f({ ops, topes }))
  porEscribir.set(k, [...(porEscribir.get(k) ?? []), f])
  return escribir(d)
}

/** Lo del aparato manda sobre la memoria (otra pestaña pudo mandar o agregar), salvo que el aparato no haya podido guardar. */
export async function cargar(d: Donde): Promise<void> {
  await escribiendo.get(clave(d))
  if (!estadoDe(d).guardada) return
  const antes = estadoDe(d)
  const g = await leer(d).catch(() => null)
  if (g && estadoDe(d) === antes && (g.ops.length || g.topes.length || antes.ops.length || antes.topes.length)) poner(d, g)
}

async function enviar(d: Donde, motivo: string | null): Promise<boolean> {
  await cargar(d)
  while (estadoDe(d).ops.length > 0) {
    const tanda = estadoDe(d).ops.slice(0, POR_TANDA)
    const r = await editarSemana(d.usuario, d.local, d.lunes, tanda, motivo)
    if (!r.ok) { poner(d, { fallo: { red: r.red, error: r.error, detalle: r.detalle } }); return false }
    const { resultados, ...v } = r.dato
    const mandados = new Set(tanda.map(o => o.turno))
    poner(d, { fallo: null })
    const escrito = modificar(d, g => { const q = trasEnviar(g.ops, tanda, resultados, v.turnos); return { ops: q.cola, topes: [...g.topes.filter(t => !mandados.has(t.turno)), ...q.topes] } })
    void idbPut(STORES.cache, { v, ts: Date.now() }, claveVista(d.usuario, d.local, d.lunes)).catch(() => undefined)
    for (const f of alLlegar.get(clave(d)) ?? []) f(v, resultados.some(x => x.estado === 'ok') ? 1 : 0)
    await escrito
  }
  return true
}

/** Manda lo pendiente de una semana. true = no quedó nada por mandar (puede haber quedado algo por resolver: `topes`). */
export function mandar(d: Donde, motivo: string | null = null): Promise<boolean> {
  const k = clave(d), ya = mandando.get(k)
  if (ya) return motivo === null ? ya : ya.then(() => mandar(d, motivo))
  const p = conCandado(`hor-mandar-${k}`, () => enviar(d, motivo)).catch(e => {
    if (!(e instanceof SinCandado)) throw e
    poner(d, { fallo: { red: true, detalle: 'candado', error: 'Otra pestaña de la app está ocupada con esta semana.' } })
    return false
  }).finally(() => { mandando.delete(k) })
  mandando.set(k, p)
  return p
}

/** Todas las semanas de esta persona con algo guardado en el aparato. */
async function buscar(usuario: string): Promise<Donde[]> {
  const pre = prefijo(usuario), ks = await idbKeys(STORES.cache).catch(() => [] as IDBValidKey[])
  const deAparato = ks.filter((k): k is string => typeof k === 'string' && k.startsWith(pre)).map(k => ({ usuario, local: k.slice(pre.length, -11), lunes: k.slice(-10) }))
  const m = new Map([...deAparato, ...[...donde.values()].filter(d => d.usuario === usuario)].map(d => [clave(d), d]))
  return [...m.values()]
}

export interface Pendiente { local: string; lunes: string; cambios: number; topes: number; guardada: boolean; motivo: 'senal' | 'sesion' | 'candado' | 'motivo' | 'error' }
export function pendientesDe(usuario: string): Pendiente[] {
  return [...donde.values()].filter(d => d.usuario === usuario).map(d => ({ d, e: estadoDe(d) })).filter(({ e }) => e.ops.length > 0 || e.topes.length > 0)
    .map(({ d, e }): Pendiente => ({ local: d.local, lunes: d.lunes, cambios: e.ops.length, topes: e.topes.length, guardada: e.guardada,
      motivo: e.fallo?.detalle === 'falta_motivo' ? 'motivo' : e.fallo && !e.fallo.red ? 'error' : e.fallo?.detalle === 'sesion' || e.fallo?.detalle === 'candado' ? e.fallo.detalle : 'senal' }))
    .sort((a, b) => a.lunes.localeCompare(b.lunes) || a.local.localeCompare(b.local))
}

/** Lo que se perdería al descartar, en palabras (con los nombres de la última vez que se leyó la semana), y cómo descartar justo eso. */
export async function loPendiente(d: Donde): Promise<{ textos: string[]; descartar: () => void }> {
  const v = (await idbGet<{ v: Vista }>(STORES.cache, claveVista(d.usuario, d.local, d.lunes)).catch(() => undefined))?.v
  const { ops, topes } = estadoDe(d), vistas = new Set([...ops, ...topes.map(t => t.op)].map(o => o.op))
  const textos = [...new Map([...topes.map(t => t.op), ...ops].map(o => [o.turno, o])).values()].map(o => {
    const t = o.dia ? (o as Turno & Op) : v?.turnos.find(x => x.id === o.turno)
    const que = t ? `${v?.puestos.find(p => p.id === t.puesto_id)?.nombre ?? 'Turno'} ${horario(t)} del ${diaCorto(t.dia)}` : 'un turno'
    return o.accion === 'quitar' ? `${que}: quitarlo` : `${que}: ${o.empleado_id ? v?.personas.find(p => p.id === o.empleado_id)?.nombre ?? 'una persona' : 'sin cubrir'}`
  })
  return { textos, descartar: () => { void modificar(d, g => ({ ops: g.ops.filter(o => !vistas.has(o.op)), topes: g.topes.filter(t => !vistas.has(t.op.op)) })) } }
}

/** Carga lo guardado y manda lo que se pueda. Lo que la base rechazó de plano espera a la persona, no se insiste solo.
 *  Si la sesión ya no es la de `usuario` (o venció), para ahí: lo demás queda para la próxima vuelta. */
export async function mandarTodo(usuario: string): Promise<void> {
  for (const d of await buscar(usuario)) {
    if (!estadoDe(d).guardada) await escribir(d)
    await cargar(d)
    const e = estadoDe(d)
    if (e.ops.length > 0 && (!e.fallo || e.fallo.red) && !(await mandar(d)) && estadoDe(d).fallo?.detalle === 'sesion') return
  }
}

const CADA_MS = 30_000
/** Arranca el envío de fondo para quien entró. Devuelve cómo pararlo. */
export function iniciarEnvio(usuario: string): () => void {
  const ya = () => { if (typeof document === 'undefined' || document.visibilityState !== 'hidden') void mandarTodo(usuario).catch(() => undefined) }
  ya()
  const t = setInterval(ya, CADA_MS)
  window.addEventListener('online', ya); document.addEventListener('visibilitychange', ya)
  return () => { clearInterval(t); window.removeEventListener('online', ya); document.removeEventListener('visibilitychange', ya) }
}

/** Para las pruebas: como cerrar y volver a abrir la app. */
export function olvidarMemoria(): void { estados.clear(); donde.clear(); escribiendo.clear(); porEscribir.clear(); mandando.clear(); alLlegar.clear(); filas.clear() }
