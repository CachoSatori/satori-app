// «Para hacer hoy» del Inicio (rediseño B4) — SOLO LECTURA y sin cálculos de plata.
//
// Reúne en una lista las mismas señales que antes iban como estado debajo de las tarjetas del Inicio
// (turnos abiertos hace mucho, movimientos por revisar, stock, lunes de revisión…), más los días sin
// cierre de `diasSinCierre` (la misma alerta que ve Caja). Cada pendiente lleva al módulo donde se
// resuelve, y solo sale si el rol ve ese módulo en su grilla.
// 15-nov (validación del dueño): donde el módulo tiene una vista concreta para lo que se avisa, el link abre esa
// vista directo (`?vista=…`). El parámetro nunca da permisos: cada módulo lo ignora si el rol no ve esa pestaña.

import { STOCK_EN_PAUSA } from '../pantallasPausa'

export type Tono = 'malo' | 'pendiente'

export interface Pendiente {
  /** Clave estable (para React y los tests). */
  id:      string
  /** Módulo de la grilla donde se resuelve (`modulos.ts`). */
  modulo:  string
  path:    string
  /** Qué hay que hacer, en lenguaje de restaurante. */
  texto:   string
  /** Texto corto de la píldora de estado. */
  estado:  string
  tono:    Tono
}

/**
 * Las lecturas de las que salen los pendientes (B5). Si una falla, su pendiente no se puede calcular:
 * se marca «sin comprobar» y el Inicio nunca dice «Todo en orden».
 */
export type Senal = 'caja' | 'movimientos' | 'cierres' | 'propinas' | 'inventario' | 'procedimientos'
  // Pase a producción (auditoría 208): excepciones del Club (owner y manager).
  | 'club'
  // Las de los 3 números del día: no generan pendientes, pero si fallan tampoco hay «Todo en orden».
  | 'venta' | 'meta' | 'propinasDia' | 'cajaDia'

/** Módulo de cada lectura: la falla solo cuenta si el rol ve ese módulo. */
const MODULO_DE_SENAL: Record<Senal, string> = {
  caja: 'cash', movimientos: 'cash', cierres: 'cash',
  propinas: 'tips', inventario: 'inventario', procedimientos: 'sops', club: 'club',
  venta: 'dashboard', meta: 'dashboard', propinasDia: 'tips', cajaDia: 'cash',
}

/** Todas las lecturas, para cuando no se pudo cargar nada. */
export const TODAS_LAS_SENALES = Object.keys(MODULO_DE_SENAL) as Senal[]

/** Id del pendiente que avisa que algo no se pudo comprobar. */
export const ID_SIN_COMPROBAR = 'sin-comprobar'

/** Las señales que ya trae el Inicio. `null` = el rol no la ve: no se muestra. */
export interface SenalesInicio {
  cashOpen:       boolean
  cashOpenHours:  number
  tipOpen:        boolean
  tipOpenHours:   number
  pendingCount:   number
  invOutStock:    number
  invLowStock:    number
  sopsCount:      number
  esLunes:        boolean
  /** Días anteriores sin cierre completo (`calcularAlertaCierres().dias`). */
  diasSinCierre:  number | null
  /** Turnos de Caja de días anteriores que siguen abiertos (`calcularAlertaCierres().turnos`). */
  turnosViejos:   number | null
  /** Señales cuya lectura falló (B5): no se calculan y se avisa «sin comprobar». */
  sinComprobar?:  readonly Senal[]
  /** Excepciones del puente del Club abiertas (owner y manager; antes era el aviso de la tarjeta). */
  clubExcepciones?: number | null
  /** Local con que se contaron las excepciones del Club (`localActual()` tras `asegurarLocalParaRol`). El link abre
   *  Excepciones en ese mismo local, así la lista coincide con el número del aviso. */
  clubLocal?: string | null
}

/** Caja → pestaña «Pendientes» (movimientos con estado `pendiente`, los mismos que cuenta el Inicio). */
export const RUTA_CAJA_PENDIENTES = '/caja?vista=pendientes'

