/**
 * Miembros (owner, manager): lista con filtros, alta y edición, negocio con selector
 * (+ crear uno nuevo), regenerar el QR, historial de créditos, visitas (240) y link del portal. El equipo va en
 * una pestaña aparte. Los contactos solo los ven owner y manager (RLS).
 *
 * Modo `caja` (mig 237, decisiones del dueño 7-dic): la misma lista en SOLO LECTURA para el cajero, en Club → Miembros
 * (primero estuvo en Caja → Miembros; ClubModule decide quién la usa: usaMiembrosModoCaja). Lee por club_caja_miembros (solo el local de la caja, filtrado en la base; WhatsApp: solo los últimos 4; sin
 * token ni código). Sin alta, edición, baja, QR, link del portal ni ajustes. Arriba, «Solicitudes para atender en caja»
 * con «Sumar como socio» (236).
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import QRCode from 'qrcode'
import {
  getMiembros, getSaldos, getNegocios, getMovimientos, getContacto, guardarMiembro, guardarNegocio, altaReferente,
  regenerarCodigo, tokenPortal, codigoMiembro, aClubError, fmtCreditos, ajustarSaldo, nuevoOp, getRoles, activarAnfitrion,
  getSociosPorConfirmar, socioConfirmar, paseToken, getSolicitudesSocio, type SocioPorConfirmar, type SolicitudSocio,
  getEdadSocio, type EdadSocio,
  getPendientesAprobacion, resolverPendiente, type PendienteAprobacion, getLocalesClub, getMisLocales,
  getMiembrosCaja, getSolicitudesSocioCaja,
  type ClubRol,
  type ClubMiembro, type ClubSaldo, type ClubNegocio, type ClubMovimiento, type TipoMiembro, type TipoNegocio,
} from '../../shared/api/club'
import { pideEdadAlReactivar } from './edadSocio'
import { cumpleDelFormulario, MESES_CORTOS } from './cumple'
import { FormSumarSocio, SumarSocioFicha } from './SumarSocio'
import { ofreceSumarDesdeSolicitud } from './sumarSocioReglas'
import { urlPortal, urlReferente } from './qrFormato'
import { linkPortalWhatsApp, puedeLinkPortalDe } from './altaWhatsApp'
import { ConfirmarWhatsApp } from './ConfirmarWhatsApp'
import { TarjetaReferente } from './TarjetaReferente'
import { Aviso, Btn, Card, Chip } from './ui'
import { C, inputStyle, labelStyle, fmtFecha, fmtFechaHora, TIPO_MIEMBRO_LABEL, TIPO_NEGOCIO_LABEL, TIPO_MOV_LABEL } from './estilos'
import { useAuth } from '../../shared/hooks/useAuth'
import { filaDeCaja, waEnmascarado, type FilaCaja } from './miembrosCaja'
import { VisitasSocio } from './VisitasSocio'
import { textoSinMovimientos } from './visitasSocioTexto'

type Pestana = 'referentes' | 'equipo' | 'socios'
type Fila = ClubMiembro & { saldo: ClubSaldo | null; negocio: string | null; roles: Array<Pick<ClubRol, 'rol' | 'estado'>>; wa4?: string | null }
const SEIS_MESES_MS = 182 * 24 * 3600 * 1000

/** `abrirId` (164): llega desde un aviso del Inicio y abre esa ficha (si el miembro está en la lista).
 *  `caja` (237): modo de solo lectura de la Caja, con el local de la caja. */
