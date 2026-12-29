// Inicio · la fila única «Compras, stock y recetas» (28-dic): lo puro y lo guardado 5 minutos.
// Los renglones, sus textos y sus cantidades son los de «Pendientes» (pendientesCompras.ts): acá no nace ninguna cuenta.
//  · Cada persona ve y suma solo lo que está a su cargo (dueño, 28-dic): el mismo número que le da «Pendientes». Lo de otros no se lee acá.
//  · El dueño no queda ciego: si nadie resuelve, las facturas sueltas vencidas le salen en rojo en «Para hacer hoy» (la misma lectura de siempre).
//  · Una factura cuenta una sola vez, en «Resolver las facturas sin foto ni pago» (dueño, 28-dic): «Facturas sueltas» ya no suma aparte.
//  · Pedidos y conteo no están: van en «Para hacer hoy».
//  · Lo que no se pudo leer dice «sin comprobar», no suma y no deja decir «Todo en orden».
import { dateCR, horaCR } from '../utils'
import type { ResumenSueltas } from './sueltas'
import { armarRenglon, RENGLONES, textoSuma, type IdRenglon, type Leido, type Renglon } from './pendientesCompras'

export const textoDias = (n: number) => `${n} ${n === 1 ? 'día' : 'días'}`
export type IdInicio = IdRenglon | 'recetas'
export type RenglonInicio = Omit<Renglon, 'id'> & { id: IdInicio }
/** Una vuelta por la cola del Inicio. «cruce» trae juntos los renglones que salen de la misma lectura. */
export type Paso = 'vencidas' | 'cruce' | 'recetas' | 'lineas' | 'precios' | 'contenido' | 'ingesta'
/** `texto`: cuándo corrió el script del correo (manda la cuenta más atrasada). `ultima`: el último comprobante recibido; solo un dato. */
export interface IngestaLeida { texto: string; alerta: boolean; ultima: string }
/** Lo que dejó un paso. Solo cantidades y textos armados con ellas: ningún nombre queda en el equipo. */
export interface Hecho { en: number; renglones: RenglonInicio[]; vieja?: number | null; vencida?: boolean; enPlazo?: number; ingesta?: IngestaLeida; sueltas?: ResumenSueltas
  /** No se pudo releer: el número ya no vale, pero lo rojo que se había visto queda, con su hora. */
  viejo?: 'fallo' | 'releyendo' }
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
  /** Encargado: hay facturas sin foto ni pago de más de 7 días. null = todavía no se sabe. */
  vencida: boolean | null
  /** Las facturas sueltas vencidas a cargo de otro (dueño). null = el rol no las lee, faltan o no se pudo. */
  sueltas: ResumenSueltas | null
  /** Si `sueltas` es de antes y no se pudo releer, de qué hora es. */
  sueltasDe: string | null
  /** Todavía no se sabe si hay vencidas: van en «Para hacer hoy», así que lo de hoy las espera. */
  faltanVencidas: boolean
  vencidasSinLeer: boolean
}

