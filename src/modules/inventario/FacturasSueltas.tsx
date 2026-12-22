/**
 * FacturasSueltas — mig 274 (SPEC-aviso-fe-sueltas §6, fase 1 «Ver»). Ruta `/facturas-sueltas` (owner, contador y
 * manager; la base valida rol y local en cada lectura y acción).
 *
 * Arriba el local: owner y contador eligen; el manager ve el suyo (si tiene más de uno, elige entre los suyos). Dos grupos
 * («Sin foto, 3 días o más» y «No conocemos al emisor»), la más vieja primero. Cada fila: emisor, fecha, consecutivo, total
 * con moneda, «hace N días» y «pospuesta N veces». Acciones: «Más tarde» (3 días) y «No es de Satori / descartar» (motivo
 * de la lista; «Otro» con nota). Un emisor que no conocemos lo descartan solo el dueño o el contador. Abajo, «Resueltas
 * (30 días)» con «Deshacer». Nada de esto toca Caja ni pagos (I5).
 *
 * Mig 307: las facturas de un proveedor marcado «se paga sin factura física» (ficha del proveedor) no piden foto: aparecen
 * en su propio grupo, «Sin factura física y sin pago», recién cuando pasaron los días de la marca sin pago unido. En rojo,
 * una semana después de eso.
 */
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import { deshacerSuelta, descartarSuelta, getMisLocales, getSueltas, posponerSuelta } from '../../shared/api/feSueltas'
import { getLocalesCorreo } from '../../shared/api/locales'
import { agrupar, errorDescarte, filaRoja, MOTIVOS, olvidarMemoria, TEXTO_DESCARTADA, textoHace, textoMasTarde, textoPospuesta,
  textoSinPapel, textoTotal, TITULO_GRUPO, type ListaSueltas, type MotivoDescarte, type Resuelta, type Suelta } from '../../shared/fe/sueltas'
import { dateCR, fmtDate } from '../../shared/utils'

const ENVUELVE = { minWidth: 0, overflowWrap: 'anywhere' as const }
const GRIS = { fontSize: '0.72rem', color: 'var(--c-gris)' }

