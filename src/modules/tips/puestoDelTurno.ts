// ── En qué puesto estuvo cada persona en un turno CERRADO (PURO). Es el ÚNICO lugar que lo decide ──
//
// La regla: el puesto sale de lo que dice ESE turno. El de hoy nunca se usa callado: solo se sugiere. Si de ese turno salen
// varios posibles y elegir uno u otro cambia la plata de alguien, se pregunta, con todos los posibles, y sin respuesta no
// se guarda. Vale igual para quien sigue en su puesto, para quien deja de cubrir otro y para quien se agrega.
//
// Qué dice un turno del puesto de una persona:
//   · si la base guardó con cuál entró (`rol_cierre`, mig 325), es ese; si cubrió otro (`covered_role`), también;
//   · de lo pagado sale si estaba en barra (repartoCongelado.ts);
//   · un mismo puesto vale lo mismo para todos en un mismo turno: dos personas con puntos distintos no tuvieron el mismo;
//   · el puesto vale los puntos de hoy, salvo que el turno dé motivo para dudarlo (`sospechosos`).
// De quien no estaba, o cubría otro puesto, el turno no dice nada del suyo: puede ser cualquiera.
//
// El puesto decide la plata por dos vías, y nada más: si la persona entra al pozo de barra (y si su propina propia va al
// pozo), y cuántos puntos valía el puesto de quien entra.
//
// Límite: si cambiaron los puntos de un puesto y en el turno nada lo muestra, no hay de dónde saberlo. No pasa con
// los turnos cerrados desde la mig 325, que tienen el puesto guardado.

import { BAR_ROLES, ROL_LABELS, ROL_ORDER } from '../../shared/utils/tipCalculations'
import type { UserRole } from '../../shared/types/database'

export type PuntosRol = ReadonlyArray<{ role: UserRole; points: number }>
export const esBarra = (r: string | null | undefined) => BAR_ROLES.includes(r as UserRole)
const valorHoy = (puntosHoy: PuntosRol, r: UserRole) => Number(puntosHoy.find(p => p.role === r)?.points ?? 0)

/** Lo que el turno guarda de una persona. `enBarra` null = no se sabe. `hoy`: su puesto actual, si esta vista lo puede leer. */
export interface DatoPuesto { pts: number; enBarra: boolean | null; cubrio: UserRole | null; /** El que guardó la base. */ guardado?: UserRole | null; hoy: UserRole | undefined }
interface Candidatos { pts: number; puede: readonly UserRole[] }

/** ¿Hay una forma de darle a cada persona uno de sus puestos posibles sin que un puesto valga dos cosas? */
function cabenTodos(todas: readonly Candidatos[], vale: ReadonlyMap<UserRole, number> = new Map(), sin?: UserRole): boolean {
  // Dos personas con los mismos puntos y los mismos posibles son el mismo problema: se mira una vez.
  const lineas = [...new Map(todas.map(l => [`${l.pts}|${l.puede.join()}`, l])).values()]
  const ir = (i: number, v: ReadonlyMap<UserRole, number>): boolean => {
    while (i < lineas.length && lineas[i].puede.some(r => r !== sin && v.get(r) === lineas[i].pts)) i++
    if (i === lineas.length) return true
    return lineas[i].puede.some(r => r !== sin && !v.has(r) && ir(i + 1, new Map(v).set(r, lineas[i].pts)))
  }
  return ir(0, vale)
}

/** Los puestos posibles de cada persona del turno, según ese turno. Nunca queda vacío. */
export function puestosPosibles(datos: readonly DatoPuesto[], puntosHoy: PuntosRol): UserRole[][] {
  const cabe = (d: DatoPuesto, r: UserRole) => d.enBarra === null || esBarra(r) === d.enBarra
  const consta = (d: DatoPuesto) => d.cubrio ?? d.guardado ?? null
  const vale = (d: DatoPuesto, r: UserRole) => valorHoy(puntosHoy, r) === d.pts
  // Alguien entró con puntos que hoy no vale ningún puesto posible: los puntos cambiaron, y pudo ser en cualquiera.
  const cambiaron = datos.some(d => consta(d) ? !vale(d, consta(d)!) : !ROL_ORDER.some(r => cabe(d, r) && vale(d, r)))
  // Alguien no entró con los puntos de su puesto de hoy: o le cambiaron el puesto a la persona, o los puntos a ese puesto.
  const sospechosos = new Set(cambiaron ? ROL_ORDER : datos.flatMap(d => (!consta(d) && d.hoy && !vale(d, d.hoy) ? [d.hoy] : [])))
  const lineas = datos.map((d): Candidatos => ({ pts: d.pts,
    puede: consta(d) ? [consta(d)!] : ROL_ORDER.filter(r => cabe(d, r) && (vale(d, r) || sospechosos.has(r))) }))
  if (!cabenTodos(lineas)) return lineas.map(l => [...l.puede])
  return lineas.map(l => l.puede.filter(r => cabenTodos(lineas, new Map([[r, l.pts]]))))
}

