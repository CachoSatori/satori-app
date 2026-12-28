// Horarios · cuentas y reglas, PURO (sin red ni reloj). La base vuelve a controlar todo (mig 324): acá es para que se vea al
// momento, también sin señal. Las mismas reglas de `_hor_cuentas`: refuerzo + mañana de la misma área el mismo día = un turno;
// on call y prueba no cuentan; se miran los demás locales.
import { sumarDias } from '../ventas/periodos'
import { tramoDe } from '../ventas/temporadas'
import type { Vaciado, Area, Cambio, Limites, Op, Persona, Puesto, ResultadoOp, Temporada, TipoTurno, Turno, TurnoFuera, Vista } from './tipos'

export { sumarDias }
export const LIMITES_BASE: Limites = { max_turnos: 6, max_dobles: 1 }
export const NOMBRE_TEMPORADA: Record<Temporada, string> = { alta: 'Alta', media: 'Media', baja: 'Baja' }
export const TEMPORADAS: readonly Temporada[] = ['alta', 'media', 'baja']
export const NOMBRE_TIPO: Record<TipoTurno, string> = { normal: 'Turno', refuerzo: 'Refuerzo', on_call: 'On call', prueba: 'Prueba' }

/** La temporada del LUNES manda (15-dic a 30-abr alta, jun–ago media, el resto baja): la misma tabla de Ventas. */
export function temporadaDe(lunes: string): Temporada {
  const id = tramoDe(lunes).id
  return id === 'alta' ? 'alta' : id === 'media' ? 'media' : 'baja'
}

// ── Fechas y horas ──
const DIAS = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom']
const LETRAS = ['L', 'M', 'X', 'J', 'V', 'S', 'D']
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const numDia = (dia: string) => Date.UTC(+dia.slice(0, 4), +dia.slice(5, 7) - 1, +dia.slice(8, 10)) / 86_400_000
/** 0 = lunes … 6 = domingo. */
export const indiceDia = (dia: string) => (((numDia(dia) + 3) % 7) + 7) % 7
export const lunesDe = (dia: string) => sumarDias(dia, -indiceDia(dia))
export const diasDe = (lunes: string) => [0, 1, 2, 3, 4, 5, 6].map(i => sumarDias(lunes, i))
export const diaCorto = (dia: string) => `${DIAS[indiceDia(dia)]} ${+dia.slice(8, 10)}`
export const letraDia = (dia: string) => LETRAS[indiceDia(dia)]
export const mesCorto = (dia: string) => MESES[+dia.slice(5, 7) - 1]
/** «4–10 ene» o «28 dic–3 ene». */
export function rotuloSemana(lunes: string): string {
  const dom = sumarDias(lunes, 6)
  return mesCorto(lunes) === mesCorto(dom) ? `${+lunes.slice(8)}–${+dom.slice(8)} ${mesCorto(dom)}` : `${+lunes.slice(8)} ${mesCorto(lunes)}–${+dom.slice(8)} ${mesCorto(dom)}`
}
const hora = (h: string) => { const [a, b] = h.split(':'); return b === '00' ? String(+a) : `${+a}:${b}` }
export const horario = (t: { entrada: string; salida: string }) => `${hora(t.entrada)}–${hora(t.salida)}`
const min = (h: string) => +h.slice(0, 2) * 60 + +h.slice(3, 5)
export const esManana = (t: { entrada: string }) => min(t.entrada) < 15 * 60

type ConHoras = { dia: string; entrada: string; salida: string }
export const duracionMin = (t: { entrada: string; salida: string }) => (min(t.salida) - min(t.entrada) + 1440) % 1440 || 1440
const desde = (t: ConHoras) => numDia(t.dia) * 1440 + min(t.entrada)
const hasta = (t: ConHoras) => desde(t) + duracionMin(t)
export const sePisan = (a: ConHoras, b: ConHoras) => desde(a) < hasta(b) && desde(b) < hasta(a)

