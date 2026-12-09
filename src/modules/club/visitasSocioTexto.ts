/** Mig 240: textos de la sección «Visitas» de la ficha del socio (aparte del componente por fast refresh). */

/** Texto del historial de créditos vacío: nunca un «Sin movimientos» a secas, que parece que el socio nunca vino. */
export function textoSinMovimientos(visitas: number | null): string {
  return visitas && visitas > 0
    ? 'Sin movimientos de créditos. Las visitas del socio están abajo, en «Visitas».'
    : 'Sin movimientos de créditos.'
}

/** Factura(s) del PoS cruzadas con la visita; vacío = «sin factura». */
export const textoFacturas = (f: string[]) => (f.length === 0 ? 'sin factura' : `fact. ${f.join(', ')}`)
