/**
 * Mig 279 (pedido del dueño, 18-dic) · Ficha del negocio (Club → Negocios → tocar un negocio). Owner y manager del local
 * del negocio; el cajero no llega a Negocios y la base le niega la ficha (42501).
 *
 *  · Contacto del negocio (nombre y teléfono directo del dueño o encargado): se guarda con `club_negocio_contacto_guardar`.
 *  · Link para el equipo (`/e/<token>`): sus empleados se inscriben solos como referentes de este negocio y quedan
 *    activos enseguida (D1). «Enviar link a sus empleados por WhatsApp» abre wa.me al teléfono de contacto con el texto
 *    armado («usted»); «Copiar link»; «Regenerar link» (con confirmación: el anterior deja de servir). El token se pide
 *    recién al tocar (queda en la auditoría).
 *  · Su equipo (alta y origen) y las personas traídas por todo el equipo, mes a mes (D3: solo visibilidad; la misma
 *    definición del reporte del mes: tarjetas de la app).
 *  · «Ya estaban en el Club» (ronda 2, decisión del dueño): quien se anotó con un WhatsApp que ya estaba en el Club (la
 *    página pública no lo dice). Un referente con el nombre que coincide pasó a este negocio («viene de …», con «Deshacer»);
 *    uno que no coincide no se movió; un socio queda «pendiente de doble rol».
 *  · Mig 283: «Encargado» (un miembro del Club, con historial) y «Meta del equipo» del mes (`EncargadoNegocio`).
 */
import { useCallback, useEffect, useState } from 'react'
import { getFichaNegocio, guardarContactoNegocio, linkNegocio, deshacerReasignacion, aClubError, type FichaNegocio as Ficha } from '../../shared/api/club'
import { urlEquipoNegocio } from './qrFormato'
import { CONFIRMA_DESHACER, textoIntento } from './fichaNegocioTexto'
import { formatoWhatsApp, linkEquipoWhatsApp, ORIGEN_MIEMBRO_LABEL } from './altaWhatsApp'
import { Aviso, Btn, Card, Chip } from './ui'
import EncargadoNegocio from './EncargadoNegocio'
import { C, fmtFecha, fmtFechaHora, inputStyle, labelStyle, TIPO_MIEMBRO_LABEL, TIPO_NEGOCIO_LABEL } from './estilos'

export const SIN_TELEFONO_NEGOCIO = 'Cargá el teléfono de contacto del negocio para mandarle el link por WhatsApp.'
export const CONFIRMA_REGENERAR = 'Regenerar el link del equipo: el link anterior deja de servir y quien lo tenga ya no se puede inscribir. Las personas ya inscriptas siguen igual. ¿Seguir?'

const MES_CORTO = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const fmtMes = (m: string) => { const [a, n] = m.split('-'); return `${MES_CORTO[Number(n) - 1] ?? n} ${a}` }

