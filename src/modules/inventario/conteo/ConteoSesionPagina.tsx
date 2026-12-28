// Inventario C2 · /conteo: contar con sesión y «Lugares» para quien no entra a Inventario (jefes de área y personal).
// En PAUSA como el resto de Inventario C2: hasta la validación física, solo el owner que prendió «Ver pantallas en
// pausa» (Admin → Locales) en algún local la ve; el resto ve el aviso. No es un permiso: la base decide cada acción.
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../../../shared/hooks/useAuth'
import { getLocalesCorreo } from '../../../shared/api/locales'
import { AVISO_PAUSA_TEXTO, AVISO_PAUSA_TITULO, puedeVerPausa } from '../../../shared/pantallasPausa'
import { rutaPedir } from '../../../shared/layout/pendientes'
import InvConteos from './InvConteos'
import { conteoVisible } from './conteoVisible'

export default function ConteoSesionPagina() {
  const { profile } = useAuth()
  const navigate = useNavigate()
  const rol = profile?.role ?? ''
  const [locales, setLocales] = useState<string[] | null>(puedeVerPausa(rol) ? null : [])
  useEffect(() => {
    if (!puedeVerPausa(rol)) return
    let vivo = true
    getLocalesCorreo().then(ls => { if (vivo) setLocales(ls.map(l => l.id)) }).catch(() => { if (vivo) setLocales([]) })
    return () => { vivo = false }
  }, [rol])

  if (locales === null) return <div className="module-loading"><span className="loading-mark">庫</span></div>
  const visible = conteoVisible(rol, profile?.id, locales)
  return (
    <div className="vt-module">
      <div className="vt-module-header">
        <div style={{ fontFamily: 'var(--font-serif)', fontSize: '1.15rem', fontWeight: 600, color: 'var(--c-oro-texto)' }}>庫 Conteo</div>
        <button className="cash-back-btn" style={{ borderColor: 'var(--c-linea)', color: 'var(--c-gris)' }} onClick={() => navigate('/')}>← Inicio</button>
      </div>
      {visible ? <InvConteos rol={rol} usuario={profile?.id ?? ''} irAPedir={l => navigate(rutaPedir(l))} /> : (
        <div className="vt-content" role="status" data-testid="aviso-pausa" style={{ padding: '2rem 1.5rem', maxWidth: 560 }}>
          <div style={{ fontFamily: 'var(--font-serif)', fontSize: '1.05rem', color: 'var(--c-oro-texto)', marginBottom: '0.5rem' }}>⏸ {AVISO_PAUSA_TITULO}</div>
          <p style={{ fontSize: '0.85rem', lineHeight: 1.5, marginBottom: '1rem' }}>{AVISO_PAUSA_TEXTO}</p>
          <Link to="/" style={{ color: 'var(--c-oro-texto)', fontWeight: 600 }}>Ir al Inicio →</Link>
        </div>
      )}
    </div>
  )
}
