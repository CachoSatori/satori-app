// ── Ventas · la tarjeta «Meta del mes» (entrada de «Resumen») ────────────────────────────────────────────────────────
// Rediseño de usabilidad, dic-2026: es la «Meta del mes» de la fase 2.2 (SPEC-ventas-v2 §4.3), arriba y vestida. La cuenta
// es la misma (`proyeccion.ts`) y no falta ninguna cifra: lo que no entra a la vista está en «Cómo se calcula».
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Aviso, Boton, Cifra, ErrorLectura, Pildora } from '../../shared/ui/estandar'
import type { Meta } from '../../shared/types/ventas'
import { fi } from './ventasUtils'
import { diaSemana } from './periodos'
import { mesDe, proyectarMes, rangoDeLecturaProyeccion, type Proyeccion } from './proyeccion'
import { cifrasDelRango } from './resumenV2'
import { cargarLecturaRango } from './resumenV2Datos'
import { LOCAL_POR_DEFECTO } from './ventasDiasDesdePos'
import { PRIMERA_JORNADA_POS } from './ventasFuente'

const MESES_LARGOS = ['', 'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
  'septiembre', 'octubre', 'noviembre', 'diciembre'] as const
const DIAS_CORTOS = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'] as const
const pct0 = (x: number) => `${Math.round(x)} %`
const numDia = (f: string) => Number(f.slice(8, 10))
/** «jue 24» */
const diaCorto = (f: string) => `${DIAS_CORTOS[diaSemana(f)]} ${numDia(f)}`

export type EstadoMetas = 'cargando' | 'lista' | 'error'

interface Props {
  local: string
  /** Ayer: el último día cerrado. Hoy no entra nunca. */
  N: string
  metas?: Meta
  /** Cómo viene la lectura de las metas (la hace el módulo). Sin leerlas no se dice «no hay meta». */
  estadoMetas?: EstadoMetas
  onReintentarMetas?: () => void
  /** Todavía no se sabe qué local mirar. */
  esperando?: boolean
  puedeCargar: boolean
  onCargarMeta: () => void
}

/**
 * El mes de AYER (`N`), a la fecha: lo mismo que el resto del Resumen (hoy no entra). Siempre el mes en curso, sea cual
 * sea el período elegido abajo. La meta es la de «Metas» (una por mes, del local principal): en otro local se dice.
 */
