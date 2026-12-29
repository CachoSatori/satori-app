/**
 * Recetario → «Recetas» → una receta → ALÉRGENOS (mig 311; antes, la pestaña «Alérgenos»): lo conocido de la receta y, al
 * abrirlo, de cada ingrediente y preparación que lleva. El dueño suma los que falten y saca lo que sumó por error; contador y
 * encargado miran (lo decide la base). Nunca dice que algo «no tiene»: eso lo cuida `LoQueLleva`. Pensado para el celular.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { leerAlergenos, quitarAlergeno, sumarAlergenos } from '../../../shared/api/recetarioAlergenos'
import type { Res } from '../../../shared/api/recetarioPublicar'
import type { FichaVista } from '../fichas/fichasLogica'
import { ALERGENOS, listaTexto, nombreAlergeno, type DatosAlergenos, type ItemAlergenos } from './alergenosLogica'
import LoQueLleva from './LoQueLleva'
import './alergenos.css'

export default function AlergenosReceta({ f, rol, onLeido }: { f: FichaVista; rol: string; /** Lo recién leído, para que la lista no quede vieja. */ onLeido: (items: readonly ItemAlergenos[]) => void }) {
  const [datos, setDatos] = useState<DatosAlergenos | null>(null)
  const [viendo, setViendo] = useState(false)
  const [abierto, setAbierto] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null)
  const vivo = useRef(true)
  useEffect(() => { vivo.current = true; return () => { vivo.current = false } }, [])
  const cargar = useCallback(async () => {
    const r = await leerAlergenos()
    if (!vivo.current) return
    if (r.ok) { setDatos(r.dato); onLeido(r.dato.items) } else setAviso({ ok: false, texto: r.error })
  }, [onLeido])
  const ver = () => { setViendo(true); setAviso(null); void cargar() }

  async function hacer(accion: Promise<Res<true>>, listo: string) {
    setOcupado(true); setAviso(null)
    const r = await accion
    if (!vivo.current) return
    setAviso(r.ok ? { ok: true, texto: listo } : { ok: false, texto: r.error })
    await cargar()          // también si falló: lo que se veía puede ser viejo
    if (vivo.current) setOcupado(false)
  }

  const de = (id: string | null) => datos?.items.find(x => x.id === id) ?? null
  // cada ingrediente una vez, aunque la receta lo lleve en dos líneas
  const partes = f.lineas.filter((l, i) => l.refId !== null && f.lineas.findIndex(y => y.refId === l.refId) === i)
  const fila = (id: string | null, nombre: string, nota: string | null) => {
    const x = de(id) ?? (id === f.id ? f.alergenos : null)
    return (
      <li key={id ?? nombre} data-testid={`alg-${id}`}>
        <div className="alg-nombre">{nombre}</div>
        {nota && <div className="alg-nota">{nota}</div>}
        <LoQueLleva x={x} />
        {x && datos?.puedeSumar && (abierto === x.id
          ? <Abierto key={x.huella} x={x} ocupado={ocupado} onCerrar={() => setAbierto(null)} hacer={hacer} />
          : <button type="button" className="alg-btn" aria-label={`Sumar o sacar: ${nombre}`} disabled={ocupado} onClick={() => setAbierto(x.id)}>Sumar o sacar</button>)}
      </li>
    )
  }
  const enCuantas = (id: string | null) => { const n = de(id)?.recetas ?? 0; return n > 1 ? `Lo llevan ${n} recetas: lo que se sume acá aparece en todas` : null }
  return (
    <div className="alg-receta">
      <div style={{ marginTop: '0.5rem', fontWeight: 600 }}>ALÉRGENOS</div>
      {/* lo que ya se conocía no se va mientras se lee ni si la lectura falla */}
      {(!viendo || !datos) && <LoQueLleva x={f.alergenos} />}
      {!viendo && <button type="button" className="alg-btn" onClick={ver}>{rol === 'owner' ? 'Sumar, sacar o ver por ingrediente' : 'Ver por ingrediente'}</button>}
      {viendo && !datos && (aviso
        ? <div role="alert"><p className="field-error">{aviso.texto}{f.alergenos && ' Arriba está lo último que se leyó de esta receta.'}</p><button type="button" className="alg-btn" onClick={ver}>Reintentar</button></div>
        : <p className="alg-nota">Leyendo…</p>)}
      {viendo && datos && (
        <>
          <p className="alg-nota">
            Es lo que se conoce: puede faltar alguno. «Los textos nombran» es una búsqueda de palabras: puede mostrar de más o no encontrar.
            {!datos.puedeSumar && ' Los suma el dueño.'}
          </p>
          <ul className="alg-lista" data-testid="alg-lista">
            {fila(f.id, 'Toda la receta', null)}
            {partes.map(l => fila(l.refId, l.nombre, l.esPreparacion ? 'Preparación: lo de adentro se cambia en su receta' : enCuantas(l.refId)))}
          </ul>
          {aviso && <div role="status" data-testid="alg-aviso" className={`alg-aviso${aviso.ok ? '' : ' error'}`}>{aviso.texto}</div>}
          <button type="button" className="alg-btn" disabled={ocupado} onClick={() => { setViendo(false); setAbierto(null); setAviso(null) }}>Cerrar alérgenos</button>
        </>
      )}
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
        <button type="button" className="alg-btn" disabled={ocupado} onClick={onCerrar}>Cerrar</button>
      </div>
    </div>
  )
}