export function resumirCompras(rol: string, hechos: Hechos): ResumenCompras {
  const pasos = pasosDe(rol)
  const leidos = pasos.map(p => hechos[p]).filter((h): h is Hecho => !!h && h !== 'fallo')
  const renglones = pasos.flatMap(p => {
    const h = hechos[p]
    if (h && h !== 'fallo' && !h.viejo) return h.renglones
    return renglonesDe(rol, p).map(id => renglonInicio(id, { listo: h === 'fallo' || h?.viejo === 'fallo', falla: 'No se pudo leer.', partes: [] }))
  }).sort((a, b) => ORDEN_RENGLONES.indexOf(a.id) - ORDEN_RENGLONES.indexOf(b.id))
  const cosas = renglones.reduce((s, r) => s + r.cosas, 0)
  const i = hechos.ingesta
  const ingesta = !pasos.includes('ingesta') ? 'no-la-ve' : !i ? null : i === 'fallo' || !i.ingesta || (i.viejo && !i.ingesta.alerta) ? 'fallo' : i.ingesta
  const atrasada = ingesta !== null && typeof ingesta === 'object' && ingesta.alerta
  const noSeLeyo = (p: Paso) => { const h = hechos[p]; return h === 'fallo' || h?.viejo === 'fallo' }
  const incompleta = pasos.some(noSeLeyo) || ingesta === 'fallo' || renglones.some(r => r.estado === 'sin-comprobar')
  const vencida = leidos.some(h => h.vencida)
  // Hasta leer todo no hay número: nunca una suma a medias.
  const cargando = pasos.some(p => { const h = hechos[p]; return !h || (h !== 'fallo' && h.viejo === 'releyendo') })
  const estado = cargando ? 'cargando' : cosas > 0 || atrasada || vencida ? 'hay' : incompleta ? 'fallo' : 'nada'
  const hora = leidos.length ? horaCR(Math.min(...leidos.map(h => h.en))) : null
  const vieja = Math.max(-1, ...leidos.map(h => h.vieja ?? -1))
  const enPlazo = leidos.find(h => !h.viejo && h.enPlazo)?.enPlazo ?? 0
  const cuantas = `${cosas} ${cosas === 1 ? 'cosa' : 'cosas'}`
  const leido = hora && `leído ${hora}`
  // Una línea de teléfono: lo que no entra está adentro.
  const linea = (): string[] => {
    if (cargando) return vencida ? [`Factura más vieja: hace ${textoDias(vieja)}`] : []
    if (estado === 'fallo') return []   // la fila ya dice «sin comprobar · Reintentar»
    if (incompleta && atrasada) return ['Algo sin comprobar y facturas atrasadas']
    if (incompleta && vencida) return ['Sin comprobar', `más vieja: hace ${textoDias(vieja)}`, ...(leidos.some(h => h.viejo) && hora ? [hora] : [])]
    const aviso = incompleta ? 'Algo sin comprobar' : atrasada ? 'Facturas atrasadas' : vieja >= 0 ? `Factura más vieja: hace ${textoDias(vieja)}` : estado === 'nada' && ingesta === 'no-la-ve' ? 'De lo que ya llegó' : ''
    return [aviso, (cosas === 0 && vencida ? hora : leido) ?? '']
  }
  const s = leidos.find(h => h.sueltas)
  return {
    estado, cosas, renglones, suma: textoSuma(renglones), incompleta, ingesta, hora,
    texto: cosas > 0 ? cuantas : !incompleta && vencida && enPlazo > 0 ? `${enPlazo} en plazo` : atrasada || vencida ? 'ver aviso' : '',
    subMal: vencida || (!cargando && (incompleta || atrasada)), sub: linea().filter(Boolean).join(' · '),
    frase: [...(cosas > 0 ? [`${cuantas} en compras, stock y recetas`] : []), ...(cosas === 0 && vencida && !incompleta && enPlazo > 0 ? [`${enPlazo} ${enPlazo === 1 ? 'factura' : 'facturas'} en plazo, la más vieja de ${textoDias(vieja)}`] : []),
      ...(atrasada ? ['facturas electrónicas atrasadas'] : [])],
    vencida: !pasos.some(p => renglonesDe(rol, p).includes('sin-foto')) ? false : hechos.cruce ? vencida : null,
    sueltas: s?.sueltas ?? null, sueltasDe: s?.viejo === 'fallo' ? horaCR(s.en) : null,
    faltanVencidas: pasos.includes('vencidas') && !hechos.vencidas, vencidasSinLeer: noSeLeyo('vencidas'),
  }
}

// ── Guardado 5 minutos en el equipo, por usuario y rol. Cada paso con su hora; lo que falló no se guarda ────────────────────────
export const MEMORIA_MS = 5 * 60 * 1000
export const PREFIJO_COMPRAS = 'satori-compras-inicio:'
export const claveCompras = (usuario: string, rol: string) => `${PREFIJO_COMPRAS}${usuario}:${rol}`

const PASOS_GUARDADOS = (usuario: string, rol: string): Record<string, Partial<Hecho> | undefined> => {
  try { const o = JSON.parse(localStorage.getItem(claveCompras(usuario, rol)) ?? 'null'); return o && typeof o === 'object' ? o : {} } catch { return {} }
}
const guardadoSirve = (h: Partial<Hecho> | undefined, ahora: number): h is Hecho => !!h && typeof h.en === 'number' && ahora >= h.en && Array.isArray(h.renglones)
  && h.renglones.every(r => Number.isInteger(r?.cosas) && r.cosas >= 0)

export function leerComprasGuardadas(usuario: string, rol: string, ahora: number): Hechos {
  const o = PASOS_GUARDADOS(usuario, rol)
  return Object.fromEntries(pasosDe(rol).flatMap(p => { const h = o[p]; return guardadoSirve(h, ahora) && ahora - h.en < MEMORIA_MS ? [[p, h]] : [] }))
}
/** Lo último de HOY, aunque ya no valga como cuenta: si la relectura falla, de acá sale lo rojo que se había visto. */
export function ultimoGuardado(usuario: string, rol: string, paso: Paso, ahora: number): Hecho | null {
  const h = PASOS_GUARDADOS(usuario, rol)[paso]
  return guardadoSirve(h, ahora) && dateCR(new Date(h.en).toISOString()) === dateCR(new Date(ahora).toISOString()) ? h : null
}
export function guardarPaso(usuario: string, rol: string, paso: Paso, h: Hecho): void {
  try { localStorage.setItem(claveCompras(usuario, rol), JSON.stringify({ ...PASOS_GUARDADOS(usuario, rol), [paso]: h })) } catch { /* sin almacenamiento: se relee */ }
}
let epoca = 0
/** Sube cada vez que se olvida: lo que se pidió antes de un cambio no se guarda ni se comparte después. */
export const epocaCompras = (): number => epoca
/** Donde se resuelve algo de esto (Inventario, Recetario, Facturas sueltas, la ficha del proveedor): el Inicio vuelve a contar. */
export function olvidarComprasInicio(): void {
  epoca++
  try {
    Object.keys(localStorage).filter(k => k.startsWith(PREFIJO_COMPRAS)).forEach(k => localStorage.removeItem(k))
  } catch { /* nada que olvidar */ }
}
