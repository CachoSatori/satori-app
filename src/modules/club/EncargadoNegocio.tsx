/**
 * Mig 283 (decisiones del dueño, 18-dic) · Ficha del negocio → «Encargado y meta del equipo». Owner y manager del local
 * del negocio (la base lo exige: cajero, contador y manager de otro local reciben 42501).
 *
 *  · Encargado: UNO por negocio, un MIEMBRO del Club. Se busca por nombre, WhatsApp o sus 4 últimos dígitos entre los
 *    miembros activos del local; si no está, se da de alta normal en Miembros → Nuevo y se vuelve a buscar. Cambiarlo o
 *    quitarlo deja historial. Una persona puede ser encargada de varios negocios y seguir con su negocio y sus roles
 *    (concierge, socia…): el vínculo agrega, no reemplaza.
 *  · Meta del mes: tarjetas del equipo (de la app; la carga inicial no cuenta) contra la meta del local. Al llegar, el
 *    equipo gana la invitación grupal (se usa en caja con el código /k/ que el encargado genera en su portal).
 *  · Avisos por WhatsApp al encargado (cumplió la meta / quedó en el top 3): abren wa.me con el texto armado; nada se
 *    envía solo.
 */
import { useCallback, useEffect, useState } from 'react'
import {
  getFichaEncargado, buscarCandidatosEncargado, asignarEncargado, quitarEncargado, getAvisoEncargado, aClubError,
  type FichaEncargado, type CandidatoEncargado,
} from '../../shared/api/club'
import { linkAvisoEncargado, nombreMes, fechaCR, ESTADO_INVITACION_LABEL, MOTIVO_FIN_LABEL, CONFIRMA_QUITAR, CONFIRMA_CAMBIAR } from './encargadoTexto'
import { Aviso, Btn, Card, Chip } from './ui'
import { C, fmtFecha, inputStyle, TIPO_MIEMBRO_LABEL } from './estilos'

const ROL_LABEL: Record<string, string> = { socio: 'socio', referente: 'referente', concierge_pm: 'concierge', equipo: 'equipo' }

