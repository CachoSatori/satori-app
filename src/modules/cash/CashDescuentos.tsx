/**
 * Caja → Descuentos (owner y manager; mig 284, decisiones del dueño 18-dic).
 *  · Descuentos del PoS del mes por tipo (10 % tarjeta de referente, 15 % Local Club, 30 % empleado, otro): cuántos y
 *    cuántos sin registrar, con la lista de los que faltan.
 *  · Descuento de empleado por persona: cuántos, monto, por QR o de la lista; el detalle dice quién lo dio.
 *  · QR de los empleados: verlo para imprimirlo (el que no tiene usuario en la app), renovarlo o anularlo.
 * Solo lectura del PoS: no toca la caja ni el cierre.
 */
import { useCallback, useEffect, useState } from 'react'
import QRCode from 'qrcode'
import {
  getDescuentosResumen, getDescuentosCruce, getReporteEmpleados, getDetalleEmpleado, qrGerencia, textoQrEmpleado,
  colonesDesc, horaDesc, mesaDesc, jornadaDe, TIPO_BANDA,
  type ResumenBanda, type DescuentoPos, type FilaReporteEmpleado, type DetalleEmpleado,
} from '../../shared/api/descuentos'
import { aClubError } from '../../shared/api/club'
import { getAllEmployees } from '../../shared/api/admin'
import type { Employee } from '../../shared/types/database'
import { lineaDescuento } from './AvisoDescuentos'

/** Primer y último día (AAAA-MM-DD) del mes de `mes` (AAAA-MM), sin pasar de la jornada de hoy. */
export function rangoMes(mes: string, hoy: string = jornadaDe()): { desde: string; hasta: string } {
  const [a, m] = mes.split('-').map(Number)
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate()
  const fin = `${mes}-${String(ultimo).padStart(2, '0')}`
  return { desde: `${mes}-01`, hasta: fin < hoy ? fin : hoy }
}

const th: React.CSSProperties = { textAlign: 'left', padding: '0.4rem 0.5rem', borderBottom: '1px solid var(--t-border, #d4cfc4)', fontSize: '0.8rem' }
const td: React.CSSProperties = { padding: '0.4rem 0.5rem', borderBottom: '1px solid var(--t-border, #d4cfc4)' }
const btn: React.CSSProperties = { minHeight: 40, padding: '0.45rem 0.8rem', borderRadius: 8, border: '1px solid var(--t-border, #d4cfc4)', background: '#fff', fontWeight: 600, cursor: 'pointer' }

