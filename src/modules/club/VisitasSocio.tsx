/**
 * Mig 240 (decisión del dueño, 8-dic): sección «Visitas» de la ficha del socio (Club → Miembros → ficha), debajo del
 * historial de créditos. Antes la ficha decía «Sin movimientos» a un socio que vino varias veces: el historial lista
 * solo créditos y las visitas viven aparte (las usan Ranking y Reportes).
 *
 * Lee por club_socio_visitas (owner y manager; el manager solo ve visitas de sus locales, filtrado en la base).
 * Fecha y hora en hora de Costa Rica, local de cada visita (multi-local) y factura del PoS. La más nueva arriba;
 * 20 por página y «Ver más». Solo lectura: no cambia nada para el socio.
 */
import { useCallback, useEffect, useState } from 'react'
import { getVisitasSocio, aClubError, VISITAS_POR_PAGINA, type VisitaSocio } from '../../shared/api/club'
import { Btn, Card } from './ui'
import { C, fmtFechaHora } from './estilos'
import { textoFacturas } from './visitasSocioTexto'

/** `onCantidad`: cuántas visitas trajo la primera página (null mientras carga o con error), para el texto de arriba. */
export function VisitasSocio({ miembro, onCantidad }: { miembro: string; onCantidad?: (n: number | null) => void }) {
  const [filas, setFilas] = useState<VisitaSocio[] | null>(null)
  const [hayMas, setHayMas] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [cargando, setCargando] = useState(false)
  const [intento, setIntento] = useState(0)

  useEffect(() => {
    let vivo = true
    // la ficha monta esta sección con key = socio: un socio nuevo arranca de cero; acá solo se carga
    getVisitasSocio(miembro)
      .then(v => { if (!vivo) return; setFilas(v); setHayMas(v.length === VISITAS_POR_PAGINA); onCantidad?.(v.length) })
      .catch(e => { if (vivo) setError(aClubError(e).message) })
    return () => { vivo = false }
    // onCantidad es un setter del padre: no se pone en las dependencias para no recargar en cada render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [miembro, intento])

  const verMas = useCallback(async () => {
    if (!filas || filas.length === 0) return
    setCargando(true); setError(null)
    try {
      const ultima = filas[filas.length - 1]
      const v = await getVisitasSocio(miembro, ultima.registrada_en, ultima.id)   // cursor compuesto (240)
      setFilas([...filas, ...v]); setHayMas(v.length === VISITAS_POR_PAGINA)
    } catch (e) { setError(aClubError(e).message) }
    finally { setCargando(false) }
  }, [filas, miembro])

  return (
    <Card>
      <div style={{ fontWeight: 700, marginBottom: 8 }}>Visitas</div>
      {error && (
        <div role="alert" style={{ color: C.red, fontSize: '0.85rem', marginBottom: 6 }}>
          No se pudieron cargar las visitas: {error}{' '}
          {filas === null && <Btn variant="secondary" onClick={() => { setError(null); setIntento(n => n + 1) }}>Reintentar</Btn>}
        </div>
      )}
      {filas === null ? (!error && <div style={{ color: C.muted }}>Cargando…</div>) : filas.length === 0 ? (
        <div style={{ color: C.muted }}>Sin visitas registradas.</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {filas.map(v => (
            <div key={v.id} data-testid="visita" style={{ display: 'flex', gap: 8, fontSize: '0.85rem', borderBottom: `1px solid ${C.panel}`, padding: '4px 0', flexWrap: 'wrap' }}>
              <span style={{ width: 92, color: C.muted }}>{fmtFechaHora(v.registrada_en)}</span>
              <span style={{ flex: 1 }}>{v.local}</span>
              <span style={{ color: C.muted }}>{textoFacturas(v.facturas)}</span>
            </div>
          ))}
          {hayMas && (
            <div style={{ marginTop: 6 }}>
              <Btn variant="secondary" onClick={verMas} disabled={cargando}>{cargando ? 'Cargando…' : 'Ver más'}</Btn>
            </div>
          )}
        </div>
      )}
    </Card>
  )
}
