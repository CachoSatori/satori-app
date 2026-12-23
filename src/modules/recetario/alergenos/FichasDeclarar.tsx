/**
 * Alérgenos → «Fichas» (mig 311): el dueño declara los alérgenos de una ficha PUBLICADA, con los ingredientes, pasos, cuidados y notas
 * en la misma pantalla (los suyos y los de las preparaciones que lleva). Es la única forma de que una ficha diga «ninguno». Lo que
 * nombran los textos se marca como ayuda; que no marque nada no prueba nada, y se dice. Contador y manager miran.
 */
import { useEffect, useState } from 'react'
import { declararFicha, leerFichaAlergenos, quitarDeclaracion } from '../../../shared/api/recetarioAlergenos'
import {
  ALERGENOS, fichaTexto, listaParaDeclarar, listaTexto, paraDeclarar,
  type AlergenosFicha, type DatosAlergenos, type FichaParaDeclarar,
} from './alergenosLogica'

type Filtro = 'listas' | 'esperan' | 'declaradas'
interface Aviso { tipo: 'ok' | 'error'; texto: string; deshacer?: { receta: string; nombre: string } }
const grupo = (a: AlergenosFicha): Filtro => (a.confirmada ? 'declaradas' : listaParaDeclarar(a) ? 'listas' : 'esperan')

export default function FichasDeclarar({ datos, onCambio }: { datos: DatosAlergenos; onCambio: () => Promise<void> }) {
  const [filtro, setFiltro] = useState<Filtro>('listas')
  const [abierta, setAbierta] = useState<string | null>(null)
  const [aviso, setAviso] = useState<Aviso | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const publicadas = [...datos.fichas].filter(([, a]) => a.publicada && a.activa)
  const cuantas = (g: Filtro) => publicadas.filter(([, a]) => grupo(a) === g).length
  const lista = publicadas.filter(([, a]) => grupo(a) === filtro)

  async function deshacer(d: { receta: string; nombre: string }) {
    setOcupado(true)
    const r = await quitarDeclaracion(d.receta)
    setAviso(r.ok ? { tipo: 'ok', texto: `«${d.nombre}» quedó como estaba.` } : { tipo: 'error', texto: r.error })
    await onCambio(); setOcupado(false)
  }
  const chip = (g: Filtro, txt: string) => (
    <button type="button" className="alg-chip" aria-pressed={filtro === g} onClick={() => { setFiltro(g); setAbierta(null) }}>{txt} {cuantas(g)}</button>
  )
  return (
    <>
      <p className="alg-nota">
        Una ficha dice «ninguno», o qué contiene, solo cuando el dueño la declara leyendo también los pasos y las notas. Si después cambia algo de lo que lleva,
        vuelve a «falta confirmar».
      </p>
      <div className="alg-filtros">{chip('listas', 'Para declarar')}{chip('esperan', 'Falta algo adentro')}{chip('declaradas', 'Declaradas')}</div>
      {lista.length === 0 && <p className="alg-nota">Ninguna ficha publicada acá.</p>}
      <ul className="alg-lista" data-testid="alg-fichas">
        {lista.map(([id, a]) => (
          <li key={id} data-testid={`algf-${id}`}>
            <div className="alg-nombre">{a.nombre}</div>
            <div className="alg-estado">{fichaTexto(a).ok ? '' : '⚠ '}{fichaTexto(a).texto}</div>
            {abierta === id
              ? <Abierta receta={id} onCerrar={() => setAbierta(null)} onListo={async texto => { setAbierta(null); setAviso({ tipo: 'ok', texto, deshacer: { receta: id, nombre: a.nombre } }); await onCambio() }} />
              : <div className="alg-acciones"><button type="button" className="alg-btn" disabled={ocupado} onClick={() => { setAbierta(id); setAviso(null) }}>{datos.puedeConfirmar ? 'Leer y declarar' : 'Ver'}</button></div>}
          </li>
        ))}
      </ul>
      {aviso && (
        <div role="status" data-testid="alg-aviso" className={`alg-aviso ${aviso.tipo}`}>
          <span>{aviso.texto}</span>
          {aviso.deshacer && <button type="button" className="alg-btn" disabled={ocupado} onClick={() => void deshacer(aviso.deshacer!)}>Deshacer</button>}
        </div>
      )}
    </>
  )
}

const ORIGEN: Record<string, string> = { borrador: ' (borrador sin publicar)', enviada: ' (lo que mandó el jefe)' }

