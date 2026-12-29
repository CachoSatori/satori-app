// Inicio · la fila única «Compras, stock y recetas» (28-dic): lo puro y lo guardado 5 minutos.
// Los renglones, sus textos y sus cantidades son los de «Pendientes» (pendientesCompras.ts): acá no nace ninguna cuenta.
//  · Cada persona ve y suma solo lo que está a su cargo (dueño, 28-dic): el mismo número que le da «Pendientes». Lo de otros no se lee acá.
//  · El dueño no queda ciego: si nadie resuelve, las facturas sueltas vencidas le salen en rojo en «Para hacer hoy» (la misma lectura de siempre).
//  · Una factura cuenta una sola vez, en «Resolver las facturas sin foto ni pago» (dueño, 28-dic): «Facturas sueltas» ya no suma aparte.
//  · Pedidos y conteo no están: van en «Para hacer hoy».
//  · Lo que no se pudo leer dice «sin comprobar», no suma y no deja decir «Todo en orden».
import { horaCR } from '../utils'
import type { ResumenSueltas } from './sueltas'
import { armarRenglon, RENGLONES, textoSuma, type IdRenglon, type Leido, type Renglon } from './pendientesCompras'

export type IdInicio = IdRenglon | 'recetas'
export type RenglonInicio = Omit<Renglon, 'id'> & { id: IdInicio }
/** Una vuelta por la cola del Inicio. «cruce» trae juntos los renglones que salen de la misma lectura. */
export type Paso = 'vencidas' | 'cruce' | 'recetas' | 'lineas' | 'precios' | 'contenido' | 'ingesta'
/** `texto`: cuándo corrió el script del correo (manda la cuenta más atrasada). `ultima`: el último comprobante recibido; solo un dato. */
export interface IngestaLeida { texto: string; alerta: boolean; ultima: string }
/** Lo que dejó un paso. Solo cantidades y textos armados con ellas: ningún nombre queda en el equipo. */
export interface Hecho { en: number; renglones: RenglonInicio[]; vieja?: number | null; vencida?: boolean; ingesta?: IngestaLeida; sueltas?: ResumenSueltas }
export type Hechos = Partial<Record<Paso, Hecho | 'fallo'>>

/** Qué ve cada rol y con qué pasos se lee. Quien no está, no ve la fila ni pide nada. La ingesta es solo del dueño y del contador (199). */
const POR_ROL: Readonly<Record<string, Partial<Record<Paso, readonly IdInicio[]>>>> = {
  owner: { vencidas: [], recetas: ['recetas'], ingesta: [] },
  manager: { cruce: ['sin-foto'] },
  contador: { cruce: ['dos-fotos', 'pedir-fe'], lineas: ['lineas'], precios: ['precios'], contenido: ['contenido'], ingesta: [] },
}
const ORDEN_RENGLONES: readonly IdInicio[] = ['recetas', ...RENGLONES.map(r => r.id)]
export const veCompras = (rol: string): boolean => Object.hasOwn(POR_ROL, rol)
export const pasosDe = (rol: string): Paso[] => (veCompras(rol) ? Object.keys(POR_ROL[rol]) as Paso[] : [])
export const renglonesDe = (rol: string, paso: Paso): readonly IdInicio[] => POR_ROL[rol]?.[paso] ?? []

const RECETAS = { id: 'recetas', cargo: 'owner', titulo: 'Publicar las recetas' } as const
export function renglonInicio(id: IdInicio, leido: Leido): RenglonInicio {
  return armarRenglon(id === 'recetas' ? RECETAS : RENGLONES.find(r => r.id === id)!, leido)
}

export interface ResumenCompras {
  estado: 'cargando' | 'fallo' | 'nada' | 'hay'
  cosas: number
  renglones: RenglonInicio[]
  /** «17 cosas · 3 temas · 1 sin comprobar»: la suma de los renglones. */
  suma: string
  /** Lo que dice la fila cerrada, a la derecha y en su segunda línea. */
  texto: string; sub: string; subMal: boolean
  /** Lo que va en la frase de arriba, después de «Abajo:». */
  frase: string[]
  incompleta: boolean
  ingesta: IngestaLeida | 'fallo' | 'no-la-ve' | null
  hora: string | null
  /** Las facturas sueltas vencidas a cargo de otro (dueño). null = el rol no las lee, faltan o no se pudo. */
  sueltas: ResumenSueltas | null
  /** Todavía no se sabe si hay vencidas: van en «Para hacer hoy», así que lo de hoy las espera. */
  faltanVencidas: boolean
  vencidasSinLeer: boolean
}

