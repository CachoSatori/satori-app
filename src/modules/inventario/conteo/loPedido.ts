// 323 · «Lo pedido»: los productos que gerencia mandó a recontar y todavía no entraron en un conteo (`tapados` del pedido: también los que ya
// se contestaron y esperan a los demás). Mientras estén ahí, ni la pantalla muestra ni este aparato guarda el número o la respuesta que tenían.
// La base ya no los manda; esto borra lo que la tablet sabía de ANTES del pedido. Todo lo que tape algo usa `loPedido`. Puro, salvo `olvidarLoPedido`.
import type { CatalogoConteo, LugarConteo } from './conteoLogica'
import type { AlmacenCola, AvisoDescarte, ItemCola, ModoConteo } from './colaConteo'
import type { VerCierre } from './cierreLogica'
import { guardarDescartes, leerDescartes, soltarBorrador } from './almacenAparato'

const NADA: ReadonlySet<string> = new Set()
export const loPedido = (l: LugarConteo | null | undefined): ReadonlySet<string> => (l?.envio?.pedido ? new Set(l.envio.pedido.tapados) : NADA)
/** El lugar sin lo pedido: para quien lo tenía abierto cuando llegó el pedido. */
export const sinLoPedido = (l: LugarConteo): LugarConteo => { const p = loPedido(l); return p.size > 0 ? { ...l, productos: l.productos.filter(x => !p.has(x.id)) } : l }
const pedidoEn = (c: CatalogoConteo, local: string, fecha: string, lugar: string) => (c.local === local && c.fecha_conteo === fecha ? loPedido(c.lugares.find(l => l.id === lugar)) : NADA)

/** Lo que ya llegó a la base (o la base rechazó) y sigue en la cola: sin las líneas de lo pedido. Un «muy distinto» sin nada más que preguntar se va; un
 *  rechazo queda a la vista. Lo que todavía no salió se manda igual (la base no lo tiene, y no cumple el pedido): al salir, se va de acá. */
export function colaSinLoPedido(items: readonly ItemCola[], c: CatalogoConteo): ItemCola[] {
  return items.flatMap(i => {
    const p = pedidoEn(c, i.local, i.fecha_catalogo, i.envio.lugar_id)
    const suPedido = i.envio.reconteo && 'pedido' in i.envio.reconteo ? i.envio.reconteo.pedido : null
    if (p.size === 0 || i.estado === 'pendiente' || i.por_credencial || i.estado === 'rechazado' && suPedido && suPedido === c.lugares.find(l => l.id === i.envio.lugar_id)?.envio?.pedido?.id) return [i]
    const a_confirmar = i.a_confirmar?.filter(a => !p.has(a.producto_id))
    if (i.estado === 'confirmar' && !a_confirmar?.length) return []
    const { no_esta, ...envio } = i.envio
    const no = (no_esta ?? []).filter(id => !p.has(id))
    return [{ ...i, envio: { ...envio, lineas: envio.lineas.filter(l => !p.has(l.producto_id)), ...(no.length > 0 ? { no_esta: no } : {}) }, ...(a_confirmar ? { a_confirmar } : {}) }]
  })
}
/** Los avisos «había un dato más nuevo» y «tu respuesta cambió la de otra persona», sin lo pedido. Los del propio reconteo (con motivo) quedan: no dicen ningún número. */
export function avisosSinLoPedido(avisos: readonly AvisoDescarte[], c: CatalogoConteo): AvisoDescarte[] {
  return avisos.flatMap(d => {
    const p = pedidoEn(c, d.local, d.fecha_catalogo, d.lugar_id)
    if (p.size === 0) return [d]
    const { cambiadas, ...resto } = d
    const productos = d.productos.filter(x => x.motivo || !p.has(x.producto_id)), otras = (cambiadas ?? []).filter(x => !p.has(x.producto_id))
    return productos.length + otras.length === 0 ? [] : [{ ...resto, productos, ...(otras.length > 0 ? { cambiadas: otras } : {}) }]
  })
}
/** Las marcas «está bien» del jefe llevan el número: la de lo pedido no sirve más. */
export const marcasSinLoPedido = (marcas: ReadonlySet<string>, c: CatalogoConteo): ReadonlySet<string> => {
  const quedan = [...marcas].filter(m => { const [fecha, clave] = m.split('|'); const [lugar, producto] = (clave ?? '').split(':'); return !pedidoEn(c, c.local, fecha, lugar).has(producto) })
  return quedan.length === marcas.size ? marcas : new Set(quedan)
}
/** Llegó la lista de la base: este aparato se olvida de lo que sabía de lo pedido. */
export function olvidarLoPedido(alm: AlmacenCola, modo: ModoConteo, c: CatalogoConteo): void {
  if (!c.lugares.some(l => l.envio?.pedido)) return
  for (const l of c.lugares) soltarBorrador(modo, c.local, l.id, c.fecha_conteo, [...loPedido(l)])
  const cola = alm.leer(), limpia = colaSinLoPedido(cola, c)
  if (JSON.stringify(limpia) !== JSON.stringify(cola)) alm.guardar(limpia)
  const avisos = leerDescartes(modo), quedan = avisosSinLoPedido(avisos, c)
  if (JSON.stringify(quedan) !== JSON.stringify(avisos)) guardarDescartes(modo, quedan)
}
/** El resumen del cierre que ya estaba en pantalla cuando llegó el pedido: lo pedido sale solo como «falta volver a contar» (como lo manda la base). */
export function verSinLoPedido(v: VerCierre, c: CatalogoConteo): VerCierre {
  if (v.fecha !== c.fecha_conteo || !c.lugares.some(l => l.envio?.pedido)) return v
  return { ...v, resumen: { ...v.resumen, lugares: v.resumen.lugares.map(l => {
    const lugar = c.lugares.find(x => x.id === l.id), p = loPedido(lugar)
    if (p.size === 0) return l
    const nombres = lugar!.productos.filter(x => p.has(x.id)).map(x => x.nombre), otro = (n: string) => !nombres.includes(n)
    return { ...l, recontar: [...new Set([...l.recontar, ...nombres])], faltan: l.faltan.filter(otro), salen: l.salen.filter(otro), quedan: l.quedan.filter(q => otro(q.nombre)), distintos: l.distintos.filter(d => !p.has(d.producto_id)) }
  }) } }
}
