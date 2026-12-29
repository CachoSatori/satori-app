// «Pendientes» de Compras (28-dic): una lista por persona. Acá está lo puro: qué renglones hay, de quién es cada uno y qué dice el número
// de arriba. NINGUNA cuenta nace acá: cada cantidad es el largo de una lista que ya usaban «Líneas y costos», «Cruce de compras» o el Inicio.
//
// Regla de la pantalla: ningún cero que mienta. Un renglón que no se pudo leer dice «sin comprobar», no suma y no deja decir «Estás al día».
import type { ComprobanteCruce, ProveedorSinPapel, RecepcionCruce } from './cruce'
import type { Cola } from './costos'
import { fotosDeCostos } from './porFactura'

export type Cargo = 'owner' | 'manager' | 'contador'
export const CARGO_TEXTO: Record<Cargo, string> = { owner: 'Dueño', manager: 'Encargado', contador: 'Contador' }
export type IdRenglon = 'pedidos' | 'sin-foto' | 'conteo' | 'lineas' | 'dos-fotos' | 'pedir-fe' | 'precios' | 'contenido'

/** `apagado`: el rol no recibe ese aviso (lo decide el dueño): no es un cero ni una falla. */
export type EstadoRenglon = 'leyendo' | 'listo' | 'sin-comprobar' | 'apagado'
export interface Renglon { id: IdRenglon; cargo: Cargo; titulo: string; estado: EstadoRenglon; cosas: number; detalle: string }

/** Quién hace qué (dueño, 28-dic) y en qué orden sale. «Completar cuánto trae…» no estaba en el reparto: va con las líneas, al contador. */
export const RENGLONES: readonly { id: IdRenglon; cargo: Cargo; titulo: string }[] = [
  { id: 'pedidos', cargo: 'manager', titulo: 'Hacer los pedidos del día' },
  { id: 'sin-foto', cargo: 'manager', titulo: 'Resolver las facturas sin foto ni pago' },
  { id: 'conteo', cargo: 'manager', titulo: 'Que los jefes cierren el conteo' },
  { id: 'lineas', cargo: 'contador', titulo: 'Ordenar las líneas nuevas' },
  { id: 'dos-fotos', cargo: 'contador', titulo: 'Confirmar las facturas con dos fotos posibles' },
  { id: 'pedir-fe', cargo: 'contador', titulo: 'Pedir las facturas electrónicas que faltan' },
  { id: 'precios', cargo: 'contador', titulo: 'Mirar los cambios de precio' },
  { id: 'contenido', cargo: 'contador', titulo: 'Completar cuánto trae cada producto' },
]

/** Lo leído de cada renglón. `falla`: por qué no se puede creer el número; null = se leyó. */
export interface Leido { listo: boolean; falla: string | null; apagado?: string; partes: readonly Parte[]; nada?: string }
export interface Parte { n: number; uno: string; varios: string }
const parte = (n: number, uno: string, varios: string): Parte => ({ n, uno, varios })
export const contar = (p: Parte) => `${p.n} ${p.n === 1 ? p.uno : p.varios}`

export const partesLineas = (cola: Cola | null): Parte[] => [
  parte(cola?.grupos.length ?? 0, 'línea nueva', 'líneas nuevas'),
  parte(cola?.a_confirmar.length ?? 0, 'compra a confirmar', 'compras a confirmar'),
  parte(cola ? fotosDeCostos(cola.fotos, cola.hoy).recientes.length : 0, 'línea de foto', 'líneas de foto'),
]
export const partesDosFotos = (facturas: readonly ComprobanteCruce[], serviciosPorConfirmar: number, pagosParecidos: number): Parte[] => [
  parte(facturas.filter(c => c.estado === 'para_revisar' || c.estado === 'exacta_por_confirmar').length, 'factura', 'facturas'),
  parte(serviciosPorConfirmar, 'proveedor de servicios', 'proveedores de servicios'),
  parte(pagosParecidos, 'pago parecido', 'pagos parecidos'),
]
/** Las de proveedores que se pagan sin factura física (308) cuentan una vez por proveedor, y solo si alguna pasó su plazo. */
export const partesSinFoto = (faltan: readonly ComprobanteCruce[], sinPapel: readonly ProveedorSinPapel[]): Parte[] => [
  parte(faltan.length, 'factura', 'facturas'),
  parte(sinPapel.filter(p => p.vencidas > 0).length, 'proveedor sin factura física, con pagos por unir', 'proveedores sin factura física, con pagos por unir'),
]
export const partesPedirFe = (faltaFe: readonly RecepcionCruce[]): Parte[] => [parte(faltaFe.length, 'compra con foto y sin factura', 'compras con foto y sin factura')]
export const partesPrecios = (n: number): Parte[] => [parte(n, 'cambio', 'cambios')]
export const partesContenido = (n: number): Parte[] => [parte(n, 'producto', 'productos')]
export const partesPedidos = (faltan: number, copiados: number): Parte[] => [
  parte(faltan, 'proveedor por pedir', 'proveedores por pedir'), parte(copiados, 'copiado sin confirmar', 'copiados sin confirmar'),
]
export const partesConteo = (sinCerrar: number, correos: number): Parte[] => [
  parte(sinCerrar, 'área sin cerrar', 'áreas sin cerrar'), parte(correos, 'correo sin salir', 'correos sin salir'),
]

