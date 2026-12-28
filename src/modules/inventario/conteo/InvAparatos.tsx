// Inventario C2 · «Tablets» (InvAparatos) y «Áreas» (owner o manager del local): enlace al pie de «Ver conteos».
//   Aparatos: generar el código de 10 minutos para habilitar una tablet o celular, ver la lista y revocar.
//     «Puede contar» ofrece solo las áreas HABILITADAS del local (inv_conteo_areas con «activo»); sin ninguna, lo avisa y
//     no deja generar. «Generar código» va apagado sin nombre o sin área, y cada intento borra el código anterior de la
//     pantalla (nunca queda a la vista un código viejo con su cuenta regresiva). El código dice para qué aparato es.
//   Áreas: habilitar Barra y Cocina para contar, con su fecha de arranque (antes no entra ningún conteo).
import { useCallback, useEffect, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { dateCR, horaCR, todayCR } from '../../../shared/utils'
import {
  aparatoCodigo, aparatoRevocar, aparatosLeer, areaConfigurar, areasLeer, type Aparato, type AreaConfig,
} from '../../../shared/api/invConteo'
import { AREAS, NOMBRE_AREA, fechaLarga, type Area } from './conteoLogica'
import { linkAppConteo } from '../../../conteoApp/rutaConteo'

// «Satori Conteo» (14-dic): la app de conteo instalable aparte. El link viejo (/aparato/conteo) sigue andando.
const linkAparato = () => linkAppConteo(globalThis.location?.origin ?? '', import.meta.env.BASE_URL)

export function InvAparatos({ local }: { local: string }) {
  const [lista, setLista] = useState<Aparato[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [nombre, setNombre] = useState('')
  // Áreas habilitadas del local (null = cargando) y las elegidas para este aparato (arrancan todas las habilitadas).
  const [habilitadas, setHabilitadas] = useState<Area[] | null>(null)
  const [areas, setAreas] = useState<Area[]>([])
  const [codigo, setCodigo] = useState<{ codigo: string; vence_en: string; nombre: string } | null>(null)
  const [generando, setGenerando] = useState(false)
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
    let vivo = true
    void areasLeer(local).then(r => {
      if (!vivo) return
      if (!r.ok) { setHabilitadas([]); setError(r.error); return }
      const h = AREAS.filter(a => r.data.some(x => x.area === a && x.activo))
      setHabilitadas(h); setAreas(h)
    })
    return () => { vivo = false }
  }, [local])
  useEffect(() => {
    if (!codigo) return
    const t = window.setInterval(() => setAhora(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [codigo])

  const restan = codigo ? Math.max(0, Math.floor((Date.parse(codigo.vence_en) - ahora) / 1000)) : 0

  const elegidas = areas.filter(a => habilitadas?.includes(a))
  const sinAreas = habilitadas !== null && habilitadas.length === 0
  const puedeGenerar = !!nombre.trim() && elegidas.length > 0 && !generando

  async function generar(e: React.FormEvent) {
    e.preventDefault()
    // cada intento borra el código anterior: nunca queda a la vista uno viejo con su cuenta regresiva
    setCodigo(null); setError(null)
    if (!puedeGenerar) return
    const n = nombre.trim()
    setGenerando(true)
    const r = await aparatoCodigo(local, elegidas, n)
    setGenerando(false)
    if (!r.ok) { setError(r.error); return }
    setCodigo({ ...r.data, nombre: n }); setAhora(Date.now()); setNombre('')
  }

  return (
    <div className="cnt est cnt-config">
      {error && <Aviso tipo="error" titulo={error} />}
      <AppConteoLink />
      <form className="cnt-bloque" onSubmit={generar}>
        <h3 className="cnt-subtitulo">Habilitar un aparato</h3>
        <p className="cnt-nota">El código vale 10 minutos y se usa una vez. En el aparato, abrí la app de conteo (el link de arriba) y escribilo.</p>
        <label className="cnt-etq" htmlFor="cnt-ap-nombre">Nombre del aparato</label>
        <input id="cnt-ap-nombre" className="tip-input" maxLength={40} value={nombre} placeholder="Ej.: Tablet de barra"
          aria-describedby="cnt-ap-nombre-nota" onChange={e => setNombre(e.target.value)} />
        {!nombre.trim() && <p id="cnt-ap-nombre-nota" className="cnt-nota" data-testid="falta-nombre">Poné un nombre para saber cuál aparato es.</p>}
        <fieldset className="cnt-areas">
          <legend className="cnt-etq">Puede contar</legend>
          {habilitadas === null ? <p className="cnt-nota">Cargando áreas…</p> : sinAreas ? (
            <div data-testid="sin-areas">
              <Aviso tipo="atencion" titulo="Ninguna área está habilitada para contar en este local.">Habilitá Barra o Cocina en «Áreas» y volvé.</Aviso>
            </div>
          ) : habilitadas.map(a => (
            <label key={a}><input type="checkbox" checked={areas.includes(a)}
              onChange={e => setAreas(prev => e.target.checked ? [...prev.filter(x => x !== a), a] : prev.filter(x => x !== a))} /> {NOMBRE_AREA[a]}</label>
          ))}
          {habilitadas !== null && !sinAreas && elegidas.length === 0 && <p className="cnt-nota">Elegí al menos un área.</p>}
        </fieldset>
        <button type="submit" className="cnt-accion primaria" disabled={!puedeGenerar}>{generando ? 'Generando…' : 'Generar código'}</button>
        {codigo && (
          <div className="cnt-codigo-grande" role="status">
            <small className="cnt-codigo-para" data-testid="codigo-para">Código para: {codigo.nombre}</small>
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

/** El link de «Satori Conteo» para instalar en la tablet o el celular (ícono propio, daruma amarillo). */
function AppConteoLink() {
  const link = linkAparato()
  const [copiado, setCopiado] = useState(false)
  return (
    <div className="cnt-app-link" data-testid="app-conteo-link">
      <span className="cnt-etq">App de conteo (Satori Conteo)</span>
      <code>{link}</code>
      <p className="cnt-nota">Abrilo en la tablet y tocá Compartir → Agregar a inicio.</p>
      <p className="cnt-nota">En Android: menú ⋮ → Instalar app. Queda un ícono amarillo que abre directo en el conteo.</p>
      {typeof navigator !== 'undefined' && navigator.clipboard && (
        <button type="button" className="cnt-link" onClick={() => void navigator.clipboard.writeText(link).then(() => setCopiado(true), () => {})}>
          {copiado ? 'Link copiado' : 'Copiar link'}
        </button>
      )}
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
