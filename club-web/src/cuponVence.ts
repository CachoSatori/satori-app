const diaCR = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' })   // YYYY-MM-DD
const numDia = (d: Date) => Date.parse(`${diaCR.format(d)}T00:00:00Z`) / 86_400_000

/** Días de calendario de Costa Rica que faltan para el día en que vence el cupón (0 = vence hoy). */
export const diasParaVencer = (venceEn: string, ahora: Date = new Date()): number => numDia(new Date(venceEn)) - numDia(ahora)
