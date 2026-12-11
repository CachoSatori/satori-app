// Inventario C2 · «Aparatos» y «Áreas» (owner o manager del local).
//   Aparatos: generar el código de 10 minutos para habilitar una tablet o celular, ver la lista y revocar.
//   Áreas: habilitar Barra y Cocina para contar, con su fecha de arranque (antes no entra ningún conteo).
import { useCallback, useEffect, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { dateCR, horaCR, todayCR } from '../../../shared/utils'
import {
  aparatoCodigo, aparatoRevocar, aparatosLeer, areaConfigurar, areasLeer, type Aparato, type AreaConfig,
} from '../../../shared/api/invConteo'
import { AREAS, NOMBRE_AREA, RUTA_APARATO, fechaLarga, type Area } from './conteoLogica'

const linkAparato = () => `${globalThis.location?.origin ?? ''}${import.meta.env.BASE_URL.replace(/\/$/, '')}${RUTA_APARATO}`

export function InvAparatos({ local }: { local: string }) {
  const [lista, setLista] = useState<Aparato[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [nombre, setNombre] = useState('')
  const [areas, setAreas] = useState<Area[]>(['barra', 'cocina'])
  const [codigo, setCodigo] = useState<{ codigo: string; vence_en: string } | null>(null)
  const [ahora, setAhora] = useState(() => Date.now())
  const [revocando, setRevocando] = useState<string | null>(null)

  const [vuelta, setVuelta] = useState(0)
  const cargar = useCallback(() => setVuelta(n => n + 1), [])
  useEffect(() => {
    let vivo = true
    void aparatosLeer(local).then(r => { if (!vivo) return; if (r.ok) { setLista(r.data); setError(null) } else setError(r.error) })
    return () => { vivo = false }
  }, [local, vuelta])
  useEffect(() => {
    if (!codigo) return
    const t = window.setInterval(() => setAhora(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [codigo])

  const restan = codigo ? Math.max(0, Math.floor((Date.parse(codigo.vence_en) - ahora) / 1000)) : 0

  async function generar(e: React.FormEvent) {
    e.preventDefault()
    if (!nombre.trim() || areas.length === 0) { setError('Poné un nombre al aparato y elegí al menos un área.'); return }
    const r = await aparatoCodigo(local, areas, nombre.trim())
    if (!r.ok) { setError(r.error); return }
    setError(null); setCodigo(r.data); setAhora(Date.now()); setNombre('')
  }

  return (
    <div className="cnt est cnt-config">
      {error && <Aviso tipo="error" titulo={error} />}
      <form className="cnt-bloque" onSubmit={generar}>
        <h3 className="cnt-subtitulo">Habilitar un aparato</h3>
        <p className="cnt-nota">El código vale 10 minutos y se usa una vez. En el aparato, abrí <strong>{linkAparato()}</strong> y escribilo.</p>
        <label className="cnt-etq" htmlFor="cnt-ap-nombre">Nombre del aparato</label>
        <input id="cnt-ap-nombre" className="tip-input" maxLength={40} value={nombre} placeholder="Ej.: Tablet de barra" onChange={e => setNombre(e.target.value)} />
        <fieldset className="cnt-areas">
          <legend className="cnt-etq">Puede contar</legend>
          {AREAS.map(a => (
            <label key={a}><input type="checkbox" checked={areas.includes(a)}
              onChange={e => setAreas(prev => e.target.checked ? [...prev.filter(x => x !== a), a] : prev.filter(x => x !== a))} /> {NOMBRE_AREA[a]}</label>
          ))}
        </fieldset>
        <button type="submit" className="cnt-accion primaria">Generar código</button>
        {codigo && (
          <div className="cnt-codigo-grande" role="status">
            {restan > 0 ? (
              <><span data-testid="codigo">{codigo.codigo.slice(0, 4)} {codigo.codigo.slice(4)}</span>
                <small>Vence en {Math.floor(restan / 60)}:{String(restan % 60).padStart(2, '0')}</small></>
            ) : <small>El código venció. Generá otro.</small>}
          </div>
        )}
      </form>

      <h3 className="cnt-subtitulo">Aparatos de este local</h3>
      {lista === null ? <p className="cnt-nota">Cargando…</p> : lista.length === 0 ? <p className="cnt-nota">Todavía no hay aparatos habilitados.</p> : (
        <ul className="cnt-aparatos">
          {lista.map(ap => (
            <li key={ap.id} className={ap.revocado_en ? 'revocado' : ''}>
              <div><strong>{ap.nombre}</strong> · {ap.areas.map(a => NOMBRE_AREA[a]).join(' y ')}</div>
              <div className="cnt-nota">
                Habilitado el {dateCR(ap.habilitado_en)} · {ap.ultimo_uso ? `último uso ${dateCR(ap.ultimo_uso)} ${horaCR(ap.ultimo_uso)}` : 'sin uso todavía'}
                {ap.revocado_en ? ` · revocado el ${dateCR(ap.revocado_en)}` : ''}
              </div>
              {!ap.revocado_en && (revocando === ap.id ? (
                <span>¿Revocar «{ap.nombre}»? Deja de poder contar al instante.{' '}
                  <button type="button" className="cnt-link peligro" onClick={() => void aparatoRevocar(ap.id).then(r => {
                    setRevocando(null); if (!r.ok) setError(r.error); cargar()
                  })}>Sí, revocar</button>{' '}
                  <button type="button" className="cnt-link" onClick={() => setRevocando(null)}>No</button></span>
              ) : <button type="button" className="cnt-link peligro" onClick={() => setRevocando(ap.id)}>Revocar</button>)}
            </li>
          ))}
        </ul>
      )}
      <p className="cnt-nota">Un aparato deja de estar habilitado solo a los 180 días o si pasa 35 días sin contar.</p>
    </div>
  )
}

export function InvAreasConteo({ local }: { local: string }) {
  const [areas, setAreas] = useState<AreaConfig[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [vuelta, setVuelta] = useState(0)
  useEffect(() => {
    let vivo = true
    void areasLeer(local).then(r => { if (!vivo) return; if (r.ok) { setAreas(r.data); setError(null) } else setError(r.error) })
    return () => { vivo = false }
  }, [local, vuelta])
  return (
    <div className="cnt est cnt-config">
      <p className="cnt-nota">Se cuenta a la apertura, los lunes y el día 1. Antes de la fecha de arranque no entra ningún conteo.</p>
      {error && <Aviso tipo="error" titulo={error} />}
      {msg && <Aviso tipo="hecho" titulo={msg} />}
      {areas === null ? (!error && <p className="cnt-nota">Cargando…</p>) : AREAS.map(a => (
        <FilaArea key={`${a}:${areas.find(x => x.area === a)?.arranque ?? ''}:${String(areas.find(x => x.area === a)?.activo)}`}
          area={a} actual={areas.find(x => x.area === a) ?? null}
          onGuardar={async (arranque, activo) => {
            const r = await areaConfigurar(local, a, arranque, activo)
            if (!r.ok) { setError(r.error); setMsg(null); return }
            setError(null); setMsg(activo ? `${NOMBRE_AREA[a]}: se cuenta desde el ${fechaLarga(arranque).toLowerCase()}.` : `${NOMBRE_AREA[a]}: conteo apagado.`)
            setVuelta(n => n + 1)
          }} />
      ))}
    </div>
  )
}

function FilaArea({ area, actual, onGuardar }: { area: Area; actual: AreaConfig | null; onGuardar: (arranque: string, activo: boolean) => Promise<void> }) {
  const [arranque, setArranque] = useState(actual?.arranque ?? todayCR())
  const [activo, setActivo] = useState(actual?.activo ?? true)
  return (
    <div className="cnt-bloque" data-testid={`area-${area}`}>
      <h3 className="cnt-subtitulo">{NOMBRE_AREA[area]}</h3>
      <p className="cnt-nota">{actual ? (actual.activo ? `Habilitada desde el ${fechaLarga(actual.arranque).toLowerCase()}.` : 'Apagada.') : 'Sin habilitar.'}</p>
      <label className="cnt-etq" htmlFor={`cnt-arranque-${area}`}>Fecha de arranque</label>
      <input id={`cnt-arranque-${area}`} type="date" className="tip-input" value={arranque} onChange={e => setArranque(e.target.value)} />
      <label className="cnt-check"><input type="checkbox" checked={activo} onChange={e => setActivo(e.target.checked)} /> Se cuenta</label>
      <button type="button" className="cnt-accion primaria" disabled={!arranque} onClick={() => void onGuardar(arranque, activo)}>Guardar {NOMBRE_AREA[area]}</button>
    </div>
  )
}
