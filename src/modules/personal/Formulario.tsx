// Una hoja con campos: la usan todas las secciones de la ficha. Si algo falla, lo escrito queda.
import { useRef, useState, type ReactNode } from 'react'
import { Aviso, Boton } from '../../shared/ui/estandar'
import Hoja from '../horarios/Hoja'
import type { Res } from '../../shared/api/personal'
import type { FichaOMisma, Misma } from './tipos'

export type Valores = Record<string, string>
export interface Campo { k: string; txt: string; tipo?: 'text' | 'tel' | 'date' | 'plata'; opciones?: { v: string; txt: string }[]; nota?: ReactNode; min?: string; max?: string; largo?: number }

interface Props<T> {
  titulo: string; campos: Campo[]; inicial: Valores; boton: string; nota?: ReactNode
  /** Qué falta o qué está mal, antes de pedir nada. */
  revisar?: (v: Valores) => string | null
  /** Algo que depende de lo escrito (la comparación con el mínimo, «ya hay una Ana»). */
  extra?: (v: Valores) => ReactNode
  onGuardar: (v: Valores, otraPersona: boolean) => Promise<Res<T>>
  onListo: (dato: T) => void; onCerrar: () => void; onAbrir?: (ficha: string) => void; peligro?: boolean
}

export default function Formulario<T>({ titulo, campos, inicial, boton, nota, revisar, extra, onGuardar, onListo, onCerrar, onAbrir, peligro }: Props<T>) {
  const [v, setV] = useState(inicial)
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [misma, setMisma] = useState<Misma | null>(null)
  const enVuelo = useRef(false)   // dos toques seguidos llegan antes de que el botón se apague
  const poner = (k: string, x: string) => { setV(a => ({ ...a, [k]: x })); setMisma(null); setError(null) }
  const guardar = async (otra: boolean) => {
    if (enVuelo.current) return
    const mal = revisar?.(v)
    if (mal) { setError(mal); return }
    enVuelo.current = true; setOcupado(true); setError(null)
    const r = await onGuardar(v, otra)
    enVuelo.current = false
    setOcupado(false)
    if (!r.ok) { setError(r.error); return }
    const m = (r.dato as Partial<Extract<FichaOMisma, { misma: Misma }>>).misma
    if (m) setMisma(m); else onListo(r.dato)
  }
  return (
    <Hoja titulo={titulo} onCerrar={onCerrar} pie={!misma && <Boton variante={peligro ? 'peligro-lleno' : 'primario'} ancho disabled={ocupado} onClick={() => void guardar(false)}>{ocupado ? 'Guardando…' : boton}</Boton>}>
      {nota && <p className="est-nota">{nota}</p>}
      <form onSubmit={e => { e.preventDefault(); if (!ocupado && !misma) void guardar(false) }}>
        {campos.map(c => (
          <label className="hor-campo per-campo" key={c.k}>
            <span className="est-etq">{c.txt}</span>
            {c.opciones
              ? <select value={v[c.k] ?? ''} onChange={e => poner(c.k, e.target.value)}>{c.opciones.map(o => <option key={o.v} value={o.v}>{o.txt}</option>)}</select>
              : <input type={c.tipo === 'plata' || !c.tipo ? 'text' : c.tipo} inputMode={c.tipo === 'plata' ? 'decimal' : undefined} autoComplete="off" value={v[c.k] ?? ''} min={c.min} max={c.max} maxLength={c.largo ?? 120} onChange={e => poner(c.k, e.target.value)} />}
            {c.nota && <span className="est-nota">{c.nota}</span>}
          </label>
        ))}
        <button type="submit" hidden />
      </form>
      {extra?.(v)}
      {error && <p className="hor-no" role="alert">{error}</p>}
      {misma && (
        <Aviso tipo="atencion" titulo={misma.nombre ? `¿Es ${misma.nombre}?` : '¿Es la misma persona?'}>
          Ese {misma.por === 'documento' ? 'documento' : 'teléfono'} ya está en {misma.nombre ? 'su ficha' : 'la ficha de alguien de otro local'}{misma.activa === false ? ', que está de baja' : ''}.
          {!misma.nombre && ' Avisale al dueño.'}{misma.por === 'documento' && ' Dos fichas no pueden llevar el mismo documento.'}
          <span className="hor-fila-botones">
            {misma.ficha && onAbrir && <Boton onClick={() => onAbrir(misma.ficha!)}>{misma.activa === false ? 'Sí: abrir para reactivarla' : 'Sí: abrir su ficha'}</Boton>}
            {misma.por === 'telefono' ? <Boton variante="texto" disabled={ocupado} onClick={() => void guardar(true)}>No, es otra persona</Boton> : <Boton variante="texto" onClick={() => setMisma(null)}>Corregir</Boton>}
          </span>
        </Aviso>
      )}
    </Hoja>
  )
}
