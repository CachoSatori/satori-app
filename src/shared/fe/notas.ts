/**
 * Mig 212 (SPEC-212-nc-por-referencia) — notas de crédito y débito por referencia, del lado de la app. Lógica PURA.
 *
 *  · `refEfecto`: gemela de `fe_ref_efecto` (SQL). Tabla oficial de la nota 9 de Hacienda por versión del XML → clase
 *    del código. La misma tabla de casos (refEfecto.casos.json) la corren vitest y la batería SQL: si difieren, falla.
 *  · Textos (voseo) de vínculo y efecto, el resumen de las notas de una factura y el texto de una nota.
 * El efecto lo decide la base (`_fe_notas`: el monto manda y el código afina); acá solo se muestra. Nada mueve plata.
 */
import type { ComprobanteCruce, Conciliacion, NotaUnida } from './cruce'
import { monto } from './cruce'
import type { AvisoNotas } from '../api/feCruce'

export type ClaseCodigo = 'anula' | 'devolucion' | 'ajuste_precio' | 'sustituye' | 'sin_efecto' | 'debito' | 'por_decidir'
export type EfectoNota = 'anula' | 'devolucion' | 'ajuste_precio' | 'por_decidir' | 'sustituye' | 'sin_efecto' | 'debito' | 'excede'
export type VinculoNota = 'unida' | 'espera_factura' | 'sin_factura' | 'historica' | 'otro_emisor' | 'otra_moneda' | 'otro_local'
  | 'varias_facturas' | 'sin_referencia' | 'no_cuenta'

const V44: Record<string, ClaseCodigo> = {
  '01': 'anula', '13': 'anula', '06': 'devolucion',
  '02': 'ajuste_precio', '09': 'ajuste_precio', '12': 'ajuste_precio', '14': 'ajuste_precio',
  '05': 'sustituye', '07': 'sustituye', '15': 'sustituye', '16': 'sustituye',
  '08': 'sin_efecto', '11': 'sin_efecto', '17': 'sin_efecto', '10': 'debito',
}
const V43: Record<string, ClaseCodigo> = { '01': 'anula', '02': 'sin_efecto', '03': 'ajuste_precio', '05': 'sustituye' }

/** Clase del código de referencia según la versión del XML (sin versión = 4.4). Lo desconocido → «por decidir». */
export function refEfecto(version: string | null | undefined, codigo: string | null | undefined): ClaseCodigo {
  const c = (codigo ?? '').trim()
  const tabla = (version ?? '').trim() === '4.3' ? V43 : V44
  return Object.prototype.hasOwnProperty.call(tabla, c) ? tabla[c] : 'por_decidir'
}

export const EFECTO_TEXTO: Record<EfectoNota, string> = {
  anula: 'anula la factura',
  devolucion: 'devolución',
  ajuste_precio: 'cambio de precio',
  por_decidir: 'falta decidir qué corrige',
  sustituye: '¿reemplaza a otra factura?',
  sin_efecto: 'informativa',
  debito: 'nota de débito',
  excede: 'las notas suman más que la factura',
}

/** Lo que una persona puede elegir en «¿Qué corrige?» (owner y contador). */
export const EFECTOS_A_MANO: { valor: 'devolucion' | 'ajuste_precio' | 'anula' | 'sin_efecto'; texto: string }[] = [
  { valor: 'devolucion', texto: 'Devolvieron mercadería' },
  { valor: 'ajuste_precio', texto: 'Solo cambió el precio' },
  { valor: 'anula', texto: 'Anula la factura' },
  { valor: 'sin_efecto', texto: 'No cambia nada (informativa)' },
]

const esEfecto = (v: unknown): v is EfectoNota => typeof v === 'string' && v in EFECTO_TEXTO
export const efectoDe = (v: unknown): EfectoNota | null => (esEfecto(v) ? v : null)

const finClave = (c: string | null | undefined) => (c ? `…${c.slice(-4)}` : '')