function Abierta({ receta, onCerrar, onListo }: { receta: string; onCerrar: () => void; onListo: (texto: string) => Promise<void> }) {
  const [f, setF] = useState<FichaParaDeclarar | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [marcados, setMarcados] = useState<string[]>([])
  const [resueltas, setResueltas] = useState<string[]>([])
  const [revisado, setRevisado] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const [vuelta, setVuelta] = useState(0)
  useEffect(() => {
    let vivo = true
    void leerFichaAlergenos(receta).then(r => { if (!vivo) return; if (r.ok) setF(r.dato); else setError(r.error) })
    return () => { vivo = false }
  }, [receta, vuelta])
  if (!f) {
    return error
      ? <div className="alg-elegir"><p role="alert" className="field-error">{error}</p><div className="alg-acciones"><button type="button" className="alg-btn" onClick={() => { setError(null); setVuelta(v => v + 1) }}>Leer de nuevo</button><button type="button" className="alg-btn" onClick={onCerrar}>Cerrar</button></div></div>
      : <p className="alg-nota">Leyendo…</p>
  }
  const p = paraDeclarar(f, marcados, resueltas, revisado)
  const cambiar = (a: string) => { setRevisado(false); setMarcados(m => (m.includes(a) ? m.filter(x => x !== a) : [...m, a])) }
  async function declarar() {
    setOcupado(true); setError(null)
    const r = await declararFicha(f!, p.lista, p.nombra, resueltas)
    setOcupado(false)
    if (r.ok) await onListo(`«${f!.nombre}»: ${p.lista.length ? `contiene ${listaTexto(p.lista)}` : 'ninguno de los 14'}. Declarado.`)
    else { setF(null); setRevisado(false); setError(r.error) }     // se vuelve a leer: lo que se veía puede ser viejo
  }
  return (
    <div className="alg-elegir" data-testid="alg-abierta">
      <h4>Lleva</h4>
      <ul className="alg-textos">{f.lleva.map((x, i) => (
        <li key={i}>{x.nombre}: {x.confirmado ? (x.alergenos.length ? listaTexto(x.alergenos) : 'ninguno') : <b>falta confirmar{x.alergenos.length ? ` (cargado: ${listaTexto(x.alergenos)})` : ''}</b>}</li>
      ))}</ul>
      {f.textos.map((t, i) => (
        <section key={i} data-testid="alg-texto">
          <h4>{t.propia ? 'Pasos y notas' : `De «${t.ficha}»`}{ORIGEN[t.origen] ?? ''}</h4>
          {t.pasos.length + t.cuidado.length + t.notas.length === 0 && <p className="alg-nota">No tiene nada escrito.</p>}
          {t.pasos.length > 0 && <ol className="alg-textos">{t.pasos.map((x, k) => <li key={k}>{x}</li>)}</ol>}
          {t.cuidado.length > 0 && <p>Cuidado: {t.cuidado.join(' · ')}</p>}
          {t.notas.map((x, k) => <p key={k}>{x}</p>)}
        </section>
      ))}
      {f.dudas.length > 0 && <h4>Dudas del jefe</h4>}
      {f.dudas.map(d => (
        <div key={d.id} data-testid="alg-duda">
          <p>«{d.ficha}»: {d.textos.join(' · ')}</p>
          {d.publicada
            ? <label className="alg-marca"><input type="checkbox" checked={resueltas.includes(d.id)} disabled={!f.puedeDeclarar || ocupado}
                onChange={e => { const si = e.target.checked; setResueltas(m => (si ? [...m, d.id] : m.filter(x => x !== d.id))) }} /> Ya la averigüé</label>
            : <p className="alg-nota">La mandó y todavía no se publicó ni se devolvió.</p>}
        </div>
      ))}
      {f.puedeDeclarar && <>
        <h4>¿Cuáles tiene?</h4>
        <p className="alg-nota">
          {p.nombra.length > 0 ? `El texto nombra ${listaTexto(p.nombra)}. ` : ''}La app busca esas palabras solo como ayuda: puede no encontrar alguna. Leé los textos.
        </p>
        <div className="alg-opciones">
          {ALERGENOS.map(([id, nombre]) => {
            const fijo = f.contiene.includes(id), si = p.lista.includes(id)
            return (
              <button key={id} type="button" className="alg-chip" aria-pressed={si} aria-label={nombre} disabled={ocupado || fijo} onClick={() => cambiar(id)}>
                {si ? '✓ ' : ''}{nombre}{fijo ? <small>lo tiene un ingrediente</small> : p.nombra.includes(id) ? <small>⚠ lo nombra el texto</small> : null}
              </button>
            )
          })}
        </div>
        {p.pideRevisar && <label className="alg-marca"><input type="checkbox" checked={revisado} disabled={ocupado} onChange={e => setRevisado(e.target.checked)} /> Lo leí y no tiene {listaTexto(p.nombra)}</label>}
        {p.frena && <p className="alg-estado" data-testid="alg-frena"><b>{p.frena}</b></p>}
      </>}
      <div className="alg-acciones">
        {f.puedeDeclarar && <button type="button" className="alg-btn fuerte" data-testid="alg-declarar" disabled={ocupado || p.frena !== null} onClick={() => void declarar()}>
          {p.lista.length ? `Declarar: contiene ${listaTexto(p.lista)}` : 'Declarar: ninguno de los 14'}
        </button>}
        <button type="button" className="alg-btn" disabled={ocupado} onClick={onCerrar}>Cerrar</button>
      </div>
    </div>
  )
}