// ── Nombres cortos: el primer nombre; si se repite, con la inicial del apellido; si aun así se repite, completo ──
export function nombresCortos(personas: readonly { id: string; nombre: string }[]): Map<string, string> {
  const partes = personas.map(p => ({ id: p.id, p: p.nombre.trim().split(/\s+/) }))
  const uno = (x: string[]) => x[0] ?? ''
  const dos = (x: string[]) => (x[1] ? `${x[0]} ${x[1][0].toUpperCase()}.` : uno(x))
  const cuantos = (f: (x: string[]) => string) => {
    const m = new Map<string, number>()
    for (const { p } of partes) m.set(f(p).toLowerCase(), (m.get(f(p).toLowerCase()) ?? 0) + 1)
    return m
  }
  const c1 = cuantos(uno), c2 = cuantos(dos)
  return new Map(partes.map(({ id, p }) => [id,
    c1.get(uno(p).toLowerCase()) === 1 ? uno(p) : c2.get(dos(p).toLowerCase()) === 1 ? dos(p) : p.join(' ')]))
}

// ── Cuentas por persona ──
export interface Cuenta { turnos: number; dobles: number; minutos: number; seguidos: number }
type Contable = ConHoras & { tipo: TipoTurno; area: Area; otro_local: boolean }
const cuenta = (t: { tipo: TipoTurno }) => t.tipo === 'normal' || t.tipo === 'refuerzo'

function cuentaDe(lista: readonly Contable[], lunes: string): Cuenta {
  const domingo = sumarDias(lunes, 6)
  const validos = lista.filter(cuenta)
  const porDia = new Map<string, number>()
  let minutos = 0
  for (const t of validos) {
    if (t.dia < lunes || t.dia > domingo) continue
    minutos += duracionMin(t)
    const conManana = t.tipo === 'refuerzo' && validos.some(m => m !== t && m.tipo === 'normal' && m.dia === t.dia && m.area === t.area && m.otro_local === t.otro_local && esManana(m))
    porDia.set(t.dia, (porDia.get(t.dia) ?? 0) + (conManana ? 0 : 1))
  }
  // La racha más larga de días seguidos que toca esta semana (mira también la anterior)
  const dias = new Set(validos.map(t => t.dia))
  let seguidos = 0
  for (const d of diasDe(lunes)) {
    if (!dias.has(d)) continue
    let n = 1
    while (dias.has(sumarDias(d, -n))) n++
    seguidos = Math.max(seguidos, n)
  }
  const ns = [...porDia.values()]
  return { turnos: ns.reduce((a, b) => a + b, 0), dobles: ns.filter(n => n >= 2).length, minutos, seguidos }
}

function contables(emp: string, turnos: readonly Turno[], fuera: readonly TurnoFuera[], areas: Map<string, Area>): Contable[] {
  return [
    ...turnos.filter(t => t.empleado_id === emp).map(t => ({ ...t, area: areas.get(t.puesto_id) ?? 'salon' as Area, otro_local: false })),
    ...fuera.filter(t => t.empleado_id === emp),
  ]
}
const areasDe = (puestos: readonly Puesto[]) => new Map(puestos.map(p => [p.id, p.area]))

export function cuentas(v: Pick<Vista, 'turnos' | 'fuera' | 'puestos' | 'personas' | 'lunes'>): Map<string, Cuenta> {
  const areas = areasDe(v.puestos)
  return new Map(v.personas.map(p => [p.id, cuentaDe(contables(p.id, v.turnos, v.fuera ?? [], areas), v.lunes)]))
}

// ── Avisos ──
/** `empleado_id` vacío = no es de una persona (dotación). */
export interface AvisoRegla { empleado_id: string; regla: 'dotacion' | 'turnos' | 'dobles' | 'seguidos' | 'horas_dia' | 'descanso' | 'puesto'; texto: string; pideMotivo: boolean }

