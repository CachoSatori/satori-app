// @vitest-environment happy-dom
// E15a: los «Confirmar» de Caja → Pendientes que esperan turno no salen a nombre de otro usuario. Ids ficticios.
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'

const H = vi.hoisted(() => ({ evento: null as null | ((e: string, s: unknown) => void) }))
vi.mock('../api/supabase', () => ({
  AUTH_OP_TIMEOUT_MS: 8000, withTimeout: (p: Promise<unknown>) => p,
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: 'usuario-1' } } }, error: null }),
      onAuthStateChange: (f: (e: string, s: unknown) => void) => { H.evento = f; return { data: { subscription: { unsubscribe() {} } } } },
    },
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'x' }, error: null }) }) }) }),
  },
}))
import { AuthProvider, useAuth } from './useAuth'
import { encolarConfirmacion } from '../../modules/cash/filaConfirmar'
function Quien() { const { user } = useAuth(); return <p>{user?.id ?? 'nadie'}</p> }
afterEach(cleanup)

it.each([['SIGNED_OUT', null], ['SIGNED_IN', { user: { id: 'usuario-2' } }], ['TOKEN_REFRESHED', { user: { id: 'usuario-1' } }]])(
  '%s: la fila se vacía solo si cambia el usuario', async (evento, sesion) => {
    render(<AuthProvider><Quien /></AuthProvider>); await screen.findByText('usuario-1')
    let soltar: (r: { ok: true }) => void = () => {}
    const segunda = vi.fn(async () => ({ ok: true as const }))
    encolarConfirmacion('p1', () => new Promise(r => { soltar = r }))
    encolarConfirmacion('p2', segunda)
    await act(async () => { H.evento!(evento, sesion) })
    await act(async () => { soltar({ ok: true }) })
    expect(segunda).toHaveBeenCalledTimes(evento === 'TOKEN_REFRESHED' ? 1 : 0)
  })
