// Base FICTICIA para recorrer TODO Ventas en una prueba (cifrasEnPantalla.render.test.tsx): 14 meses de facturas sembradas
// (siempre las mismas) y un `fetch` que contesta como PostgREST. No se importa desde la app y no se conecta a nada.
// No existe `pos_ventas_resumen` (mig 190) a propósito: la app cae a la lectura por facturas (067), que da las mismas cifras.
interface Prod { codigo: string; nombre: string; familia: number; precio: number }
interface Linea { ticket_id: string; codigo_producto: string; nombre: string; cantidad: number; monto: number; familia: number; usuario_registra: string | null }
interface Ticket {
  id: string; location_id: string; local: string; numero_factura: string; numero_pedido: string; estado: string
  fecha_registra: string; fecha_cierra: string | null; cajero_login: string; canal: string; mesa: string | null
  salonero_login: string | null; registrado_por: string; turno: string; con_servicio: boolean; servicio_crc: number
  total_crc: number; valor_servido_crc: number; iva_crc: number; regalia_crc: number; descuento_crc: number
  clase_ingreso: null; pax: number; pax_nativo: number; pax_articulo: number; pax_alerta: null
}
interface FilaPax { dia: string; franja: string; salonero_login: string | null; canal: string; tickets: number; pax: number; neta: number; neta_sin_pax: number; tickets_sin_pax: number }
type Fila = Record<string, unknown>
interface Args { p_local: string; p_desde: string; p_hasta: string; p_offset?: number; p_limit?: number; p_ticket_ids: string[] }

