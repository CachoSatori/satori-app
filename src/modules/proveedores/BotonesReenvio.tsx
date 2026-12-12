// Botones de reenvío del comprobante (19-nov): se movieron de Caja → Proveedores para que los use también el módulo
// /proveedores (Proveedores PR 5). Solo arman y comparten: no escriben nada ni cambian montos.
import { descargarComprobantePNG, compartirComprobanteWhatsApp, type ComprobanteData } from '../cash/comprobante'

// (19-nov) Botones para reenviar un comprobante al proveedor: 💬 WhatsApp (si tiene número o el equipo comparte
// archivos) y 📷 PNG. `data` se arma recién al tocar (no en cada render).
export default function BotonesReenvio({ whatsapp, puedeCompartir, data, etiqueta }: {
  whatsapp: string | null | undefined
  puedeCompartir: boolean
  data: () => ComprobanteData | null
  etiqueta: string
}) {
  const link = { background: 'none', border: 'none', color: 'var(--c-teal)', cursor: 'pointer', fontSize: '0.62rem', padding: 0, textDecoration: 'underline' } as const
  return (
    <span style={{ display: 'inline-flex', gap: '0.6rem', alignItems: 'center' }}>
      {(whatsapp || puedeCompartir) && (
        <button style={link} title={`Reenviar ${etiqueta} por WhatsApp`} aria-label={`Reenviar ${etiqueta} por WhatsApp`}
          onClick={() => { const d = data(); if (d) void compartirComprobanteWhatsApp(d, whatsapp ?? '') }}>💬 WhatsApp</button>
      )}
      <button style={link} title={`Descargar ${etiqueta} (PNG)`} aria-label={`Descargar ${etiqueta} (PNG)`}
        onClick={() => { const d = data(); if (d) descargarComprobantePNG(d) }}>📷 PNG</button>
    </span>
  )
}
