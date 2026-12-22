// «Ver conteos» · el cierre del jefe del área (mig 307): cómo está, qué faltó, si salió el correo, y «Reabrir el conteo» con motivo
// (owner, contador y manager del local; la base decide). Reabrir no cambia ningún número: lo contado sigue valiendo.
import { useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { cierreCorreo, cierreReabrir, type EstadoCierre } from '../../../shared/api/invCierre'
import { NOMBRE_AREA, type Area } from './conteoLogica'
import { pendientesDe, textoAparte, textoCierre, textoCorreo, textoDistinto, textoLugar, textoReabierto } from './cierreLogica'
import { MOTIVO_MAX, motivoValido } from './revisionLogica'

export function CierreGerencia({ area, estado, onCambio }: { area: Area; estado: EstadoCierre; onCambio: () => Promise<void> }) {
  const [abierto, setAbierto] = useState(false)
  const [motivo, setMotivo] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const c = estado.cierres[0] ?? null
  if (!c) return !estado.aplica ? null : (
    <div data-testid="cierre-gerencia"><Aviso tipo="atencion" titulo={`El jefe de ${NOMBRE_AREA[area]} todavía no cerró este conteo.`}>Lo cierra en Satori Conteo, en la tablet. Con el cierre vale lo contado y sale el correo al contador.</Aviso></div>
  )
  const correo = textoCorreo(c)
  const falta = c.resumen.lugares.filter(l => pendientesDe(l).length > 0 || textoLugar(l, estado.sePuedeContar) || l.estado === 'a_confirmar')
  const distintos = c.resumen.lugares.flatMap(l => l.distintos.map(d => ({ l, d })))
  const valido = motivoValido(motivo)

  async function reabrir(ev: React.FormEvent) {
    ev.preventDefault()
    if (!valido || ocupado) return
    setOcupado(true); setError(null)
    const r = await cierreReabrir(c.id, valido)
    if (r.ok) { setAbierto(false); setMotivo('') } else setError(r.error)
    await onCambio()
    setOcupado(false)
  }
  async function reenviar() {
    setOcupado(true)
    await cierreCorreo(c.id)
    await onCambio()
    setOcupado(false)
  }

  return (
    <div className="cnt-bloque" data-testid="cierre-gerencia" role="group" aria-label="Cierre del conteo">
      <p style={{ margin: 0 }}><strong>{c.reabierto ? 'Abierto de nuevo' : textoCierre(c)}</strong></p>
      {c.reabierto && <p className="cnt-nota" data-testid="cierre-reabierto">{textoReabierto(c)} Antes: {textoCierre(c).replace(/^C/, 'c')}.</p>}
      <p className={correo.mal ? 'cnt-cierre-mal' : 'cnt-nota'} role="status" data-testid="cierre-correo">{correo.texto}{' '}
        {correo.mal && <button type="button" className="cnt-link" disabled={ocupado} onClick={() => void reenviar()}>{ocupado ? 'Mandando…' : 'Reenviar'}</button>}</p>
      {c.resumen.aparte.map(x => <p key={x.nombre} className="cnt-nota" data-testid="cierre-aparte">⚠ {textoAparte(x)}</p>)}
      {(falta.length > 0 || distintos.length > 0) && (
        <details open={!c.reabierto && c.tipo === 'a_medias'}>
          <summary className="cnt-link">Qué faltó y números muy distintos</summary>
          <ul className="cnt-cierre-lugares">
            {falta.map(l => <li key={l.id}><p><strong>{l.nombre}</strong> · {l.estado === 'a_confirmar' ? 'No vale todavía: tiene números sin confirmar.' : textoLugar(l, estado.sePuedeContar)}</p>
              {pendientesDe(l).length > 0 && <p className="cnt-cierre-faltan">{pendientesDe(l).join(', ')}</p>}</li>)}
            {distintos.map(({ l, d }) => <li key={`${l.id}:${d.producto_id}`}><p>⚑ <strong>{d.nombre}</strong> ({l.nombre}): {textoDistinto(d)} · {d.confirmado ? 'confirmado' : 'sin confirmar'}</p></li>)}
          </ul>
        </details>
      )}
      {!c.reabierto && (!estado.sePuedeContar
        ? <p className="cnt-nota">Ya no se puede contar esta fecha (es hasta el día siguiente): no se reabre.</p>
        : !abierto ? <div className="cnt-pie"><button type="button" className="cnt-accion" onClick={() => setAbierto(true)}>Reabrir el conteo</button>
          <span className="cnt-nota">Para que completen lo que faltó. Lo contado sigue valiendo. Para corregir un lugar completo, «Pedir reconteo» en ese lugar.</span></div>
          : (
            <form className="cnt-config cnt-paso" onSubmit={ev => void reabrir(ev)}>
              <label className="cnt-etq" htmlFor="cnt-reabrir-motivo">Motivo (lo ve el jefe en la tablet)</label>
              <input id="cnt-reabrir-motivo" className="tip-input" maxLength={MOTIVO_MAX} value={motivo} placeholder="Ej.: falta la cámara" onChange={e => setMotivo(e.target.value)} />
              <div className="cnt-pie">
                <button type="submit" className="cnt-accion primaria" disabled={!valido || ocupado}>{ocupado ? 'Reabriendo…' : 'Reabrir'}</button>
                <button type="button" className="cnt-accion texto" onClick={() => { setAbierto(false); setError(null) }}>Cancelar</button>
              </div>
              {!valido && <p className="cnt-nota" role="note">Escribí el motivo (al menos 3 letras).</p>}
            </form>
          ))}
      {error && <Aviso tipo="error" titulo={error} />}
      {estado.cierres.length > 1 && (
        <details><summary className="cnt-link">Cierres anteriores ({estado.cierres.length - 1})</summary>
          <ul className="cnt-cierre-lugares">{estado.cierres.slice(1).map(x => <li key={x.id}><p className="cnt-nota">{textoCierre(x)}. {textoReabierto(x)}</p></li>)}</ul></details>
      )}
    </div>
  )
}
