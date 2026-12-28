// La imagen que va al grupo: lo publicado y cubierto, y NADA de horas totales, topes, avisos, quién era ni celdas sin cubrir.
import { describe, expect, it, vi } from 'vitest'
import { compartirSemana, datosImagen } from './imagenSemana'
import type { Turno } from './tipos'

const L = '2027-01-04'
const t = (id: string, dia: string, empleado_id: string | null, x: Partial<Turno> = {}): Turno => ({ id, dia, puesto_id: 'salon', entrada: '18:00', salida: '23:00', tipo: 'normal', plaza: 1, empleado_id, ...x })
const v = {
  lunes: L, puestos: [{ id: 'salon', area: 'salon' as const, nombre: 'Salón', orden: 1 }, { id: 'caja', area: 'caja' as const, nombre: 'Caja', orden: 2 }],
  personas: [{ id: 'ana', nombre: 'Ana Ficticia' }, { id: 'beto', nombre: 'Beto Ficticio' }],
  // Ana con siete turnos: hay aviso en la pantalla, no en la imagen
  turnos: [0, 1, 2, 3, 4, 5, 6].map(i => t(`a${i}`, `2027-01-${String(4 + i).padStart(2, '0')}`, 'ana')).concat(t('b', L, 'beto', { plaza: 2 }), t('c', L, null, { plaza: 3, era: 'Dani Ficticio' }), t('d', L, null, { puesto_id: 'caja' }), t('e', L, 'beto', { entrada: '11:00', salida: '16:00', tipo: 'on_call' })),
}

describe('la imagen de la semana', () => {
  const d = datosImagen(v, 'Local Uno', 'al dom 3, 20:15')
  it('dice local, semana, días, puesto, horario y nombres cortos; dos personas en la misma celda', () => {
    expect(d).toMatchObject({ titulo: 'Horario · Local Uno', semana: 'Semana 4–10 ene' })
    expect(d.dias.map(x => x.letra + x.numero)).toEqual(['L4', 'M5', 'X6', 'J7', 'V8', 'S9', 'D10'])
    expect(d.bloques.map(b => [b.titulo, b.filas.map(f => [f.titulo, f.sub])])).toEqual([['Mañana', [['Salón', '11–16 on call']]], ['Tarde y noche', [['Salón', '18–23']]]])
    expect(d.bloques[1].filas[0].celdas[0]).toEqual(['Ana', 'Beto'])
  })
  it('sin totales, avisos, vacíos ni quien ya no está', () => {
    expect(JSON.stringify(d)).not.toMatch(/ h\b|turnos|máximo|⚠|cubrir|Dani|Caja|35/)
  })
  it('cancelar el menú de compartir no baja nada', async () => {
    const share = vi.fn(async () => { throw Object.assign(new Error('x'), { name: 'AbortError' }) })
    const ctx = new Proxy({}, { get: (_, p) => (p === 'measureText' ? () => ({ width: 10 }) : () => undefined), set: () => true })
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx, toBlob: (f: (b: Blob) => void) => f(new Blob(['x'])) }) })
    try { expect(await compartirSemana(d, 'x.png', { share, canShare: () => true } as unknown as Navigator)).toBe('cancelada') } finally { vi.unstubAllGlobals() }
    expect(share).toHaveBeenCalledTimes(1)
  })
})
