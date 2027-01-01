import { useEffect, useRef, useState, Suspense, lazy } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import {
  formatCRC,
  formatNum,
  ROL_ORDER,
  ROL_NAMES,
  BAR_ROLES,
  NO_PROPINA_ROLES,
  type DraftLine,
} from '../../shared/utils/tipCalculations'
import { Aviso, Boton, ErrorLectura } from '../../shared/ui/estandar'
import { AvisoDeFila, AvisoDePozo } from './AvisosGuardado'
import { tienePropia } from './guardadoTurno'
import { useTurnoPropinas } from './useTurnoPropinas'
import { alEscribir, esIlegible, valorInput } from './validarTurno'
import { availableForCobertura, eligibleRoster } from './tipShiftHelpers'
const TipHistory   = lazy(() => import('./TipHistory'))
const TipQuincenal = lazy(() => import('./TipQuincenal'))
const TipStats     = lazy(() => import('./TipStats'))
const TipCocina    = lazy(() => import('./TipCocina'))
import { todayCR, shiftLabel } from '../../shared/utils'
import type { HistoryCalc } from '../../shared/utils/tipCalculations'

type View = 'turno' | 'historial' | 'quincenal' | 'stats' | 'cocina'

export default function TipsModule() {
  const { profile } = useAuth()
  const navigate    = useNavigate()
  const isManager = profile?.role === 'owner' || profile?.role === 'manager'
  // Operar el turno (abrir, cargar horas/datáfono, coberturas, cerrar): también el cajero.
  // isManager queda para gestión (borrar sesiones, reportes, editar historial).
  const canOperate = isManager || profile?.role === 'cajero'

  // ── Vistas ────────────────────────────────────────────────
  const [view, setView] = useState<View>('turno')
  // Cache calculos de historial para reutilizar en vista quincenal
  const [tipCalcCache, setTipCalcCache] = useState<Record<string, HistoryCalc>>({})

  // ── El turno: datos, guardado y cierre (useTurnoPropinas.ts) ──
  const {
    employees, allEmployees, rolePoints, sessions, openSession, fecha, setFecha, shiftType, setShiftType,
    tcNuevo, setTcNuevo, falloTC, falloTurnos, otrosAbiertos, perdidas, olvidarPerdida,
    pozo, filas, fallas, sinCopia, ocultas, remonte, lines, coberturas, displayLines, totals, sinRepartir, avisosCierre, problemaTurno,
    loading, error, setError, showNewSession, setShowNewSession, closing,
    datosListos, fallo, leyendo, loadData, pendientes,
    guardarFila, guardarPozo, cambiarPozo, resolverFila, resolverPozo,
    handleCreateSession, handleDiscardSession, handleDeleteSession, handleCloseSession,
    toggleLine, handleHoursChange, handlePropinaChange, addCobertura, removeCobertura,
  } = useTurnoPropinas({ profile, isManager, canOperate })
  const { efectivoCRC = '', efectivoUSD = '', barraCRC = '', barraElecCRC = '' } = pozo?.local ?? {}

  const [showCobPicker, setShowCobPicker] = useState(false)
  const [cobEmpId, setCobEmpId] = useState('')
  const [cobRole,  setCobRole]  = useState('')

  // Los mensajes van arriba y el botón de cerrar abajo: en un teléfono no se verían.
  const mensajes = useRef<HTMLDivElement>(null)
  useEffect(() => { if (error || perdidas.length) mensajes.current?.scrollIntoView?.({ block: 'center' }) }, [error, perdidas.length])

  // ── Loading ───────────────────────────────────────────────
  if (loading) {
    return (
      <div className="module-loading">
        <span className="loading-mark">心</span>
      </div>
    )
  }

  // ── Render ────────────────────────────────────────────────
  return (
    <div className="tips-module">

      {/* Header */}
      <div className="tips-header">
        <div className="tips-header-left">
          <span className="tips-kanji">心</span>
          <div>
            <h2 className="tips-title">Propinas</h2>
            <p className="tips-subtitle">Pool del turno · Satori</p>
          </div>
          {profile?.role && <span className="role-badge">{profile.role}</span>}
        </div>
        <button className="cash-back-btn" style={{ borderColor:'var(--c-linea)', color:'var(--c-gris)', whiteSpace:'nowrap' }}
          onClick={() => navigate('/')}>← Inicio</button>
      </div>

      {/* Nav tabs — barra estilo dashboard */}
      <div className="vt-nav-tabs">
        <div className={`vt-nav-tab ${view === 'turno' ? 'active' : ''}`} onClick={() => setView('turno')}>Turno actual</div>
        <div className={`vt-nav-tab ${view === 'historial' ? 'active' : ''}`} onClick={() => setView('historial')}>Historial</div>
        {isManager && <div className={`vt-nav-tab ${view === 'quincenal' ? 'active' : ''}`} onClick={() => setView('quincenal')}>Quincenal</div>}
        {isManager && <div className={`vt-nav-tab ${view === 'stats' ? 'active' : ''}`} onClick={() => setView('stats')}>Estadísticas</div>}
        {isManager && <div className={`vt-nav-tab ${view === 'cocina' ? 'active' : ''}`} onClick={() => setView('cocina')}>Cocina</div>}
      </div>

      <div ref={mensajes} />
      {error && (
        <div className="tips-error">
          <span>{error}</span>
          <button onClick={() => setError(null)}>✕</button>
        </div>
      )}

      {/* No se pudo leer: nunca «no hay turno», ni otro turno, ni ceros. Con algo ya leído, se sigue viendo y se avisa. */}
      {fallo && (
        <div style={{ padding: '0 1.25rem' }}>
          <ErrorLectura titulo="No se pudo leer." onReintentar={() => { void loadData({ silent: true }) }} reintentando={leyendo}>
            {datosListos && (view !== 'turno' || openSession)
              ? 'Lo que ves es lo último que se leyó: puede haber cambiado.'
              : 'Falló la conexión: todavía no se sabe si hay un turno abierto.'}
          </ErrorLectura>
        </div>
      )}

      {/* Lo que este aparato no llegó a guardar de un turno que ya no está abierto: no se va hasta que alguien lo lea. */}
      {perdidas.map(p => (
        <div key={p.id} className="est" style={{ background: 'transparent', padding: '0 1.25rem' }} data-testid="aviso-perdidas">
          <Aviso tipo="error" titulo={`Esto no quedó guardado del turno ${p.turno}, que ya se cerró o se descartó:`}>
            {p.que.map(q => <div key={q}>· {q}</div>)}
            Avisale al encargado: se corrige en «Historial».
            <div style={{ marginTop: 8 }}><Boton onClick={() => olvidarPerdida(p.id)}>Ya lo anoté</Boton></div>
          </Aviso>
        </div>
      ))}

      {/* ─── TURNO ACTUAL ─── */}
      {datosListos && view === 'turno' && !(fallo && !openSession) && (
        <div className="tips-body">

          {/* Sin sesión abierta */}
          {!openSession && !showNewSession && (
            <div className="tips-empty-state">
              <p className="tips-empty-text">No hay turno abierto</p>
              {canOperate ? (
                <>
                  <button className="tips-btn-primary" onClick={() => setShowNewSession(true)}>
                    + Cargar turno
                  </button>
                  <p style={{ fontSize: '0.75rem', color: 'var(--t-muted)', marginTop: '0.6rem', lineHeight: 1.4, maxWidth: 320, textAlign: 'center' }}>
                    Acá registrás el turno de hoy <strong>o de un día anterior</strong> — al abrirlo elegís la fecha y el turno (AM/PM).
                  </p>
                </>
              ) : (
                <p style={{ fontSize: '0.75rem', color: 'var(--t-muted)' }}>Pedile al encargado que abra el turno.</p>
              )}
            </div>
          )}

          {/* Formulario abrir sesión */}
          {!openSession && showNewSession && (() => {
            const dupSession = sessions?.find(s => s.session_date === fecha && s.shift_type === shiftType)
            return (
            <div className="tips-new-session">
              <div className="tips-section-label">Nuevo turno</div>
              <p style={{ fontSize: '0.72rem', color: 'var(--t-muted)', marginBottom: '0.75rem', lineHeight: 1.4 }}>
                Elegí la fecha y el turno de la propina que vas a ingresar. Si te atrasaste, podés registrar un turno de otro día.
              </p>
              <div className="tips-config-grid">
                <div className="tips-field">
                  <div className="tips-field-label">Fecha</div>
                  <input type="date" className="tips-input-dark" value={fecha} max={todayCR()}
                    onChange={e => setFecha(e.target.value)}
                    onClick={e => { try { (e.currentTarget as HTMLInputElement).showPicker?.() } catch { /* noop */ } }} />
                </div>
                <div className="tips-field">
                  <div className="tips-field-label">Turno</div>
                  <select className="tips-input-dark" value={shiftType}
                    onChange={e => setShiftType(e.target.value as 'AM' | 'PM')}>
                    <option value="PM">PM — Noche</option>
                    <option value="AM">AM — Mediodía</option>
                  </select>
                </div>
                <div className="tips-field">
                  <div className="tips-field-label">Tipo de cambio (₡/USD)</div>
                  <input type="number" className="tips-input-dark" value={valorInput(tcNuevo)} min={1} step="any"
                    {...alEscribir(el => setTcNuevo(esIlegible(el) ? Number.NaN : Number(el.value) || 640))} />
                  {falloTC && <div style={{ fontSize: '0.72rem', color: 'var(--t-red)', marginTop: 4 }}>No se pudo leer el tipo de cambio de hoy: escribilo.</div>}
                </div>
              </div>

              {/* Aviso: ya existe registro para esa fecha + turno */}
              {dupSession && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap', background: 'var(--c-laca-fondo)', border: '1px solid var(--c-laca-borde)', borderRadius: 2, padding: '0.6rem 0.85rem', marginBottom: '0.75rem' }}>
                  <span style={{ fontSize: '0.75rem', color: 'var(--t-red)', lineHeight: 1.4 }}>
                    Ya hay un registro para <strong>{fecha} · {shiftLabel(shiftType)}</strong> ({dupSession.status === 'open' ? 'abierto' : 'cerrado'}). No se puede crear otro. Para modificarlo, andá a Historial.
                  </span>
                  <button className="tips-btn-ghost" onClick={() => { setShowNewSession(false); setView('historial') }}>
                    Ir a Historial →
                  </button>
                </div>
              )}

              <div className="tips-new-session-actions">
                <button className="tips-btn-teal" onClick={handleCreateSession} disabled={!!dupSession}
                  style={dupSession ? { opacity: 0.4, cursor: 'not-allowed' } : undefined}>
                  ▶ Abrir turno
                </button>
                <button className="tips-btn-ghost" onClick={() => setShowNewSession(false)}>
                  Cancelar
                </button>
              </div>
            </div>
            )
          })()}

          {/* Sesión abierta */}
          {openSession && (
            <>
              {/* ── Banner turno activo / editando ── */}
              <div style={{ background: openSession?.session_date !== (fecha ?? '') ? 'var(--c-oro-fondo)' : 'var(--c-musgo-fondo)', borderBottom:'2px solid var(--c-musgo-borde)', padding:'0.5rem 1.25rem', display:'flex', alignItems:'center', justifyContent:'space-between', flexWrap:'wrap', gap:'0.5rem' }}>
                <div style={{ display:'flex', alignItems:'center', gap:'0.75rem' }}>
                  <span style={{ fontSize:'0.72rem', color: 'var(--c-musgo)', fontWeight:700, letterSpacing:'0.1em' }}>
                    ● TURNO ACTIVO
                  </span>
                  <span style={{ fontSize:'0.88rem', color:'var(--c-oro-texto)', fontWeight:700 }}>
                    {openSession.session_date}
                  </span>
                  <span style={{ fontSize:'0.78rem', color:'var(--c-gris)', background:'var(--c-panel)', padding:'2px 8px', borderRadius:10, border:'1px solid var(--c-linea)' }}>
                    {shiftLabel(openSession.shift_type)}
                  </span>
                </div>
                <div style={{ display:'flex', alignItems:'center', gap:'0.75rem' }}>
                  <span style={{ fontSize:'0.72rem', color:'var(--c-gris)' }}>
                    TC: ₡{openSession.exchange_rate?.toLocaleString('es-CR') ?? '—'} · {lines.filter(l=>l.active).length} empleados activos
                  </span>
                  {canOperate && (
                    <button onClick={handleDiscardSession}
                      style={{ background:'var(--c-tinta)', border:'1px solid var(--c-tinta)', color:'var(--c-fondo)', borderRadius:3, fontSize:'0.7rem', fontWeight:600, padding:'3px 10px', cursor:'pointer', whiteSpace:'nowrap' }}
                      title="Descartar este turno y volver a elegir fecha/turno">
                      ← Cambiar fecha/turno
                    </button>
                  )}
                </div>
              </div>

              {otrosAbiertos.length > 0 && (
                <div className="est" style={{ background: 'transparent', padding: '8px 1.25rem 0' }} data-testid="aviso-otro-turno">
                  <Aviso tipo="atencion" titulo={`También está abierto el turno ${otrosAbiertos.map(o => `${o.session_date} · ${shiftLabel(o.shift_type)}`).join(' y ')}.`}>
                    Estás en {openSession.session_date} · {shiftLabel(openSession.shift_type)}: cerralo o descartalo y aparece el otro.
                  </Aviso>
                </div>
              )}

              {/* Config bar */}
              <div className="tips-config-bar">
                <div className="tips-config-meta">
                  <strong>{openSession.session_date}</strong> · {shiftLabel(openSession.shift_type)}
                </div>
                <div className="tips-config-meta">
                  Tipo de cambio: <strong>₡{openSession.exchange_rate.toLocaleString('es-CR')}</strong>
                </div>
                <div className="tips-config-meta tips-status-open">
                  ● Abierto
                </div>
              </div>

              {/* Pool efectivo */}
              <div className="tips-efectivo-row">
                <span className="tips-efectivo-label">💵 Efectivo</span>
                <div className="tips-efectivo-inputs">
                  <div className="tips-money-field">
                    <span className="tips-money-prefix">₡</span>
                    <input type="number" className="tips-money-input" placeholder="0" step="any" min={0}
                      key={`ef-crc-${remonte}`} value={valorInput(efectivoCRC)}
                      {...alEscribir(el => cambiarPozo('efectivoCRC', el))} onBlur={() => { void guardarPozo() }} disabled={!canOperate} />
                  </div>
                  <div className="tips-money-field">
                    <span className="tips-money-prefix">$</span>
                    <input type="number" className="tips-money-input" placeholder="0.00" step={0.01} min={0}
                      key={`ef-usd-${remonte}`} value={valorInput(efectivoUSD)}
                      {...alEscribir(el => cambiarPozo('efectivoUSD', el))} onBlur={() => { void guardarPozo() }} disabled={!canOperate} />
                  </div>
                </div>
                <span className="tips-field-hint">Propina en efectivo al pool general</span>
              </div>

              <div style={{ padding: '0 1.25rem' }}>
                {pozo && <AvisoDePozo estado={pozo} falla={fallas.pozo} sinCopia={sinCopia.pozo} onReintentar={() => { void guardarPozo() }} onElegir={resolverPozo} />}
              </div>

              {/* Empleados por sección */}
              {ROL_ORDER.filter(rol => {
                return lines.some(l => l.role === rol) ||
                  Object.entries(coberturas).some(([, cr]) => cr === rol)
              }).map(rol => {
                // Natural role employees (excluding those who are coberturas in a different role)
                // Cobertura employees in THIS role
                const rolLines = displayLines.filter(l =>
                  coberturas[l.employeeId]
                    ? coberturas[l.employeeId] === rol   // show under covered role
                    : l.role === rol                      // show under natural role
                )
                const isBar = BAR_ROLES.includes(rol)
                const pts = rolePoints.find(r => r.role === rol)?.points ?? 0

                return (
                  <div key={rol} className="tips-rol-section">
                    {/* Sección barra: mostrar pool_barra antes del primer grupo de barra */}
                    {isBar && rol === 'barman' && (
                      <div className="tips-barra-row">
                        <span className="tips-barra-label">🍸 Pool Barra</span>
                        <div className="tips-efectivo-inputs">
                          <div style={{ display:'flex', flexDirection:'column', gap:2 }}>
                            <span style={{ fontSize:'0.55rem', letterSpacing:'0.08em', color:'var(--t-muted)', fontWeight:700 }}>Barra efectivo</span>
                            <div className="tips-money-field">
                              <span className="tips-money-prefix">₡</span>
                              <input type="number" className="tips-money-input" placeholder="0" step="any" min={0}
                                title="Barra efectivo — ya en mano de la barra, no genera cuenta por pagar"
                                key={`barra-crc-${remonte}`} value={valorInput(barraCRC)}
                                {...alEscribir(el => cambiarPozo('barraCRC', el))} onBlur={() => { void guardarPozo() }} disabled={!canOperate} />
                            </div>
                          </div>
                          <div style={{ display:'flex', flexDirection:'column', gap:2 }}>
                            <span style={{ fontSize:'0.55rem', letterSpacing:'0.08em', color:'var(--t-muted)', fontWeight:700 }}>Barra electrónico</span>
                            <div className="tips-money-field">
                              <span className="tips-money-prefix">₡</span>
                              <input type="number" className="tips-money-input" placeholder="0" step="any" min={0}
                                title="Barra electrónico (datáfono/SINPE) — el encargado lo entrega, genera cuenta por pagar"
                                key={`barra-elec-${remonte}`} value={valorInput(barraElecCRC)}
                                {...alEscribir(el => cambiarPozo('barraElecCRC', el))} onBlur={() => { void guardarPozo() }} disabled={!canOperate} />
                            </div>
                          </div>
                        </div>
                        <span className="tips-field-hint">
                          Efectivo + electrónico, dividido entre barra por horas
                          {((Number(barraCRC) || 0) + (Number(barraElecCRC) || 0)) > 0 && (() => {
                            const sub = displayLines.filter(l =>
                              l.active && BAR_ROLES.includes((coberturas[l.employeeId] as import('../../shared/types/database').UserRole) ?? l.role)
                            ).reduce((s, l) => s + l.take_home, 0)
                            return sub > 0 ? ` · barra recibe ${formatCRC(sub)} (pool gral + barra)` : ''
                          })()}
                        </span>
                      </div>
                    )}

                    <div className="tips-sl">
                      {ROL_NAMES[rol]}
                      <span className="tips-sl-pts">{pts} pts/hora</span>
                    </div>
                    <div className="tips-emp-rows">
                      {rolLines.map(line => {
                        const isCob = !!coberturas[line.employeeId]
                        const estado = filas[line.employeeId], rolEfectivo = (coberturas[line.employeeId] as import('../../shared/types/database').UserRole) ?? line.role
                        return (
                          <div key={line.employeeId} style={{ position:'relative' }}>
                            {isCob && (
                              <div style={{ position:'absolute', top:8, right:8, zIndex:2, display:'flex', alignItems:'center', gap:'0.3rem' }}>
                                <span style={{ fontSize:'0.6rem', background:'var(--c-oro-fondo)', color:'var(--c-oro-texto)', padding:'1px 6px', borderRadius:10, fontWeight:800, letterSpacing:'0.08em' }}>COB</span>
                                <button onClick={() => removeCobertura(line.employeeId)}
                                  style={{ background:'none', border:'none', color:'var(--c-laca)', cursor:'pointer', fontSize:'0.75rem', lineHeight:1, padding:'0 2px' }} title="Quitar cobertura">×</button>
                              </div>
                            )}
                            <TipLineRow
                              line={line}
                              // Un rol sin propina propia no muestra esos cuadros, salvo que haya plata cargada: nunca escondida.
                              isBar={NO_PROPINA_ROLES.includes(rolEfectivo) && !tienePropia(estado?.local) && !tienePropia(estado?.base)}
                              isBarra={BAR_ROLES.includes(rolEfectivo)}
                              generalRate={totals?.generalRate ?? 0}
                              isManager={canOperate}
                              shiftType={openSession.shift_type as 'AM' | 'PM'}
                              onToggle={checked => !isCob && toggleLine(line.employeeId, checked)}
                              onHoursChange={(val, ilegible) => handleHoursChange(line.employeeId, val, ilegible)}
                              onPropinaChange={(field, val, ilegible) => handlePropinaChange(line.employeeId, field, val, ilegible)}
                              onBlur={() => { void guardarFila(line.employeeId) }}
                            />
                            <AvisoDeFila nombre={line.employeeName} rolNatural={line.role} estado={estado} falla={fallas[line.employeeId]} sinCopia={sinCopia[line.employeeId]}
                              sinHoras={canOperate && line.active && !Number.isNaN(line.hours) && Number(line.hours) === 0}
                              onReintentar={() => { void guardarFila(line.employeeId) }}
                              onElegir={(k, mio) => resolverFila(line.employeeId, k, mio)}
                              onQuitarPropina={() => {
                                handlePropinaChange(line.employeeId, 'propina_crc', ''); handlePropinaChange(line.employeeId, 'propina_usd', '')
                                void guardarFila(line.employeeId)
                              }} />
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}

              {/* ── Sección coberturas ── */}
              {canOperate && (
                <div style={{ marginTop:'0.75rem', background:'var(--c-panel)', border:'1px solid var(--c-linea)', borderRadius:2, padding:'0.75rem' }}>
                  <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom: showCobPicker ? '0.75rem' : 0 }}>
                    <div style={{ fontSize:'0.72rem', fontWeight:700, color:'var(--c-oro-texto)', letterSpacing:'0.08em' }}>
                      👥 Coberturas {Object.keys(coberturas).length > 0 && `(${Object.keys(coberturas).length})`}
                    </div>
                    <button onClick={() => setShowCobPicker(p => !p)}
                      style={{ fontSize:'0.72rem', padding:'3px 10px', border:'1px solid var(--c-oro-texto)', background:'transparent', color:'var(--c-oro-texto)', borderRadius:2, cursor:'pointer' }}>
                      {showCobPicker ? '✕ Cancelar' : '+ Agregar cobertura'}
                    </button>
                  </div>
                  {showCobPicker && (
                    <div style={{ display:'flex', gap:'0.5rem', flexWrap:'wrap', alignItems:'flex-end' }}>
                      <div>
                        <div style={{ fontSize:'0.62rem', color:'var(--c-gris)', marginBottom:3, letterSpacing:'0.1em' }}>Empleado</div>
                        <select value={cobEmpId} onChange={e => setCobEmpId(e.target.value)}
                          style={{ background:'var(--c-fondo)', border:'1px solid var(--c-linea)', color: cobEmpId ? 'var(--c-oro-texto)' : 'var(--c-gris)', padding:'5px 8px', borderRadius:2, fontSize:'0.78rem' }}>
                          <option value="">— seleccionar —</option>
                          {availableForCobertura(eligibleRoster(employees, rolePoints), lines).map(e => (
                            <option key={e.id} value={e.id}>{e.full_name}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <div style={{ fontSize:'0.62rem', color:'var(--c-gris)', marginBottom:3, letterSpacing:'0.1em' }}>Cubre rol de</div>
                        <select value={cobRole} onChange={e => setCobRole(e.target.value)}
                          style={{ background:'var(--c-fondo)', border:'1px solid var(--c-linea)', color: cobRole ? 'var(--c-oro-texto)' : 'var(--c-gris)', padding:'5px 8px', borderRadius:2, fontSize:'0.78rem' }}>
                          <option value="">— seleccionar rol —</option>
                          {ROL_ORDER.map(r => <option key={r} value={r}>{ROL_NAMES[r]}</option>)}
                        </select>
                      </div>
                      <button
                        onClick={() => { addCobertura(cobEmpId, cobRole); setShowCobPicker(false); setCobEmpId(''); setCobRole('') }}
                        disabled={!cobEmpId || !cobRole}
                        style={{ padding:'5px 14px', borderRadius:2, background: cobEmpId && cobRole ? 'var(--c-tinta)' : 'var(--c-panel)', color: cobEmpId && cobRole ? 'var(--c-fondo)' : 'var(--c-gris-claro)', fontWeight:700, fontSize:'0.78rem', border:'none', cursor: cobEmpId && cobRole ? 'pointer' : 'not-allowed' }}>
                        Agregar
                      </button>
                    </div>
                  )}
                  {Object.keys(coberturas).length === 0 && !showCobPicker && (
                    <div style={{ fontSize:'0.72rem', color:'var(--c-gris)', marginTop:'0.25rem' }}>
                      Sin coberturas este turno. Si alguien trabajó en otro puesto, tocá «+ Agregar cobertura».
                    </div>
                  )}
                </div>
              )}

              {/* Pool totals */}
              {totals && (
                <div className="tips-pool-bar">
                  <div className="tips-pool-item">
                    <div className="tips-pool-label">Pool total</div>
                    <div className="tips-pool-val gold">{formatCRC(totals.totalPool)}</div>
                  </div>
                  <div className="tips-pool-item">
                    <div className="tips-pool-label">Total puntos</div>
                    <div className="tips-pool-val dim">{formatNum(totals.totalPoints)}</div>
                  </div>
                  <div className="tips-pool-item">
                    <div className="tips-pool-label">Valor por punto</div>
                    <div className="tips-pool-val teal">{formatCRC(totals.generalRate)}</div>
                  </div>
                  {totals.barraPool > 0 && (
                    <div className="tips-pool-item">
                      <div className="tips-pool-label">Subtotal barra</div>
                      <div className="tips-pool-val teal">
                        {formatCRC(displayLines.filter(l =>
                          l.active && BAR_ROLES.includes((coberturas[l.employeeId] as import('../../shared/types/database').UserRole) ?? l.role)
                        ).reduce((s, l) => s + l.take_home, 0))}
                      </div>
                    </div>
                  )}
                  <div className="tips-pool-item">
                    <div className="tips-pool-label">Distribuido</div>
                    <div className="tips-pool-val gold">
                      {formatCRC(displayLines.filter(l => l.active).reduce((s, l) => s + l.take_home, 0))}
                    </div>
                  </div>
                </div>
              )}

              {/* Cerrar turno */}
              {canOperate && (lines.some(l => l.active) || ocultas > 0) && (
                <>
                {problemaTurno ? (
                  <div role="alert" data-testid="avisos-cierre" style={{ marginBottom: '0.6rem', padding: '0.6rem 0.8rem', borderLeft: '3px solid var(--c-laca)', background: 'var(--c-panel)', fontSize: '0.82rem', lineHeight: 1.4 }}>
                    <div data-testid="aviso-negativos" style={{ fontWeight: 700 }}>⚠ {problemaTurno}</div>
                  </div>
                ) : (sinRepartir || avisosCierre.length > 0) && (
                  <div role="alert" data-testid="avisos-cierre" style={{ marginBottom: '0.6rem', padding: '0.6rem 0.8rem', borderLeft: '3px solid var(--c-laca)', background: 'var(--c-panel)', fontSize: '0.82rem', lineHeight: 1.4 }}>
                    {sinRepartir && <div data-testid="aviso-sin-repartir" style={{ fontWeight: 700 }}>⚠ {sinRepartir.texto}</div>}
                    {avisosCierre.map(a => <div key={a.tipo}>⚠ {sinRepartir ? a.detalle : a.texto}</div>)}
                  </div>
                )}
                {pendientes.length > 0 && (
                  <div role="status" data-testid="pendientes-cierre" style={{ marginBottom: '0.6rem', padding: '0.6rem 0.8rem', borderLeft: '3px solid var(--c-laca)', background: 'var(--c-panel)', fontSize: '0.82rem', lineHeight: 1.4 }}>
                    <div style={{ fontWeight: 700 }}>Todavía no se puede cerrar:</div>
                    {pendientes.map(p => <div key={p}>· {p}</div>)}
                  </div>
                )}
                <div className="tips-close-bar">
                  <button className="tips-btn-danger" onClick={() => { void handleCloseSession() }} disabled={closing || !!problemaTurno || avisosCierre.length > 0 || pendientes.length > 0}>
                    {closing ? 'Cerrando…' : '▶ Cerrar turno y guardar payouts'}
                  </button>
                </div>
                </>
              )}
            </>
          )}
        </div>
      )}

      {/* ─── HISTORIAL / QUINCENAL / STATS — lazy-loaded ─── */}
      {datosListos && ['historial', 'quincenal', 'stats'].includes(view) && !sessions && (falloTurnos
        ? <div style={{ padding: '0 1.25rem' }}><ErrorLectura titulo="No se pudo leer la lista de turnos." onReintentar={() => { void loadData({ silent: true }) }} reintentando={leyendo} /></div>
        : <div style={{ padding:'3rem', textAlign:'center', opacity:0.4 }}>⏳</div>)}
      <Suspense fallback={<div style={{ padding:'3rem', textAlign:'center', opacity:0.4 }}>⏳</div>}>
        {datosListos && sessions && view === 'historial' && (
          <div className="tips-body">
            <TipHistory
              sessions={sessions}
              employees={allEmployees}
              rolePoints={rolePoints}
              onCalcReady={(id, calc) => setTipCalcCache(prev => ({ ...prev, [id]: calc }))}
              onDeleteSession={handleDeleteSession}
              onSaved={() => loadData()}
              isManager={isManager}
            />
          </div>
        )}

        {datosListos && sessions && view === 'quincenal' && (
          <div className="tips-body">
            <TipQuincenal
              sessions={sessions}
              calcCache={tipCalcCache}
              employees={allEmployees}
              rolePoints={rolePoints}
            />
          </div>
        )}

        {datosListos && sessions && view === 'stats' && (
          <div className="tips-body">
            <TipStats
              sessions={sessions}
              calcCache={tipCalcCache}
              employees={allEmployees}
              rolePoints={rolePoints}
            />
          </div>
        )}

        {datosListos && view === 'cocina' && isManager && (
          <div className="tips-body">
            <TipCocina employees={employees} />
          </div>
        )}
      </Suspense>
    </div>
  )
}

// ── Componente fila de empleado ────────────────────────────────

interface TipLineRowProps {
  line: DraftLine
  isBar: boolean          // bar o cocina = sin campo propina
  isBarra: boolean        // SOLO barra (barman/barback) — tiene desglose pool barra + servicio
  generalRate: number     // ₡ por punto del pool general (para separar servicio)
  isManager: boolean
  shiftType: 'AM' | 'PM'
  onToggle: (checked: boolean) => void
  onHoursChange: (val: string, ilegible: boolean) => void
  onPropinaChange: (field: 'propina_crc' | 'propina_usd', val: string, ilegible: boolean) => void
  onBlur: () => void
}

function TipLineRow({ line, isBar, isBarra, generalRate, isManager, shiftType, onToggle, onHoursChange, onPropinaChange, onBlur }: TipLineRowProps) {
  const defaultHrs = shiftType === 'AM' ? 5 : (NO_PROPINA_ROLES.includes(line.role) ? 8 : 0)
  // Desglose para barra: servicio = puntos × ₡/pto del pool general; pool barra = resto del take home
  const servicio = Math.round((line.pts_val || 0) * generalRate)
  const poolBarra = Math.max(0, Math.round(line.take_home) - servicio)

  return (
    <div className={`tips-emp-row${line.active ? ' worked' : ''}`}>
      <label className="tips-emp-label" htmlFor={`chk-${line.employeeId}`}>
        {isManager ? (
          <input
            type="checkbox"
            id={`chk-${line.employeeId}`}
            className="tips-emp-chk"
            checked={line.active}
            onChange={e => onToggle(e.target.checked)}
          />
        ) : (
          <span className={`tips-emp-dot ${line.active ? 'active' : ''}`} />
        )}
        <span className="tips-emp-name">{line.employeeName}</span>
      </label>

      {line.active && (
        <div className={`tips-emp-fields ${isBar ? 'three-col' : 'four-col'}`}>
          {/* Horas */}
          <div className="tips-emp-field">
            <div className="tips-emp-field-label">Horas</div>
            <input
              type="number" className="tips-emp-input" min={0} max={24} step={0.25}
              value={valorInput(line.hours)}
              placeholder={defaultHrs ? String(defaultHrs) : 'horas'}
              {...alEscribir(el => onHoursChange(el.value, esIlegible(el)))}
              onBlur={onBlur}
              disabled={!isManager}
            />
          </div>

          {/* Propina CRC+USD — solo para roles de sala */}
          {!isBar && (
            <>
              <div className="tips-emp-field">
                <div className="tips-emp-field-label">Electrónico ₡</div>
                <div className="tips-money-wrap">
                  <span className="tips-money-sm-prefix">₡</span>
                  <input
                    type="number" className="tips-emp-input-money" min={0} step="any"
                    value={valorInput(line.propina_crc)} placeholder="0"
                    {...alEscribir(el => onPropinaChange('propina_crc', el.value, esIlegible(el)))}
                    onBlur={onBlur}
                    disabled={!isManager}
                  />
                </div>
              </div>
              <div className="tips-emp-field">
                <div className="tips-emp-field-label">Electrónico $</div>
                <div className="tips-money-wrap">
                  <span className="tips-money-sm-prefix">$</span>
                  <input
                    type="number" className="tips-emp-input-money" min={0} step={0.01}
                    value={valorInput(line.propina_usd)} placeholder="0"
                    {...alEscribir(el => onPropinaChange('propina_usd', el.value, esIlegible(el)))}
                    onBlur={onBlur}
                    disabled={!isManager}
                  />
                </div>
              </div>
            </>
          )}

          {/* Puntos */}
          <div className="tips-emp-field">
            <div className="tips-emp-field-label">Puntos</div>
            <div className="tips-pts-badge">
              {line.pts_val > 0 ? formatNum(line.pts_val) : '—'}
            </div>
          </div>

          {/* Take home */}
          <div className="tips-emp-field">
            <div className="tips-emp-field-label">Take Home</div>
            <div className={`tips-take-badge${line.take_home > 0 ? '' : ' zero'}`}>
              {line.take_home > 0 ? formatCRC(line.take_home) : '₡ —'}
            </div>
            {/* Desglose de barra: pool barra exclusivo + parte del servicio general */}
            {isBarra && line.take_home > 0 && (
              <div style={{ fontSize: '0.6rem', color: 'var(--c-gris)', marginTop: 3, lineHeight: 1.4, textAlign: 'right', whiteSpace: 'nowrap' }}>
                <div>🍸 Pool barra <strong style={{ color: 'var(--c-oro-texto)' }}>{formatCRC(poolBarra)}</strong></div>
                <div>Servicio <strong style={{ color: 'var(--c-teal)' }}>{formatCRC(servicio)}</strong></div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
