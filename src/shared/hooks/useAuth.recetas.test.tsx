// @vitest-environment happy-dom
// Recetario PR 4 (hallazgo 8 de la verificación de 433402ed): cerrar sesión borra las recetas guardadas de ESE usuario, y si
// algo quedó sin enviar la persona lo sabe antes. Nombres e ids ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const H = vi.hoisted(() => ({ signOut: vi.fn(async () => ({ error: null })), evento: null as null | ((e: string, s: unknown) => void) }))
vi.mock('../api/supabase', () => ({
  AUTH_OP_TIMEOUT_MS: 8000, withTimeout: (p: Promise<unknown>) => p,
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: 'usuario-1' } } }, error: null }),
      onAuthStateChange: (f: (e: string, s: unknown) => void) => { H.evento = f; return { data: { subscription: { unsubscribe() {} } } } },
      signOut: H.signOut,
    },
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'usuario-1' }, error: null }) }) }) }),
  },
}))
import { AuthProvider, useAuth } from './useAuth'
import { guardarLista, guardarRev, leerRev, type Donde, type RevGuardada } from '../../modules/recetario/jefe/almacenJefe'
import type { DatosJefe } from '../../modules/recetario/jefe/jefeLogica'

const donde = (quien: string): Donde => ({ modo: 'sesion', quien, local: 'local-ficticio', area: 'cocina' })
const rev = (estado: RevGuardada['estado']): RevGuardada => ({ v: 2, id: 'p1', nombre: 'Plato ficticio', estado, porSenal: true, accion: 'asi_lo_hacemos', base: 'x', intentos: [], actualizado: 'x',
  rev: { lineas: [], rinde: null, rindeHueco: false, rindeDicho: null, rindeDeEncuesta: false } })
const LISTA = { local: 'local-ficticio', area: 'cocina', jefes: [], fichas: [], resumen: null, insumos: [], preparaciones: [] } as DatosJefe
const guardadas = (quien: string) => Object.keys(localStorage).filter(k => k.startsWith('rec.jefe.') && k.includes(`:${quien}:`))
function Salir() { const { user, signOut } = useAuth(); return user ? <button onClick={signOut}>Salir</button> : null }

beforeEach(() => { localStorage.clear(); for (const q of ['usuario-1', 'usuario-2']) guardarLista(donde(q), LISTA) })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks() })
const salir = async () => { render(<AuthProvider><Salir /></AuthProvider>); await userEvent.setup().click(await screen.findByRole('button', { name: 'Salir' })) }

describe('cerrar sesión y las recetas guardadas', () => {
  it('sin nada pendiente: borra lo de ese usuario, no lo de otro, y no pregunta', async () => {
    const confirmar = vi.fn(() => true); vi.stubGlobal('confirm', confirmar)
    guardarRev(donde('usuario-1'), 'r1', rev('enviada'))
    await salir()
    await waitFor(() => expect(H.signOut).toHaveBeenCalledTimes(1))
    expect(confirmar).not.toHaveBeenCalled()
    expect(guardadas('usuario-1')).toEqual([]); expect(guardadas('usuario-2')).toHaveLength(1)
  })
  it('con algo sin enviar: lo nombra y pregunta; si dice que no, no cierra ni borra', async () => {
    const confirmar = vi.fn<(t: string) => boolean>(() => false); vi.stubGlobal('confirm', confirmar)
    guardarRev(donde('usuario-1'), 'r1', rev('sin_enviar'))
    await salir()
    expect(confirmar.mock.calls[0][0]).toMatch(/una receta corregida sin enviar.*Plato ficticio/)
    expect(H.signOut).not.toHaveBeenCalled(); expect(leerRev(donde('usuario-1'), 'r1')).not.toBeNull()
  })
  it('con algo sin enviar y acepta: cierra y borra', async () => {
    vi.stubGlobal('confirm', () => true)
    guardarRev(donde('usuario-1'), 'r1', rev('borrador'))
    await salir()
    await waitFor(() => expect(H.signOut).toHaveBeenCalledTimes(1)); expect(guardadas('usuario-1')).toEqual([])
  })
  it('la sesión venció sola: se van las recetas para leer; lo sin enviar espera a ese usuario', async () => {
    guardarRev(donde('usuario-1'), 'r1', rev('sin_enviar')); guardarRev(donde('usuario-1'), 'r2', rev('enviada'))
    render(<AuthProvider><Salir /></AuthProvider>); await screen.findByRole('button', { name: 'Salir' })
    H.evento!('SIGNED_OUT', null)
    await waitFor(() => expect(guardadas('usuario-1')).toEqual(['rec.jefe.rev:sesion:usuario-1:local-ficticio:cocina:r1']))
    expect(guardadas('usuario-2')).toEqual([])
  })
})
