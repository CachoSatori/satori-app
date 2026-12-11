import { useState, useEffect } from 'react'
import type { Employee, UserRole, Profile } from '../../shared/types/database'
import {
  createEmployee, updateEmployee, toggleEmployeeActive, getAllProfiles, linkProfileToEmployee,
  getLoginsPos, agregarLoginPos, quitarLoginPos, getMisLocalesEstrictos, type LoginPos,
} from '../../shared/api/admin'
// pos_name (columna viva en employees) = nombre exacto del empleado en el PoS (antes, en el Excel de ventas).
// D8 A (14-nov): el Excel quedó de respaldo (las ventas vienen del PoS y el vínculo es `pos_login`), así que
// pos_name es un DATO FIJO: se muestra y nunca se manda al guardar (no se puede perder ni cambiar desde acá).
// Sigue siendo el respaldo del match en Mi Rendimiento y VentasICP (`claveDeEmpleado`, `clavesPropinaDeEmpleado`).
// Esta pantalla ya no lee el Excel: sin lista «Nombres en ventas sin asignar» ni desplegable de nombres.

import { ROLE_LABELS } from '../../shared/constants'
import { useAuth } from '../../shared/hooks/useAuth'
import { leerLoginsSinEmpleado, POS_LOGIN_RE, DIAS_LOGINS, type LoginSinEmpleado } from './loginsPosSinEmpleado'
import { LOCALES } from '../ventas/ventasEnVivoTypes'
import { JefeAreaCasillas } from '../inventario/conteo/JefeAreaCasillas'

/** D2: '' = sin login; si no, 3 dígitos. Devuelve el mensaje de error o null. */
const errorLogin = (v: string) => v.trim() === '' || POS_LOGIN_RE.test(v.trim()) ? null : 'El login del PoS son 3 dígitos (ej. 041).'

const ROLES: UserRole[] = ['salonero', 'barman', 'barback', 'runner', 'cocina', 'cajero', 'manager']

/** Mig 252: el login del PoS es único POR LOCAL. Para cargarle uno a alguien sin local, primero se elige el local. */
const MSG_SIN_LOCAL = 'Elegí el local del empleado: el login del PoS es de un local.'
const nombreLocal = (id: string | null | undefined) => LOCALES.find(l => l.id === id)?.label ?? id ?? ''

/** El local de un empleado para la pantalla: su columna, o el de su login principal (la base decide con su perfil). */
export function localDeEmpleado(e: Employee, logins: readonly LoginPos[]): string | null {
  return e.location_id ?? logins.find(l => l.employee_id === e.id && l.principal)?.location_id ?? null
}

interface Props {
  employees: Employee[]
  onRefresh: () => Promise<void>
}