/** La base ficticia al día `hoy` (CR). Usa el reloj de la prueba: hay que fijarlo ANTES de llamarla. */
export function baseFicticia(hoy: string): { fetch: typeof fetch; enVuelo: () => number } {
// ── PRNG determinista ──
function prng(semilla: number) {
  let a = semilla >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let x = a
    x = Math.imul(x ^ (x >>> 15), x | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}
const r = prng(11)
const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(r() * arr.length)]

// ── Catálogo ficticio ──
const FAMILIAS: [number, string, string, number][] = [
  [2, 'ROLLS', 'comida', 1], [3, 'ENTRADAS', 'comida', 2], [4, 'PLATOS', 'comida', 3], [13, 'NIGIRI Y SASHIMI', 'comida', 4],
  [16, 'POSTRES', 'comida', 5], [5, 'BEBIDAS', 'bebida', 6], [17, 'CORTESIAS', 'cortesia', 7], [28, 'DUEÑOS', 'duenos', 8],
]
const PRODS: Prod[] = []
const mk = (fam: number, pref: string, n: number, precio: number) => { for (let i = 1; i <= n; i++) PRODS.push({ codigo: `${pref}${String(i).padStart(2, '0')}`, nombre: `${pref === 'RO' ? 'ROLL' : pref === 'EN' ? 'ENTRADA' : pref === 'PL' ? 'PLATO' : pref === 'NI' ? 'NIGIRI' : pref === 'PO' ? 'POSTRE' : 'BEBIDA'} FICTICIO ${i}`, familia: fam, precio: precio + i * 250 }) }
mk(2, 'RO', 12, 6000); mk(3, 'EN', 8, 3500); mk(4, 'PL', 6, 7500); mk(13, 'NI', 6, 4000); mk(16, 'PO', 4, 3000); mk(5, 'BE', 12, 2000)
const porFam = (f: number) => PRODS.filter(p => p.familia === f)

const SALONEROS = [['031', 'Mesero Uno'], ['032', 'Mesera Dos'], ['033', 'Mesero Tres'], ['034', 'Mesera Cuatro'], ['035', 'Mesero Cinco'], ['036', 'Mesera Seis']]
const LOCALES = [{ id: 'santa-teresa', name: 'Local A', is_active: true }, { id: 'nosara', name: 'Local B', is_active: true }]

// ── Tickets y líneas ──
const tickets: Ticket[] = []
const lineasPorTicket = new Map<string, Linea[]>()
const sumar = (f: string, n: number) => new Date(new Date(`${f}T12:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10)
const INICIO = '2025-10-01'
let nfac = 1000
for (const local of ['santa-teresa']) {
  for (let f = INICIO; f <= hoy; f = sumar(f, 1)) {
    const dow = new Date(`${f}T12:00:00Z`).getUTCDay()
    const mes = Number(f.slice(5, 7))
    const temporada = [12, 1, 2, 3, 4].includes(mes) ? 1.35 : [9, 10].includes(mes) ? 0.7 : 1
    const base = (dow === 5 || dow === 6 ? 6 : dow === 1 ? 3 : 4) * temporada * (f >= '2026-01-01' ? 1.08 : 1)
    let n = Math.round(base * (0.8 + r() * 0.4))
    if (f === hoy) n = 5
    for (let k = 0; k < n; k++) {
      const id = `${local}-${f}-${k}`
      const noche = r() < 0.68
      let hora = noche ? 17 + Math.floor(r() * 5.5) : 12 + Math.floor(r() * 4.5)
      if (f === hoy) hora = 12 + Math.floor(r() * 4)
      const min = Math.floor(r() * 60)
      const rc = r()
      const canal = rc < 0.72 ? 'salon' : rc < 0.84 ? 'delivery' : rc < 0.94 ? 'llevar' : 'barra'
      const salon = canal === 'salon' || canal === 'barra'
      const sinPax = salon && r() < 0.06
      const pax = !salon ? 0 : sinPax ? 0 : (r() < 0.55 ? 2 : r() < 0.5 ? 4 : r() < 0.5 ? 3 : r() < 0.6 ? 1 : 6)
      const sal = salon ? pick(SALONEROS)[0] : null
      const personas = Math.max(1, pax || 1 + Math.floor(r() * 2))
      const ls: Linea[] = []
      const add = (p: Prod, cant: number, usuario: string | null) => ls.push({ ticket_id: id, codigo_producto: p.codigo, nombre: p.nombre, cantidad: cant, monto: p.precio * cant, familia: p.familia, usuario_registra: usuario })
      for (let i = 0; i < personas; i++) add(pick(porFam(pick([2, 2, 2, 4, 13]))), 1, sal)
      if (r() < 0.6) add(pick(porFam(3)), 1 + (r() < 0.3 ? 1 : 0), sal)
      if (salon) add(pick(porFam(5)), personas + (r() < 0.4 ? 1 : 0), sal)
      if (r() < 0.25) add(pick(porFam(16)), 1, sal)
      let regalia = 0
      if (r() < 0.03) { const p = pick(porFam(2)); ls.push({ ticket_id: id, codigo_producto: 'CO01', nombre: 'CORTESIA FICTICIA', cantidad: 1, monto: p.precio, familia: 17, usuario_registra: sal }); regalia = p.precio }
      const neta = ls.filter(l => [2, 3, 4, 5, 13, 16, 29].includes(l.familia)).reduce((s, l) => s + l.monto, 0)
      const serv = salon ? Math.round(neta * 0.10) : 0
      const iva = Math.round(neta * 0.13)
      const cierreLote = noche ? `${sumar(f, 0)}T23:50:00-06:00` : `${f}T16:05:00-06:00`
      const t: Ticket = {
        id, location_id: local, local, numero_factura: String(nfac++), numero_pedido: String(nfac), estado: 'C',
        fecha_registra: `${f}T${String(hora).padStart(2, '0')}:${String(min).padStart(2, '0')}:00-06:00`,
        fecha_cierra: f === hoy ? null : cierreLote, cajero_login: noche ? '222' : '111', canal,
        mesa: salon ? String(1 + Math.floor(r() * 24)) : null, salonero_login: sal, registrado_por: sal ? 'salonero' : 'cajero',
        turno: noche ? 'noche' : 'mañana', con_servicio: salon, servicio_crc: serv, total_crc: neta + serv + iva,
        valor_servido_crc: neta, iva_crc: iva, regalia_crc: regalia, descuento_crc: 0, clase_ingreso: null,
        pax, pax_nativo: pax, pax_articulo: pax, pax_alerta: null,
      }
      if (f === hoy) t.fecha_cierra = null
      tickets.push(t)
      lineasPorTicket.set(id, ls)
    }
  }
}
tickets.sort((a, b) => a.fecha_registra.localeCompare(b.fecha_registra) || a.id.localeCompare(b.id))

const netaDe = (t: Ticket) => t.valor_servido_crc
const diaCR = (t: Ticket) => t.fecha_registra.slice(0, 10)

// ── RPC ──
const AUSENTE = (fn: string) => ({ status: 404, body: { code: 'PGRST202', details: null, hint: null, message: `Could not find the function public.${fn} in the schema cache` } })
const rpc: Record<string, (a: Args) => unknown> = {
  pos_ventas_resumen: () => AUSENTE('pos_ventas_resumen'),
  pos_ventas_tiempos: () => AUSENTE('pos_ventas_tiempos'),
  pos_ventas_internas: () => AUSENTE('pos_ventas_internas'),
  mis_locales: () => ['santa-teresa'],
  mis_locales_estricto: () => ['santa-teresa'],
  pos_ventas_latido: () => [{ last_poll_at: new Date(Date.now() - 40_000).toISOString() }],
  pos_nombres_por_login: () => SALONEROS.map(([pos_login, nombre]) => ({ pos_login, nombre })),
  pos_ventas_tickets_rango: a => {
    const d = new Date(a.p_desde).getTime(), h = new Date(a.p_hasta).getTime()
    const filas = tickets.filter(t => t.local === a.p_local && t.estado === 'C' && new Date(t.fecha_registra).getTime() >= d && new Date(t.fecha_registra).getTime() < h)
    return filas.slice(a.p_offset ?? 0, (a.p_offset ?? 0) + (a.p_limit ?? 1000))
  },
  pos_ventas_lineas: a => {
    const out: Linea[] = []
    for (const id of [...a.p_ticket_ids].sort()) for (const l of lineasPorTicket.get(id) ?? []) out.push(l)
    return out.slice(a.p_offset ?? 0, (a.p_offset ?? 0) + (a.p_limit ?? 1000))
  },
  pos_prompax_agregado: a => {
    const m = new Map<string, FilaPax>()
    for (const t of tickets) {
      const d = diaCR(t)
      if (t.local !== a.p_local || d < a.p_desde || d > a.p_hasta) continue
      const franja = Number(t.fecha_registra.slice(11, 13)) < 17 ? 'mañana' : 'noche'
      const k = `${d}|${franja}|${t.salonero_login}|${t.canal}`
      let f = m.get(k)
      if (!f) m.set(k, f = { dia: d, franja, salonero_login: t.salonero_login, canal: t.canal, tickets: 0, pax: 0, neta: 0, neta_sin_pax: 0, tickets_sin_pax: 0 })
      f.tickets++; f.pax += t.pax; f.neta += netaDe(t)
      if (!t.pax) { f.neta_sin_pax += netaDe(t); f.tickets_sin_pax++ }
    }
    return [...m.values()]
  },
  pos_ventas_productos: a => {
    const cat = (f: number) => FAMILIAS.find(x => x[0] === f)?.[2] ?? 'otros'
    const prods = new Map<string, [string, string, number, string, number, number, number, string, number]>(), meses = new Map<string, [string, number, string, number, number, string]>()
    let neta = 0
    for (const t of tickets) {
      const d = diaCR(t)
      if (t.local !== a.p_local || d < a.p_desde || d > a.p_hasta) continue
      neta += netaDe(t)
      for (const l of lineasPorTicket.get(t.id) ?? []) {
        const k = `${l.codigo_producto}|${t.canal}`
        let p = prods.get(k)
        if (!p) prods.set(k, p = [l.codigo_producto, l.nombre, l.familia, t.canal, 0, 0, 0, cat(l.familia), 0])
        p[4] += l.cantidad; p[5] += l.monto * 100; p[6]++
        const km = `${d.slice(0, 7)}|${l.familia}|${t.canal}`
        let mm = meses.get(km)
        if (!mm) meses.set(km, mm = [d.slice(0, 7), l.familia, t.canal, 0, 0, cat(l.familia)])
        mm[3] += l.cantidad; mm[4] += l.monto * 100
      }
    }
    return {
      productos: [...prods.values()], meses: [...meses.values()],
      catalogo: PRODS.map(p => [p.codigo, p.nombre, p.familia, 1, INICIO, hoy, cat(p.familia)]),
      familias: FAMILIAS.map(([f, n, c, o]) => [f, n, c, o]),
      sin_lineas: { facturas: 0, cts: 0 }, neta_cts: neta * 100,
    }
  },
  pos_catalogo_productos: () => ({
    productos: PRODS.map(p => [p.codigo, p.nombre, p.familia, FAMILIAS.find(x => x[0] === p.familia)?.[2] ?? 'otros', null, 1, INICIO, hoy, p.familia === 2 ? 'roll' : p.familia === 3 ? 'tapa' : p.familia === 4 ? 'plato' : p.familia === 13 ? 'nigiri_sashimi' : p.familia === 16 ? 'postre' : 'sin_clase', null]),
    familias: FAMILIAS.map(([f, n, c, o]) => [f, n, c, o, null]),
    categorias_editables: ['comida', 'bebida', 'otros'], categorias_fijas: ['cortesia', 'duenos'],
    clases_mix: ['tapa', 'roll', 'nigiri_sashimi', 'combo', 'plato', 'mediodia', 'postre'],
  }),
  pos_ventas_mix: a => {
    const u = (x: Linea[]) => x.reduce((s, l) => s + l.cantidad, 0)
    const n = (x: Linea[]) => x.reduce((s, l) => s + l.monto * 100, 0)
    const CEROS_TURNO = { mesas: 0, mesas_con_pax: 0, personas: 0, mesas_con_tapa: 0, mesas_con_postre: 0, u_postre: 0, sin_pax: 0, sin_pax_sin_pedido: 0, fuera_duenos: 0, fuera_regalia: 0, fuera_menu: 0, inferidas: 0, u_tapa: 0, u_comida: 0, neta_tapa_cts: 0, neta_comida_cts: 0 }
    const CEROS_GRUPO = { mesas: 0, personas: 0, tapa: 0, roll: 0, nigiri_sashimi: 0, combo: 0, plato: 0, mediodia: 0, postre: 0 }
    const turnos = new Map<string, { turno: string } & typeof CEROS_TURNO>()
    const grupos = new Map<string, { turno: string; tamano: string; principal: boolean } & typeof CEROS_GRUPO>()
    const sal = new Map<string, { quien: (string | null)[]; v: number[] }>()
    for (const t of tickets) {
      const d = diaCR(t)
      if (t.local !== a.p_local || d < a.p_desde || d > a.p_hasta || t.canal !== 'salon') continue
      const turno = t.cajero_login === '111' ? 'mañana' : 'noche'
      const T = turnos.get(turno) ?? { turno, ...CEROS_TURNO }
      turnos.set(turno, T)
      const ls = lineasPorTicket.get(t.id) ?? []
      const de = (...fs: number[]) => ls.filter(l => fs.includes(l.familia))
      const tapa = de(3), comida = de(2, 4, 13), postre = de(16)
      T.mesas += 1
      if (t.pax > 0) { T.mesas_con_pax += 1; T.personas += t.pax } else T.sin_pax += 1
      if (tapa.length > 0) T.mesas_con_tapa += 1
      if (postre.length > 0) T.mesas_con_postre += 1
      T.u_tapa += u(tapa); T.u_comida += u(comida); T.u_postre += u(postre); T.neta_tapa_cts += n(tapa); T.neta_comida_cts += n(comida)
      const ks = `${t.salonero_login}|${d}`
      const S = sal.get(ks) ?? { quien: [t.salonero_login, d], v: [0, 0, 0, 0, 0, 0, 0, 0] }
      sal.set(ks, S)
      const suma = [1, tapa.length > 0 ? 1 : 0, u(tapa), u(comida), n(tapa), n(comida), postre.length > 0 ? 1 : 0, u(postre)]
      S.v = S.v.map((x, i) => x + suma[i])
      if (t.pax > 0) {
        const tamano = t.pax === 1 ? '1' : t.pax === 2 ? '2' : t.pax <= 4 ? '3-4' : '5+'
        const kg = `${turno}|${tamano}`
        const G = grupos.get(kg) ?? { turno, tamano, principal: true, ...CEROS_GRUPO }
        grupos.set(kg, G)
        G.mesas += 1; G.personas += t.pax; G.tapa += u(tapa); G.roll += u(de(2)); G.plato += u(de(4)); G.nigiri_sashimi += u(de(13)); G.postre += u(postre)
      }
    }
    return { turnos: [...turnos.values()], grupos: [...grupos.values()], saloneros: [...sal.values()].map(s => [...s.quien, ...s.v]), cuadre: {} }
  },
  pos_mi_dias: () => [], pos_mi_competencia: () => null, pos_mi_rendimiento_equipo: () => null,
}

// ── Tablas ──
const EMPLEADOS = SALONEROS.map(([login, nombre], i) => ({ id: `emp-${i}`, full_name: nombre, role: 'salonero', profile_id: null, is_active: true, pos_name: nombre.toUpperCase(), pos_login: login, location_id: 'santa-teresa', created_at: '2025-01-01', updated_at: '2025-01-01' }))
const mesActual = hoy.slice(0, 7)
// Dos mesas abiertas AHORA, con estimado (bruto) y sin cobrar: alimentan «Abierto ≈» de «En vivo» y de la tarjeta de hoy.
const ABIERTAS: Fila[] = [['7', 4, 61_500, 70], ['12', 3, 36_900, 25]].map(([mesa, pax, monto, min]) => ({
  clave: `pedido:9${mesa}`, numero_factura: null, id_pedido: `9${mesa}`, mesa, salonero_login: '031', canal: 'salon', pax, pax_alerta: null,
  updated_at: new Date(Date.now() - Number(min) * 60_000).toISOString(), monto_estimado_crc: monto, pax_pedido: pax, items_valor: 5,
  detalle_productos: null, local: 'santa-teresa',
}))
const tablas: Record<string, () => Fila[]> = {
  profiles: () => [{ id: 'u-1', full_name: 'Usuario Ficticio', email: 'ficticio@example.com', role: 'owner', is_active: true, created_at: '2025-01-01', updated_at: '2025-01-01' }],
  locations: () => LOCALES,
  employees: () => EMPLEADOS,
  pos_login_empleado: () => EMPLEADOS.map(e => ({ login: e.pos_login, employee_id: e.id, location_id: 'santa-teresa' })),
  ventas_hist: () => [], product_map: () => [],
  ventas_metas: () => [{ key: 'all', value: { restaurante: { [mesActual]: 6_000_000 }, margen: { [mesActual]: 30 }, global: { promPax: 15000, bebPax: 1.2, ratioCB: 3.0, ticketItem: 7500, ventas: 800000 }, salMetas: {} } }],
  ventas_comps: () => [{ data: { id: 'c1', nombre: 'Competencia ficticia de postres', tipo: 'semanal', inicio: sumar(hoy, -5), fin: sumar(hoy, 2), premio: 'Premio ficticio', prods: [{ name: 'POSTRE FICTICIO 1', pts: 2 }, { name: 'POSTRE FICTICIO 2', pts: 1 }], parts: SALONEROS.map(s => s[1].toUpperCase()) }, created_at: '2026-12-01' }],
  pos_mesas_internas: () => [{ mesa: '99', local: 'santa-teresa', location_id: 'santa-teresa' }],
  pos_ndf_tickets: () => tickets.map(t => ({ ...t })),
  pos_ndf_cursor: () => [{ local: 'santa-teresa', last_poll_at: new Date(Date.now() - 40_000).toISOString(), last_error: null }],
  pos_ndf_open: () => ABIERTAS,
  tip_sessions: () => [],
}

function filtrar(filas: Fila[], q: URLSearchParams) {
  let out = filas
  for (const [k, v] of q.entries()) {
    if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)) continue
    const m = /^(eq|neq|gte|gt|lte|lt|in|is)\.(.*)$/s.exec(v)
    if (!m) continue
    const [, op, val] = m
    const cmp = (x: unknown) => (x === null || x === undefined ? null : String(x))
    out = out.filter(f => {
      if (!(k in f)) return true
      const x = cmp(f[k])
      if (op === 'eq') return x === val
      if (op === 'neq') return x !== val
      if (op === 'is') return val === 'null' ? x === null : x === val
      if (op === 'in') return val.replace(/^\(|\)$/g, '').split(',').map(s => s.replace(/^"|"$/g, '')).includes(x ?? '')
      if (x === null) return false
      const esFecha = /^\d{4}-\d\d-\d\dT/.test(x) && /^\d{4}-\d\d-\d\dT/.test(val)
      const a = esFecha ? new Date(x).getTime() : x, b = esFecha ? new Date(val).getTime() : val
      if (op === 'gte') return a >= b
      if (op === 'gt') return a > b
      if (op === 'lte') return a <= b
      if (op === 'lt') return a < b
      return true
    })
  }
  const off = Number(q.get('offset') ?? 0), lim = q.get('limit') ? Number(q.get('limit')) : 1000
  return out.slice(off, off + lim)
}
let enVuelo = 0
const contestar = async (entrada: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const u = new URL(entrada instanceof Request ? entrada.url : String(entrada))
  const json = (status: number, cuerpo: unknown) => new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } })
  const ruta = u.pathname.replace('/rest/v1/', '')
  if (ruta.startsWith('rpc/')) {
    const fn = ruta.slice(4)
    if (!Object.hasOwn(rpc, fn)) throw new Error(`Base ficticia: falta la función ${fn}`)
    const r = rpc[fn](JSON.parse(String(init?.body ?? '{}')) as Args)
    const falta = r as { status?: number; body?: unknown } | null
    return falta?.status ? json(falta.status, falta.body) : json(200, r)
  }
  if (!Object.hasOwn(tablas, ruta)) throw new Error(`Base ficticia: falta la tabla ${ruta}`)
  const filas = filtrar(tablas[ruta](), u.searchParams)
  const unica = (new Headers(init?.headers).get('accept') ?? '').includes('vnd.pgrst.object')
  return unica && filas.length === 0 ? json(406, { code: 'PGRST116', message: 'no rows', details: 'The result contains 0 rows' }) : json(200, unica ? filas[0] : filas)
}
return {
  fetch: async (entrada, init) => {
    enVuelo += 1
    try { return await contestar(entrada, init) } finally { enVuelo -= 1 }
  },
  enVuelo: () => enVuelo,
}
}
