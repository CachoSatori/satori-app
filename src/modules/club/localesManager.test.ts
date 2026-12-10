// 170/243: el selector de local del Club le ofrece a cada rol solo sus locales (club_mis_locales, 243; sin local,
// ninguno); owner y contador, todos.
import { describe, expect, it, vi } from 'vitest'

const rpc = vi.fn()
const select = vi.fn()
vi.mock('../../shared/api/supabase', () => ({
  supabase: {
    rpc: (...a: unknown[]) => rpc(...a),
    from: () => ({ select: () => ({ order: () => select() }) }),
  },
}))

import { asegurarLocalParaRol, elegirLocal, getLocalesClubParaRol, localActual, localesParaRol, type LocalClub } from '../../shared/api/club'

const A: LocalClub = { id: 'local-a', nombre: 'Local A', activo: true }
const B: LocalClub = { id: 'local-b', nombre: 'Local B', activo: true }
const C: LocalClub = { id: 'local-c', nombre: 'Local C', activo: false }

describe('localesParaRol', () => {
  it('manager: solo los de mis_locales', () => {
    expect(localesParaRol([A, B, C], 'manager', ['local-b'])).toEqual([B])
    expect(localesParaRol([A, B, C], 'manager', ['local-a', 'local-c'])).toEqual([A, C])
  })
  it('manager sin locales (o sin respuesta): ninguno', () => {
    expect(localesParaRol([A, B], 'manager', [])).toEqual([])
    expect(localesParaRol([A, B], 'manager', null)).toEqual([])
  })
  it('owner y contador: todos', () => {
    for (const rol of ['owner', 'contador']) expect(localesParaRol([A, B, C], rol, [])).toEqual([A, B, C])
  })
  it('243: cajero, salonero y sin rol: solo los suyos; sin local, ninguno (D-G28-3)', () => {
    for (const rol of ['cajero', 'salonero', null, undefined]) {
      expect(localesParaRol([A, B, C], rol, ['local-a'])).toEqual([A])
      expect(localesParaRol([A, B, C], rol, [])).toEqual([])
      expect(localesParaRol([A, B, C], rol, null)).toEqual([])
    }
    expect(localesParaRol([A, B, C], 'cajero', ['local-a', 'local-b'])).toEqual([A, B])
  })
})

describe('getLocalesClubParaRol', () => {
  const filas = { data: [A, B].map(l => ({ location_id: l.id, nombre: l.nombre, club_activo: l.activo })), error: null }
  it('manager: pide club_mis_locales y filtra', async () => {
    rpc.mockReset(); select.mockResolvedValue(filas); rpc.mockResolvedValue({ data: ['local-a'], error: null })
    expect(await getLocalesClubParaRol('manager')).toEqual([A])
    expect(rpc).toHaveBeenCalledWith('club_mis_locales', {})
  })
  it('243: cajero también: pide club_mis_locales y filtra (sin local → ninguno)', async () => {
    rpc.mockReset(); select.mockResolvedValue(filas); rpc.mockResolvedValue({ data: ['local-b'], error: null })
    expect(await getLocalesClubParaRol('cajero')).toEqual([B])
    expect(rpc).toHaveBeenCalledWith('club_mis_locales', {})
    rpc.mockResolvedValue({ data: [], error: null })
    expect(await getLocalesClubParaRol('cajero')).toEqual([])
  })
  it('contador: no pide club_mis_locales y ve todos', async () => {
    rpc.mockReset(); select.mockResolvedValue(filas)
    expect(await getLocalesClubParaRol('contador')).toEqual([A, B])
    expect(rpc).not.toHaveBeenCalled()
  })
  it('owner: no pide mis_locales y ve todos', async () => {
    rpc.mockReset(); select.mockResolvedValue(filas)
    expect(await getLocalesClubParaRol('owner')).toEqual([A, B])
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe('asegurarLocalParaRol (Inicio)', () => {
  const filas = { data: [A, B].map(l => ({ location_id: l.id, nombre: l.nombre, club_activo: l.activo })), error: null }
  it('manager con un local ajeno recordado: pasa a uno suyo', async () => {
    rpc.mockReset(); select.mockResolvedValue(filas); rpc.mockResolvedValue({ data: ['local-b'], error: null })
    elegirLocal('local-a')
    await asegurarLocalParaRol('manager')
    expect(localActual()).toBe('local-b')
  })
  it('manager con su local recordado: no lo cambia', async () => {
    rpc.mockReset(); select.mockResolvedValue(filas); rpc.mockResolvedValue({ data: ['local-a', 'local-b'], error: null })
    elegirLocal('local-a')
    await asegurarLocalParaRol('manager')
    expect(localActual()).toBe('local-a')
  })
  it('243: cajero con un local ajeno recordado (tablet compartida): pasa al suyo', async () => {
    rpc.mockReset(); select.mockResolvedValue(filas); rpc.mockResolvedValue({ data: ['local-b'], error: null })
    elegirLocal('local-a')
    await asegurarLocalParaRol('cajero')
    expect(localActual()).toBe('local-b')
  })
  it('owner: no consulta ni cambia nada', async () => {
    rpc.mockReset(); select.mockReset()
    elegirLocal('local-a')
    await asegurarLocalParaRol('owner')
    expect(localActual()).toBe('local-a')
    expect(rpc).not.toHaveBeenCalled(); expect(select).not.toHaveBeenCalled()
  })
})
