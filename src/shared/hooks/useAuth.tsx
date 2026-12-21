import { createContext, useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { User, Session } from '@supabase/supabase-js'
import { supabase, withTimeout, AUTH_OP_TIMEOUT_MS } from '../api/supabase'
import type { Profile } from '../types/database'
import { olvidarPendienteCumple } from '../../modules/club/cumplePendiente'
import { avisoCerrarSesion, borrarLecturaSesion, borrarUsuario, pendientesDeUsuario } from '../../modules/recetario/jefe/almacenJefe'

interface AuthContextType {
  user: User | null
  session: Session | null
  profile: Profile | null
  loading: boolean
  signIn: (email: string, password: string) => Promise<{ error: string | null }>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthContextType | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)

  const loadProfile = async (userId: string) => {
    // DIAG SOLO-STAGING (DCE en prod): si __satoriDiag.armBootHang('loadProfile') armó el flag one-shot,
    // forzamos UN withTimeout vencido sobre una promesa colgada y retornamos SIN setear profile (queda
    // null, NO reintenta-y-carga el perfil real) → PrivateRoute → /login → PublicRoute muestra el form
    // (sin parpadeo/loop). Reproduce a pedido el caso del loop-fix. En prod este bloque se elimina por DCE.
    if (import.meta.env.VITE_APP_ENV === 'staging') {
      if (sessionStorage.getItem('satori-diag-boot-hang') === 'loadProfile') {
        sessionStorage.removeItem('satori-diag-boot-hang')   // one-shot
        console.warn('[diag-repro] BOOT HANG: loadProfile colgado')
        await withTimeout(new Promise<null>(() => { /* nunca settlea */ }), AUTH_OP_TIMEOUT_MS, 'loadProfile (bootstrap)', null)
        return   // NO setea profile → queda null
      }
    }
    // El SELECT a profiles también puede colgarse sobre el socket zombi tras suspensión (getSession
    // pudo volver rápido con sesión cacheada). CON tope + 1 reintento: si ambos vencen, dejamos profile
    // en null (NO seteamos) y retornamos → el .then del bootstrap resuelve igual → .finally baja loading
    // → PrivateRoute manda a /login (el relogueo recarga el perfil). Cierra el 2º camino al splash eterno.
    const fetchProfile = () => {
      const q = supabase.from('profiles').select('*').eq('id', userId).single()
      return withTimeout(
        Promise.resolve(q),
        AUTH_OP_TIMEOUT_MS,
        'loadProfile (bootstrap)',
        { data: null, error: null } as unknown as Awaited<typeof q>,
      )
    }
    let { data, error } = await fetchProfile()
    if (!data && !error) ({ data, error } = await fetchProfile())   // venció (fallback) → 1 reintento
    if (error) { console.error('Error cargando perfil:', error); return }
    if (!data) return   // venció dos veces (sin error real) → profile queda null
    setProfile(data)
  }

  useEffect(() => {
    // getSession del bootstrap CON tope: tras suspensión larga el fetch puede quedar sobre el socket
    // zombi y NUNCA settlear → el .finally(setLoading(false)) no corría → splash 祭 eterno (pantalla
    // negra). withTimeout NO rechaza: RESUELVE con sesión nula al vencer → setUser(null) → loading=false
    // → RequireAuth manda a /login. (Ver HANG-RCA-2; la máquina de 3 estados de supabase.ts no cubría
    // esta capa de arranque.) NO confundir con el caso "getSession FALLA", que ya cubría el .catch.
    // DIAG SOLO-STAGING (DCE en prod): si __satoriDiag.armBootHang('getSession') armó el flag one-shot,
    // forzamos que el getSession del bootstrap se cuelgue → el withTimeout de abajo vence a los 8s →
    // sesión null → /login. NO cambia el flujo normal. En prod (VITE_APP_ENV!=='staging') se elimina por DCE.
    let bootSessionP = supabase.auth.getSession()
    if (import.meta.env.VITE_APP_ENV === 'staging') {
      if (sessionStorage.getItem('satori-diag-boot-hang') === 'getSession') {
        sessionStorage.removeItem('satori-diag-boot-hang')   // one-shot
        console.warn('[diag-repro] BOOT HANG: getSession colgado')
        bootSessionP = new Promise<never>(() => { /* nunca settlea */ }) as unknown as typeof bootSessionP
      }
    }
    withTimeout(
      bootSessionP,
      AUTH_OP_TIMEOUT_MS,
      'getSession (bootstrap useAuth)',
      { data: { session: null }, error: null },
    )
      .then(async ({ data: { session } }) => {
        setSession(session)
        setUser(session?.user ?? null)
        if (session?.user) await loadProfile(session.user.id)
      })
      .catch(err => console.error('getSession error:', err))
      .finally(() => {
        setLoading(false)
        // Señal para el SW-WATCHDOG de index.html: el bootstrap resolvió (con o sin
        // sesión) — la app NO está colgada, no hace falta auto-sanar el service worker.
        ;(window as unknown as { __satoriBootOk?: boolean }).__satoriBootOk = true
      })

    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, session) => {
        // Club (mig 290 ronda 3): el saludo de cumpleaños pendiente guardado en el teléfono no sobrevive al cierre de sesión
        // Recetario PR 4: las recetas guardadas para leer sin señal tampoco. Si la sesión venció sola, lo que quedó sin enviar
        // espera a que vuelva ese usuario (la clave es suya)
        if (event === 'SIGNED_OUT') { olvidarPendienteCumple(); borrarLecturaSesion() }
        setSession(session)
        setUser(session?.user ?? null)
        if (session?.user) { await loadProfile(session.user.id) }
        else { setProfile(null) }
        // INITIAL_SESSION fires before getSession() refreshes the token.
        // Let getSession().finally() own the initial loading=false so we
        // always clear loading with a valid, refreshed session (and profile).
        if (event !== 'INITIAL_SESSION') setLoading(false)
      }
    )
    return () => subscription.unsubscribe()
  }, [])

  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) return { error: error.message }
    return { error: null }
  }

  const signOut = async () => {
    // Recetario PR 4: lo guardado de recetas se borra al salir; si algo quedó sin enviar, la persona lo sabe antes y decide
    if (user) {
      const sinEnviar = pendientesDeUsuario(user.id)
      if (sinEnviar.length > 0 && !window.confirm(avisoCerrarSesion(sinEnviar))) return
      borrarUsuario(user.id)
    }
    olvidarPendienteCumple()
    await supabase.auth.signOut()
  }

  return (
    <AuthContext.Provider value={{ user, session, profile, loading, signIn, signOut }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth debe usarse dentro de AuthProvider')
  return context
}
