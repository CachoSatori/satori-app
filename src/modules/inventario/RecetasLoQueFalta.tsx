/**
 * Mig 280 · «📝 Recetas · lo que falta» (solo owner, detrás de la novedad `recetas280` de Admin → Locales).
 *
 * Arriba de Inventario → «Stock y conteos / Ver conteos»: lo que respondieron los jefes de Barra y Cocina en Satori Conteo
 * sobre lo que le falta a cada ficha. Acá el owner:
 *   · prende o apaga la lista en Satori Conteo de este local (interruptor de la base, inv_receta_encuesta_config);
 *   · «Actualizar preguntas y prioridad»: arma las preguntas desde las dudas del importador (repetible) y ordena por la
 *     venta neta de los últimos 30 días del PoS (código ↔ ficha: lo ya ligado en Recetario; si no hay nada ligado, por
 *     similitud de nombre). Solo ordena, no liga nada;
 *   · ve las respuestas. Pasarlas a las fichas NO se hace acá: lo hace el coordinador con la firma del dueño.
 * Sin montos en pantalla: solo porcentajes de la venta.
 */
import { useCallback, useEffect, useState } from 'react'
import { getVentasProductos } from '../../shared/api/posNdf'
import {
  recetasActivar, recetasGenerar, recetasParaPareja, recetasPrioridad, recetasRespuestas,
  type RespuestasGerencia,
} from '../../shared/api/recetasEncuesta'
import { leerVinculos } from '../../shared/api/recetarioVinculos'
import { emparejar, itemsPrioridad, parejasLigadas, resumenParejas, ventaPorCodigo } from '../recetario/encuesta/prioridad'
import { ligadoHoy } from '../recetario/salud/ordenTablet'
import { textoPct, textoRespuestaGerencia } from '../recetario/encuesta/encuestaRecetasLogica'
import { dateCR, horaCR, todayCR } from '../../shared/utils'
import { diasAtrasCR } from '../ventas/rangosPorDefecto'

type Filtro = 'respondida' | 'abiertas' | 'todas'