export default function Miembros({ abrirId = null, caja = null }: { abrirId?: string | null; caja?: { local: string } | null } = {}) {
  const localCaja = caja?.local ?? null
  const [pestana, setPestana] = useState<Pestana>('referentes')
  const [miembros, setMiembros] = useState<ClubMiembro[]>([])
  const [saldos, setSaldos] = useState<ClubSaldo[]>([])
  const [negocios, setNegocios] = useState<ClubNegocio[]>([])
  const [roles, setRoles] = useState<ClubRol[]>([])
  const [filasCaja, setFilasCaja] = useState<FilaCaja[]>([])
  const [cargando, setCargando] = useState(true)
  const [ahora, setAhora] = useState(0)   // momento de la última carga (filtro «sin actividad»)
  const [error, setError] = useState<string | null>(null)
  const [sel, setSel] = useState<string | null>(abrirId)
  const [editando, setEditando] = useState<ClubMiembro | 'nuevo' | null>(null)

  // filtros
  const [fTexto, setFTexto] = useState('')
  const [fTipo, setFTipo] = useState<'' | TipoMiembro>('')
  const [fNegocio, setFNegocio] = useState('')
  const [fEstado, setFEstado] = useState<'' | 'activo' | 'baja'>('activo')
  const [fSaldo, setFSaldo] = useState(false)
  const [fDormido, setFDormido] = useState(false)

  const cargar = useCallback(async () => {
    setCargando(true); setError(null)
    try {
      if (localCaja) {
        // 237: la Caja lee SOLO por la función de la base (su local; sin contacto). Nunca las tablas del Club.
        const f = (await getMiembrosCaja(localCaja)).map(filaDeCaja)
        setFilasCaja(f)
        setNegocios([...new Map(f.filter(x => x.negocio_id && x.negocio).map(x => [x.negocio_id as string, x.negocio as string])).entries()]
          .map(([id, nombre]) => ({ id, nombre, tipo: 'otro', activo: true, created_at: '' } as ClubNegocio))
          .sort((a, b) => a.nombre.localeCompare(b.nombre)))
        setAhora(Date.now())
        return
      }
      const [m, s, n, r] = await Promise.all([getMiembros(), getSaldos(), getNegocios(), getRoles()])
      setMiembros(m); setSaldos(s); setNegocios(n); setRoles(r); setAhora(Date.now())
    } catch (e) { setError(aClubError(e).message) }
    finally { setCargando(false) }
  }, [localCaja])
  // Carga inicial (patrón del repo: efecto que dispara la carga asíncrona).
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { cargar() }, [cargar])

  // Todas las filas con saldo y negocio (el detalle busca acá: un miembro recién dado de baja
  // no desaparece aunque el filtro de la lista sea «Activos»).
  const todas: Fila[] = useMemo(() => {
    if (localCaja) return filasCaja
    const sMap = new Map(saldos.map(s => [s.miembro_id, s]))
    const nMap = new Map(negocios.map(n => [n.id, n.nombre]))
    const rMap = new Map<string, ClubRol[]>()
    for (const r of roles) rMap.set(r.miembro_id, [...(rMap.get(r.miembro_id) ?? []), r])
    return miembros.map(m => ({ ...m, saldo: sMap.get(m.id) ?? null, negocio: m.negocio_id ? nMap.get(m.negocio_id) ?? null : null,
                                roles: rMap.get(m.id) ?? [] }))
  }, [localCaja, filasCaja, miembros, saldos, negocios, roles])

  const filas: Fila[] = useMemo(() => {
    const txt = fTexto.trim().toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '')
    return todas
      .filter(m => (pestana === 'socios' ? m.roles.some(r => r.rol === 'socio')
                    : pestana === 'equipo' ? m.tipo === 'equipo' : m.tipo === 'referente' || m.tipo === 'concierge_pm'))
      .filter(f => !fTipo || f.tipo === fTipo)
      .filter(f => !fNegocio || f.negocio_id === fNegocio)
      .filter(f => !fEstado || f.estado === fEstado)
      .filter(f => !fSaldo || (f.saldo?.personas ?? 0) > 0)
      .filter(f => !fDormido || !f.saldo?.ultima_actividad || ahora - new Date(f.saldo.ultima_actividad).getTime() > SEIS_MESES_MS)
      .filter(f => !txt || `${f.nombre} ${f.negocio ?? ''}`.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').includes(txt))
  }, [todas, pestana, fTipo, fNegocio, fEstado, fSaldo, fDormido, fTexto, ahora])

  const seleccionado = todas.find(f => f.id === sel) ?? null

  if (editando && !localCaja) {
    return (
      <div className="tips-body" style={{ maxWidth: 640 }}>
        <FormMiembro inicial={editando === 'nuevo' ? null : editando} tipoPorDefecto={pestana === 'equipo' ? 'equipo' : 'referente'}
          negocios={negocios}
          saldoPersonas={editando === 'nuevo' ? 0 : (todas.find(f => f.id === editando.id)?.saldo?.personas ?? 0)}
          onNegocioCreado={n => setNegocios(prev => [...prev, n].sort((a, b) => a.nombre.localeCompare(b.nombre)))}
          onCancelar={() => setEditando(null)}
          onGuardado={async id => { setEditando(null); await cargar(); setSel(id) }} />
      </div>
    )
  }

  if (seleccionado && localCaja) {
    return (
      <div className="tips-body" style={{ maxWidth: 640 }}>
        <FichaLectura f={seleccionado} onVolver={() => setSel(null)} />
      </div>
    )
  }

  if (seleccionado) {
    return (
      <div className="tips-body" style={{ maxWidth: 640 }}>
        <Detalle f={seleccionado} onVolver={() => setSel(null)} onEditar={() => setEditando(seleccionado)} onCambio={cargar} />
      </div>
    )
  }

  return (
    <div className="tips-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
      <div style={{ display: 'flex', gap: 6 }}>
        <Btn variant={pestana === 'referentes' ? 'primary' : 'secondary'} onClick={() => setPestana('referentes')} style={{ flex: 1 }}>Referentes y concierges</Btn>
        <Btn variant={pestana === 'equipo' ? 'primary' : 'secondary'} onClick={() => setPestana('equipo')} style={{ flex: 1 }}>Equipo</Btn>
        <Btn variant={pestana === 'socios' ? 'primary' : 'secondary'} onClick={() => setPestana('socios')} style={{ flex: 1 }}>Socios</Btn>
      </div>
      {error && <Aviso tono="error" onClose={() => setError(null)}>{error}</Aviso>}

      {localCaja && <Solicitudes local={localCaja} onCambio={cargar} />}
      {!localCaja && pestana === 'referentes' && <PendientesAprobacion onCambio={cargar} />}
      {!localCaja && pestana === 'socios' && <PorConfirmar onCambio={cargar} />}
      {!localCaja && pestana === 'socios' && <Solicitudes />}

      <Card style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', gap: 8 }}>
          <input value={fTexto} onChange={e => setFTexto(e.target.value)} placeholder="Filtrar por nombre o negocio" aria-label="Filtrar miembros por nombre o negocio" style={{ ...inputStyle, flex: 1 }} />
          {!localCaja && <Btn onClick={() => setEditando('nuevo')}>+ Nuevo</Btn>}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8 }}>
          {pestana === 'referentes' && (
            <select value={fTipo} onChange={e => setFTipo(e.target.value as '' | TipoMiembro)} style={inputStyle} aria-label="Tipo">
              <option value="">Todos los tipos</option>
              <option value="referente">Referente</option>
              <option value="concierge_pm">Concierge PM</option>
            </select>
          )}
          <select value={fNegocio} onChange={e => setFNegocio(e.target.value)} style={inputStyle} aria-label="Negocio">
            <option value="">Todos los negocios</option>
            {negocios.map(n => <option key={n.id} value={n.id}>{n.nombre}</option>)}
          </select>
          <select value={fEstado} onChange={e => setFEstado(e.target.value as '' | 'activo' | 'baja')} style={inputStyle} aria-label="Estado">
            <option value="activo">Activos</option>
            <option value="baja">Dados de baja</option>
            <option value="">Todos</option>
          </select>
        </div>
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: '0.88rem' }}>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={fSaldo} onChange={e => setFSaldo(e.target.checked)} /> Con saldo</label>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={fDormido} onChange={e => setFDormido(e.target.checked)} /> Sin actividad hace más de 6 meses</label>
        </div>
      </Card>

      {cargando ? <div style={{ textAlign: 'center', color: C.muted, padding: '2rem' }}>Cargando…</div> : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ fontSize: '0.78rem', color: C.muted }}>{filas.length} {filas.length === 1 ? 'miembro' : 'miembros'}</div>
          {filas.length === 0 && <div style={{ color: C.muted, textAlign: 'center', padding: '1.5rem' }}>Sin resultados.</div>}
          {filas.map(f => (
            <button key={f.id} onClick={() => setSel(f.id)}
              style={{ textAlign: 'left', background: '#fff', border: `1px solid ${C.border}`, borderRadius: 8, padding: '0.7rem 0.8rem', cursor: 'pointer' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <strong>{f.nombre}</strong>
                <span style={{ fontWeight: 700 }}>{fmtCreditos(f.saldo?.creditos ?? 0)} cr.</span>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: '0.78rem', color: C.muted, marginTop: 2 }}>
                <span>{f.negocio ?? 'Sin negocio'}</span>
                <Chip>{TIPO_MIEMBRO_LABEL[f.tipo]}</Chip>
                {f.tipo !== 'socio' && f.roles.some(r => r.rol === 'socio') && <Chip>Socio</Chip>}
                {f.roles.some(r => r.rol === 'socio' && r.estado === 'pendiente') && <Chip color={C.gold}>pendiente</Chip>}
                {f.estado !== 'activo' && <Chip color={C.red}>baja</Chip>}
                <span style={{ marginLeft: 'auto' }}>últ. actividad {fmtFecha(f.saldo?.ultima_actividad)}</span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// ── Detalle ──────────────────────────────────────────────────────────────────

/** Tipo, negocio, nombre, estado y saldo: la misma cabecera en la ficha del Club y en la de la Caja. */
function CabeceraFicha({ f, children }: { f: Fila; children?: React.ReactNode }) {
  return (
    <Card>
      <div style={{ fontSize: '0.7rem', color: C.muted, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
        {TIPO_MIEMBRO_LABEL[f.tipo]}{f.negocio ? ` · ${f.negocio}` : ''}
      </div>
      <div style={{ fontSize: '1.3rem', fontWeight: 800, display: 'flex', gap: 8, alignItems: 'center' }}>
        {f.nombre} {f.estado !== 'activo' && <Chip color={C.red}>baja</Chip>}
      </div>
      <div style={{ display: 'flex', gap: 16, margin: '0.6rem 0', flexWrap: 'wrap' }}>
        <div><strong style={{ fontSize: '1.4rem' }}>{fmtCreditos(f.saldo?.creditos ?? 0)}</strong> créditos</div>
        <div><strong style={{ fontSize: '1.4rem' }}>{f.saldo?.personas ?? 0}</strong> personas</div>
        <div style={{ color: C.muted }}>faltan {f.saldo?.personas_proximo_credito ?? '—'} para el próximo medio crédito</div>
      </div>
      {children}
    </Card>
  )
}

const ROL_LABEL: Record<string, string> = { ...TIPO_MIEMBRO_LABEL, socio: 'Socio' }
const ESTADO_ROL: Record<string, string> = { activo: 'activo', pendiente: 'pendiente', baja: 'de baja' }

/** 237: la ficha en la Caja, SOLO LECTURA: roles, estado, saldo y el WhatsApp enmascarado. Ningún botón que cambie algo. */
function FichaLectura({ f, onVolver }: { f: Fila; onVolver: () => void }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
      <div><Btn variant="secondary" onClick={onVolver}>← Volver</Btn></div>
      <CabeceraFicha f={f}>
        <div style={{ fontSize: '0.88rem', color: C.muted }}>
          WhatsApp: {waEnmascarado(f.wa4)} · últ. actividad {fmtFecha(f.saldo?.ultima_actividad)}
        </div>
      </CabeceraFicha>
      <Card>
        <div style={{ fontWeight: 700, marginBottom: 6 }}>Roles en el Club</div>
        {f.roles.length === 0 ? <div style={{ color: C.muted }}>Sin roles.</div> : (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {f.roles.map(r => (
              <Chip key={r.rol} color={r.estado === 'activo' ? undefined : r.estado === 'pendiente' ? C.gold : C.red}>
                {ROL_LABEL[r.rol] ?? r.rol} · {ESTADO_ROL[r.estado] ?? r.estado}
              </Chip>
            ))}
          </div>
        )}
        <div style={{ fontSize: '0.8rem', color: C.muted, marginTop: 8 }}>
          Solo lectura. Para editar, dar de baja o mandar el link del portal, pedíselo a un manager (Club → Miembros).
        </div>
      </Card>
    </div>
  )
}

function Detalle({ f, onVolver, onEditar, onCambio }: { f: Fila; onVolver: () => void; onEditar: () => void; onCambio: () => Promise<void> }) {
  const { profile } = useAuth()
  const [recarga, setRecarga] = useState(0)
  const [codigo, setCodigo] = useState('')
  const [movs, setMovs] = useState<ClubMovimiento[] | null>(null)
  const [nVisitas, setNVisitas] = useState<number | null>(null)   // 240: cuántas visitas trajo la primera página
  const [contacto, setContacto] = useState<{ telefono: string | null; email: string | null } | null>(null)
  const [qr, setQr] = useState('')
  const [aviso, setAviso] = useState<{ tono: 'ok' | 'error'; t: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [localAlta, setLocalAlta] = useState<string | null>(null)
  // «Portal del socio»: el manager solo con socios de sus locales (la base lo exige igual desde la 172)
  const [misLocales, setMisLocales] = useState<string[] | null>(null)
  const rol = profile?.role
  useEffect(() => {
    if (rol !== 'manager') return
    let vivo = true
    getMisLocales().then(l => { if (vivo) setMisLocales(l ?? []) }).catch(() => { if (vivo) setMisLocales(null) })
    return () => { vivo = false }
  }, [rol])
  // Club compartido: el local donde se dio de alta (dato de club_config); con un solo local no hace falta mostrarlo
  useEffect(() => {
    let vivo = true
    getLocalesClub().then(l => { if (vivo && l.length > 1) setLocalAlta(l.find(x => x.id === f.location_id)?.nombre ?? f.location_id ?? null) }).catch(() => {})
    return () => { vivo = false }
  }, [f.location_id])

  useEffect(() => {
    let vivo = true
    Promise.all([getMovimientos(f.id), getContacto(f.id), codigoMiembro(f.id)])
      .then(([m, c, cod]) => {
        if (!vivo) return
        setMovs(m); setContacto(c); setCodigo(cod)
        // CLUB-AUD-30: el código del QR público ya no viene en la lista; lo trae club_miembro_codigo.
        QRCode.toDataURL(urlReferente(cod), { width: 480, margin: 2, errorCorrectionLevel: 'M' })
          .then(u => { if (vivo) setQr(u) }).catch(() => {})
      })
      .catch(e => { if (vivo) setAviso({ tono: 'error', t: aClubError(e).message }) })
    return () => { vivo = false }
  }, [f.id, recarga])

  async function copiarPortal() {
    setOcupado(true)
    try {
      const url = urlPortal(await tokenPortal(f.id))
      await navigator.clipboard?.writeText(url)
      setAviso({ tono: 'ok', t: 'Link del portal copiado.' })
    } catch (e) { setAviso({ tono: 'error', t: aClubError(e).message }) }
    finally { setOcupado(false) }
  }

  async function regenerar() {
    if (!window.confirm(`¿Regenerar el QR de ${f.nombre}? El QR y el link anteriores dejan de funcionar.`)) return
    setOcupado(true)
    try {
      const r = await regenerarCodigo(f.id)
      await onCambio(); setRecarga(n => n + 1)
      setAviso({ tono: 'ok', t: `QR regenerado. Código nuevo: ${r.codigo}` })
    } catch (e) { setAviso({ tono: 'error', t: aClubError(e).message }) }
    finally { setOcupado(false) }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
      <div style={{ display: 'flex', gap: 8 }}>
        <Btn variant="secondary" onClick={onVolver}>← Volver</Btn>
        <Btn variant="secondary" onClick={onEditar} style={{ marginLeft: 'auto' }}>Editar</Btn>
      </div>
      {aviso && <Aviso tono={aviso.tono} onClose={() => setAviso(null)}>{aviso.t}</Aviso>}
      <CabeceraFicha f={f}>
        <div style={{ fontSize: '0.88rem', color: C.muted }}>
          Tel.: {contacto?.telefono ?? '—'} · Email: {contacto?.email ?? '—'}
        </div>
        {localAlta && (
          <div style={{ fontSize: '0.85rem', color: C.muted, marginTop: 4 }}>
            Alta en {localAlta}{f.tipo === 'socio' || (f.roles ?? []).some(r => r.rol === 'socio') ? ' · como socio vale en todos los locales encendidos' : ''}
          </div>
        )}
      </CabeceraFicha>

      {/* LC-A1: el QR de cupones es del anfitrión; un socio que no es anfitrión no lo comparte. */}
      {f.tipo !== 'socio' && (
        <Card style={{ textAlign: 'center' }}>
          {qr && <img src={qr} alt={`QR de ${f.nombre}`} style={{ width: 'min(220px, 60vw)', height: 'auto' }} />}
          <div style={{ letterSpacing: '0.15em', fontWeight: 800, marginTop: 4 }}>{codigo}</div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
            {qr && <a href={qr} download={`club-${codigo}.png`} style={{ textDecoration: 'none' }}><Btn variant="secondary">⬇ QR</Btn></a>}
            <Btn variant="secondary" onClick={copiarPortal} disabled={ocupado}>⎘ Link del portal</Btn>
            <Btn variant="danger" onClick={regenerar} disabled={ocupado}>Regenerar QR</Btn>
          </div>
        </Card>
      )}

      {/* IDEA A-008: la tarjeta del referente (PDF A5 y PNG) con el mismo QR, y «Enviar tarjeta por WhatsApp». */}
      {f.tipo !== 'socio' && f.estado === 'activo' && codigo && (
        <TarjetaReferente miembro={f.id} nombre={f.nombre} negocio={f.negocio} codigo={codigo} locationId={f.location_id}
          tel={contacto?.telefono ?? null} rol={rol} misLocales={misLocales} onEditar={onEditar} onAviso={setAviso} />
      )}

      {/* Un socio (sin el QR del anfitrión) también necesita su link: alta anterior al WhatsApp con link, o no le llegó. */}
      {f.tipo === 'socio' && f.estado === 'activo' && puedeLinkPortalDe(rol, f.location_id, misLocales) && (
        <PortalSocio f={f} tel={contacto?.telefono ?? null} onEditar={onEditar} onAviso={setAviso} />
      )}

      {(profile?.role === 'owner' || profile?.role === 'manager') && f.estado === 'activo'
        && f.roles.some(r => r.rol === 'socio') && !f.roles.some(r => r.rol !== 'socio') && (
        <ActivarAnfitrion f={f} onHecho={async t => { await onCambio(); setRecarga(n => n + 1); setAviso({ tono: 'ok', t }) }} />
      )}

      {/* Mig 236: anfitrión que no es socio (o lo tiene de baja): suma el rol sin otra ficha. La tarjeta lee el rol por la base. */}
      {f.estado === 'activo' && f.roles.some(r => r.rol !== 'socio' && r.estado === 'activo') && (
        <SumarSocioFicha key={`${f.id}-${recarga}`} miembro={f.id} nombre={f.nombre} rol={rol}
          onHecho={async t => { await onCambio(); setRecarga(n => n + 1); setAviso({ tono: 'ok', t }) }} />
      )}

      {(profile?.role === 'owner' || profile?.role === 'manager') && f.estado === 'activo' && f.roles.some(r => r.rol !== 'socio') && (
        <TokenPase f={f} onHecho={t => setAviso({ tono: 'ok', t })} />
      )}

      {profile?.role === 'owner' && (
        <AjusteOwner f={f} onHecho={async t => { await onCambio(); setRecarga(n => n + 1); setAviso({ tono: 'ok', t }) }} />
      )}

      <Card>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>Historial de créditos</div>
        {movs === null ? <div style={{ color: C.muted }}>Cargando…</div> : movs.length === 0 ? (
          <div style={{ color: C.muted }}>{textoSinMovimientos(nVisitas)}</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {movs.map(m => (
              <div key={m.id} style={{ display: 'flex', gap: 8, fontSize: '0.85rem', borderBottom: `1px solid ${C.panel}`, padding: '4px 0' }}>
                <span style={{ width: 92, color: C.muted }}>{fmtFechaHora(m.fecha_visita)}</span>
                <span style={{ flex: 1 }}>
                  {TIPO_MOV_LABEL[m.tipo]}{m.creditos != null ? ` ${fmtCreditos(m.creditos)} cr.` : ''}
                  {m.nota ? <span style={{ color: C.muted }}> · {m.nota}</span> : null}
                  {m.factura_pos ? <span style={{ color: C.muted }}> · {m.factura_pos}</span> : null}
                </span>
                <strong style={{ color: m.personas > 0 ? C.teal : C.red }}>{m.personas > 0 ? '+' : ''}{m.personas}</strong>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* 240: las visitas del socio (no son movimientos de créditos); owner y manager, filtrado por local en la base */}
      <VisitasSocio key={f.id} miembro={f.id} onCantidad={setNVisitas} />
    </div>
  )
}

/**
 * Ajuste o restitución del saldo (solo owner, nota obligatoria). La restitución es la única forma de devolver
 * un saldo vencido (por inactividad o por la baja): reactivar la cuenta no lo devuelve.
 */
function AjusteOwner({ f, onHecho }: { f: Fila; onHecho: (texto: string) => Promise<void> }) {
  const [tipo, setTipo] = useState<'restitucion' | 'ajuste'>('restitucion')
  const [personas, setPersonas] = useState('')
  const [nota, setNota] = useState('')
  const [op, setOp] = useState(nuevoOp)
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const n = Number(personas)
  const ok = Number.isInteger(n) && n !== 0 && Math.abs(n) <= 1000 && (tipo === 'ajuste' || n > 0) && nota.trim().length > 0
  async function guardar() {
    if (!window.confirm(`¿${tipo === 'restitucion' ? 'Restituir' : 'Ajustar'} ${n > 0 ? '+' : ''}${n} personas a ${f.nombre}?`)) return
    setEnviando(true); setError(null)
    try {
      await ajustarSaldo(f.id, n, tipo, nota.trim(), op)
      setPersonas(''); setNota(''); setOp(nuevoOp())
      await onHecho(`${tipo === 'restitucion' ? 'Restitución' : 'Ajuste'} de ${n > 0 ? '+' : ''}${n} personas a ${f.nombre}.`)
    } catch (e) { setError(aClubError(e).message) }   // el op se conserva: el reintento no duplica
    finally { setEnviando(false) }
  }
  return (
    <Card>
      <div style={{ fontWeight: 700, marginBottom: 4 }}>Ajuste o restitución (solo owner)</div>
      <div style={{ fontSize: '0.82rem', color: C.muted, marginBottom: 8 }}>
        Restitución: devuelve personas vencidas (por inactividad o por la baja). Ajuste: corrige un error (puede ser negativo).
      </div>
      {error && <Aviso tono="error" onClose={() => setError(null)}>{error}</Aviso>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8 }}>
        <label><span style={labelStyle}>Tipo</span>
          <select value={tipo} onChange={e => setTipo(e.target.value as 'restitucion' | 'ajuste')} style={inputStyle}>
            <option value="restitucion">Restitución</option>
            <option value="ajuste">Ajuste</option>
          </select>
        </label>
        <label><span style={labelStyle}>Personas</span>
          <input value={personas} onChange={e => setPersonas(e.target.value.replace(/[^\d-]/g, ''))} inputMode="numeric"
            placeholder={tipo === 'restitucion' ? 'Ej. 12' : 'Ej. -3 o 3'} style={inputStyle} />
        </label>
      </div>
      <label><span style={labelStyle}>Nota (obligatoria)</span>
        <input value={nota} onChange={e => setNota(e.target.value)} maxLength={300} placeholder="Por qué" style={inputStyle} />
      </label>
      <Btn onClick={guardar} disabled={!ok || enviando} style={{ marginTop: 8, width: '100%' }}>{enviando ? 'Guardando…' : 'Guardar'}</Btn>
    </Card>
  )
}

/**
 * «Portal del socio» (16-nov, lo vio el dueño): copiar el link del portal o mandarlo por WhatsApp. El link es el de
 * siempre (`club_miembro_token` solo lo LEE, no lo regenera; queda en la auditoría como «ver_link_portal»). Abrir la
 * ficha no pide nada: el token se pide recién al tocar un botón. «Mandar por WhatsApp» exige confirmar el número
 * (hallazgo 230): sin «Sí, es este» no se abre WhatsApp.
 */
function PortalSocio({ f, tel, onEditar, onAviso }: {
  f: Fila; tel: string | null; onEditar: () => void; onAviso: (a: { tono: 'ok' | 'error'; t: string }) => void
}) {
  const [ocupado, setOcupado] = useState(false)
  const [url, setUrl] = useState<string | null>(null)   // con url: mostrando «¿Este es su WhatsApp?»
  async function copiar() {
    setOcupado(true)
    try {
      await navigator.clipboard?.writeText(urlPortal(await tokenPortal(f.id)))
      onAviso({ tono: 'ok', t: 'Link del portal copiado.' })
    } catch (e) { onAviso({ tono: 'error', t: aClubError(e).message }) }
    finally { setOcupado(false) }
  }
  async function pedirConfirmacion() {
    if (!tel?.trim()) { onAviso({ tono: 'error', t: 'No tiene WhatsApp cargado: agregalo con «Editar» o copiá el link.' }); return }
    setOcupado(true)
    try { setUrl(urlPortal(await tokenPortal(f.id))) }
    catch (e) { onAviso({ tono: 'error', t: aClubError(e).message }) }
    finally { setOcupado(false) }
  }
  function mandar() {
    // Sincrónico dentro del toque de «Sí, es este»: el navegador no bloquea la ventana nueva.
    const link = url && tel ? linkPortalWhatsApp(tel, f.nombre, url, tel) : null
    setUrl(null)
    if (!link) { onAviso({ tono: 'error', t: 'No se pudo armar el link de WhatsApp: copiá el link del portal.' }); return }
    window.open(link, '_blank', 'noopener')
    onAviso({ tono: 'ok', t: 'Se abrió WhatsApp: revisá el mensaje y mandalo.' })
  }
  return (
    <Card>
      <div style={{ fontWeight: 700, marginBottom: 4 }}>Portal del socio</div>
      <div style={{ fontSize: '0.82rem', color: C.muted, marginBottom: 8 }}>
        Su «Mi Club», con su QR de socio. Es el mismo link de siempre: copiarlo o mandarlo no lo cambia. Queda en la auditoría.
      </div>
      {url ? (
        <ConfirmarWhatsApp tel={tel ?? ''} enviando={false} onSi={mandar} onCorregir={() => { setUrl(null); onEditar() }} />
      ) : (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Btn variant="secondary" onClick={copiar} disabled={ocupado}>⎘ Link del portal</Btn>
          <Btn onClick={pedirConfirmacion} disabled={ocupado}>Mandar por WhatsApp</Btn>
        </div>
      )}
    </Card>
  )
}

/** LC-A1: activar a un socio como anfitrión (owner o manager, con nota; queda en la auditoría). */
function ActivarAnfitrion({ f, onHecho }: { f: Fila; onHecho: (texto: string) => Promise<void> }) {
  const [rol, setRol] = useState<'referente' | 'concierge_pm' | 'equipo'>('referente')
  const [nota, setNota] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function activar() {
    if (!window.confirm(`¿Activar a ${f.nombre} como anfitrión (${TIPO_MIEMBRO_LABEL[rol]})? Va a poder compartir cupones y ganar créditos.`)) return
    setEnviando(true); setError(null)
    try { await activarAnfitrion(f.id, rol, nota.trim()); setNota(''); await onHecho(`${f.nombre} ahora también es anfitrión.`) }
    catch (e) { setError(aClubError(e).message) }
    finally { setEnviando(false) }
  }
  return (
    <Card>
      <div style={{ fontWeight: 700, marginBottom: 4 }}>Activar como anfitrión</div>
      <div style={{ fontSize: '0.82rem', color: C.muted, marginBottom: 8 }}>
        El socio pasa a compartir su QR de cupones y a ganar créditos. Sigue siendo socio. Solo owner o manager.
      </div>
      {error && <Aviso tono="error" onClose={() => setError(null)}>{error}</Aviso>}
      <label><span style={labelStyle}>Como</span>
        <select value={rol} onChange={e => setRol(e.target.value as 'referente' | 'concierge_pm' | 'equipo')} style={inputStyle}>
          <option value="referente">Referente</option>
          <option value="concierge_pm">Concierge PM</option>
          <option value="equipo">Equipo Satori</option>
        </select>
      </label>
      <label><span style={labelStyle}>Por qué (obligatorio)</span>
        <input value={nota} onChange={e => setNota(e.target.value)} maxLength={300} placeholder="Ej.: trae amigos turistas" style={inputStyle} />
      </label>
      <Btn onClick={activar} disabled={enviando || nota.trim().length < 5} style={{ marginTop: 8, width: '100%' }}>
        {enviando ? 'Activando…' : 'Activar como anfitrión'}
      </Btn>
    </Card>
  )
}

// ── Formulario ───────────────────────────────────────────────────────────────

export const MSG_CUMPLE_FALTA_REF = 'Cumpleaños: elegí día y mes y marcá el permiso, o dejalo todo vacío.'
export const MSG_CUMPLE_INVALIDO_REF = 'Cumpleaños: esa fecha no existe (revisá día y mes).'

export function FormMiembro({ inicial, tipoPorDefecto, negocios, saldoPersonas, onNegocioCreado, onCancelar, onGuardado }: {
  inicial: ClubMiembro | null; tipoPorDefecto: TipoMiembro; negocios: ClubNegocio[]; saldoPersonas: number
  onNegocioCreado: (n: ClubNegocio) => void; onCancelar: () => void; onGuardado: (id: string) => Promise<void>
}) {
  const [tipo, setTipo] = useState<TipoMiembro>(inicial?.tipo ?? tipoPorDefecto)
  const [nombre, setNombre] = useState(inicial?.nombre ?? '')
  const [negocioId, setNegocioId] = useState(inicial?.negocio_id ?? '')
  const [estado, setEstado] = useState<'activo' | 'baja'>(inicial?.estado ?? 'activo')
  const [tel, setTel] = useState(''); const [email, setEmail] = useState('')
  const [optWa, setOptWa] = useState(false); const [optEm, setOptEm] = useState(false)
  const [contactoCargado, setContactoCargado] = useState(!inicial)
  const [errContacto, setErrContacto] = useState(false)
  const [nuevoNeg, setNuevoNeg] = useState<{ nombre: string; tipo: TipoNegocio } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)
  // D6 A (163): al reactivar a alguien con rol de socio sin la edad registrada, «Es mayor de 18 años».
  // 'cargando' hasta leer el rol · null = no es socio · undefined = no se pudo leer (se pregunta igual)
  const [edad, setEdad] = useState<EdadSocio | null | undefined | 'cargando'>(inicial?.estado === 'baja' ? 'cargando' : null)
  const [mayor, setMayor] = useState(false)
  const pideEdad = edad !== 'cargando' && pideEdadAlReactivar(edad, inicial?.estado, estado)
  // Mig 279 (ronda 2, el dueño): el ALTA de un referente nuevo pide lo mismo que el link del negocio: mayor de 18,
  // cumpleaños opcional con su permiso y el aviso de privacidad. Editar (y los otros tipos) sigue igual: los referentes
  // viejos sin estos datos siguen siendo válidos.
  const altaRef = !inicial && tipo === 'referente'
  const [mayorRef, setMayorRef] = useState(false)
  const [aviso, setAviso] = useState(false)
  const [cDia, setCDia] = useState(''); const [cMes, setCMes] = useState(''); const [cPermiso, setCPermiso] = useState(false)
  const cumple = cumpleDelFormulario(cDia, cMes, cPermiso)
  const faltaAltaRef = altaRef && (!tel.trim() || !mayorRef || !aviso || !cumple.ok || nombre.trim().length < 2)

  useEffect(() => {
    if (!inicial || inicial.estado !== 'baja') return
    let vivo = true
    getEdadSocio(inicial.id).then(r => { if (vivo) setEdad(r) }).catch(() => { if (vivo) setEdad(undefined) })
    return () => { vivo = false }
  }, [inicial])

  useEffect(() => {
    if (!inicial) return
    let vivo = true
    getContacto(inicial.id).then(c => {
      if (!vivo) return
      setTel(c?.telefono ?? ''); setEmail(c?.email ?? ''); setOptWa(!!c?.optin_whatsapp); setOptEm(!!c?.optin_email)
      setContactoCargado(true)
    }).catch(() => {
      // CLUB-AUD-33: sin contacto cargado no se manda (contacto: null) y la base no lo toca.
      if (vivo) { setContactoCargado(false); setErrContacto(true) }
    })
    return () => { vivo = false }
  }, [inicial])

  async function crearNegocio() {
    if (!nuevoNeg) return
    setGuardando(true); setError(null)
    try {
      const id = await guardarNegocio({ id: null, nombre: nuevoNeg.nombre, tipo: nuevoNeg.tipo, activo: true })
      onNegocioCreado({ id, nombre: nuevoNeg.nombre.trim().replace(/\s+/g, ' '), tipo: nuevoNeg.tipo, activo: true, created_at: new Date().toISOString() })
      setNegocioId(id); setNuevoNeg(null)
    } catch (e) { setError(aClubError(e).message) }
    finally { setGuardando(false) }
  }

  async function guardar() {
    // La baja vence el saldo en el momento (decisión del dueño); volver a activo no lo restituye.
    if (inicial?.estado === 'activo' && estado === 'baja' && saldoPersonas > 0 &&
        !window.confirm(`Dar de baja a ${inicial.nombre} vence su saldo (${saldoPersonas} personas). Volver a activarlo no lo restituye: eso solo lo hace el owner con un ajuste. ¿Seguir?`)) return
    setGuardando(true); setError(null)
    if (altaRef) {
      if (!cumple.ok) { setError(cumple.error === 'falta' ? MSG_CUMPLE_FALTA_REF : MSG_CUMPLE_INVALIDO_REF); setGuardando(false); return }
      try {
        const r = await altaReferente({ nombre, negocio_id: negocioId || null, telefono: tel, email, optin_whatsapp: optWa,
          optin_email: optEm, mayor_edad: mayorRef, acepto_aviso: aviso, cumple: cumple.cumple })
        await onGuardado(r.miembro_id)
      } catch (e) { setError(aClubError(e).message); setGuardando(false) }
      return
    }
    try {
      const id = await guardarMiembro({
        id: inicial?.id ?? null, tipo, nombre, negocio_id: negocioId || null, estado,
        contacto: contactoCargado ? { telefono: tel, email, optin_whatsapp: optWa, optin_email: optEm } : null,
        mayor_edad: pideEdad ? mayor : null,
      })
      await onGuardado(id)
    } catch (e) { setError(aClubError(e).message); setGuardando(false) }
  }

  return (
    <Card style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ fontWeight: 800, fontSize: '1.1rem' }}>{inicial ? 'Editar miembro' : 'Nuevo miembro'}</div>
      {error && <Aviso tono="error" onClose={() => setError(null)}>{error}</Aviso>}
      <label><span style={labelStyle}>Tipo</span>
        <select value={tipo} onChange={e => setTipo(e.target.value as TipoMiembro)} style={inputStyle}>
          {/* Mig 156: «Editar» sobre un socio lo deja como socio (antes la base lo rechazaba con «Tipo no válido»).
              Pasarlo a anfitrión le cambia el link del portal: hay que mandarle el nuevo. */}
          {inicial?.tipo === 'socio' && <option value="socio">Socio del Local Club</option>}
          <option value="referente">Referente</option>
          <option value="concierge_pm">Concierge PM</option>
          <option value="equipo">Equipo Satori</option>
        </select>
      </label>
      <label><span style={labelStyle}>Nombre</span>
        <input value={nombre} onChange={e => setNombre(e.target.value)} style={inputStyle} placeholder="Nombre y apellido" />
      </label>
      <div>
        <span style={labelStyle}>Negocio</span>
        {nuevoNeg ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <input value={nuevoNeg.nombre} onChange={e => setNuevoNeg({ ...nuevoNeg, nombre: e.target.value })} placeholder="Nombre del negocio" style={inputStyle} />
            <div style={{ display: 'flex', gap: 6 }}>
              <select value={nuevoNeg.tipo} onChange={e => setNuevoNeg({ ...nuevoNeg, tipo: e.target.value as TipoNegocio })} style={{ ...inputStyle, flex: 1 }}>
                {Object.entries(TIPO_NEGOCIO_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <Btn variant="secondary" onClick={() => setNuevoNeg(null)}>Cancelar</Btn>
              <Btn onClick={crearNegocio} disabled={guardando || !nuevoNeg.nombre.trim()}>Crear</Btn>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 6 }}>
            <select value={negocioId} onChange={e => setNegocioId(e.target.value)} style={{ ...inputStyle, flex: 1 }} aria-label="Negocio">
              <option value="">Sin negocio</option>
              {negocios.map(n => <option key={n.id} value={n.id}>{n.nombre}{n.activo ? '' : ' (inactivo)'}</option>)}
            </select>
            <Btn variant="secondary" onClick={() => setNuevoNeg({ nombre: '', tipo: 'hotel' })}>+ Negocio</Btn>
          </div>
        )}
      </div>
      <label><span style={labelStyle}>Estado</span>
        <select value={estado} onChange={e => setEstado(e.target.value as 'activo' | 'baja')} style={inputStyle}>
          <option value="activo">Activo</option>
          <option value="baja">Dado de baja</option>
        </select>
      </label>
      {pideEdad && (
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}>
          <input type="checkbox" checked={mayor} onChange={e => setMayor(e.target.checked)} />
          <span>Es mayor de 18 años (vuelve a ser socio del Local Club, que es solo para mayores: preguntale)</span>
        </label>
      )}
      <div style={{ borderTop: `1px solid ${C.panel}`, paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ fontSize: '0.78rem', color: C.muted }}>Contacto (solo lo ven owner y manager)</div>
        {errContacto && (
          <Aviso tono="error">No se pudo cargar el contacto: queda como está (no se borra). Cerrá y volvé a abrir para editarlo.</Aviso>
        )}
        <label><span style={labelStyle}>Teléfono / WhatsApp</span>
          <input value={tel} onChange={e => setTel(e.target.value)} inputMode="tel" placeholder="8888 8888 o +1…" style={inputStyle} disabled={!contactoCargado} />
        </label>
        <label><span style={labelStyle}>Email</span>
          <input value={email} onChange={e => setEmail(e.target.value)} inputMode="email" placeholder="nombre@ejemplo.com" style={inputStyle} disabled={!contactoCargado} />
        </label>
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: '0.88rem' }}>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={optWa} onChange={e => setOptWa(e.target.checked)} /> Acepta WhatsApp</label>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={optEm} onChange={e => setOptEm(e.target.checked)} /> Acepta email</label>
        </div>
      </div>
      {altaRef && (
        <div style={{ borderTop: `1px solid ${C.panel}`, paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: '0.78rem', color: C.muted }}>
            Alta de referente: lo mismo que pide el link de inscripción de un negocio. WhatsApp, mayor de 18 y aviso son obligatorios.
          </div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}>
            <input type="checkbox" checked={mayorRef} onChange={e => setMayorRef(e.target.checked)} />
            <span>Es mayor de 18 años (preguntale)</span>
          </label>
          <fieldset style={{ border: `1px solid ${C.border}`, borderRadius: 8, padding: '0.5rem 0.6rem' }}>
            <legend style={labelStyle}>Cumpleaños (opcional)</legend>
            <div style={{ display: 'flex', gap: 8 }}>
              <label style={{ flex: 1 }}><span style={labelStyle}>Día</span>
                <select value={cDia} onChange={e => setCDia(e.target.value)} style={inputStyle} aria-label="Día del cumpleaños">
                  <option value="">—</option>
                  {Array.from({ length: 31 }, (_, i) => <option key={i + 1} value={String(i + 1)}>{i + 1}</option>)}
                </select></label>
              <label style={{ flex: 2 }}><span style={labelStyle}>Mes</span>
                <select value={cMes} onChange={e => setCMes(e.target.value)} style={inputStyle} aria-label="Mes del cumpleaños">
                  <option value="">—</option>
                  {MESES_CORTOS.map((m, i) => <option key={m} value={String(i + 1)}>{m}</option>)}
                </select></label>
            </div>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}>
              <input type="checkbox" checked={cPermiso} onChange={e => setCPermiso(e.target.checked)} />
              <span>Dio permiso para usar su cumpleaños en un beneficio (si dice que no, dejalo vacío)</span>
            </label>
          </fieldset>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}>
            <input type="checkbox" checked={aviso} onChange={e => setAviso(e.target.checked)} />
            <span>Le conté el aviso de privacidad del Club y lo acepta (queda registrada la versión vigente)</span>
          </label>
        </div>
      )}
      <div style={{ display: 'flex', gap: 8 }}>
        <Btn variant="secondary" onClick={onCancelar} disabled={guardando} style={{ flex: 1 }}>Cancelar</Btn>
        <Btn onClick={guardar} disabled={guardando || !nombre.trim() || faltaAltaRef || (inicial?.estado === 'baja' && estado === 'activo' && edad === 'cargando') || (pideEdad && !mayor)} style={{ flex: 2 }}>{guardando ? 'Guardando…' : 'Guardar'}</Btn>
      </div>
    </Card>
  )
}

