// (mig 275) Cuenta del receptor: un proveedor puede facturar a la MISMA cédula con varias «cuentas» que solo se distinguen
// por el nombre del receptor en el XML, p. ej. «SOCIEDAD FICTICIA ( CUENTA A )». La cuenta es el texto de los ÚLTIMOS
// paréntesis, en mayúsculas y con los espacios juntados. Es el espejo EXACTO de public._fe_receptor_cuenta (275): si
// cambia una, cambia la otra (lo cuida cuentaReceptor.test.ts con los mismos casos que la batería SQL).
// El código de cliente que el proveedor imprime en el PDF NO viene en el XML: por eso la regla es por este texto.

export type DestinoCuenta = 'pendiente' | 'otra_empresa' | 'normal'

export const DESTINOS: readonly DestinoCuenta[] = ['pendiente', 'otra_empresa', 'normal']

export const TEXTO_DESTINO: Record<DestinoCuenta, string> = {
  pendiente: 'Genera su pendiente en Caja',
  otra_empresa: 'Otra empresa (fuera del P&L)',
  normal: 'Normal (nada automático)',
}

/** Igual que el check de proveedor_fe_cuenta_regla.cuenta. */
export const CUENTA_VALIDA = /^[A-Z0-9ÁÉÍÓÚÑÜ][A-Z0-9ÁÉÍÓÚÑÜ ._&/-]{0,39}$/

/** Normaliza lo que escribe el dueño (como proveedor_fe_cuenta_regla_guardar). */
export function normalizarCuenta(s: string | null | undefined): string {
  return (s ?? '').replace(/\s+/g, ' ').trim().toUpperCase()
}

/** La cuenta del nombre del receptor; null si no hay paréntesis o están vacíos. */
export function cuentaDeReceptor(nombre: string | null | undefined): string | null {
  if (!nombre) return null
  const m = /.*\(([^()]*)\)/s.exec(nombre)
  if (!m) return null
  const c = normalizarCuenta(m[1])
  return c === '' ? null : c
}
