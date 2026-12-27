// El motivo de un cambio en una semana publicada. Con uno de los de siempre alcanza un toque.
import { useState } from 'react'
import { Boton } from '../../shared/ui/estandar'
import Hoja from './Hoja'

export const MOTIVOS = ['No puede venir', 'Cambio entre compañeros', 'Pidió el día', 'Hace falta más gente', 'Me equivoqué al armar']

export default function HojaMotivo({ titulo, nota, ocupado, error, onListo, onCerrar }: { titulo: string; nota: string; ocupado: boolean; error: string | null; onListo: (motivo: string) => void; onCerrar: () => void }) {
  const [texto, setTexto] = useState('')
  return (
    <Hoja titulo={titulo} onCerrar={onCerrar} pie={<Boton variante="primario" ancho disabled={ocupado || texto.trim().length < 3} onClick={() => onListo(texto.trim())}>{ocupado ? 'Guardando…' : 'Guardar con este motivo'}</Boton>}>
      <p className="est-nota">{nota}</p>
      <div className="hor-chips">{MOTIVOS.map(m => <button type="button" key={m} className="hor-chip" disabled={ocupado} onClick={() => onListo(m)}>{m}</button>)}</div>
      <label className="hor-campo"><span className="est-etq">Otro motivo</span><input type="text" value={texto} maxLength={300} onChange={e => setTexto(e.target.value)} /></label>
      {error && <p className="hor-no" role="alert">{error}</p>}
    </Hoja>
  )
}
