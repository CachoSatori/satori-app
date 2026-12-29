// Inventario · /conteo (sin la barra final: /conteo/ es «Satori Conteo», la app de la tablet). Desde el 28-dic no se cuenta con la
// sesión de la app (decisión del dueño): se cuenta en la tablet. Un link guardado dice eso y, a quien los ve, lo lleva a «Ver
// conteos». Lo que haya quedado sin enviar en este aparato sale o se muestra acá (ColaSesion).
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../../../shared/hooks/useAuth'
import { RUTA_VER_CONTEOS } from '../../../shared/layout/pendientes'
import { carpetaConteo } from '../../../conteoApp/rutaConteo'
import { leerCredencial } from './almacenAparato'
import { ColaSesion } from './ColaSesion'
import { subsDeRol } from './conteoLogica'

export default function ConteoSesionPagina() {
  const { profile } = useAuth()
  const navigate = useNavigate()
  if (!profile) return <div className="module-loading"><span className="loading-mark">庫</span></div>
  const enlace = { color: 'var(--c-oro-texto)', fontWeight: 600 }
  return (
    <div className="vt-module">
      <div className="vt-module-header">
        <div style={{ fontFamily: 'var(--font-serif)', fontSize: '1.15rem', fontWeight: 600, color: 'var(--c-oro-texto)' }}>庫 Conteo</div>
        <button className="cash-back-btn" style={{ borderColor: 'var(--c-linea)', color: 'var(--c-gris)' }} onClick={() => navigate('/')}>← Inicio</button>
      </div>
      <div className="vt-content" data-testid="conteo-en-tablet" style={{ padding: '2rem 1.5rem', maxWidth: 560 }}>
        <div style={{ fontFamily: 'var(--font-serif)', fontSize: '1.05rem', color: 'var(--c-oro-texto)', marginBottom: '0.5rem' }}>El conteo se hace en la tablet</div>
        <p style={{ fontSize: '0.85rem', lineHeight: 1.5, marginBottom: '1rem' }}>Barra y Cocina se cuentan en la tablet del local, con «Satori Conteo».</p>
        {leerCredencial() && <p style={{ marginBottom: '1rem' }}><a href={carpetaConteo(import.meta.env.BASE_URL)} style={enlace}>Este aparato está habilitado: contar acá →</a></p>}
        {subsDeRol(profile.role).includes('revision')
          ? <Link to={RUTA_VER_CONTEOS} style={enlace}>Ver conteos →</Link>
          : <Link to="/" style={enlace}>Ir al Inicio →</Link>}
      </div>
      <ColaSesion key={profile.id} usuario={profile.id} rol={profile.role} />
    </div>
  )
}