export default function MetaDelMes({
  local, N, metas, estadoMetas = 'lista', onReintentarMetas, esperando = false, puedeCargar, onCargarMeta,
}: Props) {
  const mes = useMemo(() => mesDe(N), [N])
  const nombreMes = MESES_LARGOS[Number(N.slice(5, 7))]
  const meta = metas?.restaurante?.[N.slice(0, 7)] ?? 0
  const esPrincipal = local === LOCAL_POR_DEFECTO
  const [intento, setIntento] = useState(0)
  const [r, setR] = useState<{ clave: string; p: Proyeccion } | null>(null)
  const [fallo, setFallo] = useState<string | null>(null)
  const clave = `${local}|${N}|${meta}|${intento}`
  const lee = !esperando && estadoMetas === 'lista' && esPrincipal && meta > 0
  useEffect(() => {
    if (!lee) return
    let vivo = true
    const rango = rangoDeLecturaProyeccion(mes, N)
    cargarLecturaRango(local, rango)
      .then(l => {
        if (!vivo) return
        const netaPorDia = new Map(cifrasDelRango(l, rango).dias.map(d => [d.fecha, d.ventaNeta]))
        setR({ clave, p: proyectarMes({ meta, mes, N, netaPorDia, primerDiaConDatos: PRIMERA_JORNADA_POS }) })
      })
      .catch(() => { if (vivo) setFallo(clave) })
    return () => { vivo = false }
  }, [clave, lee, local, meta, mes, N])

  const hastaAyer = <Pildora estado="pendiente">hasta ayer · {diaCorto(N)}</Pildora>
  const tarjeta = (pildora: ReactNode, cuerpo: ReactNode, cargando = false) => (
    <section className="vt-tarjeta" data-bloque="meta-mes" aria-label={`Meta de ${nombreMes}`} aria-busy={cargando || undefined}>
      <div className="vt-tarjeta-cab"><h2 className="est-titulo-bloque">Meta de {nombreMes}</h2>{pildora}</div>
      {cuerpo}
    </section>
  )

  if (estadoMetas === 'error') {
    return tarjeta(null, (
      <ErrorLectura titulo="No se pudo leer la meta." onReintentar={() => onReintentarMetas?.()}>Revisá la conexión y volvé a intentar.</ErrorLectura>
    ))
  }
  const cargando = tarjeta(hastaAyer, (
    <>
      <span className="est-nota" role="status">Calculando la meta del mes…</span>
      <div className="vt-esq" style={{ height: 38, width: '60%' }} />
      <div className="vt-esq" style={{ height: 10, margin: '14px 0' }} />
      <div className="vt-esq" style={{ height: 96 }} />
    </>
  ), true)
  if (esperando || estadoMetas === 'cargando') return cargando
  if (!esPrincipal) {
    return tarjeta(hastaAyer, (
      <Aviso titulo="Este local todavía no tiene meta propia.">Las metas de «Ajustes» son las del local principal.</Aviso>
    ))
  }
  if (meta <= 0) {
    return tarjeta(hastaAyer, (
      <>
        <Aviso tipo="atencion" titulo={`No hay meta cargada para ${nombreMes}.`}>Sin meta no se puede decir cómo viene el mes.</Aviso>
        {puedeCargar
          ? <Boton onClick={onCargarMeta}>Cargar la meta</Boton>
          : <span className="est-nota">La carga el dueño o el manager, en «Ajustes».</span>}
      </>
    ))
  }
  if (fallo === clave) {
    return tarjeta(hastaAyer, (
      <ErrorLectura titulo="No se pudo leer el PoS." onReintentar={() => setIntento(i => i + 1)}>
        No se sabe cómo viene el mes. Revisá la conexión y volvé a intentar.
      </ErrorLectura>
    ))
  }
  const p = r && r.clave === clave ? r.p : null
  if (!p) return cargando
  if (p.estado === 'sinDiasCerrados' || !p.cerrados) {
    return tarjeta(hastaAyer, <span className="est-nota">{nombreMes[0].toUpperCase() + nombreMes.slice(1)} todavía no tiene días cerrados.</span>)
  }

  const cerrado = p.estado === 'mesCerrado'
  const avance = pct0(p.avancePct ?? 0)
  const tocaba = fi(Math.round(p.metaALaFecha ?? 0))
  const diferencia = Math.round(Math.abs(p.proyeccion - p.meta))
  const llega = p.proyeccion >= p.meta
  const [d1, d2] = [numDia(p.cerrados.desde), numDia(p.cerrados.hasta)]
  const ancho = (parte: number) => `${Math.min(100, Math.max(0, parte))}%`
  return tarjeta(cerrado ? <Pildora estado="neutro">mes cerrado</Pildora> : hastaAyer, (
    <>
      <div data-meta="vendido">
        <Cifra principal etiqueta={d1 === d2 ? `Vendido el ${d1}` : `Vendido del ${d1} al ${d2}`} valor={fi(Math.round(p.vendido))}
          nota={`de ${fi(Math.round(p.meta))} · ${avance}`} />
      </div>
      <div className="vt-barra-meta" role="img" aria-label={`${avance} de la meta${cerrado ? '' : `; a la fecha tocaban ${tocaba}`}`}>
        <span style={{ width: ancho(p.avancePct ?? 0) }} />
        {!cerrado && <em style={{ left: ancho(p.parteDelMes * 100) }}>tocaba</em>}
      </div>
      {!cerrado && (
        <div className="vt-tres">
          <div data-meta="ritmo">
            <Cifra etiqueta="Ritmo" valor={p.ritmo === null ? '—' : <span data-tono={p.ritmo >= 1 ? 'musgo' : 'laca'}>{pct0(p.ritmo * 100)}</span>} nota="de lo que tocaba" />
          </div>
          <div data-meta="proyeccion">
            <Cifra etiqueta="Proyección" valor={fi(Math.round(p.proyeccion))}
              nota={<span data-tono={llega ? 'musgo' : 'laca'}>{fi(diferencia)} {llega ? 'arriba' : 'debajo'}</span>} />
          </div>
          <div data-meta="necesario">
            <Cifra etiqueta="Hace falta" valor={fi(Math.round(p.necesarioPorDia ?? 0))} nota={`por día · ${p.diasQueFaltan} ${p.diasQueFaltan === 1 ? 'día' : 'días'}`} />
          </div>
        </div>
      )}
      <details className="vt-calc">
        <summary>Cómo se calcula</summary>
        <p className="est-nota" data-meta="meta">
          Meta del mes: {fi(Math.round(p.meta))}, {fi(Math.round(p.meta / p.diasMes))} por día en promedio ({p.diasMes} días).
          {' '}{p.diasCerrados === 1 ? 'Va' : 'Van'} {p.diasCerrados} de {p.diasMes} días.
        </p>
        {!cerrado && (
          <>
            <p className="est-nota" data-meta="falta">
              Ritmo: a la fecha tocaban {tocaba}; si sigue así, cierra en ese % de la meta. Faltan {fi(Math.max(0, Math.round(p.meta - p.vendido)))} para
              la meta, en {p.diasQueFaltan} {p.diasQueFaltan === 1 ? 'día que falta' : 'días que faltan'} (con hoy).
            </p>
            <p className="est-nota">
              {p.ponderada
                ? `Proyección: lo vendido más los días que faltan, cada uno con el peso de su día de semana (promedio de las últimas 8 semanas cerradas, lunes a domingo); ± ${fi(Math.round(p.rango))}. El ritmo compara lo vendido con la parte de la meta que tocaba a la fecha, repartida con esos mismos pesos. El ± es lo que suele apartarse un día de lo esperado, sin contar la temporada.`
                : 'Sin 8 semanas cerradas de historia para pesar los días de semana: la proyección es lineal (lo vendido por día × los días del mes) y sin ±.'}
              {' '}La venta de hoy no entra en ninguna de estas cifras.
            </p>
          </>
        )}
      </details>
    </>
  ))
}
