// El buscador de «Productos» (viene del «Mix» viejo): por nombre o código, sin importar tildes ni mayúsculas.
import type { VentasProductosRpc } from '../../shared/api/posNdf'
import { CATEGORIAS_NO_VENTA } from './catalogoPos'
import { productosDelPeriodo, type CanalProductos, type ProductoV2 } from './productosV2'

const sinTildes = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** ¿El producto coincide con lo escrito? Con nada escrito, ninguno. */
export function coincide(p: { nombre: string; codigo: string | null }, texto: string): boolean {
  const q = sinTildes(texto.trim())
  return q !== '' && (sinTildes(p.nombre).includes(q) || (p.codigo ?? '').toLowerCase().includes(q))
}

/** Los productos de venta del período que coinciden, de más a menos venta (el orden de «Los más vendidos»). */
export function buscarProductos(rpc: VentasProductosRpc, canal: CanalProductos, texto: string): ProductoV2[] {
  return productosDelPeriodo(rpc, canal)
    .filter(p => !(CATEGORIAS_NO_VENTA as readonly string[]).includes(p.categoria) && coincide(p, texto))
    .sort((a, b) => b.montoCts - a.montoCts || a.nombre.localeCompare(b.nombre, 'es'))
}
