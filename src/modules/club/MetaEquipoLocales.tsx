/**
 * Mig 283 (decisión del dueño, 18-dic) · Club → Locales (solo owner): meta del equipo de cada negocio y vencimiento de
 * la invitación grupal, por local. La meta son las tarjetas del equipo en el mes (de la app; la carga inicial no cuenta);
 * por defecto 10. La invitación vence a los N días de ganada (por defecto 60). Cada cambio queda en
 * club_config_historial. Una invitación ya ganada no cambia si después se cambia la meta.
 */
import { useEffect, useState } from 'react'
import { C, inputStyle } from './estilos'
import { getMetasLocales, setMetaLocal, aClubError, type LocalClub, type MetaEquipoLocal } from '../../shared/api/club'

const entero = (s: string, min: number, max: number) => { const n = Number(s); return Number.isInteger(n) && n >= min && n <= max ? n : null }

export default function MetaEquipoLocales({ locales }: { locales: LocalClub[] }) {
  const [vals, setVals] = useState<Record<string, { meta: string; dias: string }>>({})
  const [guardados, setGuardados] = useState<Record<string, MetaEquipoLocal>>({})
  const [msg, setMsg] = useState<{ id: string; ok: boolean; texto: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState<string | null>(null)
  useEffect(() => {
    let vivo = true
    getMetasLocales().then(r => {
      if (!vivo) return
      setGuardados(r)
      setVals(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, { meta: String(v.equipo_meta_tarjetas), dias: String(v.invitacion_grupal_vence_dias) }])))
    }).catch(e => { if (vivo) setError(aClubError(e).message) })
    return () => { vivo = false }
  }, [])
  async function guardar(id: string, nombre: string) {
    const v = vals[id]; const meta = entero(v?.meta ?? '', 1, 500); const dias = entero(v?.dias ?? '', 1, 365)
    if (meta == null || dias == null) { setMsg({ id, ok: false, texto: 'Meta de 1 a 500 tarjetas y vencimiento de 1 a 365 días.' }); return }
    setOcupado(id); setMsg(null)
    try {
      await setMetaLocal(id, { equipo_meta_tarjetas: meta, invitacion_grupal_vence_dias: dias })
      setGuardados(g => ({ ...g, [id]: { equipo_meta_tarjetas: meta, invitacion_grupal_vence_dias: dias } }))
      setMsg({ id, ok: true, texto: `${nombre}: meta ${meta} tarjetas, vence a los ${dias} días.` })
    } catch (e) { setMsg({ id, ok: false, texto: aClubError(e).message }) }
    finally { setOcupado(null) }
  }
  const campo = { ...inputStyle, padding: '0.5rem 0.6rem', width: 90 }
  return (
    <div style={{ background: '#fff', border: `1px solid ${C.border}`, borderRadius: 8, padding: '10px 12px', display: 'grid', gap: 8 }}>
      <strong style={{ fontSize: 13 }}>Meta del equipo de cada negocio</strong>
      <p style={{ fontSize: 12, color: C.ink, margin: 0 }}>
        Si el equipo de un negocio llega a estas tarjetas en el mes, gana una invitación grupal (un crédito por integrante que
        venga, todos en una misma visita), que se usa en caja con el código que su encargado genera en el portal y vence a los días que pongas.
      </p>
      {error && <p style={{ color: C.red, fontSize: 13, margin: 0 }}>{error}</p>}
      {!error && locales.map(l => {
        const v = vals[l.id] ?? { meta: '', dias: '' }; const g = guardados[l.id]
        const cambio = !g || v.meta !== String(g.equipo_meta_tarjetas) || v.dias !== String(g.invitacion_grupal_vence_dias)
        return (
          <div key={l.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, fontWeight: 600, minWidth: 110 }}>{l.nombre}</span>
            <label style={{ fontSize: 12 }}>Meta <input aria-label={`Meta del equipo de ${l.nombre}`} inputMode="numeric" style={campo} value={v.meta}
              onChange={e => setVals(x => ({ ...x, [l.id]: { ...v, meta: e.target.value.replace(/\D/g, '') } }))} /> tarjetas</label>
            <label style={{ fontSize: 12 }}>Vence a los <input aria-label={`Días de vencimiento de la invitación de ${l.nombre}`} inputMode="numeric" style={campo} value={v.dias}
              onChange={e => setVals(x => ({ ...x, [l.id]: { ...v, dias: e.target.value.replace(/\D/g, '') } }))} /> días</label>
            <button className="cash-back-btn" disabled={!cambio || ocupado !== null} onClick={() => void guardar(l.id, l.nombre)}>{ocupado === l.id ? 'Guardando…' : 'Guardar'}</button>
            {msg?.id === l.id && <span style={{ fontSize: 12, color: msg.ok ? C.teal : C.red }}>{msg.texto}</span>}
          </div>
        )
      })}
    </div>
  )
}