/** «Tiene 1 nota de crédito: devolución · ₡10.000 · Total a pagar ₡20.000» (null si no tiene notas). */
export function resumenNotasFactura(c: Pick<ComprobanteCruce, 'notas' | 'esperado' | 'moneda'>): string | null {
  const nc = c.notas.filter(n => n.tipo === 'nota_credito')
  const nd = c.notas.filter(n => n.tipo === 'nota_debito')
  if (!nc.length && !nd.length) return null
  const partes: string[] = []
  const una = (ns: NotaUnida[], sing: string, plur: string) => {
    if (!ns.length) return
    const efectos = [...new Set(ns.map(n => n.efecto).filter((e): e is EfectoNota => e !== null && e !== 'debito'))]
    const suma = ns.reduce((s, n) => s + (n.total ?? 0), 0)
    partes.push(`Tiene ${ns.length} ${ns.length === 1 ? sing : plur}${efectos.length ? `: ${efectos.map(e => EFECTO_TEXTO[e]).join(', ')}` : ''} · ${monto(suma, c.moneda)}`)
  }
  una(nc, 'nota de crédito', 'notas de crédito')
  una(nd, 'nota de débito', 'notas de débito')
  return `${partes.join(' · ')} · Total a pagar ${monto(c.esperado, c.moneda)}`
}

/** «Corrige la factura …0001 de Proveedor A: devolución» para una nota del cruce (null si no apunta a ninguna). */
export function textoNota(c: Pick<ComprobanteCruce, 'factura_ref' | 'nc_efecto' | 'nc_vinculo' | 'nc_origen'>): string | null {
  const f = c.factura_ref
  if (!f) return null
  const de = f.emisor_nombre ? ` de ${f.emisor_nombre}` : ''
  const cual = `la factura ${finClave(f.clave_fin)}${de}`
  if (c.nc_vinculo === 'otro_emisor' || c.nc_vinculo === 'otra_moneda' || c.nc_vinculo === 'otro_local') return `Apunta a ${cual}, pero no se une sola`
  const efecto = c.nc_efecto ? `: ${EFECTO_TEXTO[c.nc_efecto]}` : ''
  return `Corrige ${cual}${efecto}${c.nc_origen === 'manual' ? ' (a mano)' : ''}`
}

/** ¿La nota pide que alguien decida? (filtro «Notas por resolver»). */
export function notaPorResolver(c: Pick<ComprobanteCruce, 'tipo' | 'estado' | 'nc_vinculo'>): boolean {
  if (c.tipo !== 'nota_credito' && c.tipo !== 'nota_debito') return false
  return c.estado === 'para_revisar' || c.estado === 'nota_sin_factura'
}

/** Quién decide una nota a mano (D8): owner y contador. El manager la ve. */
export const DECIDEN_NOTAS = ['owner', 'contador']
/** Quién ve lo de «Saldos a favor» (decisión del dueño, 1-dic): owner y contador; el manager no. Desde el 6-dic (hallazgo
 * 372) la tarjeta de la 216 se retiró; desde el PR 2 de la cuenta corriente, en su lugar va «Proveedores que nos deben»
 * (misma lista de roles que `VEN_CUENTA_CORRIENTE`, spec §2.4). */
export const VEN_SALDOS = ['owner', 'contador']

const FACTURAS = ['factura', 'tiquete', 'factura_compra']
/** «¿De qué factura es esta nota?»: facturas del mismo emisor y moneda, la más nueva primero. */
export function facturasParaNota(n: Pick<ComprobanteCruce, 'emisor_cedula' | 'moneda'>, c: Conciliacion): ComprobanteCruce[] {
  return c.comprobantes.filter(f => FACTURAS.includes(f.tipo) && f.emisor_cedula === n.emisor_cedula && f.moneda === n.moneda)
    .sort((a, b) => (b.fecha_emision ?? '').localeCompare(a.fecha_emision ?? '') || a.id.localeCompare(b.id))
}

/** D10: el aviso de la Bandeja (cajero incluido). null si la factura no tiene notas. */
export function textoAvisoNotas(a: AvisoNotas | null): string | null {
  if (!a || (a.notas_credito + a.notas_debito) === 0) return null
  const que = a.notas_credito > 0
    ? (a.notas_credito === 1 ? 'una nota de crédito' : `${a.notas_credito} notas de crédito`)
    : (a.notas_debito === 1 ? 'una nota de débito' : `${a.notas_debito} notas de débito`)
  return `Esta factura tiene ${que}${a.anulada ? ' que la anula' : ''}. Total a pagar: ${monto(a.esperado, a.moneda)}`
}
