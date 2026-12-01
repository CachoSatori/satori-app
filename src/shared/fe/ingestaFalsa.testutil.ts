// Base y Storage FALSOS en memoria para probar `procesarSobre` (la base real se prueba en scripts/sql/199_pruebas.sql y
// 201_pruebas.sql). Se comporta como la 201: la ruta termina en el sha; mismo sha = duplicado; otro sha = «revisar».
import { createHash } from 'node:crypto'
import type { DepsIngesta, ErrorRpc } from './ingestaFe'

export function baseFalsa(o: { fallaRpc?: string; errorDato?: string; fallaStorage?: boolean } = {}) {
  const comprobantes = new Map<string, Record<string, unknown>>()
  const versiones = new Map<string, Map<string, string>>()
  const respuestas = new Map<string, unknown>()
  const objetos = new Map<string, string>()
  const bitacora: { resultado: string; clave: string | null; motivo: string | null }[] = []
  const latidos: string[] = []
  const deps: DepsIngesta = {
    sha256: async t => createHash('sha256').update(t, 'utf8').digest('hex'),
    subirXml: async (ruta, xml) => {
      if (o.fallaStorage) throw new Error('storage caído')
      if (objetos.has(ruta)) return 'ya_existe'
      objetos.set(ruta, xml)
      return 'ok'
    },
    rpc: async (fn, args) => {
      if (o.fallaRpc === fn) return { data: null, error: { message: 'conexión perdida' } as ErrorRpc }
      if (o.errorDato === fn) return { data: null, error: { code: '22P02', message: 'dato' } }
      if (fn === 'fe_latido') { latidos.push(String(args.p_fuente)); return { data: null, error: null } }
      if (fn === 'fe_bitacora_anotar') {
        bitacora.push({ resultado: String(args.p_resultado), clave: (args.p_clave as string) ?? null, motivo: (args.p_motivo as string) ?? null })
        return { data: null, error: null }
      }
      const p = args.p as Record<string, unknown>
      if (fn === 'fe_respuesta_registrar') {
        const r = p.respuesta as { clave: string }
        const nuevo = !respuestas.has(r.clave)
        if (nuevo) respuestas.set(r.clave, r)
        return { data: { resultado: nuevo ? 'nuevo' : 'duplicado' }, error: null }
      }
      if (fn === 'fe_ingestar') {
        // como la 201: la ruta tiene que terminar en el sha; mismo sha = duplicado; otro sha = versión nueva y «revisar»
        if (!String(p.xml_path).endsWith(`/${String(p.xml_sha256)}.xml`)) return { data: null, error: { code: 'P0001', message: 'ruta sin sha' } }
        const c = p.comprobante as { clave: string }
        const vs = versiones.get(c.clave)
        if (vs) {
          if (vs.has(String(p.xml_sha256))) return { data: { resultado: 'duplicado' }, error: null }
          vs.set(String(p.xml_sha256), String(p.xml_path))
          return { data: { resultado: 'revisar', versiones: vs.size }, error: null }
        }
        versiones.set(c.clave, new Map([[String(p.xml_sha256), String(p.xml_path)]]))
        comprobantes.set(c.clave, p)
        return { data: { resultado: p.estado === 'ok' ? 'nuevo' : 'revisar' }, error: null }
      }
      throw new Error(`rpc inesperada ${fn}`)
    },
  }
  return { deps, comprobantes, versiones, respuestas, objetos, bitacora, latidos }
}
