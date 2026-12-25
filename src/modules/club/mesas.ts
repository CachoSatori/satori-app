/**
 * «La mesa es el botón» (rediseño del Club, mejora 4, parte 1): los pedidos abiertos del PoS, agrupados por área y en orden de
 * mesa, para tocar la mesa en una grilla. Puro: sin React ni base. No junta ni descarta pedidos: cada pedido es un botón.
 */
import { describirFactura, describirMesa, describirPos, type FacturaReciente, type PedidoAbierto, type PosRef } from '../../shared/api/club'
import { todayCR } from '../../shared/utils'
import { compararAreas, nombreArea } from './areasPos'

/** Mig 174: la marca de una factura del plan B que ya tiene una tarjeta o un cupón cargado. */
export const MSG_FACTURA_USADA = 'Ya tiene una tarjeta o un cupón cargado: no se puede usar otra vez'

export interface BotonMesa {
  clave: string; pedido: PedidoAbierto
  /** Hay otro pedido abierto en la misma mesa (misma área y número): el botón dice cuál es. */
  repetida: boolean
  /** El mismo número está abierto en otra área: el botón dice además el área. */
  otraArea: boolean
}
export interface SectorMesas { titulo: string | null; mesas: BotonMesa[] }

/** El PoS no le puso mesa: vacía o «0» (delivery o para llevar; cuál, no viene en la lista). */
export const sinMesa = (mesa: string | null | undefined): boolean => /^0*$/.test((mesa ?? '').trim())
const enOrden = (a: string, b: string) => a.localeCompare(b, 'es', { numeric: true })
type Lugar = { area?: string | null; mesa: string | null }
const numero = (p: Lugar) => (p.mesa ?? '').trim().replace(/^0+(?=.)/, '')
const lugar = (p: Lugar) => `${p.area ?? ''}|${numero(p)}`
export const claveDe = (p: PedidoAbierto) => p.clave ?? p.pedido

/** Por área (en el orden de areasPos.ts), cada una con sus mesas en orden de número; al final, los pedidos sin mesa, por número de pedido. */
export function sectores(pedidos: PedidoAbierto[]): SectorMesas[] {
  const porLugar = new Map<string, number>()
  for (const p of pedidos) porLugar.set(lugar(p), (porLugar.get(lugar(p)) ?? 0) + 1)
  const boton = (p: PedidoAbierto): BotonMesa => ({ clave: claveDe(p), pedido: p, repetida: (porLugar.get(lugar(p)) ?? 0) > 1,
    otraArea: !sinMesa(p.mesa) && pedidos.some(q => numero(q) === numero(p) && lugar(q) !== lugar(p)) })
  const conMesa = pedidos.filter(p => !sinMesa(p.mesa)), sueltos = pedidos.filter(p => sinMesa(p.mesa))
  const areas = [...new Set(conMesa.map(p => p.area ?? ''))].sort((a, b) => compararAreas(a, b))
  const r: SectorMesas[] = areas.map(a => ({
    titulo: a ? nombreArea(a) : areas.length > 1 ? 'Sin área' : null,
    mesas: conMesa.filter(p => (p.area ?? '') === a)
      .sort((x, y) => enOrden((x.mesa ?? '').trim(), (y.mesa ?? '').trim()) || enOrden(x.pedido, y.pedido)).map(boton),
  }))
  if (sueltos.length > 0) r.push({ titulo: 'Sin número de mesa', mesas: [...sueltos].sort((x, y) => enOrden(x.pedido, y.pedido)).map(boton) })
  return r
}

const mesaYArea = (p: Lugar) => [`Mesa ${p.mesa}`, nombreArea(p.area)].filter(Boolean).join(' · ')

/** «Mesa 7 · Salón», o «Pedido 31» si el PoS no le puso mesa: lo que va en grande en la confirmación. */
export const nombreMesa = (v: PosRef): string =>
  !sinMesa(v.mesa) ? mesaYArea(v) : v.modo === 'pedido' ? `Pedido ${v.pedido}` : 'Factura sin mesa'
/**
 * Igual, y con el pedido si esa mesa tenía más de uno abierto: para «Listo», cuando el cajero va al PoS a aplicar. `repetida` va
 * aparte del `PosRef` porque la invitación grupal manda el `PosRef` entero a la base.
 */
export const nombreListo = (v: PosRef, repetida: boolean): string =>
  v.modo === 'pedido' && repetida && !sinMesa(v.mesa) ? `${nombreMesa(v)} · pedido ${v.pedido}` : nombreMesa(v)

/** Las líneas de siempre (pedido o factura), con el nombre del área en vez del código. */
const conArea = (texto: string, p: Lugar) => { const m = describirMesa(p.area, p.mesa); return m ? texto.replace(m, mesaYArea(p)) : texto }
export const lineaFactura = (f: FacturaReciente): string => conArea(describirFactura(f), f)
export const lineaPos = (v: PosRef): string => conArea(describirPos(v), v)

/** «del 21/12» si el pedido se abrió otro día (la clave es `pedido:<fecha>:<n>`); null si es de hoy. */
export function diaPedido(clave: string | null | undefined): string | null {
  const m = /^pedido:(\d{4})-?(\d{2})-?(\d{2}):/.exec(clave ?? '')
  return m && `${m[1]}-${m[2]}-${m[3]}` !== todayCR() ? `del ${m[3]}/${m[2]}` : null
}

/** Lo que se puede confundir con la mesa elegida: otro pedido en la misma mesa, o el mismo número de mesa en otra área. */
export function parecidas(v: PosRef, pedidos: PedidoAbierto[] | null): string | null {
  if (v.modo !== 'pedido' || sinMesa(v.mesa) || !pedidos) return null
  const esta = lugar(v)
  const aca = pedidos.filter(p => lugar(p) === esta).length
  const otras = [...new Set(pedidos.filter(p => numero(p) === numero(v) && lugar(p) !== esta).map(mesaYArea))]
  return [
    aca > 1 ? `En esta mesa hay ${aca} pedidos abiertos: este es el ${v.pedido}.` : null,
    otras.length > 0 ? `También está abierta la ${otras.join(' y la ')}: esta es la ${mesaYArea(v)}.` : null,
  ].filter(Boolean).join(' ') || null
}

/** Nombre accesible del botón: empieza por la mesa. «Mesa 7, Salón, pedido 15, 4 personas, Salonero A, ₡91.200». */
export function nombreBoton(p: PedidoAbierto, total: string | null): string {
  const mesa = sinMesa(p.mesa) ? null : `Mesa ${p.mesa}`
  return [mesa, mesa ? nombreArea(p.area) : null, `${mesa ? 'p' : 'P'}edido ${p.pedido}`, diaPedido(p.clave), mesa ? null : 'sin número de mesa',
    p.pax ? `${p.pax} ${p.pax === 1 ? 'persona' : 'personas'}` : 'sin personas cargadas', p.salonero, total].filter(Boolean).join(', ')
}

/** La base dice que ese pedido ya no se puede elegir (se cerró mientras tanto, o el PoS dejó de mandar datos): va la factura. */
export const pideFactura = (mensaje: string | null | undefined): boolean => /elegí la factura/i.test(mensaje ?? '')