/** Una persona del formulario, y lo que se sabe de ella en ese turno (`linea` null = no estaba). */
export interface PersonaEnTurno {
  id:       string
  nombre:   string
  activa:   boolean
  horas:    number
  /** Propina propia, en colones: solo importa si hay o no. */
  propina:  number
  cubre:    UserRole | null
  /** Lo que contestó quien corrige, si se le preguntó. */
  dicho:    UserRole | null
  hoy:      UserRole | null
  linea:    { pts: number; cubrio: UserRole | null; rol: UserRole; alternativas: readonly UserRole[] } | null
}
/** Alguien cuyo puesto de ese turno no se sabe y, con esta corrección, cambia la plata. */
export interface PuestoPorConfirmar { employeeId: string; nombre: string; /** Primero, el sugerido. */ opciones: UserRole[]; hoy: UserRole | null; elegido: UserRole | null }
export interface PuestoDecidido {
  /** Con qué puesto entra. Con `pendiente`, es solo la sugerencia: no se puede guardar. */
  rol:       UserRole
  pts:       number
  opciones:  readonly UserRole[]
  elegido:   UserRole | null
  pendiente: boolean
  /** Sus puntos salen del valor de hoy: nadie consta en ese puesto en ese turno. */
  puntosDeHoy: boolean
}
export interface PuestosDecididos { de: Map<string, PuestoDecidido>; porConfirmar: PuestoPorConfirmar[]; falta: string | null }

/** Sigue como en el turno: mismo puesto cubierto, o ninguno. */
const sigue = (p: PersonaEnTurno) => !!p.linea && p.linea.cubrio === p.cubre
/** Los puestos propios que pudo tener, según el turno. De quien no estaba o cubría otro, cualquiera. */
const propios = (p: PersonaEnTurno): readonly UserRole[] => (p.linea && !p.linea.cubrio ? p.linea.alternativas : ROL_ORDER)
/** Los puestos con que puede entrar una persona, tal como está en el formulario (sin mirar lo que se contestó). */
export const opcionesDe = (p: PersonaEnTurno): readonly UserRole[] => (p.cubre ? [p.cubre] : propios(p))
const respuesta = (p: PersonaEnTurno) => (p.dicho && propios(p).includes(p.dicho) ? p.dicho : null)

const lista = (xs: readonly string[], y = 'y') => xs.join(', ').replace(/, ([^,]*)$/, ` ${y} $1`)

