// ── Mi Rendimiento · «Mis tapas» (A-001, SPEC-A001 §4) ──────────────────────────────────────────────────────────
//
// N5 (tapas cada 10 productos de comida), N6 (tapas en mi venta de comida) y N7 (mesas con tapa), de MIS mesas, contra
// el período anterior del mismo largo (mi evolución). Con 4 o más personas en el período, también el promedio del
// equipo; con menos, solo el número del local (regla de la 194). Nunca nombres, filas ni montos de otras personas.
//   · Personal: todo sale de `pos_mi_rendimiento_equipo` (194 + 255), ya agregado en la base.
//   · Gerencia y «Ver como»: de `pos_ventas_mix` (255), con la persona elegida por el nombre de ventas.
import { useEffect, useMemo, useState } from 'react'
import { getSaloneroNombres } from '../../shared/api/posNdf'
import { getVentasMix, type VentasMixRpc } from '../../shared/api/ventasMix'
import type { IndicadoresTapas, TapasEquipo } from '../../shared/api/rendimientoEquipo'
import { periodoAnterior, promedioEquipo, tapasDelLocal, tapasPorSalonero, MESAS_MUESTRA_CHICA } from './mixPorPersona'
import { useEquipoAgregado } from './useEquipoAgregado'
import { LOCAL_POR_DEFECTO } from './ventasDiasDesdePos'

interface Vista {
  yo:     (IndicadoresTapas & { mesas: number }) | null
  antes:  IndicadoresTapas | null
  /** Promedio del equipo (solo con 4 o más) o, si no, el local. */
  ref:    { tipo: 'equipo'; de: number; v: IndicadoresTapas } | { tipo: 'local'; v: IndicadoresTapas } | null
}

const n5 = (x: number | null | undefined) => (x === null || x === undefined ? '—' : x.toFixed(1).replace('.', ','))
const pc = (x: number | null | undefined) => (x === null || x === undefined ? '—' : `${x.toFixed(1).replace('.', ',')} %`)

function vistaDelServidor(act: TapasEquipo | null | undefined, ant: TapasEquipo | null | undefined): Vista | null {
  if (!act) return null
  return {
    yo: act.yo,
    antes: ant?.yo ?? null,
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
    yo: mio && mio.mesas > 0 ? { mesas: mio.mesas, n5: mio.n5, n6: mio.n6, n7: mio.n7 } : null,
    antes: antes && antes.mesas > 0 ? antes : null,
    ref: eq ? { tipo: 'equipo', de: eq.de, v: eq.promedio } : local.mesas > 0 ? { tipo: 'local', v: local } : null,
  }
}

export default function MisTapas({ nombre, desde, hasta, delServidor, tapasPeriodo }: {
  nombre: string
  desde: string
  hasta: string
  /** Personal (lee agregados de la 194/255). `false` = gerencia o «Ver como». */
  delServidor: boolean
  /** Personal: el `tapas` del período que Mi Rendimiento ya leyó (sin pedirlo dos veces). */
  tapasPeriodo?: TapasEquipo | null
}) {
  const ant = useMemo(() => (desde && hasta ? periodoAnterior(desde, hasta) : { desde: '', hasta: '' }), [desde, hasta])
  const equipoAnt = useEquipoAgregado(delServidor, ant.desde, ant.hasta)

  // Gerencia / «Ver como»: la 255 del período y del anterior, y los nombres del PoS (los mismos de «Equipo»).
  const clave = !delServidor && desde && hasta ? `${desde}|${hasta}` : ''
  const [mix, setMix] = useState<{ clave: string; act: VentasMixRpc; ant: VentasMixRpc | null; nombres: Record<string, string> } | null>(null)
  const [fallo, setFallo] = useState<string | null>(null)
  useEffect(() => {
    if (!clave) return
    let vivo = true
    Promise.all([
      getVentasMix(LOCAL_POR_DEFECTO, desde, hasta),
      getVentasMix(LOCAL_POR_DEFECTO, ant.desde, ant.hasta).catch(() => null),
      getSaloneroNombres(LOCAL_POR_DEFECTO).catch(() => ({} as Record<string, string>)),
    ]).then(([a, b, n]) => { if (vivo) setMix({ clave, act: a, ant: b, nombres: n }) },
      () => { if (vivo) setFallo(clave) })
    return () => { vivo = false }
  }, [clave, desde, hasta, ant])

  const vista: Vista | null = delServidor
    ? vistaDelServidor(tapasPeriodo, equipoAnt.datos?.tapas)
    : mix && mix.clave === clave ? vistaDeMix(nombre, mix.act, mix.ant, mix.nombres) : null

  if (!desde || !hasta) return null
  if (!delServidor && fallo === clave) return null
  if (!vista) return <div className="mr-card" data-bloque="mis-tapas"><div className="mr-card-title">Mis tapas</div><div className="vt2-cargando" role="status">Cargando…</div></div>

  const chica = !vista.yo || vista.yo.mesas < MESAS_MUESTRA_CHICA
  const filas: { id: 'n5' | 'n6' | 'n7'; label: string; fmt: (x: number | null | undefined) => string; ayuda: string }[] = [
    { id: 'n5', label: 'Tapas cada 10 productos', fmt: n5, ayuda: 'De cada 10 productos de comida de tus mesas, cuántos fueron tapas.' },
    { id: 'n6', label: 'Tapas en tu venta', fmt: pc, ayuda: 'Qué parte de tu venta de comida fueron tapas.' },
    { id: 'n7', label: 'Mesas con tapa', fmt: pc, ayuda: 'De tus mesas, cuántas pidieron al menos una tapa.' },
  ]
  return (
    <div className="mr-card" data-bloque="mis-tapas">
      <div className="mr-card-title">Mis tapas</div>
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
        «Antes» es el período anterior del mismo largo. {vista.ref?.tipo === 'equipo'
          ? `El promedio es el de las ${vista.ref.de} personas con mesas en el período.`
          : 'Con menos de 4 personas en el período no se muestra el equipo: va el número del local.'}
        {chica && vista.yo ? ` Con menos de ${MESAS_MUESTRA_CHICA} mesas el número se mueve mucho: va en gris.` : ''}
      </p>
    </div>
  )
}
