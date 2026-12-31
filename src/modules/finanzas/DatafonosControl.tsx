/**
 * Finanzas → «Datáfonos» (mig 350, fase 1): control de las liquidaciones que el banco manda por correo. Owner y contador.
 * Responde: ¿el script está corriendo?, ¿qué quedó sin leer?, ¿qué datáfono falta cargar? El owner lo carga acá mismo.
 * No muestra montos: el resumen del mes es la fase 2 (docs/specs/SPEC-liquidaciones-datafono.md §9).
 */
import { useCallback, useEffect, useState } from 'react'
import { getControlDatafonos, guardarDatafono, marcarVista, type ControlDatafonos } from '../../shared/api/datafonos'
import { getLocalesCorreo } from '../../shared/api/locales'
import { haceCuanto } from '../../shared/fe/resumenIngesta'
import { dateCR, horaCR } from '../../shared/utils'
import { MESES } from './finanzasLogica'

const cuando = (iso: string) => `${dateCR(iso)} ${horaCR(iso)}`
const plural = (n: number, uno: string, muchos: string) => `${n} ${n === 1 ? uno : muchos}`
const NOTA = { fontSize: '0.82rem', opacity: 0.7, margin: '0 0 0.75rem' }
const RENGLON = { display: 'flex', gap: '0.4rem 1rem', flexWrap: 'wrap' as const, alignItems: 'center', margin: '0 0 0.9rem', fontSize: '0.82rem' }
const ALERTA = { fontSize: '0.88rem', color: 'var(--c-laca)', fontWeight: 600, margin: '0 0 1rem' }

function Alta({ terminal, locales, guardando, guardar }: {
  terminal: string; locales: { id: string; name: string }[]; guardando: boolean; guardar: (local: string, alias: string) => void
}) {
  const [alias, setAlias] = useState('')
  const [elegido, setElegido] = useState('')
  const local = elegido || (locales.length === 1 ? locales[0].id : '')
  return (
    <form style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }} onSubmit={e => { e.preventDefault(); guardar(local, alias) }}>
      <input className="date-filter" aria-label={`Nombre del datáfono ${terminal}`} placeholder="Nombre (Barra, Salón…)" maxLength={40} value={alias} onChange={e => setAlias(e.target.value)} />
      <select className="date-filter" aria-label={`Local del datáfono ${terminal}`} value={local} onChange={e => setElegido(e.target.value)}>
        <option value="">Local…</option>
        {locales.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
      </select>
      <button className="vt-range-btn" disabled={guardando || !alias.trim() || !local}>Cargar</button>
    </form>
  )
}

function DarPorVista({ guardando, guardar }: { guardando: boolean; guardar: (motivo: string) => void }) {
  const [motivo, setMotivo] = useState<string | null>(null)
  if (motivo === null) return <button className="vt-range-btn" onClick={() => setMotivo('')}>Dar por vista</button>
  return (
    <form style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }} onSubmit={e => { e.preventDefault(); guardar(motivo.trim()) }}>
      <input className="date-filter" autoFocus aria-label="Motivo" placeholder="Motivo (no era una liquidación…)" maxLength={200} value={motivo} onChange={e => setMotivo(e.target.value)} />
      <button className="vt-range-btn" disabled={guardando || motivo.trim().length < 3}>Guardar</button>
      <button type="button" className="vt-range-btn" onClick={() => setMotivo(null)}>Cancelar</button>
    </form>
  )
}