/** Los del dueño (turnos y dobles) piden motivo para publicar; los demás solo se muestran (reglas sin confirmar por el abogado). */
export function avisosDe(v: Vista): AvisoRegla[] {
  const lim = v.limites ?? LIMITES_BASE, cs = cuentas(v), areas = areasDe(v.puestos), out: AvisoRegla[] = []
  const nom = nombresCortos(v.personas), domingo = sumarDias(v.lunes, 6)
  for (const p of v.personas) {
    const c = cs.get(p.id)!
    if (!v.turnos.some(t => t.empleado_id === p.id)) continue
    const n = nom.get(p.id)!, poner = (regla: AvisoRegla['regla'], texto: string, pideMotivo = false) => out.push({ empleado_id: p.id, regla, texto: `${n}: ${texto}`, pideMotivo })
    if (c.turnos > lim.max_turnos) poner('turnos', `${c.turnos} turnos (máximo ${lim.max_turnos})`, true)
    if (c.dobles > lim.max_dobles) poner('dobles', `${c.dobles} dobles (máximo ${lim.max_dobles})`, true)
    if (c.seguidos >= 7) poner('seguidos', `${c.seguidos} días seguidos`)
    const suyos = contables(p.id, v.turnos, v.fuera ?? [], areas).filter(cuenta).sort((a, b) => desde(a) - desde(b))
    for (const d of diasDe(v.lunes)) {
      const m = suyos.filter(t => t.dia === d).reduce((a, t) => a + duracionMin(t), 0)
      if (m > 12 * 60) poner('horas_dia', `más de 12 h el ${diaCorto(d)}`)
    }
    for (let i = 1; i < suyos.length; i++) {
      const a = suyos[i - 1], b = suyos[i]
      if (b.dia !== a.dia && b.dia >= v.lunes && b.dia <= domingo && desde(b) - hasta(a) < 12 * 60) poner('descanso', `menos de 12 h entre el ${diaCorto(a.dia)} y el ${diaCorto(b.dia)}`)
    }
  }
  // Más gente que la dotación de la temporada (la plantilla). Un puesto que la plantilla no nombra no tiene tope.
  for (const d of v.dotacion ?? []) for (const [i, dia] of diasDe(v.lunes).entries()) {
    const n = v.turnos.filter(t => t.empleado_id && cuenta(t) && t.dia === dia && t.puesto_id === d.puesto_id && esManana(t) === d.manana).length
    if (n > d.dias[i]) out.push({ empleado_id: '', regla: 'dotacion', pideMotivo: false, texto: `${diaCorto(dia)}: ${n} en ${v.puestos.find(p => p.id === d.puesto_id)?.nombre ?? ''} de ${d.manana ? 'mañana' : 'tarde y noche'} (la plantilla dice ${d.dias[i]})` })
  }
  return out
}

/** «Runner 18–23 ×2», en el orden de la grilla: para la lista de lo que falta. */
export function agrupados(turnos: readonly Turno[], puestos: readonly Puesto[], lunes: string): string[] {
  const n = new Map<string, number>()
  for (const f of filasDe(turnos, puestos, lunes)) { const k = `${f.puesto.nombre} ${horario(f)}`; n.set(k, (n.get(k) ?? 0) + f.celdas.filter(Boolean).length) }
  return [...n].map(([k, c]) => (c > 1 ? `${k} ×${c}` : k))
}

export const sinCubrir = (turnos: readonly Turno[]) => turnos.filter(t => !t.empleado_id && cuenta(t))

// ── A quién poner ──
export interface Candidato {
  persona: Persona; estado: 'bien' | 'ojo' | 'pisa'; nota: string; turnos: number
  /** El turno de ESTA semana que se pisa, si es uno solo y la celda es una: se puede «pasar acá». */
  pasar?: Turno
}
const ORDINAL = (n: number) => `${n}.º`

