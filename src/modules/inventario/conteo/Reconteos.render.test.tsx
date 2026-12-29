// @vitest-environment happy-dom
// 323 · «Ver conteos» → pedir reconteo eligiendo productos o todo el lugar, sumar a un pedido abierto y ver antes → después. Datos ficticios.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PedirReconteo, ReconteosLugar, RetirarPedido } from './Reconteos'
import { parsearReconteos, pedidoVencido } from './reconteoLogica'
import type { EnvioRevision } from './revisionLogica'

const ENVIO = { id: 'e1', lugar_id: 'L1', lugar: 'Heladera', tipo: 'completo', estado: 'vigente', aprobado_en: null, reconteo: null } as unknown as EnvioRevision
const PRODUCTOS = [{ id: 'p1', nombre: 'Cerveza B', unidad: 'botella', contado: 47 }, { id: 'p2', nombre: 'Sake A', unidad: 'botella', contado: null }]
const fila = (x: object) => ({ pedido: 'a', lugar_id: 'L1', producto_id: 'p1', nombre: 'Cerveza B', unidad: 'botella', estado: 'pendiente', origen: 'gerencia', motivo: 'no cierra', antes: 47, pidio: 'Mana F.', pidio_en: '2026-12-28T16:00:00Z', ...x })
const montar = (p: { envio?: EnvioRevision; reconteos?: ReturnType<typeof parsearReconteos> | null; rol?: string } = {}) => {
  const onPedir = vi.fn(async () => true); render(<PedirReconteo rol={p.rol ?? 'manager'} envio={p.envio ?? ENVIO} productos={PRODUCTOS} reconteos={p.reconteos === undefined ? [] : p.reconteos} onPedir={onPedir} />)
  return { u: userEvent.setup(), onPedir }
}
const confirmar = () => screen.getByRole('button', { name: 'Confirmar reconteo' }) as HTMLButtonElement
afterEach(() => cleanup())