export default function RecetasLoQueFalta({ local, nombreLocal }: { local: string; nombreLocal: string }) {
  const [datos, setDatos] = useState<RespuestasGerencia | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [filtro, setFiltro] = useState<Filtro>('respondida')

  const leer = useCallback(async () => {
    const r = await recetasRespuestas(local)
    if (r.ok) { setDatos(r.data); setError(null) } else setError(r.error)
  }, [local])
  useEffect(() => {
    let vivo = true
    void recetasRespuestas(local).then(r => { if (!vivo) return; if (r.ok) { setDatos(r.data); setError(null) } else setError(r.error) })
    return () => { vivo = false }
  }, [local])

  async function actualizar() {
    setOcupado(true); setAviso(null); setError(null)
    try {
      const g = await recetasGenerar()
      if (!g.ok) { setError(g.error); return }
      const rec = await recetasParaPareja()
      if (!rec.ok) { setError(rec.error); return }
      const lig = await leerVinculos(local)
      if (!lig.ok) { setError(lig.error); return }
      const ligado = ligadoHoy(lig.dato)
      const conLigado = [...ligado.values()].some(id => id !== null)
      const hoy = todayCR()
      const v = ventaPorCodigo(await getVentasProductos(local, diasAtrasCR(29, hoy), hoy))
      const parejas = conLigado ? parejasLigadas(v.codigos, ligado) : emparejar(v.codigos, rec.data)
      const p = await recetasPrioridad(local, itemsPrioridad(parejas))
      if (!p.ok) { setError(p.error); return }
      const res = resumenParejas(parejas)
      setAviso(`Listo: ${g.data.abiertas} preguntas abiertas (${g.data.nuevas} nuevas, ${g.data.anuladas} ya no hacen falta). `
        + `${res.codigos80} códigos del PoS hacen el 80 % de la venta de 30 días; ${p.data} fichas ${conLigado ? 'están ligadas' : 'tienen pareja'} `
        + `(${textoPct(res.conFichaPct)} de la venta). ${res.sinPareja80} de esos ${res.codigos80} no tienen ${conLigado ? 'ficha ligada' : 'ficha parecida'}.`)
      await leer()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo actualizar.')
    } finally {
      setOcupado(false)
    }
  }

  async function prender(activa: boolean) {
    setOcupado(true)
    const r = await recetasActivar(local, activa)
    setOcupado(false)
    if (!r.ok) { setError(r.error); return }
    await leer()
  }

  const lista = (datos?.preguntas ?? []).filter(p => filtro === 'todas' ? true
    : filtro === 'respondida' ? p.estado === 'respondida' : p.estado === 'pendiente' || p.estado === 'salteada')

  return (
    <section className="admin-section" data-testid="recetas-lo-que-falta" style={{ margin: '1rem 1.5rem', maxWidth: 980 }}>
      <div className="admin-section-header"><span className="admin-section-title">📝 Recetas · lo que falta</span></div>
      <p style={{ fontSize: '0.75rem', color: 'var(--c-gris)', lineHeight: 1.5, margin: '0.25rem 0 0.75rem' }}>
        Lo que respondieron los jefes de Barra y Cocina en Satori Conteo sobre lo que le falta a cada ficha, empezando por
        lo que más se vende. Pasar las respuestas a las fichas no se hace acá: lo hace el coordinador con tu firma.
      </p>
      {error && <p className="field-error" role="alert">{error}</p>}
      {aviso && <p role="status" style={{ fontSize: '0.8rem', margin: '0.5rem 0' }}>{aviso}</p>}
      {datos && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'center', marginBottom: '0.75rem' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', minHeight: 44, cursor: 'pointer' }}>
              <input type="checkbox" role="switch" aria-label={`Mostrar en Satori Conteo de ${nombreLocal}`} checked={datos.activa}
                disabled={ocupado} onChange={e => void prender(e.target.checked)} />
              {datos.activa ? `Prendida en Satori Conteo de ${nombreLocal}` : `Apagada en Satori Conteo de ${nombreLocal}`}
            </label>
            <button type="button" className="tips-btn-ghost" disabled={ocupado} onClick={() => void actualizar()}>
              {ocupado ? 'Actualizando…' : 'Actualizar preguntas y prioridad'}
            </button>
            <span style={{ fontSize: '0.7rem', color: 'var(--c-gris)' }}>
              {datos.prioridadEn ? `Prioridad por venta: ${dateCR(datos.prioridadEn)} ${horaCR(datos.prioridadEn)}` : 'Sin prioridad por venta todavía'}
            </span>
          </div>
          <ul data-testid="recetas-resumen" style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem', listStyle: 'none', padding: 0, fontSize: '0.8rem' }}>
            <li><strong>{datos.resumen.respondidas}</strong> respondidas</li>
            <li><strong>{datos.resumen.noSe}</strong> «no sé»</li>
            <li><strong>{datos.resumen.pendientes}</strong> pendientes</li>
            <li><strong>{datos.resumen.salteadas}</strong> salteadas</li>
            <li><strong>{datos.resumen.anuladas}</strong> ya no hacen falta</li>
          </ul>
          <div className="vt-nav-tabs" role="tablist" style={{ margin: '0.5rem 0' }}>
            {([['respondida', 'Respondidas'], ['abiertas', 'Sin responder'], ['todas', 'Todas']] as const).map(([id, t]) => (
              <button key={id} type="button" role="tab" aria-selected={filtro === id}
                className={`vt-nav-tab ${filtro === id ? 'active' : ''}`} onClick={() => setFiltro(id)}>{t}</button>
            ))}
          </div>
          {lista.length === 0 ? <p style={{ fontSize: '0.8rem', color: 'var(--c-gris)' }}>Nada para mostrar.</p> : (
            <div style={{ overflowX: 'auto' }}>
              <table className="admin-table" data-testid="recetas-tabla">
                <thead><tr><th>Ficha</th><th>Área</th><th>Pregunta</th><th>Respuesta</th><th>Quién y cuándo</th><th>Venta</th></tr></thead>
                <tbody>
                  {lista.map(p => (
                    <tr key={p.id}>
                      <td>{p.receta}</td>
                      <td>{p.area === 'barra' ? 'Barra' : 'Cocina'}</td>
                      <td>{p.texto}{p.contexto && <div style={{ fontSize: '0.7rem', color: 'var(--c-gris)' }}>{p.tipo === 'sin_ficha' ? 'Se llama: ' : 'Ficha: '}{p.contexto}</div>}</td>
                      <td>{p.respuesta ? textoRespuestaGerencia(p) : p.estado === 'salteada' ? 'Salteada' : p.estado === 'anulada' ? 'Ya no hace falta' : 'Sin responder'}
                        {p.respuesta?.corregida && <div style={{ fontSize: '0.7rem', color: 'var(--c-gris)' }}>corregida ({p.respuesta.veces} respuestas)</div>}</td>
                      <td>{p.respuesta ? `${p.respuesta.quien ?? '—'} · ${dateCR(p.respuesta.en)} ${horaCR(p.respuesta.en)}` : '—'}</td>
                      <td>{p.ventaPct > 0 ? textoPct(p.ventaPct) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  )
}
