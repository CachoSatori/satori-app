// «Para hacer hoy» del Inicio (rediseño B4) — SOLO LECTURA y sin cálculos de plata.
//
// Reúne en una lista las mismas señales que antes iban como estado debajo de las tarjetas del Inicio
// (turnos abiertos hace mucho, movimientos por revisar, stock, lunes de revisión…), más los días sin
// cierre de `diasSinCierre` (la misma alerta que ve Caja). Cada pendiente lleva al módulo donde se
// resuelve, y solo sale si el rol ve ese módulo en su grilla.
// 15-nov (validación del dueño): donde el módulo tiene una vista concreta para lo que se avisa, el link abre esa
// vista directo (`?vista=…`). El parámetro nunca da permisos: cada módulo lo ignora si el rol no ve esa pestaña.

import { RUTA_SUELTAS } from '../fe/sueltas'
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
  /** Segunda línea, más chica. */
  detalle?: string
  /** Texto corto de la píldora de estado. */
  estado:  string
  tono:    Tono
  /** Un pedido copiado que falta confirmar: el Inicio pone «Sí, lo mandé» y «No, volver a pedir» debajo. */
  confirmar?: { local: string; proveedor: string }
}

/**
 * Las lecturas de las que salen los pendientes (B5). Si una falla, su pendiente no se puede calcular:
 * se marca «sin comprobar» y el Inicio nunca dice «Todo en orden».
 */
export type Senal = 'caja' | 'movimientos' | 'cierres' | 'propinas' | 'inventario' | 'procedimientos'
  // Mig 307: conteos sin cerrar por el jefe del área.
  | 'conteo'
  // Las de los 3 números del día: no generan pendientes, pero si fallan tampoco hay «Todo en orden».
  | 'venta' | 'meta' | 'propinasDia' | 'cajaDia'

/** Módulo de cada lectura: la falla solo cuenta si el rol ve ese módulo. */
const MODULO_DE_SENAL: Record<Senal, string> = {
  caja: 'cash', movimientos: 'cash', cierres: 'cash',
  propinas: 'tips', inventario: 'inventario', conteo: 'inventario', procedimientos: 'sops',
  venta: 'dashboard', meta: 'dashboard', propinasDia: 'tips', cajaDia: 'cash',
}

/** Todas las lecturas, para cuando no se pudo cargar nada. */
export const TODAS_LAS_SENALES = Object.keys(MODULO_DE_SENAL) as Senal[]

/** Id del pendiente que avisa que algo no se pudo comprobar. */
export const ID_SIN_COMPROBAR = 'sin-comprobar'

/** Un aviso del cierre del conteo. `area` y `local` ya vienen con su nombre. */
export interface ConteoPendiente { clave: string; area: string; local: string; fecha: string; que: 'sin_cerrar' | 'correo'; reabierto: boolean }
/** Inventario → «🗂 Ver conteos». */
export const RUTA_VER_CONTEOS = '/inventario?vista=dashboard'

/** Proveedores → «Qué pedir hoy», en ese local. */
export const rutaPedir = (local?: string | null, proveedor?: string): string =>
  (local ? `/proveedores?${new URLSearchParams({ local, ...(proveedor ? { pedir: proveedor } : {}) }).toString()}` : '/proveedores')
export const ID_PEDIR_SIN_COMPROBAR = 'pedir-sin-comprobar'
/** A quién toca pedirle hoy en un local (310). `faltan`: sus nombres · `copiados`: copiados en este aparato, sin confirmar que se
 *  mandaron (`hora`, ya escrita): siguen en la lista · `mandados`: los que una persona dio por mandados acá. */
export interface PedidosPendientes {
  local: string; nombreLocal: string | null; faltan: readonly string[]; copiados: readonly { id: string; nombre: string; hora: string }[]; mandados: number
}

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
  /** 307: áreas que el jefe no cerró (desde la noche del día del conteo) y cierres cuyo correo no salió. */
  conteos?:       readonly ConteoPendiente[]
  /** «Qué pedir» de hoy, por local; 'fallo' = no se pudo leer (se dice: nunca «no hay que pedir»). Solo viene si el rol lo ve. */
  pedidos?:       readonly PedidosPendientes[] | 'fallo' | null
  /** Señales cuya lectura falló (B5): no se calculan y se avisa «sin comprobar». */
  sinComprobar?:  readonly Senal[]
  /** Facturas electrónicas sueltas en rojo. «sinPago» (mig 308): las de proveedores que se pagan sin factura física, que no
   *  se cuentan desde la emisión sino desde que venció su espera. Solo viene si el rol las ve. */
  sueltasViejas?: { viejas: number; sinPago?: number; total: string; detalle: string } | null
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

