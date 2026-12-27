// Recetario PR 12 (mig 326) · «Comida del personal y cortesías»: lo que se sirvió sin cobrarse. Puro, sin red ni DOM.
//   · Se anota por plato y cuánto, nunca quién comió. La tablet no recibe ni un colón: los parsers copian solo lo permitido.
//   · El PoS y la app se cuentan una sola vez (lo hace la base). Acá se pregunta antes de anotar algo que ya está a la vista.
import { coincide, nombreUnidad, numeroTexto, type Area } from './conteoLogica'

/** Un monto de la 326. `alMenos`: algo de lo que tendría que sumar no se sabe. `crc` null: no se sabe nada (RC-5: nunca un ₡ 0 por eso). */
export interface Monto { crc: number | null; alMenos: boolean }
/** Si la base no dice que está completo, no lo está; y un cero (o algo que se vería como cero) de algo incompleto no es un cero. */
export function parsearMonto(x: unknown): Monto {
  const y = o(x); const crc = n(y.crc); const alMenos = crc === null || y.al_menos !== false
  return { crc: crc !== null && alMenos && Math.round(crc) === 0 ? null : crc, alMenos }
}
export const textoMonto = (m: Monto, colones: (n: number | null) => string): string => (m.crc === null ? '—' : `${m.alMenos ? 'al menos ' : ''}${colones(m.crc)}`)

export type Motivo = 'personal' | 'cortesia'
export type PorQue = 'invitacion' | 'error' | 'degustacion' | 'otro'
export const TEXTO_POR_QUE: Readonly<Record<PorQue, string>> = { invitacion: 'Invitación de la casa', error: 'Un error o una demora', degustacion: 'Degustación', otro: 'Otro…' }
export type Turno = 'mediodia' | 'noche'
export const TEXTO_TURNO: Readonly<Record<Turno, string>> = { mediodia: 'mediodía', noche: 'noche' }
export const NOTA_MAX = 80
export const NOMBRE_MAX = 60

/** «Hoy no hubo comida»: se anota como una más, sin plato ni cantidad. */
export const NO_HUBO: Cosa = { receta: null, producto: null, nombre: 'no hubo comida del personal', unidad: 'nada' }
/** Qué se sirvió: una ficha (en porciones) o un producto (en su unidad de conteo). */
export interface Cosa { receta: string | null; producto: string | null; nombre: string; unidad: string }
export interface Anotada extends Cosa { id: string; motivo: Motivo; cantidad: number; porQue: PorQue | null; nota: string | null; delPos: boolean; dia: string; turno: Turno; momento: string; anulada: boolean; /** Otra tablet (o gerencia) anotó lo mismo en ese turno. */ repetida?: boolean }
export interface Ultima extends Cosa { cantidad: number; dia: string; turno: Turno }
export interface DelPos { nombre: string; receta: string | null; cantidad: number; momento: string }
/** Una cortesía que el PoS marcó con un código genérico: no dice qué fue. `antes`: la ficha que se contestó la última vez para ese código. */
export interface SinDetalle { factura: string; codigo: string; nombre: string; cantidad: number; dia: string; antes: string | null }
export interface DatosFuera {
  hoy: string; turno: Turno; /** Hora de la base menos la del aparato, en ms. */ desfase: number
  jefes: { id: string; nombre: string }[]; jefe: string | null
  /** null = falta elegir qué jefe es: la base todavía no mandó las fichas. */
  listas: { comidas: Cosa[]; platos: Cosa[]; productos: Cosa[]; ultima: Ultima | null; anotado: Anotada[]; pos: DelPos[]; sinDetalle: SinDetalle[]; /** «Hoy no hubo comida», del día `hoy`: su id. */ sinComida?: string | null } | null
}

const o = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {})
const a = (x: unknown): unknown[] => (Array.isArray(x) ? x : [])
const s = (x: unknown): string => (typeof x === 'string' ? x : '')
const n = (x: unknown): number | null => { const v = typeof x === 'number' ? x : x == null || x === '' ? NaN : Number(x); return Number.isFinite(v) ? v : null }
const turno = (x: unknown): Turno => (x === 'noche' ? 'noche' : 'mediodia')
const ficha = (x: unknown): Cosa => ({ receta: s(o(x).id), producto: null, nombre: s(o(x).nombre), unidad: 'porcion' })
const cosa = (r: Record<string, unknown>): Cosa => ({ receta: s(r.receta_id) || null, producto: s(r.producto_id) || null, nombre: s(r.nombre), unidad: s(r.unidad) || 'porcion' })

