/**
 * Recetario → «Alérgenos» (mig 311), dos pasos: «Ingredientes» (qué alérgenos tiene cada uno) y «Fichas» (FichasDeclarar.tsx: el dueño
 * declara los de cada ficha publicada, viendo pasos y notas). Pensada para el celular: primero lo que llevan más recetas; un toque para «No tiene ninguno» o para confirmar lo cargado, y siempre con «Deshacer».
 * Confirma el dueño (lo exige la base); contador y manager miran. Sin señal no se guarda nada ni se encola.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { confirmarAlergenos, leerAlergenos } from '../../../shared/api/recetarioAlergenos'
import FichasDeclarar from './FichasDeclarar'
import {
  ALERGENOS, filtrarInsumos, listaTexto, usosTexto,
  type DatosAlergenos, type FiltroAlergenos, type InsumoAlergenos,
} from './alergenosLogica'
import './alergenos.css'

interface Aviso { tipo: 'ok' | 'error'; texto: string; deshacer?: { antes: InsumoAlergenos; ahora: string[] } }
const fecha = (iso: string | null) => {
  if (!iso) return ''
  try { return new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', dateStyle: 'medium' }).format(new Date(iso)) } catch { return '' }
}

export default function AlergenosVista() {
  const [datos, setDatos] = useState<DatosAlergenos | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [paso, setPaso] = useState<'ingredientes' | 'fichas'>('ingredientes')
  const [filtro, setFiltro] = useState<FiltroAlergenos>('faltan')
  const [texto, setTexto] = useState('')
  const [abierto, setAbierto] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [aviso, setAviso] = useState<Aviso | null>(null)
  const vivo = useRef(true)

  const cargar = useCallback(async () => {
    const r = await leerAlergenos()
    if (!vivo.current) return
    if (r.ok) { setDatos(r.dato); setError(null) } else setError(r.error)
  }, [])
  useEffect(() => {
    vivo.current = true
    // eslint-disable-next-line react-hooks/set-state-in-effect -- lectura inicial: el estado cambia cuando llega la respuesta
    void cargar()
    return () => { vivo.current = false }
  }, [cargar])

  async function guardar(x: InsumoAlergenos, lista: string[], confirmado: boolean, deshaciendo = false) {
    setOcupado(true); setAviso(null)
    const r = await confirmarAlergenos(x.id, lista, x, confirmado)
    if (!vivo.current) return
    if (r.ok) {
      setAbierto(null)
      setAviso(deshaciendo ? { tipo: 'ok', texto: `«${x.nombre}» quedó como estaba.` }
        : { tipo: 'ok', texto: `«${x.nombre}»: ${lista.length ? `contiene ${listaTexto(lista)}` : 'no tiene ninguno'}. Confirmado.`, deshacer: { antes: x, ahora: lista } })
    } else setAviso({ tipo: 'error', texto: `«${x.nombre}»: ${r.error}` })
    await cargar()          // también si falló: puede haber entrado sin respuesta, o lo cambió otra persona
    if (vivo.current) setOcupado(false)
  }

  if (!datos) {
    return error
      ? <div role="alert" className="alg-vista"><p className="field-error">{error}</p><button type="button" className="alg-btn" onClick={() => { setError(null); void cargar() }}>Reintentar</button></div>
      : <div className="module-loading"><span className="loading-mark">譜</span></div>
  }
  const faltan = datos.insumos.filter(i => !i.confirmado).length
  const lista = filtrarInsumos(datos.insumos, filtro, texto)
  const puede = datos.puedeConfirmar
  const pasos = (
    <div className="alg-filtros" role="group" aria-label="Qué confirmar">
      <button type="button" className="alg-chip" aria-pressed={paso === 'ingredientes'} disabled={ocupado} onClick={() => setPaso('ingredientes')}>1 · Ingredientes</button>
      <button type="button" className="alg-chip" aria-pressed={paso === 'fichas'} disabled={ocupado} onClick={() => { setPaso('fichas'); setAviso(null) }}>2 · Fichas</button>
    </div>
  )
  if (paso === 'fichas') return <div className="vt-content alg-vista">{pasos}<FichasDeclarar datos={datos} onCambio={cargar} /></div>
  return (
    <div className="vt-content alg-vista">
      {pasos}
      <p className="alg-resumen" data-testid="alg-resumen">
        {faltan === 0 ? <b>Los {datos.insumos.length} ingredientes están confirmados.</b>
          : <><b>{faltan === 1 ? 'Falta confirmar 1' : `Faltan confirmar ${faltan}`}</b> de {datos.insumos.length} ingredientes.</>}
      </p>
      <p className="alg-nota">
        Sin confirmar no quiere decir que no tenga: quiere decir que nadie lo miró. {puede ? 'Mirá la etiqueta del producto. Si no estás seguro, dejalo sin confirmar.' : 'Los confirma el dueño; vos ves qué falta.'}
      </p>
      <div className="alg-filtros">
        <button type="button" className="alg-chip" aria-pressed={filtro === 'faltan'} onClick={() => { setFiltro('faltan'); setAbierto(null) }}>Falta confirmar {faltan}</button>
        <button type="button" className="alg-chip" aria-pressed={filtro === 'confirmados'} onClick={() => { setFiltro('confirmados'); setAbierto(null) }}>Confirmados {datos.insumos.length - faltan}</button>
        <input type="search" placeholder="🔍 Buscar" aria-label="Buscar un ingrediente" value={texto} onChange={e => setTexto(e.target.value)} />
      </div>
      {error && <p role="alert" className="field-error">{error} Lo que ves es la última lista.</p>}
      {lista.length === 0 && <p className="alg-nota">{texto.trim() ? 'Ningún ingrediente con ese nombre acá.' : filtro === 'faltan' ? 'No falta ninguno.' : 'Todavía no hay ninguno confirmado.'}</p>}
      <ul className="alg-lista" data-testid="alg-lista">
        {lista.map(x => (
          <li key={x.id} data-testid={`alg-${x.id}`}>
            <div className="alg-nombre">{x.nombre}</div>
            <div className="alg-nota">{usosTexto(x)}</div>
            <div className="alg-estado">
              {x.confirmado
                ? <>{x.alergenos.length ? `Contiene ${listaTexto(x.alergenos)}` : 'No tiene ninguno'} · confirmado{x.confirmadoPor ? ` por ${x.confirmadoPor}` : ''}, {fecha(x.confirmadoEn)}</>
                : <><b>⚠ Falta confirmar</b>{x.alergenos.length ? ` · cargado: ${listaTexto(x.alergenos)}` : ''}</>}
            </div>
            {puede && abierto !== x.id && (
              <div className="alg-acciones">
                {!x.confirmado && (x.alergenos.length === 0
                  ? <button type="button" className="alg-btn" disabled={ocupado} onClick={() => void guardar(x, [], true)}>No tiene ninguno</button>
                  : <button type="button" className="alg-btn fuerte" disabled={ocupado} onClick={() => void guardar(x, x.alergenos, true)}>Sí, contiene {listaTexto(x.alergenos)}</button>)}
                <button type="button" className="alg-btn" disabled={ocupado} onClick={() => setAbierto(x.id)}>{x.confirmado || x.alergenos.length ? 'Cambiar…' : 'Tiene…'}</button>
              </div>
            )}
            {puede && abierto === x.id && <Elegir x={x} ocupado={ocupado} onCancelar={() => setAbierto(null)} onConfirmar={l => void guardar(x, l, true)} />}
          </li>
        ))}
      </ul>
      {/* al pie y siempre a la vista: el toque pudo ser muy abajo en la lista */}
      {aviso && (
        <div role="status" data-testid="alg-aviso" className={`alg-aviso ${aviso.tipo}`}>
          <span>{aviso.texto}</span>
          {aviso.deshacer && <button type="button" className="alg-btn" disabled={ocupado}
            onClick={() => { const { antes, ahora } = aviso.deshacer!; void guardar({ ...antes, alergenos: ahora }, antes.alergenos, antes.confirmado, true) }}>Deshacer</button>}
        </div>
      )}
    </div>
  )
}