/** Un renglón con lo que se leyó. Lo usan «Pendientes» y la fila del Inicio: la misma regla del «sin comprobar» en las dos. */
export function armarRenglon<Id extends string>(r: { id: Id; cargo: Cargo; titulo: string }, l: Leido): Omit<Renglon, 'id'> & { id: Id } {
  if (!l.listo) return { ...r, estado: 'leyendo', cosas: 0, detalle: 'Leyendo…' }
  if (l.falla !== null) return { ...r, estado: 'sin-comprobar', cosas: 0, detalle: l.falla }
  if (l.apagado) return { ...r, estado: 'apagado', cosas: 0, detalle: l.apagado }
  const con = l.partes.filter(p => p.n > 0)
  return { ...r, estado: 'listo', cosas: con.reduce((s, p) => s + p.n, 0), detalle: con.length ? con.map(contar).join(' · ') : l.nada ?? 'Nada pendiente' }
}
export function armarRenglones(leidos: Readonly<Record<IdRenglon, Leido>>): Renglon[] {
  return RENGLONES.map(r => armarRenglon(r, leidos[r.id]))
}

export const suyos = (rs: readonly Renglon[], rol: string) => rs.filter(r => r.cargo === rol)
export const deOtros = (rs: readonly Renglon[], rol: string) => rs.filter(r => r.cargo !== rol)

const cuantas = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`
/** «17 cosas · 3 temas · 1 sin comprobar»: la suma de esos renglones, ni una más. Vacío si no hay nada que decir. */
export function textoSuma(rs: readonly Pick<Renglon, 'cosas' | 'estado'>[]): string {
  const cosas = rs.reduce((s, r) => s + r.cosas, 0)
  const sin = rs.filter(r => r.estado === 'sin-comprobar').length
  return [cosas > 0 ? `${cuantas(cosas, 'cosa', 'cosas')} · ${cuantas(rs.filter(r => r.cosas > 0).length, 'tema', 'temas')}` : '',
    sin > 0 ? `${sin} sin comprobar` : ''].filter(Boolean).join(' · ')
}

/** `no-la-ve`: la base solo se la muestra al dueño y al contador (199). El encargado no puede saber si están entrando: no se le dice «al día». */
export type Ingesta = 'leyendo' | 'al-dia' | 'atrasada' | 'fallo' | 'no-la-ve'
export type Tono = 'musgo' | 'laca' | undefined

/** La frase de arriba. «Estás al día» pide TODO leído, también lo de otros, y que las facturas estén entrando. */
export function fraseArriba(rs: readonly Renglon[], rol: string, ingesta: Ingesta): { texto: string; tono: Tono } {
  const propios = suyos(rs, rol)
  if (propios.some(r => r.estado === 'leyendo')) return { texto: 'Leyendo…', tono: undefined }
  if (propios.some(r => r.cosas > 0)) return { texto: textoSuma(propios), tono: undefined }
  if (rs.some(r => r.estado === 'sin-comprobar') || ingesta === 'fallo') return { texto: 'No se pudo comprobar todo', tono: 'laca' }
  if (rs.some(r => r.estado === 'leyendo') || ingesta === 'leyendo') return { texto: 'Leyendo…', tono: undefined }
  if (propios.length === 0) return { texto: 'Nada a tu cargo en esta lista', tono: undefined }
  if (ingesta === 'atrasada' || ingesta === 'no-la-ve') return { texto: 'Sin pendientes de lo que ya llegó', tono: undefined }
  return { texto: 'Estás al día', tono: 'musgo' }
}
