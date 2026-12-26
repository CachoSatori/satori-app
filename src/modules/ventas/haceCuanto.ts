// «hace 40 s»: hace cuánto se leyó un dato. Lo usan «Hoy, en vivo» y «En vivo», para decirlo igual.
/** «40 s» · «38 min» · «2 h 5 min» */
function lapso(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s} s`
  const min = Math.floor(s / 60)
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  return min % 60 === 0 ? `${h} h` : `${h} h ${min % 60} min`
}
export const hace = (iso: string, ahora: number) => (ahora - Date.parse(iso) < 5_000 ? 'recién' : `hace ${lapso(ahora - Date.parse(iso))}`)