export function resumirCompras(rol: string, hechos: Hechos): ResumenCompras {
  const pasos = pasosDe(rol)
  const buenos = pasos.map(p => hechos[p]).filter((h): h is Hecho => !!h && h !== 'fallo')
  const renglones = pasos.flatMap(p => {
    const h = hechos[p]
    if (h && h !== 'fallo') return h.renglones
    return renglonesDe(rol, p).map(id => renglonInicio(id, { listo: h === 'fallo', falla: 'No se pudo leer.', partes: [] }))
  }).sort((a, b) => ORDEN_RENGLONES.indexOf(a.id) - ORDEN_RENGLONES.indexOf(b.id))
  const cosas = renglones.reduce((s, r) => s + r.cosas, 0)
  const i = hechos.ingesta
  const ingesta = !pasos.includes('ingesta') ? 'no-la-ve' : !i ? null : i === 'fallo' ? 'fallo' : i.ingesta ?? 'fallo'
  const atrasada = ingesta !== null && typeof ingesta === 'object' && ingesta.alerta
  const incompleta = pasos.some(p => hechos[p] === 'fallo') || ingesta === 'fallo' || renglones.some(r => r.estado === 'sin-comprobar')
  const vencida = buenos.some(h => h.vencida)
  // Hasta leer todo no hay número: nunca una suma a medias.
  const estado = pasos.some(p => !hechos[p]) ? 'cargando' : cosas > 0 || atrasada || vencida ? 'hay' : incompleta ? 'fallo' : 'nada'
  const hora = buenos.length ? horaCR(Math.min(...buenos.map(h => h.en))) : null
  const vieja = Math.max(-1, ...buenos.map(h => h.vieja ?? -1))
  const cuantas = `${cosas} ${cosas === 1 ? 'cosa' : 'cosas'}`
  const problemas = [incompleta && 'algo sin comprobar', atrasada && 'facturas atrasadas'].filter(Boolean).join(' y ')
  const aviso = problemas ? problemas.charAt(0).toUpperCase() + problemas.slice(1)
    : estado === 'nada' && ingesta === 'no-la-ve' ? 'De lo que ya llegó'
    : vieja >= 0 ? `Factura más vieja: hace ${vieja} ${vieja === 1 ? 'día' : 'días'}` : ''
  return {
    estado, cosas, renglones, suma: textoSuma(renglones), incompleta, ingesta, hora,
    texto: cosas > 0 ? cuantas : atrasada || vencida ? 'ver aviso' : '',
    subMal: estado !== 'cargando' && (problemas !== '' || vencida),
    // con los dos problemas no entra la hora en un teléfono: está adentro
    sub: estado === 'cargando' ? '' : [aviso, !(incompleta && atrasada) && hora && `leído ${hora}`].filter(Boolean).join(' · '),
    frase: [...(cosas > 0 ? [`${cuantas} en compras, stock y recetas`] : []), ...(cosas === 0 && vencida ? ['facturas de más de 7 días sin foto ni pago'] : []), ...(atrasada ? ['facturas electrónicas atrasadas'] : [])],
    sueltas: buenos.find(h => h.sueltas)?.sueltas ?? null, faltanVencidas: pasos.includes('vencidas') && !hechos.vencidas, vencidasSinLeer: hechos.vencidas === 'fallo',
  }
}

// ── Guardado 5 minutos en el equipo, por usuario y rol. Cada paso con su hora; lo que falló no se guarda ────────────────────────
export const MEMORIA_MS = 5 * 60 * 1000
export const PREFIJO_COMPRAS = 'satori-compras-inicio:'
export const claveCompras = (usuario: string, rol: string) => `${PREFIJO_COMPRAS}${usuario}:${rol}`

export function leerComprasGuardadas(usuario: string, rol: string, ahora: number): Hechos {
  try {
    const o = JSON.parse(localStorage.getItem(claveCompras(usuario, rol)) ?? 'null') as Record<string, Partial<Hecho> | undefined> | null
    const sirve = (h: Partial<Hecho> | undefined): h is Hecho => !!h && typeof h.en === 'number' && Array.isArray(h.renglones)
      && h.renglones.every(r => Number.isInteger(r.cosas) && r.cosas >= 0) && ahora >= h.en && ahora - h.en < MEMORIA_MS
    return Object.fromEntries(pasosDe(rol).filter(p => sirve(o?.[p])).map(p => [p, o![p] as Hecho]))
  } catch { return {} }
}
export function guardarPaso(usuario: string, rol: string, paso: Paso, h: Hecho): void {
  try { localStorage.setItem(claveCompras(usuario, rol), JSON.stringify({ ...leerComprasGuardadas(usuario, rol, h.en), [paso]: h })) } catch { /* sin almacenamiento: se relee */ }
}
/** Donde se resuelve algo de esto (Inventario, Recetario, Facturas sueltas, la ficha del proveedor): el Inicio vuelve a contar. */
export function olvidarComprasInicio(): void {
  try {
    Object.keys(localStorage).filter(k => k.startsWith(PREFIJO_COMPRAS)).forEach(k => localStorage.removeItem(k))
  } catch { /* nada que olvidar */ }
}