export default function FacturasSueltas() {
  const { profile } = useAuth()
  const navigate = useNavigate()
  const usuario = profile?.id ?? ''

  const [locales, setLocales] = useState<{ id: string; nombre: string }[] | null>(null)
  const [local, setLocal] = useState<string | null>(null)
  const [lista, setLista] = useState<ListaSueltas | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [descartando, setDescartando] = useState<Suelta | null>(null)

  // Locales que ve el usuario (la base: estricto) con su nombre si se puede leer; activos primero.
  useEffect(() => {
    let vivo = true
    ;(async () => {
      const mios = await getMisLocales()
      if (!vivo) return
      if (!mios.ok) { setError(mios.error); setLocales([]); return }
      const nombres = await getLocalesCorreo().catch(() => [])
      const activos = nombres.filter(l => l.is_active && mios.data.includes(l.id))
      const ls = activos.length ? activos.map(l => ({ id: l.id, nombre: l.name })) : mios.data.map(id => ({ id, nombre: id }))
      if (!vivo) return
      setLocales(ls)
      setLocal(ls[0]?.id ?? null)
    })()
    return () => { vivo = false }
  }, [])

  const leer = useCallback(async (loc: string) => {
    const r = await getSueltas(loc)
    if (r.ok) { setLista(r.data); setError(null) } else { setError(r.error); setLista(null) }
  }, [])
  useEffect(() => {
    if (!local) return
    let vivo = true
    void getSueltas(local).then(r => {
      if (!vivo) return
      if (r.ok) { setLista(r.data); setError(null) } else { setError(r.error) }
    })
    return () => { vivo = false }
  }, [local])

  async function correr(clave: string, accion: () => Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string }>,
                        listo: (d: Record<string, unknown>) => string) {
    if (!local) return
    setOcupado(clave); setAviso(null)
    const r = await accion()
    setOcupado(null)
    if (r.ok) {
      setAviso(listo(r.data ?? {}))
      olvidarMemoria(usuario)
      await leer(local)
    } else {
      setAviso(r.error ?? 'No se pudo.')
    }
  }

  const masTarde = (s: Suelta) => void correr(`p${s.id}`, () => posponerSuelta(s.id),
    d => (typeof d.hasta === 'string' ? textoMasTarde(d.hasta) : 'Listo.'))
  const deshacer = (r: Resuelta) => void correr(`d${r.decision_id}`, () => deshacerSuelta(r.decision_id),
    d => (d.resultado === 'ya_no_estaba' ? 'Ya se había cambiado en el Cruce: la quité de «Resueltas».'
      : d.resultado === 'ya_estaba' ? 'Ya estaba deshecha (en el Cruce o en otra pantalla).' : 'Listo: volvió a la lista.'))

  const titulo = (
    <div className="vt-module-header">
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
        <span style={{ fontFamily: 'var(--font-serif)', fontSize: '1.5rem', color: 'var(--c-oro-texto)' }}>票</span>
        <div>
          <div style={{ fontFamily: 'var(--font-serif)', fontSize: '1.15rem', fontWeight: 600, color: 'var(--c-oro-texto)' }}>
            🧾 Facturas sueltas
          </div>
          <div style={{ fontSize: '0.6rem', color: 'var(--c-gris-claro)' }}>Facturas electrónicas sin foto o de un emisor que no conocemos</div>
        </div>
      </div>
      <button className="cash-back-btn" style={{ borderColor: 'var(--c-linea)', color: 'var(--c-gris)' }} onClick={() => navigate('/')}>← Inicio</button>
    </div>
  )

  return (
    <div className="vt-module">
      {titulo}
      <div className="vt-content" style={{ padding: '1rem 1.5rem', maxWidth: 900 }}>
        {locales && locales.length > 1 && (
          <label style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', fontSize: '0.85rem', marginBottom: '0.75rem' }}>
            Local
            <select aria-label="Local" value={local ?? ''} onChange={e => { setAviso(null); setLista(null); setLocal(e.target.value) }}>
              {locales.map(l => <option key={l.id} value={l.id}>{l.nombre}</option>)}
            </select>
          </label>
        )}
        {locales && locales.length === 1 && <p style={GRIS}>Local: {locales[0].nombre}</p>}
        {locales && locales.length === 0 && !error && <p style={GRIS}>No tenés un local asignado: pedile al dueño que te asigne uno.</p>}

        {error && <p role="alert" style={{ fontSize: '0.85rem', color: 'var(--c-laca)' }}>{error}</p>}
        {aviso && <p role="status" style={{ fontSize: '0.85rem' }}>{aviso}</p>}
        {local && !lista && !error && <p style={GRIS}>Cargando…</p>}

        {lista && (
          <>
            <p style={GRIS}>
              Facturas electrónicas emitidas desde el {lista.desde ? fmtDate(lista.desde) : '—'} que todavía no tienen foto en la
              Bandeja ni pago unido, o que son de un emisor que no conocemos. Las de un proveedor que se paga sin factura física
              aparecen solo si pasan sus días sin pago unido. Lo anterior sigue en Inventario → «🔗 Cruce de compras».
            </p>
            {lista.abiertas.length === 0 && <p style={{ fontSize: '0.9rem' }}>No hay facturas sueltas en este local.</p>}
            {agrupar(lista.abiertas).map(g => (
              <section key={g.caso} data-grupo={g.caso} style={{ marginBottom: '1.25rem' }}>
                <div className="vt-sl">{TITULO_GRUPO[g.caso]} ({g.filas.length})</div>
                <div className="vt-tbl-wrap"><table className="vt-tbl">
                  <thead><tr><th>Emisor</th><th>Fecha</th><th className="r">Total</th><th></th></tr></thead>
                  <tbody>{g.filas.map(s => (
                    <tr key={s.id} data-fe={s.id}>
                      <td style={ENVUELVE}>
                        {s.emisor_nombre ?? '—'}
                        <div style={GRIS}>
                          {s.consecutivo ? `N.º ${s.consecutivo}` : s.clave_fin ? `…${s.clave_fin}` : ''}
                          {s.caso === 'emisor' && s.emisor_cedula ? ` · cédula ${s.emisor_cedula}` : ''}
                        </div>
                      </td>
                      <td>
                        {s.fecha_emision ? fmtDate(s.fecha_emision) : '—'}
                        <div style={{ ...GRIS, color: filaRoja(s) ? 'var(--c-laca)' : GRIS.color }}>{textoHace(s.dias)}</div>
                        {s.sin_papel && <div style={GRIS} data-sin-papel>{textoSinPapel(s)}</div>}
                        {textoPospuesta(s.veces_pospuesta) && <div style={GRIS}>{textoPospuesta(s.veces_pospuesta)}</div>}
                      </td>
                      <td className="r">{textoTotal(s.total, s.moneda)}</td>
                      <td>
                        <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                          <button className="tips-btn-ghost" disabled={!!ocupado} onClick={() => masTarde(s)}>Más tarde</button>
                          {s.puede_descartar
                            ? <button className="tips-btn-ghost" disabled={!!ocupado} onClick={() => { setAviso(null); setDescartando(s) }}>No es de Satori / descartar</button>
                            : <span style={GRIS}>Lo descartan el dueño o el contador</span>}
                        </div>
                      </td>
                    </tr>
                  ))}</tbody>
                </table></div>
              </section>
            ))}

            {descartando && local && (
              <Descartar suelta={descartando} ocupado={!!ocupado}
                onCancelar={() => setDescartando(null)}
                onConfirmar={(motivo, nota) => {
                  const s = descartando
                  setDescartando(null)
                  void correr(`x${s.id}`, () => descartarSuelta(s.id, motivo, nota), () => TEXTO_DESCARTADA)
                }} />
            )}

            <section data-bloque="resueltas" style={{ marginTop: '1.5rem' }}>
              <div className="vt-sl">Resueltas (30 días) ({lista.resueltas.length})</div>
              {lista.resueltas.length === 0 ? <p style={GRIS}>Nada resuelto desde acá en los últimos 30 días.</p> : (
                <div className="vt-tbl-wrap"><table className="vt-tbl">
                  <thead><tr><th>Emisor</th><th>Qué se hizo</th><th></th></tr></thead>
                  <tbody>{lista.resueltas.map(r => (
                    <tr key={r.decision_id} data-resuelta={r.decision_id}>
                      <td style={ENVUELVE}>
                        {r.emisor_nombre ?? '—'}
                        <div style={GRIS}>{r.fecha_emision ? fmtDate(r.fecha_emision) : ''} · {textoTotal(r.total, r.moneda)}</div>
                      </td>
                      <td style={ENVUELVE}>
                        {r.accion === 'posponer'
                          ? `Más tarde: vuelve el ${r.hasta ? fmtDate(r.hasta) : '—'}`
                          : `Descartada: ${MOTIVOS.find(m => m.id === r.motivo)?.texto ?? '—'}${r.caso === 'emisor' ? ' (el emisor quedó «no es proveedor»)' : ''}`}
                        {r.nota && <div style={GRIS}>{r.nota}</div>}
                        <div style={GRIS}>{[r.por_nombre, r.en ? fmtDate(dateCR(r.en)) : null].filter(Boolean).join(' · ')}</div>
                      </td>
                      <td>
                        {r.puede_deshacer
                          ? <button className="tips-btn-ghost" disabled={!!ocupado} onClick={() => deshacer(r)}>Deshacer</button>
                          : <span style={GRIS}>Lo deshacen el dueño o el contador</span>}
                      </td>
                    </tr>
                  ))}</tbody>
                </table></div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  )
}

/** Motivo de la lista; «Otro» con nota de 3 letras o más (la base lo vuelve a validar). */
function Descartar({ suelta, ocupado, onCancelar, onConfirmar }: {
  suelta: Suelta
  ocupado: boolean
  onCancelar: () => void
  onConfirmar: (motivo: MotivoDescarte, nota: string | null) => void
}) {
  const [motivo, setMotivo] = useState<MotivoDescarte | null>(null)
  const [nota, setNota] = useState('')
  const problema = errorDescarte(motivo, nota)
  return (
    <div role="dialog" aria-label="Descartar factura" className="vt-card"
      style={{ border: '1px solid var(--c-linea)', borderRadius: 8, padding: '0.9rem', margin: '0.75rem 0' }}>
      <div style={{ fontWeight: 600, marginBottom: '0.4rem' }}>
        No es de Satori / descartar — {suelta.emisor_nombre ?? 'factura'}{suelta.consecutivo ? ` N.º ${suelta.consecutivo}` : ''}
      </div>
      {suelta.caso === 'emisor' && (
        <p style={GRIS}>El emisor queda como «no es proveedor»: sus otras facturas tampoco se avisan. Se puede deshacer.</p>
      )}
      <fieldset style={{ border: 0, padding: 0, display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
        <legend style={{ fontSize: '0.8rem' }}>Motivo</legend>
        {MOTIVOS.map(m => (
          <label key={m.id} style={{ fontSize: '0.85rem' }}>
            <input type="radio" name="motivo-descarte" value={m.id} checked={motivo === m.id} onChange={() => setMotivo(m.id)} /> {m.texto}
          </label>
        ))}
      </fieldset>
      <label style={{ display: 'block', fontSize: '0.8rem', marginTop: '0.5rem' }}>
        Nota {motivo === 'otro' ? '(obligatoria)' : '(opcional)'}
        <input type="text" aria-label="Nota" value={nota} maxLength={300} onChange={e => setNota(e.target.value)}
          style={{ display: 'block', width: '100%', marginTop: '0.2rem' }} />
      </label>
      {motivo && problema && <p role="alert" style={{ fontSize: '0.78rem', color: 'var(--c-laca)' }}>{problema}</p>}
      <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.6rem' }}>
        <button className="tips-btn-ghost" onClick={onCancelar}>Cancelar</button>
        <button className="tips-btn" disabled={ocupado || !!problema}
          onClick={() => motivo && onConfirmar(motivo, nota.trim() === '' ? null : nota.trim())}>Descartar</button>
      </div>
    </div>
  )
}