/** @param barra propina de barra del formulario. */
export function decidirPuestos(personas: readonly PersonaEnTurno[], barra: number, puntosHoy: PuntosRol): PuestosDecididos {
  const delTurno = personas.filter(p => p.linea)

  /** Qué se sabe con las respuestas de `valen`, y de quiénes falta saberlo. */
  const mirar = (valen: (p: PersonaEnTurno) => boolean) => {
    const dijo = (p: PersonaEnTurno) => (valen(p) ? respuesta(p) : null)
    const lineas = delTurno.map((p): Candidatos & { p: PersonaEnTurno } => {
      const r = p.linea!.cubrio ? null : dijo(p)
      return { p, pts: p.linea!.pts, puede: r ? [r] : p.linea!.alternativas }
    })
    const cuadra = cabenTodos(lineas)
    const puedeSer = (l: Candidatos, r: UserRole) => l.puede.includes(r) && (!cuadra || cabenTodos(lineas, new Map([[r, l.pts]])))
    /** Lo que pudo valer un puesto ese turno. Si pudo no tenerlo nadie, también lo de hoy (decisión del dueño, 27-dic). */
    const valores = (r: UserRole) => {
      const v = new Set(lineas.filter(l => puedeSer(l, r)).map(l => l.pts))
      if (cuadra ? cabenTodos(lineas, new Map(), r) : !v.size) v.add(valorHoy(puntosHoy, r))
      return v
    }
    const faltan = new Set<string>()
    let sinSalida: UserRole | null = null
    for (const p of personas) {
      if (!p.activa || !(p.horas > 0)) continue
      const pesaElLado = barra > 0 || p.propina > 0
      const r = p.cubre ?? dijo(p), puede = r ? [r] : propios(p)
      if (sigue(p)) {
        const l = lineas.find(x => x.p === p)!, lados = new Set(l.puede.filter(x => puedeSer(l, x)).map(esBarra))
        if (lados.size > 1 && pesaElLado) faltan.add(p.id)
      } else if (puede.length > 1) {
        const distintos = new Set(puede.flatMap(x => [...valores(x)].map(v => `${v}|${pesaElLado && esBarra(x)}`)))
        if (distintos.size > 1) faltan.add(p.id)
      } else if (valores(puede[0]).size > 1) {
        const quienes = lineas.filter(l => l.puede.length > 1 && puedeSer(l, puede[0]))
        quienes.forEach(l => faltan.add(l.p.id))
        if (!quienes.length) sinSalida = puede[0]
      }
    }
    return { cuadra, puedeSer, valores, faltan, sinSalida, lineas }
  }

  // Una respuesta vale mientras la pregunta tenga sentido: sigue a la vista, para poder cambiarla. Si no, no cuenta.
  const sinRespuestas = mirar(() => false)
  const conEntrantes = mirar(p => !sigue(p) && !p.cubre)
  const vigente = (p: PersonaEnTurno) => sinRespuestas.faltan.has(p.id) || conEntrantes.faltan.has(p.id)
  const ahora = mirar(vigente)
  const elegidoDe = (p: PersonaEnTurno) => (vigente(p) ? respuesta(p) : null)
  const preguntar = personas.filter(p => ahora.faltan.has(p.id) || elegidoDe(p))

  const de = new Map(personas.map((p): [string, PuestoDecidido] => {
    const opciones = opcionesDe(p), elegido = elegidoDe(p), l = p.linea?.cubrio ? undefined : ahora.lineas.find(x => x.p === p)
    // Lo que contestaron de otra persona puede descartar el sugerido: se toma uno que siga siendo posible.
    const quedan = l ? l.puede.filter(r => ahora.puedeSer(l, r)) : opciones
    const sugerido = l && quedan.includes(l.p.linea!.rol) ? l.p.linea!.rol : !l && p.hoy && quedan.includes(p.hoy) ? p.hoy : quedan[0] ?? opciones[0]
    const rol = p.cubre ?? elegido ?? sugerido
    const base = { rol, opciones, elegido, pendiente: ahora.faltan.has(p.id) && !elegido }
    if (sigue(p)) return [p.id, { ...base, pts: p.linea!.pts, puntosDeHoy: false }]
    // Entra a un puesto: con lo que valía ese turno. Mientras haya más de un valor posible no se guarda; se muestra el de quien consta.
    const v = ahora.valores(rol)
    const consta = ahora.lineas.find(l => l.puede.length === 1 && l.puede[0] === rol) ?? ahora.lineas.find(l => l.p.linea!.rol === rol && l.p.hoy === rol && l.puede.includes(rol))
    const pts = consta && v.has(consta.pts) ? consta.pts : v.has(valorHoy(puntosHoy, rol)) ? valorHoy(puntosHoy, rol) : [...v][0]
    return [p.id, { ...base, pts, puntosDeHoy: !consta && pts === valorHoy(puntosHoy, rol) }]
  }))
  const porConfirmar = preguntar.map((p): PuestoPorConfirmar => {
    const d = de.get(p.id)!, sugerido = p.linea && !p.linea.cubrio ? p.linea.rol : p.hoy
    return { employeeId: p.id, nombre: p.nombre, opciones: [...propios(p)].sort((a, b) => Number(b === sugerido) - Number(a === sugerido)), hoy: p.hoy, elegido: d.elegido }
  })

  const sinContestar = preguntar.filter(p => !elegidoDe(p)).map(p => p.nombre)
  const dichos = delTurno.filter(p => !p.linea!.cubrio && elegidoDe(p)).map(p => p.nombre)
  const falta = sinRespuestas.cuadra && !ahora.cuadra
    ? `Los puestos que marcaste no pueden ser (${lista(dichos)}): ese turno, un mismo puesto valía lo mismo para todos, y así quedaría valiendo dos cosas. Revisalos.`
    : sinContestar.length ? `Falta confirmar el puesto de ${lista(sinContestar)}: no quedó guardado, y con este cambio decide cuánto le toca a cada persona.`
      : ahora.sinSalida ? `No se puede guardar: en ese turno el puesto ${ROL_LABELS[ahora.sinSalida]} quedó guardado con puntos distintos, y no se sabe con cuáles entra. Avisá al dueño.`
        : null
  return { de, porConfirmar, falta }
}

/** «Runner, Cajero o Encargado». */
export const nombrarPuestos = (rs: readonly UserRole[]) => lista(rs.map(r => ROL_LABELS[r]), 'o')
