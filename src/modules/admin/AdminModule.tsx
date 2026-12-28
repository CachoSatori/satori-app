import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Employee, RoleTipPoints } from '../../shared/types/database'
import { getAllEmployees, getAllProfiles } from '../../shared/api/admin'
import { getRoleTipPoints } from '../../shared/api/tips'
import EmployeeList from './EmployeeList'
import RolePointsConfig from './RolePointsConfig'
import ExchangeRateWidget from './ExchangeRateWidget'
import EmployeeHours from './EmployeeHours'
import UserApprovals from './UserApprovals'
import LocalesConfig from './LocalesConfig'
import PantallasPausaConfig from './PantallasPausaConfig'
import { useAuth } from '../../shared/hooks/useAuth'
import EnviarReporte from './EnviarReporte'
import { useEnvioReporte } from './useEnvioReporte'

type Tab = 'employees' | 'users' | 'locales' | 'rolepoints' | 'exchange' | 'hours'


export default function AdminModule() {
  const navigate = useNavigate()
  const { profile } = useAuth()
  const [tab, setTab] = useState<Tab>('employees')
  const [employees, setEmployees] = useState<Employee[]>([])
  const [rolePoints, setRolePoints] = useState<RoleTipPoints[]>([])
  const [pendingUsers, setPendingUsers] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const envio = useEnvioReporte()

  const loadData = useCallback(async () => {
    try {
      setLoading(true)
      setError(null)
      const [emps, points, profiles] = await Promise.all([
        getAllEmployees(),
        getRoleTipPoints(),
        getAllProfiles().catch(() => []),
      ])
      setEmployees(emps)
      setRolePoints(points)
      setPendingUsers(profiles.filter(p => !p.is_active).length)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error cargando datos')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { loadData() }, [loadData])

  // Refresco liviano (sin `loading`): no desmonta la pestaña, así el modal de «Nuevo empleado» sigue
  // mostrando la contraseña temporal mientras se actualiza el vínculo con el empleado.
  const refreshEmployees = useCallback(async () => {
    try { setEmployees(await getAllEmployees()) } catch { /* la lista vieja sigue sirviendo */ }
  }, [])

  if (loading) {
    return (
      <div className="module-loading">
        <span className="loading-mark">管</span>
      </div>
    )
  }

  return (
    <div className="tips-module">
      <div className="module-header">
        <div className="module-header-left">
          <span className="module-header-kanji">管</span>
          <div>
            <h2 className="module-header-title">Administración</h2>
            <p className="module-header-sub">Empleados · Configuración</p>
          </div>
          <span className="role-badge">Owner</span>
        </div>
        <div className="module-header-actions">
          <button className="cash-back-btn" style={{ borderColor:'var(--c-linea)', color:'var(--c-gris)' }}
            onClick={() => navigate('/')}>← Inicio</button>
        </div>
      </div>

      {/* Nav tabs — barra estilo dashboard */}
      <div className="vt-nav-tabs">
        <div className={`vt-nav-tab ${tab === 'employees' ? 'active' : ''}`} onClick={() => setTab('employees')}>Empleados</div>
        <div className={`vt-nav-tab ${tab === 'users' ? 'active' : ''}`} onClick={() => setTab('users')}>
          Usuarios{pendingUsers > 0 && (
            <span style={{ marginLeft: '0.4rem', background: 'var(--c-laca)', color: 'var(--c-fondo)', borderRadius: 10, fontSize: '0.6rem', fontWeight: 700, padding: '0.05rem 0.4rem' }}>
              {pendingUsers}
            </span>
          )}
        </div>
        <div className={`vt-nav-tab ${tab === 'locales' ? 'active' : ''}`} onClick={() => setTab('locales')}>Locales</div>
        <div className={`vt-nav-tab ${tab === 'rolepoints' ? 'active' : ''}`} onClick={() => setTab('rolepoints')}>Puntos por rol</div>
        <div className={`vt-nav-tab ${tab === 'exchange' ? 'active' : ''}`} onClick={() => setTab('exchange')}>Tipo de cambio</div>
        <div className={`vt-nav-tab ${tab === 'hours' ? 'active' : ''}`} onClick={() => setTab('hours')}>Horas trabajadas</div>
      </div>

      <EnviarReporte envio={envio} />

      {error && (
        <div className="module-error">
          <span>{error}</span>
          <button onClick={() => setError(null)}>✕</button>
        </div>
      )}

      <div style={{ padding: '1.5rem' }}>
        {tab === 'employees' && (
          <>
            <button type="button" className="btn-secondary" style={{ marginBottom: '1rem' }} onClick={() => navigate('/empleados')}>Fichas: datos, tarifa y cuenta →</button>
            <EmployeeList employees={employees} onRefresh={loadData} />
          </>
        )}
        {tab === 'users' && (
          <UserApprovals employees={employees} currentUserId={profile?.id} onEmployeesChanged={refreshEmployees} />
        )}
        {tab === 'locales' && (
          <>
            <LocalesConfig />
            <PantallasPausaConfig rol={profile?.role} usuario={profile?.id} />
          </>
        )}
        {tab === 'rolepoints' && (
          <RolePointsConfig rolePoints={rolePoints} onRefresh={loadData} />
        )}
        {tab === 'exchange' && (
          <ExchangeRateWidget />
        )}
        {tab === 'hours' && (
          <EmployeeHours employees={employees} />
        )}
      </div>
    </div>
  )
}