export default function EncargadoNegocio({ negocio, nombreNegocio }: { negocio: string; nombreNegocio: string }) {
  const [f, setF] = useState<FichaEncargado | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [cands, setCands] = useState<CandidatoEncargado[] | null>(null)
  const [buscando, setBuscando] = useState(false)
  const [cambiar, setCambiar] = useState(false)
  const [ocupado, setOcupado] = useState(false)

  const cargar = useCallback(async () => {
    try { setF(await getFichaEncargado(negocio)) } catch (e) { setError(aClubError(e).message) }
  }, [negocio])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { cargar() }, [cargar])

  async function buscar() {
    setBuscando(true); setError(null); setCands(null)
    try { setCands(await buscarCandidatosEncargado(negocio, q.trim())) } catch (e) { setError(aClubError(e).message) }
    finally { setBuscando(false) }
  }

  async function elegir(c: CandidatoEncargado) {
    if (f?.encargado && !window.confirm(CONFIRMA_CAMBIAR(c.nombre, f.encargado.nombre))) return
    setOcupado(true); setError(null); setOk(null)
    try {
      await asignarEncargado(negocio, c.id)
      setOk(`${c.nombre} es ahora el encargado de ${nombreNegocio}.`); setCands(null); setQ(''); setCambiar(false); await cargar()
    } catch (e) { setError(aClubError(e).message) }
    finally { setOcupado(false) }
  }

  async function quitar() {
    if (!f?.encargado || !window.confirm(CONFIRMA_QUITAR(f.encargado.nombre))) return
    setOcupado(true); setError(null); setOk(null)
    try { await quitarEncargado(negocio); setOk('El negocio quedó sin encargado.'); await cargar() }
    catch (e) { setError(aClubError(e).message) }
    finally { setOcupado(false) }
  }

  async function avisar(motivo: 'meta' | 'top3', mes: string) {
    const w = window.open('', '_blank')   // dentro del toque: si no, el navegador bloquea la ventana
    setError(null); setOk(null)
    try {
      const a = await getAvisoEncargado(negocio, motivo, `${mes}-01`)
      const wa = linkAvisoEncargado(a)
      if (!wa) { w?.close(); setError('El WhatsApp del encargado no sirve: corregilo en Miembros.'); return }
      if (w) { w.opener = null; w.location.href = wa } else window.open(wa, '_blank', 'noopener')
      setOk('Se abrió WhatsApp: revisá el mensaje y mandalo.')
    } catch (e) { w?.close(); setError(aClubError(e).message) }
  }

  if (!f) return <Card>{error ? <Aviso tono="error">{error}</Aviso> : <span style={{ color: C.muted }}>Cargando encargado…</span>}</Card>
  const llego = f.tarjetas >= f.meta
  const invMes = f.invitaciones.find(i => i.mes === f.mes)
  const enc = f.encargado
  const buscador = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <form onSubmit={e => { e.preventDefault(); if (q.trim()) buscar() }} style={{ display: 'flex', gap: 6 }}>
        <input value={q} onChange={e => setQ(e.target.value)} style={{ ...inputStyle, flex: 1 }} aria-label="Buscar miembro para encargado"
               placeholder="Nombre, WhatsApp o sus últimos 4 dígitos" />
        <Btn type="submit" disabled={buscando || !q.trim()}>{buscando ? 'Buscando…' : 'Buscar'}</Btn>
      </form>
      {cands && cands.length === 0 && (
        <div style={{ fontSize: '0.82rem', color: C.muted }}>
          No está en el Club (o es de otro local). Dalo de alta en Miembros → Nuevo con su WhatsApp y volvé a buscarlo acá.
        </div>
      )}
      {cands?.map(c => (
        <div key={c.id} style={{ display: 'flex', gap: 8, alignItems: 'center', borderBottom: `1px solid ${C.panel}`, padding: '4px 0' }}>
          <div style={{ flex: 1 }}>
            <strong>{c.nombre}</strong>
            <div style={{ fontSize: '0.78rem', color: C.muted }}>
              {TIPO_MIEMBRO_LABEL[c.tipo] ?? c.tipo}{c.negocio ? ` · ${c.negocio}` : ''}
              {c.roles.length > 0 ? ` · ${c.roles.map(r => ROL_LABEL[r] ?? r).join(', ')}` : ''}
              {c.encargado_de.length > 0 ? ` · ya es encargado de ${c.encargado_de.join(', ')}` : ''}
            </div>
          </div>
          <Btn variant="secondary" onClick={() => elegir(c)} disabled={ocupado || c.id === enc?.id}>{c.id === enc?.id ? 'Es el actual' : 'Elegir'}</Btn>
        </div>
      ))}
    </div>
  )

  return (
    <>
      <Card style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ fontWeight: 700 }}>Encargado</div>
        <div style={{ fontSize: '0.82rem', color: C.muted }}>
          La persona que el negocio diga: tiene que ser miembro del Club. Ve el ranking de su equipo en su portal y usa la
          invitación del equipo con su QR. Puede ser encargado de varios negocios y seguir con su cuenta como estaba.
        </div>
        {error && <Aviso tono="error" onClose={() => setError(null)}>{error}</Aviso>}
        {ok && <Aviso tono="ok" onClose={() => setOk(null)}>{ok}</Aviso>}
        {enc ? (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ flex: 1 }}>
              <strong>{enc.nombre}</strong>
              <div style={{ fontSize: '0.78rem', color: C.muted }}>
                desde el {fmtFecha(enc.desde)} · {TIPO_MIEMBRO_LABEL[enc.tipo] ?? enc.tipo}{enc.negocio_propio ? ` de ${enc.negocio_propio}` : ''}
                {enc.roles.includes('socio') ? ' · socio del Local Club' : ''}{enc.con_whatsapp ? '' : ' · sin WhatsApp cargado'}
              </div>
            </div>
            <Btn variant="secondary" onClick={() => setCambiar(v => !v)} disabled={ocupado}>{cambiar ? 'Cancelar' : 'Cambiar'}</Btn>
            <Btn variant="danger" onClick={quitar} disabled={ocupado}>Quitar</Btn>
          </div>
        ) : <Aviso tono="info">Sin encargado: buscalo entre los miembros del Club.</Aviso>}
        {(!enc || cambiar) && buscador}
        {f.historial.filter(h => h.hasta).length > 0 && (
          <details>
            <summary style={{ fontSize: '0.82rem', cursor: 'pointer' }}>Historial de encargados</summary>
            <ul style={{ fontSize: '0.8rem', margin: '4px 0 0', paddingLeft: '1.1rem' }}>
              {f.historial.map((h, i) => (
                <li key={i}>{h.nombre}: {fmtFecha(h.desde)} → {h.hasta ? `${fmtFecha(h.hasta)} (${MOTIVO_FIN_LABEL[h.motivo_fin ?? ''] ?? ''})` : 'hoy'}</li>
              ))}
            </ul>
          </details>
        )}
      </Card>

      <Card style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ fontWeight: 700 }}>Meta del equipo · {nombreMes(f.mes)}</div>
        <div style={{ fontSize: '0.82rem', color: C.muted }}>
          Si el equipo llega a {f.meta} tarjetas en el mes (registradas en caja; la carga inicial no cuenta), gana una invitación
          grupal: un crédito por cada integrante que venga, todos en una misma visita. Vence a los {f.vence_dias} días.
          {f.puesto ? ` Este mes va ${f.puesto}.º en el ranking de negocios.` : ''}
        </div>
        <div aria-label="Avance hacia la meta" style={{ background: C.panel, borderRadius: 6, height: 12, overflow: 'hidden' }}>
          <div style={{ width: `${Math.min(100, Math.round((f.tarjetas / Math.max(1, f.meta)) * 100))}%`, background: llego ? C.teal : C.gold, height: '100%' }} />
        </div>
        <div><strong>{f.tarjetas} de {f.meta}</strong> tarjetas{llego ? ' · ¡llegaron a la meta!' : ''}</div>
        {f.equipo.length > 0 && (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.86rem' }}>
            <thead><tr style={{ textAlign: 'left', color: C.muted }}><th>#</th><th>Integrante</th><th>Tarjetas del mes</th></tr></thead>
            <tbody>{f.equipo.map((m, i) => <tr key={i} style={{ borderTop: `1px solid ${C.panel}` }}><td>{i + 1}</td><td>{m.nombre ?? '—'}</td><td>{m.tarjetas}</td></tr>)}</tbody>
          </table>
        )}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {invMes && enc && <Btn variant="secondary" onClick={() => avisar('meta', f.mes)} disabled={!enc.con_whatsapp}>Avisar al encargado: llegaron a la meta</Btn>}
          {f.puesto != null && f.puesto <= 3 && enc && <Btn variant="secondary" onClick={() => avisar('top3', f.mes)} disabled={!enc.con_whatsapp}>Avisar al encargado: top 3</Btn>}
        </div>
        {f.invitaciones.length > 0 && (
          <div>
            <div style={{ fontWeight: 600, fontSize: '0.88rem', margin: '4px 0' }}>Invitaciones del equipo</div>
            {f.invitaciones.map(i => (
              <div key={i.id} style={{ fontSize: '0.82rem', borderTop: `1px solid ${C.panel}`, padding: '3px 0', display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                <span>{nombreMes(i.mes)}: {i.tarjetas} tarjetas</span>
                <Chip color={i.estado === 'disponible' ? C.teal : i.estado === 'usada' ? C.ink : C.red}>{ESTADO_INVITACION_LABEL[i.estado]}</Chip>
                <span style={{ color: C.muted }}>
                  {i.uso ? `${i.uso.integrantes} integrantes · ₡${Number(i.uso.monto_crc).toLocaleString('de-DE')} · ${fechaCR(i.uso.usada_en)}` : `vence ${fechaCR(i.vence_en)}`}
                </span>
              </div>
            ))}
          </div>
        )}
        {f.beneficios.length > 0 && (
          <div style={{ fontSize: '0.82rem' }}>
            <div style={{ fontWeight: 600, fontSize: '0.88rem', margin: '4px 0' }}>Beneficios sorpresa entregados</div>
            {f.beneficios.map((b, i) => <div key={i}>{nombreMes(b.mes)} ({b.puesto}.º): {b.beneficio} · a {b.a} · {fmtFecha(b.entregado_en)}</div>)}
          </div>
        )}
      </Card>
    </>
  )
}