export default function FichaNegocio({ id, onVolver, onEditar }: { id: string; onVolver: () => void; onEditar: () => void }) {
  const [f, setF] = useState<Ficha | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [nombre, setNombre] = useState('')
  const [tel, setTel] = useState('')
  const [ocupado, setOcupado] = useState<'contacto' | 'wa' | 'copiar' | 'regenerar' | 'deshacer' | null>(null)
  const [link, setLink] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    setError(null)
    try {
      const d = await getFichaNegocio(id)
      setF(d); setNombre(d.contacto_nombre ?? ''); setTel(d.contacto_telefono ?? '')
    } catch (e) { setError(aClubError(e).message) }
  }, [id])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { cargar() }, [cargar])

  async function guardarContacto() {
    setOcupado('contacto'); setError(null); setOk(null)
    try { await guardarContactoNegocio(id, nombre, tel); setOk('Contacto guardado.'); await cargar() }
    catch (e) { setError(aClubError(e).message) }
    finally { setOcupado(null) }
  }

  async function pedirLink(regenerar: boolean): Promise<string | null> {
    try {
      const url = urlEquipoNegocio(await linkNegocio(id, regenerar))
      setLink(url)
      return url
    } catch (e) { setError(aClubError(e).message); return null }
  }

  async function enviarWhatsApp() {
    if (!f) return
    // la ventana se abre YA (dentro del toque) y después se le pone la dirección: si no, el navegador la bloquea
    const w = window.open('', '_blank')
    setOcupado('wa'); setError(null); setOk(null)
    const url = link ?? await pedirLink(false)
    const wa = url ? linkEquipoWhatsApp(f.contacto_telefono, f.contacto_nombre, f.nombre, url) : null
    setOcupado(null)
    if (!wa) { w?.close(); if (url) setError('No se pudo armar el link de WhatsApp: copiá el link y mandalo a mano.'); return }
    if (w) { w.opener = null; w.location.href = wa } else window.open(wa, '_blank', 'noopener')
    setOk('Se abrió WhatsApp: revisá el mensaje y mandalo.')
    if (!f.tiene_link) await cargar()
  }

  async function copiar() {
    setOcupado('copiar'); setError(null); setOk(null)
    const url = link ?? await pedirLink(false)
    setOcupado(null)
    if (!url) return
    try { await navigator.clipboard.writeText(url); setOk('Link copiado.') }
    catch { setOk('Copiá el link de abajo.') }
    if (!f?.tiene_link) await cargar()
  }

  async function deshacer(intento: number, nombre: string, antes: string | null) {
    if (!window.confirm(CONFIRMA_DESHACER(nombre, antes))) return
    setOcupado('deshacer'); setError(null); setOk(null)
    try { await deshacerReasignacion(intento); setOk(`${nombre} volvió a ${antes ?? 'no tener negocio'}.`); await cargar() }
    catch (e) { setError(aClubError(e).message) }
    finally { setOcupado(null) }
  }

  async function regenerar() {
    if (!window.confirm(CONFIRMA_REGENERAR)) return
    setOcupado('regenerar'); setError(null); setOk(null)
    const url = await pedirLink(true)
    setOcupado(null)
    if (url) { setOk('Link nuevo listo: el anterior ya no sirve. Mandá el nuevo.'); await cargar() }
  }

  if (!f) {
    return (
      <div className="tips-body" style={{ maxWidth: 640, display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
        <Btn variant="secondary" onClick={onVolver}>← Negocios</Btn>
        {error ? <Aviso tono="error">{error}</Aviso> : <div style={{ textAlign: 'center', color: C.muted, padding: '2rem' }}>Cargando…</div>}
      </div>
    )
  }
  const telGuardado = f.contacto_telefono ?? ''
  const activos = f.equipo.filter(m => m.estado === 'activo').length
  const total12 = f.meses.reduce((s, m) => s + Number(m.personas ?? 0), 0)

  return (
    <div className="tips-body" style={{ maxWidth: 640, display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
      <div style={{ display: 'flex', gap: 8 }}>
        <Btn variant="secondary" onClick={onVolver}>← Negocios</Btn>
        <Btn variant="secondary" onClick={onEditar}>Editar datos</Btn>
      </div>
      <Card>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <strong style={{ fontSize: '1.15rem', flex: 1 }}>{f.nombre}</strong>
          <Chip>{TIPO_NEGOCIO_LABEL[f.tipo]}</Chip>
          {!f.activo && <Chip color={C.red}>inactivo</Chip>}
        </div>
        <div style={{ fontSize: '0.85rem', color: C.muted, marginTop: 4 }}>{activos} {activos === 1 ? 'persona activa' : 'personas activas'} en su equipo</div>
      </Card>
      {error && <Aviso tono="error" onClose={() => setError(null)}>{error}</Aviso>}
      {ok && <Aviso tono="ok" onClose={() => setOk(null)}>{ok}</Aviso>}

      <Card style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ fontWeight: 700 }}>Contacto del negocio</div>
        <div style={{ fontSize: '0.82rem', color: C.muted }}>El dueño o encargado: a este teléfono le mandás el link para su equipo. Solo lo ven owner y manager.</div>
        <label><span style={labelStyle}>Nombre de contacto</span>
          <input value={nombre} onChange={e => setNombre(e.target.value)} style={inputStyle} placeholder="Nombre y apellido" maxLength={120} />
        </label>
        <label><span style={labelStyle}>Teléfono / WhatsApp</span>
          <input value={tel} onChange={e => setTel(e.target.value)} inputMode="tel" placeholder="8888 8888 o +1…" style={inputStyle} />
        </label>
        <Btn onClick={guardarContacto} disabled={ocupado != null || (nombre === (f.contacto_nombre ?? '') && tel === telGuardado)}>
          {ocupado === 'contacto' ? 'Guardando…' : 'Guardar contacto'}
        </Btn>
      </Card>

      {/* mig 283: el encargado (un miembro del Club) y la meta del equipo del mes */}
      <EncargadoNegocio negocio={f.id} nombreNegocio={f.nombre} />

      <Card style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ fontWeight: 700 }}>Link para su equipo</div>
        <div style={{ fontSize: '0.82rem', color: C.muted }}>
          Con este link, cada empleado se inscribe solo como referente de {f.nombre}, con los mismos datos que el alta desde la
          app (nombre, WhatsApp, correo, permisos, mayor de 18, cumpleaños y aviso de privacidad), y queda activo enseguida,
          con su QR y su portal. El link se puede reenviar: si llega a quien no trabaja ahí, regeneralo.
        </div>
        {!f.activo && <Aviso tono="info">El negocio está inactivo: su link no sirve. Activalo con «Editar datos» para usarlo.</Aviso>}
        <Btn onClick={enviarWhatsApp} disabled={!f.activo || !telGuardado || ocupado != null} title={telGuardado ? undefined : SIN_TELEFONO_NEGOCIO}>
          {ocupado === 'wa' ? 'Abriendo…' : `Enviar link a sus empleados por WhatsApp${telGuardado ? ` (${formatoWhatsApp(telGuardado)})` : ''}`}
        </Btn>
        {f.activo && !telGuardado && <div style={{ fontSize: '0.82rem', color: C.muted }}>{SIN_TELEFONO_NEGOCIO}</div>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Btn variant="secondary" onClick={copiar} disabled={!f.activo || ocupado != null}>{ocupado === 'copiar' ? 'Copiando…' : 'Copiar link'}</Btn>
          {f.tiene_link && <Btn variant="danger" onClick={regenerar} disabled={!f.activo || ocupado != null}>{ocupado === 'regenerar' ? 'Regenerando…' : 'Regenerar link'}</Btn>}
        </div>
        {link && <input readOnly value={link} aria-label="Link del equipo" style={{ ...inputStyle, fontSize: '0.85rem' }} onFocus={e => e.currentTarget.select()} />}
        {f.link_creado_en && <div style={{ fontSize: '0.78rem', color: C.muted }}>Link vigente desde el {fmtFecha(f.link_creado_en)}.</div>}
      </Card>

      <Card>
        <div style={{ fontWeight: 700, marginBottom: 4 }}>Personas traídas por su equipo</div>
        <div style={{ fontSize: '0.8rem', color: C.muted, marginBottom: 8 }}>
          Las personas que todo su equipo trajo a Satori cada mes (tarjetas registradas en caja; la carga inicial no cuenta).
          Últimos 12 meses: <strong>{total12}</strong>.
        </div>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
          <thead><tr style={{ textAlign: 'left', color: C.muted }}><th>Mes</th><th>Personas</th><th>Tarjetas</th></tr></thead>
          <tbody>
            {f.meses.map(m => (
              <tr key={m.mes} style={{ borderTop: `1px solid ${C.panel}`, color: m.personas ? undefined : C.muted }}>
                <td>{fmtMes(m.mes)}</td><td>{m.personas}</td><td>{m.tarjetas}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {(f.intentos?.length ?? 0) > 0 && (
        <Card>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>Ya estaban en el Club</div>
          <div style={{ fontSize: '0.8rem', color: C.muted, marginBottom: 8 }}>
            Se anotaron con el link pero su WhatsApp ya estaba en el Club (la página no se lo dice). Un referente con el mismo nombre
            pasa a este negocio con sus créditos; si no fue correcto, «Deshacer» lo devuelve a su negocio anterior.
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {f.intentos!.map(r => (
              <div key={r.id} style={{ display: 'flex', gap: 8, alignItems: 'center', borderBottom: `1px solid ${C.panel}`, padding: '4px 0' }}>
                <div style={{ flex: 1 }}>
                  <strong>{r.nombre}</strong>
                  <div style={{ fontSize: '0.78rem', color: C.muted }}>{fmtFechaHora(r.en)} · {textoIntento(r)}</div>
                </div>
                {r.puede_deshacer && (
                  <Btn variant="secondary" onClick={() => deshacer(r.id, r.nombre, r.negocio_anterior)} disabled={ocupado != null}>Deshacer</Btn>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>Su equipo</div>
        {f.equipo.length === 0 ? <div style={{ color: C.muted }}>Todavía nadie de este negocio está en el Club.</div> : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {f.equipo.map(m => (
              <div key={m.id} style={{ display: 'flex', gap: 8, alignItems: 'center', borderBottom: `1px solid ${C.panel}`, padding: '4px 0', color: m.estado === 'activo' ? undefined : C.muted }}>
                <div style={{ flex: 1 }}>
                  <strong>{m.nombre}</strong>{m.estado !== 'activo' ? ' (baja)' : ''}
                  <div style={{ fontSize: '0.78rem', color: C.muted }}>
                    {TIPO_MIEMBRO_LABEL[m.tipo] ?? m.tipo} · alta {fmtFecha(m.alta)} · {ORIGEN_MIEMBRO_LABEL[m.origen] ?? m.origen}
                    {m.viene_de ? ` · viene de ${m.viene_de}` : ''}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  )
}
