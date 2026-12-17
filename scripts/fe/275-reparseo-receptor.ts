// 275 · Reparseo del NOMBRE DEL RECEPTOR de las FE ya guardadas (las que entraron con la Edge anterior a la 275).
// Se corre en PROD SOLO con la firma del dueño, DESPUÉS de aplicar la 275. No toca plata ni clasifica nada por sí mismo:
// llama a public.fe_receptor_completar (solo service_role), que llena receptor_nombre SOLO si está vacío y SOLO con el
// XML de ese sha. Las FE emitidas antes de la regla (casi todas) quedan «antes_de_la_regla»: no generan pendiente ni se
// clasifican (lo garantiza la 275, no este script).
//
//   SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… CONFIRMO_REF=<ref del proyecto> \
//     node --experimental-strip-types scripts/fe/275-reparseo-receptor.ts [--desde 2026-11-01] [--aplicar]
//
// Sin --aplicar solo cuenta (por cuenta del receptor) y no escribe nada. El secreto NUNCA va al repo ni a un chat: se
// carga en la terminal del dueño. Salida sin nombres ni montos: solo cantidades por cuenta.
import { parsearFe } from '../../src/shared/fe/parseFe.ts'
import { cuentaDeReceptor } from '../../src/shared/fe/cuentaReceptor.ts'

export interface FilaFe { clave: string; xml_path: string; xml_sha256: string }
export interface DepsReparseo {
  pagina(desde: string, despuesDe: string | null, n: number): Promise<FilaFe[]>
  bajarXml(ruta: string): Promise<string>
  completar(clave: string, sha: string, nombre: string): Promise<string>
}
export interface Resumen { leidas: number; completadas: number; sin_nombre: number; ilegibles: number; sin_cambio: number; porCuenta: Record<string, number> }

/** Recorre las FE sin nombre del receptor y (con aplicar) lo completa. Pura respecto de sus dependencias. */
export async function reparsear(deps: DepsReparseo, desde: string, aplicar: boolean, tam = 200): Promise<Resumen> {
  const r: Resumen = { leidas: 0, completadas: 0, sin_nombre: 0, ilegibles: 0, sin_cambio: 0, porCuenta: {} }
  let ultima: string | null = null
  for (;;) {
    const filas = await deps.pagina(desde, ultima, tam)
    if (filas.length === 0) break
    for (const f of filas) {
      r.leidas++
      const p = parsearFe(await deps.bajarXml(f.xml_path))
      if (p.clase !== 'comprobante') { r.ilegibles++; continue }
      const nombre = p.comprobante.receptor_nombre
      if (!nombre) { r.sin_nombre++; continue }
      const cta = cuentaDeReceptor(nombre) ?? '(sin cuenta)'
      r.porCuenta[cta] = (r.porCuenta[cta] ?? 0) + 1
      if (!aplicar) continue
      const res = await deps.completar(f.clave, f.xml_sha256, nombre)
      if (res === 'completado') r.completadas++
      else r.sin_cambio++
    }
    ultima = filas[filas.length - 1].clave
    if (filas.length < tam) break
  }
  return r
}

async function main(): Promise<void> {
  const url = process.env.SUPABASE_URL ?? ''
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  const ref = process.env.CONFIRMO_REF ?? ''
  if (!url || !key || !ref || !url.includes(ref)) {
    console.error('Faltan SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / CONFIRMO_REF (el ref tiene que estar en la URL).')
    process.exit(2)
  }
  const args = process.argv.slice(2)
  const aplicar = args.includes('--aplicar')
  const i = args.indexOf('--desde')
  const desde = i >= 0 ? args[i + 1] : '2026-11-01'
  const { createClient } = await import('@supabase/supabase-js')
  const sb = createClient(url, key, { auth: { persistSession: false } })
  const deps: DepsReparseo = {
    async pagina(d, despuesDe, n) {
      let q = sb.from('fe_comprobantes').select('clave, xml_path, xml_sha256').is('receptor_nombre', null)
        .gte('fecha_emision', d).not('xml_path', 'is', null).order('clave').limit(n)
      if (despuesDe) q = q.gt('clave', despuesDe)
      const { data, error } = await q
      if (error) throw new Error(`lectura: ${error.message}`)
      return (data ?? []) as FilaFe[]
    },
    async bajarXml(ruta) {
      const { data, error } = await sb.storage.from('fe-xml').download(ruta)
      if (error || !data) throw new Error(`Storage: ${error?.message ?? 'sin datos'}`)
      return await data.text()
    },
    async completar(clave, sha, nombre) {
      const { data, error } = await sb.rpc('fe_receptor_completar', { p_clave: clave, p_sha: sha, p_nombre: nombre })
      if (error) throw new Error(`fe_receptor_completar: ${error.message}`)
      return String(data)
    },
  }
  const r = await reparsear(deps, desde, aplicar)
  console.log(JSON.stringify({ modo: aplicar ? 'aplicar' : 'solo contar', desde, ...r }, null, 2))
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').slice(-1)[0])) {
  main().catch(e => { console.error(e instanceof Error ? e.message : String(e)); process.exit(1) })
}