/** Las personas para una celda (o para la misma fila en varios días), ordenadas por a quién le faltan turnos. */
export function candidatos(v: Vista, celdas: readonly Turno[]): Candidato[] {
  if (celdas.length === 0) return []
  const lim = v.limites ?? LIMITES_BASE, areas = areasDe(v.puestos), ids = new Set(celdas.map(c => c.id))
  const resto = v.turnos.filter(t => !ids.has(t.id)), fuera = v.fuera ?? []
  const out = v.personas.filter(p => p.activo !== false).map((p): Candidato & { habilitada: boolean } => {
    const suyos = contables(p.id, resto, fuera, areas)
    const antes = cuentaDe(contables(p.id, v.turnos, fuera, areas), v.lunes)
    const despues = cuentaDe([...suyos, ...celdas.map(c => ({ ...c, area: areas.get(c.puesto_id) ?? 'salon' as Area, otro_local: false }))], v.lunes)
    const habilitada = celdas.every(c => p.puestos?.includes(c.puesto_id))
    const pisados = suyos.filter(s => celdas.some(c => sePisan(s, c)))
    const base = { persona: p, turnos: antes.turnos, habilitada }
    if (pisados.length > 0) {
      const x = pisados[0], propio = resto.find(t => t.empleado_id === p.id && celdas.some(c => sePisan(t, c)))
      return { ...base, estado: 'pisa', nota: `ya está ${horario(x)}${x.otro_local ? ' en otro local' : ''}${celdas.length > 1 ? ` el ${diaCorto(x.dia)}` : ''}`,
               pasar: celdas.length === 1 && pisados.length === 1 && !x.otro_local ? propio : undefined }
    }
    const mismoDia = suyos.find(s => celdas.some(c => c.dia === s.dia))
    const nota = despues.turnos > lim.max_turnos ? `${antes.turnos} de ${lim.max_turnos} · sería el ${ORDINAL(despues.turnos)}`
      : despues.dobles > lim.max_dobles ? `ya trabaja ${mismoDia ? horario(mismoDia) : 'ese día'} · sería el ${ORDINAL(despues.dobles)} doble`
      : !habilitada ? `${antes.turnos} de ${lim.max_turnos} · no suele cubrir este puesto`
      : mismoDia && despues.dobles > antes.dobles ? `${antes.turnos} de ${lim.max_turnos} · ya trabaja ${horario(mismoDia)} (doble)`
      : `${antes.turnos} de ${lim.max_turnos} turnos`
    return { ...base, estado: despues.turnos > lim.max_turnos || despues.dobles > lim.max_dobles || !habilitada ? 'ojo' : 'bien', nota }
  })
  const peso = (c: typeof out[number]) => (c.habilitada ? 0 : 10) + (c.estado === 'bien' ? 0 : c.estado === 'ojo' ? 1 : 2) + (/doble/.test(c.nota) && c.estado === 'bien' ? 0.5 : 0)
  return out.sort((a, b) => peso(a) - peso(b) || a.turnos - b.turnos || a.persona.nombre.localeCompare(b.persona.nombre, 'es'))
}

// ── La grilla: filas de puesto y horario, una por plaza ──
export interface Fila { clave: string; puesto: Puesto; entrada: string; salida: string; tipo: TipoTurno; celdas: (Turno | null)[] }

