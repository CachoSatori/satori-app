/**
 * Mig 279 (D3, el dueño 18-dic) · Reportes → «Negocios»: por negocio del local, las personas que trajo TODO su equipo en
 * el mes (la misma definición del reporte del mes: tarjetas registradas desde la app; la carga inicial no cuenta),
 * cuántas tarjetas y cuántas personas activas tiene su equipo. Solo visibilidad: sin reglas automáticas; el beneficio al
 * encargado lo decide gerencia a mano. Owner y manager (la base lo exige y deja rastro).
 */
import { useEffect, useState } from 'react'
import { getRankingNegocios, aClubError, type FilaRankingNegocio } from '../../shared/api/club'
import { Aviso, Card } from './ui'
import { C, TIPO_NEGOCIO_LABEL } from './estilos'

const n0 = (n: number) => Number(n ?? 0).toLocaleString('de-DE', { maximumFractionDigits: 0 })

export default function RankingNegocios({ mes, local }: { mes: string; local: string | null }) {
  const [filas, setFilas] = useState<FilaRankingNegocio[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  // con muchos negocios (staging: 170), por defecto solo los que trajeron gente; «Ver todos» muestra el resto
  const [todos, setTodos] = useState(false)
  useEffect(() => {
    let vivo = true
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFilas(null); setError(null)
    getRankingNegocios(`${mes}-01`, local)
      .then(f => { if (vivo) setFilas(f) })
      .catch(e => { if (vivo) setError(aClubError(e).message) })
    return () => { vivo = false }
  }, [mes, local])
  const conGente = (filas ?? []).filter(f => Number(f.personas) > 0)
  const sinGente = (filas ?? []).length - conGente.length
  const visibles = todos ? (filas ?? []) : conGente
  const tot = (k: 'personas' | 'tarjetas' | 'equipo_activos') => (filas ?? []).reduce((s, f) => s + Number(f[k] ?? 0), 0)
  return (
    <Card>
      <h3 style={{ margin: '0 0 6px', fontSize: '1rem' }}>Ranking por negocio</h3>
      <div style={{ fontSize: '0.8rem', color: C.muted, marginBottom: 8 }}>
        Las personas que trajo todo el equipo de cada negocio en el mes (tarjetas registradas en caja; la carga inicial no cuenta).
        Sirve para ver qué encargados mueven a su equipo: el beneficio, si lo hay, lo decide gerencia a mano.
      </div>
      {error && <Aviso tono="error">{error}</Aviso>}
      {filas === null && !error ? <div style={{ color: C.muted }}>Cargando…</div> : filas && filas.length === 0 ? (
        <div style={{ color: C.muted }}>Sin negocios en este local.</div>
      ) : filas && (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
            <thead><tr style={{ textAlign: 'left', color: C.muted }}>
              <th>#</th><th>Negocio</th><th>Personas</th><th>Tarjetas</th><th>Equipo activo</th>
            </tr></thead>
            <tbody>
              {visibles.length === 0 && <tr><td /><td colSpan={4} style={{ color: C.muted }}>Ningún negocio trajo gente este mes.</td></tr>}
              {visibles.map((f, i) => (
                <tr key={f.negocio_id} style={{ borderTop: `1px solid ${C.panel}`, color: f.activo ? undefined : C.muted }}>
                  <td>{i + 1}</td>
                  <td>{f.nombre}{f.activo ? '' : ' (inactivo)'} <span style={{ color: C.muted, fontSize: '0.78rem' }}>{TIPO_NEGOCIO_LABEL[f.tipo] ?? f.tipo}</span></td>
                  <td>{n0(f.personas)}</td><td>{n0(f.tarjetas)}</td><td>{n0(f.equipo_activos)}</td>
                </tr>
              ))}
              <tr style={{ borderTop: `2px solid ${C.panel}`, fontWeight: 700 }}>
                <td /><td>Total</td><td>{n0(tot('personas'))}</td><td>{n0(tot('tarjetas'))}</td><td>{n0(tot('equipo_activos'))}</td>
              </tr>
            </tbody>
          </table>
          {sinGente > 0 && (
            <button type="button" onClick={() => setTodos(v => !v)}
              style={{ marginTop: 8, background: 'none', border: 'none', color: C.teal, cursor: 'pointer', padding: 0, fontSize: '0.85rem', textDecoration: 'underline' }}>
              {todos ? 'Ver solo los que trajeron gente' : `Ver todos (${sinGente} ${sinGente === 1 ? 'negocio' : 'negocios'} sin personas este mes)`}
            </button>
          )}
        </div>
      )}
    </Card>
  )
}
