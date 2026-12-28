// Cambiar el puesto, el horario o el tipo de un turno (o de la misma fila en varios días), o agregar uno nuevo a un día.
import { useState } from 'react'
import { Boton } from '../../shared/ui/estandar'
import Hoja from './Hoja'
import { diaCorto, duracionMin, NOMBRE_TIPO, sePisan } from './logica'
import type { Edicion } from './useSemana'
import type { TipoTurno, Turno, Vista } from './tipos'

const TIPOS: readonly TipoTurno[] = ['normal', 'refuerzo', 'on_call', 'prueba']

/** El motivo por el que no se puede guardar, o null. */
function impedimento(v: Vista, nuevos: readonly Turno[]): string | null {
  const n = nuevos[0]
  if (!/^\d\d:\d\d$/.test(n.entrada) || !/^\d\d:\d\d$/.test(n.salida)) return 'Poné la entrada y la salida.'
  if (n.entrada === n.salida) return 'La entrada y la salida no pueden ser iguales.'
  if (duracionMin(n) > 16 * 60) return 'Son más de 16 horas: revisá la entrada y la salida.'
  for (const t of nuevos) {
    const otro = t.empleado_id && ([...v.turnos.filter(x => x.id !== t.id), ...(v.fuera ?? [])].find(x => x.empleado_id === t.empleado_id && sePisan(x, t)))
    if (otro) return `El ${diaCorto(t.dia)} se pisa con otro turno de esa persona.`
  }
  return null
}

export default function HojaTurno({ v, celdas, diaNuevo, onCambiar, onCerrar }: { v: Vista; celdas?: readonly Turno[]; diaNuevo?: string; onCambiar: (e: Edicion[]) => void; onCerrar: () => void }) {
  const primero = celdas?.[0]
  const puestos = v.puestos.filter(p => p.activo !== false || p.id === primero?.puesto_id)
  const [puesto, setPuesto] = useState(primero?.puesto_id ?? puestos[0]?.id ?? '')
  const [entrada, setEntrada] = useState(primero?.entrada ?? '18:00')
  const [salida, setSalida] = useState(primero?.salida ?? '23:00')
  const [tipo, setTipo] = useState<TipoTurno>(primero?.tipo ?? 'normal')
  const [id] = useState(() => crypto.randomUUID())
  const datos = { puesto_id: puesto, entrada, salida, tipo }
  // la primera plaza libre de ese día para ese puesto y horario
  const plaza = (t: { id: string; dia: string }) => { const u = new Set(v.turnos.filter(x => x.id !== t.id && x.dia === t.dia && x.puesto_id === puesto && x.entrada === entrada && x.salida === salida && x.tipo === tipo).map(x => x.plaza)); let n = 1; while (u.has(n)) n++; return n }
  const nuevos: Turno[] = celdas ? celdas.map(t => ({ ...t, ...datos, plaza: plaza(t) })) : [{ id, dia: diaNuevo!, ...datos, plaza: plaza({ id, dia: diaNuevo! }), empleado_id: null, version: null }]
  const no = puesto ? impedimento(v, nuevos) : 'Elegí el puesto.'
  return (
    <Hoja titulo={celdas ? `Cambiar ${celdas.length > 1 ? `${celdas.length} turnos` : `el turno del ${diaCorto(celdas[0].dia)}`}` : `Agregar turno · ${diaCorto(diaNuevo!)}`} onCerrar={onCerrar}
      pie={<Boton variante="primario" ancho disabled={!!no} onClick={() => onCambiar(nuevos.map(t => ({ turno: t, accion: 'guardar' })))}>{celdas ? 'Guardar' : 'Agregar'}</Boton>}>
      <div className="hor-form">
        <label><span className="est-etq">Puesto</span><select value={puesto} onChange={e => setPuesto(e.target.value)}>{puestos.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select></label>
        <label><span className="est-etq">Tipo</span><select value={tipo} onChange={e => setTipo(e.target.value as TipoTurno)}>{TIPOS.map(t => <option key={t} value={t}>{NOMBRE_TIPO[t]}</option>)}</select></label>
        <label><span className="est-etq">Entra</span><input type="time" value={entrada} onChange={e => setEntrada(e.target.value)} /></label>
        <label><span className="est-etq">Sale</span><input type="time" value={salida} onChange={e => setSalida(e.target.value)} /></label>
      </div>
      {no ? <p className="hor-no" role="alert">{no}</p> : salida < entrada && <p className="est-nota">Termina después de medianoche: cuenta entero en el {celdas && celdas.length > 1 ? 'día en que abre' : diaCorto(nuevos[0].dia)}.</p>}
      {(tipo === 'on_call' || tipo === 'prueba') && <p className="est-nota">On call y prueba no cuentan para el máximo de turnos.</p>}
      {tipo === 'refuerzo' && <p className="est-nota">El refuerzo con la mañana de la misma área cuenta como un solo turno.</p>}
    </Hoja>
  )
}