/** Club → pestaña «Excepciones» (abiertas de los últimos 30 días, como cuenta `club_excepciones_abiertas`). */
export function rutaClubExcepciones(local?: string | null): string {
  const q = new URLSearchParams({ vista: 'excepciones' })
  if (local) q.set('local', local)
  return `/club?${q.toString()}`
}

/** Desde cuántas horas un turno abierto se marca (el mismo umbral que tenían las tarjetas). */
export const HORAS_TURNO_LARGO = 20

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`

export function calcularPendientes(s: SenalesInicio, modulosVisibles: ReadonlySet<string>): Pendiente[] {
  const out: Pendiente[] = []
  const add = (p: Pendiente) => { if (modulosVisibles.has(p.modulo)) out.push(p) }
  const fallo = new Set(s.sinComprobar ?? [])
  const ok = (senal: Senal) => !fallo.has(senal)

  // ── Lo que no se pudo comprobar va primero: lleva a Caja ──
  const algoFallo = [...fallo].some(senal => modulosVisibles.has(MODULO_DE_SENAL[senal]))
  const sinComprobar: Pendiente[] = algoFallo && modulosVisibles.has('cash') ? [{
    id: ID_SIN_COMPROBAR, modulo: 'cash', path: '/caja', tono: 'pendiente',
    texto: 'Revisar Caja: no se pudo comprobar todo', estado: 'sin comprobar',
  }] : []

  // ── Caja ──
  if (ok('cierres') && s.diasSinCierre && s.diasSinCierre > 0) {
    add({ id: 'dias-sin-cierre', modulo: 'cash', path: '/caja', tono: 'malo',
      texto: 'Cerrar los días que quedaron sin cierre',
      estado: plural(s.diasSinCierre, 'día sin cierre', 'días sin cierre') })
  }
  if (ok('cierres') && s.turnosViejos && s.turnosViejos > 0) {
    add({ id: 'turnos-viejos', modulo: 'cash', path: '/caja', tono: 'malo',
      texto: 'Cerrar el turno de Caja que quedó abierto de otro día',
      estado: plural(s.turnosViejos, 'turno abierto', 'turnos abiertos') })
  } else if (ok('caja') && s.cashOpen && s.cashOpenHours >= HORAS_TURNO_LARGO) {
    add({ id: 'caja-larga', modulo: 'cash', path: '/caja', tono: 'malo',
      texto: 'Revisar el turno de Caja abierto',
      estado: `Abierta ${s.cashOpenHours} h` })
  }
  if (ok('movimientos') && s.pendingCount > 0) {
    add({ id: 'movimientos', modulo: 'cash', path: RUTA_CAJA_PENDIENTES, tono: 'pendiente',
      texto: 'Revisar los movimientos de Caja pendientes',
      estado: `${s.pendingCount} por revisar` })
  }

  // ── Propinas ──
  if (ok('propinas') && s.tipOpen && s.tipOpenHours >= HORAS_TURNO_LARGO) {
    add({ id: 'propinas-larga', modulo: 'tips', path: '/propinas', tono: 'malo',
      texto: 'Cerrar el turno de Propinas abierto',
      estado: `Abierto ${s.tipOpenHours} h` })
  }

  // ── Inventario ──
  // Compras P1 (2-dic): con «📊 Stock» en pausa, el Inicio no avisa «sin stock» ni «stock bajo»: llevarían a una
  // pantalla en pausa y esos números no son ciertos hasta que exista el conteo (SPEC-bandeja-compras-ia §1.5).
  if (!STOCK_EN_PAUSA && ok('inventario') && s.invOutStock > 0) {
    add({ id: 'sin-stock', modulo: 'inventario', path: '/inventario', tono: 'malo',
      texto: 'Reponer lo que se quedó sin stock',
      estado: `${s.invOutStock} sin stock` })
  }
  if (!STOCK_EN_PAUSA && ok('inventario') && s.invLowStock > 0) {
    add({ id: 'stock-bajo', modulo: 'inventario', path: '/inventario', tono: 'pendiente',
      texto: 'Pedir lo que tiene stock bajo',
      estado: `${s.invLowStock} stock bajo` })
  }

  // ── Club: excepciones abiertas (el mismo aviso que antes iba en la tarjeta del Club) ──
  if (s.clubExcepciones && s.clubExcepciones > 0) {
    add({ id: 'club-excepciones', modulo: 'club', path: rutaClubExcepciones(s.clubLocal), tono: 'pendiente',
      texto: 'Revisar las excepciones del Club',
      estado: plural(s.clubExcepciones, 'excepción', 'excepciones') })
  }

  // ── Semana (los lunes) ──
  if (s.esLunes) {
    add({ id: 'semana', modulo: 'semana', path: '/semana', tono: 'pendiente',
      texto: 'Revisar la semana que pasó', estado: 'Lunes' })
  }

  // ── Procedimientos vacíos ──
  if (ok('procedimientos') && s.sopsCount === 0) {
    add({ id: 'sops-vacios', modulo: 'sops', path: '/sops', tono: 'pendiente',
      texto: 'Cargar los procedimientos', estado: 'sin contenido' })
  }

  // «Sin comprobar» primero, después lo malo; dentro de cada tono, el orden de arriba.
  return [...sinComprobar, ...out.filter(p => p.tono === 'malo'), ...out.filter(p => p.tono === 'pendiente')]
}

/** La frase de arriba del Inicio: la conclusión en una línea. */
export function fraseEstado(pendientes: readonly Pendiente[]): string {
  // B5: si algo no se pudo comprobar, nunca «Todo en orden».
  if (pendientes.some(p => p.id === ID_SIN_COMPROBAR)) return 'No se pudo comprobar todo — revisá Caja.'
  const malos = pendientes.filter(p => p.tono === 'malo').length
  // E5: el número es el de la lista (y el de «Ver todo (N)»); lo rojo se dice aparte.
  if (malos > 0 && malos < pendientes.length) return `Hay ${pendientes.length} pendientes para hoy, ${malos} en rojo.`
  if (malos > 0) return malos === 1 ? 'Hay una cosa para resolver hoy.' : `Hay ${malos} cosas para resolver hoy.`
  if (pendientes.length > 0) return pendientes.length === 1 ? 'Queda un pendiente para hoy.' : `Quedan ${pendientes.length} pendientes para hoy.`
  return 'Todo en orden.'
}

/** Las filas de abajo del Inicio, ya leídas: cuántas tienen contenido, cuántas en rojo y si alguna no se pudo leer. */
export interface FilasInicio { temas: number; rojas: number; fallo: boolean }

/** E5: la frase del Inicio entero. Las filas están cerradas: «Todo en orden.» solo si además todas dicen «nada», y lo que haya
 *  en rojo abajo se dice siempre. */
export function fraseInicio(pendientes: readonly Pendiente[], f: FilasInicio): string {
  const temas = (n: number) => `${n} ${n === 1 ? 'tema' : 'temas'}`
  if (pendientes.length > 0) {
    const frase = fraseEstado(pendientes)
    if (f.rojas === 0) return frase
    if (pendientes.some(p => p.id === ID_SIN_COMPROBAR)) return 'No se pudo comprobar todo: revisá Caja y lo rojo de abajo.'
    return `${frase.slice(0, -1)} (+${f.rojas} ${frase.includes('en rojo') ? '' : 'en rojo '}abajo).`
  }
  if (f.fallo) return f.rojas > 0 ? `No se pudo comprobar todo. Abajo hay ${temas(f.rojas)} en rojo.` : 'No se pudo comprobar todo — mirá los avisos de abajo.'
  if (f.rojas > 0) return `Hay ${temas(f.temas)} para ver abajo, ${f.rojas} en rojo.`
  if (f.temas > 0) return `Sin pendientes urgentes. Hay ${temas(f.temas)} para ver abajo.`
  return fraseEstado(pendientes)
}
