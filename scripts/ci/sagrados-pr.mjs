// R-SAG (candado de los sagrados, decisión del dueño del 18-dic): un PR que toca un archivo sagrado (modifica, borra o
// renombra) o la tabla «Sagrados» de ESTADO.md FALLA, salvo que tenga la etiqueta `ok-dueno-sagrados`. La etiqueta la pone
// solo la sesión coordinadora después de la firma del dueño por chat (la guardia de scripts/hooks/ frena a subagentes y a
// SATORI_ENTORNO=staging-agentes).
//
// Por qué un archivo aparte y SIN imports propios (solo node:*): gate.sh corre ADEMÁS la versión de este archivo que está en la
// BASE del PR (`git show "$GATE_BASE":scripts/ci/sagrados-pr.mjs` a un temporal), para que un PR no apague su propio juez
// editándolo. Un archivo suelto se puede correr desde /tmp; uno que importa vecinos, no. guardas-pr.mjs lo importa para la
// versión del PR. Hueco que queda (un PR puede editar gate.sh o el workflow): docs/REGLAS-checks-protegidos.md.
//
// Uso: node scripts/ci/sagrados-pr.mjs   (GATE_ROOT = carpeta del repo; GATE_BASE = base; GATE_LABELS = etiquetas)
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

export const ETIQUETA_SAGRADOS = 'ok-dueno-sagrados'
/** Nombres de los sagrados (ESTADO, regla 8). posFiscal.ts (con computeTotals) hoy vive solo en staging: se cubre por nombre. */
export const NOMBRES_SAGRADOS = ['cashUtils.ts', 'tipCalculations.ts', 'cierrePozo.ts', 'posFiscal.ts']

/** ¿La ruta es un sagrado? Por nombre de archivo, en cualquier carpeta (un sagrado movido sigue siendo sagrado). */
export const esSagrado = ruta => !!ruta && NOMBRES_SAGRADOS.includes(String(ruta).split('/').pop() ?? '')

/** Bloque de la tabla «Sagrados» de ESTADO.md (desde «**Sagrados» hasta la primera línea en blanco después de la tabla). */
export function tablaSagrados(estado) {
  if (estado === null || estado === undefined) return null
  const i = estado.indexOf('**Sagrados')
  if (i < 0) return ''
  const inicioTabla = estado.indexOf('|', i)
  if (inicioTabla < 0) return estado.slice(i).trim()
  const fin = estado.indexOf('\n\n', inicioTabla)
  return estado.slice(i, fin < 0 ? undefined : fin).trim()
}

/** Líneas de `git diff --name-status -M` → [{estado, ruta, anterior?}]. */
export function parsearNameStatus(salida) {
  return salida.split('\n').filter(Boolean).map(l => {
    const [est, a, b] = l.split('\t')
    return /^[RC]/.test(est) ? { estado: est[0], ruta: b, anterior: a } : { estado: est[0], ruta: a }
  })
}

/**
 * @param {{ cambios: {estado: string, ruta: string, anterior?: string}[], etiquetas: string[], tablaBase: string | null, tablaPR: string | null }} p
 * @returns {string[]} problemas (vacío = ok)
 */
export function evaluarSagrados({ cambios, etiquetas, tablaBase, tablaPR }) {
  if (etiquetas.includes(ETIQUETA_SAGRADOS)) return []
  const problemas = []
  const tocados = cambios.filter(c => esSagrado(c.ruta) || esSagrado(c.anterior))
  if (tocados.length) {
    const que = { A: 'agrega', M: 'modifica', D: 'borra', R: 'renombra', C: 'copia', T: 'cambia el tipo de' }
    const lista = tocados.map(c => `${que[c.estado] ?? 'cambia'} ${c.estado === 'R' ? `${c.anterior} → ${c.ruta}` : c.ruta}`).join('; ')
    problemas.push(
      `R-SAG: el PR toca un archivo sagrado (${lista}). Los sagrados (ESTADO, regla 8) no cambian sin la firma del dueño. ` +
      `Cómo arreglarlo: restaurá el archivo (git checkout origin/main -- <ruta>). Si el dueño firmó el cambio por chat sobre el SHA, ` +
      `la sesión coordinadora pone la etiqueta «${ETIQUETA_SAGRADOS}» al PR (y el Gate vuelve a correr).`)
  }
  if (tablaBase !== null && tablaPR !== null && tablaBase !== tablaPR) {
    problemas.push(
      `R-SAG: el PR cambia la tabla «Sagrados» de ESTADO.md (los hashes contra los que scripts/ci/sagrados.test.ts juzga). ` +
      `Cambiar el sagrado y su hash a la vez dejaría el test en verde sin firma. Cómo arreglarlo: dejá la tabla como en la base; ` +
      `si el dueño firmó el cambio, la sesión coordinadora pone la etiqueta «${ETIQUETA_SAGRADOS}».`)
  }
  return problemas
}

function git(args, cwd) { return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }) }
function leerEnRef(cwd, ref, ruta) {
  try { return git(['show', `${ref}:${ruta}`], cwd) } catch { return null }
}

/** Corre R-SAG contra la base. @returns {{ codigo: number, lineas: string[] }} */
export function correrSagrados(env = process.env, origen = 'R-SAG') {
  const cwd = env.GATE_ROOT || process.cwd()
  let base = env.GATE_BASE || ''
  if (!base) { try { base = git(['merge-base', 'origin/main', 'HEAD'], cwd).trim() } catch { base = '' } }
  if (!base) {
    if (env.GITHUB_ACTIONS === 'true' && env.GITHUB_EVENT_NAME === 'pull_request') {
      return { codigo: 1, lineas: [`::error title=Guarda del PR::${origen}: FALLA, en el CI de un PR no se pudo calcular la base.`] }
    }
    return { codigo: 0, lineas: [`${origen}: AVISO sin base (push a main o sin origin/main): se salta.`] }
  }
  const cambios = parsearNameStatus(git(['diff', '--name-status', '-M', `${base}...HEAD`], cwd))
  const etiquetas = (env.GATE_LABELS ?? '').split(/[,\n]/).map(s => s.trim()).filter(Boolean)
  // La tabla del PR es la de HEAD (lo que se commiteó), no la del árbol de trabajo.
  const tablaBase = tablaSagrados(leerEnRef(cwd, base, 'ESTADO.md'))
  const tablaPR = tablaSagrados(leerEnRef(cwd, 'HEAD', 'ESTADO.md'))
  const problemas = evaluarSagrados({ cambios, etiquetas, tablaBase, tablaPR })
  if (problemas.length) return { codigo: 1, lineas: problemas.map(p => `::error title=Guarda del PR::${p}`) }
  const con = etiquetas.includes(ETIQUETA_SAGRADOS) ? ` (etiqueta ${ETIQUETA_SAGRADOS})` : ''
  return { codigo: 0, lineas: [`${origen}: sagrados ok contra ${base.slice(0, 8)}${con}.`] }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const r = correrSagrados(process.env, process.env.SAGRADOS_ORIGEN || 'R-SAG')
  for (const l of r.lineas) console.log(l)
  process.exit(r.codigo)
}