/**
 * LC-DES-01: altas provisionales (caja o validación de autoalta) que tiene que confirmar un manager u owner
 * DISTINTO de quien las cargó, dentro de 7 días. Si no, vuelven a pendiente solas.
 */
function PorConfirmar({ onCambio }: { onCambio: () => Promise<void> }) {
  const [filas, setFilas] = useState<SocioPorConfirmar[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [enviando, setEnviando] = useState<string | null>(null)
  const [recarga, setRecarga] = useState(0)
  useEffect(() => {
    let vivo = true
    getSociosPorConfirmar()
      .then(f => { if (vivo) setFilas(f) })
      .catch(e => { if (vivo) setError(aClubError(e).message) })
    return () => { vivo = false }
  }, [recarga])
  async function confirmar(f: SocioPorConfirmar) {
    setEnviando(f.miembro_id); setError(null); setOk(null)
    try { await socioConfirmar(f.miembro_id, ''); setOk(`Alta de ${f.nombre} confirmada.`); setRecarga(n => n + 1); await onCambio() }
    catch (e) { setError(aClubError(e).message) }
    finally { setEnviando(null) }
  }
  if (filas !== null && filas.length === 0 && !error) return null
  return (
    <Card>
      <div style={{ fontWeight: 700, marginBottom: 4 }}>Altas por confirmar</div>
      <div style={{ fontSize: '0.82rem', color: C.muted, marginBottom: 8 }}>
        El socio ya tiene el beneficio. Confirmá el alta si lo conocés o lo viste en caja; la confirma alguien distinto de quien la cargó.
        Si nadie la confirma antes de la fecha, vuelve a pendiente.
      </div>
      {error && <Aviso tono="error" onClose={() => setError(null)}>{error}</Aviso>}
      {ok && <Aviso tono="ok" onClose={() => setOk(null)}>{ok}</Aviso>}
      {filas === null ? <div style={{ color: C.muted }}>Cargando…</div> : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {filas.map(f => (
            <div key={f.miembro_id} style={{ display: 'flex', gap: 8, alignItems: 'center', borderBottom: `1px solid ${C.panel}`, padding: '4px 0' }}>
              <div style={{ flex: 1 }}>
                <strong>{f.nombre}</strong>
                <div style={{ fontSize: '0.78rem', color: C.muted }}>
                  {f.alta_por === 'autoalta' ? 'Autoalta validada' : 'Alta en caja'} por {f.registrado_por} · vence {fmtFechaHora(f.provisional_hasta)}
                </div>
              </div>
              {f.puedo_confirmar
                ? <Btn onClick={() => confirmar(f)} disabled={enviando !== null}>{enviando === f.miembro_id ? 'Confirmando…' : 'Confirmar'}</Btn>
                : <span style={{ fontSize: '0.78rem', color: C.muted }}>La cargaste vos: la confirma otro</span>}
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

/** CLUB-AUD-69: el botón «Canjear» del pase usa un token propio. Revocar (pase perdido o compartido) o regenerar. */
function TokenPase({ f, onHecho }: { f: Fila; onHecho: (texto: string) => void }) {
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function hacer(accion: 'regenerar' | 'revocar') {
    const q = accion === 'revocar'
      ? `¿Revocar el botón «Canjear» del pase de ${f.nombre}? Deja de generar códigos hasta que lo regeneres.`
      : `¿Regenerar el botón «Canjear» del pase de ${f.nombre}? El link anterior deja de servir.`
    if (!window.confirm(q)) return
    setEnviando(true); setError(null)
    try { await paseToken(f.id, accion); onHecho(accion === 'revocar' ? 'Botón «Canjear» del pase revocado.' : 'Botón «Canjear» del pase regenerado: el pase se actualiza solo.') }
    catch (e) { setError(aClubError(e).message) }
    finally { setEnviando(false) }
  }
  return (
    <Card>
      <div style={{ fontWeight: 700, marginBottom: 4 }}>Botón «Canjear» del pase</div>
      <div style={{ fontSize: '0.82rem', color: C.muted, marginBottom: 8 }}>
        Si perdió el teléfono o compartió el pase, revocalo. El portal sigue funcionando.
      </div>
      {error && <Aviso tono="error" onClose={() => setError(null)}>{error}</Aviso>}
      <div style={{ display: 'flex', gap: 8 }}>
        <Btn variant="danger" onClick={() => hacer('revocar')} disabled={enviando}>Revocar</Btn>
        <Btn variant="secondary" onClick={() => hacer('regenerar')} disabled={enviando}>Regenerar</Btn>
      </div>
    </Card>
  )
}

/**
 * CLAUDE-HALL-02: alguien llenó la autoalta con un WhatsApp que ya estaba registrado. No se cambió nada: la caja lo
 * atiende en persona («Validar socio» si está pendiente; «Nuevo socio» si estaba de baja). Al hacerlo, sale de acá.
 * Mig 236: si ya está en el Club con otro rol (referente, concierge o equipo) y no es socio (o lo tiene de baja),
 * «Sumar como socio» lo atiende desde acá mismo, sin crear otra ficha.
 */
function Solicitudes({ local = null, onCambio }: { local?: string | null; onCambio?: () => Promise<void> } = {}) {
  const [filas, setFilas] = useState<SolicitudSocio[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [abierta, setAbierta] = useState<string | null>(null)
  const [recarga, setRecarga] = useState(0)
  useEffect(() => {
    let vivo = true
    // 237: en la Caja, solo las del local de la caja (filtro en la base)
    const pedido = local ? getSolicitudesSocioCaja(local) : getSolicitudesSocio()
    pedido.then(f => { if (vivo) setFilas(f) }).catch(e => { if (vivo) setError(aClubError(e).message) })
    return () => { vivo = false }
  }, [recarga, local])
  if (!error && !ok && (filas === null || filas.length === 0)) return null
  return (
    <Card>
      <div style={{ fontWeight: 700, marginBottom: 4 }}>Solicitudes para atender en caja</div>
      <div style={{ fontSize: '0.82rem', color: C.muted, marginBottom: 8 }}>
        Llenaron la autoalta con un WhatsApp que ya estaba registrado. No se cambió nada: cuando venga, validalo en persona
        («Validar socio» si está pendiente; «Sumar como socio» si ya está en el Club con otro rol; «Nuevo socio» si era solo
        socio y estaba de baja).
      </div>
      {error && <Aviso tono="error" onClose={() => setError(null)}>{error}</Aviso>}
      {ok && <Aviso tono="ok" onClose={() => setOk(null)}>{ok}</Aviso>}
      {filas?.map(f => (
        <div key={f.miembro_id} style={{ borderBottom: `1px solid ${C.panel}`, padding: '4px 0', fontSize: '0.88rem' }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <strong style={{ flex: 1 }}>{f.nombre}</strong>
            <span style={{ color: C.muted }}>socio: {f.estado_socio} · {fmtFechaHora(f.creada_en)}</span>
            {ofreceSumarDesdeSolicitud(f.estado_socio) && abierta !== f.miembro_id && (
              <Btn variant="secondary" onClick={() => { setAbierta(f.miembro_id); setOk(null) }}>Sumar como socio</Btn>
            )}
          </div>
          {abierta === f.miembro_id && (
            <div style={{ marginTop: 6 }}>
              <FormSumarSocio miembro={f.miembro_id} nombre={f.nombre} local={local} onCancelar={() => setAbierta(null)}
                onHecho={async t => { setAbierta(null); setOk(t); setRecarga(n => n + 1); await onCambio?.() }} />
            </div>
          )}
        </div>
      ))}
    </Card>
  )
}

/**
 * LC-A4.4: anfitrión nuevo (primeros 90 días) que pasó el tope del mes: el cupón quedó registrado pero sus personas
 * esperan acá. Aprueba o rechaza un manager u owner distinto de quien registró el cupón, con nota.
 */
function PendientesAprobacion({ onCambio }: { onCambio: () => Promise<void> }) {
  const [filas, setFilas] = useState<PendienteAprobacion[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [notas, setNotas] = useState<Record<string, string>>({})
  const [enviando, setEnviando] = useState<string | null>(null)
  const [recarga, setRecarga] = useState(0)
  useEffect(() => {
    let vivo = true
    getPendientesAprobacion().then(f => { if (vivo) setFilas(f) }).catch(e => { if (vivo) setError(aClubError(e).message) })
    return () => { vivo = false }
  }, [recarga])
  async function resolver(f: PendienteAprobacion, aprobar: boolean) {
    setEnviando(f.id); setError(null); setOk(null)
    try {
      await resolverPendiente(f.id, aprobar, (notas[f.id] ?? '').trim())
      setOk(aprobar ? `+${f.personas} personas a ${f.nombre}.` : `Rechazado: ${f.nombre} no suma esas ${f.personas} personas.`)
      setRecarga(n => n + 1); await onCambio()
    } catch (e) { setError(aClubError(e).message) }
    finally { setEnviando(null) }
  }
  if (!error && (filas === null || filas.length === 0)) return null
  return (
    <Card>
      <div style={{ fontWeight: 700, marginBottom: 4 }}>Personas pendientes de aprobación</div>
      <div style={{ fontSize: '0.82rem', color: C.muted, marginBottom: 8 }}>
        Anfitriones nuevos que pasaron el tope del mes. No suman al saldo hasta que alguien distinto de quien registró el cupón
        lo apruebe. La nota es obligatoria.
      </div>
      {error && <Aviso tono="error" onClose={() => setError(null)}>{error}</Aviso>}
      {ok && <Aviso tono="ok" onClose={() => setOk(null)}>{ok}</Aviso>}
      {filas?.map(f => (
        <div key={f.id} style={{ borderBottom: `1px solid ${C.panel}`, padding: '6px 0', display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div>
            <strong>{f.nombre}</strong> · {f.personas} {f.personas === 1 ? 'persona' : 'personas'} ({fmtCreditos(f.creditos)} cr.)
            <div style={{ fontSize: '0.78rem', color: C.muted }}>
              {fmtFechaHora(f.fecha_visita)} · registró {f.registrado_por} · ya ganado en el mes ₡{Math.round(f.ganado_mes_crc).toLocaleString('es-CR')}
            </div>
          </div>
          {f.puedo_resolver ? (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <input value={notas[f.id] ?? ''} onChange={e => setNotas({ ...notas, [f.id]: e.target.value })} maxLength={300}
                placeholder="Nota (obligatoria)" aria-label={`Nota para ${f.nombre}`} style={{ ...inputStyle, flex: 1, minWidth: 160 }} />
              <Btn onClick={() => resolver(f, true)} disabled={enviando !== null || !(notas[f.id] ?? '').trim()}>Aprobar</Btn>
              <Btn variant="danger" onClick={() => resolver(f, false)} disabled={enviando !== null || !(notas[f.id] ?? '').trim()}>Rechazar</Btn>
            </div>
          ) : <span style={{ fontSize: '0.78rem', color: C.muted }}>Lo registraste vos: lo resuelve otro manager u owner.</span>}
        </div>
      ))}
    </Card>
  )
}
