/**
 * «📥 Importar fichas» — R3 recetas, SOLO owner. Carga el `lote.json` que arma `scripts/recetario/armar-lote.ts` en la
 * base de la marca con `recetario_importar_lote` (mig 248; sin migración nueva). Va arriba de «Stock y conteos / Ver
 * conteos» solo si el owner prendió «Importar fichas» en Admin → Locales (novedad `fichas248`, regla 4). Igual, la base
 * responde 42501 a cualquiera que no sea owner.
 *
 * 1) Elegir el archivo → se valida EN EL CLIENTE (un archivo que no es un lote no se manda) y se muestra el resumen
 *    previo (fichas, por área, completas / por completar / dudosas, md5 del archivo).
 * 2) «Importar» → confirmación → una llamada (una transacción en la base). Resultado por estado y dudas por tipo.
 * 3) Historial de corridas.
 * La importación es repetible por `id_origen`: volver a importar el mismo lote da «sin cambios».
 */
import { useCallback, useEffect, useState } from 'react'
import { md5Hex } from '../recetario/importar/md5'
import { resumenPrevio, validarLoteTexto, type ResumenPrevio } from '../recetario/importar/validarLote'
import type { Lote } from '../recetario/importar/tipos'
import { agruparResultados, ESTADOS_RESULTADO } from '../recetario/importar/resultadoImportacion'
import {
  getCorridas, getDudasCorrida, importarLote, type Corrida, type ResumenImportacion,
} from '../../shared/api/recetarioImportar'

const AREA_TXT: Record<string, string> = { cocina: 'Cocina', sushi: 'Sushi', barra: 'Barra' }

const ESTADO_TXT: Record<string, string> = {
  creada: 'Creadas', actualizada: 'Actualizadas', sin_cambios: 'Sin cambios', publicada: 'Publicadas',
  conflicto: 'En conflicto (editadas en la app: no se tocaron)', error: 'Con error al guardar', rechazada: 'Rechazadas',
}

const fechaCR = (iso: string) => {
  try {
    return new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso))
  } catch { return iso }
}

const th: React.CSSProperties = { textAlign: 'left', padding: '0.3rem 0.5rem', fontWeight: 600, whiteSpace: 'nowrap' }
const td: React.CSSProperties = { padding: '0.3rem 0.5rem', whiteSpace: 'nowrap' }
const tdn: React.CSSProperties = { ...td, textAlign: 'right' }

interface Elegido { nombre: string; bytes: number; md5: string; lote: Lote; resumen: ResumenPrevio }