describe('pedir', () => {
  it('hay que elegir: algunos productos o todo el lugar', async () => {
    const { u, onPedir } = montar(); await u.click(screen.getByRole('button', { name: 'Pedir reconteo' })); await u.type(screen.getByLabelText(/Motivo/), 'no me cierra')
    expect(confirmar().disabled).toBe(true); await u.click(screen.getByLabelText('Solo algunos productos')); expect(confirmar().disabled).toBe(true)
    await u.click(screen.getByLabelText(/Cerveza B/)); await u.click(confirmar()); expect(onPedir).toHaveBeenCalledWith(ENVIO, 'no me cierra', ['p1'])
    await u.click(screen.getByRole('button', { name: 'Pedir reconteo' })); await u.type(screen.getByLabelText(/Motivo/), 'todo'); await u.click(screen.getByLabelText('Todo el lugar')); await u.click(confirmar())
    expect(onPedir).toHaveBeenLastCalledWith(ENVIO, 'todo')
  })
  it('con un pedido abierto se suman otros; lo ya pedido no se toca. Con todo pedido, no hay botón', async () => {
    const envio = { ...ENVIO, reconteo: { motivo: 'x', en: null, por: null } }
    const { u, onPedir } = montar({ envio, reconteos: parsearReconteos([fila({})]) }); await u.click(screen.getByRole('button', { name: 'Pedir reconteo de otros productos' })); await u.click(screen.getByLabelText('Solo algunos productos'))
    expect((screen.getByLabelText(/Cerveza B/) as HTMLInputElement).disabled).toBe(true); await u.click(screen.getByLabelText(/Sake A/)); await u.type(screen.getByLabelText(/Motivo/), 'este también'); await u.click(confirmar())
    expect(onPedir).toHaveBeenCalledWith(envio, 'este también', ['p2']); cleanup()
    montar({ envio, reconteos: parsearReconteos([fila({}), fila({ producto_id: 'p2' })]) }); expect(screen.queryByRole('button')).toBeNull()
  })
  it('en un lugar sin aprobar avisa, antes de pedir, que no vale nada hasta que lo recuenten y que mejor después del cierre; aprobado o ya pedido, no', async () => {
    const { u } = montar(); await u.click(screen.getByRole('button', { name: 'Pedir reconteo' })); const t = screen.getByTestId('aviso-traba').textContent
    expect(t).toContain('los 2 productos de Heladera no valen hasta que recuenten lo que pidas'); expect(t).toContain('después del cierre'); cleanup()
    const b = montar({ envio: { ...ENVIO, aprobado_en: '2026-12-28T18:00:00Z' } }); await b.u.click(screen.getByRole('button', { name: 'Pedir reconteo' })); expect(screen.queryByTestId('aviso-traba')).toBeNull()
  })
  it('una base sin la 323: como antes, todo el lugar y sin elegir; quien no es gerencia, nada', async () => {
    const { u, onPedir } = montar({ reconteos: null }); await u.click(screen.getByRole('button', { name: 'Pedir reconteo' })); expect(screen.queryByLabelText('Todo el lugar')).toBeNull()
    await u.type(screen.getByLabelText(/Motivo/), 'mirar'); await u.click(confirmar()); expect(onPedir).toHaveBeenCalledWith(ENVIO, 'mirar'); cleanup()
    montar({ rol: 'barman' }); expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('retirar el pedido', () => {
  const pedido = { ...ENVIO, reconteo: { motivo: 'x', en: null, por: null } }
  const poner = (envio: EnvioRevision = pedido, rol = 'contador', reconteos: ReturnType<typeof parsearReconteos> | null = parsearReconteos([fila({ estado: 'contado', despues: 50, conto: 'Ana P.', conto_en: '2026-12-28T17:00:00Z' }), fila({ producto_id: 'p2' })])) => {
    const onRetirar = vi.fn(async () => true); render(<RetirarPedido rol={rol} envio={envio} reconteos={reconteos} onRetirar={onRetirar} />); return { u: userEvent.setup(), onRetirar } }
  it('pregunta antes, dice qué queda valiendo y recién con «Sí» lo retira', async () => {
    const { u, onRetirar } = poner(); await u.click(screen.getByRole('button', { name: 'Retirar pedido' })); const t = screen.getByTestId('retirar-pedido').textContent
    expect(t).toContain('Valen los números que estaban. Lo que ya recontaron (1 producto) no entra. El lugar se puede aprobar.'); expect(onRetirar).not.toHaveBeenCalled()
    await u.click(screen.getByRole('button', { name: 'Cancelar' })); await u.click(screen.getByRole('button', { name: 'Retirar pedido' })); await u.click(screen.getByRole('button', { name: 'Sí, retirar' })); expect(onRetirar).toHaveBeenCalledTimes(1)
  })
  it('si el pedido reabrió el conteo, dice que sigue abierto y qué hacer', async () => {
    render(<RetirarPedido rol="owner" envio={pedido} reconteos={[]} reabierta="Barra" onRetirar={async () => true} />); await userEvent.setup().click(screen.getByRole('button', { name: 'Retirar pedido' }))
    expect(screen.getByTestId('retirar-reabierta').textContent).toBe('El conteo de Barra sigue abierto: el jefe tiene que tocar «Cerrar conteo» otra vez en la tablet.')
  })
  it('sin pedido, sin permiso o con una base sin la 323, no se ofrece', () => {
    poner(ENVIO); poner(pedido, 'barman'); poner(pedido, 'owner', null); expect(screen.queryByRole('button')).toBeNull()
  })
  it('queda quién lo retiró; vence dos días después de la fecha del conteo', () => {
    render(<ReconteosLugar reconteos={parsearReconteos([fila({ estado: 'retirado', despues: 50, conto: 'Ana P.', conto_en: '2026-12-28T17:00:00Z', retiro: 'Olga F.', retiro_en: '2026-12-30T17:00:00Z' })])} />)
    expect(screen.getByTestId('reconteo-p1').textContent).toContain('47 → se retiró el pedido'); expect(screen.getByTestId('reconteo-p1').textContent).toContain('lo recontado (50) no entró'); expect(screen.getByTestId('reconteo-p1').textContent).toContain('Retiró: Olga F. · 30/12 11:00')
    expect(['2026-12-28', '2026-12-29', '2026-12-30'].map(h => pedidoVencido('2026-12-28', h))).toEqual([false, false, true])
  })
})

it('antes → después, quién lo pidió y quién lo contó', () => {
  render(<ReconteosLugar reconteos={parsearReconteos([
    fila({ estado: 'cumplido', despues: '52', conto: 'Ana P.', conto_en: '2026-12-28T17:00:00Z' }), fila({ producto_id: 'p2', nombre: 'Sake A', estado: 'cumplido', antes: 5, despues: 5, conto: 'Ana P.', conto_en: '2026-12-28T17:00:00Z', origen: 'tablet' }),
    fila({ producto_id: 'p3', nombre: 'Agua D' }), fila({ producto_id: 'p4', nombre: 'Vino C', antes: null, estado: 'contado', despues: null, despues_no_esta: true, conto: 'Ana P.', conto_en: '2026-12-28T17:00:00Z' }), fila({ producto_id: 'p5', nombre: 'Ron E', estado: 'anulado' })])} />)
  const t = (id: string) => screen.getByTestId(`reconteo-${id}`).textContent
  expect(t('p1')).toContain('47 → 52'); expect(t('p1')).toContain('Cambió.Pidió: Mana F. · 28/12 10:00 · Contó: Ana P. · 28/12 11:00 · «no cierra»')
  expect(t('p2')).toContain('5 → 5'); expect(t('p2')).toContain('Dio lo mismo.'); expect(t('p2')).toContain('(por una duda)')
  expect(t('p3')).toContain('47 → falta contarlo'); expect(t('p4')).toContain('sin número → no está acá'); expect(t('p4')).toContain('Espera a que se cuente el resto'); expect(t('p5')).toContain('quedó sin efecto')
  expect(screen.getByTestId('reconteos-lugar').textContent).toContain('falta contar 1 de 5')
})
