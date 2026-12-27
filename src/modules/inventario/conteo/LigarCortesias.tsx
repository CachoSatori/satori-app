// Recetario PR 12 (mig 326) · Los códigos de cortesía del PoS («CORTESÍA» a secas): cada uno se liga a su ficha desde un día, y desde ahí se suma solo
// a «Cortesías». Es la misma ligadura de «Ligar lo que se vende» (inv_receta_pos_lote): la base decide el rol, el local y qué ficha vale.
import { useRef, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { leerCandidatos, ligarVenta } from '../../../shared/api/recetarioVinculos'
import { todayCR } from '../../../shared/utils'
import { diaCorto, type CodigoCortesia } from './fueraLogica'

type Ficha = { id: string; nombre: string; area: string }
const uuid = () => globalThis.crypto.randomUUID()
export function LigarCortesias({ local, codigos, onLigado }: { local: string; codigos: readonly CodigoCortesia[]; onLigado: () => void }) {
  const [fichas, setFichas] = useState<Ficha[] | null>(null)
  const [abierto, setAbierto] = useState<string | null>(null)
  const [ficha, setFicha] = useState('')
  const [desde, setDesde] = useState(todayCR())
  const [ocupado, setOcupado] = useState(false)
  const [aviso, setAviso] = useState<{ tipo: 'hecho' | 'error'; texto: string } | null>(null)
  const lote = useRef<{ clave: string; id: string } | null>(null)      // el reintento de lo mismo va con el mismo id: no liga dos veces
  const abrir = async (codigo: string) => {
    setAbierto(codigo); setFicha(''); setDesde(todayCR()); setAviso(null)
    if (fichas) return
    const r = await leerCandidatos(local)
    if (r.ok) setFichas([...r.dato.fichas].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))); else setAviso({ tipo: 'error', texto: r.error })
  }
  const ligar = async (c: CodigoCortesia) => {
    if (ocupado || !ficha || !desde) return
    const clave = `${c.codigo}|${ficha}|${desde}`
    if (lote.current?.clave !== clave) lote.current = { clave, id: uuid() }
    setOcupado(true)
    const r = await ligarVenta(lote.current.id, local, [{ codigo: c.codigo, destino: 'receta', receta_id: ficha, porciones: 1, desde, sugerencia: 'manual' }])
    setOcupado(false)
    if (!r.ok) { setAviso({ tipo: 'error', texto: r.error }); return }
    if (r.dato.ligados + r.dato.yaEstaban === 0) { lote.current = null; setAviso({ tipo: 'error', texto: 'La base no lo aceptó: esa ficha o ese día no se puede usar.' }); return }
    lote.current = null; setAbierto(null)
    setAviso({ tipo: 'hecho', texto: `Ligado: «${c.nombre}» es «${fichas?.find(f => f.id === ficha)?.nombre ?? ''}» desde el ${diaCorto(desde)}.` })
    onLigado()
  }
  const sinLigar = codigos.filter(c => !c.ficha && !c.noGasta).length
  return (
    <details className="cons-plegado" data-testid="fuera-codigos">
      <summary><span>Códigos de cortesía del PoS: {sinLigar > 0 ? `${sinLigar} sin ligar` : 'todos ligados'} <small>ligado a su ficha, cada uno se suma solo, sin que nadie diga qué fue</small></span></summary>
      {aviso && <Aviso tipo={aviso.tipo} titulo={aviso.texto} />}
      <ul className="fue-filas">{codigos.map(c => (
        <li key={c.codigo}>
          <span>«{c.nombre}»{c.ficha ? <> → <strong>{c.ficha}</strong>{c.desde && `, desde el ${diaCorto(c.desde)}`}{!c.publicada && <small>Esa ficha todavía no está publicada: cuenta como «sin costo todavía».</small>}</>
            : c.noGasta ? ' · no gasta producto' : <small>Sin ligar: no dice qué se regaló.</small>}</span>
          {abierto !== c.codigo && <button type="button" className="cnt-accion texto" onClick={() => void abrir(c.codigo)}>{c.ficha ? 'Cambiar' : 'Ligar a su ficha'}</button>}
          {abierto === c.codigo && <div className="fue-ligar">
            <label className="cnt-local">Es la ficha <select value={ficha} disabled={!fichas} onChange={e => setFicha(e.target.value)}>
              <option value="">{fichas ? 'Elegí…' : aviso?.tipo === 'error' ? 'No se pudieron leer' : 'Cargando…'}</option>
              {(['cocina', 'barra'] as const).map(a => <optgroup key={a} label={a === 'cocina' ? 'Cocina' : 'Barra'}>{(fichas ?? []).filter(f => (f.area === 'barra') === (a === 'barra')).map(f => <option key={f.id} value={f.id}>{f.nombre}</option>)}</optgroup>)}
            </select></label>
            <label className="cnt-local">Desde el <input type="date" value={desde} onChange={e => setDesde(e.target.value)} /></label>
            <p className="cnt-nota">Lo de antes de ese día no toma costo. Lo que alguien ya dijo qué fue, queda como está.</p>
            <div className="cnt-pie"><button type="button" className="cnt-accion primaria" disabled={!ficha || !desde || ocupado} onClick={() => void ligar(c)}>Ligar</button><button type="button" className="cnt-accion" onClick={() => setAbierto(null)}>Volver</button></div>
          </div>}
        </li>))}</ul>
    </details>
  )
}
