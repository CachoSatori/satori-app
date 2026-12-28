/**
 * AvisoProvisorio — fase 0 de la spec de compras/stock/costos (decisión P4 del dueño, 27-nov; §11 y §12.2).
 * El paso «Inventario» de la Bandeja (`InventoryStep`) suma a un stock sin base real y lleva esta etiqueta. Las pantallas
 * viejas de Inventario que también la llevaban salieron el 28-dic. Solo presentación: no oculta ni cambia nada.
 */
export const PROVISORIO_TITULO = 'Provisorio · no usar para decidir'
export const PROVISORIO_DETALLE = 'Los números de stock se rehacen desde cero con las facturas electrónicas y los conteos.'

export default function AvisoProvisorio({ compacto = false }: { compacto?: boolean }) {
  return (
    <div role="note" aria-label={PROVISORIO_TITULO}
      style={{ fontSize: compacto ? '0.72rem' : '0.78rem', color: 'var(--c-oro-texto)', background: 'var(--c-oro-fondo)',
        border: '1px solid var(--c-oro)', borderRadius: 2, padding: compacto ? '0.35rem 0.65rem' : '0.5rem 0.75rem',
        marginBottom: '0.75rem' }}>
      <div style={{ fontWeight: 700 }}>⚠ {PROVISORIO_TITULO}</div>
      <div style={{ color: 'var(--c-tinta)', marginTop: 2 }}>{PROVISORIO_DETALLE}</div>
    </div>
  )
}
