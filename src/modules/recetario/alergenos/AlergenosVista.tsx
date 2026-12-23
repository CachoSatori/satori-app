/**
 * Recetario → «Alérgenos» (mig 311): lo conocido de cada ingrediente y de cada ficha. El dueño suma los que falten, saca lo que sumó por
 * error y marca «revisado» (una fecha: no cambia lo que se muestra). Contador y manager miran. Pensada para el celular.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { leerAlergenos, marcarRevisado, quitarAlergeno, sumarAlergenos } from '../../../shared/api/recetarioAlergenos'
import type { Res } from '../../../shared/api/recetarioPublicar'
import { ALERGENOS, filtrarItems, listaTexto, nombreAlergeno, type DatosAlergenos, type ItemAlergenos } from './alergenosLogica'
import LoQueLleva from './LoQueLleva'
import './alergenos.css'

const fecha = (iso: string) => new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', dateStyle: 'medium' }).format(new Date(iso))

export default function AlergenosVista() {
  const [datos, setDatos] = useState<DatosAlergenos | null>(null)
  const [tipo, setTipo] = useState<ItemAlergenos['tipo']>('ingrediente')
  const [sinRevisar, setSinRevisar] = useState(false)
  const [texto, setTexto] = useState('')
  const [abierto, setAbierto] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null)
  const vivo = useRef(true)
  const cargar = useCallback(async () => {
    const r = await leerAlergenos()
    if (!vivo.current) return
    if (r.ok) setDatos(r.dato); else setAviso({ ok: false, texto: r.error })
  }, [])
  useEffect(() => {
    vivo.current = true
    // eslint-disable-next-line react-hooks/set-state-in-effect -- lectura inicial: el estado cambia cuando llega la respuesta
    void cargar()
    return () => { vivo.current = false }
  }, [cargar])

  async function hacer(accion: Promise<Res<true>>, listo: string) {
    setOcupado(true); setAviso(null)
    const r = await accion
    if (!vivo.current) return
    setAviso(r.ok ? { ok: true, texto: listo } : { ok: false, texto: r.error })
    await cargar()          // también si falló: lo que se veía puede ser viejo
    if (vivo.current) setOcupado(false)
  }

  if (!datos) {
    return aviso
      ? <div role="alert" className="alg-vista"><p className="field-error">{aviso.texto}</p><button type="button" className="alg-btn" onClick={() => { setAviso(null); void cargar() }}>Reintentar</button></div>
      : <div className="module-loading"><span className="loading-mark">譜</span></div>
  }
  const lista = filtrarItems(datos, tipo, sinRevisar, texto)
  const chip = (activo: boolean, txt: string, tocar: () => void) => <button type="button" className="alg-chip" aria-pressed={activo} onClick={() => { tocar(); setAbierto(null) }}>{txt}</button>
  return (
    <div className="vt-content alg-vista">
      <div className="alg-filtros">
        {chip(tipo === 'ingrediente', 'Ingredientes', () => setTipo('ingrediente'))}
        {chip(tipo === 'ficha', 'Fichas', () => setTipo('ficha'))}
        {chip(sinRevisar, 'Sin revisar', () => setSinRevisar(v => !v))}
        <input type="search" placeholder="🔍 Buscar" aria-label="Buscar" value={texto} onChange={e => setTexto(e.target.value)} />
      </div>
      <p className="alg-nota">
        Acá está lo que se conoce: puede faltar alguno. «Los textos nombran» es una búsqueda de palabras en pasos, notas y nombres: puede mostrar de más o no encontrar.
        {datos.puedeSumar ? ' Lo que sumes a un ingrediente o a una salsa aparece en todo lo que lo lleva.' : ' Los suma el dueño.'}
      </p>
      {lista.length === 0 && <p className="alg-nota">Nada con ese filtro.</p>}
      <ul className="alg-lista" data-testid="alg-lista">
        {lista.map(x => (
          <li key={x.id} data-testid={`alg-${x.id}`}>
            <div className="alg-nombre">{x.nombre}</div>
            {x.tipo === 'ingrediente' && x.recetas > 0 && <div className="alg-nota">{x.recetas === 1 ? 'En 1 receta' : `En ${x.recetas} recetas`}</div>}
            <LoQueLleva x={x} />
            {x.revisadoEn && <div className="alg-nota">Revisado el {fecha(x.revisadoEn)}</div>}
            {datos.puedeSumar && (abierto === x.id
              ? <Abierto key={x.huella} x={x} ocupado={ocupado} onCerrar={() => setAbierto(null)} hacer={hacer} />
              : <button type="button" className="alg-btn" disabled={ocupado} onClick={() => setAbierto(x.id)}>Sumar o revisar</button>)}
          </li>
        ))}
      </ul>
      {aviso && <div role="status" data-testid="alg-aviso" className={`alg-aviso${aviso.ok ? '' : ' error'}`}>{aviso.texto}</div>}
    </div>
  )
}

function Abierto({ x, ocupado, onCerrar, hacer }: { x: ItemAlergenos; ocupado: boolean; onCerrar: () => void; hacer: (a: Promise<Res<true>>, listo: string) => Promise<void> }) {
  const [nuevos, setNuevos] = useState<string[]>([])
  return (
    <div role="group" aria-label={`Alérgenos de ${x.nombre}`}>
      <div className="alg-opciones">
        {ALERGENOS.map(([id, nombre]) => {
          const aMano = x.sumados.some(y => y.alergeno === id), ya = aMano || !!x.lleva?.includes(id), si = ya || nuevos.includes(id)
          return (
            <button key={id} type="button" className="alg-chip" aria-pressed={si} aria-label={nombre} disabled={ocupado || ya}
              onClick={() => setNuevos(m => (m.includes(id) ? m.filter(y => y !== id) : [...m, id]))}>
              {si ? '✓ ' : ''}{nombre}{ya ? <small>{aMano ? 'sumado a mano' : 'ya se conoce'}</small> : x.nombran?.includes(id) ? <small>lo nombra un texto</small> : null}
            </button>
          )
        })}
      </div>
      <div className="alg-acciones">
        <button type="button" className="alg-btn fuerte" disabled={ocupado || nuevos.length === 0} onClick={() => void hacer(sumarAlergenos(x, nuevos), `«${x.nombre}»: sumado ${listaTexto(nuevos)}.`)}>
          {nuevos.length ? `Sumar ${listaTexto(nuevos)}` : 'Marcá los que falten'}
        </button>
        {x.sumados.map(y => (
          <button key={y.id} type="button" className="alg-btn" disabled={ocupado} onClick={() => void hacer(quitarAlergeno(x, y), `«${x.nombre}»: se sacó ${listaTexto([y.alergeno])}, que estaba sumado a mano.`)}>
            Sacar {nombreAlergeno(y.alergeno).toLowerCase()} (sumado a mano)
          </button>
        ))}
        <button type="button" className="alg-btn" disabled={ocupado || nuevos.length > 0} onClick={() => void hacer(marcarRevisado(x), `«${x.nombre}»: revisado hoy.`)}>Marcar revisado hoy</button>
        <button type="button" className="alg-btn" disabled={ocupado} onClick={onCerrar}>Cerrar</button>
      </div>
    </div>
  )
}
