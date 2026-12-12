/**
 * Mig 262 — regla por proveedor para las líneas de foto («Todo lo de este proveedor va a…»), lógica PURA de la pantalla.
 *
 * La base decide y deja el rastro (`inv_foto_regla_crear` / `_quitar` / `inv_foto_reglas_aplicar`, SECURITY DEFINER,
 * permisos = los de `inv_foto_confirmar`). Acá solo:
 *  · `agruparFotos`: las líneas de foto JUNTAS por proveedor (local + proveedor del pago), en el orden en que llegan;
 *  · `lineasDelProveedor`: cuántas líneas resuelve la regla = las «recibo sin FE» de ese proveedor en ese local que trae la
 *    cola (también las de más de 45 días); nunca las que esperan FE (regla de la 209), igual que la base;
 *  · `textoConfirmar`: el texto de la confirmación (cuántas líneas, a dónde, que se puede deshacer);
 *  · `nombreDestino`: «Entretenimiento» o «No es compra (planilla)».
 */
import type { CuentaPl, FotoCola, ReglaFoto } from './costos'

export const NO_COMPRA = 'no_compra'
export const TEXTO_NO_COMPRA = 'No es compra (planilla: no entra a costos)'

export interface GrupoFotos<T> { clave: string; location_id: string; supplier_id: string | null; proveedor: string; fotos: T[] }

type FotoMin = Pick<FotoCola, 'location_id' | 'supplier_id' | 'proveedor_ficha' | 'proveedor'>

/** Agrupa por local + proveedor del pago, conservando el orden de la primera aparición. Sin proveedor: cada foto sola. */
export function agruparFotos<T extends FotoMin & { document_id: string; indice: number; item: number }>(fotos: readonly T[]): GrupoFotos<T>[] {
  const out: GrupoFotos<T>[] = []
  const porClave = new Map<string, GrupoFotos<T>>()
  for (const f of fotos) {
    const sup = f.supplier_id ?? null
    const clave = sup ? `${f.location_id}|${sup}` : `${f.location_id}|doc:${f.document_id}|${f.indice}|${f.item}`
    let g = porClave.get(clave)
    if (!g) {
      g = { clave, location_id: f.location_id, supplier_id: sup, proveedor: f.proveedor_ficha ?? f.proveedor ?? '—', fotos: [] }
      porClave.set(clave, g)
      out.push(g)
    }
    g.fotos.push(f)
  }
  return out
}

/** Las líneas que la regla resolvería YA: las «recibo sin FE» de ese proveedor en ese local (lo que espera FE, nunca). */
export function lineasDelProveedor(fotos: readonly Pick<FotoCola, 'location_id' | 'supplier_id' | 'estado'>[], local: string, proveedor: string): number {
  return fotos.filter(f => f.location_id === local && f.supplier_id === proveedor && f.estado === 'recibo_sin_fe').length
}

export function nombreDestino(destino: string, cuentas: readonly Pick<CuentaPl, 'id' | 'nombre'>[]): string {
  if (destino === NO_COMPRA) return TEXTO_NO_COMPRA
  return cuentas.find(c => c.id === destino)?.nombre ?? destino
}

export function textoConfirmar(proveedor: string, n: number, destino: string, cuentas: readonly Pick<CuentaPl, 'id' | 'nombre'>[]): string {
  const lineas = `${n} línea${n === 1 ? '' : 's'}`
  const a = destino === NO_COMPRA
    ? 'salen de compras como «no es compra» (no entran a costos ni a inventario)'
    : `van a la cuenta «${nombreDestino(destino, cuentas)}»`
  return `¿Todo lo de ${proveedor} ${destino === NO_COMPRA ? 'no es compra' : `va a ${nombreDestino(destino, cuentas)}`}?\n\n` +
    `Se resuelven ya ${lineas} de foto y las que lleguen después de este proveedor ${a}. ` +
    'Queda con tu nombre y la hora, y se puede deshacer (las líneas vuelven a esta lista).'
}

/** El texto de una regla vigente para la lista «Proveedores que no son inventario». */
export function textoRegla(r: Pick<ReglaFoto, 'proveedor' | 'destino' | 'cuenta' | 'lineas'>, cuentas: readonly Pick<CuentaPl, 'id' | 'nombre'>[]): string {
  const a = r.destino === NO_COMPRA ? TEXTO_NO_COMPRA : nombreDestino(r.cuenta ?? '', cuentas)
  return `${r.proveedor ?? '—'} → ${a} · ${r.lineas} línea${r.lineas === 1 ? '' : 's'}`
}