export function filasDe(turnos: readonly Turno[], puestos: readonly Puesto[], lunes: string): Fila[] {
  const ps = new Map(puestos.map(p => [p.id, p])), dias = diasDe(lunes), filas = new Map<string, Fila>()
  const grupos = new Map<string, Turno[]>()
  for (const t of turnos) {
    const g = JSON.stringify([t.puesto_id, t.entrada, t.salida, t.tipo, t.dia])
    grupos.set(g, [...(grupos.get(g) ?? []), t])
  }
  for (const g of grupos.values()) {
    const usadas = new Set<number>()
    for (const t of g.sort((a, b) => a.plaza - b.plaza || a.id.localeCompare(b.id))) {
      let n = t.plaza
      while (usadas.has(n)) n++
      usadas.add(n)
      const p = ps.get(t.puesto_id), i = dias.indexOf(t.dia)
      if (!p || i < 0) continue
      const clave = JSON.stringify([t.puesto_id, t.entrada, t.salida, t.tipo, n])
      const f = filas.get(clave) ?? { clave, puesto: p, entrada: t.entrada, salida: t.salida, tipo: t.tipo, celdas: dias.map(() => null) }
      f.celdas[i] = t
      filas.set(clave, f)
    }
  }
  const orden = (f: Fila) => (esManana(f) ? 0 : 1)
  return [...filas.values()].sort((a, b) => orden(a) - orden(b) || a.puesto.orden - b.puesto.orden || a.entrada.localeCompare(b.entrada)
    || a.salida.localeCompare(b.salida) || a.clave.localeCompare(b.clave))
}

export const rotuloFila = (f: { puesto: Puesto; tipo: TipoTurno }) => (f.tipo === 'normal' ? f.puesto.nombre : `${f.puesto.nombre} · ${NOMBRE_TIPO[f.tipo].toLowerCase()}`)

/** Lo que se arrastra en la compu: la persona y, si salió de una celda, ese turno. */
export const MIME = 'application/x-satori-horario'
export interface Arrastre { persona: string; desde: string | null }

// ── La cola de cambios del borrador (sirve sin señal) ──
export const aplicarOps = (turnos: readonly Turno[], ops: readonly Op[]): Turno[] => {
  const m = new Map(turnos.map(t => [t.id, t]))
  for (const o of ops) {
    if (o.accion === 'quitar') { m.delete(o.turno); continue }
    const t = m.get(o.turno)
    m.set(o.turno, { ...t, id: o.turno, dia: o.dia!, puesto_id: o.puesto_id!, entrada: o.entrada!, salida: o.salida!, tipo: o.tipo!, plaza: o.plaza!,
      empleado_id: o.empleado_id ?? null, version: t?.version ?? null, era: null })
  }
  return [...m.values()]
}

/** Un cambio nuevo, enganchado al anterior de la misma celda si todavía está en la cola. */
export function nuevaOp(cola: readonly Op[], t: Turno, accion: Op['accion'], id: string): Op {
  const previa = [...cola].reverse().find(o => o.turno === t.id)
  const base = previa ? previa.base : t.version ?? null
  const cabeza = { op: id, tras: previa?.op ?? null, turno: t.id, base, accion }
  return accion === 'quitar' ? cabeza : { ...cabeza, dia: t.dia, puesto_id: t.puesto_id, entrada: t.entrada, salida: t.salida, tipo: t.tipo, plaza: t.plaza, empleado_id: t.empleado_id }
}

export interface Tope { turno: string; op: Op; estado: 'choque' | 'frena'; por: ResultadoOp['por'] }

/** Después de mandar: qué queda en la cola (lo tecleado mientras tanto, apoyado en la versión nueva) y qué no entró. */
export function trasEnviar(cola: readonly Op[], enviadas: readonly Op[], res: readonly ResultadoOp[], turnos: readonly Turno[]): { cola: Op[]; topes: Tope[] } {
  const mandadas = new Set(enviadas.map(o => o.op)), porOp = new Map(res.map(r => [r.op, r])), version = new Map(turnos.map(t => [t.id, t.version ?? null]))
  const topes = new Map<string, Tope>()
  for (const o of enviadas) {
    const r = porOp.get(o.op)
    if (r && (r.estado === 'choque' || r.estado === 'frena')) topes.set(o.turno, { turno: o.turno, op: o, estado: r.estado, por: r.por })
    else topes.delete(o.turno)   // un cambio posterior a la misma celda sí entró
  }
  const tocados = new Set(enviadas.map(o => o.turno))
  const queda = cola.filter(o => !mandadas.has(o.op)).map(o => (tocados.has(o.turno) && topes.get(o.turno)?.estado !== 'choque' && (o.tras === null || mandadas.has(o.tras))
    ? { ...o, base: version.get(o.turno) ?? null, tras: null } : o))
  // un turno que quedó sin su primera versión conserva la cadena: el segundo cambio apoya en el primero
  return { cola: queda, topes: [...topes.values()] }
}