/** `ahora`: el reloj del aparato al recibir la respuesta. */
export function parsearFuera(x: unknown, ahora = Date.now()): DatosFuera {
  const r = o(x); const base = Date.parse(s(r.ahora)); const u = o(r.ultima)
  return {
    hoy: s(r.hoy), turno: turno(r.turno), desfase: Number.isFinite(base) ? base - ahora : 0,
    jefes: a(r.jefes).map(y => ({ id: s(o(y).id), nombre: s(o(y).nombre) })).filter(y => y.id), jefe: s(r.jefe) || null,
    listas: !Array.isArray(r.platos) ? null : {
      comidas: a(r.comidas).map(ficha).filter(y => y.receta), platos: a(r.platos).map(ficha).filter(y => y.receta),
      productos: a(r.productos).map(y => ({ receta: null, producto: s(o(y).id), nombre: s(o(y).nombre), unidad: s(o(y).unidad) })).filter(y => y.producto && y.unidad),
      ultima: r.ultima && n(u.cantidad) !== null ? { ...cosa(u), cantidad: n(u.cantidad)!, dia: s(u.dia), turno: turno(u.turno) } : null,
      anotado: a(r.anotado).flatMap(y => { const f = o(y); const c = n(f.cantidad)
        return s(f.id) && c !== null ? [{ ...cosa(f), id: s(f.id), motivo: f.motivo === 'cortesia' ? 'cortesia' as const : 'personal' as const, cantidad: c, porQue: s(f.por_que) in TEXTO_POR_QUE ? f.por_que as PorQue : null, nota: s(f.nota) || null,
          delPos: f.del_pos === true, dia: s(f.dia), turno: turno(f.turno), momento: s(f.momento), anulada: f.anulada === true, repetida: f.repetida === true }] : [] }),
      pos: a(r.pos).map(y => { const f = o(y); return { nombre: s(f.nombre), receta: s(f.receta_id) || null, cantidad: n(f.cantidad) ?? 0, momento: s(f.momento) } }),
      sinDetalle: a(r.sin_detalle).map(y => { const f = o(y); return { factura: s(f.factura), codigo: s(f.codigo), nombre: s(f.nombre), cantidad: n(f.cantidad) ?? 1, dia: s(f.dia), antes: s(f.antes) || null } }).filter(y => y.factura && y.codigo),
      sinComida: s(r.sin_comida) || null,
    },
  }
}

