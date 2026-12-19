/**
 * Mig 283 (Regla A, decisión del dueño 18-dic) · Reportes → Negocios → «Top 3 del mes» (SOLO owner; la base lo exige).
 * Una vez por mes la app arma el top 3 de negocios del ranking (el mismo orden que la tabla de abajo) y el owner decide
 * el beneficio sorpresa del ENCARGADO de cada uno; acá registra qué se entregó y cuándo (a quién: el encargado vigente).
 * Nada automático. «Avisar al encargado» abre wa.me con el texto armado («usted»); nada se envía solo. Un registro mal
 * cargado se anula con nota (queda quién y cuándo) y se vuelve a registrar.
 */
import { useCallback, useEffect, useState } from 'react'
import { getTop3Negocios, registrarBeneficioNegocio, anularBeneficioNegocio, getAvisoEncargado, aClubError, type FilaTop3 } from '../../shared/api/club'
import { linkAvisoEncargado, nombreMes } from './encargadoTexto'
import { Aviso, Btn, Card } from './ui'
import { C, fmtFecha, inputStyle, labelStyle } from './estilos'
import { todayCR } from '../../shared/utils'

export default function Top3Negocios({ mes, local }: { mes: string; local: string | null }) {
  const [filas, setFilas] = useState<FilaTop3[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [form, setForm] = useState<{ negocio: string; texto: string; fecha: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)

  const cargar = useCallback(async () => {
    try { setFilas(await getTop3Negocios(`${mes}-01`, local)) } catch (e) { setError(aClubError(e).message) }
  }, [mes, local])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFilas(null); setError(null); setOk(null); setForm(null)
    cargar()
  }, [cargar])

  async function registrar() {
    if (!form) return
    setOcupado(true); setError(null); setOk(null)
    try { await registrarBeneficioNegocio(form.negocio, `${mes}-01`, form.texto, form.fecha); setOk('Beneficio registrado.'); setForm(null); await cargar() }
    catch (e) { setError(aClubError(e).message) }
    finally { setOcupado(false) }
  }
  async function anular(id: number) {
    const nota = window.prompt('¿Por qué se anula este registro? (de 5 a 300 caracteres)')
    if (!nota) return
    setOcupado(true); setError(null); setOk(null)
    try { await anularBeneficioNegocio(id, nota); setOk('Registro anulado: podés cargarlo de nuevo.'); await cargar() }
    catch (e) { setError(aClubError(e).message) }
    finally { setOcupado(false) }
  }
  async function avisar(negocio: string) {
    const w = window.open('', '_blank')
    setError(null); setOk(null)
    try {
      const wa = linkAvisoEncargado(await getAvisoEncargado(negocio, 'top3', `${mes}-01`))
      if (!wa) { w?.close(); setError('El WhatsApp del encargado no sirve: corregilo en Miembros.'); return }
      if (w) { w.opener = null; w.location.href = wa } else window.open(wa, '_blank', 'noopener')
      setOk('Se abrió WhatsApp: revisá el mensaje y mandalo.')
    } catch (e) { w?.close(); setError(aClubError(e).message) }
  }

  return (
    <Card style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <h3 style={{ margin: 0, fontSize: '1rem' }}>Top 3 de {nombreMes(mes)} · beneficio sorpresa</h3>
      <div style={{ fontSize: '0.8rem', color: C.muted }}>
        Los 3 negocios que más gente trajeron en el mes. Vos decidís la sorpresa para el encargado de cada uno; acá queda qué
        se entregó, a quién y cuándo. Solo lo ve el owner.
      </div>
      {error && <Aviso tono="error" onClose={() => setError(null)}>{error}</Aviso>}
      {ok && <Aviso tono="ok" onClose={() => setOk(null)}>{ok}</Aviso>}
      {filas === null && !error && <div style={{ color: C.muted }}>Cargando…</div>}
      {filas && filas.length === 0 && <div style={{ color: C.muted }}>Ningún negocio trajo gente este mes.</div>}
      {filas?.map(f => (
        <div key={f.negocio_id} style={{ borderTop: `1px solid ${C.panel}`, paddingTop: 6 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
            <strong>{f.puesto}.º {f.nombre}</strong>
            <span style={{ fontSize: '0.8rem', color: C.muted }}>{f.personas} personas · {f.tarjetas} tarjetas</span>
          </div>
          <div style={{ fontSize: '0.82rem' }}>
            Encargado: {f.encargado ? f.encargado.nombre : <span style={{ color: C.red }}>sin encargado (elegilo en la ficha del negocio)</span>}
          </div>
          {f.beneficio ? (
            <div style={{ fontSize: '0.82rem', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span>Entregado: <strong>{f.beneficio.beneficio}</strong> · a {f.beneficio.a} · {fmtFecha(f.beneficio.entregado_en)}</span>
              <Btn variant="ghost" onClick={() => anular(f.beneficio!.id)} disabled={ocupado}>Anular</Btn>
            </div>
          ) : f.encargado && (form?.negocio === f.negocio_id ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
              <label><span style={labelStyle}>Qué se le entregó</span>
                <input value={form.texto} onChange={e => setForm({ ...form, texto: e.target.value })} style={inputStyle} maxLength={300} placeholder="Ej.: cena para dos" />
              </label>
              <label><span style={labelStyle}>Cuándo</span>
                <input type="date" value={form.fecha} onChange={e => setForm({ ...form, fecha: e.target.value })} style={inputStyle} max={todayCR()} />
              </label>
              <div style={{ display: 'flex', gap: 8 }}>
                <Btn variant="secondary" onClick={() => setForm(null)} style={{ flex: 1 }}>Cancelar</Btn>
                <Btn onClick={registrar} disabled={ocupado || form.texto.trim().length < 3 || !form.fecha} style={{ flex: 2 }}>{ocupado ? 'Guardando…' : 'Registrar entrega'}</Btn>
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
              <Btn variant="secondary" onClick={() => setForm({ negocio: f.negocio_id, texto: '', fecha: todayCR() })}>Registrar beneficio entregado</Btn>
              <Btn variant="secondary" onClick={() => avisar(f.negocio_id)}>Avisar al encargado</Btn>
            </div>
          ))}
        </div>
      ))}
    </Card>
  )
}
