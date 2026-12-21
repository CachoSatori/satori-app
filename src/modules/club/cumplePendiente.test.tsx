// @vitest-environment happy-dom
// Mig 290 ronda 3: el saludo de cumpleaños pendiente guardado en el teléfono se borra al cerrar sesión (useAuth), tanto
// con «Cerrar sesión» como con un SIGNED_OUT que llega solo (sesión vencida, signOut local forzado). Y solo vale para el
// usuario y el local que lo dejaron.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, act } from '@testing-library/react'
import { CLAVE_PENDIENTE, leerPendiente, nuevaPendiente, pendienteDe } from './cumplePendiente'

const H = vi.hoisted(() => ({
  emitir: null as null | ((ev: string, s: unknown) => Promise<void> | void),
  signOut: vi.fn(async () => ({ error: null })),
}))
vi.mock('../../shared/api/supabase', () => ({
  AUTH_OP_TIMEOUT_MS: 1000,
  withTimeout: <T,>(p: Promise<T>) => p,
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: null }, error: null }),
      onAuthStateChange: (cb: (ev: string, s: unknown) => void) => { H.emitir = cb; return { data: { subscription: { unsubscribe() { /* noop */ } } } } },
      signOut: H.signOut,
    },
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: null, error: null }) }) }) }),
  },
}))
import { AuthProvider, useAuth } from '../../shared/hooks/useAuth'

const guardar = () => localStorage.setItem(CLAVE_PENDIENTE, JSON.stringify(nuevaPendiente('m1', 'Ana', 'u1', 'local-prueba')))

describe('pendiente del saludo de cumpleaños', () => {
  beforeEach(() => { localStorage.clear(); H.emitir = null })
  it('solo para el mismo usuario y el mismo local; sin usuario o sin local, nunca', () => {
    const p = nuevaPendiente('m1', 'Ana', 'u1', 'L1')
    expect(pendienteDe(p, 'u1', 'L1')).toBe(true)
    expect(pendienteDe(p, 'u2', 'L1')).toBe(false)
    expect(pendienteDe(p, 'u1', 'L2')).toBe(false)
    expect(pendienteDe(p, null, 'L1')).toBe(false)
    expect(pendienteDe(p, 'u1', null)).toBe(false)
  })
  it('una pendiente del formato viejo (sin usuario ni local) no se lee', () => {
    localStorage.setItem(CLAVE_PENDIENTE, JSON.stringify({ miembro: 'm1', nombre: 'Ana', en: Date.now() }))
    expect(leerPendiente()).toBeNull()
    guardar()
    expect(leerPendiente()).toMatchObject({ miembro: 'm1', usuario: 'u1', local: 'local-prueba' })
  })
  it('un SIGNED_OUT que llega solo la borra; otro evento no', async () => {
    render(<AuthProvider><span /></AuthProvider>)
    guardar()
    await act(async () => { await H.emitir!('TOKEN_REFRESHED', null) })
    expect(localStorage.getItem(CLAVE_PENDIENTE)).not.toBeNull()
    await act(async () => { await H.emitir!('SIGNED_OUT', null) })
    expect(localStorage.getItem(CLAVE_PENDIENTE)).toBeNull()
  })
  it('«Cerrar sesión» (signOut de useAuth) la borra aunque el evento no llegue', async () => {
    let salir: (() => Promise<void>) | null = null
    function Boton() { salir = useAuth().signOut; return null }
    render(<AuthProvider><Boton /></AuthProvider>)
    guardar()
    await act(async () => { await salir!() })
    expect(H.signOut).toHaveBeenCalled()
    expect(localStorage.getItem(CLAVE_PENDIENTE)).toBeNull()
  })
})
