// Proveedores PR 3 (SPEC-modulo-proveedores §4.3): lógica pura del alta compartida. La pantalla es
// `src/shared/AltaProveedor.tsx`; la base (mig 245, `proveedor_buscar` y `proveedor_alta`) valida rol e identidad.

/** Motivos de «No emite factura electrónica» (lista fija, spec §4.3). «Otro» pide una nota. */
export const MOTIVOS_SIN_FE = ['Feria o productor sin factura', 'Recibo a mano', 'Del exterior', 'Otro'] as const
export type MotivoSinFe = typeof MOTIVOS_SIN_FE[number]

/** El motivo que se guarda: el de la lista, o «Otro: <nota>». null si falta la nota de «Otro». */
export function motivoSinFe(motivo: MotivoSinFe | '', nota: string): string | null {
  if (!motivo) return null
  if (motivo !== 'Otro') return motivo
  const n = nota.trim()
  return n.length >= 3 ? `Otro: ${n}` : null
}

/** Solo letras y números, en mayúsculas (igual que `_cedula_norm` de la 231). Vacío → ''. */
export const cedulaNorm = (s: string | null | undefined): string => String(s ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase()

/** Los proveedores activos con esa cédula (la compara normalizada; sin cédula, ninguno). Solo lectura: Caja la usa para sugerir. */
export function proveedoresActivosDeCedula<P extends { is_active: boolean; cedula?: string | null }>(lista: readonly P[], cedula: string | null | undefined): P[] {
  const c = cedulaNorm(cedula)
  return c ? lista.filter(p => p.is_active && cedulaNorm(p.cedula) === c) : []
}

/** ¿Lo escrito es una cédula (solo dígitos, espacios, puntos o guiones)? */
export const pareceCedula = (s: string): boolean => /^[0-9 .-]+$/.test(s.trim()) && /\d/.test(s)

/** ¿Cédula completa que acepta la base (9 a 20 letras o números)? */
export const cedulaCompleta = (s: string): boolean => /^[0-9A-Z]{9,20}$/.test(cedulaNorm(s))

/**
 * Cédula del emisor que trae la foto, para precargar el alta: la de la clave FE leída (posiciones 10–21, sin los ceros
 * de relleno) si la clave tiene 50 dígitos y empieza con 506; si no, la cédula que leyó la IA. La base la corrige con la
 * FE recibida cuando la foto ya es un documento (`p_documento_id`): esto es solo la precarga.
 */
export function cedulaDeFoto(ex: { clave_fe?: string | null; proveedor_cedula?: string | null } | null | undefined): string {
  const dig = String(ex?.clave_fe ?? '').replace(/\D/g, '')
  if (dig.length === 50 && dig.startsWith('506')) {
    const emisor = dig.slice(9, 21).replace(/^0+/, '')
    if (emisor.length >= 9) return emisor
  }
  const leida = cedulaNorm(ex?.proveedor_cedula)
  return leida.length >= 9 ? leida : ''
}

/** Una fila de `proveedor_buscar` (mig 245). */
export interface ResultadoBusqueda {
  tipo: 'proveedor' | 'emisor' | 'hacienda'
  supplier_id?: string
  nombre: string
  razon_social?: string | null
  cedula?: string | null
  cedula_tipo?: string | null
  activo?: boolean
  emite_fe?: string | null
  fusionado_en?: string | null
  categoria?: string | null
  n_fe?: number
  ultima?: string | null
}

/** Lo que devuelve `proveedor_alta` (mig 245). */
export interface ResultadoAlta {
  accion: 'creado' | 'existente' | 'ya_existe_desactivado'
  supplier_id: string
  nombre: string
  cedula?: string | null
  emite_fe?: string | null
  sin_fe_por_confirmar?: boolean
  cedula_corregida_por_fe?: boolean
  posibles_duplicados?: string[]
}

/**
 * Paso «En Hacienda» (Proveedores PR 2): la Edge `proveedor-consulta-cedula` y las filas `hacienda` de la caché.
 * Queda en false hasta que la Edge esté en prod (entra por merge con firma). Cómo se prende: un PR de una línea que lo
 * pasa a true, DESPUÉS de verificar en prod que la función responde (versión, verify_jwt = true y una consulta real
 * desde la app con una cédula de prueba), con la validación física del dueño. Con false, la pantalla es la del PR 3.
 */
export const HACIENDA_ACTIVO = false

/** Cédula que se le puede pedir a Hacienda: solo dígitos, de 9 a 12 (la Edge rechaza lo demás sin consultar). */
export const cedulaParaHacienda = (s: string): boolean => /^[0-9]{9,12}$/.test(cedulaNorm(s)) && pareceCedula(s)

/** Respuesta de la Edge `proveedor-consulta-cedula`. `regimen` e `inscripcion` llegan solo a owner y contador. */
export interface ConsultaCedula {
  estado: 'ok' | 'no_existe' | 'sin_dato' | 'limite' | 'propia'
  fuente?: 'proveedor' | 'fe' | 'cache' | 'hacienda' | null
  cedula?: string
  nombre?: string | null
  tipo?: string | null
  regimen?: string | null
  inscripcion?: 'inscrito' | 'no_inscrito' | null
}

/** Agrupa la búsqueda en el orden de la spec: ya es proveedor · facturas recibidas · Hacienda · desactivados. */
export function agruparBusqueda(filas: ResultadoBusqueda[], haciendaActivo: boolean = HACIENDA_ACTIVO) {
  return {
    proveedores: filas.filter(f => f.tipo === 'proveedor' && f.activo !== false),
    emisores: filas.filter(f => f.tipo === 'emisor'),
    hacienda: haciendaActivo ? filas.filter(f => f.tipo === 'hacienda') : [],
    // un proveedor unido (fusionado_en) no se ofrece: el alta por cédula lleva al que quedó
    desactivados: filas.filter(f => f.tipo === 'proveedor' && f.activo === false && !f.fusionado_en),
  }
}

/** Texto corto de la cédula para la pantalla (sin formato: como viene). */
export const textoCedula = (c: string | null | undefined): string => (c ? String(c) : 'sin cédula')

/** «15 facturas desde noviembre»: conteo de FE recibidas para el emisor. */
export function textoFacturas(n: number | undefined, ultima?: string | null): string {
  const k = Number(n ?? 0)
  if (!k) return 'sin facturas recibidas'
  const base = `${k} factura${k === 1 ? '' : 's'} recibida${k === 1 ? '' : 's'}`
  return ultima ? `${base} · última ${String(ultima).slice(0, 10)}` : base
}

/** Roles que ven el aviso «queda por confirmar» al marcar «No emite FE» (D-1: cajero y encargado). */
export const sinFeQuedaPorConfirmar = (rol: string | null | undefined): boolean => rol !== 'owner' && rol !== 'contador'