// ── El día y el turno, como los cuenta la base (326): hasta las 5 de la mañana es la noche anterior; el primer turno cierra a las 4 de la tarde ──
export function diaYTurno(ms: number): { dia: string; turno: Turno } {
  const d = new Date(ms - 11 * 3_600_000)      // UTC − 6 de Costa Rica − 5 de la madrugada
  return { dia: d.toISOString().slice(0, 10), turno: d.getUTCHours() < 11 ? 'mediodia' : 'noche' }
}
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']; const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
/** «lun 28-dic». */
export function diaCorto(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`)
  return Number.isNaN(d.getTime()) ? iso : `${DIAS[d.getUTCDay()]} ${d.getUTCDate()}-${MESES[d.getUTCMonth()]}`
}
export const menosDias = (iso: string, d: number) => new Date(Date.parse(`${iso}T12:00:00Z`) - d * 86_400_000).toISOString().slice(0, 10)

// ── Cómo se dice ──
/** «14 porciones» · «1 porción» · «3 ud» · «800 g». */
export function cuanto(x: number, unidad: string): string {
  if (unidad === 'porcion') return `${numeroTexto(x)} ${x === 1 ? 'porción' : 'porciones'}`
  return `${numeroTexto(x)} ${unidad === 'g' ? 'g' : nombreUnidad(unidad, x)}`
}
export const queEs = (m: Motivo, porQue: PorQue | null, nota: string | null, delPos = false): string =>
  m === 'personal' ? 'comida del personal' : delPos ? 'cortesía del PoS' : porQue === 'otro' && nota ? `cortesía: ${nota}` : porQue && porQue !== 'otro' ? `cortesía: ${TEXTO_POR_QUE[porQue].toLowerCase()}` : 'cortesía'

// ── «Igual que ayer» ──
const antes = (x: { dia: string; turno: Turno }, y: { dia: string; turno: Turno }) => x.dia < y.dia || (x.dia === y.dia && x.turno < y.turno)
/** La última comida del personal de un turno anterior a `ahora`: la que mandó la base o una más nueva que está en este aparato (sin señal). */
export function ultimaDe(d: DatosFuera, propias: readonly Anotada[], ahora: { dia: string; turno: Turno }): Ultima | null {
  if (!d.listas) return null
  const cand: Ultima[] = [...propias, ...d.listas.anotado].filter(x => x.motivo === 'personal' && !x.anulada && antes(x, ahora))
  if (d.listas.ultima && antes(d.listas.ultima, ahora)) cand.push(d.listas.ultima)
  return cand.sort((x, y) => (antes(y, x) ? -1 : antes(x, y) ? 1 : 0) || Number(!!y.receta) - Number(!!x.receta) || y.cantidad - x.cantidad)[0] ?? null
}
export const textoIgual = (u: Ultima, ahora: { dia: string }): string =>
  u.dia === ahora.dia ? 'Igual que al mediodía' : u.dia === menosDias(ahora.dia, 1) ? 'Igual que ayer' : `Igual que el ${diaCorto(u.dia)}`

// ── Lo que se pregunta antes de anotar ──
export type Pregunta = { que: 'pos'; cantidad: number } | { que: 'repetida'; cantidad: number } | { que: 'raro' }
/** Más que esto en una sola anotación es raro. Provisorio. */
const TOPE = { personal: 60, cortesia: 12, g: 20_000 }
export function preguntaDe(x: { cosa: Cosa; cantidad: number; motivo: Motivo; detalle: boolean }, anotado: readonly Anotada[], pos: readonly DelPos[], ahora: { dia: string; turno: Turno }, ya: ReadonlySet<Pregunta['que']>): Pregunta | null {
  if (x.detalle) return null      // la cantidad y el día los pone el PoS
  if (x.cantidad > (x.cosa.unidad === 'g' ? TOPE.g : TOPE[x.motivo]) && !ya.has('raro')) return { que: 'raro' }
  const delPos = x.cosa.receta ? pos.filter(p => p.receta === x.cosa.receta).reduce((t, p) => t + p.cantidad, 0) : 0
  if (delPos > 0 && !ya.has('pos')) return { que: 'pos', cantidad: delPos }
  const igual = anotado.filter(y => !y.anulada && !y.delPos && y.motivo === x.motivo && y.dia === ahora.dia && y.turno === ahora.turno && y.receta === x.cosa.receta && y.producto === x.cosa.producto)
  return igual.length > 0 && !ya.has('repetida') ? { que: 'repetida', cantidad: igual.reduce((t, y) => t + y.cantidad, 0) } : null
}
export function textoPregunta(p: Pregunta, c: Cosa, cantidad: number, motivo: Motivo): string {
  if (p.que === 'raro') return `¿Seguro que son ${cuanto(cantidad, c.unidad)}?`
  if (p.que === 'pos') return `El PoS ya marcó hoy ${cuanto(p.cantidad, 'porcion')} de «${c.nombre}» sin cobrar. ¿Esto es aparte?`
  return `En este turno ya se anotó ${motivo === 'personal' ? 'para el personal' : 'como cortesía'}: ${cuanto(p.cantidad, c.unidad)} de «${c.nombre}». ¿Es otra vez?`
}
export const buscar = (xs: readonly Cosa[], texto: string, max = 40): Cosa[] => (texto.trim() ? xs.filter(x => coincide(x.nombre, texto)) : [...xs]).slice(0, max)
export const claveCosa = (c: Cosa) => c.receta ?? c.producto ?? ''

// ── Gerencia: los tres renglones con su costo (inv_fuera_venta_costo) ──
export type Renglon = 'personal' | 'cortesia_comida' | 'cortesia_bebida'
export const RENGLONES: readonly { id: Renglon; nombre: string; va: string }[] = [
  { id: 'personal', nombre: 'Comida del personal', va: 'costo de empleado' }, { id: 'cortesia_comida', nombre: 'Cortesías · comida', va: 'cortesías, comida' }, { id: 'cortesia_bebida', nombre: 'Cortesías · bebida', va: 'cortesías, bebida' }]
export interface FilaCosto extends Monto {
  id: string | null; fuente: 'pos' | 'pos_sin_ficha' | 'ligada' | 'generica' | 'detalle' | 'app'; /** De una factura entera que no se cobró: su número. */ sinCobro: string | null; renglon: Renglon | null; dia: string; turno: Turno | null; momento: string
  nombre: string; nombrePos: string | null; cantidad: number; unidad: string; estado: 'completo' | 'al_menos' | 'sin_costo' | 'sin_detalle'
  faltan: { tipo: string; nombre: string | null }[]; porQue: PorQue | null; nota: string | null; area: Area | null; quien: string | null; aparato: string | null; /** Por el PoS y por la app. */ repetido: boolean; /** Desde dos aparatos. */ repetidoApp: boolean; tarde: boolean; sePuede: boolean
}
/** Un código de cortesía del PoS, y la ficha a la que está ligado desde un día (null = sin ligar: no dice qué se regaló). `cantidad`: las sin detalle del mes. */
export interface CodigoCortesia { codigo: string; nombre: string; cantidad: number; ficha: string | null; desde: string | null; noGasta: boolean; publicada: boolean }
export interface Anulada { id: string; motivo: Motivo; dia: string; nombre: string; cantidad: number; unidad: string; quien: string | null; anulo: string | null; en: string }
export interface CostoFuera {
  renglones: Record<Renglon, Monto & { anotaciones: number; sinCosto: number }>
  sinCosto: number; sinDetalle: number; empezo: string | null; diasSinPersonal: string[]; /** Días con venta ya terminados, y en cuántos Cocina anotó la comida o dijo que no hubo. */ dias: { conVenta: number; anotados: number; antes: number }
  sinComida: { id: string; dia: string }[]; facturasSinCobrar: number; codigos: CodigoCortesia[]; filas: FilaCosto[]; anuladas: Anulada[]
}
const FUENTES = ['pos', 'pos_sin_ficha', 'ligada', 'generica', 'detalle', 'app']; const ESTADOS = ['completo', 'al_menos', 'sin_costo', 'sin_detalle']
const esArea = (x: unknown): Area | null => (x === 'barra' || x === 'cocina' ? x : null)
export function parsearCosto(x: unknown): CostoFuera {
  const r = o(x); const re = o(r.renglones)
  return {
    renglones: Object.fromEntries(RENGLONES.map(({ id }) => { const y = o(re[id]); return [id, { ...parsearMonto(y), anotaciones: n(y.anotaciones) ?? 0, sinCosto: n(y.sin_costo) ?? 0 }] })) as CostoFuera['renglones'],
    sinCosto: n(r.sin_costo) ?? 0, sinDetalle: n(r.sin_detalle) ?? 0, empezo: s(r.empezo) || null, diasSinPersonal: a(r.dias_sin_personal).map(s).filter(Boolean),
    dias: { conVenta: n(r.dias_con_venta) ?? 0, anotados: n(r.dias_anotados) ?? 0, antes: n(r.dias_antes) ?? 0 }, facturasSinCobrar: n(r.facturas_sin_cobrar) ?? 0,
    sinComida: a(r.dias_sin_comida).map(y => ({ id: s(o(y).id), dia: s(o(y).dia) })).filter(y => y.id && y.dia),
    codigos: a(r.codigos).map(y => { const f = o(y); return { codigo: s(f.codigo), nombre: s(f.nombre), cantidad: n(f.cantidad) ?? 0, ficha: s(f.ficha) || null, desde: s(f.desde) || null, noGasta: f.no_gasta === true, publicada: f.publicada === true } }).filter(y => y.codigo),
    filas: a(r.filas).map((y): FilaCosto => { const f = o(y)
      return { id: s(f.id) || null, fuente: (FUENTES.includes(s(f.fuente)) ? f.fuente : 'app') as FilaCosto['fuente'], sinCobro: f.sin_cobro === true ? s(f.factura) || '?' : null, renglon: RENGLONES.find(q => q.id === f.renglon)?.id ?? null, dia: s(f.dia), turno: f.turno ? turno(f.turno) : null, momento: s(f.momento),
        nombre: s(f.nombre), nombrePos: s(f.nombre_pos) || null, cantidad: n(f.cantidad) ?? 0, unidad: s(f.unidad), ...parsearMonto(f), estado: (ESTADOS.includes(s(f.estado)) ? f.estado : 'sin_costo') as FilaCosto['estado'],
        faltan: a(f.faltan).map(q => ({ tipo: s(o(q).tipo), nombre: s(o(q).nombre) || null })), porQue: s(f.por_que) in TEXTO_POR_QUE ? f.por_que as PorQue : null, nota: s(f.nota) || null, area: esArea(f.area),
        quien: s(f.quien) || null, aparato: s(f.aparato) || null, repetido: f.repetido === true, repetidoApp: f.repetido_app === true, tarde: f.tarde === true, sePuede: f.se_puede === true } }),
    anuladas: a(r.anuladas).map(y => { const f = o(y); return { id: s(f.id), motivo: f.motivo === 'cortesia' ? 'cortesia' as const : 'personal' as const, dia: s(f.dia), nombre: s(f.nombre), cantidad: n(f.cantidad) ?? 0, unidad: s(f.unidad), quien: s(f.quien) || null, anulo: s(f.anulo) || null, en: s(f.anulada_en) } }),
  }
}
const FALTA: Readonly<Record<string, string>> = {
  codigo_sin_ficha: 'ese código del PoS no está ligado a una ficha', cambio_unidad: 'el producto se cuenta ahora en otra unidad', producto_sin_costo: 'el producto no tiene costo', sin_publicar: 'la ficha no está publicada',
  sin_porciones: 'la ficha no dice cuántas porciones rinde', ingrediente_sin_producto: 'falta ligar un ingrediente', ingrediente_sin_costo: 'falta el costo de un ingrediente', nada_se_costea: 'la ficha no dice cuánto lleva',
}
/** Por qué una fila no tiene todo su costo: el primer motivo, y cuántos más. */
export function textoFalta(f: Pick<FilaCosto, 'faltan'>): string {
  const x = f.faltan[0]
  if (!x) return 'falta un dato de la ficha'
  const t = FALTA[x.tipo] ?? 'falta un dato de la ficha'
  return `${t}${x.nombre && x.tipo.startsWith('ingrediente') ? `: ${x.nombre}` : ''}${f.faltan.length > 1 ? ` (y ${f.faltan.length - 1} más)` : ''}`
}
export const deDonde = (f: Pick<FilaCosto, 'fuente' | 'nombrePos' | 'quien' | 'aparato'>): string =>
  f.fuente === 'app' ? `anotó ${f.quien ?? '?'}${f.aparato ? ` desde ${f.aparato}` : ''}` : f.fuente === 'detalle' ? `el PoS la marcó «${f.nombrePos ?? 'cortesía'}»; dijo qué fue ${f.quien ?? '?'}` : f.fuente === 'ligada' ? `el PoS la marcó «${f.nombrePos ?? 'cortesía'}», ligada a esta ficha` : 'la marcó el PoS'
/** «Anotada en 6 de 7 días», y por qué faltan los otros. null = todavía no terminó ningún día con venta. */
export function textoDias(c: Pick<CostoFuera, 'dias' | 'empezo'>): { titulo: string; porQue: string | null } | null {
  const { conVenta, anotados, antes: previos } = c.dias; const faltan = conVenta - anotados; const despues = faltan - previos
  if (conVenta === 0) return null
  const dias = (x: number) => (x === 1 ? '1 día' : `${x} días`)
  const p = !c.empezo ? null : [previos > 0 && `${dias(previos)} de antes de empezar a anotar (${diaCorto(c.empezo)})`, despues > 0 && `${dias(despues)} sin anotar`].filter(Boolean)
  return { titulo: `Comida del personal: ${anotados} de ${conVenta} ${conVenta === 1 ? 'día anotado' : 'días anotados'}.`, porQue: faltan <= 0 ? null : p ? `Por eso dice «al menos»: ${faltan === 1 ? 'falta' : 'faltan'} ${p.join(' y ')}.` : 'Todavía no se anotó ninguna: está dentro de la diferencia.' }
}
/** Los últimos meses, para elegir: de hoy para atrás. `hasta` no entra. */
export function meses(hoy: string, cuantos = 6): { id: string; nombre: string; desde: string; hasta: string }[] {
  const [y, m] = hoy.split('-').map(Number)
  return Array.from({ length: cuantos }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - i, 1)); const f = new Date(Date.UTC(y, m - i, 1)).toISOString().slice(0, 10); const manana = menosDias(hoy, -1)
    return { id: d.toISOString().slice(0, 7), nombre: d.toLocaleDateString('es-CR', { month: 'long', year: 'numeric', timeZone: 'UTC' }), desde: d.toISOString().slice(0, 10), hasta: f < manana ? f : manana }
  })
}