export default function RecetarioImportar() {
  const [elegido, setElegido] = useState<Elegido | null>(null)
  const [motivos, setMotivos] = useState<string[] | null>(null)
  const [confirmar, setConfirmar] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [resultado, setResultado] = useState<ResumenImportacion | null>(null)
  const [dudas, setDudas] = useState<{ fichas: number; por_tipo: Record<string, number> } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [corridas, setCorridas] = useState<(Corrida & { quien: string | null })[] | null>(null)
  const [errorHist, setErrorHist] = useState<string | null>(null)

  const leerHistorial = useCallback(async () => {
    const r = await getCorridas()
    if (r.ok) { setCorridas(r.dato); setErrorHist(null) } else setErrorHist(r.error)
  }, [])
  useEffect(() => {
    let vivo = true
    void getCorridas().then(r => {
      if (!vivo) return
      if (r.ok) setCorridas(r.dato); else setErrorHist(r.error)
    })
    return () => { vivo = false }
  }, [])

  const elegir = async (archivo: File | undefined) => {
    setElegido(null); setMotivos(null); setConfirmar(false); setResultado(null); setDudas(null); setError(null)
    if (!archivo) return
    const buf = new Uint8Array(await archivo.arrayBuffer())
    let texto: string
    try { texto = new TextDecoder('utf-8', { fatal: true }).decode(buf) } catch { setMotivos(['El archivo no es texto (UTF-8): no es un lote.json.']); return }
    const v = validarLoteTexto(texto, buf.length)
    if (!v.ok) { setMotivos(v.motivos); return }
    setElegido({ nombre: archivo.name, bytes: buf.length, md5: md5Hex(buf), lote: v.lote, resumen: resumenPrevio(v.lote) })
  }

  const importar = async () => {
    if (!elegido || enviando) return
    setEnviando(true); setError(null)
    const r = await importarLote(elegido.lote)
    setEnviando(false); setConfirmar(false)
    if (!r.ok) { setError(r.error); return }
    setResultado(r.dato)
    const d = await getDudasCorrida(r.dato.corrida)
    setDudas(d.ok ? d.dato : null)
    void leerHistorial()
  }

  const rp = elegido?.resumen
  const grupos = resultado ? agruparResultados(resultado.resultados) : null
  const tiposDudaPrevio = rp ? Object.entries(rp.dudas_por_tipo).sort((a, b) => b[1] - a[1]) : []

  return (
    <div data-testid="importar-fichas" style={{ padding: '1rem 0', maxWidth: 1000, borderBottom: '1px solid var(--c-linea)', marginBottom: '1rem' }}>
      <div style={{ fontFamily: 'var(--font-serif)', fontSize: '1.05rem', color: 'var(--c-oro-texto)', marginBottom: '0.35rem' }}>
        📥 Importar fichas
      </div>
      <p style={{ fontSize: '0.75rem', color: 'var(--c-gris)', lineHeight: 1.5, marginBottom: '0.75rem' }}>
        Carga las fichas técnicas de Drive en el recetario de la marca. Elegí el <strong>lote.json</strong> que arma el script
        del recetario. Primero ves un resumen; nada se cambia hasta que tocás «Importar» y confirmás. Se puede repetir:
        la misma ficha actualiza su receta, y lo que se editó en la app no se pisa. Solo se publica lo completo y sin dudas;
        lo demás queda como borrador «por completar».
      </p>

      <label style={{ fontSize: '0.8rem', display: 'inline-flex', flexDirection: 'column', gap: '0.3rem' }}>
        Archivo del lote (.json)
        <input type="file" accept=".json,application/json" aria-label="Archivo del lote"
          disabled={enviando} onChange={e => { void elegir(e.target.files?.[0]); e.target.value = '' }} />
      </label>

      {motivos && (
        <div role="alert" data-testid="lote-invalido" className="field-error" style={{ marginTop: '0.75rem', fontSize: '0.8rem' }}>
          <strong>Este archivo no se puede importar (no se mandó nada):</strong>
          <ul style={{ margin: '0.3rem 0 0 1.1rem' }}>{motivos.map((x, i) => <li key={i}>{x}</li>)}</ul>
        </div>
      )}

      {elegido && rp && (
        <div data-testid="resumen-previo" style={{ marginTop: '0.9rem', fontSize: '0.8rem' }}>
          <div style={{ fontWeight: 600, marginBottom: '0.3rem' }}>Resumen antes de importar</div>
          <div style={{ color: 'var(--c-gris)', marginBottom: '0.4rem', wordBreak: 'break-all' }}>
            {elegido.nombre} · {(elegido.bytes / 1024).toFixed(0)} KB · md5 <code data-testid="md5">{elegido.md5}</code>
          </div>
          <div style={{ marginBottom: '0.4rem' }}>
            <span data-testid="previo-fichas">{rp.fichas}</span> fichas · <span data-testid="previo-completas">{rp.completas}</span> completas
            · <span data-testid="previo-por-completar">{rp.por_completar}</span> por completar
            · <span data-testid="previo-dudosas">{rp.dudosas}</span> con dudas
            · {rp.referidas} sub-recetas sin ficha · {rp.insumos_glosario} insumos en el glosario
            · {rp.lineas_validas} de {rp.lineas} líneas válidas
            {rp.tablero != null && <> · el tablero cuenta {rp.tablero}</>}
          </div>
          <table style={{ borderCollapse: 'collapse', fontSize: '0.78rem', marginBottom: '0.5rem' }}>
            <thead><tr><th style={th}>Área</th><th style={th}>Fichas</th><th style={th}>Completas</th><th style={th}>Por completar</th><th style={th}>Con dudas</th></tr></thead>
            <tbody>
              {rp.por_area.map(a => (
                <tr key={a.area} data-testid={`previo-area-${a.area}`}>
                  <td style={td}>{AREA_TXT[a.area] ?? a.area}</td><td style={tdn}>{a.fichas}</td><td style={tdn}>{a.completas}</td>
                  <td style={tdn}>{a.por_completar}</td><td style={tdn}>{a.dudosas}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {tiposDudaPrevio.length > 0 && (
            <div style={{ color: 'var(--c-gris)', marginBottom: '0.5rem' }}>
              Dudas del lector: {tiposDudaPrevio.map(([t, n]) => `${t} ${n}`).join(' · ')}
            </div>
          )}

          {resultado ? (
            <p style={{ color: 'var(--c-gris)' }}>Importado. Para volver a importar, elegí el archivo otra vez.</p>
          ) : !confirmar ? (
            <button className="tips-btn" disabled={enviando} onClick={() => setConfirmar(true)}>Importar</button>
          ) : (
            <div role="dialog" aria-label="Confirmar importación" data-testid="confirmar"
              style={{ border: '1px solid var(--c-linea)', borderRadius: 6, padding: '0.6rem 0.8rem', maxWidth: 560 }}>
              <p style={{ marginBottom: '0.5rem' }}>
                ¿Importar {rp.fichas} fichas ({rp.completas} se publican; el resto queda como borrador) a la base de la marca?
                Es una sola transacción: si algo falla, no cambia nada.
              </p>
              {rp.completas > 0 && (
                <p data-testid="aviso-deshechas" style={{ marginBottom: '0.5rem', color: 'var(--c-oro-texto)' }}>
                  Ojo: si en «Para publicar» deshiciste una preparación, publicala antes de importar. Acá no se revisa, y un plato puede quedar publicado sin ella.
                </p>
              )}
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <button className="tips-btn" disabled={enviando} onClick={() => void importar()}>
                  {enviando ? 'Importando…' : 'Sí, importar'}
                </button>
                <button className="tips-btn-ghost" disabled={enviando} onClick={() => setConfirmar(false)}>Cancelar</button>
              </div>
            </div>
          )}
        </div>
      )}

      {error && <p role="alert" className="field-error" style={{ marginTop: '0.75rem', fontSize: '0.8rem' }}>{error}</p>}

      {resultado && grupos && (
        <div data-testid="resultado" role="status" style={{ marginTop: '0.9rem', fontSize: '0.8rem' }}>
          <div style={{ fontWeight: 600, marginBottom: '0.3rem' }}>Listo · corrida {resultado.corrida}</div>
          <table style={{ borderCollapse: 'collapse', fontSize: '0.78rem', marginBottom: '0.4rem' }}>
            <tbody>
              {ESTADOS_RESULTADO.filter(k => (grupos[k] ?? 0) > 0 || ['creada', 'actualizada', 'sin_cambios', 'conflicto', 'rechazada'].includes(k)).map(k => (
                <tr key={k} data-testid={`res-${k}`}><td style={td}>{ESTADO_TXT[k]}</td><td style={tdn}>{grupos[k] ?? 0}</td></tr>
              ))}
            </tbody>
          </table>
          <div style={{ color: 'var(--c-gris)', marginBottom: '0.3rem' }}>
            {resultado.fichas} fichas · {resultado.referidas} sub-recetas sin ficha · {resultado.completas} completas ·{' '}
            {resultado.por_completar} por completar · {resultado.dudosas} con dudas · insumos nuevos {resultado.insumos_creados}
            {resultado.insumos_en_conflicto > 0 && <> · insumos en conflicto {resultado.insumos_en_conflicto}</>}
            {resultado.no_vinieron > 0 && <> · {resultado.no_vinieron} fichas importadas antes no vinieron en este lote</>}
          </div>
          {dudas && (
            <div data-testid="dudas-corrida" style={{ color: 'var(--c-gris)' }}>
              Dudas de las {dudas.fichas} fichas que escribió esta corrida:{' '}
              {Object.keys(dudas.por_tipo).length === 0 ? 'ninguna'
                : Object.entries(dudas.por_tipo).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t} ${n}`).join(' · ')}
            </div>
          )}
        </div>
      )}

      <div style={{ marginTop: '1rem' }}>
        <div style={{ fontWeight: 600, fontSize: '0.8rem', marginBottom: '0.3rem' }}>Historial de importaciones</div>
        {errorHist && <p className="field-error" style={{ fontSize: '0.75rem' }}>{errorHist}</p>}
        {corridas && corridas.length === 0 && <p style={{ fontSize: '0.75rem', color: 'var(--c-gris)' }}>Todavía no hay importaciones.</p>}
        {corridas && corridas.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <table data-testid="historial" style={{ borderCollapse: 'collapse', fontSize: '0.75rem' }}>
              <thead><tr>
                <th style={th}>#</th><th style={th}>Fecha</th><th style={th}>Quién</th><th style={th}>Fichas</th>
                <th style={th}>Completas</th><th style={th}>Por completar</th><th style={th}>Con dudas</th><th style={th}>Resultados</th>
              </tr></thead>
              <tbody>
                {corridas.map(c => {
                  const r = c.resumen
                  const g = agruparResultados(r.resultados ?? {})
                  return (
                    <tr key={c.id}>
                      <td style={tdn}>{c.id}</td><td style={td}>{fechaCR(c.hecho_en)}</td><td style={td}>{c.quien ?? '—'}</td>
                      <td style={tdn}>{r.fichas ?? 0}</td><td style={tdn}>{r.completas ?? 0}</td><td style={tdn}>{r.por_completar ?? 0}</td>
                      <td style={tdn}>{r.dudosas ?? 0}</td>
                      <td style={td}>{Object.entries(g).map(([k, n]) => `${ESTADO_TXT[k]?.split(' (')[0] ?? k} ${n}`).join(' · ') || '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
