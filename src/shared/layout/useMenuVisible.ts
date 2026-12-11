// ¿Se muestra el menú global (rediseño B3)? Lo usan el shell y el botón 🏠 flotante de App.tsx.
import { useLocation } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { debeCambiarPassword } from '../api/altaEmpleado'
import { llevaMenu } from './modulos'

/**
 * Rutas sin menú: las públicas y Pulso, que se abre como experiencia propia (decisión del dueño, 30-nov), con la misma
 * sesión y los mismos roles (PrivateRoute en App.tsx) y su propio «Volver a la app». `/aparato/conteo` (Inventario C2):
 * el conteo en la tablet del local, sin sesión, pantalla propia.
 */
export const SIN_MENU = ['/login', '/registro', '/pulso', '/aparato/conteo']
/** Rutas sin menú que además no llevan el botón 🏠 flotante (tienen su propio «volver»). */
export const SIN_BOTON_INICIO = ['/pulso', '/aparato/conteo']

export function useMenuVisible(): boolean {
  const { user, profile, loading } = useAuth()
  const { pathname } = useLocation()
  if (loading || !user || !profile || !profile.is_active) return false
  if (debeCambiarPassword(user)) return false
  if (SIN_MENU.includes(pathname)) return false
  return llevaMenu(profile.role)
}