/** Por qué lo propio todavía no salió, y qué hacer. */
export type Espera = 'senal' | 'sesion' | 'candado'
export const ESPERA: Record<Espera, { titulo: string; armando: string; publicar: string }> = {
  senal: { titulo: 'Sin señal.', armando: 'Podés seguir armando: queda en este aparato y se manda solo cuando vuelva, con la app abierta en cualquier pantalla.', publicar: 'Para publicar hace falta señal.' },
  sesion: { titulo: 'Tu sesión venció.', armando: 'Podés seguir armando: se manda solo cuando vuelva. Si sigue así, salí y volvé a entrar.', publicar: 'Si sigue así, salí y volvé a entrar.' },
  candado: { titulo: 'Otra pestaña de la app está ocupada con esta semana.', armando: 'Podés seguir armando: se manda solo cuando se libere. Si sigue así, cerrá las otras pestañas de la app.', publicar: 'Si sigue así, cerrá las otras pestañas de la app.' },
}

export const FRENO: Record<NonNullable<ResultadoOp['por']>, string> = {
  se_pisa: 'ya tiene otro turno a esa hora', no_vale: 'no está activa o no es de este local', puesto: 'ese puesto ya no se usa', datos: 'el horario no es válido',
}

/** «Ana → Beto en Salón 16–22 del lun 4», para el rastro. */
export function cambioEnPalabras(c: Cambio): string {
  const f = c.despues ?? c.antes
  if (c.accion === 'publicar' || !f) return 'Publicó la semana'
  const donde = `${f.puesto} ${horario(f)} del ${diaCorto(f.dia)}`
  if (c.accion === 'agregar') return `Agregó ${donde}: ${f.empleado ?? 'sin cubrir'}`
  if (c.accion === 'quitar') return `Quitó ${donde}${f.empleado ? ` (${f.empleado})` : ''}`
  const a = c.antes!, antes = `${a.puesto} ${horario(a)} del ${diaCorto(a.dia)}`
  const quien = a.empleado === f.empleado ? (f.empleado ?? 'sin cubrir') : `${a.empleado ?? 'sin cubrir'} → ${f.empleado ?? 'sin cubrir'}`
  return antes === donde ? `${donde}: ${quien}` : `${antes} pasó a ${donde}: ${quien}`
}

export const reglaEnPalabras = (a: NonNullable<Cambio['avisos']>[number]) => `${a.nombre}, ${a.valor} ${a.regla} (máximo ${a.max})`

/** Un turno que no quedó como estaba al copiar o al publicar, y por qué. */
export function vaciadoEnPalabras(x: Vaciado): string {
  const donde = `${x.puesto} ${horario(x)} del ${diaCorto(x.dia)}`, n = x.nombre?.split(' ')[0]
  if (x.por === 'puesto') return `${donde}${n ? ` (${n})` : ''}: no se copió, ese puesto ya no se usa`
  return `${donde}, sin cubrir: ${n} ${x.por === 'baja' ? 'está de baja' : x.por === 'se_pisa' ? 'ya tiene otro turno a esa hora' : 'ya no es de este local'}`
}

/** El pico de venta del día: «18–21 h: 64 %» (tres horas seguidas). null sin datos. */
export function picoDe(horas: Record<string, number> | undefined): { desde: number; pct: number } | null {
  if (!horas || Object.keys(horas).length === 0) return null
  let mejor = { desde: 11, pct: -1 }
  for (let h = 11; h <= 21; h++) { const pct = [0, 1, 2].reduce((a, k) => a + (horas[h + k] ?? 0), 0); if (pct > mejor.pct) mejor = { desde: h, pct } }
  return mejor.pct > 0 ? mejor : null
}
