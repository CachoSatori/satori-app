/**
 * Supabase Edge Function — Reportes Mensuales Satori
 * Ported from SATORI PROPINAS standalone satori_apps_script_v4.1.js
 *
 * Ventas: del PoS (`ventasPos.ts` + el paquete `ventasPos.gen.js`, la misma lógica que la app). Desde el
 * 16-nov ya no se lee `ventas_dias` (xls). En dry_run la respuesta trae `control` (razones contra el xls).
 *
 * Sends TWO emails (same as standalone):
 *   1. 📈 Reporte de Ventas — IRS saloneros, top productos, tendencia semanal
 *   2. 💰 Reporte de Propinas — distribución sector, AM/PM split, top take-home
 *
 * Triggers:
 *   - pg_cron con Authorization: Bearer <service_role, desde Vault>: jobid 3 (día 1, mensual) y jobid 4 (días 1 y 16,
 *     quincena recién cerrada; mig 268)
 *   - Botón de Admin (owner activo) con su JWT
 *   - body { "month"?: "YYYY-MM", "periodo"?: "mes"|"quincena", "quincena"?: "q1"|"q2", "tipo"?: "ventas"|"propinas"|"ambos", "dry_run"?: boolean }
 *     · periodo "mes" (o sin periodo): mes completo vs mes anterior (cron del día 1, botón de Admin).
 *     · periodo "quincena": Q1 (1–15) o Q2 (16–fin) vs la misma quincena del mes anterior; sin quincena ni month,
 *       la última completa en CR (cron de los días 1 y 16). Ver periodo.ts (decisión del dueño, 15-dic).
 *
 * SEC-02 (06/11): exige service_role u owner activo; CORS con allowlist; parámetros validados;
 * la respuesta NO trae montos ni nombres; errores fijos. Deploy A MANO con verify_jwt = true
 * (regla: ningún PR a main con supabase/functions/ hasta el ítem 11).
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { resumenPropinas, comparadoDe, PROPINAS_VACIO, type PropinasCalc, type SesionFila, type EntryFila, type EmpleadoFila } from './propinas.ts'
import { mesActualCR, type RangoMes } from './fechas.ts'
import { elegirPeriodo } from './periodo.ts'
import { buildVentasEmail, buildPropinasEmail } from './plantilla.ts'
import { ccDelPeriodo, copiasDe, cuerpoResend, destinatarioDe, FALTA_DESTINATARIO, logCopias, SECRETO_COPIAS } from './destinatario.ts'
import { diasDelPos, netaDelPeriodo, tipoDeProductos, totalesDelPeriodo, type DiaData } from './ventasPos.ts'
import { controlContraXls } from './controlXls.ts'

const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY')!
const SUPABASE_URL   = Deno.env.get('SUPABASE_URL')!
const SUPABASE_KEY   = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
// Sin correo por defecto en el código (firma del dueño, 16-nov): sin REPORT_TO_EMAIL no se manda nada.
const TO_EMAIL       = destinatarioDe(Deno.env.get('REPORT_TO_EMAIL'))
const FROM_EMAIL     = 'Satori <no-responder@satoricostarica.com>'
// Copia opcional al contador (16-dic), solo en la quincena (ccDelPeriodo); sin el secreto, solo al principal.
const CC_CRUDO       = Deno.env.get(SECRETO_COPIAS)
const COPIAS         = copiasDe(CC_CRUDO, TO_EMAIL)

// Plantillas de los correos (estándar de reportes Satori adaptado a correo): ./plantilla.ts

async function send(subject: string, html: string, cc: string[]): Promise<void> {
  if (!TO_EMAIL) throw new Error(FALTA_DESTINATARIO)   // nunca manda sin destinatario
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cuerpoResend(FROM_EMAIL, TO_EMAIL, cc, subject, html)),
  })
  // Al log solo va el status y el código de Resend (`name`), nunca su cuerpo: podría traer las direcciones.
  const d = await res.json().catch(() => ({})) as { name?: unknown }
  if (!res.ok) throw new Error(`Resend: HTTP ${res.status} ${String(d.name ?? '').replace(/[^a-z_]/gi, '').slice(0, 40)}`.trim())
}

// ── Data fetching ─────────────────────────────────────────────
// supabase-js NO tira cuando PostgREST responde 400/500: devuelve { data: null, error }. Antes el error se
// ignoraba y un rango inválido («2026-09-31») se leía como «mes sin datos» → no salía el correo, sin aviso.
// Ahora cualquier error de lectura corta el reporte: 500 con ref y la etapa en el log (sin montos ni nombres).
function exigirLectura(etapa: string, error: { message?: string } | null | undefined): void {
  if (error) throw new Error(`lectura ${etapa}: ${error.message ?? 'error'}`)
}

interface SaloneroData {
  nombre: string; ventas: number; pax: number; iCom: number; iBeb: number
  servicios: number; ticketProm: number; paxProm: number; constancia: number; irs: number
}
interface ProdData { nombre: string; qty: number; monto: number; tipo: string }
interface VentasCalc {
  total: number; salon: number; caj: number; delivery: number; iva: number; serv: number
  pax: number; iCom: number; iBeb: number; diasVentas: number; prevNeta: number
  /** Días con venta del período comparado (para el promedio por día de la quincena; plantilla.ts). */
  prevDias: number
  /** Fechas del período con venta neta > 0 («N días sin registro» de la quincena; plantilla.ts). */
  fechasConVenta: string[]
  topSal: SaloneroData[]; topComida: ProdData[]; topBebidas: ProdData[]
  semanas: Array<{ sem: string; total: number; dias: number; avg: number }>
  diasSem: Array<{ dia: string; avg: number; count: number }>
}
// `r` = período reportado; `rPrev` = mismo período del mes anterior (mes completo o la misma quincena): ver periodo.ts.
// 16-nov (decisión firmada del dueño): las ventas salen del PoS (`ventasPos.ts`), nunca de `ventas_dias`.
async function calcVentas(supabase: ReturnType<typeof createClient>, r: RangoMes, rPrev: RangoMes): Promise<VentasCalc & { dias: Record<string, DiaData> }> {

  const { dias, pm } = await diasDelPos(supabase, r)
  const prev = await diasDelPos(supabase, rPrev)

  // Tipo de producto: el curado (`product_map`) manda; si no tiene, la familia del PoS.
  const { data: prodMap_, error: eProd } = await supabase.from('product_map' as never).select('nombre, tipo')
  exigirLectura('product_map', eProd)
  const curado: Record<string, { tipo: string }> = {}
  for (const p of (prodMap_ ?? []) as {nombre: string; tipo: string}[]) curado[p.nombre] = { tipo: p.tipo }
  const tipos = tipoDeProductos(curado, pm)
  const tipoMap: Record<string, string> = {}
  for (const [n, i] of Object.entries(tipos)) tipoMap[n.toUpperCase().trim()] = i.tipo

  const tot = totalesDelPeriodo(dias)
  const { total, salon, caj, delivery, iva, serv, pax, diasVentas } = tot
  let iCom=0, iBeb=0
  const salMap: Record<string, {total:number;pax:number;iCom:number;iBeb:number;dias:Set<string>}> = {}
  const prodAcc: Record<string, {qty:number;monto:number;tipo:string}> = {}
  const semMap: Record<string, {total:number;dias:number}> = {}
  const dowTotals: Record<string, number[]> = {}

  const DAYS_ES: Record<number, string> = {0:'Domingo',1:'Lunes',2:'Martes',3:'Miércoles',4:'Jueves',5:'Viernes',6:'Sábado'}
  const fechasConVenta: string[] = []

  for (const [fecha, dia] of Object.entries(dias).sort(([a], [b]) => a.localeCompare(b))) {
    const dayTotal = netaDelPeriodo({ [fecha]: dia })   // venta neta del día (restaurante entero)
    if (dayTotal <= 0) continue
    fechasConVenta.push(fecha)
    const dNum = Number(fecha.slice(8,10))
    const sem = dNum<=7?'1':dNum<=14?'2':dNum<=21?'3':dNum<=28?'4':'5'
    if (!semMap[sem]) semMap[sem] = {total:0,dias:0}
    semMap[sem].dias++
    const dow = DAYS_ES[new Date(fecha+'T12:00:00').getDay()] ?? ''
    for (const [nombre, s] of Object.entries(dia.saloneros ?? {})) {
      if (s.esCajero) continue
      const t = s.total ?? 0
      iCom  += s.iCom ?? 0; iBeb += s.iBeb ?? 0
      const k = nombre.toUpperCase().trim()
      if (!salMap[k]) salMap[k] = {total:0,pax:0,iCom:0,iBeb:0,dias:new Set()}
      salMap[k].total += t; salMap[k].pax += s.pax ?? 0
      salMap[k].iCom  += s.iCom ?? 0; salMap[k].iBeb += s.iBeb ?? 0
      salMap[k].dias.add(fecha)
      for (const [pname, qty, monto] of ((s.prods ?? []) as [string, number, number][])) {
        const pk = String(pname).toUpperCase().trim()
        const tipo = tipoMap[pk] ?? 'comida'
        if (!prodAcc[pk]) prodAcc[pk] = {qty:0,monto:0,tipo}
        prodAcc[pk].qty += qty ?? 0; prodAcc[pk].monto += monto ?? 0
      }
    }
    semMap[sem].total += dayTotal
    if (!dowTotals[dow]) dowTotals[dow] = []
    dowTotals[dow].push(dayTotal)
  }

  // Período anterior: la neta, del PoS con la misma suma.
  const prevNeta = netaDelPeriodo(prev.dias)
  const prevDias = totalesDelPeriodo(prev.dias).diasVentas

  // IRS = 45% ticket/PAX + 35% constancia + 20% PAX prom/servicio
  const salArr = Object.entries(salMap).map(([nombre, d]) => {
    const servicios = d.dias.size
    const ticketProm = d.pax > 0 ? d.total / d.pax : 0
    const paxProm    = servicios > 0 ? d.pax / servicios : 0
    const constancia = diasVentas > 0 ? Math.round(servicios / diasVentas * 100) : 0
    return { nombre, ventas: d.total, pax: d.pax, iCom: d.iCom, iBeb: d.iBeb, servicios, ticketProm, paxProm, constancia, irs: 0 }
  })
  const maxTick = Math.max(...salArr.map(s => s.ticketProm), 1)
  const maxPaxP = Math.max(...salArr.map(s => s.paxProm), 1)
  salArr.forEach(s => {
    s.irs = Math.round((s.ticketProm/maxTick*100)*0.45 + s.constancia*0.35 + (s.paxProm/maxPaxP*100)*0.20)
  })

  const allProds = Object.entries(prodAcc).map(([nombre,d]) => ({nombre,...d})).sort((a,b)=>b.monto-a.monto)
  const diasSem  = Object.entries(dowTotals)
    .map(([dia,v]) => ({dia, avg:Math.round(v.reduce((a,b)=>a+b,0)/v.length), count:v.length}))
    .sort((a,b) => b.avg-a.avg)
  const semanas  = Object.entries(semMap).sort()
    .map(([sem,{total,dias}]) => ({sem,total,dias,avg:dias>0?Math.round(total/dias):0}))

  return {
    dias,
    total, salon, caj, delivery, iva, serv, pax, iCom, iBeb, diasVentas, prevNeta, prevDias, fechasConVenta,
    topSal:     salArr.sort((a,b)=>b.irs-a.irs).slice(0,8),
    topComida:  allProds.filter(p=>p.tipo!=='bebida').slice(0,5),
    topBebidas: allProds.filter(p=>p.tipo==='bebida').slice(0,5),
    semanas, diasSem,
  }
}