export default function DatafonosControl({ esOwner }: { esOwner: boolean }) {
  const [c, setC] = useState<ControlDatafonos | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [locales, setLocales] = useState<{ id: string; name: string }[]>([])
  const [ocupado, setOcupado] = useState(true)
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null)

  const aplicar = useCallback((r: Awaited<ReturnType<typeof getControlDatafonos>>) => {
    if (r.ok) { setC(r.valor); setError(null) } else setError(r.error)
    setOcupado(false)
  }, [])
  const cargar = useCallback(async () => { setOcupado(true); aplicar(await getControlDatafonos()) }, [aplicar])
  useEffect(() => {
    let vivo = true
    void getControlDatafonos().then(r => { if (vivo) aplicar(r) })
    getLocalesCorreo().then(l => { if (vivo) setLocales(l.filter(x => x.is_active)) })
      .catch(() => { if (vivo) setAviso({ ok: false, texto: 'No se pudieron leer los locales: para cargar un datáfono, volvé a entrar.' }) })
    return () => { vivo = false }
  }, [aplicar])

  const guardar = async (terminal: string, local: string, alias: string, activo: boolean) => {
    setOcupado(true); setAviso(null)
    const r = await guardarDatafono({ terminal, local, alias: alias.trim(), activo })
    setAviso(!r.ok ? { ok: false, texto: r.error }
      : { ok: true, texto: activo ? `«${alias.trim()}» quedó cargado. ${plural(r.valor.pasaron, 'liquidación que esperaba ya cuenta', 'liquidaciones que esperaban ya cuentan')}.` : `«${alias}» quedó de baja.` })
    await cargar()
  }

  const vista = async (id: string, motivo: string | null) => {
    setOcupado(true); setAviso(null)
    const r = await marcarVista(id, motivo)
    setAviso(r.ok ? { ok: true, texto: motivo ? 'Dada por vista. No suma.' : 'Volvió a la lista.' } : { ok: false, texto: r.error })
    await cargar()
  }

  if (error) return <div className="tips-error" role="alert"><span>{error}</span><button onClick={() => void cargar()}>Reintentar</button></div>
  if (!c) return <div style={{ padding: '2rem', textAlign: 'center', opacity: 0.5 }}>Cargando…</div>

  const ahora = new Date()
  const latidos = c.latidos.map(l => ({ ...l, ...haceCuanto(l.ultimo_en, ahora) }))
  const parado = latidos.length === 0 || latidos.some(l => l.alerta)
  const incompletos = c.meses.filter(m => m.sin_leer + m.sin_local > 0)
  const lotesSinLocal = c.sin_local.reduce((a, t) => a + t.lotes, 0)
  const nombre = (terminal: string | null) => c.terminales.find(t => t.terminal === terminal)?.alias ?? terminal ?? 'No se sabe'
  const nombreLocal = (id: string) => locales.find(l => l.id === id)?.name ?? id

  const nombreMes = (mes: string) => `${MESES[Number(mes.slice(5)) - 1]} ${mes.slice(0, 4)}`
  const descartadas = (mes: string | null, titulo: string) => (
    <details key={mes ?? 'versiones'} style={{ fontSize: '0.82rem', margin: '0 0 1rem' }}>
      <summary style={{ cursor: 'pointer' }}>{titulo} · ver por qué</summary>
      {c.vistas.filter(v => v.mes === mes).map(v => (
        <div key={v.id} style={{ ...RENGLON, margin: '0.6rem 0' }}>
          <span>{cuando(v.recibido_en)} · {nombre(v.terminal)} · {v.vista_motivo}</span>
          <button className="vt-range-btn" disabled={ocupado} onClick={() => void vista(v.id, null)}>Deshacer</button>
        </div>
      ))}
    </details>
  )

  return (
    <div className="vt-section">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
        <div className="vt-sl" style={{ margin: 0 }}>💳 Liquidaciones de datáfono · control</div>
        <button className="vt-range-btn" onClick={() => void cargar()} disabled={ocupado}>Actualizar</button>
      </div>
      {aviso && <div role={aviso.ok ? 'status' : 'alert'} className={aviso.ok ? undefined : 'tips-error'} style={{ margin: '0.75rem 0' }}><span>{aviso.texto}</span></div>}

      <div className="vt-kpi-grid" style={{ margin: '1rem 0' }}>
        <div className={`vt-kpi${parado ? ' red' : ''}`} role="group" aria-label="Última corrida">
          <div className="vt-kpi-label">Última corrida</div>
          <div className="vt-kpi-val">{latidos.length === 0 ? 'nunca' : latidos.map(l => (latidos.length > 1 ? `${l.fuente}: ${l.texto}` : l.texto)).join(' · ')}</div>
          <div className="vt-kpi-sub">{parado ? 'Revisar el script del correo' : c.ultima_liquidacion ? `Última liquidación: ${haceCuanto(c.ultima_liquidacion, ahora).texto}` : 'Todavía no llegó ninguna liquidación'}</div>
        </div>
        <div className={`vt-kpi${c.sin_leer_total ? ' red' : ''}`} role="group" aria-label="Sin leer">
          <div className="vt-kpi-label">Sin leer</div>
          <div className="vt-kpi-val">{c.sin_leer_total}</div>
          <div className="vt-kpi-sub">{c.sin_leer_total ? 'No suman en ningún total' : 'Nada por mirar'}</div>
        </div>
        <div className={`vt-kpi${lotesSinLocal ? ' red' : ''}`} role="group" aria-label="Sin local">
          <div className="vt-kpi-label">Sin local</div>
          <div className="vt-kpi-val">{lotesSinLocal}</div>
          <div className="vt-kpi-sub">{lotesSinLocal ? 'Falta cargar el datáfono' : 'Todos los datáfonos están cargados'}</div>
        </div>
      </div>

      {incompletos.map(m => (
        <p key={m.mes} style={ALERTA}>
          {nombreMes(m.mes)} está incompleto: {[m.sin_leer && `${m.sin_leer} sin leer`, m.sin_local && `${m.sin_local} sin local`].filter(Boolean).join(' y ')}.
        </p>
      ))}

      {/* Un mes con descartadas nunca se ve como completo: su total va sin ellas. */}
      {c.meses.filter(m => m.vistas > 0).map(m => descartadas(m.mes, `${nombreMes(m.mes)}: ${plural(m.vistas, 'descartada, no suma', 'descartadas, no suman')}`))}
      {c.vistas.some(v => v.mes === null) && descartadas(null, 'Otras versiones ya vistas')}

      {c.sin_local.length > 0 && <>
        <div className="vt-sl">Datáfonos sin local</div>
        {c.sin_local.map(t => {
          const deBaja = c.terminales.find(x => x.terminal === t.terminal)
          return (
            <div key={t.terminal} style={RENGLON}>
              <span><strong>{t.terminal}</strong> · {plural(t.lotes, 'lote', 'lotes')} · {t.desde === t.hasta ? t.desde : `${t.desde} a ${t.hasta}`}</span>
              {deBaja ? <span>«{deBaja.alias}» está de baja: {esOwner ? 'reactivalo abajo' : 'lo reactiva el dueño'}</span>
                : esOwner ? <Alta terminal={t.terminal} locales={locales} guardando={ocupado} guardar={(l, a) => void guardar(t.terminal, l, a, true)} />
                : <span>Lo carga el dueño</span>}
            </div>
          )
        })}
      </>}

      {c.sin_leer.length > 0 && <>
        <div className="vt-sl">Sin leer</div>
        <p style={NOTA}>Qué hacer: abrí ese correo del banco. Si es una liquidación, avisale al dueño para que se corrija la lectura: cuando se lea bien, cuenta sola. Si no lo es, dala por vista.</p>
        {c.sin_leer.map(l => (
          <div key={l.id} style={RENGLON}>
            <span><strong>{cuando(l.recibido_en)}</strong> · {nombre(l.terminal)}{l.fecha_deposito ? ` · depósito ${l.fecha_deposito}` : ''} · {l.motivo}</span>
            <DarPorVista guardando={ocupado} guardar={m => void vista(l.id, m)} />
          </div>
        ))}
        {c.sin_leer_total > c.sin_leer.length && <p style={NOTA}>Se ven las últimas {c.sin_leer.length} de {c.sin_leer_total}.</p>}
      </>}

      {c.versiones.length > 0 && <>
        <div className="vt-sl">El banco mandó otra versión</div>
        <p style={NOTA}>Mismo lote con otro contenido. Si la que está guardada se leyó bien, cuenta esa y no se cambia sola. Comparalas en el correo: si la buena es la nueva, avisale al dueño; si no, dala por vista.</p>
        {c.versiones.map(v => (
          <div key={v.id} style={RENGLON}>
            <span><strong>{cuando(v.recibido_en)}</strong> · {nombre(v.terminal)} · lote …{v.lote_fin}</span>
            <DarPorVista guardando={ocupado} guardar={m => void vista(v.id, m)} />
          </div>
        ))}
      </>}

      <div className="vt-sl">Datáfonos cargados</div>
      {c.terminales.length === 0 ? <p style={NOTA}>Ninguno todavía. Aparecen arriba cuando llega su primera liquidación.</p> : (
        c.terminales.map(t => (
          <div key={t.terminal} style={RENGLON}>
            <span style={t.activo ? undefined : { opacity: 0.6 }}>
              <strong>{t.alias}{t.activo ? '' : ' (de baja)'}</strong> · {t.terminal} · {nombreLocal(t.location_id)} · {t.ultima_jornada ? `última jornada liquidada: ${t.ultima_jornada}` : 'sin liquidaciones todavía'}
            </span>
            {esOwner && <button className="vt-range-btn" disabled={ocupado} onClick={() => void guardar(t.terminal, t.location_id, t.alias, !t.activo)}>{t.activo ? 'Dar de baja' : 'Reactivar'}</button>}
          </div>
        ))
      )}

      {c.errores.length > 0 && <>
        <div className="vt-sl">Errores (14 días)</div>
        <div className="vt-tbl-wrap"><table className="vt-tbl">
          <thead><tr><th>Cuándo</th><th>Motivo</th></tr></thead>
          <tbody>{c.errores.map((e, i) => <tr key={i}><td>{cuando(e.ts)}</td><td>{e.motivo ?? '—'}</td></tr>)}</tbody>
        </table></div>
      </>}
    </div>
  )
}
