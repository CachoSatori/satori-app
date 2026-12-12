// ── Mi Rendimiento · «Mis tapas y postres» (A-001, SPEC-A001 §4; postres: mig 263) ───────────────────────────────
//
// N5 (tapas cada 10 productos de comida), N6 (tapas en mi venta de comida), N7 (mesas con tapa), N8 (postres cada 10
// productos de comida) y N9 (mesas con postre), de MIS mesas, contra
// el período anterior del mismo largo (mi evolución). Con 4 o más personas en el período, también el promedio del
// equipo; con menos, solo el número del local (regla de la 194). Nunca nombres, filas ni montos de otras personas.
//   · Personal: todo sale de `pos_mi_rendimiento_equipo` (194 + 255; N8/N9 desde la 263), ya agregado en la base y en UNA lectura: la
//     misma que Mi Rendimiento ya hizo (`tapas`, con `antes` adentro). Este bloque no pide nada.
//   · «Ver como» a alguien del personal (261): lo mismo que el personal, de la base con `p_empleado` (vista idéntica).
//   · Gerencia y «Ver como» a gerencia: de `pos_ventas_mix` (255) del local de la persona elegida (`local`). Sin local, no lee:
//     nada usa un local por defecto (multi-local).
//   · «Antes» solo con períodos de menos de DIAS_MAX_ANTES días (igual que la base; P2).
//   · Nunca desaparece ni se queda cargando: período de más de DIAS_MAX_MIX días → lo dice y no lee; lectura que
//     falla → aviso de error; personal sin ventas en el período (`sin_ventas`) → estado vacío.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { getSaloneroNombres } from '../../shared/api/posNdf'
import { getVentasMix, rangoMixValido, DIAS_MAX_MIX, type VentasMixRpc } from '../../shared/api/ventasMix'
import type { IndicadoresTapas, TapasEquipo } from '../../shared/api/rendimientoEquipo'
import { diasEntre, periodoAnterior, promedioEquipo, tapasDelLocal, tapasPorSalonero, DIAS_MAX_ANTES, MESAS_MUESTRA_CHICA } from './mixPorPersona'

interface Vista {
  yo:     (IndicadoresTapas & { mesas: number }) | null
  antes:  IndicadoresTapas | null
  /** Promedio del equipo (solo con 4 o más) o, si no, el local. */
  ref:    { tipo: 'equipo'; de: number; v: IndicadoresTapas } | { tipo: 'local'; v: IndicadoresTapas } | null
}

const n5 = (x: number | null | undefined) => (x === null || x === undefined ? '—' : x.toFixed(1).replace('.', ','))
const pc = (x: number | null | undefined) => (x === null || x === undefined ? '—' : `${x.toFixed(1).replace('.', ',')} %`)

function vistaDelServidor(act: TapasEquipo | null | undefined): Vista | null {
  if (!act) return null
  return {
    yo: act.yo,
    antes: act.antes ?? null,
    ref: act.equipo ? { tipo: 'equipo', de: act.equipo.de, v: act.equipo.promedio } : act.local ? { tipo: 'local', v: act.local } : null,
  }
}

function vistaDeMix(nombre: string, act: VentasMixRpc, ant: VentasMixRpc | null, nombres: Record<string, string>): Vista {
  const porNombre = tapasPorSalonero(act, nombres)
  const mio = porNombre.get(nombre)
  const antes = ant ? tapasPorSalonero(ant, nombres).get(nombre) ?? null : null
  const eq = promedioEquipo(porNombre)
  const local = tapasDelLocal(act)
  return {
    yo: mio && mio.mesas > 0 ? { mesas: mio.mesas, n5: mio.n5, n6: mio.n6, n7: mio.n7, n8: mio.n8, n9: mio.n9 } : null,
    antes: antes && antes.mesas > 0 ? antes : null,
    ref: eq ? { tipo: 'equipo', de: eq.de, v: eq.promedio } : local.mesas > 0 ? { tipo: 'local', v: local } : null,
  }
}

/** Título de la tarjeta (mig 263: tapas y postres). */
export const TITULO_MIS_TAPAS = 'Mis tapas y postres'

const AVISO_TAPAS_ERROR = 'No se pudieron leer las tapas y postres de este período. Probá de nuevo en un rato.'
const AVISO_TAPAS_RANGO = `El período pasa de ${DIAS_MAX_MIX} días: elegí uno más corto para ver las tapas y postres.`
const AVISO_TAPAS_SIN_VENTAS = 'En este período no tenés ventas registradas.'

function Tarjeta({ children }: { children: ReactNode }) {
  return <div className="mr-card" data-bloque="mis-tapas"><div className="mr-card-title">{TITULO_MIS_TAPAS}</div>{children}</div>
}

