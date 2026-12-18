/**
 * «Mi QR de descuento de empleado» (mig 284, decisión del dueño 18-dic): el empleado muestra este QR en caja cuando le
 * dan el descuento de empleado; el cajero lo escanea y queda registrado a su nombre, contra ese pedido.
 * Abajo, «Mis descuentos del mes»: solo los suyos (fecha, hora, % y monto), sin datos de otras personas.
 * El QR es un texto fijo (`SATORI-EMP:…`), no un link: escaneado con la cámara del teléfono no abre nada.
 * Si lo perdió o alguien le sacó foto: «Renovar» deja sin efecto el anterior.
 */
import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { getMiQr, renovarMiQr, getMisDescuentos, textoQrEmpleado, colonesDesc, horaDesc, jornadaDe, type QrEmpleado, type MiDescuento } from '../../shared/api/descuentos'
import { aClubError } from '../../shared/api/club'

export const MSG_SIN_FICHA = 'Tu usuario no está ligado a una ficha de empleado: pedile al owner que la ligue para tener tu QR.'

export default function MiQrDescuento() {
  const [qr, setQr] = useState<QrEmpleado | null | undefined>(undefined)
  const [img, setImg] = useState<string | null>(null)
  const [mios, setMios] = useState<MiDescuento[] | null>(null)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    let vivo = true
    getMiQr().then(r => { if (vivo) setQr(r) }).catch(e => { if (vivo) { setErr(aClubError(e).message); setQr(null) } })
    getMisDescuentos(`${jornadaDe().slice(0, 7)}-01`).then(r => { if (vivo) setMios(r) }).catch(() => { if (vivo) setMios([]) })
    return () => { vivo = false }
  }, [])
  useEffect(() => {
    if (!qr?.token) { setImg(null); return }
    QRCode.toDataURL(textoQrEmpleado(qr.token), { width: 360, margin: 2, errorCorrectionLevel: 'M' }).then(setImg).catch(() => setImg(null))
  }, [qr])

  async function renovar() {
    if (!window.confirm('¿Renovar tu QR? El anterior deja de servir.')) return
    setErr(null)
    try { setQr(await renovarMiQr()) } catch (e) { setErr(aClubError(e).message) }
  }

  if (qr === undefined) return <section className="mi-qr-descuento"><div>Cargando tu QR…</div></section>
  return (
    <section className="mi-qr-descuento" aria-label="Mi QR de descuento de empleado"
      style={{ border: '1px solid var(--t-border, #d4cfc4)', borderRadius: 10, padding: '1rem', marginTop: '1rem', background: '#fff' }}>
      <h3 style={{ margin: '0 0 0.4rem' }}>Mi QR de descuento de empleado</h3>
      {qr === null ? <div>{MSG_SIN_FICHA}</div> : (
        <>
          <div style={{ fontSize: '0.9rem', opacity: 0.8 }}>Mostralo en caja cuando te den el descuento de empleado. Es solo tuyo: no lo compartas.</div>
          <div style={{ textAlign: 'center', margin: '0.6rem 0' }}>
            {img ? <img src={img} alt="Mi QR de descuento de empleado" style={{ width: 240, height: 240 }} /> : <div>Generando…</div>}
            <div style={{ fontWeight: 600 }}>{qr.nombre}</div>
          </div>
          <button onClick={() => void renovar()} style={{ minHeight: 44, padding: '0.5rem 0.9rem', borderRadius: 8, border: '1px solid var(--t-border, #d4cfc4)', background: '#fff' }}>
            Renovar mi QR
          </button>
          <h4 style={{ margin: '1rem 0 0.3rem' }}>Mis descuentos del mes</h4>
          {mios === null ? <div>Cargando…</div> : mios.length === 0 ? <div>Este mes no tenés descuentos registrados.</div> : (
            <ul style={{ margin: 0, paddingLeft: '1.2rem' }}>
              {mios.map((m, i) => (
                <li key={i}>{m.jornada.slice(8, 10)}/{m.jornada.slice(5, 7)} {horaDesc(m.hora)} · {m.pct == null ? '—' : `${Math.round(m.pct)} %`} · {m.descuento_crc == null ? 'sin factura aún' : colonesDesc(m.descuento_crc)}</li>
              ))}
            </ul>
          )}
        </>
      )}
      {err && <div role="alert" style={{ color: 'var(--t-red, #c23b22)', marginTop: 6 }}>{err}</div>}
    </section>
  )
}