function Elegir({ x, ocupado, onConfirmar, onCancelar }: { x: InsumoAlergenos; ocupado: boolean; onConfirmar: (l: string[]) => void; onCancelar: () => void }) {
  const [marcados, setMarcados] = useState<string[]>(x.alergenos)
  const cambiar = (a: string) => setMarcados(m => (m.includes(a) ? m.filter(y => y !== a) : [...m, a]))
  return (
    <div role="group" aria-label={`Alérgenos de ${x.nombre}`} className="alg-elegir">
      <div className="alg-opciones">
        {ALERGENOS.map(([id, nombre, ejemplo]) => (
          <button key={id} type="button" className="alg-chip" aria-pressed={marcados.includes(id)} aria-label={nombre} disabled={ocupado} onClick={() => cambiar(id)}>
            {marcados.includes(id) ? '✓ ' : ''}{nombre}{ejemplo && <small>{ejemplo}</small>}
          </button>
        ))}
      </div>
      <div className="alg-acciones">
        {/* sin nada marcado solo se confirma «ninguno» si antes había algo: desde cero está el otro botón */}
        <button type="button" className="alg-btn fuerte" disabled={ocupado || (marcados.length === 0 && x.alergenos.length === 0)} onClick={() => onConfirmar(marcados)}>
          {marcados.length ? `Confirmar: contiene ${listaTexto(marcados)}` : x.alergenos.length ? 'Confirmar: no tiene ninguno' : 'Marcá los que tiene'}
        </button>
        <button type="button" className="alg-btn" disabled={ocupado} onClick={onCancelar}>Cancelar</button>
      </div>
    </div>
  )
}
