/**
 * InvFeSinReceptor — Mig 242: comprobantes que llegaron SIN cédula del receptor (caen como «Receptor distinto», sin
 * local) agrupados por emisor. Caso real: tiquetes de pólizas de seguro. El owner los acepta al P&L de UN local, a una
 * cuenta de gasto («Aceptar al P&L»): entran los ya cargados y los que lleguen de ese emisor; «Quitar» (con motivo) los
 * saca. El contador ve la lista sin botones; el resto de los roles no la ve. La regla general no se afloja: un receptor
 * con OTRA cédula sigue afuera, y un comprobante con otro motivo además del receptor tampoco entra.
 * Nada de esto toca la Caja ni cambia los comprobantes (se cuentan por la vista del P&L).
 */
import { useCallback, useEffect, useState } from 'react'
import { aceptarSinReceptor, getSinReceptor, quitarSinReceptor, type SinReceptor } from '../../shared/api/feSinReceptor'
import { cuentaSugerida, type EmisorSinReceptor } from '../../shared/fe/sinReceptor'
import { dateCR } from '../../shared/utils'

const VEN = ['owner', 'contador']
const ENVUELVE = { minWidth: 0, overflowWrap: 'anywhere' as const }
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`

export default function InvFeSinReceptor({ rol }: { rol: string }) {
  const [datos, setDatos] = useState<SinReceptor | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState<string | null>(null)
  const ve = VEN.includes(rol)
  const esOwner = rol === 'owner'

  const cargar = useCallback(async () => {
    const r = await getSinReceptor()
    if (r.ok) { setDatos(r.data); setError(null) } else setError(r.error)
  }, [])
  useEffect(() => {
    if (!ve) return
    let vivo = true
    void getSinReceptor().then(r => { if (!vivo) return; if (r.ok) setDatos(r.data); else setError(r.error) })
    return () => { vivo = false }
  }, [ve])

  if (!ve) return null
  if (error) return <div className="tips-error" style={{ margin: '0.75rem 0' }} data-testid="fe-sin-receptor-error"><span>{error}</span></div>
  if (!datos) return <div style={{ padding: '1rem', textAlign: 'center', opacity: 0.5 }}>Cargando comprobantes sin receptor…</div>
  if (datos.emisores.length === 0) return null

  const nombreCuenta = (id: string) => datos.cuentas.find(c => c.id === id)?.nombre ?? id
  const nombreLocal = (id: string) => datos.locales.find(l => l.id === id)?.nombre ?? id

  async function aceptar(e: EmisorSinReceptor, local: string, cuenta: string, nota: string) {
    if (!window.confirm(`¿Aceptar al P&L de ${nombreLocal(local)} los comprobantes sin receptor de ${e.nombre ?? e.cedula}, a la cuenta ${nombreCuenta(cuenta)}?\n\n`
      + `Entran ${plural(e.aceptables, 'comprobante', 'comprobantes')} ya cargados y los que lleguen de este emisor. `
      + (e.otros_motivos ? `${plural(e.otros_motivos, 'queda', 'quedan')} afuera por otro motivo. ` : '')
      + 'Queda registrado; se puede quitar.')) return
    setOcupado(e.cedula); setAviso(null)
    const r = await aceptarSinReceptor(local, e.cedula, cuenta, nota)
    setOcupado(null)
    if (!r.ok) { setAviso(r.error); return }
    setAviso(r.data.resultado === 'ya_estaba' ? 'Ya estaba aceptado así; no cambió nada.'
      : `Listo: ${plural(Number(r.data.comprobantes ?? 0), 'comprobante entra', 'comprobantes entran')} al P&L de ${nombreLocal(local)}.`)
    await cargar()
  }
  async function quitar(e: EmisorSinReceptor) {
    if (!e.decision) return
    const nota = window.prompt(`¿Por qué se quitan del P&L los comprobantes de ${e.nombre ?? e.cedula}? (queda registrado)`)
    if (nota === null) return
    setOcupado(e.cedula); setAviso(null)
    const r = await quitarSinReceptor(e.decision.id, nota)
    setOcupado(null)
    if (!r.ok) { setAviso(r.error); return }
    setAviso('Listo: salieron del P&L. Los comprobantes no se borran.')
    await cargar()
  }

  return (
    <div data-testid="fe-sin-receptor">
      <div className="vt-sl">Comprobantes sin receptor</div>
      <p style={{ fontSize: '0.8rem', color: 'var(--c-gris)', margin: '0 0 0.5rem' }}>
        Llegaron sin la cédula del receptor (por ejemplo, tiquetes de pólizas). No cuentan para el P&L hasta que el dueño acepte el
        emisor en un local y una cuenta. Un comprobante con otra cédula de receptor nunca entra por acá.
      </p>
      {aviso && <p role="status" style={{ margin: '0.25rem 0 0.75rem', fontWeight: 600 }}>{aviso}</p>}
      {datos.emisores.map(e => (
        <EmisorCard key={e.cedula} e={e} datos={datos} esOwner={esOwner} ocupado={ocupado !== null} trabajando={ocupado === e.cedula}
          nombreCuenta={nombreCuenta} nombreLocal={nombreLocal} onAceptar={aceptar} onQuitar={quitar} />
      ))}
    </div>
  )
}

function EmisorCard({ e, datos, esOwner, ocupado, trabajando, nombreCuenta, nombreLocal, onAceptar, onQuitar }: {
  e: EmisorSinReceptor; datos: SinReceptor; esOwner: boolean; ocupado: boolean; trabajando: boolean
  nombreCuenta: (id: string) => string; nombreLocal: (id: string) => string
  onAceptar: (e: EmisorSinReceptor, local: string, cuenta: string, nota: string) => void; onQuitar: (e: EmisorSinReceptor) => void
}) {
  const [local, setLocal] = useState(datos.locales.length === 1 ? datos.locales[0].id : '')
  const [cuenta, setCuenta] = useState(cuentaSugerida(datos.cuentas))
  const [nota, setNota] = useState('')
  const d = e.decision
  return (
    <div className="vt-kpi" data-testid="fe-sin-receptor-emisor" style={{ marginBottom: '0.75rem', textAlign: 'left', ...ENVUELVE }}>
      <div style={{ fontWeight: 700, ...ENVUELVE }}>{e.nombre ?? 'Emisor sin nombre'}</div>
      <div className="vt-kpi-sub" style={ENVUELVE}>
        Cédula {e.cedula} · {plural(e.comprobantes, 'comprobante', 'comprobantes')}
        {/* desde / hasta ya vienen como fecha de Costa Rica (AAAA-MM-DD): no pasan por dateCR (la correría un día) */}
        {e.desde ? ` · ${e.desde}${e.hasta && e.hasta !== e.desde ? ` a ${e.hasta}` : ''}` : ''}
        {e.monedas.length ? ` · ${e.monedas.join(', ')}` : ''}
      </div>
      {e.otros_motivos > 0 && (
        <div style={{ fontSize: '0.8rem', color: 'var(--c-laca)' }}>
          {plural(e.otros_motivos, 'queda', 'quedan')} afuera aunque se acepte: tiene{e.otros_motivos === 1 ? '' : 'n'} otro motivo para revisar.
        </div>
      )}
      {d ? (
        <div style={{ marginTop: '0.4rem', fontSize: '0.85rem', ...ENVUELVE }}>
          <span data-testid="fe-sin-receptor-aceptado">
            ✓ Aceptado al P&L de {nombreLocal(d.location_id)} · cuenta {nombreCuenta(d.cuenta)}{d.en ? ` · desde el ${dateCR(d.en)}` : ''}
          </span>
          {!d.gasto_vigente && (
            <div style={{ color: 'var(--c-laca)' }}>La decisión de gasto por proveedor de este emisor cambió: entran al P&L sin esta cuenta. Volvé a aceptar para fijarla.</div>
          )}
          {esOwner && (
            <div style={{ marginTop: '0.3rem' }}>
              <button className="vt-range-btn" disabled={ocupado} onClick={() => onQuitar(e)}>{trabajando ? 'Guardando…' : 'Quitar del P&L'}</button>
            </div>
          )}
        </div>
      ) : esOwner ? (
        <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center', marginTop: '0.4rem' }}>
          <select aria-label={`Local para ${e.nombre ?? e.cedula}`} value={local} disabled={ocupado} onChange={x => setLocal(x.target.value)}>
            <option value="">Elegí el local…</option>{datos.locales.map(l => <option key={l.id} value={l.id}>{l.nombre}</option>)}
          </select>
          <select aria-label={`Cuenta para ${e.nombre ?? e.cedula}`} value={cuenta} disabled={ocupado} onChange={x => setCuenta(x.target.value)}>
            <option value="">Elegí la cuenta…</option>{datos.cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
          <input aria-label={`Nota para ${e.nombre ?? e.cedula}`} type="text" placeholder="Nota (opcional)" maxLength={500} value={nota}
            disabled={ocupado} onChange={x => setNota(x.target.value)} />
          <button className="vt-range-btn active" style={{ whiteSpace: 'normal', maxWidth: '100%' }} disabled={ocupado || !local || !cuenta || e.aceptables === 0}
            onClick={() => onAceptar(e, local, cuenta, nota)}>{trabajando ? 'Guardando…' : 'Aceptar al P&L del local'}</button>
        </div>
      ) : (
        <div style={{ marginTop: '0.3rem', fontSize: '0.8rem', color: 'var(--c-gris)' }}>Sin aceptar. Lo decide el dueño (owner).</div>
      )}
    </div>
  )
}
