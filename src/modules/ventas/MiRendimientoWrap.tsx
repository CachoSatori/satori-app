/**
 * Wrapper de datos de Mi Rendimiento ("casa del empleado").
 * Carga en paralelo:
 *   - Ventas (400 días del PoS: el «mes del año pasado» de Mi evolución llega a ~395; + product_map + metas + comps)
 *   - Propinas (empleado vinculado + historial de asistencia 12m) para la pestaña Propinas
 * Mantiene el bundle separado del VentasModule completo.
 *
 * Mig 261 (decisión del dueño 12-dic): el personal (salonero, barman, barback, runner, cocina) NO recibe su venta total:
 * sus días salen de `pos_mi_dias` en promedios. Ver el efecto de abajo.
 *
 * «Ver como» (firmado por el dueño, 2026-10-29): SOLO el OWNER puede elegir a otro empleado
 * (`?empleado=<id>`), en solo lectura. Cualquier otro rol —manager incluido— ve SOLO su propio
 * rendimiento: el parámetro se ignora y no se ofrece el selector. No cambia permisos ni RLS:
 * el owner ya lee empleados, propinas y ventas de todos.
 */
import { useState, useEffect, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { getProductMap, getMetas, getComps } from '../../shared/api/ventas'
import { cargarDias, rangoPos, type EstadoPos } from './ventasFuente'
import { LOCAL_POR_DEFECTO } from './ventasDiasDesdePos'
import { allSaloneros } from './ventasUtils'
import { armarDiasPersonales, claveVistaPersonal, reemplazarBalde } from './misDiasPromedios'
import { ROLES_CON_EQUIPO } from './miRendimientoUtils'
import { getMisDias } from '../../shared/api/misDias'
import AvisoFuentePos from './AvisoFuentePos'
import { fusionarProductMap } from './ventasUtils'
import { getAttendanceHistory } from '../../shared/api/tips'
import { getMisPropinas } from '../../shared/api/misPropinas'
import { getAllEmployees, getEmployeeByProfileId } from '../../shared/api/admin'
import { useAuth } from '../../shared/hooks/useAuth'
import type { DiasMap, ProductMap, Meta, Comp } from '../../shared/types/ventas'
import type { Employee } from '../../shared/types/database'
import type { AttendanceRow } from '../../shared/api/tips'
import MiRendimiento from './MiRendimiento'

/** El parámetro de «Ver como». Solo lo lee el owner. */
export const PARAM_VER_COMO = 'empleado'

export default function MiRendimientoWrap() {
  const { profile } = useAuth()
  const [params, setParams] = useSearchParams()
  const esOwner  = profile?.role === 'owner'
  // Para cualquier rol que no sea owner, el parámetro NO existe.
  const verComoId = esOwner ? params.get(PARAM_VER_COMO) : null

  const [dias,  setDias]  = useState<DiasMap>({})
  const [pm,    setPm]    = useState<ProductMap>({})
  const [metas, setMetas] = useState<Meta>({ restaurante:{}, margen:{}, global:{ promPax:15000, bebPax:1.2, ratioCB:3.0, ticketItem:7500, ventas:800000 }, salMetas:{} })
  const [comps, setComps] = useState<Comp[]>([])
  const [fuentePos, setFuentePos] = useState<EstadoPos | null>(null)
  const [employee,   setEmployee]   = useState<Employee | null>(null)
  const [empleados,  setEmpleados]  = useState<Employee[]>([])
  const [attendance, setAttendance] = useState<AttendanceRow[]>([])
  const [noLink,     setNoLink]     = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let alive = true
    // Mig 261 (decisión del dueño 12-dic, «pantalla + base»): el PERSONAL no recibe su venta total. Sus días salen de
    // `pos_mi_dias` (promedios redondeados, personas y unidades), armados en el mismo `DiasMap` a su nombre
    // (`armarDiasPersonales`). Gerencia sigue leyendo las facturas del local (`cargarDias`), y el owner en «Ver como» a
    // alguien del personal ve el balde de esa persona armado con SUS promedios: exactamente lo que ve ella.
    const personal = !!profile && !ROLES_CON_EQUIPO.includes(profile.role)
    const extrasP = Promise.all([getProductMap(), getMetas(), getComps()])
      .then(([p, m, c]) => ({ p, m, c }))
      .catch(() => null)

    // Propinas: empleado vinculado (o el elegido por el owner) + su historial. A gerencia, todas las filas
    // (getAttendanceHistory; el owner también en «Ver como»). Al personal, solo las suyas y sin leer el turno
    // (getMisPropinas, mig 305). Null-safe si no hay perfil.
    const empleadoP = (async (): Promise<Employee | null> => {
      if (!profile) { setNoLink(true); return null }
      try {
        let emp: Employee | null
        if (esOwner) {
          const todos = await getAllEmployees()
          if (!alive) return null
          setEmpleados(todos)
          emp = verComoId
            ? todos.find(e => e.id === verComoId) ?? null
            : await getEmployeeByProfileId(profile.id)
        } else {
          emp = await getEmployeeByProfileId(profile.id)
        }
        if (!alive) return emp
        setEmployee(emp)
        setNoLink(!emp)
        if (!emp) return null
        const rows = await (personal ? getMisPropinas(12) : getAttendanceHistory(12))
        if (alive) setAttendance(rows)
        return emp
      } catch { if (alive) setNoLink(true); return null }
    })()

    // Ventas: no bloquean la vista si fallan (un empleado de cocina igual ve propinas).
    const ventasP = (async () => {
      const rango = rangoPos(400)
      let d: { dias: DiasMap; pm: ProductMap }
      let estado: EstadoPos | null
      if (personal) {
        const emp = await empleadoP
        if (!emp) { d = { dias: {}, pm: {} }; estado = null }
        else {
          try {
            const filas = await getMisDias(emp.location_id ?? LOCAL_POR_DEFECTO, rango.desde, rango.hasta)
            d = armarDiasPersonales(filas, claveVistaPersonal(emp, []))
            estado = filas.length > 0 ? 'ok' : 'vacio'
          } catch { d = { dias: {}, pm: {} }; estado = 'error' }
        }
      } else {
        const carga = await cargarDias(400)
        d = { dias: carga.dias, pm: carga.pm }
        estado = carga.estadoPos ?? null
        const emp = await empleadoP
        if (esOwner && verComoId && emp && !ROLES_CON_EQUIPO.includes(emp.role)) {
          try {
            const filas = await getMisDias(emp.location_id ?? LOCAL_POR_DEFECTO, rango.desde, rango.hasta, emp.id)
            const clave = claveVistaPersonal(emp, allSaloneros(carga.dias))
            const suyos = armarDiasPersonales(filas, clave)
            d = { dias: reemplazarBalde(carga.dias, clave, suyos.dias), pm: { ...suyos.pm, ...carga.pm } }
          } catch { /* sin sus promedios, la pantalla igual oculta la venta (vistaPersonal) */ }
        }
      }
      const extras = await extrasP
      if (!alive) return
      setDias(d.dias); setPm(fusionarProductMap(extras?.p ?? {}, d.pm))
      if (extras) { setMetas(extras.m); setComps(extras.c) }
      setFuentePos(estado)
    })().catch(() => { /* ventas opcionales para roles sin venta individual */ })

    Promise.allSettled([ventasP, empleadoP]).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [profile, esOwner, verComoId])

  // El selector: activos primero, después por nombre.
  const opciones = useMemo(
    () => [...empleados].sort((a, b) =>
      Number(b.is_active) - Number(a.is_active) || a.full_name.localeCompare(b.full_name)),
    [empleados],
  )

  const elegir = (id: string) => {
    const p = new URLSearchParams(params)
    if (id) p.set(PARAM_VER_COMO, id)
    else p.delete(PARAM_VER_COMO)
    setParams(p, { replace: true })
  }

  if (loading) return <div className="module-loading"><span className="loading-mark">人</span></div>

  const verComo = esOwner && verComoId !== null && employee !== null

  return (
    <>
      {esOwner && (
        <div className="vt-period-picker" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', margin: '0.75rem 1rem 0' }}>
          <label htmlFor="mr-ver-como" style={{ fontSize: '0.8rem' }}>Ver como</label>
          <select
            id="mr-ver-como"
            className={`date-filter ${verComoId ? 'active' : ''}`}
            value={verComoId ?? ''}
            onChange={e => elegir(e.target.value)}
          >
            <option value="">— mi propio perfil —</option>
            {opciones.map(e => (
              <option key={e.id} value={e.id}>
                {e.full_name}{e.is_active ? '' : ' (inactivo)'}
              </option>
            ))}
          </select>
          {verComo && (
            <span role="status" style={{ fontSize: '0.75rem', fontWeight: 600 }}>
              Viendo como {employee?.full_name} · solo lectura
            </span>
          )}
        </div>
      )}
      <AvisoFuentePos estado={fuentePos} />
      <MiRendimiento
        dias={dias} pm={pm} metas={metas} comps={comps}
        employee={employee} attendance={attendance} noLink={noLink}
        verComo={verComo}
      />
    </>
  )
}
