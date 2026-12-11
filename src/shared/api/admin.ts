import { supabase } from './supabase'
import type { Employee, Profile, UserRole } from '../types/database'
import type { CambioPermiso } from '../../modules/admin/bitacoraPermisos'

// ── Empleados ───────────────────────────────────────────────

export async function getAllEmployees(): Promise<Employee[]> {
  const { data, error } = await supabase
    .from('employees')
    .select('*')
    .order('full_name')
  if (error) throw new Error(error.message)
  return data as Employee[]
}

export async function createEmployee(payload: {
  full_name: string
  role: UserRole
  /** Solo owner (lo exige el trigger club_employees_pos_login_guardia de la base). */
  pos_login?: string | null
}): Promise<Employee> {
  const { data, error } = await supabase
    .from('employees')
    .insert(payload)
    .select()
    .single()
  if (error) throw new Error(error.message)
  return data as Employee
}

export async function updateEmployee(
  id: string,
  payload: Partial<Pick<Employee, 'full_name' | 'role' | 'is_active' | 'pos_name' | 'pos_login'>>
): Promise<void> {
  const { error } = await supabase
    .from('employees')
    .update(payload)
    .eq('id', id)
  if (error) throw new Error(error.message)
}

export async function toggleEmployeeActive(id: string, is_active: boolean): Promise<void> {
  await updateEmployee(id, { is_active })
}

// ── Logins del PoS por empleado (mig 252) ───────────────────
// Un empleado puede tener varios logins del PoS (perdió su usuario y le dieron otro). El principal sigue siendo
// `employees.pos_login` (lo cambia solo el owner); los adicionales los agregan y quitan owner o manager por las RPC
// `employee_pos_login_agregar` / `_quitar`, con bitácora. La lectura es la vista `pos_login_empleado` (vigentes).

export interface LoginPos {
  login: string
  employee_id: string
  /** true = es `employees.pos_login` (el principal). */
  principal: boolean
}

/** Los logins vigentes. Si la vista todavía no existe (antes de la 252) o falla, devuelve [] (sin adicionales). */
export async function getLoginsPos(): Promise<LoginPos[]> {
  const { data, error } = await (supabase as unknown as {
    from: (t: string) => { select: (c: string) => Promise<{ data: unknown; error: { message: string } | null }> }
  }).from('pos_login_empleado').select('login, employee_id, principal')
  if (error) return []
  return (data ?? []) as LoginPos[]
}

type RpcSinTipo = { rpc: (f: string, a: Record<string, unknown>) => Promise<{ error: { message: string } | null }> }

/** Agrega un login a un empleado (owner o manager). Sin principal, entra como principal (solo owner). */
export async function agregarLoginPos(employeeId: string, login: string, motivo?: string): Promise<void> {
  const { error } = await (supabase as unknown as RpcSinTipo).rpc('employee_pos_login_agregar',
    { p_employee_id: employeeId, p_login: login.trim(), p_motivo: motivo ?? null })
  if (error) throw new Error(error.message)
}

/** Quita (cierra) un login adicional de un empleado (owner o manager). El principal se cambia en Editar. */
export async function quitarLoginPos(employeeId: string, login: string, motivo?: string): Promise<void> {
  const { error } = await (supabase as unknown as RpcSinTipo).rpc('employee_pos_login_quitar',
    { p_employee_id: employeeId, p_login: login.trim(), p_motivo: motivo ?? null })
  if (error) throw new Error(error.message)
}

// ── Puntos por rol ──────────────────────────────────────────

export async function updateRoleTipPoints(role: UserRole, points: number): Promise<void> {
  const { error } = await supabase
    .from('role_tip_points')
    .upsert({ role, points }, { onConflict: 'role' })
  if (error) throw new Error(error.message)
}

// Guarda puntos + elegibilidad (recibe_propina) en un solo upsert (onConflict 'role').
// Se envían AMBOS: mandar points junto al flag evita reventar la restricción NOT NULL de
// points en el INSERT propuesto (Postgres la evalúa antes de resolver el conflicto).
export async function upsertRoleTipConfig(
  role: UserRole,
  points: number,
  recibe_propina: boolean,
): Promise<void> {
  const { error } = await supabase
    .from('role_tip_points')
    .upsert({ role, points, recibe_propina }, { onConflict: 'role' })
  if (error) throw new Error(error.message)
}

// ── Perfiles (solo owner) ───────────────────────────────────

export async function getAllProfiles(): Promise<Profile[]> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .order('full_name')
  if (error) throw new Error(error.message)
  return data as Profile[]
}

export async function updateProfileRole(id: string, role: UserRole): Promise<void> {
  const { error } = await supabase
    .from('profiles')
    .update({ role })
    .eq('id', id)
  if (error) throw new Error(error.message)
}

// Activar / desactivar una cuenta (aprobación del owner)
export async function setProfileActive(id: string, is_active: boolean): Promise<void> {
  const { error } = await supabase
    .from('profiles')
    .update({ is_active })
    .eq('id', id)
  if (error) throw new Error(error.message)
}

// B10 (mig 165): bitácora de permisos de un usuario, más reciente primero. Solo owner (RLS); solo lectura.
export async function getCambiosPermisos(profileId: string, limite = 50): Promise<CambioPermiso[]> {
  const { data, error } = await supabase
    .from('bitacora_permisos')
    .select('id, profile_id, campo, antes, despues, cambiado_por, origen, cambiado_en')
    .eq('profile_id', profileId)
    .order('cambiado_en', { ascending: false })
    .order('id', { ascending: false })
    .limit(limite)
  if (error) throw new Error(error.message)
  return (data ?? []) as CambioPermiso[]
}

// ── Vincular perfil a empleado ──────────────────────────────
export async function linkProfileToEmployee(employeeId: string, profileId: string | null): Promise<void> {
  const { error } = await supabase
    .from('employees')
    .update({ profile_id: profileId })
    .eq('id', employeeId)
  if (error) throw new Error(error.message)
}

export async function getEmployeeByProfileId(profileId: string): Promise<Employee | null> {
  // Un perfil puede tener MÁS de una fila de empleado (p. ej. alguien que pasó de salonero a
  // manager: la de manager activa y la de salonero inactiva). Con `maybeSingle()` sobre dos filas PostgREST tira error y Mi Rendimiento lo
  // mostraba como «sin vínculo». Se toma la ACTIVA primero (y la más nueva si empatan).
  const { data, error } = await supabase
    .from('employees')
    .select('*')
    .eq('profile_id', profileId)
    .order('is_active', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data as Employee | null
}