export default function MisTapas({ nombre, local, desde, hasta, delServidor, tapasPeriodo, cargando = false, sinVentas = false }: {
  nombre: string
  /** Gerencia / «Ver como»: el local de la persona elegida. `null` = no se sabe → no se lee (nunca un local fijo). */
  local: string | null
  desde: string
  hasta: string
  /** Personal (lee agregados de la 194/255). `false` = gerencia o «Ver como». */
  delServidor: boolean
  /** Personal: el `tapas` del período que Mi Rendimiento ya leyó (trae `antes`; no se pide nada más). */
  tapasPeriodo?: TapasEquipo | null
  /** Personal: Mi Rendimiento todavía está leyendo (`useEquipoAgregado`). Al terminar sin `tapas` → error o vacío. */
  cargando?: boolean
  /** Personal: la lectura respondió `sin_ventas` (sin `tapas`). */
  sinVentas?: boolean
}) {
  const rangoOk = rangoMixValido(desde, hasta)
  const ant = useMemo(
    () => (desde && hasta && diasEntre(desde, hasta) + 1 < DIAS_MAX_ANTES ? periodoAnterior(desde, hasta) : null),
    [desde, hasta],
  )

  // Gerencia / «Ver como»: la 255 del período (y del anterior si es corto) y los nombres del PoS, del local elegido.
  const clave = !delServidor && local && rangoOk ? `${local}|${desde}|${hasta}` : ''
  const [mix, setMix] = useState<{ clave: string; act: VentasMixRpc; ant: VentasMixRpc | null; nombres: Record<string, string> } | null>(null)
  const [fallo, setFallo] = useState<string | null>(null)
  useEffect(() => {
    if (!clave || !local) return
    let vivo = true
    Promise.all([
      getVentasMix(local, desde, hasta),
      ant ? getVentasMix(local, ant.desde, ant.hasta).catch(() => null) : Promise.resolve(null),
      getSaloneroNombres(local).catch(() => ({} as Record<string, string>)),
    ]).then(([a, b, n]) => { if (vivo) setMix({ clave, act: a, ant: b, nombres: n }) },
      () => { if (vivo) setFallo(clave) })
    return () => { vivo = false }
  }, [clave, local, desde, hasta, ant])

  const vista: Vista | null = delServidor
    ? vistaDelServidor(tapasPeriodo)
    : mix && mix.clave === clave ? vistaDeMix(nombre, mix.act, mix.ant, mix.nombres) : null

  if (!desde || !hasta) return null
  if (!rangoOk) return <Tarjeta><p className="vt2-nota" data-aviso="rango">{AVISO_TAPAS_RANGO}</p></Tarjeta>
  if (!delServidor && !local) {
    return <Tarjeta><p className="vt2-nota" data-sin-local>Esta persona no tiene local asignado: no se pueden leer sus tapas y postres.</p></Tarjeta>
  }
  const cargandoYa = delServidor ? cargando : fallo !== clave
  if (!vista && cargandoYa) return <Tarjeta><div className="vt2-cargando" role="status">Cargando…</div></Tarjeta>
  if (!vista) {
    return delServidor && sinVentas
      ? <Tarjeta><p className="vt2-nota" data-aviso="vacio">{AVISO_TAPAS_SIN_VENTAS}</p></Tarjeta>
      : <Tarjeta><p className="vt2-nota" role="alert" data-aviso="error">{AVISO_TAPAS_ERROR}</p></Tarjeta>
  }

  const chica = !vista.yo || vista.yo.mesas < MESAS_MUESTRA_CHICA
  const filas: { id: 'n5' | 'n6' | 'n7' | 'n8' | 'n9'; label: string; fmt: (x: number | null | undefined) => string; ayuda: string }[] = [
    { id: 'n5', label: 'Tapas cada 10 productos', fmt: n5, ayuda: 'De cada 10 productos de comida de tus mesas, cuántos fueron tapas.' },
    { id: 'n6', label: 'Tapas en tu venta', fmt: pc, ayuda: 'Qué parte de tu venta de comida fueron tapas.' },
    { id: 'n7', label: 'Mesas con tapa', fmt: pc, ayuda: 'De tus mesas, cuántas pidieron al menos una tapa.' },
    { id: 'n8', label: 'Postres cada 10 productos', fmt: n5, ayuda: 'De cada 10 productos de comida de tus mesas, cuántos fueron postres.' },
    { id: 'n9', label: 'Mesas con postre', fmt: pc, ayuda: 'De tus mesas, cuántas pidieron al menos un postre.' },
  ]
  return (
    <div className="mr-card" data-bloque="mis-tapas">
      <div className="mr-card-title">{TITULO_MIS_TAPAS}</div>
      {!vista.yo ? (
        <p className="vt2-nota">En este período no tenés mesas de salón con productos de comida.</p>
      ) : (
        <div className="vt-kpi-grid">
          {filas.map(f => (
            <div key={f.id} className="vt-kpi" data-tapa={f.id} title={f.ayuda}>
              <div className="vt-kpi-label">{f.label}</div>
              <div className="vt-kpi-val" style={chica ? { color: 'var(--c-gris)' } : undefined}>{f.fmt(vista.yo![f.id])}</div>
              <div className="vt-kpi-sub">Antes: {f.fmt(vista.antes?.[f.id])}</div>
              {vista.ref && (
                <div className="vt-kpi-sub" data-ref={vista.ref.tipo}>
                  {vista.ref.tipo === 'equipo' ? 'Promedio del equipo' : 'El local'}: {f.fmt(vista.ref.v[f.id])}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <p className="vt2-nota">
        {ant ? '«Antes» es el período anterior del mismo largo. ' : `«Antes» solo con períodos de menos de ${DIAS_MAX_ANTES} días. `}{vista.ref?.tipo === 'equipo'
          ? `El promedio es el de las ${vista.ref.de} personas con mesas en el período.`
          : 'Con menos de 4 personas en el período no se muestra el equipo: va el número del local.'}
        {chica && vista.yo ? ` Con menos de ${MESAS_MUESTRA_CHICA} mesas el número se mueve mucho: va en gris.` : ''}
      </p>
    </div>
  )
}
