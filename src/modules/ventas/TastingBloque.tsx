// ── Ventas · «Productos → Tasting» (mig 352) ───────────────────────────────────────────────────────────────────────
//
// Las mesas con tasting quedan afuera del mix por persona (menú cerrado) y se muestran acá: menús, personas, venta neta, lo
// incluido y las mesas a revisar. Si en el período no hubo tasting, no aparece nada.
import { useEffect, useState } from 'react'
import { rangoMixValido } from '../../shared/api/ventasMix'
import { getVentasTasting, MOTIVOS_TASTING, type VentasTasting } from '../../shared/api/ventasTasting'

const num = (x: number) => x.toLocaleString('es-CR', { maximumFractionDigits: 1 })
const colones = (cts: number) => `₡${Math.round(cts / 100).toLocaleString('es-CR')}`
const motivo = (m: string) => (MOTIVOS_TASTING as Record<string, string>)[m] ?? m
const dia = (iso: string) => iso.split('-').reverse().join('/')

export default function TastingBloque({ local, desde, hasta }: { local: string; desde: string; hasta: string }) {
  const clave = `${local}|${desde}|${hasta}`
  const [lectura, setLectura] = useState<{ clave: string; t: VentasTasting | null; error: string | null } | null>(null)
  const valido = rangoMixValido(desde, hasta)
  useEffect(() => {
    if (!valido) return
    let vivo = true
    getVentasTasting(local, desde, hasta)
      .then(t => { if (vivo) setLectura({ clave, t, error: null }) })
      .catch(e => { if (vivo) setLectura({ clave, t: null, error: e instanceof Error ? e.message : 'sin conexión' }) })
    return () => { vivo = false }
  }, [clave, local, desde, hasta, valido])

  const l = valido && lectura?.clave === clave ? lectura : null
  if (l?.error) return <div className="tips-error" role="alert"><span>No se pudo leer el tasting: {l.error}</span></div>
  if (!l?.t) return null
  const t = l.t
  return (
    <section data-bloque="tasting" aria-label="Tasting">
      <div className="vt-sl" role="heading" aria-level={3}>Tasting</div>
      <div className="vt-kpi-grid vt2-cifras">
        <div className="vt-kpi" data-cifra="menus">
          <div className="vt-kpi-label">Menús</div>
          <div className="vt-kpi-value">{num(t.menus)}</div>
          <div className="vt2-sub">{num(t.tasting)} unidades de tasting (un menú son 2)</div>
        </div>
        <div className="vt-kpi" data-cifra="personas">
          <div className="vt-kpi-label">Personas</div>
          <div className="vt-kpi-value">{num(t.personas)}</div>
          <div className="vt2-sub">en {num(t.mesas)} {t.mesas === 1 ? 'cuenta' : 'cuentas'} con tasting</div>
        </div>
        <div className="vt-kpi" data-cifra="neta">
          <div className="vt-kpi-label">Venta neta</div>
          <div className="vt-kpi-value">{colones(t.netaCts)}</div>
          <div className="vt2-sub">{colones(t.netaTastingCts)} del tasting; el resto, de carta</div>
        </div>
      </div>
      {t.incluidos.length > 0 && (
        <p className="vt2-nota" data-testid="tasting-incluido">
          Incluido en el menú (a ₡0, no es cortesía): {t.incluidos.map(i => `${i.nombre}: ${num(i.unidades)}`).join(' · ')}.
        </p>
      )}
      {t.revisar.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table className="vt-tbl" aria-label="Mesas con tasting a revisar">
            <thead>
              <tr><th>A revisar</th><th>Mesa</th><th className="r">Tasting</th><th className="r">PAX</th><th className="r">Personas</th></tr>
            </thead>
            <tbody>
              {t.revisar.map(r => (
                <tr key={r.factura} data-factura={r.factura}>
                  <td>{r.motivos.map(motivo).join(' · ')}<span className="vt2-sub">factura {r.factura} · {dia(r.jornada)}</span></td>
                  <td>{r.mesa ?? '—'}</td>
                  <td className="r">{num(r.tasting)}</td>
                  <td className="r">{num(r.pax)}</td>
                  <td className="r">{num(r.personas)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="vt2-nota">
        Personas: el mayor entre el PAX cargado y las unidades de tasting, nunca la suma. Van por la jornada del cierre de caja (una
        cuenta de después de medianoche es de esa noche) y de todos los canales. Estas mesas no entran en «Mix por persona».
      </p>
    </section>
  )
}