// Lee las sesiones CERRADAS del rango, sus entries y los empleados; el cálculo es puro (propinas.ts, el mismo
// de siempre, movido tal cual) para poder correrlo sobre la quincena y sobre la misma quincena del mes anterior.
// Pool por sesión = calcTurno.totalPool (sagrado, replicado en ./pool.ts; propinaSala con el rol EFECTIVO =
// covered_role ?? rol base, igual que calcHistory). Atado por pool.test.ts y propinas.test.ts.
async function calcPropinas(supabase: ReturnType<typeof createClient>, r: RangoMes): Promise<PropinasCalc> {
  const { data: sessions, error: eSes } = await supabase.from('tip_sessions')
    .select('id, shift_type, session_date').eq('status','closed')
    .gte('session_date', r.desde).lte('session_date', r.hasta)
  exigirLectura('tip_sessions', eSes)
  const sids = (sessions ?? []).map((s: {id:string}) => s.id)

  if (!sids.length) return { ...PROPINAS_VACIO, fechasConRegistro: [] }

  const { data: sessData, error: eSesData } = await supabase.from('tip_sessions')
    .select('id,pool_efectivo_crc,pool_efectivo_usd,pool_barra_crc,pool_barra_electronico_crc,exchange_rate,shift_type,session_date')
    .in('id', sids)
  exigirLectura('tip_sessions_pool', eSesData)
  const { data: entries, error: eEnt } = await supabase.from('tip_entries')
    .select('employee_id, payout_crc, session_id, tip_amount_crc, tip_amount_usd, covered_role').in('session_id', sids)
  exigirLectura('tip_entries', eEnt)
  const { data: emps, error: eEmp } = await supabase.from('employees').select('id, full_name, role')
  exigirLectura('employees', eEmp)

  return resumenPropinas((sessData ?? []) as SesionFila[], (entries ?? []) as EntryFila[], (emps ?? []) as EmpleadoFila[])
}