export default function CashDescuentos({ local }: { local: string }) {
  const [mes, setMes] = useState(() => jornadaDe().slice(0, 7))
  const [resumen, setResumen] = useState<ResumenBanda[] | null>(null)
  const [faltan, setFaltan] = useState<DescuentoPos[]>([])
  const [emp, setEmp] = useState<FilaReporteEmpleado[] | null>(null)
  const [detalle, setDetalle] = useState<{ id: string; filas: DetalleEmpleado[] } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const cargar = useCallback(() => {
    const { desde, hasta } = rangoMes(mes)
    setResumen(null); setEmp(null); setDetalle(null); setError(null)
    if (hasta < desde) { setResumen([]); setEmp([]); setFaltan([]); return }
    Promise.all([getDescuentosResumen(local, desde, hasta), getDescuentosCruce(local, desde, hasta), getReporteEmpleados(`${mes}-01`, local)])
      .then(([r, c, e]) => { setResumen(r); setFaltan(c.filter(f => !f.registrado)); setEmp(e) })
      .catch(e => { setError(aClubError(e).message); setResumen([]); setEmp([]) })
  }, [local, mes])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { cargar() }, [cargar])

  const verDetalle = (id: string) => {
    if (detalle?.id === id) { setDetalle(null); return }
    getDetalleEmpleado(`${mes}-01`, local, id).then(filas => setDetalle({ id, filas })).catch(e => setError(aClubError(e).message))
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <label>Mes <input type="month" value={mes} max={jornadaDe().slice(0, 7)} onChange={e => e.target.value && setMes(e.target.value)} /></label>
      </div>
      {error && <div role="alert" className="tips-error">{error}</div>}

      <section>
        <h3 style={{ margin: '0 0 0.4rem' }}>Descuentos del PoS por tipo</h3>
        <div style={{ fontSize: '0.85rem', opacity: 0.75, marginBottom: 6 }}>
          % sobre el subtotal sin servicio ni IVA. «Registrado» = el Club o el descuento de empleado quedó ligado a ese pedido (o a su mesa ese día).
        </div>
        {resumen === null ? <div>Cargando…</div> : resumen.length === 0 ? <div>Sin descuentos en el mes.</div> : (
          <table style={{ borderCollapse: 'collapse', width: '100%' }}>
            <thead><tr><th style={th}>Tipo</th><th style={th}>Facturas</th><th style={th}>Sin registrar</th><th style={th}>Descuento</th><th style={th}>Sin registrar (₡)</th></tr></thead>
            <tbody>
              {resumen.map(r => (
                <tr key={r.banda}>
                  <td style={td}>{r.banda === 'otro' ? 'Otro' : `${r.banda} % · ${TIPO_BANDA[r.banda]}`}</td>
                  <td style={td}>{r.tickets}</td>
                  <td style={{ ...td, fontWeight: r.sin_registrar > 0 ? 700 : 400 }}>{r.sin_registrar}</td>
                  <td style={td}>{colonesDesc(r.descuento_crc)}</td>
                  <td style={td}>{colonesDesc(r.descuento_sin_registrar_crc)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {faltan.length > 0 && (
          <details style={{ marginTop: 6 }}>
            <summary style={{ cursor: 'pointer' }}>Ver los {faltan.length} sin registrar</summary>
            <ul style={{ margin: '0.4rem 0 0', paddingLeft: '1.2rem' }}>
              {faltan.map(f => <li key={f.ticket_id}>{f.jornada.slice(8, 10)}/{f.jornada.slice(5, 7)} · {lineaDescuento(f)}</li>)}
            </ul>
          </details>
        )}
      </section>

      <section>
        <h3 style={{ margin: '0 0 0.4rem' }}>Descuento de empleado (30 %) por persona</h3>
        {emp === null ? <div>Cargando…</div> : emp.length === 0 ? <div>Nadie registró descuento de empleado en el mes.</div> : (
          <table style={{ borderCollapse: 'collapse', width: '100%' }}>
            <thead><tr><th style={th}>Empleado</th><th style={th}>Veces</th><th style={th}>Descuento</th><th style={th}>Con QR</th><th style={th}>De la lista</th><th style={th}></th></tr></thead>
            <tbody>
              {emp.map(e => (
                <FilaEmpleado key={e.employee_id} e={e} abierto={detalle?.id === e.employee_id} detalle={detalle?.id === e.employee_id ? detalle.filas : null}
                  onVer={() => verDetalle(e.employee_id)} />
              ))}
            </tbody>
          </table>
        )}
      </section>

      <QrEmpleados local={local} />
    </div>
  )
}

function FilaEmpleado({ e, abierto, detalle, onVer }: { e: FilaReporteEmpleado; abierto: boolean; detalle: DetalleEmpleado[] | null; onVer: () => void }) {
  return (
    <>
      <tr>
        <td style={td}>{e.nombre}{e.activo ? '' : ' (inactivo)'}</td>
        <td style={td}>{e.usos}</td>
        <td style={td}>{colonesDesc(e.descuento_crc)}{e.sin_factura > 0 ? ` · ${e.sin_factura} sin factura aún` : ''}</td>
        <td style={td}>{e.por_qr}</td>
        <td style={{ ...td, fontWeight: e.por_lista > 0 ? 700 : 400 }}>{e.por_lista}</td>
        <td style={td}><button style={btn} onClick={onVer}>{abierto ? 'Cerrar' : 'Detalle'}</button></td>
      </tr>
      {abierto && detalle && (
        <tr><td colSpan={6} style={{ ...td, background: 'rgba(0,0,0,0.03)' }}>
          {detalle.map(d => (
            <div key={d.id} style={{ fontSize: '0.9rem' }}>
              {d.jornada.slice(8, 10)}/{d.jornada.slice(5, 7)} {horaDesc(d.hora)} · {mesaDesc(d.area, d.mesa)} · {d.pct == null ? '—' : `${Math.round(d.pct)} %`} ·{' '}
              {d.descuento_crc == null ? 'sin factura aún' : colonesDesc(d.descuento_crc)} · lo dio: {d.registrado_por ?? '—'} · {d.via === 'qr' ? 'con QR' : `de la lista («${d.nota ?? ''}»)`}
            </div>
          ))}
        </td></tr>
      )}
    </>
  )
}

/** QR de los empleados del local: para imprimir el de quien no tiene usuario, renovar o anular. */
function QrEmpleados({ local }: { local: string }) {
  const [empleados, setEmpleados] = useState<Employee[] | null>(null)
  const [qr, setQr] = useState<{ id: string; nombre: string; img: string | null } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    getAllEmployees().then(e => setEmpleados(e.filter(x => x.is_active && (x.location_id ?? local) === local))).catch(() => setEmpleados([]))
  }, [local])

  async function accion(e: Employee, a: 'ver' | 'renovar' | 'anular') {
    setErr(null)
    if (a !== 'ver' && !window.confirm(a === 'anular' ? `¿Anular el QR de ${e.full_name}? Deja de servir hasta que se genere otro.` : `¿Renovar el QR de ${e.full_name}? El anterior deja de servir.`)) return
    try {
      const r = await qrGerencia(e.id, a)
      const img = r.token ? await QRCode.toDataURL(textoQrEmpleado(r.token), { width: 360, margin: 2, errorCorrectionLevel: 'M' }) : null
      setQr({ id: e.id, nombre: r.nombre, img })
    } catch (x) { setErr(aClubError(x).message) }
  }

  return (
    <section>
      <h3 style={{ margin: '0 0 0.4rem' }}>QR de descuento de los empleados</h3>
      <div style={{ fontSize: '0.85rem', opacity: 0.75, marginBottom: 6 }}>
        Cada empleado ve su QR en la app (Mi cuenta). Si no tiene usuario, mostralo acá para imprimirlo. Renovar o anular deja sin efecto el anterior.
      </div>
      {err && <div role="alert" className="tips-error">{err}</div>}
      {empleados === null ? <div>Cargando…</div> : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {empleados.map(e => (
            <div key={e.id} style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ minWidth: 180 }}>{e.full_name}{e.profile_id ? '' : ' · sin usuario'}</span>
              <button style={btn} onClick={() => void accion(e, 'ver')}>Ver QR</button>
              <button style={btn} onClick={() => void accion(e, 'renovar')}>Renovar</button>
              <button style={btn} onClick={() => void accion(e, 'anular')}>Anular</button>
              {qr?.id === e.id && (
                <div style={{ width: '100%', textAlign: 'center' }}>
                  {qr.img ? <img src={qr.img} alt={`QR de descuento de ${qr.nombre}`} style={{ width: 220, height: 220 }} />
                    : <div>QR anulado: no hay uno vigente.</div>}
                  <div style={{ fontWeight: 600 }}>{qr.nombre} · descuento de empleado</div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
