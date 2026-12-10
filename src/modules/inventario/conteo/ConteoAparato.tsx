// Inventario C2 · el conteo en el aparato del local (tablet o celular), por link aparte y SIN sesión.
// La primera vez pide el código de 10 minutos que genera el owner o el manager y guarda la credencial en el aparato.
// Después abre directo en el conteo. Instalado como app (PWA) abre acá: manifiesto propio con esta ruta de inicio.
import { useEffect, useMemo, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { aparatoActivar, aparatoCatalogo, aparatoEnviar, aparatoVezPasada } from '../../../shared/api/invConteo'
import { ConteoFlujo, type FuenteConteo } from './ConteoFlujo'
import { almacenLocal, CLAVE_COLA } from './colaConteo'
import { guardarCredencial, hayStorage, leerCredencial, olvidarCredencial, type CredencialAparato } from './almacenAparato'
import { NOMBRE_AREA } from './conteoLogica'
import './conteo.css'

const RUTA_MANIFIESTO = 'conteo.webmanifest'

/** Mientras se está en esta ruta, el manifiesto es el del conteo (instalar desde acá abre directo en el conteo). */
function useManifiestoConteo() {
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')
    if (!link) return
    const antes = link.getAttribute('href')
    link.setAttribute('href', `${import.meta.env.BASE_URL}${RUTA_MANIFIESTO}`)
    return () => { if (antes !== null) link.setAttribute('href', antes) }
  }, [])
}

export default function ConteoAparato() {
  useManifiestoConteo()
  const [cred, setCred] = useState<CredencialAparato | null>(() => leerCredencial())
  const [habilitarOtra, setHabilitarOtra] = useState(false)

  useEffect(() => { document.title = 'Satori · Conteo' }, [])

  return (
    <div className="cnt-aparato">
      <header className="cnt-barra">
        <span className="cnt-kanji">庫</span>
        <span>Conteo{cred ? ` · ${cred.nombre}` : ''}</span>
      </header>
      {!cred || habilitarOtra ? (
        <Activar onListo={c => { setCred(c); setHabilitarOtra(false) }} onCancelar={cred ? () => setHabilitarOtra(false) : undefined} />
      ) : (
        <ConAparato cred={cred} onRehabilitar={() => setHabilitarOtra(true)} />
      )}
    </div>
  )
}

function ConAparato({ cred, onRehabilitar }: { cred: CredencialAparato; onRehabilitar: () => void }) {
  const [noHabilitado, setNoHabilitado] = useState(false)
  const fuente = useMemo<FuenteConteo>(() => ({
    modo: 'aparato', local: cred.local, areas: cred.areas, almacen: almacenLocal(CLAVE_COLA),
    catalogo: async area => {
      const r = await aparatoCatalogo(cred.credencial, area)
      if (!r.ok && r.code === '42501' && /no está habilitado/i.test(r.error)) setNoHabilitado(true)
      return r
    },
    vezPasada: (lugar, producto, valor) => aparatoVezPasada(cred.credencial, lugar, producto, valor),
    enviar: item => aparatoEnviar(cred.credencial, item.envio),
  }), [cred])
  return (
    <>
      {noHabilitado && (
        <div className="cnt-mensaje">
          <Aviso tipo="error" titulo="Este aparato ya no está habilitado.">
            Pedile al gerente un código nuevo. Lo que quedó sin enviar no se borra: sale cuando el aparato vuelva a estar habilitado.
          </Aviso>
          <button type="button" className="cnt-accion" onClick={onRehabilitar}>Tengo un código nuevo</button>
        </div>
      )}
      <ConteoFlujo fuente={fuente} />
    </>
  )
}

function Activar({ onListo, onCancelar }: { onListo: (c: CredencialAparato) => void; onCancelar?: () => void }) {
  const [codigo, setCodigo] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const storage = hayStorage()

  async function activar(e: React.FormEvent) {
    e.preventDefault()
    const c = codigo.replace(/[\s-]/g, '').toUpperCase()
    if (c.length !== 8) { setError('El código tiene 8 letras y números.'); return }
    setEnviando(true); setError(null)
    const r = await aparatoActivar(c)
    setEnviando(false)
    if (!r.ok) { setError(r.error); return }
    olvidarCredencial()
    const cred: CredencialAparato = { credencial: r.data.credencial, local: r.data.local, areas: r.data.areas, nombre: r.data.nombre, vence_en: r.data.vence_en }
    if (!guardarCredencial(cred)) { setError('Este navegador no deja guardar la habilitación (¿modo privado?). Abrí el link en el navegador normal.'); return }
    onListo(cred)
  }

  return (
    <form className="cnt est cnt-paso" onSubmit={activar}>
      <h2 className="cnt-titulo">Habilitar este aparato</h2>
      <p className="cnt-nota">Pedile al gerente el código para contar. Vale 10 minutos y se usa una sola vez.</p>
      {!storage && <Aviso tipo="error" titulo="Este navegador no guarda datos (¿modo privado?).">Abrí el link en el navegador normal.</Aviso>}
      <label className="cnt-etq" htmlFor="cnt-codigo">Código</label>
      <input id="cnt-codigo" className="cnt-codigo" value={codigo} autoComplete="off" autoCapitalize="characters"
        spellCheck={false} maxLength={12} inputMode="text" onChange={e => setCodigo(e.target.value)} />
      {error && <Aviso tipo="error" titulo={error} />}
      <div className="cnt-pie">
        {onCancelar && <button type="button" className="cnt-accion texto" onClick={onCancelar}>Cancelar</button>}
        <button type="submit" className="cnt-accion primaria" disabled={enviando || !storage}>{enviando ? 'Habilitando…' : 'Habilitar'}</button>
      </div>
      <p className="cnt-nota">Áreas posibles: {Object.values(NOMBRE_AREA).join(' y ')}. El gerente elige cuáles al generar el código.</p>
    </form>
  )
}