// ── SEC-02 (06/11): autenticación, CORS y validación ─────────────────────────
// Antes la función corría con service_role SIN pedir nada (verify_jwt off): cualquiera podía pedirle
// el total de ventas y el top salonero del mes, y disparar los correos del reporte.
// Ahora: Authorization = service_role (el cron, desde Vault) o el JWT de un OWNER ACTIVO (botón de
// Admin). La respuesta ya no trae montos ni nombres; los errores son fijos (+ ref en el log).
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!

function origenPermitido(origin: string): boolean {
  return origin === 'https://cachosatori.github.io'
    || /^https:\/\/([a-z0-9-]+\.)?satori-staging\.pages\.dev$/.test(origin)
}
function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? ''
  const h: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  }
  if (origenPermitido(origin)) h['Access-Control-Allow-Origin'] = origin
  return h
}
function igualConstante(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a), eb = new TextEncoder().encode(b)
  let diff = ea.length ^ eb.length
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0)
  return diff === 0
}
// month: YYYY-MM entre 2024-01 y el mes en curso (CR). tipo: ventas | propinas | ambos.
function mesValido(ym: string): boolean {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(ym)
  if (!m) return false
  return ym >= '2024-01' && ym <= mesActualCR(new Date())
}

// ── Main handler ─────────────────────────────────────────────
Deno.serve(async (req) => {
  const cors = corsHeaders(req)
  const ref = crypto.randomUUID().replace(/-/g, '').slice(0, 8)
  const responder = (status: number, body: Record<string, unknown>) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
  const falla = (status: number, code: string, error: string) => responder(status, { ok: false, code, error, ref })

  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return falla(405, 'metodo', 'Método no permitido')

  try {
    // 1) Quién llama: service_role (cron) u owner activo (botón de Admin). Nada más.
    const auth = req.headers.get('Authorization') ?? ''
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
    if (!token) return falla(401, 'sin_sesion', 'No autorizado')
    let quien = 'service_role'
    // service_role: igual a la del entorno, o verificada POR EL SERVIDOR (un endpoint de admin de GoTrue
    // solo responde a una clave service_role real; sirve para el JWT viejo y para las claves nuevas).
    const esServiceRole = igualConstante(token, SUPABASE_KEY) || await (async () => {
      try {
        const c = createClient(SUPABASE_URL, token, { auth: { persistSession: false, autoRefreshToken: false } })
        const { error } = await c.auth.admin.listUsers({ page: 1, perPage: 1 })
        return !error
      } catch { return false }
    })()
    if (!esServiceRole) {
      const comoUsuario = createClient(SUPABASE_URL, ANON_KEY, {
        global: { headers: { Authorization: `Bearer ${token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      })
      const { data: ud } = await comoUsuario.auth.getUser()
      if (!ud?.user) return falla(401, 'sin_sesion', 'No autorizado')
      const admin = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } })
      const { data: owner, error: oe } = await admin.from('profiles').select('id')
        .eq('id', ud.user.id).eq('role', 'owner').eq('is_active', true).maybeSingle()
      if (oe) { console.error(JSON.stringify({ ref, etapa: 'owner', detalle: oe.message })); return falla(500, 'interno', 'No se pudo generar el reporte') }
      if (!owner) return falla(403, 'no_autorizado', 'Solo un owner activo puede pedir el reporte')
      quien = `owner:${ud.user.id}`
    }

    // 2) Parámetros.
    const body = await req.json().catch(() => ({})) as { month?: unknown; periodo?: unknown; quincena?: unknown; tipo?: unknown; dry_run?: unknown }
    if (body === null || typeof body !== 'object') return falla(400, 'entrada', 'Datos inválidos')
    let ym = ''
    if (body.month !== undefined && body.month !== null && body.month !== '') {
      if (typeof body.month !== 'string' || !mesValido(body.month)) return falla(400, 'mes', 'Mes inválido (YYYY-MM)')
      ym = body.month
    }
    // Período: "mes" (por defecto; sin month = mes anterior en CR) o "quincena" (Q1 1–15 o Q2 16–fin; sin
    // quincena ni month = la última completa en CR: el 16 la Q1 del mes en curso, el 1 la Q2 del anterior). Ver periodo.ts.
    const elegido = elegirPeriodo(body.periodo, ym, new Date(), body.quincena)
    if (!elegido.ok) return falla(400, elegido.code, elegido.error)
    const plan = elegido.plan
    const tipo = body.tipo === undefined || body.tipo === null || body.tipo === '' ? 'ambos' : body.tipo
    if (tipo !== 'ventas' && tipo !== 'propinas' && tipo !== 'ambos') return falla(400, 'tipo', 'Tipo inválido (ventas, propinas o ambos)')
    if (body.dry_run !== undefined && typeof body.dry_run !== 'boolean') return falla(400, 'dry_run', 'dry_run inválido')
    const dry = body.dry_run === true   // modo seco: calcula todo, NO manda correos
    // Sin destinatario no se manda nada (el modo seco no manda, así que puede seguir).
    if (!dry && !TO_EMAIL) {
      console.error(JSON.stringify({ ref, etapa: FALTA_DESTINATARIO, secreto: 'REPORT_TO_EMAIL' }))
      return falla(500, 'falta_destinatario', 'Falta el destinatario del reporte (secreto REPORT_TO_EMAIL)')
    }

    // 3) Reporte. La respuesta dice qué se envió, sin montos ni nombres (van solo en el correo).
    const supabase = createClient(SUPABASE_URL, SUPABASE_KEY)
    const enviados: string[] = [], sinDatos: string[] = []
    const cc = ccDelPeriodo(plan.periodo, COPIAS.copias)

    let control: Record<string, number | null> | undefined
    if (tipo === 'ventas' || tipo === 'ambos') {
      const v = await calcVentas(supabase, plan.rango, plan.rangoComparado)
      // Solo en dry_run: control contra lo que habría mandado el código viejo (`ventas_dias`, xls).
      // RAZONES y conteos, nunca montos (van al log y a la respuesta).
      if (dry) control = await controlContraXls(supabase, plan.rango, v.dias)
      if (v.diasVentas > 0) {
        const html = buildVentasEmail(v, plan)
        if (!dry) await send(plan.asuntoVentas, html, cc)
        enviados.push('ventas')
      } else sinDatos.push('ventas')
    }
    if (tipo === 'propinas' || tipo === 'ambos') {
      const p = await calcPropinas(supabase, plan.rango)
      if (p.turnos > 0) {
        // Quincena (decisión del dueño, 15-dic): también la misma quincena del mes anterior, con el MISMO cálculo.
        // El mensual no compara (su correo no cambia).
        const prev = plan.periodo === 'quincena' ? comparadoDe(await calcPropinas(supabase, plan.rangoComparado)) : undefined
        const html = buildPropinasEmail({ ...p, ...(prev ? { prev } : {}) }, plan)
        if (!dry) await send(plan.asuntoPropinas, html, cc)
        enviados.push('propinas')
      } else sinDatos.push('propinas')
    }

    if (!dry && enviados.length > 0 && plan.periodo === 'quincena') {
      const lc = logCopias(CC_CRUDO, COPIAS)
      if (lc) (lc.estado === 'sin_configurar' ? console.log : console.warn)(JSON.stringify({ ref, ...lc }))
    }
    console.log(JSON.stringify({ ref, quien, copias: !dry && enviados.length > 0 ? cc.length : 0, ym: plan.ym, periodo: plan.periodo, quincena: plan.quincena ?? null, desde: plan.rango.desde, hasta: plan.rango.hasta, tipo, dry, enviados, sinDatos, fuente: 'pos', ...(control ? { control } : {}) }))
    return responder(200, { ok: true, month: plan.etiqueta, periodo: plan.periodo, quincena: plan.quincena ?? null, desde: plan.rango.desde, hasta: plan.rango.hasta, dry_run: dry, enviados, sin_datos: sinDatos, fuente: 'pos', ...(control ? { control } : {}) })
  } catch (err) {
    console.error(JSON.stringify({ ref, etapa: 'no_controlado', detalle: String(err) }))
    return falla(500, 'interno', 'No se pudo generar el reporte')
  }
})