/** El renglón de las facturas sueltas en rojo. «De más de 7 días» solo vale para las que se cuentan desde la emisión; con
 *  alguna de un proveedor que se paga sin factura física (su plazo es la espera elegida + 7), se dice cuántas y por qué. */
export function textoSueltasViejas(v: { viejas: number; sinPago?: number; total: string; detalle: string }): { detalle: string; estado: string } {
  const detalle = `${v.total} en total: ${v.detalle}`
  const sinPago = v.sinPago ?? 0
  if (sinPago <= 0) return { detalle, estado: `${v.viejas} de más de 7 días` }
  const normales = v.viejas - sinPago
  const partes = [normales > 0 ? `${normales} de más de 7 días` : '', `${sinPago} sin pago con su espera vencida hace más de 7 días`]
  return { detalle: `${detalle}. En rojo: ${partes.filter(Boolean).join(' y ')}`, estado: v.viejas === 1 ? '1 atrasada' : `${v.viejas} atrasadas` }
}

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

  // ── Facturas sueltas viejas: lo que nadie resolvió (28-dic) ──
  // Solo al dueño: resolverlas está a cargo de otro. Quién lo lee lo decide comprasInicio.ts, no la grilla: por eso no pasa por `add`.
  if (s.sueltasViejas) {
    out.push({ id: 'sueltas-viejas', modulo: 'inventario', path: RUTA_SUELTAS, tono: 'malo',
      texto: 'Revisar las facturas sueltas', ...textoSueltasViejas(s.sueltasViejas) })
  }

  // ── Conteo: el jefe del área no cerró, o cerró y el correo al contador no salió (mig 307) ──
  if (ok('conteo')) for (const c of s.conteos ?? []) {
    add({ id: `conteo-${c.que}-${c.clave}`, modulo: 'inventario', path: RUTA_VER_CONTEOS, tono: 'malo',
      texto: c.que === 'correo' ? `El correo del conteo de ${c.area} no le llegó al contador: reenvialo` : c.reabierto ? `${c.area} no volvió a cerrar el conteo que se reabrió` : `${c.area} no cerró el conteo`,
      detalle: `${c.local}, conteo del ${c.fecha}`, estado: c.que === 'correo' ? 'correo sin enviar' : 'sin cerrar' })
  }

  // ── Qué pedir hoy (310) ──
  if (s.pedidos === 'fallo') {
    add({ id: ID_PEDIR_SIN_COMPROBAR, modulo: 'proveedores', path: rutaPedir(), tono: 'pendiente',
      texto: 'Ver a quién toca pedirle hoy: no se pudo leer', estado: 'sin comprobar' })
  } else for (const p of s.pedidos ?? []) {
    for (const c of p.copiados) {
      add({ id: `copiado-${p.local}-${c.id}`, modulo: 'proveedores', path: rutaPedir(p.local, c.id), tono: 'pendiente',
        texto: `Pedido de ${c.nombre}: copiado a las ${c.hora} · ¿lo mandaste?`, detalle: [p.nombreLocal, 'Se ve solo en este teléfono'].filter(Boolean).join(' · '),
        estado: 'sin confirmar', confirmar: { local: p.local, proveedor: c.id } })
    }
    const n = p.faltan.length
    if (n === 0) continue
    const nombres = n <= 3 ? p.faltan.join(', ') : `${p.faltan.slice(0, 2).join(', ')} y ${n - 2} más`
    add({ id: `pedir-${p.local}`, modulo: 'proveedores', path: rutaPedir(p.local), tono: 'pendiente',
      texto: `Pedir a ${plural(n, 'proveedor', 'proveedores')}`,
      detalle: [p.nombreLocal, nombres, p.mandados > 0 ? plural(p.mandados, 'dado por mandado en este teléfono', 'dados por mandados en este teléfono') : ''].filter(Boolean).join(' · '), estado: 'Hoy' })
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

/** La frase de arriba del Inicio: la conclusión en una línea. El número es el de la lista, siempre. */
export function fraseEstado(pendientes: readonly Pendiente[]): string {
  const n = pendientes.length
  // B5: si algo no se pudo comprobar, nunca «Todo en orden».
  const sinPedir = pendientes.some(p => p.id === ID_PEDIR_SIN_COMPROBAR)
  const sinComprobar = sinPedir || pendientes.some(p => p.id === ID_SIN_COMPROBAR)
  if (sinComprobar && n === 1) return sinPedir ? 'No se pudo comprobar a quién toca pedirle hoy.' : 'No se pudo comprobar todo — revisá Caja.'
  if (n === 0) return 'Todo en orden.'
  return `${n === 1 ? 'Hay una cosa' : `Hay ${n} cosas`} para resolver hoy${sinComprobar ? ' y algo sin comprobar' : ''}.`
}

/** Las filas de abajo del Inicio, ya leídas. Son solo para ver: lo de hoy va en la lista y no se repite abajo. */
export interface FilasInicio {
  /** Lo que tiene cada fila con contenido, en cosas: «17 cosas en compras, stock y recetas», «2 cambios en proveedores». */
  abajo: readonly string[]
  /** Alguna no se pudo leer. */
  fallo: boolean
  /** Lo de hoy ya se leyó y solo falta la fila de compras. */
  faltaCompras?: boolean
  /** El rol no puede leer si las facturas están entrando (el encargado, 199): no se le afirma que está todo. */
  soloLoQueLlego?: boolean
  /** El Inicio leyó solo lo que está a cargo de la persona: no dice «Todo en orden», dice «Nada tuyo pendiente». */
  soloLoSuyo?: boolean
  /** Hay facturas sin foto ni pago de más de 7 días a su cargo: nunca «Nada urgente». null = falta leerlas. */
  vencidas?: boolean | null
}
const enLista = (xs: readonly string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}` : xs.join(''))
export const NADA_TUYO = 'Nada tuyo pendiente'
export const SOLO_LO_SUYO = 'Lo de otros no se leyó acá.'
export const SIN_PENDIENTES_LLEGADO = 'Sin pendientes de lo que ya llegó'

/** Lo que se dice cuando no queda nada, sin prometer sobre lo que no se leyó. */
export const tituloEnOrden = (f: FilasInicio): string => (f.soloLoQueLlego ? SIN_PENDIENTES_LLEGADO : f.soloLoSuyo ? NADA_TUYO : 'Todo en orden')

/** E5: la frase del Inicio entero, en dos partes: lo de hoy y, aparte, lo de abajo (llega después y tiene su propio renglón).
 *  El «no queda nada» sale solo si además todas las filas dicen «nada». */
export function partesFrase(pendientes: readonly Pendiente[], f: FilasInicio): { hoy: string; abajo: string } {
  const abajo = f.abajo.length > 0 ? `Abajo: ${enLista(f.abajo)}.` : ''
  if (pendientes.length > 0) {
    const frase = fraseEstado(pendientes)
    return { hoy: f.fallo && !pendientes.some(p => p.id === ID_SIN_COMPROBAR || p.id === ID_PEDIR_SIN_COMPROBAR) ? `${frase.slice(0, -1)} y algo sin comprobar.` : frase, abajo }
  }
  if (f.vencidas) return { hoy: `Hay facturas sin foto ni pago hace más de 7 días${f.fallo ? ', y algo sin comprobar' : ''}.`, abajo }
  if (f.fallo) return { hoy: 'No se pudo comprobar todo — mirá los avisos de abajo.', abajo: '' }
  if (f.faltaCompras && f.vencidas === null) return { hoy: 'Revisando el día…', abajo: 'Falta leer compras, stock y recetas.' }
  if (f.faltaCompras) return { hoy: 'Nada urgente hoy.', abajo: 'Falta leer compras, stock y recetas.' }
  if (abajo) return { hoy: 'Nada urgente hoy.', abajo }
  return { hoy: `${tituloEnOrden(f)}.`, abajo: f.soloLoSuyo ? SOLO_LO_SUYO : '' }
}
export const fraseInicio = (pendientes: readonly Pendiente[], f: FilasInicio): string => Object.values(partesFrase(pendientes, f)).filter(Boolean).join(' ')