export default function EmployeeList({ employees, onRefresh }: Props) {
  // D2: el login PRINCIPAL del PoS lo cambia SOLO el owner (la base lo exige con club_employees_pos_login_guardia).
  // Mig 252: los logins ADICIONALES («945 y 946 son la misma persona») los ven owner y manager; los agregan y quitan el
  // owner, o un manager SOLO a empleados de SU local y nunca los suyos (decisión del dueño 11-dic; la base lo exige en
  // employee_pos_login_agregar / _quitar, con bitácora). El login es único por local.
  const { profile } = useAuth()
  const esOwner = profile?.role === 'owner'
  const puedeLogins = esOwner || profile?.role === 'manager'
  // null = cargando; 'fallo' = no se pudieron leer
  const [loginsLeidos, setLoginsLeidos] = useState<LoginPos[] | 'fallo' | null>(null)
  const logins = Array.isArray(loginsLeidos) ? loginsLeidos : []
  const [misLocales, setMisLocales] = useState<string[]>([])
  const [vLogins, setVLogins] = useState(0)
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [linkingId, setLinkingId] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)

  useEffect(() => {
    getAllProfiles().then(setProfiles).catch(() => {})
  }, [])

  const handleLink = async (empId: string, profileId: string) => {
    setLinkingId(empId)
    try {
      await linkProfileToEmployee(empId, profileId || null)
      await onRefresh()
    } finally {
      setLinkingId(null)
    }
  }
  const [name, setName] = useState('')
  const [role, setRole] = useState<UserRole>('salonero')
  const [newPosLogin, setNewPosLogin] = useState('')
  const [newLocal, setNewLocal] = useState('')
  const [editPosLogin, setEditPosLogin] = useState('')
  const [editLocal, setEditLocal] = useState('')
  // D2: logins del PoS de los últimos 14 días sin empleado (null = cargando; 'fallo' = no se pudo revisar).
  const [sinEmpleado, setSinEmpleado] = useState<LoginSinEmpleado[] | 'fallo' | null>(null)
  const clavesLogin = employees.map(e => e.pos_login ?? '').join('|')
  useEffect(() => {
    if (!puedeLogins) return
    let vivo = true
    getLoginsPos().then(l => { if (vivo) setLoginsLeidos(l) }).catch(() => { if (vivo) setLoginsLeidos('fallo') })
    return () => { vivo = false }
  }, [puedeLogins, clavesLogin, vLogins])
  useEffect(() => {
    if (profile?.role !== 'manager') return
    let vivo = true
    getMisLocalesEstrictos().then(l => { if (vivo) setMisLocales(l) }).catch(() => { if (vivo) setMisLocales([]) })
    return () => { vivo = false }
  }, [profile?.role])
  const adicionales = logins.filter(l => !l.principal)
  const clavesLogins = logins.map(l => `${l.location_id}|${l.login}`).sort().join(',')
  useEffect(() => {
    if (!puedeLogins || loginsLeidos === null) return
    if (loginsLeidos === 'fallo') { setSinEmpleado('fallo'); return }
    let vivo = true
    leerLoginsSinEmpleado(loginsLeidos)
      .then(l => { if (vivo) setSinEmpleado(l) })
      .catch(() => { if (vivo) setSinEmpleado('fallo') })
    return () => { vivo = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- se relee solo si cambian los logins cargados
  }, [puedeLogins, loginsLeidos === null, loginsLeidos === 'fallo', clavesLogins])
  // el owner, en todos los locales; el manager, solo en los suyos (D1)
  const esMiLocal = (local: string | null) => esOwner || (local != null && misLocales.includes(local))
  const puedeEditarLogins = (e: Employee) => esOwner || (e.profile_id !== profile?.id && esMiLocal(localDeEmpleado(e, logins)))
  const agregarLogin = async (empId: string, login: string) => {
    await agregarLoginPos(empId, login)
    setVLogins(v => v + 1)
  }
  const quitarLogin = async (empId: string, login: string) => {
    await quitarLoginPos(empId, login)
    setVLogins(v => v + 1)
  }
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editId, setEditId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editRole, setEditRole] = useState<UserRole>('salonero')

  const active   = employees.filter(e => e.is_active)
  const inactive = employees.filter(e => !e.is_active)

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    const errLogin = esOwner ? errorLogin(newPosLogin) : null
    if (errLogin) { setError(errLogin); return }
    if (esOwner && newPosLogin.trim() && !newLocal) { setError(MSG_SIN_LOCAL); return }
    setSaving(true)
    setError(null)
    try {
      await createEmployee({
        full_name: name.trim().toUpperCase(), role,
        ...(newLocal ? { location_id: newLocal } : {}),
        ...(esOwner && newPosLogin.trim() ? { pos_login: newPosLogin.trim() } : {}),
      })
      setName('')
      setRole('salonero')
      setNewPosLogin('')
      setNewLocal('')
      setShowForm(false)
      await onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error')
    } finally {
      setSaving(false)
    }
  }

  const handleEdit = (emp: Employee, posLogin?: string, local?: string) => {
    setEditId(emp.id)
    setEditName(emp.full_name)
    setEditRole(emp.role)
    setEditPosLogin(posLogin ?? emp.pos_login ?? '')
    setEditLocal(emp.location_id ? '' : (local ?? ''))
    setError(null)
  }

  // D2: «asignar» desde el aviso → Editar del empleado elegido, o Agregar, con el login (y su local) precargados.
  const asignarAEmpleado = (login: string, empId: string, local: string) => {
    const emp = employees.find(e => e.id === empId)
    if (emp) { setShowForm(false); handleEdit(emp, login, local) }
  }
  const asignarANuevo = (login: string, local: string) => {
    setEditId(null); setNewPosLogin(login); setNewLocal(local); setError(null); setShowForm(true)
  }

  const handleSaveEdit = async (id: string) => {
    const emp = employees.find(e => e.id === id)
    const antes = emp?.pos_login ?? null
    const login = editPosLogin.trim() || null
    // Solo el owner manda el login, y solo si cambió (el trigger guarda historial de cada cambio).
    const cambiaLogin = esOwner && login !== antes
    const errLogin = cambiaLogin ? errorLogin(editPosLogin) : null
    if (errLogin) { setError(errLogin); return }
    // Mig 252: sin local no hay login (es único por local). El local solo se elige acá si el empleado no tiene.
    const ponerLocal = esOwner && !emp?.location_id && editLocal ? editLocal : null
    if (cambiaLogin && login && emp && !emp.location_id && !ponerLocal && !localDeEmpleado(emp, logins)) {
      setError(MSG_SIN_LOCAL); return
    }
    setSaving(true)
    setError(null)
    try {
      await updateEmployee(id, {
        full_name: editName.trim().toUpperCase(),
        role: editRole,
        // pos_name NO va: es dato fijo (D8 A). Omitirlo deja intacto el de la base.
        ...(ponerLocal ? { location_id: ponerLocal } : {}),
        ...(cambiaLogin ? { pos_login: login } : {}),
      })
      setEditId(null)
      await onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error')
    } finally {
      setSaving(false)
    }
  }

  const handleToggle = async (emp: Employee) => {
    setSaving(true)
    try {
      await toggleEmployeeActive(emp.id, !emp.is_active)
      await onRefresh()
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="admin-section">
      <div className="admin-section-header">
        <span className="admin-section-title">Empleados</span>
        <button className="btn-secondary" onClick={() => setShowForm(v => !v)}>
          {showForm ? 'Cancelar' : '+ Agregar'}
        </button>
      </div>

      {showForm && (
        <form className="admin-form" onSubmit={handleCreate}>
          <div className="field">
            <label>Nombre completo</label>
            <input
              type="text"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Ej: DOLORES"
              required
              disabled={saving}
            />
          </div>
          <div className="field">
            <label>Rol</label>
            <select
              value={role}
              onChange={e => setRole(e.target.value as UserRole)}
              disabled={saving}
            >
              {ROLES.map(r => (
                <option key={r} value={r}>{ROLE_LABELS[r]}</option>
              ))}
            </select>
          </div>
          {esOwner && (
            <div className="field">
              <label htmlFor="nuevo-pos-login">Login del PoS (opcional)</label>
              <input
                id="nuevo-pos-login"
                type="text"
                inputMode="numeric"
                maxLength={3}
                value={newPosLogin}
                onChange={e => setNewPosLogin(e.target.value.replace(/\D/g, ''))}
                placeholder="Ej: 041"
                disabled={saving}
              />
            </div>
          )}
          {esOwner && (
            <div className="field">
              <label htmlFor="nuevo-local">Local (obligatorio si tiene login del PoS)</label>
              <select id="nuevo-local" value={newLocal} onChange={e => setNewLocal(e.target.value)} disabled={saving}>
                <option value="">— elegí el local —</option>
                {LOCALES.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
              </select>
            </div>
          )}
          {error && <p className="field-error">{error}</p>}
          <div className="form-actions">
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? 'Guardando…' : 'Guardar'}
            </button>
          </div>
        </form>
      )}

      {puedeLogins && sinEmpleado === 'fallo' && (
        <p style={{ fontSize: '0.72rem', color: 'var(--c-gris)', margin: '0 0 0.75rem' }}>
          No se pudieron revisar los logins del PoS de los últimos {DIAS_LOGINS} días.
        </p>
      )}
      {puedeLogins && Array.isArray(sinEmpleado) && sinEmpleado.filter(l => esMiLocal(l.local)).length > 0 && (
        <LoginsSinEmpleadoPanel
          logins={sinEmpleado.filter(l => esMiLocal(l.local))}
          employees={employees}
          localDe={e => localDeEmpleado(e, logins)}
          esOwner={esOwner}
          yo={profile?.id}
          onAsignarEmpleado={asignarAEmpleado}
          onAsignarNuevo={asignarANuevo}
          onAgregarLogin={agregarLogin}
        />
      )}

      <table className="admin-table">
        <thead>
          <tr>
            <th>Nombre</th>
            <th>Rol</th>
            <th>Perfil de usuario</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {active.map(emp => (
            <tr key={emp.id} className="admin-row">
              {editId === emp.id ? (
                <>
                  <td>
                    <input
                      className="tip-input"
                      value={editName}
                      onChange={e => setEditName(e.target.value)}
                      disabled={saving}
                      style={{ width: '130px', marginBottom: '2px' }}
                    />
                    {emp.pos_name && (
                      <div style={{ fontSize: '0.65rem', color: 'var(--c-gris)', marginTop: '1px' }}>
                        Nombre en Excel: {emp.pos_name}
                      </div>
                    )}
                    {esOwner && (
                      <div>
                        <input
                          className="tip-input"
                          aria-label="Login del PoS"
                          title="Login del PoS (3 dígitos). Solo el owner lo cambia; queda en el historial."
                          inputMode="numeric"
                          maxLength={3}
                          value={editPosLogin}
                          onChange={e => setEditPosLogin(e.target.value.replace(/\D/g, ''))}
                          disabled={saving}
                          placeholder="Login PoS"
                          style={{ width: '130px', fontSize: '0.72rem', marginTop: '2px' }}
                        />
                      </div>
                    )}
                    {esOwner && !emp.location_id && (
                      <div>
                        <select aria-label="Local del empleado" value={editLocal} onChange={e => setEditLocal(e.target.value)}
                          disabled={saving} style={{ width: '130px', fontSize: '0.72rem', marginTop: '2px' }}>
                          <option value="">— local —</option>
                          {LOCALES.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
                        </select>
                      </div>
                    )}
                    {/* Inventario C2: «Jefe de Barra» / «Jefe de Cocina» (solo owner; en pausa con el conteo). */}
                    {esOwner && <JefeAreaCasillas empleado={emp.id} rol={profile?.role ?? ''} usuario={profile?.id} />}
                    {error && <div className="field-error" style={{ fontSize: '0.72rem' }}>{error}</div>}
                  </td>
                  <td>
                    <select
                      value={editRole}
                      onChange={e => setEditRole(e.target.value as UserRole)}
                      disabled={saving}
                      style={{ background: 'var(--c-fondo)', border: '1px solid var(--c-linea)', color: 'var(--c-tinta)', padding: '4px 8px', borderRadius: '2px' }}
                    >
                      {ROLES.map(r => (
                        <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                      ))}
                    </select>
                  </td>
                  <td className="admin-row-actions">
                    <button className="btn-save-inline" onClick={() => handleSaveEdit(emp.id)} disabled={saving}>
                      Guardar
                    </button>
                    <button className="btn-delete-inline" onClick={() => setEditId(null)} disabled={saving}>
                      ✕
                    </button>
                  </td>
                </>
              ) : (
                <>
                  <td className="admin-emp-name">
                    {emp.full_name}
                    {emp.pos_name && (
                      <div style={{ fontSize: '0.65rem', color: 'var(--c-gris)', marginTop: '1px' }}>
                        Nombre en Excel: {emp.pos_name}
                      </div>
                    )}
                    {puedeLogins && emp.pos_login && (
                      <LoginsPosFicha
                        principal={emp.pos_login}
                        adicionales={adicionales.filter(l => l.employee_id === emp.id).map(l => l.login)}
                        local={nombreLocal(localDeEmpleado(emp, logins))}
                        puedeEditar={puedeEditarLogins(emp)}
                        onAgregar={login => agregarLogin(emp.id, login)}
                        onQuitar={login => quitarLogin(emp.id, login)}
                      />
                    )}
                  </td>
                  <td><span className="role-tag">{ROLE_LABELS[emp.role] ?? emp.role}</span></td>
                  <td style={{ fontSize: '0.72rem', color: 'var(--c-gris)' }}>
                    {/* Profile link selector */}
                    <select
                      style={{ fontSize: '0.72rem', background: 'var(--c-fondo)', border: '1px solid var(--c-linea)', borderRadius: 2, padding: '0.2rem 0.4rem', color: emp.profile_id ? 'var(--c-teal)' : 'var(--c-gris)' }}
                      value={emp.profile_id ?? ''}
                      onChange={e => handleLink(emp.id, e.target.value)}
                      disabled={linkingId === emp.id}
                    >
                      <option value="">— Sin perfil —</option>
                      {profiles.filter(p => !['owner','contador'].includes(p.role)).map(p => (
                        <option key={p.id} value={p.id}>{p.full_name}</option>
                      ))}
                    </select>
                  </td>
                  <td className="admin-row-actions">
                    <button className="btn-delete-inline" onClick={() => handleEdit(emp)}>
                      Editar
                    </button>
                    <button className="btn-delete-inline" onClick={() => handleToggle(emp)} disabled={saving}>
                      Desactivar
                    </button>
                  </td>
                </>
              )}
            </tr>
          ))}

          {inactive.length > 0 && (
            <>
              <tr>
                <td colSpan={3} style={{ padding: '12px 12px 4px', fontSize: '0.65rem', color: 'var(--gray-mid)' }}>
                  Inactivos
                </td>
              </tr>
              {inactive.map(emp => (
                <tr key={emp.id} className="admin-row inactive">
                  <td className="admin-emp-name" style={{ opacity: 0.4 }}>{emp.full_name}</td>
                  <td><span className="role-tag" style={{ opacity: 0.4 }}>{ROLE_LABELS[emp.role] ?? emp.role}</span></td>
                  <td className="admin-row-actions">
                    <button className="btn-save-inline" onClick={() => handleToggle(emp)} disabled={saving}>
                      Activar
                    </button>
                  </td>
                </tr>
              ))}
            </>
          )}
        </tbody>
      </table>

      {/* ── Importar en masa ── */}
      <BulkImport employees={employees} onRefresh={onRefresh} />
    </div>
  )
}

function BulkImport({ employees, onRefresh }: { employees: Employee[]; onRefresh: () => Promise<void> }) {
  const [open,    setOpen]    = useState(false)
  const [text,    setText]    = useState('')
  const [role,    setRole]    = useState<UserRole>('salonero')
  const [saving,  setSaving]  = useState(false)
  const [msg,     setMsg]     = useState<string | null>(null)

  const existingNames = new Set(employees.map(e => e.full_name.toUpperCase()))

  const preview = text
    .split('\n')
    .map(l => l.trim().toUpperCase())
    .filter(l => l.length > 1)

  const newOnes  = preview.filter(n => !existingNames.has(n))
  const dupOnes  = preview.filter(n =>  existingNames.has(n))

  const handleImport = async () => {
    if (!newOnes.length) return
    setSaving(true)
    setMsg(null)
    try {
      for (const name of newOnes) {
        await createEmployee({ full_name: name, role })
      }
      await onRefresh()
      setMsg(`✓ ${newOnes.length} empleado${newOnes.length > 1 ? 's' : ''} importado${newOnes.length > 1 ? 's' : ''}`)
      setText('')
      setTimeout(() => { setMsg(null); setOpen(false) }, 3000)
    } catch (e) {
      setMsg(`✗ ${e instanceof Error ? e.message : 'Error'}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div style={{ marginTop:'1.5rem', borderTop:'1px solid var(--c-linea)', paddingTop:'1rem' }}>
      <button
        onClick={() => setOpen(o => !o)}
        style={{ fontSize:'0.78rem', padding:'6px 14px', border:'1px solid var(--c-linea)', borderRadius:2, background:'transparent', cursor:'pointer', color:'var(--c-gris)' }}>
        {open ? '▲ Cerrar' : '📋 Importar empleados en masa'}
      </button>

      {open && (
        <div style={{ marginTop:'0.75rem', background:'var(--c-panel)', border:'1px solid var(--c-linea)', borderRadius:2, padding:'1rem' }}>
          <div style={{ fontSize:'0.72rem', color:'var(--c-gris)', marginBottom:'0.5rem' }}>
            Pegá los nombres, uno por línea. Se agregarán los que no existan (los duplicados se ignoran).
          </div>
          <div style={{ display:'flex', gap:'0.75rem', alignItems:'flex-start', flexWrap:'wrap' }}>
            <textarea
              value={text}
              onChange={e => setText(e.target.value)}
              placeholder={'FRANCISCO\nMARIA\nJUAN\n...'}
              rows={6}
              style={{ flex:1, minWidth:180, padding:'8px 10px', border:'1px solid var(--c-linea)', borderRadius:2, fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontSize:'0.82rem', resize:'vertical', background:'var(--c-fondo)' }}
            />
            <div style={{ minWidth:160 }}>
              <div style={{ fontSize:'0.68rem', color:'var(--c-gris)', marginBottom:4 }}>Rol para todos</div>
              <select value={role} onChange={e => setRole(e.target.value as UserRole)}
                style={{ width:'100%', padding:'6px 8px', border:'1px solid var(--c-linea)', borderRadius:2, fontSize:'0.82rem', marginBottom:'0.75rem' }}>
                {ROLES.map(r => <option key={r} value={r}>{ROLE_LABELS[r] ?? r}</option>)}
              </select>

              {preview.length > 0 && (
                <div style={{ fontSize:'0.72rem', marginBottom:'0.75rem' }}>
                  {newOnes.length > 0 && <div style={{ color:'var(--c-musgo)' }}>+ {newOnes.length} nuevo{newOnes.length > 1 ? 's' : ''}</div>}
                  {dupOnes.length > 0 && <div style={{ color:'var(--c-gris)' }}>⊘ {dupOnes.length} ya exist{dupOnes.length > 1 ? 'en' : 'e'}</div>}
                </div>
              )}

              <button
                onClick={handleImport}
                disabled={saving || newOnes.length === 0}
                style={{ width:'100%', padding:'7px', borderRadius:2, background: newOnes.length > 0 ? 'var(--c-tinta)' : 'var(--c-linea)', color:'var(--c-fondo)', fontWeight:700, fontSize:'0.82rem', border:'none', cursor: newOnes.length > 0 ? 'pointer' : 'not-allowed' }}>
                {saving ? 'Importando…' : `Importar ${newOnes.length}`}
              </button>
              {msg && <div style={{ marginTop:'0.5rem', fontSize:'0.75rem', color: msg.startsWith('✓') ? 'var(--c-musgo)' : 'var(--c-laca)' }}>{msg}</div>}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ── D2 · Panel «Login del PoS sin empleado» (owner y manager) ──
// Logins que facturaron en el PoS de un local en los últimos 14 días y no son un login (principal o adicional) de ningún
// empleado DE ESE LOCAL (mig 252: el login es único por local). Elegir un empleado SIN login (solo owner) abre Editar con
// el login y el local precargados: queda como su principal. Elegir uno que YA tiene login en ese local (perdió su usuario
// y le dieron otro) le agrega este como login adicional, con bitácora. Un manager ve solo sus locales, solo puede lo
// segundo, y nunca para sí mismo (la base lo exige).
function LoginsSinEmpleadoPanel({ logins, employees, localDe, esOwner, yo, onAsignarEmpleado, onAsignarNuevo, onAgregarLogin }: {
  logins: LoginSinEmpleado[]
  employees: Employee[]
  localDe: (e: Employee) => string | null
  esOwner: boolean
  yo?: string
  onAsignarEmpleado: (login: string, empId: string, local: string) => void
  onAsignarNuevo: (login: string, local: string) => void
  onAgregarLogin: (empId: string, login: string) => Promise<void>
}) {
  const [abierto, setAbierto] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const activos = employees.filter(e => e.is_active)
  // sin login: los de ese local o sin local (al guardar queda en ese local); con login: solo los de ese local
  const sinLoginDe = (local: string) => esOwner ? activos.filter(e => !e.pos_login && (localDe(e) ?? local) === local) : []
  const conLoginDe = (local: string) => activos.filter(e => e.pos_login && localDe(e) === local && (esOwner || e.profile_id !== yo))
  const elegir = async (login: string, empId: string, local: string) => {
    const emp = employees.find(e => e.id === empId)
    if (!emp) return
    if (!emp.pos_login) { onAsignarEmpleado(login, empId, local); return }
    setError(null)
    try {
      await onAgregarLogin(empId, login)
      setAbierto(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error')
    }
  }
  return (
    <div role="alert" style={{ margin: '0 0 1rem', background: 'var(--c-panel)', border: '1px solid var(--c-oro)', borderRadius: 2, padding: '0.75rem 1rem' }}>
      <div style={{ fontSize: '0.72rem', color: 'var(--c-oro-texto)', marginBottom: '0.5rem' }}>
        Facturaron en el PoS en los últimos {DIAS_LOGINS} días y no están cargados en ningún empleado de ese local: sus ventas no se le
        acreditan a nadie.
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
        {logins.map(l => (
          <div key={`${l.local}|${l.login}`} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--c-oro-texto)' }}>
              Login del PoS {l.login} de {nombreLocal(l.local)} sin empleado: asignar
            </span>
            <span style={{ fontSize: '0.7rem', color: 'var(--c-gris)' }}>
              ({l.facturas} {l.facturas === 1 ? 'factura' : 'facturas'})
            </span>
            {abierto === `${l.local}|${l.login}` ? (
              <>
                <select
                  aria-label={`Asignar ${l.login} de ${nombreLocal(l.local)} a un empleado`}
                  value=""
                  onChange={e => { if (e.target.value) void elegir(l.login, e.target.value, l.local) }}
                  style={{ fontSize: '0.78rem', padding: '4px 8px', border: '1px solid var(--c-linea)', borderRadius: 2, background: 'var(--c-fondo)' }}
                >
                  <option value="">— elegir empleado —</option>
                  {sinLoginDe(l.local).length > 0 && (
                    <optgroup label="Sin login (queda como su login principal)">
                      {sinLoginDe(l.local).map(e => <option key={e.id} value={e.id}>{e.full_name}</option>)}
                    </optgroup>
                  )}
                  <optgroup label="Ya tiene login en este local (se agrega como otro login suyo)">
                    {conLoginDe(l.local).map(e => <option key={e.id} value={e.id}>{`${e.full_name} (${e.pos_login})`}</option>)}
                  </optgroup>
                </select>
                {esOwner && <button className="btn-secondary" onClick={() => onAsignarNuevo(l.login, l.local)}>+ Empleado nuevo</button>}
              </>
            ) : (
              <button className="btn-secondary" onClick={() => setAbierto(`${l.local}|${l.login}`)}>Asignar</button>
            )}
          </div>
        ))}
      </div>
      {error && <p className="field-error" style={{ fontSize: '0.72rem', margin: '0.4rem 0 0' }}>{error}</p>}
    </div>
  )
}

// ── Mig 252 · «Logins del PoS: 946, 945 (+ agregar)» en la ficha (owner y manager) ──
// El principal no se quita acá (se cambia en Editar, solo el owner). Los adicionales se agregan y se quitan con bitácora.
function LoginsPosFicha({ principal, adicionales, local, puedeEditar, onAgregar, onQuitar }: {
  principal: string
  adicionales: string[]
  /** Nombre del local de esos logins (son únicos por local). */
  local: string
  puedeEditar: boolean
  onAgregar: (login: string) => Promise<void>
  onQuitar: (login: string) => Promise<void>
}) {
  const [abierto, setAbierto] = useState(false)
  const [nuevo, setNuevo] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const correr = async (f: () => Promise<void>) => {
    setOcupado(true); setError(null)
    try { await f() } catch (err) { setError(err instanceof Error ? err.message : 'Error') } finally { setOcupado(false) }
  }
  const guardar = () => {
    const v = nuevo.trim()
    if (!POS_LOGIN_RE.test(v)) { setError('El login del PoS son 3 dígitos (ej. 041).'); return }
    void correr(async () => { await onAgregar(v); setNuevo(''); setAbierto(false) })
  }
  const chico = { fontSize: '0.65rem', color: 'var(--c-gris)', marginTop: '1px' } as const
  return (
    <div style={chico}>
      Logins del PoS{local ? ` (${local})` : ''}: {principal}
      {adicionales.map(l => (
        <span key={l}>
          , {l}
          {puedeEditar && (
            <button type="button" aria-label={`Quitar login ${l}`} title="Quitar este login (queda en la bitácora)"
              disabled={ocupado} onClick={() => void correr(() => onQuitar(l))}
              style={{ border: 'none', background: 'transparent', color: 'var(--c-gris)', cursor: 'pointer', fontSize: '0.65rem', padding: '0 2px' }}>
              ✕
            </button>
          )}
        </span>
      ))}
      {puedeEditar && !abierto && (
        <button type="button" onClick={() => setAbierto(true)}
          style={{ border: 'none', background: 'transparent', color: 'var(--c-teal)', cursor: 'pointer', fontSize: '0.65rem', padding: '0 4px' }}>
          (+ agregar)
        </button>
      )}
      {abierto && (
        <span style={{ display: 'inline-flex', gap: 4, marginLeft: 4 }}>
          <input aria-label="Otro login del PoS" inputMode="numeric" maxLength={3} value={nuevo} disabled={ocupado}
            onChange={e => setNuevo(e.target.value.replace(/\D/g, ''))} placeholder="Ej: 945"
            style={{ width: 60, fontSize: '0.7rem' }} />
          <button type="button" className="btn-save-inline" disabled={ocupado} onClick={guardar}>Agregar</button>
          <button type="button" className="btn-delete-inline" disabled={ocupado} onClick={() => { setAbierto(false); setNuevo(''); setError(null) }}>✕</button>
        </span>
      )}
      {error && <div className="field-error" style={{ fontSize: '0.7rem' }}>{error}</div>}
    </div>
  )
}
