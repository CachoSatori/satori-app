// Publicar: qué queda sin cubrir (solo informa) y qué reglas del dueño se pasan (piden motivo). Después, la imagen para el grupo.
import { useMemo, useState } from 'react'
import { Aviso, Boton } from '../../shared/ui/estandar'
import Hoja from './Hoja'
import { agrupados, avisosDe, diaCorto, diasDe, rotuloSemana, sinCubrir } from './logica'
import type { Edicion } from './useSemana'
import type { Vista } from './tipos'

const MOTIVOS = ['Semana pico', 'Falta gente', 'Lo pidió la persona']

export default function HojaPublicar({ v, ocupado, error, sinRed, onQuitar, onPublicar, onCompartir, onCerrar }: {
  v: Vista; ocupado: boolean; error: string | null; sinRed: boolean
  onQuitar: (e: Edicion[]) => void; onPublicar: (motivo: string | null) => void; onCompartir: () => void; onCerrar: () => void
}) {
  const [motivo, setMotivo] = useState('')
  const faltan = useMemo(() => sinCubrir(v.turnos), [v.turnos])
  const avisos = useMemo(() => avisosDe(v), [v])
  const piden = avisos.filter(a => a.pideMotivo), otros = avisos.filter(a => !a.pideMotivo)
  const cubiertos = v.turnos.filter(t => t.empleado_id).length
  if (v.semana?.estado === 'publicada') return (
    <Hoja titulo="Publicada" onCerrar={onCerrar} pie={<Boton variante="primario" ancho onClick={onCompartir}>Compartir imagen</Boton>}>
      <Aviso tipo="hecho" titulo={`La semana ${rotuloSemana(v.lunes)} ya la ve el equipo.`}>Mandá la imagen al grupo. Si después cambia algo, la app te pide el motivo.</Aviso>
    </Hoja>
  )
  const puede = !ocupado && !sinRed && cubiertos > 0 && (piden.length === 0 || motivo.trim().length >= 3)
  return (
    <Hoja titulo={`Publicar · ${rotuloSemana(v.lunes)}`} onCerrar={onCerrar}
      pie={<Boton variante="primario" ancho disabled={!puede} onClick={() => onPublicar(piden.length ? motivo.trim() : null)}>{ocupado ? 'Publicando…' : piden.length || faltan.length ? 'Publicar igual' : 'Publicar'}</Boton>}>
      <p className="hor-resumen"><strong>{cubiertos}</strong> turnos cubiertos{faltan.length === 0 && ' · no falta nadie'}</p>
      {piden.length > 0 && (
        <div className="hor-piden">
          <Aviso tipo="atencion" titulo="Esto pasa las reglas:"><ul>{piden.map(a => <li key={a.empleado_id + a.regla}>{a.texto}</li>)}</ul></Aviso>
          <div className="hor-chips">{MOTIVOS.map(m => <button type="button" key={m} className="hor-chip" aria-pressed={motivo === m} onClick={() => setMotivo(m)}>{m}</button>)}</div>
          <label className="hor-campo"><span className="est-etq">Motivo (queda escrito)</span><input type="text" value={motivo} maxLength={300} onChange={e => setMotivo(e.target.value)} /></label>
        </div>
      )}
      {otros.length > 0 && <Aviso titulo="Para mirar:"><ul>{otros.map((a, i) => <li key={i}>{a.texto}</li>)}</ul></Aviso>}
      {faltan.length > 0 && (
        <div className="hor-faltan">
          <Aviso tipo="atencion" titulo={`Sin cubrir: ${faltan.length}.`}>El equipo no ve estos turnos y no salen en la imagen.</Aviso>
          <ul>{diasDe(v.lunes).map(d => { const x = faltan.filter(t => t.dia === d); return x.length > 0 && <li key={d}><strong>{diaCorto(d)}</strong> {agrupados(x, v.puestos, v.lunes).map((t, i) => <span key={t}>{i > 0 && ' · '}<span className="hor-junto">{t}</span></span>)}</li> })}</ul>
          <Boton variante="peligro" detalle="Así la semana que viene se copia sin ellos." onClick={() => onQuitar(faltan.map(t => ({ turno: t, accion: 'quitar' })))}>{faltan.length === 1 ? 'Quitar el turno vacío' : `Quitar los ${faltan.length} vacíos`}</Boton>
        </div>
      )}
      {sinRed && <Aviso tipo="atencion" titulo="Sin señal.">Para publicar hace falta señal. Lo que armaste está guardado en este aparato.</Aviso>}
      {error && <Aviso tipo="error" titulo={error} />}
    </Hoja>
  )
}
